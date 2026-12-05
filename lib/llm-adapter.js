/**
 * ManageAPI 网关 LLM Adapter（OpenAI 兼容 /v1 + 动态 /v1/models）。
 *
 * 本文件来自 ManageAPI 仓库的 `dsh-plugin/lib/integration/llm-adapter.js`
 * （那条支线独有的能力：把 ManageAPI 网关**动态注册**成 DSH 的一个 llm provider）。
 * 与 `lib/dsh-models.js` 的区别：后者是把模型 id 静态写进 profile 的 providers 配置，
 * 网关新增/下线模型时必须手动同步；本 adapter 每次 listModels 都问 `/v1/models`，
 * 目录永远跟网关一致，也不改用户 profile。
 *
 * 唯一为 fork 做的改动：apiKey 支持「取钥匙的函数」。fork 的网关 Key 不在配置里，
 * 而是 daemon 启动后从 `/api/state` 读出来的，注册又必须同步完成，所以这里延迟取。
 *
 * 形状来自本机 DSH @deepseek-ai/dsh-llm/lib/index.js（只读核实）：
 *  - LlmAdapter.providerInfo/providerRetryPolicy/listModels/resolveModel/prepareCall
 *  - prepareCall 的消费方 LlmRuntime.prepareCall() 读 `{ model, stream }`，并把
 *    adapterCall.model 交给 normalizeModelInfo() 校验；LlmRuntime.adapterStream()
 *    再以 `adapterCall.stream(options)` 作为最终 dispatch，产出的 chunk 词汇为
 *    block-start / text-delta / block-end / usage / finish（见 Magpie toStreamChunks）。
 *  - 因此本文件的 prepareCall 返回 `{ model, baseUrl, headers, stream }`：前三项是
 *    本 adapter 声明的线级别信息（供测试与诊断断言），DSH 消费方只用 model/stream，
 *    真实 Authorization 由 stream 里的 fetch 请求携带。
 *
 * 零绝对路径字面量（URL 由 runtime.loopbackBaseUrl 派生）、零硬编码 Key。
 */

export const LLM_ADAPTER_DEFAULTS = Object.freeze({
  providerId: 'dsh-manage-api',
  displayName: 'ManageAPI 网关',
})

const messageOf = (err) => String(err && err.message ? err.message : err)

/** 「本请求只走这一家」的请求头，网关侧见 daemon/server.js#handleChatCompletions。 */
export const PIN_HEADER = 'x-manageapi-pin-provider'

/**
 * 模型描述：**只写有事实依据的字段**，没有就省略，让宿主按「未知」渲染。
 *
 * 以前这里把 contextWindow/maxTokens 一律写死 131072、inputModalities 写死 ['text']，
 * 结果 44 个模型全显示「128K / 无图片能力」——那是我们编的，不是站点的事实。
 * 现在的口径：拿不到就不写（省略 = 未知），绝不用假值替换。
 *
 * @param {string} provider
 * @param {string} id
 * @param {{name?:string, contextWindow?:number, maxTokens?:number, inputModalities?:string[]}} extra
 */
function describeModel(provider, id, extra = {}) {
  const model = { provider, id, name: extra.name || id }
  if (Number.isInteger(extra.contextWindow) && extra.contextWindow > 0) {
    model.context = { contextWindow: extra.contextWindow }
  }
  if (Number.isInteger(extra.maxTokens) && extra.maxTokens > 0) {
    model.defaultMaxTokens = extra.maxTokens
  }
  if (Array.isArray(extra.inputModalities) && extra.inputModalities.length > 0) {
    model.inputModalities = extra.inputModalities.slice()
  }
  return model
}

/**
 * 从 `/v1/models` 的一行里读站点自报的能力事实（网关已按 models-meta 口径写成
 * snake_case：context_window / max_tokens / input_modalities；这里同时兼容 camelCase）。
 * 读不到就返回空对象——不是写 0，是什么都不写。
 */
export function rowFacts(row) {
  const out = {}
  const ctxRaw = row?.context_window ?? row?.contextWindow ?? row?.max_context_length ?? row?.max_input_tokens
  const ctx = Number(ctxRaw)
  if (Number.isInteger(ctx) && ctx > 0) out.contextWindow = ctx
  const maxRaw = row?.max_tokens ?? row?.maxTokens ?? row?.max_output_tokens
  const max = Number(maxRaw)
  if (Number.isInteger(max) && max > 0) out.maxTokens = max
  const im = row?.input_modalities ?? row?.inputModalities ?? row?.modalities
  if (Array.isArray(im) && im.length > 0) out.inputModalities = im.map(String)
  return out
}

