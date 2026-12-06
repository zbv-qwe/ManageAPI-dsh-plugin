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

  async function statusTool(args) {
    const what = String((args && args.what) || 'overview')
    if (what === 'sites' || what === 'gateway' || what === 'budget') return statusSection(what)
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

  /** status 的分区视图（sites / gateway / budget）：合并原来单独的 sites、gateway 只读部分 */
  async function statusSection(what) {
    const state = await readState()
    if (what === 'sites') {
      const rows = (Array.isArray(state.providers) ? state.providers : []).map((p) => ({
        id: p.id,
        name: p.name || p.id,
        kind: p.kind || null,
        siteUrl: p.siteUrl || p.baseUrl || null,
        paused: Boolean(p.paused),
        balanceDepleted: Boolean(p.balanceDepleted),
        quotaRemaining: n(p.quotaRemaining),
        unitPrice: n(p.unitPrice),
        hasAdminToken: Boolean(p.hasAdminToken),
        tokenStatus: p.tokenStatus || null,
        captchaKind: p.captchaKind || null,
        tier4: (p.longTerm && p.longTerm.tier4) || (p.longTerm && p.longTerm.tier) || null,
      }))
      return { ok: true, readonly: true, what, count: rows.length, sites: rows }
    }
    if (what === 'gateway') {
      const g = state.gateway || {}
      const keys = (Array.isArray(g.keys) ? g.keys : []).map((k) => ({ id: k.id, name: k.name, enabled: Boolean(k.enabled) }))
      const expose = (state.settings && state.settings.gateway && state.settings.gateway.expose) || { mode: 'all', rules: [] }
      const allowed = (Array.isArray(expose.rules) ? expose.rules : []).filter((r) => r && r.type === 'model').length
      return {
        ok: true,
        readonly: true,
        what,
        enabled: Boolean(g.enabled),
        keyCount: keys.length,
        keys,
        expose: { mode: expose.mode === 'custom' ? 'custom' : 'all', allowedModelCount: allowed },
        hint: '这里只列 Key 的名称与状态，绝不返回 Key 明文；Key 增删轮换请在网页版操作',
      }
    }
    // budget
    const totals = (state.usage && state.usage.totals) || {}
    if (totals && (totals.requests || totals.input || totals.output)) budget.absorbUsage(totals)
    return { ok: true, readonly: true, what: 'budget', budget: budget.snapshot() }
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
    // refresh:true = 先让 adapter 重新拉一次清单再返回（吸收旧的 manageapi_refresh_models）
    let refreshed = null
    if (args && args.refresh === true && typeof refreshModels === 'function') {
      refreshed = await refreshModelsTool(args, refreshModels)
    }
    const state = await readState()
    const names = providerNames(state)
    const limit = Math.max(1, Math.min(12, Number(args?.limit) || 5))
    const wanted = String(args?.model || '').trim().toLowerCase()
    const ranked = Array.isArray(state.ranked) ? state.ranked : []
    let picked = wanted
      ? ranked.filter((row) => String(row.modelKey || '').toLowerCase().includes(wanted)).slice(0, 3)
      : ranked.slice(0, limit)
    // 对外放行 / 忽略名单：AI 不用再猜「这个模型到底能不能用、看不看得见」
    const expose = (state.settings && state.settings.gateway && state.settings.gateway.expose) || { mode: 'all', rules: [] }
    const allowMode = expose.mode === 'custom' ? 'custom' : 'all'
    const allowedKeys = (Array.isArray(expose.rules) ? expose.rules : []).filter((r) => r && r.type === 'model' && r.modelKey).map((r) => String(r.modelKey))
    const ignoredKeys = (Array.isArray(state.settings && state.settings.ignoredModels) ? state.settings.ignoredModels : []).map(String)
    if (args && args.onlyAllowed === true && allowMode === 'custom') {
      picked = ranked.filter((row) => allowedKeys.includes(String(row.modelKey || '')))
      if (!wanted) picked = picked.slice(0, Math.max(limit, picked.length))
    }
    const items = picked.map((row) => ({
      model: row.modelKey || '-',
      providerCount: n(row.providerCount),
      spreadPct: n(row.spreadPct),
      cheapest: row.cheapest
        ? { provider: names.get(row.cheapest.providerId) || row.cheapest.providerId || '-', upstreamName: row.cheapest.upstreamName || null, priceCnyPerMtok: n(row.cheapest.blendedCnyPerMtok) }
        : null,
      allowed: allowMode === 'all' ? true : allowedKeys.includes(String(row.modelKey || '')),
      ignored: ignoredKeys.includes(String(row.modelKey || '')),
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
      return { matched: false, models: [], note: wanted ? `没有匹配「${args.filter || args.model}」的在售模型` : '暂无可比价的模型' }
    }
    return { matched: true, models: items, totalRanked: ranked.length, allowMode, allowedCount: allowedKeys.length, ignoredCount: ignoredKeys.length }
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

  /** 模型键归一：trim、去空、去重（顺序保留） */
  function normalizeModels(list) {
    const out = []
    for (const raw of Array.isArray(list) ? list : []) {
      const key = String(raw || '').trim()
      if (key && !out.includes(key)) out.push(key)
    }
    return out
  }

  /** 通配：只支持 *（任意串），其余按字面量；大小写不敏感。不用正则，避免用户输入被当表达式。 */
  function globMatch(pattern, text) {
    const p = String(pattern || '').toLowerCase()
    const t = String(text || '').toLowerCase()
    if (!p) return false
    if (!p.includes('*')) return p === t
    const parts = p.split('*')
    let idx = 0
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]
      if (!part) continue
      const at = t.indexOf(part, idx)
      if (at < 0) return false
      if (i === 0 && p[0] !== '*' && at !== 0) return false
      idx = at + part.length
    }
    if (!p.endsWith('*') && !t.endsWith(parts[parts.length - 1])) return false
    return true
  }

  /** 站点解析：id 精确或名称子串，必须唯一命中（多个就报错，绝不猜） */
  function resolveSite(state, needle) {
    const raw = String(needle || '').trim().toLowerCase()
    if (!raw) return { ok: false, error: '需要 site（站点 id 或名称子串）' }
    const list = (Array.isArray(state.providers) ? state.providers : []).filter((p) => p && p.id)
    const byId = list.filter((p) => String(p.id).toLowerCase() === raw)
    if (byId.length === 1) return { ok: true, provider: byId[0] }
    const byName = list.filter((p) => String(p.name || '').toLowerCase().includes(raw))
    if (byName.length === 1) return { ok: true, provider: byName[0] }
    if (byName.length === 0) return { ok: false, error: `没有匹配「${needle}」的站点` }
    return { ok: false, error: `「${needle}」匹配到 ${byName.length} 个站点（${byName.map((p) => p.name || p.id).join(' / ')}），请写更具体一点` }
  }

  /**
   * 对外放行（白名单）：只影响 /v1/models 与插件模型清单，不动路由与计费。
   * 和忽略名单的区别要在返回里说清：ignore 是硬禁用（连路由一起掐），allow 只控制「看不看得见」。
   */
  async function allowTool(args) {
    const state = await readState()
    const gateway = (state.settings && state.settings.gateway) || {}
    const expose = gateway.expose && typeof gateway.expose === 'object' ? gateway.expose : null
    const mode = expose && expose.mode === 'custom' ? 'custom' : 'all'
    const rules = expose && Array.isArray(expose.rules) ? expose.rules : []
    const modelsOf = (rs) => (Array.isArray(rs) ? rs : [])
      .filter((r) => r && r.type === 'model' && r.modelKey)
      .map((r) => String(r.modelKey))
    const action = String((args && args.action) || 'list')

    if (action === 'list' || !action) {
      return {
        ok: true, readonly: true, action: 'list', mode, rules,
        models: modelsOf(rules),
        visibleModels: modelsOf(rules).length,
        note: mode === 'all' ? '当前是全部放行（外部能看到所有在役模型）' : '当前是白名单：只有列出的模型对外可见',
      }
    }
    if (args.confirm !== true) {
      return { ok: false, status: 'confirm-required', action, reason: '改「对外放行」会影响外部能看到的模型，需要显式 confirm:true' }
    }

    const write = (next) => runWrite({ port, method: 'PUT', path: '/api/gateway/expose', payload: next, log })
    const customRules = (keys) => keys.map((k) => ({ type: 'model', modelKey: k }))
    const summarize = (keys, extra = '') => {
      const list = keys.length ? keys.join(' / ') : '（空）'
      return `已${extra || '设置'} ${keys.length} 个模型（${list}），外部现在能看到 ${keys.length} 个模型；要连路由一起掐请用 ignore`
    }

    if (action === 'only') {
      const keys = normalizeModels(args.models)
      if (!keys.length) return { ok: false, status: 400, action, error: 'only 需要 models（数组，至少一个模型身份键）' }
      const result = await write({ mode: 'custom', rules: customRules(keys) })
      return { ok: true, action, mode: 'custom', models: keys, message: summarize(keys, '只放行'), ...result }
    }
    if (action === 'add') {
      const keys = normalizeModels(args.models)
      if (!keys.length) return { ok: false, status: 400, action, error: 'add 需要 models（数组）' }
      if (mode === 'all') {
        return { ok: false, status: 'conflict', action, mode, note: '当前是全部放行，先 only 指定白名单，或 reset 回来后再 add' }
      }
      const existing = modelsOf(rules)
      const merged = [...existing]
      for (const k of keys) if (!merged.includes(k)) merged.push(k)
      const kept = rules.filter((r) => !(r && r.type === 'model'))
      const result = await write({ mode: 'custom', rules: [...kept, ...customRules(merged)] })
      return { ok: true, action, mode: 'custom', models: merged, message: summarize(merged, '追加放行到'), ...result }
    }
    if (action === 'remove') {
      const keys = normalizeModels(args.models)
      if (!keys.length) return { ok: false, status: 400, action, error: 'remove 需要 models（数组）' }
      const remaining = modelsOf(rules).filter((k) => !keys.includes(k))
      const kept = rules.filter((r) => !(r && r.type === 'model'))
      const nextRules = [...kept, ...customRules(remaining)]
      const next = nextRules.length ? { mode: 'custom', rules: nextRules } : { mode: 'all', rules: [] }
      const result = await write(next)
      return { ok: true, action, mode: next.mode, models: remaining, message: summarize(remaining, '移除后仍放行'), ...result }
    }
    if (action === 'reset') {
      const result = await write({ mode: 'all', rules: [] })
      return { ok: true, action, mode: 'all', models: [], message: '已恢复全部放行：外部能看到所有在役模型', ...result }
    }
    return { ok: false, status: 400, action, error: `不认识的 action：${action}（list / only / add / remove / reset）` }
  }

  /** 忽略名单：支持批量（models 数组）；每次写完带着最新名单往下走 */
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
    const batch = normalizeModels([...(Array.isArray(args.models) ? args.models : []), args.model])
    if (!batch.length) return { ok: false, status: 400, action, error: '需要 model 或 models（数组）' }
    if (args.confirm !== true) {
      return { ok: false, status: 'confirm-required', action: 'settings.patch', reason: '改动忽略名单会影响路由，需要显式 confirm:true' }
    }
    let working = [...current]
    const results = []
    for (const model of batch) {
      const next = action === 'unignore'
        ? working.filter((m) => m !== model)
        : (working.includes(model) ? working : [...working, model])
      const res = await doAction('settings.patch', { payload: { ignoredModels: next } })
      results.push({ model, ok: Boolean(res && res.ok), error: (res && (res.error || res.reason)) || null })
      if (res && res.ok) { working = next; if (typeof cache === 'object' && cache) cache = { at: 0, state: null, error: '' } }
    }
    const failed = results.filter((r) => !r.ok)
    return {
      ok: failed.length === 0,
      action,
      results,
      ignored: working,
      count: working.length,
      summary: `成功 ${results.length - failed.length} 个 / 失败 ${failed.length} 个`,
    }
  }

  /**
   * 唯一写入口：所有「改配置」的动作都在这里，AI 一句话就能调。
   * 读的部分别放这里——那是 manageapi_status / manageapi_models / manageapi_usage 的活。
   */
  async function adminTool(args) {
    const action = String((args && args.action) || '')
    const notConfirm = { ok: false, status: 'confirm-required', action, reason: '这是写操作，需要显式 confirm:true' }

    if (action === 'allow') return allowTool({ action: 'only', models: args.models, confirm: args.confirm })
    if (action === 'allow_add') return allowTool({ action: 'add', models: args.models, confirm: args.confirm })
    if (action === 'allow_remove') return allowTool({ action: 'remove', models: args.models, confirm: args.confirm })
    if (action === 'allow_reset') return allowTool({ action: 'reset', confirm: args.confirm })

    if (action === 'ignore' || action === 'unignore') {
      const patterns = normalizeModels([...(Array.isArray(args.models) ? args.models : []), args.model])
      if (!patterns.length) return { ok: false, status: 400, action, error: '需要 model 或 models（支持 qwen* 这种通配）' }
      if (args.confirm !== true) return notConfirm
      const state = await readState()
      const known = new Set()
      for (const row of (Array.isArray(state.ranked) ? state.ranked : [])) known.add(String(row.modelKey || ''))
      for (const p of (Array.isArray(state.providers) ? state.providers : [])) {
        for (const o of (Array.isArray(p.offers) ? p.offers : [])) if (o && (o.modelKey || o.upstreamName)) known.add(String(o.modelKey || o.upstreamName))
      }
      for (const m of (Array.isArray(state.settings && state.settings.ignoredModels) ? state.settings.ignoredModels : [])) known.add(String(m))
      const targets = []
      for (const pattern of patterns) {
        if (!pattern.includes('*')) { if (!targets.includes(pattern)) targets.push(pattern); continue }
        const hits = [...known].filter((k) => globMatch(pattern, k))
        if (!hits.length) return { ok: false, status: 404, action, error: `通配「${pattern}」没有命中任何模型` }
        for (const hit of hits) if (!targets.includes(hit)) targets.push(hit)
      }
      const res = await ignoreTool({ action, models: targets, confirm: true })
      return { ...res, patterns, targets: targets.length }
    }

    if (action === 'gateway_on' || action === 'gateway_off') {
      if (args.confirm !== true) return notConfirm
      return doAction('gateway.toggle', { payload: { enabled: action === 'gateway_on' } })
    }

    if (action === 'pause_site' || action === 'resume_site') {
      if (args.confirm !== true) return notConfirm
      const state = await readState()
      const hit = resolveSite(state, args.site)
      if (!hit.ok) return { ok: false, status: 'ambiguous-or-missing', action, error: hit.error }
      const res = await doAction('provider.update', { params: { id: hit.provider.id }, payload: { paused: action === 'pause_site' } })
      return {
        ...res,
        site: { id: hit.provider.id, name: hit.provider.name || hit.provider.id },
        message: `${hit.provider.name || hit.provider.id} 已${action === 'pause_site' ? '暂停' : '恢复'}`,
      }
    }

    if (action === 'probe') {
      if (args.confirm !== true) return notConfirm
      const payload = {}
      if (args.site) {
        const state = await readState()
        const hit = resolveSite(state, args.site)
        if (!hit.ok) return { ok: false, status: 'ambiguous-or-missing', action, error: hit.error }
        payload.providerId = hit.provider.id
      }
      if (args.limit !== undefined) payload.limit = Math.max(1, Math.min(20, Number(args.limit) || 5))
      return doAction('probes.run', { payload })
    }

    if (!action) {
      return {
        ok: true, readonly: true,
        actions: ['allow', 'allow_add', 'allow_remove', 'allow_reset', 'ignore', 'unignore', 'gateway_on', 'gateway_off', 'pause_site', 'resume_site', 'probe'],
        hint: '只看不改请用 manageapi_status / manageapi_models / manageapi_usage',
      }
    }
    return { ok: false, status: 400, action, error: `不认识的 action：${action}` }
  }

  // 写操作唯一出口：语义动作先经 tool-actions 映射成 (method, path)，
  // 再交给 write-proxy 的 runWrite 转发（白名单只有那一份）。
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

  // ── 工具面：5 个（读三个 + 查改价格一个 + 唯一写入口一个）──────────
  // 设计口径：用户要「一句话让 AI 改配置」，所以写操作全部收进 manageapi_admin，
  // 不再按「网关 / 探针 / 忽略 / 放行」各开一个工具——工具越多，模型选错的概率越大。
  register({
    name: 'manageapi_status',
    description: '只读总览。what=overview（默认）：站点数/模型数/今日用量/预算；'
      + 'what=sites：每个站点的余额、令牌状态、是否暂停、验证码类型、长期档位；'
      + 'what=gateway：网关开关、Key 数量（绝不回明文）、对外放行了几个模型；'
      + 'what=budget：会话/每日预算用量。要看模型与价格用 manageapi_models，要改配置用 manageapi_admin。',
    parameters: {
      type: 'object',
      properties: { what: { type: 'string', description: 'overview | sites | gateway | budget' } },
      additionalProperties: false,
    },
    output: { schema: genericSchema, render: textRender },
    execute: async (args) => statusTool(args),
  })

  register({
    name: 'manageapi_models',
    description: '只读查看模型 × 站点：价格、能力、以及每个模型**是否被放行 / 被忽略**（不用猜）。'
      + 'filter 按模型名子串过滤；onlyAllowed:true 只看被放行的；refresh:true 先重新拉一次网关清单再返回。'
      + '要「改」放行或忽略名单请用 manageapi_admin。',
    parameters: {
      type: 'object',
      properties: {
        filter: { type: 'string', description: '模型名/身份键子串' },
        model: { type: 'string', description: 'filter 的旧别名' },
        limit: { type: 'number' },
        onlyAllowed: { type: 'boolean', description: '只返回被放行的模型' },
        refresh: { type: 'boolean', description: '先重新拉一次模型清单' },
      },
      additionalProperties: false,
    },
    output: { schema: genericSchema, render: textRender },
    execute: async (args) => modelsTool(args),
  })

  register({
    name: 'manageapi_usage',
    description: '只读用量明细（按站/模型/天）。days 默认 7。',
    parameters: { type: 'object', properties: { days: { type: 'number' }, limit: { type: 'number' } }, additionalProperties: false },
    output: { schema: genericSchema, render: textRender },
    execute: async (args) => usageTool(args),
  })

  register({
    name: 'manageapi_pricing',
    description: '比价 + 改价。只读：列模型跨站价格与基准价差距；写：setManualPrice（站点手填单价）、setBenchmark / deleteBenchmark（基准价）。改价需 confirm:true。',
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
    name: 'manageapi_admin',
    description: '唯一写入口：一句话改配置，改完立即生效、不用重启。action 取值——'
      + 'allow（对外白名单：只放行 models 里的模型，等价 mode:custom）、allow_add / allow_remove / allow_reset（恢复全部放行）、'
      + 'ignore / unignore（硬禁用：连路由与网关一起掐，支持 models 批量与 qwen* 这种通配）、'
      + 'gateway_on / gateway_off（网关总开关）、pause_site / resume_site（site 传 id 或名称子串，必须唯一命中）、'
      + 'probe（跑一轮探针，花极少量 token）。'
      + '区别：allow 只管「对外看不看得见」，ignore 是「路由层面直接不用」。'
      + '每个写操作都必须 confirm:true；不给 action 会返回动作清单。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'allow | allow_add | allow_remove | allow_reset | ignore | unignore | gateway_on | gateway_off | pause_site | resume_site | probe' },
        models: { type: 'array', items: { type: 'string' }, description: '模型身份键或通配（如 qwen*）' },
        model: { type: 'string', description: 'models 的单个别名' },
        site: { type: 'string', description: '站点 id 或名称子串（必须唯一命中）' },
        limit: { type: 'number' },
        confirm: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    output: { schema: genericSchema, render: textRender },
    execute: async (args) => adminTool(args),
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
