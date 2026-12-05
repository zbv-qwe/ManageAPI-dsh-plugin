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
import { ManageApiAdapter, declareConfigurableProvider } from './llm-adapter.js'
import { verifyActionMap } from './tool-actions.js'
import { createBudget } from './budget.js'
import { createIngest } from './ingest.js'
import { createPromptContext } from './prompt.js'
import { registerRoutes } from './routes.js'
import { registerTools } from './tools.js'
import { registerCommands } from './commands.js'
import { createDshModel, providerProfilePatch } from './dsh-models.js'
import { resolveRuntimeDir } from './runtime.js'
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

const DEFAULT_CONFIG = {
  /** 插件自身版本（/health 用），apply 时从 package.json 现读 */
  pluginVersion: '',
  port: 4319,
  /**
   * 默认不自己拉 daemon：本机 4319 一般已在跑（launchd 托管），attach 即可。
   * true 时才在「没有 daemon」的情况下 spawn 一个（需要 runtimeDir 能找到运行时）。
   */
  autoStart: false,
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
  dshProvider: 'dsh-manage-api',
  /**
   * 把 ManageAPI 动态注册成 DSH 的 llm provider（lib/llm-adapter.js）。
   * 关掉则退回老路径：只能靠 dsh-models 把模型静态写进 profile。
   */
  llmAdapter: true,
  /** adapter 单次请求超时（毫秒）。长上下文流式请求要给够 */
  adapterTimeoutMs: 120000,
  /** 显式指定网关 Key；留空则从 daemon /api/state 里读第一把启用的 */
  apiKey: '',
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
  cfg.dshProvider = typeof cfg.dshProvider === 'string' && cfg.dshProvider.trim() ? cfg.dshProvider.trim() : 'dsh-manage-api'
  cfg.llmAdapter = cfg.llmAdapter !== false
  cfg.adapterTimeoutMs = Number(cfg.adapterTimeoutMs) > 0 ? Number(cfg.adapterTimeoutMs) : 120000
  cfg.apiKey = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : ''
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

  // ── 生命周期：所有注册都放 ctx.effect，卸载时按序回收 ──────────────
  ctx.effect(() => {
    // 不 await：激活阶段不能阻塞（daemon 冷启动可能要几秒）
    manager
      .start()
      // daemon 就绪后立刻刷新提示词文本，否则要等下一次 30s 轮询才纠正「未运行」
      .then(() => promptContext.refresh())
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
    // 「模型服务商」列表是否能看到我们：adapter 只给模型目录，进那个列表要靠
    // registerConfigurableProviders（见 llm-adapter.js#declareConfigurableProvider）
    configurable: false,
    configurablePhase: 'idle',
    configurableError: '',
    // profile 块（llm-pi-ai.providers[dsh-manage-api]）：
    // pending / created / exists / skipped / failed —— 「模型服务商」列表看不看得到就靠它
    profileDeclared: 'idle',
    profileError: '',
    // 最近一次取网关 Key 失败的真实原因（空 = 正常）。以前被 catch 吞成固定文案，排查无门。
    apiKeyError: '',
  }
  let adapterDispose = null
  let configurableDispose = null
  /** /manage sync-models 用：刷新配置块里的模型清单（undefined 表示未启用 adapter） */
  let profileSync = null
  let adapter = null
  let retryTimer = null
  let retries = 0

  if (config.llmAdapter) {
    const getApiKey = async () => {
      if (config.apiKey) return config.apiKey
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
      return hit.key
    }
    adapter = new ManageApiAdapter({
      providerId: config.dshProvider,
      displayName: 'ManageAPI 网关',
      baseUrl: 'http://127.0.0.1:' + config.port + '/v1',
      getApiKey,
      timeoutMs: config.adapterTimeoutMs,
    })

    // 让 provider 出现在 DS Bot「模型服务商」列表里。失败一律软降级：
    // 设置页看不到是**次要**问题，插件起不来是主要问题。
    const tryConfigure = (llm, phase) => {
      if (adapterState.configurable) {
        tryDeclareProfile()
        return true
      }
      if (!llm) {
        adapterState = { ...adapterState, configurablePhase: phase + ':no-llm' }
        return false
      }
      const result = declareConfigurableProvider(llm, {
        providerId: config.dshProvider,
        displayName: 'ManageAPI 网关',
      })
      if (result.ok) {
        if (!configurableDispose) configurableDispose = result.dispose
        adapterState = { ...adapterState, configurable: true, configurablePhase: 'declared', configurableError: '' }
        log('llm configurable provider：已声明 ' + config.dshProvider)
        // 声明成功只是「列表知道有这么个 provider」；要让宿主不跳过它，还得有 profile 块
        tryDeclareProfile()
        return true
      }
      adapterState = { ...adapterState, configurable: false, configurablePhase: phase + ':' + result.reason, configurableError: result.error }
      log('llm configurable provider 声明失败（软降级，不影响模型调用）：', result.error)
      return false
    }

    // 「模型服务商」列表能不能看到我们，还差最后一环：profile 块。
    // 宿主对 llm-pi-ai 里「声明了 configurable 但没有 profile」的条目会直接跳过——
    // 所以光 registerConfigurableProviders 不够，得在配置里真的写出一组 provider。
    // 幂等（已存在一字节不改）、软降级（失败不影响插件）、可关（autoDeclareProfile=false）。
    const asProviders = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})
    let profileTried = false
    /**
     * 写 provider 配置块（幂等、可刷新）。
     *
     * 关键：**必须带非空的模型清单**。宿主的 llm-pi-ai 内置 catalog 不认识我们这条
     * 路由，空 `models: []` 会被拒（实测：`resolves no models; the installed catalog
     * does not describe this route`）。所以先向网关取 `/v1/models`，一条都取不到
     * 就标 skipped 并记原因——宁可不在列表里显示，也不写一个非法块把模型页搞坏。
     *
     * @param {{force?:boolean}} options force=true 时会覆盖已存在的 models（刷新用）
     */
    let writeProfile = async ({ force = false } = {}) => {
      if (config.autoDeclareProfile === false && !force) {
        adapterState = { ...adapterState, profileDeclared: 'skipped', profileError: 'autoDeclareProfile=false，用户选择不自动写 profile' }
        return { ok: false, reason: 'disabled' }
      }
      const configEditor = ctx.get ? ctx.get('configEditor', false) : false
      if (!configEditor || typeof configEditor.edit !== 'function') {
        adapterState = { ...adapterState, profileDeclared: 'skipped', profileError: 'DSH 的 configEditor 服务不可用，无法写 provider 配置块' }
        return { ok: false, reason: 'no-config-editor' }
      }
      const row = typeof dshModel.findRow === 'function' ? dshModel.findRow() : null
      if (!row) {
        adapterState = { ...adapterState, profileDeclared: 'failed', profileError: 'DSH 配置里找不到承载 llm providers 的配置行（llm-pi-ai）' }
        return { ok: false, reason: 'no-row' }
      }
      // 从网关取模型清单（与 adapter 同一份数据源，保证两边一致）
      let models = []
      try {
        if (adapter && typeof adapter.listModels === 'function') {
          const listed = await adapter.listModels(config.dshProvider)
          models = (Array.isArray(listed) ? listed : []).map((m) => ({ id: m.id, name: m.name }))
        }
      } catch (error) {
        const msg = String(error && error.message ? error.message : error)
        adapterState = { ...adapterState, profileDeclared: 'skipped', profileError: '取模型清单失败：' + msg }
        log('profile 块：取模型清单失败，跳过（不影响模型调用）：', msg)
        return { ok: false, reason: 'no-models', error: msg }
      }
      if (models.length === 0) {
        adapterState = { ...adapterState, profileDeclared: 'skipped', profileError: '网关当前没有任何模型，无法写配置块（空模型清单会被宿主拒绝）' }
        log('profile 块：网关没有模型，跳过')
        return { ok: false, reason: 'no-models' }
      }
      const baseURL = 'http://127.0.0.1:' + config.port + '/v1'
      let outcome = null
      adapterState = { ...adapterState, profileDeclared: 'pending', profileError: '' }
      await configEditor.edit(row.entry, (currentConfig) => {
        const current = asProviders(currentConfig)
        const currentProviders = asProviders(current.providers)
        const existing = currentProviders[config.dshProvider]
        // 刷新模式：保留用户改过的 displayName / baseURL / apiKeyEnv，只换 models
        if (force && existing && typeof existing === 'object' && Object.keys(existing).length > 0) {
          outcome = { changed: true, reason: 'refreshed', modelCount: models.length, models: models.map((m) => m.id) }
          return {
            ...current,
            providers: { ...currentProviders, [config.dshProvider]: { ...existing, models } },
          }
        }
        const patch = providerProfilePatch({
          currentProviders,
          provider: config.dshProvider,
          baseURL,
          models,
        })
        outcome = { ...patch, models: models.map((m) => m.id) }
        return patch.changed ? { ...current, providers: patch.providers } : current
      })
      if (outcome && outcome.changed) {
        adapterState = { ...adapterState, profileDeclared: outcome.reason === 'refreshed' ? 'refreshed' : 'created', profileError: '' }
        log(`profile 块：已写入 ${outcome.modelCount ?? models.length} 个模型（重启后出现在「模型服务商」）`)
      } else {
        adapterState = { ...adapterState, profileDeclared: outcome?.reason === 'exists' ? 'exists' : 'skipped', profileError: '' }
        log('profile 块：已存在，未改动')
      }
      return { ok: true, modelCount: models.length, models: models.map((m) => m.id), ...outcome }
    }

    /**
     * 自动建块的**重试循环**：apply 那一刻 daemon 往往还没起来（它是被插件拉起的），
     * 拿不到启用 Key 就取不到模型清单。一次失败不记终态，转 pending 每 3 秒再来，
     * 最多 20 次（约 1 分钟）——绝不能靠用户重启解决。
     */
    const PROFILE_RETRY_INTERVAL_MS = 3000
    const PROFILE_RETRY_MAX = 20
    let profileAttempts = 0
    let profileTimer = null
    let profileSettled = false

    // 手动刷新插件（unlag/HMR）时，configEditor.edit() 会落在 HMR 事务里，宿主拒绝嵌套
    // （"HMR transactions cannot be nested"）。这不是配置写错，等事务结束就能成，
    // 所以**不占重试额度**，单独走「延后」这条路。
    const HMR_NESTED = /HMR|nested/i
    let profileDeferred = false
    const scheduleHmrDefer = (reason) => {
      if (profileSettled) return
      profileDeferred = true
      adapterState = { ...adapterState, profileDeclared: 'deferred-hmr', profileError: String(reason || '') }
      profileTimer = setTimeout(() => {
        profileTimer = null
        profileDeferred = false
        void attemptProfile()
      }, 1500)
      if (profileTimer && typeof profileTimer.unref === 'function') profileTimer.unref()
    }

    const scheduleProfileRetry = (reason) => {
      if (profileSettled) return
      if (profileAttempts >= PROFILE_RETRY_MAX) {
        profileSettled = true
        adapterState = { ...adapterState, profileDeclared: 'failed', profileError: reason || '重试耗尽' }
        log(`profile 块：重试 ${PROFILE_RETRY_MAX} 次仍未写入（${reason}）`)
        return
      }
      profileAttempts += 1
      adapterState = { ...adapterState, profileDeclared: 'pending', profileError: String(reason || '') }
      profileTimer = setTimeout(() => {
        profileTimer = null
        void attemptProfile()
      }, PROFILE_RETRY_INTERVAL_MS)
      if (profileTimer && typeof profileTimer.unref === 'function') profileTimer.unref()
    }

    const attemptProfile = async () => {
      if (profileSettled) return
      try {
        // 把 adapter 记下的「取 Key 真实原因」同步到 health，排查时不用去猜
        if (adapter && typeof adapter.lastKeyError === 'string' && adapter.lastKeyError) {
          adapterState = { ...adapterState, apiKeyError: adapter.lastKeyError }
        }
        const result = await writeProfile({ force: false })
        if (result.ok) {
          // 写成功（created / exists）或明确「不需要写」都算落定
          profileSettled = true
          return
        }
        // skipped 里的「关掉了/没 configEditor/没配置行」按 reason 区分是否值得重试：
        // configEditor 与配置行是宿主注入的，可能晚到 → 重试；用户主动关掉 → 终止
        if (result.reason === 'disabled') {
          profileSettled = true
          return
        }
        const reason = result.error || result.reason || ''
        if (HMR_NESTED.test(String(reason))) scheduleHmrDefer(reason)
        else scheduleProfileRetry(reason)
      } catch (error) {
        const reason = String(error && error.message ? error.message : error)
        if (HMR_NESTED.test(reason)) scheduleHmrDefer(reason)
        else scheduleProfileRetry(reason)
      }
    }

    let tryDeclareProfile = () => {
      if (profileSettled || profileAttempts > 0 || profileTimer) return
      // 第一枪 + 后续重试都由 attemptProfile/scheduleProfileRetry 走
      void attemptProfile().then(() => {
        // 第一次就成功 → 落定；失败 → 由 scheduleProfileRetry 排下一次
      })
    }
    // 给 /manage sync-models 用：手动刷新配置块里的模型清单（手动一次即落定）
    profileSync = async () => {
      profileSettled = true
      if (profileTimer) {
        clearTimeout(profileTimer)
        profileTimer = null
      }
      return writeProfile({ force: true })
    }

    const tryRegister = (llm, phase) => {
      if (adapterState.registered) {
        // adapter 已注册但上次 configurable 没成功（例如 llm 服务刚就绪）：补一次
        tryConfigure(llm, phase)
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
        adapterDispose = llm.registerAdapter([config.dshProvider], adapter) || null
        adapterState = { ...adapterState, registered: true, phase: 'registered', provider: config.dshProvider, error: '' }
        log('llm adapter：已注册 provider ' + config.dshProvider + '（模型目录实时读 /v1/models）')
        // 紧接着声明「可配置 provider」——只注册 adapter 的话，DS Bot 的
        // 「模型服务商」列表永远看不到 ManageAPI（它只列 configurable 那批）
        tryConfigure(llm, phase)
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
          try {
            if (typeof adapterDispose === 'function') adapterDispose()
          try {
            if (typeof configurableDispose === 'function') configurableDispose()
          } catch {
            /* ignore */
          }
          } catch {
            /* ignore */
          }
          adapterState = { registered: false, phase: 'disposed', provider: config.dshProvider, error: '' }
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
      if (profileTimer) clearTimeout(profileTimer)
      try {
        if (typeof adapterDispose === 'function') adapterDispose()
      } catch {
        /* ignore */
      }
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
        promptRefresh: () => promptContext.maybeRefresh(),
        toolInfo: () => toolsInfo(),
        commandInfo: () => commandInfo(),
        dshModel: () => dshModel.snapshot(),
        dshModelConfigure: (model, options) => dshModel.configure(model, options),
        dshModelCatalog: () => dshModel.catalog(),
        llmAdapterInfo: () => adapterState,
        mainPanel: config.mainPanel,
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
      // 与 /manage sync-models 同一条链；getter 形式避免注册早于 adapter 初始化
      syncProvider: () => (typeof profileSync === 'function' ? profileSync() : { ok: false, reason: 'adapter 未启用' }),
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
      // 用 getter 形式传：命令注册可能早于 adapter 初始化，直接传值会拿到 null
      syncProfile: () => (typeof profileSync === 'function' ? profileSync() : { ok: false, reason: 'adapter 未启用' }),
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