/** GET /v1/models → 原始条目（去重 by id，保留 providerIds/providerNames）；非 2xx / 形状异常明确抛错。 */
async function fetchModelRows({ baseUrl, headers, fetchImpl, timeoutMs, signal }) {
  const ctrl = new AbortController()
  const onAbort = () => ctrl.abort()
  if (signal) {
    if (signal.aborted) ctrl.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  const timer = timeoutMs ? setTimeout(() => ctrl.abort(), timeoutMs) : null
  try {
    const res = await fetchImpl(`${baseUrl}/models`, {
      method: 'GET', headers, signal: ctrl.signal,
    })
    if (!res.ok) throw new Error(`ManageAPI /v1/models HTTP ${res.status}`)
    const body = await res.json()
    const data = Array.isArray(body?.data) ? body.data : []
    const rows = []
    const seen = new Set()
    for (const row of data) {
      if (!row || typeof row.id !== 'string' || row.id.length === 0 || seen.has(row.id)) continue
      seen.add(row.id)
      rows.push(row)
    }
    return rows
  } finally {
    if (timer) clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)
  }
}

/**
 * 站点条目 id 的稳定后缀。
 *
 * **不能用站名**：站名是给人改的（「绿萝」今天叫这个、明天叫别的），而模型 id 会被
 * 历史会话原样存下来。改了站名 → 老会话里的 id 全部失效，用户点开旧对话就报模型不存在。
 * providerId 是网关生成的、绑在站点上不变的，所以拿它做后缀。
 *
 * 取后 8 位是为了短；万一两个站的后 8 位相同（概率低但不是不可能），退回整个 id——
 * **唯一性优先于短**，撞了 id 就等于删了其中一个站。
 */
export function siteSuffixes(providerIds = []) {
  const suffixOf = new Map() // providerId → suffix
  const ownerOf = new Map() // suffix → providerId
  const clean = (v) => String(v || '').replace(/[^A-Za-z0-9_-]/g, '')
  for (const pid of providerIds) {
    if (!pid) continue
    const full = clean(pid)
    if (!full) continue
    let suffix = full.slice(-8)
    if (ownerOf.has(suffix) && ownerOf.get(suffix) !== pid) suffix = full
    ownerOf.set(suffix, pid)
    suffixOf.set(pid, suffix)
  }
  return suffixOf
}

/**
 * `/v1/models` 的行 → DSH 模型条目：**裸名一条 + 每个可用站点各一条**。
 *
 *   deepseek-v4.1-flash                      ← 裸名，走网关智能决策（现状，行为不变）
 *   deepseek-v4.1-flash:ac81ff38  「… · 甲站」 ← 站点条目，这一单只走甲站
 *
 * 为什么要展开：网关会自动挑最便宜/最快的站，但用户有时**就是要那一家**（这个站的
 * 上下文更长、或者这单不想被自动路由挪走）。展开成可选的条目，点哪条就走哪条。
 *
 * 返回 entryById（模型 id → { model, providerId, suffix }），调用时靠它把
 * 「站点条目」还原成「真实模型名 + 钉住哪一家」。
 */
export function expandModelRows(provider, rows = []) {
  const allProviderIds = []
  for (const row of rows) {
    for (const pid of Array.isArray(row?.providerIds) ? row.providerIds : []) {
      if (pid && !allProviderIds.includes(pid)) allProviderIds.push(pid)
    }
  }
  const suffixOf = siteSuffixes(allProviderIds)
  const models = []
  const entryById = new Map()
  // 裸名先全部排完，再排站点条目：客户端下拉里「原样的那批」位置不变，
  // 站点条目统一附在各自模型后面，不会把用户熟悉的顺序打乱。
  for (const row of rows) {
    models.push(describeModel(provider, row.id, rowFacts(row)))
  }
  for (const row of rows) {
    const ids = Array.isArray(row?.providerIds) ? row.providerIds : []
    const names = Array.isArray(row?.providerNames) ? row.providerNames : []
    ids.forEach((pid, i) => {
      const suffix = suffixOf.get(pid)
      if (!suffix) return
      const siteId = `${row.id}:${suffix}`
      const siteName = String(names[i] || pid)
      const baseName = String(row.name || row.id)
      models.push(describeModel(provider, siteId, { ...rowFacts(row), name: `${baseName} · ${siteName}` }))
      entryById.set(siteId, { model: String(row.id), providerId: String(pid), suffix })
    })
  }
  return { models, entryById }
}

