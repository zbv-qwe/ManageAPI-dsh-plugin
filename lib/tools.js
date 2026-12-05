/**
 * 模型可见的工具（host 半边）。
 *
 * 三个工具的定位都是「让模型少花几步就知道现状」，全部只读、只走 loopback HTTP，
 * 不碰 db.json（写通道只有 daemon 一个，见方案 §3.2）。
 *
 * 参数尽量少：模型调用工具时多一个必填参数就多一次失败机会。所有字段都有默认值。
 */

import { daemonGet } from './daemon.js'
import { runWrite } from './write-proxy.js'
import { resolveAction } from './tool-actions.js'

const STATE_TTL_MS = 5000

const n = (value) => {
  const v = Number(value)
  return Number.isFinite(v) ? v : null
}

const money = (value) => {
  const v = n(value)
  if (v === null) return '-'
  if (v >= 100) return `¥${v.toFixed(0)}`
  if (v >= 1) return `¥${v.toFixed(2)}`
  return `¥${v.toFixed(3)}`
}

const compact = (value) => {
  const v = n(value)
  if (v === null) return '-'
  if (Math.abs(v) >= 1e8) return `${(v / 1e8).toFixed(2)}亿`
  if (Math.abs(v) >= 1e4) return `${(v / 1e4).toFixed(1)}万`
  return String(Math.round(v))
}

const pct = (value) => {
  const v = n(value)
  return v === null ? '-' : `${Math.round(v * 100)}%`
}

const ms = (value) => {
  const v = n(value)
  if (v === null) return '-'
  return v >= 1000 ? `${(v / 1000).toFixed(1)}s` : `${Math.round(v)}ms`
}

/**
 * @param {{
 *   tools: { register: (definition: any) => () => void },
 *   port: number,
 *   budget: ReturnType<typeof import('./budget.js').createBudget>,
 *   streamStats: Map<string, { tokens: number, calls: number, lastAt: number, model: string }>,
 *   log: (...args: any[]) => void,
 * }} deps
 */
