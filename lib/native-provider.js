/**
 * 把 ManageAPI 网关写进 profile，作为 llm-pi-ai 的一条**原生 provider**。
 *
 * ## 为什么需要这一层
 *
 * 宿主设置页的模型编辑器（`@deepseek-ai/dsh-client-ui-settings-models` 的
 * ProviderEditor）只对 `llm-deepseek` / `llm-pi-ai` 两个命名空间渲染可编辑字段；
 * 我们的 settingsNs 是自己插件条目 id，永远落在 `unknown` —— 那页只显示一行提示、
 * Apply 直接禁用。插件**占不到**别人的命名空间，所以只能像 Magpie 那样，把一条
 * provider 写进 `llm-pi-ai.providers`，让它由宿主原生渲染。
 *
 * ## 代价（写在最前面，别以后当成 bug）
 *
 * 这份模型清单是**网关 `/v1/models` 的副本**，可能与网关漂移。所以同步只做两件事：
 * 补上网关新增的模型、删掉网关已经没有的模型；**用户在这块里手改过的能力字段
 * （contextWindow / maxTokens / input / reasoningEfforts）一律保留**，绝不覆盖。
 * 想改能力还是去我们自己的面板（模型能力覆盖），那边才是真正的源头。
 *
 * ## 边界
 *
 * 只写 `providers[manage-api]` 一条；其它 provider（magpie 等）逐字节不动。
 */

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

/** 我们写进 llm-pi-ai 的 provider id（和插件自己的 adapter 路由 id 不同，避免撞槽位）。 */
export const NATIVE_PROVIDER_ID = 'manage-api'
export const NATIVE_DISPLAY_NAME = 'ManageAPI 网关'
/** 用户在 DSH 里可能手改的能力字段：同步时一律保留。 */
export const NATIVE_CAPABILITY_FIELDS = ['contextWindow', 'maxTokens', 'input', 'reasoningEfforts']

function firstDefined(...values) {
  for (const value of values) if (value !== undefined && value !== null && value !== '') return value
  return undefined
}

/**
 * `/v1/models` 的一行 → provider 里的一个模型条目。
 *
 * 网关按 models-meta 口径写 snake_case（context_window / max_tokens / input_modalities /
 * reasoning_efforts），这里同时兼容 camelCase。**没有真值就不写该字段**，绝不填 128K。
 */