/** 构造 OpenAI 兼容的 chat/completions 请求体；DSH 的 options.messages 是内容块数组。 */
export function toChatRequest(options, { stream = true } = {}) {
  const messages = (Array.isArray(options.messages) ? options.messages : []).map((m) => {
    const content = Array.isArray(m.content)
      ? m.content.map((block) => (block && block.type === 'text' ? String(block.text ?? '') : '')).join('')
      : String(m.content ?? '')
    return { role: String(m.role ?? 'user'), content }
  })
  const body = {
    model: String(options.model ?? ''),
    messages,
    stream,
    ...(Number.isFinite(options.maxTokens) ? { max_tokens: options.maxTokens } : {}),
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
  }
  if (stream) body.stream_options = { include_usage: true }
  if (Array.isArray(options.tools) && options.tools.length > 0) {
    body.tools = options.tools.map((tool) => ({
      type: 'function',
      function: {
        name: String(tool.name ?? ''),
        ...(tool.description ? { description: String(tool.description) } : {}),
        ...(tool.parameters ? { parameters: tool.parameters } : {}),
      },
    }))
  }
  return body
}

/** 把 OpenAI SSE 流转成 DSH StreamChunk；finish reason 只产出 DSH 认识的 kind。 */
export async function* streamSse(response, { signal } = {}) {
  if (!response || !response.ok) throw new Error(`ManageAPI /v1/chat/completions HTTP ${response?.status ?? 'no-response'}`)
  const reader = response.body?.getReader?.()
  if (!reader) throw new Error('ManageAPI 流式响应没有可读 body')
  const decoder = new TextDecoder()
  let buffer = ''
  let index = 0
  let opened = false
  let text = ''
  let usage = null
  let finishReason = 'stop'
  const contentFor = (delta) => (delta && typeof delta.content === 'string' ? delta.content : '')
  const toolCalls = new Map()
  const textIndex = index++
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let cut
      while ((cut = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, cut).replace(/\r$/, '')
        buffer = buffer.slice(cut + 1)
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (data === '[DONE]') continue
        let event
        try { event = JSON.parse(data) } catch { continue }
        if (event.usage && typeof event.usage === 'object') {
          usage = {
            inputTokens: Number(event.usage.prompt_tokens) || 0,
            outputTokens: Number(event.usage.completion_tokens) || 0,
            ...(Number(event.usage.prompt_tokens_details?.cached_tokens)
              ? { cacheReadTokens: Number(event.usage.prompt_tokens_details.cached_tokens) } : {}),
          }
        }
        const choice = Array.isArray(event.choices) ? event.choices[0] : null
        if (!choice) continue
        const delta = choice.delta || {}
        const content = contentFor(delta)
        if (content) {
          if (!opened) {
            opened = true
            yield { type: 'block-start', index: textIndex, blockType: 'text' }
          }
          text += content
          yield { type: 'text-delta', index: textIndex, text: content }
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const call of delta.tool_calls) {
            const slot = Number.isInteger(call.index) ? call.index : 0
            const prev = toolCalls.get(slot) || { id: '', name: '', args: '', index: -1, started: false }
            const id = call.id || prev.id
            const name = call.function?.name || prev.name
            const args = call.function?.arguments || ''
            if (!prev.started) {
              prev.index = index++
              prev.started = true
              yield { type: 'block-start', index: prev.index, blockType: 'tool-call' }
            }
            toolCalls.set(slot, { ...prev, id, name, args: prev.args + args, started: true })
            if (name || args) {
              yield {
                type: 'tool-call-delta', index: prev.index, id: id || '',
                ...(name && name !== prev.name ? { name } : {}),
                argumentsDelta: args,
              }
            }
          }
        }
        if (choice.finish_reason) finishReason = choice.finish_reason
      }
    }
  } finally {
    await reader.cancel?.().catch(() => {})
  }
  if (opened) yield { type: 'block-end', index: textIndex, block: { type: 'text', text } }
  for (const [, call] of [...toolCalls.entries()].sort((a, b) => a[1].index - b[1].index)) {
    yield {
      type: 'block-end', index: call.index,
      block: { type: 'tool-call', id: call.id || `call-${call.index}`, name: call.name, arguments: call.args },
    }
  }
  if (usage) yield { type: 'usage', usage }
  if (signal?.aborted) {
    yield { type: 'finish', reason: { kind: 'aborted', failure: { message: 'aborted', code: 'ABORTED' } } }
  } else if (finishReason === 'length') {
    yield { type: 'finish', reason: { kind: 'max-tokens' } }
  } else if (finishReason === 'tool_calls') {
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  } else if (finishReason === 'stop' || finishReason === 'content_filter') {
    yield { type: 'finish', reason: { kind: 'stop' } }
  } else {
    yield { type: 'finish', reason: { kind: 'error', failure: { message: String(finishReason), code: 'UNKNOWN' } } }
  }
}

