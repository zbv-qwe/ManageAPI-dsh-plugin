/**
 * dsh-manage-api — Host 半边（插件宿主进程内运行）。
 *
 * ## 这一半负责什么
 *
 * 1. **daemon 生命周期**：attach-or-spawn、孤儿防护、卸载时只停自己起的那个（lib/daemon.js）
 * 2. **同源只读代理**：`/api/manage-api/*` → `127.0.0.1:4319/api/*`（lib/routes.js）
 * 3. **请求观测**：`llm/stream` waterfall 只做 tee，拿 usage/finish，不缓冲、不阻塞
 * 4. **用量回写**：非 ManageAPI 渠道的真实用量推给 daemon 记账（lib/ingest.js）
 * 5. **工具 / 提示词上下文 / 预算熔断**：lib/tools.js、lib/prompt.js、lib/budget.js
 *
 * ## 为什么这些必须在宿主进程里
 *
 * `llm/stream`、`systemPrompt.*`、`tools.*` 都是宿主进程内的服务/事件，daemon 作为独立进程
 * 一个都碰不到。daemon 负责「怎么调模型、调哪个站、记多少账」，插件负责「让 DSH 知道这些」。
 *
 * ## 依赖策略
 *
 * 全部用 `ctx.get(name, false)` 软取：webServer / tools / systemPrompt 缺失时其余部分照常工作，
 * 绝不因为一个增强能力缺失导致整个插件激活失败。
 */

import { createDaemonManager, probeHealth, daemonGet } from './daemon.js'
import { createNativeProvider, mergeModelLists, nativeModelEntry, nativeProviderIdAt, pickNativeKeys, NATIVE_PROVIDER_ID } from './native-provider.js'
import { ManageApiAdapter } from './llm-adapter.js'
import { verifyActionMap } from './tool-actions.js'
import { createBudget } from './budget.js'
import { createIngest } from './ingest.js'
import { createPromptContext } from './prompt.js'
import { registerRoutes } from './routes.js'
import { registerTools } from './tools.js'
import { registerCommands } from './commands.js'
import { createDshModel } from './dsh-models.js'
import { resolveRuntimeDir } from './runtime.js'
import { buildConfigSchema } from './config-schema.js'
import { readFileSync } from 'node:fs'

/** 自身元数据：/health 与面板显示真实版本，不再写死 */
// 必须每次 apply 时重新读：同一进程里插件热重载会复用同一个 ESM 模块实例，
// 模块顶层常量不会重新求值，版本号就会一直停在首次加载的那个。
function readOwnVersion() {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    return pkg.version || '0.0.0'
  } catch {
    return '0.0.0'
  }
}

export const name = 'dsh-manage-api'

/**
 * 宿主 Config：**它才让「模型服务商」列表认得出我们**。
 *
 * DS Bot 的设置镜像（settings.describe）只收「导出了 Config 且在跑的 profile 条目」；
 * 没有 Config 就没有 settings 命名空间，`registerConfigurableProviders` 声明的 provider
 * 会被前端 store 直接丢掉（ModelsSection：`namespace === undefined ? [] : ...`）——
 * 这正是以前「调了注册却仍不显示」的原因。
 *
 * 解析不到 schemastery 时导出 undefined：宿主按「没有 schema」处理，插件照常激活，
 * 只是 provider 不会出现在模型服务商页。绝不让这一层把整个插件拖死。
 */
let ConfigSchema
try {
  const schemastery = await import('@deepseek-ai/schemastery')
  const z = schemastery && (schemastery.default || schemastery)
  if (z && typeof z.object === 'function') ConfigSchema = buildConfigSchema(z)
} catch {
  ConfigSchema = undefined
}
export const Config = ConfigSchema

const DEFAULT_CONFIG = {
  /** 插件自身版本（/health 用），apply 时从 package.json 现读 */
  pluginVersion: '',
  port: 4319,
  /**
   * 默认自己拉 daemon：内嵌 runtime 之后「只装插件」就是完整产品——
   * 已有 daemon 就 attach（不会替代用户的实例），没有就 spawn 内嵌那份。
   * 想完全交给外部实例时置 false。
   */
  autoStart: true,
  runtimeDir: '',
  waitMs: 10_000,
  proxyEnabled: true,
  flushOnDispose: true,
  /** 把非 ManageAPI 渠道的真实用量回写给 daemon（避免界面里看不到那部分钱） */
  ingestExternalUsage: true,
  /** 是否把 ManageAPI 现状注入系统提示词上下文 */
  promptContext: true,
  /** 是否注册左侧栏图标 + 中央主面板（false 则只保留设置页分区） */
  mainPanel: true,
  /** DSH 里由本插件独占的 provider id（首次选模型时自动在 llm-pi-ai 里建出这一组） */
  dshProvider: 'manage-api-gw',
  /**
   * 把 ManageAPI 动态注册成 DSH 的 llm provider（lib/llm-adapter.js）。
   * 关掉则退回老路径：只能靠 dsh-models 把模型静态写进 profile。
   */
  llmAdapter: true,
  /** adapter 单次请求超时（毫秒）。长上下文流式请求要给够 */
  adapterTimeoutMs: 120000,
  /** 显式指定网关 Key；留空则从 daemon /api/state 里读第一把启用的 */
  apiKey: '',
  /**
   * 启动后自动清掉 profile 里那条老静态 provider 块（`llm-pi-ai.providers['dsh-manage-api']`）。
   * 默认关：删配置属于用户决定，必须显式打开，或手动 `/manage cleanup` 触发。
   */
  removeLegacyProviderBlock: false,
  /**
   * 原生 provider 同步（默认开）：把网关写进 profile 的 `llm-pi-ai.providers.manage-api`。
   * 宿主设置页只对 llm-pi-ai / llm-deepseek 渲染可编辑字段，写进这一层，那张卡里的
   * 上下文窗口 / 最大输出 / 输入模态 / 推理档位才是原生可编辑的（否则永远是灰的）。
   */
  nativeProvider: true,
  /** 预算（0 = 不设限）。超限后 tools.guard 拒绝一切工具调用，逼模型收尾 */
  budget: { sessionTokens: 0, dailyTokens: 0 },
}

