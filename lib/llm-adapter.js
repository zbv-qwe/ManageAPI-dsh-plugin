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

/**
 * 模型清单缓存时长。15s 足够挡住「设置页 + 模型选择器」同一时刻的重复读取，
 * 又不至于让网关刚加的模型在界面上"消失"太久。
 */
export const MODEL_CACHE_TTL_MS = 15_000

export const LLM_ADAPTER_DEFAULTS = Object.freeze({
  providerId: 'manage-api-gw',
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
 * 推理档位不再「有才声明」：默认四档（low/medium/high/max），网关给了更精确的就用网关那份；
 * 只有用户明确「不支持推理」才不声明。
 *
 * 宿主的已知限制（别试图绕）：DSH 的 ProviderEditor 只对 llm-pi-ai / llm-deepseek 命名空间
 * 渲染可编辑字段；我们是 settingsNs=manage-api，那页的上下文/输出框**永远灰色不可编辑**。
 * 要改能力请用我们自己的面板（模型能力覆盖）。改 settingsNs 会撞宿主其它 provider，不做。
 *
 * @param {{name?:string, contextWindow?:number, maxTokens?:number, inputModalities?:string[],
 *   reasoningEfforts?:string[]}} extra
 */
function describeModel(provider, id, extra = {}) {
  const model = { provider, id, name: extra.name || id }
  if (Number.isInteger(extra.contextWindow) && extra.contextWindow > 0) {
    model.context = { contextWindow: extra.contextWindow }
  }
  // 最大输出同理：只有真值才写。目录/站点只给了上下文而没给最大输出时，这里就不写，
  // 让宿主用它自己的默认——绝不填 128K 这种编出来的数字。
  if (Number.isInteger(extra.maxTokens) && extra.maxTokens > 0) {
    model.defaultMaxTokens = extra.maxTokens
  }
  if (Array.isArray(extra.inputModalities) && extra.inputModalities.length > 0) {
    model.inputModalities = extra.inputModalities.slice()
  }
  // 档位：网关给了确切清单就用它；明确「不支持推理」（reasoning:false 或空数组）不声明；
  // 其余一律给默认四档——这是「只保证转发正确，不追问上游有没有」的口径。
  const rawEfforts = extra.reasoningEfforts
  const explicitOff = extra.reasoning === false || (Array.isArray(rawEfforts) && rawEfforts.length === 0)
  const efforts = explicitOff
    ? []
    : describeReasoningEfforts(Array.isArray(rawEfforts) && rawEfforts.length > 0 ? rawEfforts : DEFAULT_EFFORTS)
  if (efforts.length > 0) model.reasoning = { efforts }
  return model
}

/**
 * 默认推理档位：**所有模型都声明**，不管上游有没有这个参数。
 *
 * 用户口径（原话）：「不用管上游有没有，我们只要说我们下游请求了，上游只要有就能响应上就行，
 * 我们要保证请求转发正确。」所以这里不再看网关那行给没给档位，一律声明四档；
 * 上游真不认这个参数时由网关剥掉该字段重试一次（那边有容错），不会把请求打死。
 * 用户的明确设置（明确「不支持推理」）优先——那种情况不声明。
 */
const DEFAULT_EFFORTS = Object.freeze(['low', 'medium', 'high', 'max'])

/** 档位 id → 界面名：宿主只拿到 id 与 name，没 name 的会原样显示 id。 */
const EFFORT_LABELS = Object.freeze({
  none: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
})

/**
 * 把网关下发的档位 id 列表变成宿主认识的 `[{id, name}]`。
 * 去重、去空、保序——宿主会校验「id 非空且不重复」，重复会让整个模型元数据被拒。
 */
export function describeReasoningEfforts(values) {
  if (!Array.isArray(values)) return []
  const seen = new Set()
  const out = []
  for (const raw of values) {
    const id = String(raw ?? '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push({ id, name: EFFORT_LABELS[id.toLowerCase()] || id })
  }
  return out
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
  // 推理：把「网关说的」原样带出，默认档位由 describeModel 决定（那边才知道默认口径）。
  // reasoning=false 或空数组 = 明确不支持推理；null/缺失 = 没说，交给默认四档。
  const efforts = row?.reasoning_efforts ?? row?.reasoningEfforts
  if (row?.reasoning === false) out.reasoning = false
  if (Array.isArray(efforts)) out.reasoningEfforts = efforts.map(String)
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
export function siteSuffixes(providerIds = [], slugOf = null) {
  const suffixOf = new Map() // providerId → suffix
  const ownerOf = new Map() // suffix → providerId
  const clean = (v) => String(v || '').replace(/[^A-Za-z0-9_-]/g, '')
  for (const pid of providerIds) {
    if (!pid) continue
    // 优先用网关下发的站点短码（qiu / lvluo…）——网关按后缀钉站，两边必须同一个后缀。
    // 只有网关没给（空串）时才回退 providerId 后 8 位，兼容老网关。
    const slug = slugOf && slugOf.get ? String(slugOf.get(pid) || '').trim() : ''
    if (slug && !ownerOf.has(slug)) {
      ownerOf.set(slug, pid)
      suffixOf.set(pid, slug)
      continue
    }
    const full = clean(pid)
    if (!full) continue
    let suffix = full.slice(-8)
    if (ownerOf.has(suffix) && ownerOf.get(suffix) !== pid) suffix = full
    ownerOf.set(suffix, pid)
    suffixOf.set(pid, suffix)
  }
  return suffixOf
}

/** 从 /v1/models 各行里收「providerId → 站点短码」的映射（同行平行数组，同下标同一家）。 */
export function providerSlugMap(rows = []) {
  const map = new Map()
  for (const row of rows) {
    const ids = Array.isArray(row?.providerIds) ? row.providerIds : []
    const slugs = Array.isArray(row?.providerSlugs) ? row.providerSlugs : []
    ids.forEach((pid, i) => {
      const slug = String(slugs[i] || '').trim()
      if (pid && slug && !map.has(pid)) map.set(pid, slug)
    })
  }
  return map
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
  const suffixOf = siteSuffixes(allProviderIds, providerSlugMap(rows))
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
    // 推理档位：宿主只在模型声明过档位时才会带这个值；这里原样透传成上游的
    // reasoning_effort（OpenAI 系的字段名）。不认识的档位 id 不会走到这里。
    ...(typeof options.reasoningEffort === 'string' && options.reasoningEffort.trim()
      ? { reasoning_effort: options.reasoningEffort.trim() }
      : {}),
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

  /**
   * 模型目录。**带短缓存**：DS Bot 的设置页每次打开都会把所有 provider 的
   * `listModels` 走一遍（dsh-api-session-controller 的 buildModelCatalog），
   * 每次都真打网关的话，一次页面加载就是「几秒」。
   *
   * 缓存只压重复读，不改变语义：15 秒后照常重新问网关（面板刷新、换模型都在这个尺度内）。
   * 并发调用共享同一次请求，避免设置页 + 选择器同时打开时打两遍。
   */
  async listModels(provider, signal) {
    if (this.#modelCache && Date.now() - this.#modelCacheAt < MODEL_CACHE_TTL_MS) return this.#modelCache
    if (this.#modelInflight) return this.#modelInflight
    const run = this.#loadModels(provider, signal)
    this.#modelInflight = run
    try {
      return await run
    } finally {
      if (this.#modelInflight === run) this.#modelInflight = null
    }
  }

  async #loadModels(provider, signal) {
    const rows = await fetchModelRows({
      baseUrl: this.#baseUrl, headers: await this.#freshHeaders(),
      fetchImpl: this.#fetchImpl, timeoutMs: this.#timeoutMs, signal,
    })
    // 裸名 + 站点条目（「模型名 · 站点名」）。网关已经把被忽略的模型与暂停的站筛掉了，
    // 这里不再自己判忽略名单——两处各判一次，迟早一处认得出、一处认不出。
    const { models, entryById } = expandModelRows(provider, rows)
    this.#cachedModels = models
    this.#siteIndex = entryById
    // 记下「声明过推理档位」的模型 id：请求时据此决定要不要发 reasoning_effort。
    this.#reasoningModels = new Set(models.filter((m) => m.reasoning).map((m) => m.id))
    this.#modelCache = models
    this.#modelCacheAt = Date.now()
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
      // 只有声明过推理档位的模型才发 reasoning_effort：宿主选好的档位来自我们的声明，
      // 但清单缓存可能是空的（进程刚重启），那种情况下按「宿主只给声明过的档位」放行；
      // 明确记得这个模型不支持时，一律剥掉，避免上游 400。
      const supportsReasoning =
        this.#reasoningModels === null ||
        this.#reasoningModels.size === 0 ||
        this.#reasoningModels.has(String(options?.model ?? '')) ||
        this.#reasoningModels.has(String(target.model ?? ''))
      const outbound = supportsReasoning ? options || {} : { ...(options || {}), reasoningEffort: undefined }
      const body = toChatRequest(outbound, { stream: true })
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
  /** 清单短缓存：见 listModels 的注释 */
  #modelCache = null
  #modelCacheAt = 0
  #modelInflight = null
  /** 声明过推理档位的模型 id；null = 还没拉过清单 */
  #reasoningModels = null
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