export function nativeModelEntry(row) {
  const src = asRecord(row)
  const id = String(src.id || '').trim()
  if (!id) return null
  const entry = { id, name: String(src.name || id) }
  const contextWindow = firstDefined(src.context_window, src.contextWindow)
  if (Number.isInteger(Number(contextWindow)) && Number(contextWindow) > 0) entry.contextWindow = Number(contextWindow)
  const maxTokens = firstDefined(src.max_tokens, src.maxTokens)
  if (Number.isInteger(Number(maxTokens)) && Number(maxTokens) > 0) entry.maxTokens = Number(maxTokens)
  const modalities = firstDefined(src.input_modalities, src.inputModalities)
  if (Array.isArray(modalities) && modalities.length) entry.input = modalities.map((item) => String(item))
  const efforts = firstDefined(src.reasoning_efforts, src.reasoningEfforts)
  // 宿主 schema 要的是**对象映射**（id → 显示名），不是数组：
  //   实测报错 'reasoningEfforts expected false | { [key: "low"|"high"|...]: string } but got ["low",...]'
  // 形状照 profile 里 magpie 那份（low: low / high: high / max: max）抄。
  if (Array.isArray(efforts) && efforts.length) {
    // 宿主只认这几个键：off / minimal / low / medium / high / xhigh / max。
    // 我们网关口径里「关」写的是 none，要映射成 off；其它不认识的键直接丢，
    // 否则整条 provider 会被 schema 拒掉（实测报错 models[N].reasoningEfforts）。
    const ALLOWED = { off: 'off', minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' }
    const map = {}
    for (const item of efforts) {
      const raw = String(item || '').trim().toLowerCase()
      const id = raw === 'none' ? 'off' : raw
      if (ALLOWED[id]) map[id] = id
    }
    if (Object.keys(map).length) entry.reasoningEfforts = map
  }
  return entry
}

/**
 * 幂等合并：网关清单为准增删，但**已存在模型的字段一个都不覆盖**（用户手改的优先）。
 *
 * @param {Array<Record<string, unknown>>} existing provider 块里现有的 models
 * @param {Array<Record<string, unknown>>} incoming 网关 `/v1/models` 生成的条目
 * @returns {{models: Array<Record<string, unknown>>, added: number, removed: number, kept: number}}
 */
export function mergeNativeModels(existing, incoming) {
  const incomingList = Array.isArray(incoming) ? incoming.filter((item) => item && item.id) : []
  const existingList = Array.isArray(existing) ? existing.filter((item) => item && item.id) : []
  // 网关一个都没给 → 什么都不动（宁可保留旧清单，也不要一次网络抖动把用户配置清空）
  if (incomingList.length === 0) return { models: existingList.map((item) => ({ ...item })), added: 0, removed: 0, kept: existingList.length }
  const before = new Map(existingList.map((item) => [String(item.id), item]))
  const incomingIds = new Set(incomingList.map((item) => String(item.id)))
  let added = 0
  let kept = 0
  const models = incomingList.map((item) => {
    const hit = before.get(String(item.id))
    if (!hit) {
      added += 1
      return { ...item }
    }
    kept += 1
    // 已存在的模型：现存的字段优先（含用户手改的能力字段），网关只补它缺的
    return { ...item, ...hit }
  })
  const removed = existingList.filter((item) => !incomingIds.has(String(item.id))).length
  return { models, added, removed, kept }
}

/** 第 i 把 Key 对应的 provider id：第一把沿用 `manage-api`（向后兼容），其余 `manage-api-2`…（稳定序号）。 */
export function nativeProviderIdAt(index, baseId) {
  const base = String(baseId || NATIVE_PROVIDER_ID)
  const n = Number(index)
  return n <= 0 ? base : base + '-' + (n + 1)
}

/** 归我们托管的一族 provider id（默认键名；键名可自定义，实际用 nativeProviderPattern 现算）。 */
export const NATIVE_PROVIDER_PATTERN = /^manage-api(-\d+)?$/

function escapeRe(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 我们这一族 provider id 的正则：当前键名 + 上一次用的键名 + 默认键名，各自可带 `-N` 后缀。
 *
 * 为什么要带「上一次的键名」：用户改键名后要能把旧块清掉，否则 DSH 里会同时出现两条。
 * 只匹配这三个（各自 -N），绝不误删别人的 provider（例如 magpie）。
 */
export function nativeProviderPattern(baseId, previousBaseId) {
  const ids = [baseId, previousBaseId, NATIVE_PROVIDER_ID]
    .filter((value) => typeof value === 'string' && value !== '')
    .map(escapeRe)
  const unique = [...new Set(ids)]
  return new RegExp('^(' + unique.join('|') + ')(-\\d+)?$')
}

/**
 * 选哪些 Key 去写 provider：设置里选的（保序、去重）> 后端算出的 effective > 第一把可用。
 *
 * 只认 id，绝不碰明文。顺序直接决定 provider 后缀（第一把 `manage-api`、第二把
 * `manage-api-2`…）——所以「稳定」靠的是选择顺序，不是随机数。每把 Key 各拉一次
 * `/v1/models`，模型范围天生按该 Key 的权限隔离。
 */
export function pickNativeKeys(keys, selectedIds, effectiveIds) {
  const list = Array.isArray(keys) ? keys.filter((row) => row && typeof row === 'object') : []
  const usable = (row) => Boolean(row) && row.enabled !== false
  const pick = (ids) => {
    const out = []
    for (const id of Array.isArray(ids) ? ids : []) {
      if (id === undefined || id === null || String(id) === '') continue
      const hit = list.find((row) => String(row.id) === String(id))
      if (hit && usable(hit) && !out.includes(hit)) out.push(hit)
    }
    return out
  }
  let chosen = pick(selectedIds)
  if (chosen.length === 0) chosen = pick(effectiveIds)
  if (chosen.length === 0) {
    const first = list.find(usable)
    if (first) chosen = [first]
  }
  return chosen.map((row, index) => ({ key: row, providerId: nativeProviderIdAt(index) }))
}

/**
 * 多条 `/v1/models` 结果取并集（merged 模式的模型清单）。
 *
 * 同一 id 出现多次时保留「字段更全」的那条（字段数多者胜；一样多就保留先出现的，
 * 即选择顺序靠前那把 Key 的那条）。顺序 = 第一次出现的顺序，稳定可复现。
 *
 * 注意：并集不等于权限。DSH 一条 provider 只有一个 apiKey，所以合并后只有主 Key 在发请求，
 * 并集里超出主 Key 权限的模型会被网关拒（403/404）——UI 必须把这句话说清楚。
 */
export function mergeModelLists(lists) {
  const out = []
  const seen = new Map()
  for (const list of Array.isArray(lists) ? lists : []) {
    for (const item of Array.isArray(list) ? list : []) {
      if (!item || !item.id) continue
      const id = String(item.id)
      const hit = seen.get(id)
      if (!hit) {
        seen.set(id, item)
        out.push(item)
        continue
      }
      if (Object.keys(item).length > Object.keys(hit).length) {
        const at = out.indexOf(hit)
        if (at >= 0) out[at] = item
        seen.set(id, item)
      }
    }
  }
  return out
}

/** provider 块本体：路由字段 + 合并后的模型清单（apiKey 只在拿得到时写）。 */
export function buildNativeBlock(options) {
  const opts = asRecord(options)
  const merged = mergeNativeModels(opts.previous && asRecord(opts.previous).models, opts.models)
  const block = {
    displayName: String(opts.displayName || NATIVE_DISPLAY_NAME),
    api: String(opts.api || 'openai-completions'),
    baseURL: String(opts.baseURL || ''),
    models: merged.models,
  }
  if (opts.apiKey) block.apiKey = String(opts.apiKey)
  return { block, added: merged.added, removed: merged.removed, kept: merged.kept }
}

/** 写进配置时用的空壳：换成「没有 apiKey」也必须是合法路由。 */
function blockForWrite(block) {
  const next = { ...block }
  if (!next.displayName) next.displayName = NATIVE_DISPLAY_NAME
  if (!next.api) next.api = 'openai-completions'
  return next
}

/**
 * 控制器：读 profile 的现有 provider 块、写回合并结果、记状态。
 *
 * 所有 DSH 服务都**每次现取**（激活顺序不确定）；拿不到就返回可读的失败原因，
 * 绝不抛给宿主（一个同步写不进去不该让整个插件挂掉）。
 */
export function createNativeProvider(options) {
  const opts = asRecord(options)
  const ctx = opts.ctx
  const log = typeof opts.log === 'function' ? opts.log : () => {}
  const providerId = String(opts.providerId || NATIVE_PROVIDER_ID)
  /** 上一次成功写入用的键名（改键名时要靠它把旧块清掉）。 */
  let writtenBaseId = ''
  let status = { state: 'idle', models: 0, at: '', error: '', deferred: false }

  /** 找承载 providers 的那一行配置（通常是 llm-pi-ai；按形状找，不硬编码 id）。 */
  function findRow() {
    const configEditor = ctx && typeof ctx.get === 'function' ? ctx.get('configEditor', false) : false
    if (!configEditor || typeof configEditor.configuration !== 'function') return null
    const rows = configEditor.configuration()
    let best = null
    let bestCount = 0
    let shaped = null
    for (const row of Array.isArray(rows) ? rows : []) {
      const inherited = asRecord(row && row.inherited)
      const override = asRecord(row && row.override)
      const inheritedProviders = asRecord(inherited.providers)
      const overrideProviders = asRecord(override.providers)
      if (inheritedProviders[providerId] || overrideProviders[providerId]) return row
      if (!shaped && ('providers' in inherited || 'providers' in override)) shaped = row
      const count = Object.keys({ ...inheritedProviders, ...overrideProviders }).length
      if (count > bestCount) {
        best = row
        bestCount = count
      }
    }
    return shaped || best
  }

  /** 现在 profile 里这条 provider 的合并视图（继承层 + 覆盖层），没有就是 null。 */
  function read() {
    const row = findRow()
    if (!row) return null
    const inherited = asRecord(asRecord(row.inherited).providers)[providerId]
    const override = asRecord(asRecord(row.override).providers)[providerId]
    const base = { ...asRecord(inherited), ...asRecord(override) }
    return Object.keys(base).length ? base : null
  }

  /**
   * 写多条 provider（每把选中的 Key 一条）。
   *
   * - `entries`: `[{ providerId, baseURL, apiKey, models, displayName? }]`，顺序由选择顺序决定；
   * - 每条独立合并：用户手改的能力字段保留，只补新/删旧；
   * - **取消选中**的那条整块删掉（只删 `manage-api` / `manage-api-N` 这一族，别人的 provider 不动）；
   * - 一次 `edit` 里全做完：中途失败不会留下半套配置。
   *
   * HMR 事务里宿主管住配置，`configEditor.edit` 会抛 `HMR transactions cannot be nested`：
   * 那不是配置错，是时机错 —— 报 `deferred: true`，让调用方延后重试，**不按失败收摊**。
   */
  async function writeProviders(entries, options) {
    const writeOpts = asRecord(options)
    const baseId = String(writeOpts.baseId || providerId)
    const displayName = String(writeOpts.displayName || '')
    const list = Array.isArray(entries) ? entries.filter((item) => item && item.providerId) : []
    if (list.length === 0) {
      status = { state: 'failed', models: 0, at: new Date().toISOString(), error: '没有可写的 provider（没有可用 Key）', deferred: false, providers: [] }
      return { ok: false, ...status }
    }
    const configEditor = ctx && typeof ctx.get === 'function' ? ctx.get('configEditor', false) : false
    if (!configEditor || typeof configEditor.edit !== 'function') {
      status = { state: 'unavailable', models: 0, at: new Date().toISOString(), error: 'DSH 的 configEditor 服务不可用', deferred: false, providers: [] }
      return { ok: false, ...status }
    }
    const row = findRow()
    if (!row || !row.entry) {
      status = { state: 'unavailable', models: 0, at: new Date().toISOString(), error: 'profile 里找不到承载 providers 的配置行（llm-pi-ai）', deferred: false, providers: [] }
      return { ok: false, ...status }
    }
    // 冲突保护：新键名在 profile 里已被**别人的** provider 占用（magpie / 用户自己加的）就不写。
    // 我们只写覆盖层，所以继承层里出现的同名块一定不是我们的；覆盖层里我们自己写过的键名也放过。
    const inheritedMap = asRecord(asRecord(row.inherited).providers)
    const overrideMap = asRecord(asRecord(row.override).providers)
    const ownIds = new Set([providerId, writtenBaseId].filter(Boolean))
    if (!ownIds.has(baseId) && (inheritedMap[baseId] || overrideMap[baseId])) {
      status = {
        state: 'conflict',
        models: 0,
        at: new Date().toISOString(),
        error: '键名 ' + baseId + ' 已被其它 provider 占用，换个名字',
        deferred: false,
        providers: [],
        conflict: true,
        baseId,
      }
      return { ok: false, ...status }
    }
    let result = { added: 0, removed: 0, kept: 0, models: 0, providers: [] }
    try {
      await configEditor.edit(row.entry, (currentConfig, inheritedConfig) => {
        const current = asRecord(currentConfig)
        const inherited = asRecord(inheritedConfig)
        const currentProviders = { ...asRecord(current.providers) }
        const inheritedProviders = asRecord(inherited.providers)
        const keep = new Set(list.map((item) => String(item.providerId)))
        const managed = nativeProviderPattern(baseId, writtenBaseId)
        const summary = []
        let models = 0
        let added = 0
        let removed = 0
        let kept = 0
        for (const item of list) {
          const id = String(item.providerId)
          const previous = { ...asRecord(inheritedProviders[id]), ...asRecord(currentProviders[id]) }
          const label = item.displayName || displayName || NATIVE_DISPLAY_NAME
          const built = buildNativeBlock({
            ...item,
            // 显示名：主块用用户填的名字；同族第 2 条起加后缀，免得列表里两条一模一样
            displayName: id === baseId ? label : label + ' · ' + id.slice(baseId.length + 1),
            previous,
          })
          // provider 块是整体替换语义：只写 { models } 会把继承来的 api/baseURL 顶掉，所以合并回来
          currentProviders[id] = blockForWrite(built.block)
          models += built.block.models.length
          added += built.added
          removed += built.removed
          kept += built.kept
          summary.push({ providerId: id, models: built.block.models.length, added: built.added, removed: built.removed, kept: built.kept })
        }
        // 取消选中的那一族整块删掉。只删我们自己的 id（manage-api / manage-api-N），
        // 而且只删覆盖层里的——继承层里别人写的同名块我们不动（删了也会被继承层复活）。
        for (const id of Object.keys(currentProviders)) {
          if (keep.has(id)) continue
          if (!managed.test(id)) continue
          delete currentProviders[id]
        }
        result = { added, removed, kept, models, providers: summary }
        return { ...current, providers: currentProviders }
      })
    } catch (error) {
      const message = String(error && error.message ? error.message : error)
      const deferred = /transaction|HMR/i.test(message)
      status = { state: deferred ? 'deferred' : 'failed', models: 0, at: new Date().toISOString(), error: message, deferred, providers: [] }
      log(`原生 provider 写入${deferred ? '被 HMR 事务挡住（延后重试）' : '失败'}：${message}`)
      return { ok: false, ...status }
    }
    writtenBaseId = baseId
    status = { state: 'synced', models: result.models, at: new Date().toISOString(), error: '', deferred: false, providers: result.providers, baseId }
    return { ok: true, ...status, ...result }
  }

  /** 单条写入（兼容旧调用）：等于只选了一把 Key。 */
  async function write(input) {
    const data = asRecord(input)
    return writeProviders([{ ...data, providerId: data.providerId || providerId }])
  }

  /** 「用户接管」：关掉开关后不再写，但也不删走用户已有的块。 */
  function markManual(reason) {
    status = { state: 'manual', models: status.models || 0, at: new Date().toISOString(), error: String(reason || '已关闭自动同步，profile 里的块交给你自己管'), deferred: false }
    return { ok: true, ...status }
  }

  function snapshot() {
    return { ...status }
  }

  return { providerId, findRow, read, write, writeProviders, markManual, snapshot }
}