/**
 * 让 provider 出现在 DS Bot 的「模型服务商」列表里。
 *
 * ## 为什么只注册 adapter 不够
 *
 * 那个列表遍历的是 `ctx.llm.listConfigurableProviders()`——**只认「可配置 provider」**。
 * `registerAdapter()` 只往 adapter 目录里写（模型目录 + 请求转发），不进这份清单，
 * 于是设置页永远看不到 ManageAPI。两条要**并存**：adapter 管目录与转发，
 * configurable 只管让它在列表里可见。
 *
 * ## 宿主的硬约束
 *
 * - `provider` / `displayName` / `settingsNs` 必须非空，`settingsPath` 不许有空段
 * - 同一个 provider 不能声明两次（重复直接抛错）
 * - **全有或全无**：一条不合格，整批都不注册
 * - 句柄随 fiber 释放，dispose 时调一下即可
 *
 * ## 取舍：只做「可见、可添加」，不动用户 profile
 *
 * `settingsPath` 指向的 profile 可能还不存在。宿主对这种「pi-ai 命名空间但没有 profile」
 * 的条目会放进 **addable（可添加）**——用户点一下就能加。先解决「列表里看不到」这个
 * 真问题；写用户 profile 是另一件事，要慎重，本轮不做。
 */
export const CONFIGURABLE_SETTINGS_NS = 'manage-api'

export function declareConfigurableProvider(llm, { providerId, displayName, settingsNs = CONFIGURABLE_SETTINGS_NS } = {}) {
  if (!llm || typeof llm.registerConfigurableProviders !== 'function') {
    return {
      ok: false,
      reason: 'no-registerConfigurableProviders',
      error: '宿主 llm 服务没有 registerConfigurableProviders',
    }
  }
  const entry = {
    provider: String(providerId || ''),
    displayName: String(displayName || ''),
    // **关键**：用插件自己的命名空间，绝不写 'llm-pi-ai'。写后者会掉进宿主官方
    // 模型层的配置 schema 与凭据校验（apiKeyEnv 报错、models 必填、写配置撞 HMR）。
    settingsNs: String(settingsNs || ''),
    // 默认网关指向根：配置来自插件自己的 config，**不写任何 provider 块**。
    settingsPath: [],
  }
  // 先按宿主规则自查：它那句英文报错用户看了也不知道要改什么
  if (!entry.provider || !entry.displayName || !entry.settingsNs) {
    return { ok: false, reason: 'invalid-entry', error: 'provider / displayName / settingsNs 不能为空' }
  }
  if (entry.settingsPath.some((segment) => !segment)) {
    return { ok: false, reason: 'invalid-entry', error: 'settingsPath 里不能有空段' }
  }
  try {
    const handle = llm.registerConfigurableProviders([entry])
    // 把 handle 一并返回：它带 .replace()，网关列表变化时用 replace 幂等重注册
    return { ok: true, handle: typeof handle === 'function' ? handle : null, dispose: typeof handle === 'function' ? handle : () => {} }
  } catch (error) {
    return { ok: false, reason: 'register-failed', error: String(error && error.message ? error.message : error) }
  }
}

/**
 * ManageAPI adapter：providerInfo/listModels/resolveModel/prepareCall/stream。
 * 构造参数全部显式传入，不偷外层作用域。
 */
export class ManageApiAdapter {
  #providerId
  #displayName
  #baseUrl
  #headers
  #getApiKey = null
  #staticKey = ''
  #fetchImpl
  #timeoutMs