const BUDGET_KEYS = ['sessionTokens', 'dailyTokens']

/**
 * @param {unknown} raw
 */
function normalizeConfig(raw) {
  const cfg = { ...DEFAULT_CONFIG, budget: { ...DEFAULT_CONFIG.budget } }
  if (raw && typeof raw === 'object') {
    for (const key of Object.keys(DEFAULT_CONFIG)) {
      if (key === 'budget') continue
      if (raw[key] !== undefined && raw[key] !== null) cfg[key] = raw[key]
    }
    if (raw.budget && typeof raw.budget === 'object') {
      for (const key of BUDGET_KEYS) {
        const value = Number(raw.budget[key])
        if (Number.isFinite(value) && value > 0) cfg.budget[key] = Math.round(value)
      }
    }
  }
  cfg.port = Number(cfg.port) || 4319
  cfg.autoStart = Boolean(cfg.autoStart)
  cfg.proxyEnabled = Boolean(cfg.proxyEnabled)
  cfg.flushOnDispose = Boolean(cfg.flushOnDispose)
  cfg.ingestExternalUsage = cfg.ingestExternalUsage !== false
  cfg.promptContext = cfg.promptContext !== false
  cfg.mainPanel = cfg.mainPanel !== false
  cfg.dshProvider = typeof cfg.dshProvider === 'string' && cfg.dshProvider.trim() ? cfg.dshProvider.trim() : 'manage-api-gw'
  cfg.llmAdapter = cfg.llmAdapter !== false
  cfg.adapterTimeoutMs = Number(cfg.adapterTimeoutMs) > 0 ? Number(cfg.adapterTimeoutMs) : 120000
  cfg.apiKey = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : ''
  cfg.removeLegacyProviderBlock = cfg.removeLegacyProviderBlock === true
  cfg.nativeProvider = cfg.nativeProvider !== false
  cfg.waitMs = Number(cfg.waitMs) || 10_000
  cfg.pluginVersion = readOwnVersion()
  return cfg
}

/**
 * @param {any} ctx
 */