export function registerTools({ tools, port, budget, streamStats, log, refreshModels = null }) {
  let cache = { at: 0, state: null, error: '' }

  async function readState() {
    if (cache.state && Date.now() - cache.at < STATE_TTL_MS) return cache.state
    const result = await daemonGet(port, '/api/state?light=1')
    if (!result.ok) {
      cache = { at: Date.now(), state: null, error: String(result.error || 'daemon 未就绪') }
      throw new Error(`ManageAPI daemon 不可用：${cache.error}（插件会尝试自动启动，面板里可看状态）`)
    }
    cache = { at: Date.now(), state: result.body || {}, error: '' }
    return cache.state
  }

  function providerNames(state) {
    const map = new Map()
    for (const provider of state?.providers || []) {
      if (provider && provider.id) map.set(provider.id, provider.name || provider.id)
    }
    return map
  }

  async function statusTool() {
    const state = await readState()
    const summary = state.summary || {}
    const headline = state.headline || null
    const totals = (state.usage && state.usage.totals) || {}
    if (totals && (totals.requests || totals.input || totals.output)) budget.absorbUsage(totals)
    const daemonInfo = state.dataDir ? 'daemon 在线' : 'daemon 在线'
    const snap = budget.snapshot()
    return {
      daemon: { reachable: true, port, portHint: daemonInfo, dataDir: state.dataDir || null },
      routing: {
        offers: n(summary.offerCount),
        priced: n(summary.pricedCount),
        models: n(summary.modelCount),
        comparable: n(summary.comparableCount),
        providers: n(summary.providerCount),
        avgSpreadPct: n(summary.avgSpreadPct),
        maxSpreadPct: n(summary.maxSpreadPct),
      },
      headline: headline
        ? {
            model: headline.modelKey || '',
            provider: headline.providerName || '',
            priceCnyPerMtok: n(headline.price) ?? 0,
            spreadPct: n(headline.spreadPct) ?? 0,
            text: headline.text || '',
          }
        : {},
      today: {
        requests: n(totals.requests),
        input: n(totals.input),
        output: n(totals.output),
        cached: n(totals.cached),
        errors: n(totals.errors),
      },
      budget: snap,
    }
  }

  function renderStatus(_args, value) {
    const lines = []
    lines.push(`ManageAPI daemon 在线（127.0.0.1:${port}）`)
    const r = value.routing || {}
    lines.push(`供给 ${r.offers ?? '-'} · 可路由 ${r.priced ?? '-'} · 模型 ${r.models ?? '-'} · 可比价 ${r.comparable ?? '-'} · 平均价差 ${r.avgSpreadPct ?? '-'}%`)
    if (value.headline && value.headline.text) lines.push(`最划算：${value.headline.text}`)
    const t = value.today || {}
    lines.push(`今日：${t.requests ?? '-'} 次 / 输入 ${compact(t.input)} · 输出 ${compact(t.output)} · 缓存 ${compact(t.cached)}${t.errors ? ` · 错误 ${t.errors}` : ''}`)
    const b = value.budget || {}
    if (b.configured) {
      const s = b.session || {}
      const d = b.daily || {}
      lines.push(`预算：本会话 ${compact(s.tokens)}${b.limits?.sessionTokens ? `/${compact(b.limits.sessionTokens)}` : ''} · 今日 ${compact(d.tokens)}${b.limits?.dailyTokens ? `/${compact(b.limits.dailyTokens)}` : ''}`)
    } else {
      lines.push(`预算：未设置（可在插件配置 budget.sessionTokens / budget.dailyTokens 里开）`)
    }
    return [{ type: 'text', text: lines.join('\n') }]
  }

  async function modelsTool(args) {
    const state = await readState()
    const names = providerNames(state)
    const limit = Math.max(1, Math.min(12, Number(args?.limit) || 5))
    const wanted = String(args?.model || '').trim().toLowerCase()
    const ranked = Array.isArray(state.ranked) ? state.ranked : []
    const picked = wanted
      ? ranked.filter((row) => String(row.modelKey || '').toLowerCase().includes(wanted)).slice(0, 3)
      : ranked.slice(0, limit)
    const items = picked.map((row) => ({
      model: row.modelKey || '-',
      providerCount: n(row.providerCount),
      spreadPct: n(row.spreadPct),
      cheapest: row.cheapest
        ? { provider: names.get(row.cheapest.providerId) || row.cheapest.providerId || '-', upstreamName: row.cheapest.upstreamName || null, priceCnyPerMtok: n(row.cheapest.blendedCnyPerMtok) }
        : null,
      stations: (Array.isArray(row.rows) ? row.rows : []).slice(0, limit).map((cell) => ({
        provider: names.get(cell.providerId) || cell.providerId || '-',
        upstreamName: cell.upstreamName || null,
        priceCnyPerMtok: n(cell.blendedCnyPerMtok),
        ttftMs: n(cell.ttftMs),
        avgLatencyMs: n(cell.avgLatencyMs),
        cacheHitRate: n(cell.cacheHitRate),
        cheapest: Boolean(cell.isCheapest),
      })),
    }))
    if (!items.length) {
      return { matched: false, models: [], note: wanted ? `没有匹配「${args.model}」的在售模型` : '暂无可比价的模型' }
    }
    return { matched: true, models: items, totalRanked: ranked.length }
  }

  function renderModels(_args, value) {
    if (!value.matched) return [{ type: 'text', text: value.note }]
    const lines = ['模型比价（¥/百万 token，按混合价）：']
    for (const item of value.models) {
      lines.push(`${item.model} · 价差 ${item.spreadPct ?? '-'}% · ${item.providerCount ?? '-'} 个站点`)
      for (const station of item.stations) {
        const flag = station.cheapest ? '★' : ' '
        lines.push(`  ${flag} ${station.provider.padEnd(10, ' ')} ${money(station.priceCnyPerMtok).padStart(9, ' ')}  TTFT ${ms(station.ttftMs)}  缓存 ${pct(station.cacheHitRate)}`)
      }
    }
    lines.push(`共 ${value.totalRanked} 个在售模型；完整比价见设置页「ManageAPI · 比价」。`)
    return [{ type: 'text', text: lines.join('\n') }]
  }

  async function usageTool(args) {
    const state = await readState()
    const totals = (state.usage && state.usage.totals) || {}
    budget.absorbUsage(totals)
    const scope = String(args?.scope || 'both')
    const sessions = []
    for (const [sessionId, row] of streamStats) {
      sessions.push({ sessionId, tokens: n(row.tokens), calls: n(row.calls), lastAt: n(row.lastAt), model: row.model || null })
    }
    sessions.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0))
    const snap = budget.snapshot()
    return {
      scope,
      daily: {
        requests: n(totals.requests),
        input: n(totals.input),
        output: n(totals.output),
        cached: n(totals.cached),
        cacheCreation: n(totals.cacheCreation),
        errors: n(totals.errors),
        avgLatencyMs: n(totals.avgLatencyMs),
        avgTtftMs: n(totals.avgTtftMs),
      },
      sessionTotals: {
        sessions: sessions.length,
        tokens: sessions.reduce((sum, row) => sum + (row.tokens || 0), 0),
        calls: sessions.reduce((sum, row) => sum + (row.calls || 0), 0),
      },
      sessions: sessions.slice(0, 5),
      budget: snap,
    }
  }

  function renderUsage(_args, value) {
    const d = value.daily || {}
    const lines = [
      `今日（全渠道，daemon 记账）：${d.requests ?? '-'} 次 / 输入 ${compact(d.input)} · 输出 ${compact(d.output)} · 缓存读 ${compact(d.cached)} · 缓存写 ${compact(d.cacheCreation)}`,
      `平均延迟 ${ms(d.avgLatencyMs)} · 平均首字 ${ms(d.avgTtftMs)}${d.errors ? ` · 错误 ${d.errors}` : ''}`,
      `本进程观测：${value.sessionTotals?.calls ?? 0} 次调用 / ${compact(value.sessionTotals?.tokens)} token（${value.sessionTotals?.sessions ?? 0} 个会话）`,
    ]
    for (const row of value.sessions || []) {
      lines.push(`  · ${row.model || '未知模型'} ${compact(row.tokens)} token / ${row.calls} 次`)
    }
    return [{ type: 'text', text: lines.join('\n') }]
  }

  const disposers = []
  const info = { names: [], failed: [] }
  const register = (definition) => {
    try {
      const dispose = tools.register(definition)
      if (typeof dispose === 'function') disposers.push(dispose)
      info.names.push(definition.name)
      return true
    } catch (err) {
      const message = String(err && err.message ? err.message : err)
      info.failed.push({ name: definition.name, error: message })
      log(`注册工具 ${definition.name} 失败：${message}`)
      return false
    }
  }

  register({
    name: 'manageapi_status',
    description:
      '查看 ManageAPI 的当前状态：daemon 是否在线、在售模型与站点数量、价差、今日用量、预算余量。用户问「现在用的什么渠道/哪个站最便宜/今天花了多少」时先调这个。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          daemon: { type: 'object' },
          routing: { type: 'object' },
          // headline 没有最优解时给空对象，而不是 null：宿主校验器不接受 type 数组
          headline: { type: 'object' },
          today: { type: 'object' },
          budget: { type: 'object' },
        },
        required: ['routing'],
      },
      render: renderStatus,
    },
    execute: async () => statusTool(),
  })

  register({
    name: 'manageapi_models',
    description:
      '按真实探测数据给模型比价：每个模型在各站的 ¥/百万 token、首字延迟、缓存命中率，标出最便宜站点。用于「换哪个模型划算」「某个模型哪家便宜」。',
    parameters: {
      type: 'object',
      properties: {
        model: { type: 'string', description: '模型名子串过滤，如 deepseek、glm；省略则返回价差最大的前几个模型' },
        limit: { type: 'number', description: '每个模型最多显示几个站点，默认 5，最大 12' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { matched: { type: 'boolean' }, models: { type: 'array' }, totalRanked: { type: 'number' }, note: { type: 'string' } }, required: ['matched', 'models'] },
      render: renderModels,
    },
    execute: async (args) => modelsTool(args),
  })

  register({
    name: 'manageapi_usage',
    description:
      '查看 token 用量：今日全渠道汇总（daemon 记账）与本进程观测到的会话用量。用户问「花了多少 token」「这个会话用了多少」时调用。',
    parameters: {
      type: 'object',
      properties: { scope: { type: 'string', enum: ['daily', 'session', 'both'], description: '默认 both' } },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { daily: { type: 'object' }, sessionTotals: { type: 'object' }, sessions: { type: 'array' }, budget: { type: 'object' } }, required: ['daily'] },
      render: renderUsage,
    },
    execute: async (args) => usageTool(args),
  })

  // ── 管理工具（5 个）─────────────────────────────────────────────
  //
  // 写操作唯一出口：语义动作先经 tool-actions 映射成 (method, path)，
  // 再交给 write-proxy 的 runWrite 转发（白名单只有那一份）。
  // 映射不到的动作回 unavailable 并说明原因，绝不静默降级、绝不自己拼 path。
  async function doAction(action, { params = {}, payload } = {}) {
    const resolved = resolveAction(action, params)
    if (!resolved.ok) {
      return { ok: false, status: resolved.status, action, reason: resolved.reason }
    }
    try {
      const result = await runWrite({ port, method: resolved.method, path: resolved.path, payload, log })
      return { ok: true, action, method: resolved.method, path: resolved.path, ...result }
    } catch (err) {
      return { ok: false, status: 502, action, error: String(err && err.message ? err.message : err) }
    }
  }

  const textRender = (_args, value) => [
    { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
  ]
  const genericSchema = {
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      status: { type: 'string', description: '字符串或数字，统一按字符串传' },
      action: { type: 'string' },
      reason: { type: 'string' },
      error: { type: 'string' },
    },
    required: ['ok'],
  }

  async function sitesTool(args) {
    const state = await readState()
    const wanted = String((args && args.site) || '').trim().toLowerCase()
    const rows = (Array.isArray(state.providers) ? state.providers : [])
      .filter((p) => p && (!wanted
        || String(p.id || '').toLowerCase().includes(wanted)
        || String(p.name || '').toLowerCase().includes(wanted)))
      .map((p) => ({
        id: p.id,
        name: p.name || p.id,
        kind: p.kind || null,
        baseUrl: p.baseUrl || null,
        siteUrl: p.siteUrl || null,
        paused: Boolean(p.paused),
        balanceDepleted: Boolean(p.balanceDepleted),
        quotaRemaining: n(p.quotaRemaining),
        unitPrice: n(p.unitPrice),
        hasAdminToken: Boolean(p.hasAdminToken),
        tokenStatus: p.tokenStatus || null,
      }))
    return { ok: true, count: rows.length, sites: rows, readonly: true }
  }

  function renderSites(_args, value) {
    const lines = [`站点 ${value.count} 个`]
    for (const s of value.sites || []) {
      const bits = [s.id, s.kind || '未知类型']
      if (s.paused) bits.push('已暂停')
      if (s.balanceDepleted) bits.push('余额耗尽')
      if (s.unitPrice !== null) bits.push(`单价 ${s.unitPrice}`)
      if (s.quotaRemaining !== null) bits.push(`余量 ${compact(s.quotaRemaining)}`)
      lines.push(`  · ${s.name}（${bits.join(' · ')}）`)
    }
    return [{ type: 'text', text: lines.join('\n') }]
  }

  /**
   * 手动刷新静态块里的模型清单（只换 models，其它字段不动）。
   *
   * 为什么需要：`模型服务商` 列表读的是 profile 里那个静态块（冻结的 44 条），
   * 网关加了模型它不会自己变。这条入口让用户/模型手动同步一次。
   */
  async function refreshModelsTool(args, refresh) {
    if (typeof refresh !== 'function') {
      return { ok: false, changed: false, reason: 'adapter 未启用（config.llmAdapter=false）', modelCount: 0 }
    }
    try {
      const result = await refresh()
      return {
        ok: result && result.ok !== false,
        changed: Boolean(result && result.changed),
        reason: String((result && (result.reason || result.error)) || ''),
        modelCount: Number(result && result.modelCount) || 0,
        models: Array.isArray(result && result.models) ? result.models : [],
      }
    } catch (error) {
      return { ok: false, changed: false, reason: String((error && error.message) || error), modelCount: 0 }
    }
  }

  function renderRefreshModels(_args, value) {
    if (!value || value.ok !== true) {
      return [{ type: 'text', text: `刷新未完成：${(value && value.reason) || '未知原因'}` }]
    }
    if (!value.changed) {
      return [{ type: 'text', text: `模型清单无需更新（${value.reason || 'unchanged'}，${value.modelCount} 条）` }]
    }
    return [{ type: 'text', text: `已刷新静态块模型清单：${value.modelCount} 条 → 只替换了 models 字段，其它字段未动` }]
  }

  async function gatewayTool(args) {
    const state = await readState()
    const g = state.gateway || {}
    const action = String((args && args.action) || 'status')
    const keys = (Array.isArray(g.keys) ? g.keys : []).map((k) => ({
      id: k.id, name: k.name, enabled: Boolean(k.enabled),
    }))
    if (action === 'status' || action === 'query') {
      return { ok: true, readonly: true, enabled: Boolean(g.enabled), keyCount: keys.length, keys }
    }
    if (action === 'enable' || action === 'disable') {
      if (args.confirm !== true) {
        return { ok: false, status: 'confirm-required', action: 'gateway.toggle', reason: '网关开关是写操作，需要显式 confirm:true' }
      }
      return doAction('gateway.toggle', { payload: { enabled: action === 'enable' } })
    }
    if (action === 'keys') {
      return { ok: true, readonly: true, keys, hint: 'Key 的增删轮换本插件不开放，请在 ManageAPI 网页版操作' }
    }
    // key-create / key-update / key-delete / rotate-key：fork 的白名单刻意不授权
    return {
      ok: false,
      status: 'unavailable',
      action: `gatewayKey.${action.replace(/^key-/, '')}`,
      reason: '网关 Key 的增删轮换在 fork 的白名单里刻意未授权（面板也不展示 Key）；请在 ManageAPI 网页版操作',
    }
  }

  function renderGateway(_args, value) {
    if (value.readonly) {
      const lines = [`网关 ${value.enabled ? '已开启' : '已关闭'} · Key ${value.keyCount} 把`]
      for (const k of value.keys || []) lines.push(`  · ${k.name || k.id}${k.enabled ? '' : '（停用）'}`)
      return [{ type: 'text', text: lines.join('\n') }]
    }
    return [{ type: 'text', text: value.ok ? `已执行 ${value.action}` : `${value.action || '操作'} 未执行：${value.reason || value.error}` }]
  }

  async function probeTool(args) {
    const action = String((args && args.action) || 'query')
    if (action === 'query' || action === 'status') {
      const state = await readState()
      return {
        ok: true,
        readonly: true,
        probeTotal: n(state.probeTotal),
        probePatrol: state.probePatrol || null,
        rankedCount: Array.isArray(state.ranked) ? state.ranked.length : 0,
      }
    }
    if (action === 'run') {
      if (args.confirm !== true) {
        return { ok: false, status: 'confirm-required', action: 'probes.run', reason: '触发探针会产生真实上游请求，需要显式 confirm:true' }
      }
      const payload = {}
      if (args.providerId) payload.providerId = String(args.providerId)
      if (args.offerId) payload.offerId = String(args.offerId)
      if (Array.isArray(args.offerIds)) payload.offerIds = args.offerIds.map(String)
      if (args.limit !== undefined) payload.limit = Math.max(1, Math.min(20, Number(args.limit) || 5))
      if (args.lite !== undefined) payload.lite = Boolean(args.lite)
      return doAction('probes.run', { payload })
    }
    return { ok: false, status: 'unavailable', action, reason: `探针没有 action "${action}"` }
  }

  async function pricingTool(args) {
    const state = await readState()
    const wanted = String((args && args.model) || '').trim().toLowerCase()
    const benchmarks = state.benchmarks && typeof state.benchmarks === 'object' ? state.benchmarks : {}
    const ranked = (Array.isArray(state.ranked) ? state.ranked : [])
      .filter((row) => !wanted || String(row.modelKey || '').toLowerCase().includes(wanted))
      .slice(0, Math.max(1, Math.min(12, Number(args && args.limit) || 5)))
      .map((row) => ({
        model: row.modelKey || '-',
        spreadPct: n(row.spreadPct),
        cheapest: row.cheapest ? { providerId: row.cheapest.providerId || null, priceCnyPerMtok: n(row.cheapest.blendedCnyPerMtok) } : null,
      }))
    const benchmark = wanted
      ? Object.entries(benchmarks).filter(([k]) => k.toLowerCase().includes(wanted)).slice(0, 5)
      : Object.entries(benchmarks).slice(0, 5)

    if (args && args.setManualPrice === true) {
      if (!args.siteId || args.unitPrice === undefined) {
        return { ok: false, status: 400, action: 'provider.update', error: 'setManualPrice 需要显式 siteId 与 unitPrice' }
      }
      return doAction('provider.update', {
        params: { id: String(args.siteId) },
        payload: { unitPrice: Number(args.unitPrice) },
      })
    }
    // 基准价写入：body 必须是 {modelKey, in, out…}——daemon 的 PUT 从 body 取 modelKey，
    // 不是路径参数（这一点在我们的老实现里传错过，会直接 400「缺少 modelKey」）。
    if (args && args.deleteBenchmark === true && args.benchmarkKey) {
      if (args.confirm !== true) {
        return { ok: false, status: 'confirm-required', action: 'benchmark.delete', reason: '删除基准价需要显式 confirm:true' }
      }
      return doAction('benchmark.delete', { params: { key: String(args.benchmarkKey) } })
    }
    if (args && args.setBenchmark === true) {
      const key = String(args.benchmarkKey || args.model || '').trim()
      const price = Number(args.benchmarkPrice)
      if (!key || !Number.isFinite(price) || price <= 0) {
        return { ok: false, status: 400, action: 'benchmark.upsert', error: 'setBenchmark 需要 benchmarkKey（或 model）与正数 benchmarkPrice' }
      }
      if (args.confirm !== true) {
        return { ok: false, status: 'confirm-required', action: 'benchmark.upsert', reason: '写基准价需要显式 confirm:true' }
      }
      const payload = { modelKey: key, in: price }
      const out = Number(args.benchmarkOutPrice)
      if (Number.isFinite(out) && out > 0) payload.out = out
      return doAction('benchmark.upsert', { payload })
    }
    return { ok: true, readonly: true, ranked, benchmarks: benchmark, count: ranked.length }
  }

  async function ignoreTool(args) {
    const state = await readState()
    const settings = state.settings || {}
    const current = Array.isArray(settings.ignoredModels) ? settings.ignoredModels.map(String) : []
    const action = String((args && args.action) || 'list')
    if (action === 'list' || !action) {
      return { ok: true, readonly: true, ignored: current, count: current.length }
    }
    if (action === 'panel-ignore') {
      return { ok: false, status: 'unavailable', action, reason: '本插件不支持面板独立忽略名单：只有守护进程全局 ignoredModels（会影响路由与网关）' }
    }
    const model = String((args && args.model) || '').trim()
    if (!model) return { ok: false, status: 400, action, error: '需要 model 参数' }
    if (args.confirm !== true) {
      return { ok: false, status: 'confirm-required', action: 'settings.patch', reason: `改动忽略名单会影响路由，需要显式 confirm:true` }
    }
    const next = action === 'unignore'
      ? current.filter((m) => m !== model)
      : (current.includes(model) ? current : [...current, model])
    return doAction('settings.patch', { payload: { ignoredModels: next } })
  }

  register({
    name: 'manageapi_sites',
    description: '只读列出 ManageAPI 站点：id/名称/类型/网站地址/余额/是否暂停/手填单价/令牌状态。可按 site 子串过滤。',
    parameters: { type: 'object', properties: { site: { type: 'string', description: '站点 id 或名称子串；省略列全部' } }, additionalProperties: false },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' }, count: { type: 'number' }, sites: { type: 'array' }, readonly: { type: 'boolean' } }, required: ['ok', 'sites'] }, render: renderSites },
    execute: async (args) => sitesTool(args),
  })

  register({
    name: 'manageapi_refresh_models',
    description:
      '手动刷新「模型服务商 → DSH ManageAPI」那条静态配置块里的模型清单：从网关 /v1/models 重新取，' +
      '整体替换 models 字段，其它字段（displayName/api/baseURL…）一字不动。块不存在时不新建。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          changed: { type: 'boolean' },
          reason: { type: 'string' },
          modelCount: { type: 'number' },
          models: { type: 'array' },
        },
        required: ['ok', 'changed', 'modelCount'],
      },
      render: (argsOrResult, value) => {
        if (value === undefined) {
          return argsOrResult && typeof argsOrResult === 'object' && 'ok' in argsOrResult
            ? renderRefreshModels(argsOrResult)
            : renderRefreshModels(undefined, { ok: false, reason: 'render 未收到执行结果' })
        }
        return renderRefreshModels(argsOrResult, value)
      },
    },
    execute: async (args) => refreshModelsTool(args, refreshModels),
  })

  register({
    name: 'manageapi_gateway',
    description: '查询网关状态（enabled/Key 数量，绝不回明文）。action=enable|disable 会改网关总开关，需 confirm:true。Key 的增删轮换本插件不开放（请到网页版）。',
    parameters: { type: 'object', properties: { action: { type: 'string', description: 'status | enable | disable | keys' }, confirm: { type: 'boolean', description: '写操作必须显式 true' } }, additionalProperties: false },
    output: { schema: genericSchema, render: renderGateway },
    execute: async (args) => gatewayTool(args),
  })

  register({
    name: 'manageapi_probe',
    description: '查询探针状态；action=run 且 confirm:true 时真的触发一轮探针（会产生真实上游请求，花 token 极少量）。',
    parameters: { type: 'object', properties: { action: { type: 'string', description: 'query | run' }, confirm: { type: 'boolean' }, providerId: { type: 'string' }, offerId: { type: 'string' }, offerIds: { type: 'array' }, limit: { type: 'number' }, lite: { type: 'boolean' } }, additionalProperties: false },
    output: { schema: genericSchema, render: textRender },
    execute: async (args) => probeTool(args),
  })

  register({
    name: 'manageapi_pricing',
    description: '查价比价与基准价（默认只读）。setManualPrice:true + siteId + unitPrice 改站点手填单价；setBenchmark:true + benchmarkKey + benchmarkPrice 写基准价；deleteBenchmark:true + benchmarkKey 删除基准价（写操作均需 confirm:true）。',
    parameters: {
      type: 'object',
      properties: {
        model: { type: 'string' },
        siteId: { type: 'string' },
        limit: { type: 'number' },
        setManualPrice: { type: 'boolean' },
        unitPrice: { type: 'number' },
        setBenchmark: { type: 'boolean' },
        deleteBenchmark: { type: 'boolean' },
        benchmarkKey: { type: 'string' },
        benchmarkPrice: { type: 'number' },
        benchmarkOutPrice: { type: 'number' },
        confirm: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    output: { schema: genericSchema, render: textRender },
    execute: async (args) => pricingTool(args),
  })

  register({
    name: 'manageapi_ignore',
    description: '查询/修改全局忽略名单（会同时影响路由与网关）。ignore/unignore 需 confirm:true。本插件不支持面板独立忽略名单。',
    parameters: { type: 'object', properties: { action: { type: 'string', description: 'list | ignore | unignore' }, model: { type: 'string' }, confirm: { type: 'boolean' } }, additionalProperties: false },
    output: { schema: genericSchema, render: textRender },
    execute: async (args) => ignoreTool(args),
  })

  function dispose() {
    for (const fn of disposers.splice(0, disposers.length)) {
      try {
        fn()
      } catch {
        /* ignore */
      }
    }
  }

  return { dispose, info: () => ({ ...info, names: [...info.names], failed: [...info.failed] }) }
}