  constructor({ providerId, displayName, baseUrl, apiKey, getApiKey, fetchImpl, timeoutMs } = {}) {
    this.#providerId = providerId || LLM_ADAPTER_DEFAULTS.providerId
    this.#displayName = displayName || LLM_ADAPTER_DEFAULTS.displayName
    this.#baseUrl = String(baseUrl || '').replace(/\/+$/, '')
    // 钥匙两种来源：直接给字符串（ManageAPI 仓库那套用 env/config），
    // 或给一个函数（fork：daemon 起来之后才知道网关 Key）
    this.#getApiKey = typeof getApiKey === 'function' ? getApiKey : null
    this.#staticKey = String(apiKey || '')
    this.#headers = Object.freeze({
      'content-type': 'application/json',
      authorization: `Bearer ${this.#staticKey}`,
    })
    this.#fetchImpl = fetchImpl || globalThis.fetch
    this.#timeoutMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : 120000
  }

  /** 每次请求现拼一次头：fork 里的 Key 是 daemon 就绪后才有的。 */
  async #freshHeaders() {
    let key = this.#staticKey
    if (!key && this.#getApiKey) {
      try {
        key = String((await this.#getApiKey()) || '')
        this.#lastKeyError = ''
      } catch (error) {
        // 把底层真实原因留下来：以前这里 catch 之后统一抛一句固定文案，
        // 排查时完全看不出是「daemon 没起」还是「没有启用 Key」还是「接口超时」。
        this.#lastKeyError = String((error && error.message) || error)
        key = ''
      }
    }
    if (!key) {
      const detail = this.#lastKeyError ? `：${this.#lastKeyError}` : ''
      throw new Error(`ManageAPI 网关 Key 尚未就绪${detail}`)
    }
    return { 'content-type': 'application/json', authorization: `Bearer ${key}` }
  }

  /** 最近一次取 Key 失敗的真实原因（空串 = 上次是成功的）。给 /health 用。 */
  get lastKeyError() {
    return this.#lastKeyError
  }

  get wire() {
    return Object.freeze({ baseUrl: this.#baseUrl, headers: { ...this.#headers } })
  }

  providerInfo(provider) {
    const info = { id: provider, name: this.#displayName, models: [] }
    try {
      // 同步签名（DSH registerAdapter 同步调 providerInfo）；目录由 listModels 动态提供。
      info.models = Array.isArray(this.#cachedModels) ? this.#cachedModels.map((m) => m.id) : []
    } catch { /* 目录未就绪不影响注册 */ }
    return info
  }

  providerRetryPolicy(_provider) { return undefined }
  imageRequestPricing(_provider, _model) { return undefined }

  async listModels(provider, signal) {
    const rows = await fetchModelRows({
      baseUrl: this.#baseUrl, headers: await this.#freshHeaders(),
      fetchImpl: this.#fetchImpl, timeoutMs: this.#timeoutMs, signal,
    })
    // 裸名 + 站点条目（「模型名 · 站点名」）。网关已经把被忽略的模型与暂停的站筛掉了，
    // 这里不再自己判忽略名单——两处各判一次，迟早一处认得出、一处认不出。
    const { models, entryById } = expandModelRows(provider, rows)
    this.#cachedModels = models
    this.#siteIndex = entryById
    return models
  }

  async resolveModel(provider, model, signal) {
    const models = await this.listModels(provider, signal)
    const found = models.find((m) => m.id === model)
    if (!found) throw new Error(`ManageAPI 网关不存在模型 "${model}"（/v1/models 当前列出：${models.map((m) => m.id).join(', ') || '空'}）`)
    return found
  }

  async prepareCall(provider, model, signal) {
    const resolved = await this.resolveModel(provider, model, signal)
    const target = this.#targetOf(model)
    const headers = await this.#freshHeaders()
    if (target.providerId) headers[PIN_HEADER] = target.providerId
    return {
      model: resolved,
      baseUrl: this.#baseUrl,
      headers,
      stream: (options) => this.stream(options),
    }
  }

  /**
   * 模型 id → 真正要发给网关的模型名 + 钉住哪一家。
   *
   * 站点条目（`<modelId>:<suffix>`）剥掉后缀、带上 providerId；裸名原样、不带头。
   * 索引来自最近一次 listModels；会话里存着老 id、网关又刚重启时索引可能是空的，
   * 这时按后缀反查一遍（后缀是 providerId 的稳定派生，不依赖本次清单）。
   */
  #targetOf(model) {
    const id = String(model ?? '')
    const hit = this.#siteIndex.get(id)
    if (hit) return hit
    const cut = id.lastIndexOf(':')
    if (cut > 0) {
      const suffix = id.slice(cut + 1)
      for (const entry of this.#siteIndex.values()) {
        if (entry.suffix === suffix) return { model: id.slice(0, cut), providerId: entry.providerId, suffix }
      }
    }
    return { model: id, providerId: '' }
  }

  async *stream(options) {
    const ctrl = new AbortController()
    const harnessSignal = options?.signal
    const onAbort = () => ctrl.abort()
    if (harnessSignal) {
      if (harnessSignal.aborted) ctrl.abort()
      else harnessSignal.addEventListener('abort', onAbort, { once: true })
    }
    const timer = setTimeout(() => ctrl.abort(), this.#timeoutMs)
    let response
    try {
      // 站点条目在这里还原：发给上游的是**真实模型名**，钉站靠请求头。
      // 不把后缀写进 model 字段——中转站没有这个模型，会把这一单判成 404。
      const target = this.#targetOf(options?.model)
      const body = toChatRequest(options || {}, { stream: true })
      body.model = target.model
      const headers = await this.#freshHeaders()
      if (target.providerId) headers[PIN_HEADER] = target.providerId
      response = await this.#fetchImpl(`${this.#baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: ctrl.signal,
      })
      yield* streamSse(response, { signal: harnessSignal })
    } catch (err) {
      yield {
        type: 'finish',
        reason: harnessSignal?.aborted
          ? { kind: 'aborted', failure: { message: messageOf(err), code: 'ABORTED' } }
          : { kind: 'error', failure: { message: messageOf(err), code: 'UNKNOWN' } },
      }
    } finally {
      clearTimeout(timer)
      if (harnessSignal) harnessSignal.removeEventListener('abort', onAbort)
    }
  }

  #lastKeyError = ''
  #cachedModels = []
  /** 站点条目 id → { model, providerId, suffix }（最近一次 listModels 的结果） */
  #siteIndex = new Map()
}

/** Key 解析：config.apiKey > MANAGE_API_GATEWAY_KEY > MANAGE_API_KEY。 */
export function resolveApiKey(config = {}, env = process.env) {
  const candidates = [
    ['config.apiKey', config.apiKey],
    ['MANAGE_API_GATEWAY_KEY', env.MANAGE_API_GATEWAY_KEY],
    ['MANAGE_API_KEY', env.MANAGE_API_KEY],
  ]
  for (const [source, value] of candidates) {
    if (typeof value === 'string' && value.trim() !== '') return { key: value.trim(), source }
  }
  return { key: '', source: null }
}

/**
 * 注册入口。仅在 ctx.llm 存在且有 registerAdapter 时注册；缺则软降级不抛。
 * 返回 disposer（幂等）。apiKey 全无则警告并跳过注册。
 */
export function registerLlmAdapter({ ctx, config = {}, runtime = {}, log = () => {} } = {}) {
  const noop = () => {}
  const llm = ctx && ctx.llm
  if (!llm || typeof llm.registerAdapter !== 'function') {
    log('ManageAPI LLM adapter：ctx.llm 不可用或没有 registerAdapter，软降级跳过')
    return noop
  }
  const { key, source } = resolveApiKey(config)
  if (!key) {
    log('ManageAPI LLM adapter：缺少 apiKey（config.apiKey / MANAGE_API_GATEWAY_KEY / MANAGE_API_KEY 均为空），跳过注册')
    return noop
  }
  const providerId = config.providerId || LLM_ADAPTER_DEFAULTS.providerId
  const displayName = config.displayName || LLM_ADAPTER_DEFAULTS.displayName
  const rawBase = runtime.loopbackBaseUrl || 'http://127.0.0.1:4319'
  const baseUrl = `${String(rawBase).replace(/\/+$/, '')}/v1`
  const adapter = new ManageApiAdapter({
    providerId, displayName, baseUrl, apiKey: key,
    fetchImpl: config.fetchImpl, timeoutMs: config.timeoutMs,
  })
  let disposed = false
  let disposeRegistration = noop
  try {
    disposeRegistration = llm.registerAdapter([providerId], adapter) || noop
    log(`ManageAPI LLM adapter：已注册 provider "${providerId}"（baseUrl=${baseUrl}，key 来源=${source}）`)
  } catch (err) {
    log(`ManageAPI LLM adapter 注册失败（软降级）：${messageOf(err)}`)
    return noop
  }
  return () => {
    if (disposed) return
    disposed = true
    try { if (typeof disposeRegistration === 'function') disposeRegistration() } catch { /* ignore */ }
  }
}