export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)

  // 工具动作映射必须与写白名单一致。漂移了就**直接启动失败**：两套口径比没有更糟
  // （模型以为能写，实际被白名单 403；或者反过来，绕过了本该拒绝的路径）。
  const actionCheck = verifyActionMap()
  if (!actionCheck.ok) {
    throw new Error(
      `工具动作映射与 lib/write-proxy.js 的 WRITE_RULES 不一致（白名单只有那一份）：${actionCheck.problems.join('；')}`,
    )
  }

  const log = (...args) => {
    try {
      const logger = typeof ctx.logger === 'function' ? ctx.logger('dsh-manage-api') : null
      if (logger && typeof logger.info === 'function') logger.info(...args)
      else console.log('[dsh-manage-api]', ...args)
    } catch {
      /* 日志失败不影响功能 */
    }
  }

  const runtime = resolveRuntimeDir(config.runtimeDir)
  if (!runtime.dir) {
    log('找不到 ManageAPI 运行时，插件降级为「仅本地只读」：', runtime.tried.join(' | '))
  } else {
    log(`运行时目录：${runtime.dir}（来源 ${runtime.source}）`)
  }

  const manager = createDaemonManager({
    port: config.port,
    autoStart: config.autoStart && Boolean(runtime.dir),
    runtimeDir: runtime.dir,
    runtimeSource: runtime.source,
    waitMs: config.waitMs,
    flushOnDispose: config.flushOnDispose,
    log,
  })

  // ── 原生 provider：把网关写进 profile 的 llm-pi-ai.providers['manage-api'] ──
  //
  // 为什么不是「注册成 llm-pi-ai 命名空间」：命名空间归宿主自己的 llm-pi-ai 插件所有，
  // 插件的 settingsNs 只能是自己条目 id。唯一能让那张卡变成可编辑的办法，就是像 Magpie
  // 那样在 profile 里放一条原生 provider —— 这份模型清单是网关的副本，会漂移，所以同步
  // 只补新/删旧，用户在卡里手改过的能力字段一律保留（见 lib/native-provider.js 头注释）。
  const nativeProvider = createNativeProvider({ ctx, log })
  let nativeSyncTimer = null
  let nativeSyncTries = 0
  let nativeLastKeyIndex = 0

  /** 用某一把网关 Key 拉一次 /v1/models（拿不到就返回 []，由调用方决定跳过还是报错）。 */
  async function listModelsWithKey(apiKey) {
    try {
      const res = await fetch('http://127.0.0.1:' + config.port + '/v1/models', {
        headers: { Authorization: 'Bearer ' + apiKey },
        signal: AbortSignal.timeout(8000),
      })
      if (!res.ok) return { ok: false, error: '网关 /v1/models HTTP ' + res.status, models: [] }
      const body = await res.json().catch(() => null)
      const rows = Array.isArray(body && body.data) ? body.data : []
      return { ok: true, models: rows.map(nativeModelEntry).filter(Boolean) }
    } catch (error) {
      return { ok: false, error: String(error && error.message ? error.message : error), models: [] }
    }
  }

  /**
   * 选中的每把 Key 各拉一次 `/v1/models`、各写一条 provider。
   *
   * 模型范围天生按 Key 的权限隔离（Key 级 modelAccess 由网关自己裁），插件不重复算一遍。
   * 没选任何 Key 时按「自动挑第一把可用」并在结果里标 auto=true，面板据此提示。
   * 任何失败都返回对象，绝不抛给宿主；**日志与返回值里都没有 Key 明文**（只报序号）。
   */
  async function syncNativeProvider(options) {
    if (!config.nativeProvider) return nativeProvider.markManual('已关闭自动同步（nativeProvider=false），profile 里那块交给你自己管')
    try {
      await manager.start()
      const stateRes = await daemonGet(config.port, '/api/state?light=1')
      const stateBody = (stateRes && stateRes.ok && stateRes.body) || {}
      const settings = stateBody.settings || {}
      const selectedIds = Array.isArray(settings.nativeProviderKeyIds)
        ? settings.nativeProviderKeyIds
        : (settings.nativeProviderKeyId ? [settings.nativeProviderKeyId] : [])
      const effectiveIds = Array.isArray(stateBody.nativeProviderKeyEffectiveIds) ? stateBody.nativeProviderKeyEffectiveIds : []
      const gateway = stateBody.gateway || {}
      const keys = Array.isArray(gateway.keys) ? gateway.keys : []
      // 三层兜底：设置里选的 → 后端算的 effective → 第一把可用；顺序决定 provider 后缀
      const picked = pickNativeKeys(keys, selectedIds, effectiveIds)
      if (picked.length === 0) {
        return { ok: false, state: 'no-key', error: '网关里没有启用的 Key（先在面板创建一把）', deferred: false, auto: true }
      }
      const baseURL = 'http://127.0.0.1:' + config.port + '/v1'
      const mode = String(settings.nativeProviderMode || 'per-key') === 'merged' ? 'merged' : 'per-key'
      // 键名/显示名都可以在面板改（后端只存与校验），这里以设置为准
      const baseId = String(stateBody.nativeProviderId || settings.nativeProviderId || NATIVE_PROVIDER_ID)
      const displayName = String(stateBody.nativeProviderName || settings.nativeProviderName || '')
      const listed = []
      const failures = []
      for (const item of picked) {
        const result = await listModelsWithKey(item.key.key)
        if (!result.ok) {
          failures.push({ providerId: item.providerId, error: result.error })
          continue
        }
        if (result.models.length === 0) {
          failures.push({ providerId: item.providerId, error: '这个 Key 拉不到任何模型' })
          continue
        }
        listed.push({ item, models: result.models })
      }
      if (listed.length === 0) {
        return { ok: false, state: 'failed', error: failures[0] ? failures[0].error : '网关 /v1/models 没有返回模型', deferred: false, failures }
      }
      let entries
      if (mode === 'merged') {
        // 合并模式：只写一条 manage-api，models = 全部选中 Key 的并集；
        // 发请求只用主 Key（DSH 一条 provider 只有一个 apiKey），超出主 Key 权限的模型会被网关拒。
        const mergedId = stateBody.nativeProviderMergedKeyEffectiveId || settings.nativeProviderMergedKeyId || ''
        const primary = picked.find((item) => String(item.key.id) === String(mergedId)) || picked[0]
        entries = [{
          providerId: baseId,
          baseURL,
          apiKey: primary.key.key,
          models: mergeModelLists(listed.map((row) => row.models)),
        }]
      } else {
        entries = listed.map(({ item, models }, index) => ({ providerId: nativeProviderIdAt(index, baseId), baseURL, apiKey: item.key.key, models }))
      }
      nativeLastKeyIndex = entries.length
      const result = await nativeProvider.writeProviders(entries, { baseId, displayName })
      return { ...result, mode, baseId, displayName: displayName || undefined, keyCount: listed.length, auto: selectedIds.length === 0, failures }
    } catch (error) {
      return { ok: false, state: 'failed', error: String(error && error.message ? error.message : error), deferred: false }
    }
  }

  /**
   * 被宿主 HMR 事务挡住时延后重试（那种情况不是失败，是时候不对）。
   * 有上限、有 unref：不会把进程一直吊着，也不会无限重试。
   */
  function scheduleNativeRetry(result) {
    if (!result || result.deferred !== true) return
    if (nativeSyncTries >= 20 || nativeSyncTimer) return
    nativeSyncTries += 1
    nativeSyncTimer = setTimeout(() => {
      nativeSyncTimer = null
      syncNativeProvider()
        .then((next) => scheduleNativeRetry(next))
        .catch(() => {})
    }, 3000)
    if (nativeSyncTimer && typeof nativeSyncTimer.unref === 'function') nativeSyncTimer.unref()
  }

  // ── 生命周期：所有注册都放 ctx.effect，卸载时按序回收 ──────────────
  ctx.effect(() => {
    // 不 await：激活阶段不能阻塞（daemon 冷启动可能要几秒）
    manager
      .start()
      // daemon 就绪后立刻刷新提示词文本，否则要等下一次 30s 轮询才纠正「未运行」
      .then(() => promptContext.refresh())
      // 原生 provider 同步排在 daemon 就绪之后；HMR 期间被拒就延后重试，不阻塞启动
      .then(() => syncNativeProvider().then((result) => scheduleNativeRetry(result)))
      // 显式开关才清旧块：默认关，删除用户配置这件事必须有人点头（或手动 /manage cleanup）。
      // 热重载时 configEditor.edit 会撞宿主的事务（HMR transactions cannot be nested），
      // 那种情况**不是失败**，是「时候不对」——退到事务外重试几次。
      .then(() => {
        if (!config.removeLegacyProviderBlock) return null
        if (typeof cleanupLegacyProvider !== 'function') return null
        return runLegacyCleanupWithRetry(cleanupLegacyProvider)
      })
      .catch((err) => log('daemon 启动失败：', String(err && err.message ? err.message : err)))
    return () => manager.dispose().catch(() => {})
  }, 'manage-api: daemon lifecycle')

  // ── 会话用量累加器（内存，供 chip / 工具 / 预算读）───────────────
  const streamStats = new Map() // sessionId -> { tokens, calls, lastAt, model }

  const budget = createBudget({ config, streamStats, log })
  const ingest = createIngest({
    port: config.port,
    enabled: config.ingestExternalUsage,
    getMode: () => manager.snapshot().mode,
    log,
  })
  const promptContext = createPromptContext({
    port: config.port,
    budget,
    getMode: () => manager.snapshot().mode,
    log,
  })

  // ── DSH provider 接入（把选中的模型写进 DSH 的 manage-api 模型列表 + 默认模型）──
  const dshModel = createDshModel({
    ctx,
    provider: config.dshProvider,
    baseUrl: () => 'http://127.0.0.1:' + config.port + '/v1',
    log,
  })

  // ── LLM adapter：把 ManageAPI 动态注册成 DSH 的 llm provider ──────
  //
  // 与上面的 dshModel 是两条互补路径，不是重复：dshModel 把某个模型 id 静态写进
  // profile 的 providers 配置（能设默认模型）；adapter 让整个网关直接成为 provider，
  // 模型目录每次问 /v1/models、请求直连网关，不改用户 profile。两条都开也不冲突。
  /**
   * LLM adapter 注册：带可观测阶段 + 重试，不做一次性判断。
   *
   * 为什么不能只 `ctx.inject(['llm'], cb)` 一把梭：激活时机可能早于 llm 服务就绪，
   * webServer 那段注释里已经踩过同一个坑（一次性 ctx.get → 永久跳过）。
   * 这里的阶段会直接写进 /health 的 llmAdapter.phase，装上去就能看出卡在哪一步：
   *   idle → apply-no-llm → inject-entered → inject-no-llm/no-registerAdapter
   *        → registered / register-failed / retry-exhausted
   */
  let adapterState = {
    registered: false,
    phase: 'idle',
    provider: config.dshProvider,
    error: '',
    // 「模型服务商」列表里的声明状态（registerConfigurableProviders）
    configurable: false,
    configurablePhase: 'idle',
    configurableError: '',
    // 模型发现（registerModelDiscovery）：只服务设置页的「获取可用模型」按钮
    discovery: false,
    discoveryError: '',
    // 声明用的 settings 命名空间（= 本插件在 profile 里的条目 id）+ 插槽路径
    settingsNs: '',
    settingsPath: ['provider'],
    // Config 是否真的拿到了（拿不到 → 名单里不会出现我们，见文件头注释）
    configReady: Boolean(Config),
    // 最近一次清理旧静态块的结果
    legacy: { phase: 'idle', removed: false, error: '' },
    // 最近一次刷新静态块模型清单的结果（手动入口用，静态块删掉后自动变成 no-block）
    refreshPhase: 'idle',
    refreshError: '',
    // 最近一次取网关 Key 失败的真实原因（空 = 正常）
    apiKeyError: '',
  }
  let adapterDispose = null
  let adapterHandle = null
  let configurableHandle = null
  let configurableDispose = null
  let discoveryDispose = null
  let adapter = null
  let retryTimer = null
  let retries = 0
  /** 手动刷新静态块 models 的入口（给工具用；undefined = adapter 未启用） */
  let refreshModels = null
  /** 删掉旧静态 provider 块的入口（/manage cleanup 与人命令/开关用；undefined = adapter 未启用） */
  let cleanupLegacyProvider = null

  /**
   * 声明用的 settings 命名空间：**必须等于本插件在 profile 里的条目 id**。
   * 宿主的设置镜像按 `entry.options.id` 建命名空间，写死 'manage-api' 一旦安装时换了
   * 条目 id 就会指到一个不存在的命名空间 —— provider 又会被列表丢掉。
   * 拿不到 fiber 时退回包名，绝不空串（空串会被 registerConfigurableProviders 直接拒）。
   */
  const settingsNs = String(
    (ctx.fiber && ctx.fiber.entry && ctx.fiber.entry.options && ctx.fiber.entry.options.id) || name || 'manage-api',
  )
  adapterState.settingsNs = settingsNs

  if (config.llmAdapter) {
    // 取 Key 成功一次就记 60s：设置页每次打开都会把每个 provider 的 listModels 跑一遍，
    // 每次都去问 daemon `/api/state` 是「模型页要等几秒」的一半原因（另一半在 adapter 的清单缓存）。
    let keyCache = { key: '', at: 0 }
    const getApiKey = async () => {
      if (config.apiKey) return config.apiKey
      if (keyCache.key && Date.now() - keyCache.at < 60_000) return keyCache.key
      // daemonGet 返回的是 {ok, status, body} 信封，真正的内容在 body 里。
      // 早先这里直接把信封当 state 用（state.gateway 恒为 undefined），于是
      // 永远取不到 Key、永远抛「Key 尚未就绪」——配置块建不出来的真正原因。
      const result = await daemonGet(config.port, '/api/state?light=1')
      if (!result || !result.ok) {
        throw new Error(`daemon 未就绪：${(result && result.error) || '拿不到 /api/state'}`)
      }
      const state = result.body || {}
      const keys = Array.isArray(state.gateway && state.gateway.keys) ? state.gateway.keys : []
      const hit = keys.find((k) => k && k.enabled && k.key)
      if (!hit) throw new Error('daemon 里没有启用的网关 Key（先在面板里创建/启用一把）')
      keyCache = { key: hit.key, at: Date.now() }
      return hit.key
    }
    // 「模型服务商」卡片里填的 baseURL 是**真生效**的：填了按它发请求，留空用本机网关。
    // 只在卡片上放一个不起作用的字段，比不放更糟。
    const configuredBaseURL = String((config.provider && config.provider.baseURL) || '').trim().replace(/\/+$/, '')
    const gatewayBaseUrl = configuredBaseURL || 'http://127.0.0.1:' + config.port + '/v1'
    adapter = new ManageApiAdapter({
      providerId: config.dshProvider,
      displayName: 'ManageAPI 网关',
      baseUrl: gatewayBaseUrl,
      getApiKey,
      timeoutMs: config.adapterTimeoutMs,
    })

    /**
     * 手动刷新**老静态块**里的模型清单：**只换 models 字段**，其它字段一字不动。
     *
     * 现状：模型清单已经由 adapter 实时取自网关，这个入口只为兼容老面板的
     * 「保存并刷新清单」按钮保留；profile 里没有那个块时直接返回 no-block。
     *
     * 规矩：
     * - 只在块**已存在**时替换 models；块不存在就返回 no-block，绝不新建（避免复活写配置那套）。
     * - 其它字段（displayName/api/baseURL/…）原样保留，绝不写 apiKeyEnv。
     * - 幂等：模型 id/name 序列一致就 changed:false，不触发配置写入。
     * - 失败软降级：任何异常都返回 {ok:false, reason, error}，不抛给调用方。
     */
    refreshModels = async () => {
      const configEditor = ctx.get ? ctx.get('configEditor', false) : false
      if (!configEditor || typeof configEditor.edit !== 'function') {
        adapterState = { ...adapterState, refreshPhase: 'no-config-editor', refreshError: 'configEditor 不可用' }
        return { ok: false, reason: 'no-config-editor', error: 'DSH 的 configEditor 服务不可用，无法刷新 models' }
      }
      const row = typeof dshModel.findRow === 'function' ? dshModel.findRow() : null
      if (!row) {
        adapterState = { ...adapterState, refreshPhase: 'no-row', refreshError: '找不到承载 providers 的配置行' }
        return { ok: false, reason: 'no-row', error: 'DSH 配置里找不到承载 llm providers 的配置行' }
      }
      let models = []
      try {
        const listed = await adapter.listModels(config.dshProvider)
        models = (Array.isArray(listed) ? listed : [])
          .map((m) => {
            const id = String((m && m.id) || '').trim()
            if (!id) return null
            const name = String((m && m.name) || '').trim()
            return name && name !== id ? { id, name } : { id }
          })
          .filter(Boolean)
      } catch (error) {
        const msg = String(error && error.message ? error.message : error)
        adapterState = { ...adapterState, refreshPhase: 'no-models', refreshError: msg }
        return { ok: false, reason: 'no-models', error: msg }
      }
      if (models.length === 0) {
        adapterState = { ...adapterState, refreshPhase: 'no-models', refreshError: '网关当前没有任何模型' }
        return { ok: false, reason: 'no-models', error: '网关当前没有任何模型（/v1/models 为空）' }
      }
      let outcome = { changed: false, reason: 'no-block', modelCount: 0 }
      try {
        await configEditor.edit(row.entry, (currentConfig) => {
          const current = currentConfig && typeof currentConfig === 'object' && !Array.isArray(currentConfig) ? currentConfig : {}
          const providers = { ...(current.providers && typeof current.providers === 'object' ? current.providers : {}) }
          const block = providers[config.dshProvider]
          if (!block || typeof block !== 'object' || Object.keys(block).length === 0) {
            outcome = { changed: false, reason: 'no-block', modelCount: 0 }
            return current
          }
          const before = Array.isArray(block.models) ? block.models : []
          const same = before.length === models.length
            && before.every((m, i) => String((m && m.id) || '') === models[i].id && String((m && m.name) || '') === String(models[i].name || ''))
          if (same) {
            outcome = { changed: false, reason: 'unchanged', modelCount: models.length }
            return current
          }
          // 只换 models —— displayName/api/baseURL/其它字段原样保留
          providers[config.dshProvider] = { ...block, models }
          outcome = { changed: true, reason: 'refreshed', modelCount: models.length }
          return { ...current, providers }
        })
      } catch (error) {
        const msg = String(error && error.message ? error.message : error)
        adapterState = { ...adapterState, refreshPhase: 'edit-failed', refreshError: msg }
        return { ok: false, reason: 'edit-failed', error: msg }
      }
      adapterState = {
        ...adapterState,
        refreshPhase: outcome.reason,
        refreshError: outcome.reason === 'no-block' ? '静态块不存在（不会新建，避免复活写配置）' : '',
      }
      return { ok: true, ...outcome, models: models.map((m) => m.id) }
    }

    /**
     * 交给宿主「模型服务商」页的那一条声明。
     *
     * - `settingsPath: ['provider']`：卡片只编辑 Config 里的 provider 段；
     * - `declared: false`：这条路由是我们的 adapter 自己注册的，不是「只在配置里声明」；
     * - `defaultBaseURL`：profile 没写 baseURL 时卡片显示的默认端点。
     */
    const providerEntry = () => ({
      provider: config.dshProvider,
      displayName: 'ManageAPI 网关',
      settingsNs,
      settingsPath: ['provider'],
      declared: false,
      defaultBaseURL: gatewayBaseUrl,
    })

    let discoveryRegistered = false

    /**
     * 声明「可配置 provider」+ 模型发现。两条都必须**紧跟 registerAdapter**：
     * 列表页按声明渲染，选择器按 adapter 的 listModels 渲染，缺一条就只剩一半。
     *
     * 全部 try/catch 自隔离：声明失败只影响「列表里看不看得到」，绝不影响模型调用本身，
     * 也绝不把异常抛回宿主（一个 provider 声明炸掉整页是最不可接受的降级）。
     */
    const tryDeclare = (llm, phase) => {
      if (!llm || !adapterState.registered) return false
      if (typeof llm.registerConfigurableProviders !== 'function') {
        adapterState = {
          ...adapterState,
          configurable: false,
          configurablePhase: phase + ':no-registerConfigurableProviders',
          configurableError: '宿主 llm 服务没有 registerConfigurableProviders',
        }
        return false
      }
      try {
        const entry = providerEntry()
        if (configurableHandle && typeof configurableHandle.replace === 'function') {
          configurableHandle.replace([entry])
          adapterState = { ...adapterState, configurable: true, configurablePhase: 'replaced', configurableError: '' }
        } else {
          configurableHandle = llm.registerConfigurableProviders([entry]) || null
          configurableDispose = typeof configurableHandle === 'function' ? configurableHandle : null
          adapterState = { ...adapterState, configurable: true, configurablePhase: 'declared', configurableError: '' }
          log(`llm provider 声明：${config.dshProvider} → 设置命名空间 ${settingsNs}（settingsPath=provider）`)
        }
      } catch (error) {
        const msg = String(error && error.message ? error.message : error)
        adapterState = { ...adapterState, configurable: false, configurablePhase: phase + ':register-failed', configurableError: msg }
        log('llm provider 声明失败（软降级，不影响模型调用）：', msg)
        return false
      }

      // 模型发现只服务设置页的「获取可用模型」按钮（用户点了才发请求），不参与页面加载。
      if (!discoveryRegistered && typeof llm.registerModelDiscovery === 'function') {
        try {
          const dispose = llm.registerModelDiscovery(settingsNs, async (request, signal) => {
            const listed = await adapter.listModels(config.dshProvider, signal)
            return (Array.isArray(listed) ? listed : []).map((m) => ({
              id: String(m.id),
              ...(m.name && m.name !== m.id ? { name: String(m.name) } : {}),
              ...(m.context && Number.isInteger(m.context.contextWindow) ? { contextWindow: m.context.contextWindow } : {}),
              ...(Number.isInteger(m.defaultMaxTokens) ? { maxTokens: m.defaultMaxTokens } : {}),
              ...(Array.isArray(m.inputModalities) ? { inputModalities: [...m.inputModalities] } : {}),
            }))
          })
          discoveryDispose = typeof dispose === 'function' ? dispose : null
          discoveryRegistered = true
          adapterState = { ...adapterState, discovery: true, discoveryError: '' }
        } catch (error) {
          const msg = String(error && error.message ? error.message : error)
          adapterState = { ...adapterState, discovery: false, discoveryError: msg }
          log('llm modelDiscovery 注册失败（软降级）：', msg)
        }
      }
      return adapterState.configurable
    }

    /**
     * 删掉 profile 里那条**老静态 provider 块**（`llm-pi-ai.providers['dsh-manage-api']`）。
     *
     * 为什么必须走 configEditor 的读-改-写：profile 的 cordis.patch.yml 里有 `!!js`
     * 自定义标签，用通用 YAML 工具按字符串删块会把边界算错、切坏结构（出过一次事故）。
     * configEditor.edit 是宿主自己的加载器路径，改的是解析后的配置树，不碰原始文本。
     *
     * 规矩：
     * - 只删**用户层（override）**里的那块；继承层（插件自带默认）里的不归我们删，直接拒绝；
     * - 块不存在 → no-block，不是失败；
     * - 删完**回读确认**：配置树里真的没有这个 provider 才算 removed；
     * - 绝不新建、绝不顺手改别的 provider。
     */
    const LEGACY_PROVIDER_ID = 'dsh-manage-api'
    const legacyProvidersOf = (row) => {
      const inherited = row && row.inherited && typeof row.inherited === 'object' ? row.inherited : {}
      const override = row && row.override && typeof row.override === 'object' ? row.override : {}
      const inheritedProviders = inherited.providers && typeof inherited.providers === 'object' ? inherited.providers : {}
      const overrideProviders = override.providers && typeof override.providers === 'object' ? override.providers : {}
      return { inheritedProviders, overrideProviders }
    }
    const removeLegacyProviderBlock = async () => {
      const settle = (phase, removed, error = '') => {
        // ok 只表示「意图达成」：删掉了，或者本来就没有。其它阶段都是没删成。
        const ok = phase === 'removed' || phase === 'no-block'
        adapterState = { ...adapterState, legacy: { phase, removed, error } }
        return { ok, removed, reason: phase, error }
      }
      const configEditor = ctx.get ? ctx.get('configEditor', false) : false
      if (!configEditor || typeof configEditor.edit !== 'function' || typeof configEditor.configuration !== 'function') {
        return settle('no-config-editor', false, 'DSH 的 configEditor 服务不可用，无法改配置')
      }
      const rows = Array.isArray(configEditor.configuration()) ? configEditor.configuration() : []
      let target = null
      for (const row of rows) {
        const { inheritedProviders, overrideProviders } = legacyProvidersOf(row)
        if (overrideProviders[LEGACY_PROVIDER_ID] || inheritedProviders[LEGACY_PROVIDER_ID]) {
          target = row
          break
        }
      }
      if (!target) return settle('no-block', false)
      const { inheritedProviders, overrideProviders } = legacyProvidersOf(target)
      if (!overrideProviders[LEGACY_PROVIDER_ID]) {
        // 只在继承层：那是某个包自带的默认，改用户层没意义，也不该由插件动。
        return settle('base-layer', false, '旧块来自继承层（不是用户配置），插件不删')
      }
      try {
        await configEditor.edit(target.entry, (currentConfig) => {
          const current = currentConfig && typeof currentConfig === 'object' && !Array.isArray(currentConfig) ? currentConfig : {}
          const providers = { ...(current.providers && typeof current.providers === 'object' ? current.providers : {}) }
          if (!(LEGACY_PROVIDER_ID in providers)) return current
          delete providers[LEGACY_PROVIDER_ID]
          const next = { ...current }
          if (Object.keys(providers).length > 0) next.providers = providers
          else delete next.providers
          return next
        })
      } catch (error) {
        const msg = String(error && error.message ? error.message : error)
        log('删除旧静态 provider 块失败：', msg)
        return settle('edit-failed', false, msg)
      }
      const after = (Array.isArray(configEditor.configuration()) ? configEditor.configuration() : []).some((row) => {
        const { inheritedProviders, overrideProviders } = legacyProvidersOf(row)
        return Boolean(overrideProviders[LEGACY_PROVIDER_ID] || inheritedProviders[LEGACY_PROVIDER_ID])
      })
      if (after) return settle('still-present', false, '写完回读仍能看到旧块')
      log('已删除旧静态 provider 块 ' + LEGACY_PROVIDER_ID + '（配置已回读确认）')
      return settle('removed', true)
    }

    /**
     * 旧静态块清理：撞上 HMR 事务就退到事务外重试。
     *
     * 为什么必须重试而不是认输：热重载时 apply 本身跑在宿主的 HMR 事务里，
     * `configEditor.edit` 会被拒（`HMR transactions cannot be nested`）。等事务
     * 结束（下一次 tick 之后）就正常了。这里 1.5s 一次、最多 4 次，约 6s 覆盖
     * 宿主的收尾时间；仍失败就把原因留在 adapterState.legacy 里，不再重试。
     */
    const runLegacyCleanupWithRetry = (cleanup, attempt = 1) =>
      cleanup().then((result) => {
        const nested = result && result.reason === 'edit-failed' && /HMR transactions cannot be nested/i.test(String(result.error || ''))
        if (!nested || attempt >= 4) {
          log('旧静态 provider 块清理：' + result.reason + (result.error ? '（' + result.error + '）' : '') + (attempt > 1 ? ' · 第 ' + attempt + ' 次' : ''))
          return result
        }
        log('旧静态 provider 块清理：撞上 HMR 事务，' + (attempt * 1.5) + 's 后重试（第 ' + attempt + ' 次）')
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            runLegacyCleanupWithRetry(cleanup, attempt + 1).then(resolve)
          }, 1500)
          if (timer && typeof timer.unref === 'function') timer.unref()
        })
      })

    cleanupLegacyProvider = removeLegacyProviderBlock

    const tryRegister = (llm, phase) => {
      if (adapterState.registered) {
        // 重复 apply：路由用 replace 换掉（幂等，不重复注册）
        if (adapterHandle && typeof adapterHandle.replace === 'function') {
          try {
            adapterHandle.replace([config.dshProvider])
          } catch (error) {
            log('llm adapter replace 失败（沿用旧路由）：', String(error && error.message ? error.message : error))
          }
        }
        // 重复 apply 也要重声明一次：宿主刚热重载过时目录可能已经空了。
        tryDeclare(llm, phase)
        return true
      }
      if (!llm) {
        adapterState = { ...adapterState, registered: false, phase: phase + ':no-llm', provider: config.dshProvider, error: '' }
        return false
      }
      if (typeof llm.registerAdapter !== 'function') {
        adapterState = {
          ...adapterState,
          registered: false,
          phase: phase + ':no-registerAdapter',
          provider: config.dshProvider,
          error: '宿主 llm 服务没有 registerAdapter',
        }
        return false
      }
      try {
        adapterHandle = llm.registerAdapter([config.dshProvider], adapter) || null
        adapterDispose = typeof adapterHandle === 'function' ? adapterHandle : null
        adapterState = { ...adapterState, registered: true, phase: 'registered', provider: config.dshProvider, error: '' }
        log('llm adapter：已注册 provider ' + config.dshProvider + '（模型目录实时读 /v1/models）')
        // 紧接着声明「可配置 provider」：只注册 adapter 时，模型选择器能看到模型，
        // 但「模型服务商」设置页里没有这一行（那一页只渲染声明过的 provider）。
        tryDeclare(llm, phase)
        return true
      } catch (err) {
        const msg = String(err && err.message ? err.message : err)
        adapterState = { ...adapterState, registered: false, phase: phase + ':register-failed', provider: config.dshProvider, error: msg }
        log('llm adapter 注册失败（软降级）：', msg)
        return false
      }
    }

    // ① 先就地试一次：llm 服务若已就绪，立刻注册
    if (!tryRegister(ctx.get ? ctx.get('llm', false) : null, 'apply')) {
      // ② 等 llm 服务就绪（这一步在宿主要晚绑定时才会触发）
      ctx.inject(['llm'], (ctxLlm) => {
        adapterState = { ...adapterState, phase: 'inject-entered' }
        tryRegister(ctxLlm.get('llm', false), 'inject')
        return ctxLlm.effect(() => () => {
          for (const fn of [discoveryDispose, configurableDispose, adapterDispose]) {
            try {
              if (typeof fn === 'function') fn()
            } catch {
              /* ignore */
            }
          }
          discoveryRegistered = false
          adapterState = { ...adapterState, registered: false, configurable: false, discovery: false, phase: 'disposed', provider: config.dshProvider, error: '' }
        }, 'manage-api: llm adapter')
      })

      // ③ 兜底重试：万一 inject 不触发（服务名不同/时序异常），每 2 秒再试，最多 15 次
      const retry = () => {
        if (adapterState.registered || retries >= 15) {
          if (!adapterState.registered && retries >= 15) {
            adapterState = { ...adapterState, phase: 'retry-exhausted' }
            log('llm adapter：重试 15 次仍未注册成功，phase=' + adapterState.phase)
          }
          return
        }
        retries += 1
        if (tryRegister(ctx.get ? ctx.get('llm', false) : null, 'retry')) return
        retryTimer = setTimeout(retry, 2000)
        if (retryTimer && typeof retryTimer.unref === 'function') retryTimer.unref()
      }
      retryTimer = setTimeout(retry, 2000)
      if (retryTimer && typeof retryTimer.unref === 'function') retryTimer.unref()
    }

    ctx.effect(() => () => {
      if (retryTimer) clearTimeout(retryTimer)
      for (const fn of [discoveryDispose, configurableDispose, adapterDispose]) {
        try {
          if (typeof fn === 'function') fn()
        } catch {
          /* ignore */
        }
      }
      discoveryRegistered = false
    }, 'manage-api: llm adapter cleanup')
  }

  // ── HTTP 路由（webServer 是可选依赖）────────────────────────────
  //
  // ⚠️ 必须用 ctx.inject 等 webServer 就绪，不能用 ctx.get 一次性探：
  //    激活时机早于 webServer 服务时就绪时，ctx.get 返回 undefined，
  //    一次性判断会永久跳过注册 —— 表现是「面板一直 401 / 非 JSON」。
  if (config.proxyEnabled) {
    ctx.inject(['webServer'], (ctx) => {
      const webServer = ctx.get('webServer', false)
      if (!webServer) return
      return ctx.effect(() => registerRoutes({
        webServer,
        manager,
        config,
        log,
        streamStats,
        budget,
        ingest,
        promptDebug: () => promptContext.debug(),
        nativeProvider: {
          snapshot: () => nativeProvider.snapshot(),
          sync: (opts) => syncNativeProvider(opts),
        },
        promptRefresh: () => promptContext.maybeRefresh(),
        toolInfo: () => toolsInfo(),
        commandInfo: () => commandInfo(),
        dshModel: () => dshModel.snapshot(),
        dshModelConfigure: (model, options) => dshModel.configure(model, options),
        dshModelCatalog: () => dshModel.catalog(),
        llmAdapterInfo: () => adapterState,
        mainPanel: config.mainPanel,
        // 「对外输出」保存后触发的一次模型清单刷新（只换 models，幂等）
        refreshModels: () =>
          typeof refreshModels === 'function'
            ? refreshModels()
            : { ok: false, reason: 'adapter-disabled', error: 'adapter 未启用（config.llmAdapter=false）' },
      }), 'manage-api: http routes')
    })
  }

  // ── llm/stream：只 tee，不缓冲、不 await 磁盘 ────────────────────
  //
  // 这是唯一能同时看到「token 用量 + 结束原因 + 最终模型 + 首字延迟」的位置，且与轮次语义无关。
  //
  // 硬规则：**绝不 await 磁盘/网络**，否则会拖慢所有请求。回写用量走 ingest 的旁路队列
  // （fire-and-forget），失败只吞掉不重试。
  ctx.effect(() => {
    const dispose = ctx.on('llm/stream', async function* (options, next) {
      const sessionId = options && options.sessionId ? String(options.sessionId) : ''
      const model = options && options.model ? String(options.model) : ''
      const provider = options && options.provider ? String(options.provider) : ''
      const startedAt = Date.now()
      let ttftMs = null
      let usage = null
      let finish = null
      try {
        for await (const chunk of next()) {
          if (ttftMs === null && chunk && (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta')) {
            ttftMs = Date.now() - startedAt
          }
          if (chunk && chunk.type === 'usage') usage = chunk.usage
          else if (chunk && chunk.type === 'finish') finish = chunk.reason
          yield chunk
        }
      } finally {
        if (usage) {
          const prev = streamStats.get(sessionId) || { tokens: 0, calls: 0, lastAt: 0, model }
          const tokens = typeof usage.totalTokens === 'number'
            ? usage.totalTokens
            : (usage.inputTokens || 0) + (usage.outputTokens || 0)
          streamStats.set(sessionId, {
            tokens: prev.tokens + tokens,
            calls: prev.calls + 1,
            lastAt: Date.now(),
            model,
          })
          ingest.record({
            provider,
            model,
            usage,
            latencyMs: Date.now() - startedAt,
            ttftMs,
            ok: !(finish && finish.kind === 'error'),
          })
          log(
            `stream usage session=${sessionId || '-'} provider=${provider || '-'} model=${model || '-'} `
            + `in=${usage.inputTokens ?? 0} out=${usage.outputTokens ?? 0} `
            + `finish=${finish && finish.kind ? finish.kind : '-'}`,
          )
        }
      }
    })
    return () => {
      try {
        if (typeof dispose === 'function') dispose()
      } catch {
        /* ignore */
      }
    }
  }, 'manage-api: llm stream tee')

  // ── 工具（模型可见）：status / models / usage ────────────────────
  let toolsInfo = () => ({ names: [], failed: [], unavailable: true })
  ctx.inject(['tools'], (ctx) => {
    const tools = ctx.get('tools', false)
    if (!tools || typeof tools.register !== 'function') return
    const registered = registerTools({
      tools,
      port: config.port,
      budget,
      streamStats,
      log,
      // 手动刷新静态块 models 的入口（adapter 未启用时明确返回原因，不假装成功）
      refreshModels: () =>
        typeof refreshModels === 'function'
          ? refreshModels()
          : { ok: false, changed: false, reason: 'adapter 未启用（config.llmAdapter=false）', modelCount: 0 },
    })
    toolsInfo = registered.info
    return registered.dispose
  })

  // ── 人类命令：/manage status|models|usage|budget ─────────────────
  let commandInfo = () => ({ name: 'manage', registered: false, unavailable: true })
  ctx.inject(['commands'], (ctx) => {
    const commands = ctx.get('commands', false)
    if (!commands || typeof commands.register !== 'function') return
    commandInfo = () => ({ name: 'manage', registered: true, unavailable: false })
    return registerCommands({
      commands,
      port: config.port,
      budget,
      streamStats,
      log,
      // 删旧静态 provider 块：人触发（/manage cleanup），绝不自动删用户的配置
      cleanupLegacy: () =>
        typeof cleanupLegacyProvider === 'function'
          ? cleanupLegacyProvider()
          : { ok: false, removed: false, reason: 'adapter-disabled', error: 'adapter 未启用（config.llmAdapter=false）' },
    })
  })

  // ── 预算熔断：超预算后拒绝一切工具调用 ───────────────────────────
  //
  // 只能挂在工具上：模型请求由宿主直接发出，插件在 llm/stream 里只是旁观者。
  // 拒绝一切工具后 agent 无法继续扩大动作面，配合提示词里的预算状态通常会自己收尾。
  ctx.inject(['tools'], (ctx) => {
    const tools = ctx.get('tools', false)
    if (!tools || typeof tools.guard !== 'function') return
    const dispose = tools.guard((execution) => {
      const agentId = execution && execution.agent && typeof execution.agent.id === 'string' ? execution.agent.id : undefined
      return budget.denyReason(agentId)
    })
    return () => {
      try {
        if (typeof dispose === 'function') dispose()
      } catch {
        /* ignore */
      }
    }
  })

  // ── 系统提示词上下文：daemon 现状 + 用量 + 预算 ──────────────────
  if (config.promptContext) {
    ctx.inject(['systemPrompt'], (ctx) => {
      const systemPrompt = ctx.get('systemPrompt', false)
      if (!systemPrompt || typeof systemPrompt.context !== 'function') return
      const stopTimer = promptContext.start()
      const dispose = promptContext.register(systemPrompt)
      return () => {
        try {
          dispose()
        } catch {
          /* ignore */
        }
        stopTimer()
      }
    })
  }

  // 暴露给同进程内的其它部件（Client 路由、后续投影）。
  // 必须走 ctx.provide()：Cordis 的 ctx.set() 只允许写「已声明」的服务，
  // 直接 set 会抛 `cannot set property "manageApi" without provide` 而整插件激活失败。
  ctx.provide('manageApi', {
    manager,
    config,
    runtime,
    log,
    probe: () => probeHealth(config.port),
    streamStats,
    budget: (sessionId) => budget.snapshot(sessionId),
    ingest: () => ingest.snapshot(),
    tools: () => toolsInfo(),
    commands: () => commandInfo(),
    prompt: () => promptContext.current(),
    dshModel: () => dshModel.snapshot(),
  })
}
