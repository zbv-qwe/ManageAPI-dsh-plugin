// ── 站点（移植网页版 renderMonitor：KPI → 余额概览 → 实时流量 → 站点卡网格 → 告警/排名 → 路由明细）──
// 数据源是宿主新通道 GET /api/manage-api/monitor?days=N（转 daemon 的 /api/monitor 产物：余额曲线 /
// 站点账单花费 / 告警 / 公告 / 同步记录）。站点卡网格仍读 /api/state 快照（那是每张卡自己的用量口径，
// 网页版也是分开的）。class 名与文案尽量和网页版 1:1。

var MONITOR_PAGE_SIZE = 9
var MONITOR_CHART_WINDOWS = [7, 14, 30]
var MONITOR_FX_FALLBACK = 7.2

// 网页版 SPEND_RANGES：真实花费卡的三个时间段（今天 / 本周 / 本月）
var MONITOR_SPEND_RANGES = [
  { key: 'today', label: '今天' },
  { key: 'week', label: '本周' },
  { key: 'month', label: '本月' },
]

// 网页版 SERIES_COLORS：站点胶囊与堆叠柱的取色顺序（和 theme.js 里的 .series-N 一一对应）
var MONITOR_SERIES_COLORS = [
  'hsl(226 55% 52%)', 'hsl(18 60% 52%)', 'hsl(166 45% 38%)', 'hsl(268 42% 56%)',
  'hsl(340 48% 55%)', 'hsl(43 65% 45%)', 'hsl(200 50% 45%)', 'hsl(100 30% 42%)',
]

// ── 数值 / 时间 ───────────────────────────────────────────────

/** null / '' / 非数字一律当「没有数据」，不能变成 0。 */
function monitorNum(value) {
  if (value === null || value === undefined || value === '') return null
  var n = typeof value === 'number' ? value : Number(value)
  return isFinite(n) ? n : null
}

/**
 * 分组显示名：本地改名（`groupAlias`）优先，**内部键一律仍用原始 `group`**。
 *
 * 为什么分两个字段：分组名是站点起的（可用渠道 / 倍率名），用户想按自己的叫法看；
 * 但判档、决策打分、Key 分组选择、expose rules 里的 group 都必须拿站点原名，
 * 别名只影响文案。后端在 offer 上给 `groupAlias`（自定义名或 null），`group` 永远是原名。
 */
function groupAliasOf(offer) {
  var alias = offer && offer.groupAlias
  if (typeof alias !== 'string') return ''
  alias = alias.trim()
  return alias === '' ? '' : alias
}

/** 展示用分组名：别名 > 站点原名 > fallback。 */
function groupLabelOf(offer, fallback) {
  var alias = groupAliasOf(offer)
  if (alias) return alias
  var raw = String((offer && offer.group) || '').trim()
  return raw === '' ? String(fallback || '') : raw
}

/** 有别名时 chip 的 title：把站点原名说出来（别名只是文案，不是数据）。 */
function groupChipTitle(offer, fallback) {
  var alias = groupAliasOf(offer)
  var raw = String((offer && offer.group) || '').trim()
  if (alias && raw) return '原名：' + raw
  return raw || String(fallback || '')
}

/** providerId + 原始 group → 别名索引（决策/探针的行只有这两把钥匙，建一次别逐行扫）。 */
function groupAliasIndex(offers) {
  var map = {}
  ;(Array.isArray(offers) ? offers : []).forEach(function (offer) {
    if (!offer) return
    var alias = groupAliasOf(offer)
    if (!alias) return
    map[String(offer.providerId) + '\u0000' + String(offer.group || '')] = alias
  })
  return map
}

function groupAliasAt(index, providerId, group) {
  if (!index) return ''
  return index[String(providerId) + '\u0000' + String(group || '')] || ''
}

function monitorTs(ts) {
  if (typeof ts === 'number') return isFinite(ts) ? ts : 0
  var t = Date.parse(String(ts || ''))
  return isFinite(t) ? t : 0
}

function monitorAgo(ts) {
  var t = monitorTs(ts)
  if (!t) return ''
  var m = Math.max(0, Math.floor((Date.now() - t) / 60000))
  if (m < 1) return '刚刚'
  if (m < 60) return m + ' 分钟前'
  var hr = Math.floor(m / 60)
  if (hr < 24) return hr + ' 小时前'
  var d = Math.floor(hr / 24)
  return d < 30 ? d + ' 天前' : Math.floor(d / 30) + ' 个月前'
}

function monitorStamp(ts) {
  var t = monitorTs(ts)
  if (!t) return '—'
  var d = new Date(t)
  var p = function (v) { return v < 10 ? '0' + v : String(v) }
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
}

// ── 长期验证 / 令牌续期：纯映射（面板只做展示与判定，不猜后端语义）──────
//
// 后端给每个 provider 下发：tokenRenewal('refresh'|'login'|null)、adminTokenExpiresAt、
// tokenStatus / tokenStatusMessage、tokenRenewError、tokenRenewedAt、tokenRenewMethod、
// hasRefreshToken、hasLoginCred、sessionRenewWarning。
// 老 daemon 没有 has* / sessionRenewWarning 时，用 tokenRenewal 与导入来源兜底，
// 保证「能不能长期自动续」这句话仍然说得准。

var MONITOR_TOKEN_RENEWAL = {
  refresh: { label: '自动刷新', cls: 'ok', hint: 'refresh_token 有效时到期自动换新令牌，不用手动' },
  login: { label: '账号重登', cls: '', hint: '没有可用的 refresh_token，靠账号密码重新登录换令牌' },
  manual: { label: '仅手动', cls: 'warn', hint: '既没有 refresh_token 也没有账号密码，只能手动重导令牌' },
}

/** 续期方式：refresh（自动）/ login（账号重登）/ manual（仅手动）。 */
function monitorTokenRenewal(p) {
  var raw = p && p.tokenRenewal
  var hasRefresh = p && p.hasRefreshToken === true
  var hasLogin = p && p.hasLoginCred === true
  if (raw === 'refresh' || hasRefresh) return Object.assign({ key: 'refresh' }, MONITOR_TOKEN_RENEWAL.refresh)
  if (raw === 'login' || hasLogin) return Object.assign({ key: 'login' }, MONITOR_TOKEN_RENEWAL.login)
  return Object.assign({ key: 'manual' }, MONITOR_TOKEN_RENEWAL.manual)
}

/**
 * 「这个站只能撑到过期」的判定：sub2api + 会话导入 + 没有 refresh_token。
 * 后端给了 sessionRenewWarning 就用它；没给就按导入来源兜底（北辰那种）。
 */
function monitorTokenSessionWarning(p) {
  if (!p) return false
  if (p.sessionRenewWarning === true) return true
  if (p.hasRefreshToken === true) return false
  return String(p.kind || '') === 'sub2api' && String(p.adminTokenSource || '') === 'session'
}

/** 到期状态：ok / soon(<24h) / expired / unknown。 */
function monitorTokenExpiry(p, now) {
  var iso = p && p.adminTokenExpiresAt
  var clock = typeof now === 'number' && isFinite(now) ? now : Date.now()
  if (!iso) return { state: 'unknown', label: '未知', cls: '', hours: null, text: '未知' }
  var t = monitorTs(iso)
  if (!t) return { state: 'unknown', label: '未知', cls: '', hours: null, text: '未知' }
  var hours = (t - clock) / 3600000
  var text = monitorStamp(iso)
  if (t <= clock) return { state: 'expired', label: '已过期', cls: 'danger', hours: hours, text: text }
  if (hours < 24) return { state: 'soon', label: '临期', cls: 'warn', hours: hours, text: text }
  return { state: 'ok', label: '有效', cls: 'ok', hours: hours, text: text }
}

/**
 * 到期语义（后端 tokenDeadline 是唯一口径）：
 *   能自动续 → 「访问令牌 X 到期，系统会自动续期」
 *   不能自动续 → 「必须在 X 前在浏览器重新登录该站」（红字）
 * 后端没给这个字段（老 daemon）时退回本地推导，避免面板空白。
 */
function monitorTokenDeadline(p, now) {
  if (!p) return null
  var d = p.tokenDeadline
  var iso = d && d.expiresAt ? d.expiresAt : p.adminTokenExpiresAt
  if (!iso) return null
  var auto = d && typeof d.autoRenewable === 'boolean'
    ? d.autoRenewable
    : monitorTokenRenewal(p).key === 'refresh'
  var autoLoginInfo = p.autoLogin || {}
  var text
  if (auto) text = '访问令牌 ' + monitorStamp(iso) + ' 到期，系统会自动续期'
  else if (autoLoginInfo.captchaBlocked) {
    // 验证码站重试没用，只能靠浏览器登录态静默同步——别报成普通失败
    text = '此站自动登录会被验证码拦（' + monitorStamp(iso) + ' 到期）——请在 Chrome 登录该站，daemon 会静默同步'
  } else if (autoLoginInfo.canAutoLogin) {
    text = '必须在 ' + monitorStamp(iso) + ' 前续期一次（有凭据但上次失败，可点「测试续期」再试）'
  } else {
    text = '必须在 ' + monitorStamp(iso) + ' 前在浏览器重新登录该站，或先填写账号密码启用自动登录'
  }
  var level = d && d.level ? d.level : (monitorTokenExpiry(p, now).state === 'expired' ? 'urgent' : 'ok')
  return { text: text, danger: !auto, autoRenewable: auto, level: level }
}

/**
 * 建议操作：按「缺什么」给下一步，而不是笼统一句「去登录」。
 *   import-session：sub2api 会话导入、没有 refresh_token → 导入完整登录响应
 *   generate-token：new-api / one-api → 到站点后台生成长期令牌
 *   login：有账号没 refresh_token，或其它手动站 → 账号登录 / 重导令牌
 *   null：已经能自动续期且没有报错，不需要动作
 */
function monitorTokenAdvice(p) {
  if (!p) return null
  if (monitorTokenSessionWarning(p)) {
    return { key: 'import-session', label: '导入完整登录响应（含 refresh_token）', tip: '浏览器登录站点后，F12 → Network → 找 /api/v1/auth/login 的 Response 整段复制，粘到「账号登录 / 导入登录响应」里' }
  }
  var kind = String(p.kind || '')
  if (kind === 'new-api' || kind === 'one-api') {
    return { key: 'generate-token', label: '去站点后台生成长期令牌', tip: '到站点后台 /api/user/token 生成长期令牌，再贴回「长期令牌」' }
  }
  var renewal = monitorTokenRenewal(p)
  if (renewal.key === 'manual') {
    return { key: 'login', label: '账号登录 / 重导令牌', tip: '这把令牌只能用到过期，之后需要重新登录或重导令牌' }
  }
  if (p.tokenRenewError) {
    return { key: 'login', label: '重新登录 / 重导令牌', tip: '上次自动续期失败，先用账号登录一次换到新令牌' }
  }
  return null
}

/**
 * 长期验证分档（后端 longTerm 是唯一口径）：
 * auto=真正无人值守 / conditional=半自动 / manual=需手动。
 */
/**
 * 长期验证四档（后端 longTerm.tier4：silent / background / assisted / manual）。
 * 颜色即结论：绿=完全自动、蓝=后台静默登录、黄=需人工辅助、橙=需手动（红只留给「已失效」）。
 * 后端还没给 tier4 时按旧 tier 回落，保证老网关也能显示。
 */
var MONITOR_TIER4 = {
  silent: { label: '完全自动', cls: 'ok', hint: '不用人工，到期自动续期' },
  background: { label: '后台静默', cls: 'background', hint: '到期自动在后台浏览器登录一次，全程不用你动手' },
  assisted: { label: '需人工辅助', cls: 'warn', hint: '验证码程序过不去，需要你在弹出的窗口里过一次' },
  manual: { label: '需手动', cls: 'manual', hint: '没有可自动使用的凭据，只能手动处理' },
}

function monitorLongTerm(p) {
  var lt = (p && p.longTerm) || {}
  var tier4 = String(lt.tier4 || '')
  var tier = String(lt.tier || 'manual')
  if (!MONITOR_TIER4[tier4]) {
    // 老字段回落：auto→完全自动、conditional→后台静默、其余→需手动
    tier4 = tier === 'auto' ? 'silent' : tier === 'conditional' ? 'background' : 'manual'
  }
  var meta = MONITOR_TIER4[tier4]
  var reason = String(lt.reason4 || lt.reason || '')
  var rootCause = tier4 === 'silent' ? null : (lt.rootCause || null)
  return { tier4: tier4, label: meta.label, cls: meta.cls, hint: meta.hint, reason: reason, rootCause: rootCause, note: lt.note || '' }
}

/**
 * 根因一行话：为什么这一站做不到全自动（链条里第一个断点），不是复述「失败了」。
 * 半自动/需手动必须写，长期自动不写。
 */
function monitorRootCauseText(p) {
  var badge = monitorLongTerm(p)
  return badge.rootCause && badge.rootCause.text ? badge.rootCause.text : ''
}

/**
 * 探测依据的一行话：只描述「测到了什么」，没测就说「账号未验证」，不猜。
 */
function monitorLongTermEvidence(probe) {
  if (!probe || !probe.evidence) return ''
  var ev = probe.evidence
  var browser = ev.browser === 'found-valid' ? 'Chrome 登录态有效'
    : ev.browser === 'found-invalid' ? 'Chrome 登录态已失效'
      : ev.browser === 'unknown' ? 'Chrome 登录态未验证'
        : ev.browser === 'not-found' ? 'Chrome 无登录态' : ''
  var refresh = ev.refresh === 'ok' ? 'refresh 正常' : ev.refresh === 'fail' ? 'refresh 失败' : ''
  var login = ev.login === 'ok' ? '账号登录成功'
    : ev.login === 'captcha' ? '账号登录被验证码拦'
      : ev.login === 'untested' ? '账号未验证'
        : ev.login === 'fail' ? '账号登录失败' : ''
  return [browser, refresh, login].filter(Boolean).join(' · ')
}

/**
 * 续期链（登录 → refresh → 重读 Chrome → 长期令牌 → 只读校验）的结果怎么讲：
 * 成功说「已自动续期到 X」，失败说「卡在哪一步、原文是什么」。
 */
function monitorRenewMethodLabel(method) {
  if (method === 'login') return '账号登录'
  if (method === 'refresh') return 'refresh 刷新'
  if (method === 'browser') return '浏览器登录态'
  if (method === 'long-lived') return '长期令牌'
  return method || '续期'
}

function monitorRenewChainSummary(chain) {
  if (!chain) return ''
  if (chain.final === 'renewed') {
    return chain.expiresAt
      ? '已自动续期到 ' + monitorStamp(chain.expiresAt) + '（' + monitorRenewMethodLabel(chain.method) + '）'
      : '已续期（' + monitorRenewMethodLabel(chain.method) + '）'
  }
  var failed = (chain.steps || []).filter(function (s) { return s && s.ok === false && s.error })
  var blocker = failed.length ? failed[failed.length - 1].error : (chain.error || '没有拿到新令牌')
  return '全链失败，卡在：' + blocker
}

function monitorRenewChainLines(chain) {
  if (!chain || !Array.isArray(chain.steps)) return []
  return chain.steps
    .filter(function (s) { return s && (s.ok !== null || s.error) })
    .map(function (s) {
      return (s.ok === true ? '✓' : s.ok === false ? '✗' : '·') + ' ' + s.name + (s.error ? '：' + s.error : '')
    })
}

/** 顶部总览：几个站能自动续、几个仅手动、几个已过期。 */
function monitorTokenSummary(providers, now) {
  var out = { total: 0, silent: 0, background: 0, assisted: 0, manual: 0, expired: 0, auto: 0, conditional: 0 }
  ;(providers || []).forEach(function (p) {
    if (!p) return
    out.total += 1
    var tier4 = monitorLongTerm(p).tier4
    if (tier4 === 'silent') out.silent += 1
    else if (tier4 === 'background') out.background += 1
    else if (tier4 === 'assisted') out.assisted += 1
    else out.manual += 1
    // 旧键沿用四档映射，避免老调用方拿到 undefined
    if (tier4 === 'silent') out.auto += 1
    else if (tier4 === 'background') out.conditional += 1
    if (monitorTokenExpiry(p, now).state === 'expired') out.expired += 1
  })
  return out
}

/** 卡片上那句短原因：≤30 字，长内容一律收进详情弹窗 */
function monitorLongTermShortReason(p) {
  var lt = (p && p.longTerm) || {}
  if (lt.reason4) {
    var r4 = String(lt.reason4)
    return r4.length > 30 ? r4.slice(0, 30) + '…' : r4
  }
  var code = (lt.rootCause && lt.rootCause.code) || ''
  var map = {
    'browser-session-only': '只有浏览器登录态，会过期',
    'short-refresh': '只有短期 refresh，不能一直轮换',
    'captcha-login': '登录需人机验证',
    'no-credentials': '无免人工凭据',
    'refresh-dead': 'refresh 已失效且无账号',
    'session-expired': '登录会话已过期，需重登',
    'login-failed': '有账号但登录失败',
  }
  if (map[code]) return map[code]
  var reason = lt.reason || ''
  return reason.length > 30 ? reason.slice(0, 30) + '…' : reason
}

/**
 * 「长期令牌 / 续期」详情弹窗：卡片只留摘要，长内容全部进这里。
 * 分块：状态摘要 → 根因全文 → 怎么做就能变绿 → 续期链每步 → 依据 → 操作。
 */
function MonitorTokenDetail(props) {
  var p = props.provider || {}
  var onClose = props.onClose || function () {}
  var actions = props.actions || {}
  var badge = monitorLongTerm(p)
  var deadline = monitorTokenDeadline(p)
  var chain = p.renewChain || null
  var lines = monitorRenewChainLines(chain)
  var evidence = monitorLongTermEvidence(p.longTermProbe)
  var expiry = monitorTokenExpiry(p)
  var lastRenew = p.tokenRenewedAt
    ? monitorAgo(p.tokenRenewedAt) + (p.tokenRenewMethod ? ' · ' + p.tokenRenewMethod : '')
    : '还没记录'

  function section(title, body) {
    return h('div', { key: title },
      h('div', { className: 'hint', style: { marginBottom: '4px' } }, title),
      body)
  }

  return h('div', {
    className: 'modal',
    style: { position: 'fixed', inset: '0', zIndex: 200 },
    onClick: function (event) { if (event.target === event.currentTarget) onClose() },
  },
  h('div', { className: 'modal-backdrop', onClick: onClose }),
  h('div', { className: 'modal-panel', style: { maxWidth: '720px', maxHeight: '86vh', overflowY: 'auto' } },
    h('div', { className: 'modal-head' },
      h('b', null, (p.name || '') + ' · 长期令牌 / 续期'),
      h('button', { type: 'button', className: 'ghost', onClick: onClose }, '关闭')),
    h('div', { className: 'modal-body', style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
      section('状态摘要', h('div', null,
        h('span', { className: 'badge ' + badge.cls }, badge.label),
        h('span', { className: 'hint', style: { marginLeft: '6px' } }, badge.reason),
        // 到期只讲一遍：有 tokenDeadline 就用它（它是唯一口径），否则退回 expiresAt
        deadline
          ? h('div', {
              className: 'hint',
              style: { marginTop: '4px', color: deadline.danger ? 'var(--danger)' : 'var(--faint)' },
            }, deadline.text + ' · 上次续期 ' + lastRenew)
          : h('div', { className: 'hint', style: { marginTop: '4px' } },
              '到期 ' + (expiry.state === 'unknown' ? '未知' : expiry.text) + ' · 上次续期 ' + lastRenew),
        p.tokenRenewError
          ? h('div', { className: 'hint', style: { marginTop: '2px', color: 'var(--danger)', wordBreak: 'break-all' } }, '上次失败：' + p.tokenRenewError)
          : null,
        monitorTokenSessionWarning(p)
          ? h('div', { className: 'hint', style: { marginTop: '2px', color: 'var(--danger)' } }, '此站只能撑到过期，无法自动续期——补导一次完整登录响应（含 refresh_token）')
          : null)),
      badge.rootCause
        ? section('为什么不能永久自动（根因）',
          h('div', { style: { color: 'var(--manual)' } }, badge.rootCause.text))
        : null,
      p.longTerm && p.longTerm.action
        ? section('怎么做就能变绿', h('div', { style: { color: 'var(--accent)' } }, p.longTerm.action))
        : null,
      (lines.length || monitorRenewChainSummary(chain))
        ? section('续期链结果' + (chain && chain.at ? ' · ' + monitorStamp(chain.at) : ''),
          h('div', null,
            h('div', { style: { color: chain && chain.final === 'renewed' ? 'var(--accent)' : 'var(--manual)' } }, monitorRenewChainSummary(chain)),
            h('details', { style: { marginTop: '4px' } },
              h('summary', { className: 'hint' }, '每步明细（' + lines.length + '）'),
              lines.map(function (line) {
                return h('div', { className: 'hint', key: line, style: { whiteSpace: 'pre-wrap' } }, line)
              }))))
        : null,
      badge.note ? section('校验说明', h('div', { className: 'hint' }, badge.note)) : null,
      evidence ? section('探测依据', h('div', { className: 'hint' }, evidence)) : null,
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '4px' } },
        h('button', { type: 'button', className: 'ghost tiny', disabled: props.testBusy, onClick: actions.testRenew }, props.testBusy ? '测试中…' : '测试续期'),
        h('button', { type: 'button', className: 'ghost tiny', disabled: props.chainBusy, onClick: actions.renewChain }, props.chainBusy ? '续期中…' : '重新尝试全链'),
        h('button', { type: 'button', className: 'ghost tiny', disabled: props.probeBusy, onClick: actions.probe }, props.probeBusy ? '检测中…' : '重新检测（深探）'),
        p.manualVerifyNeeded
          ? h('button', { type: 'button', className: 'ghost tiny', onClick: function () { if (actions.capture) actions.capture() } }, '去验证')
          : null,
        h('button', { type: 'button', className: 'ghost tiny', onClick: function () { if (actions.syncBrowser) actions.syncBrowser() } }, '立即同步'),
        h('button', {
          type: 'button',
          className: 'ghost tiny',
          disabled: props.cleanupBusy === true,
          title: '只关掉我们起的后台浏览器进程，不删登录会话；不碰你的日常 Chrome',
          onClick: function () { if (actions.cleanupBrowsers) actions.cleanupBrowsers() },
        }, props.cleanupBusy ? '清理中…' : '清理后台浏览器'),
        h('button', {
          type: 'button',
          className: 'ghost tiny',
          title: '删掉该站的后台浏览器配置（会丢已保存的登录会话），下次登录重建',
          onClick: function () { if (actions.clearProfile) actions.clearProfile() },
        }, '清除浏览器配置'),
        h('button', { type: 'button', className: 'ghost tiny', onClick: function () { if (actions.openLogin) actions.openLogin('account') } }, '账号登录'),
        h('button', { type: 'button', className: 'ghost tiny', onClick: function () { if (actions.openLogin) actions.openLogin('import') } }, '导入登录响应'),
        h('button', { type: 'button', className: 'ghost tiny', onClick: function () { if (actions.openLogin) actions.openLogin('long') } }, '长期令牌'))))
  )
}

/**
 * 每个站一张「长期验证」卡：能不能长期自动续、什么时候到期、上次续期结果与错误原文。
 * 只读展示 + 一个「测试续期」（只测 refresh，不触发账号登录，不会撞人机验证）。
 */
/**
 * 一键验证捕获（共享实现，卡片 / 登录窗格 / 通知中心都用它）。
 *
 * 流程：POST capture-login（后端打开系统浏览器）→ 每 2s 读一次 /state 看该站令牌是否变了
 * （尾号或续期时间）→ 变了就算捕获成功；最多等 180s。onUpdate(phase, text) 负责把状态
 * 交给调用方渲染，phase ∈ waiting / captured / timeout。
 *
 * 返回 { cancel }：组件卸载或用户取消时调它，保证计时器被清掉、不会再写状态。
 */
/**
 * 捕获结果的一句话：**必须带到期时间**（后端 expiresAt → 链上的 → 该站 adminTokenExpiresAt），
 * 缺到少一个就写「时间未知」，绝不出现「到期 —」。
 */
/**
 * 「自动登录」要带的凭据：账号裁空白，密码原样（空格可能是密码的一部分），
 * 两者都空就不带 —— 交给后端用已保存的 loginCred。
 */
/**
 * 等验证轮询的判定（纯函数，便于单测）：
 *   captured —— browserLogin.phase 已 captured，或到期时间变了，或 tokenStatus 由坏变好
 *   failed / timeout —— 后端明确写了失败或超时
 *   wait —— 继续等
 */
function monitorBLoginVerdict(fresh, baseline) {
  if (!fresh) return { kind: 'wait' }
  var base = baseline || {}
  var bl = (fresh.browserLogin && fresh.browserLogin.phase) || ''
  var blAt = String((fresh.browserLogin && fresh.browserLogin.at) || '')
  var expiryChanged = String(fresh.adminTokenExpiresAt || '') !== String(base.expiresAt || '')
  var tokenRecovered = fresh.tokenStatus === 'ok' && base.status !== 'ok'
  // phase='captured' 是持久字段：上一次成功留下的那个还在库里，必须比对 at 才算这一次的新成功
  var capturedFresh = bl === 'captured' && blAt !== String(base.browserLoginAt || '')
  if (capturedFresh || expiryChanged || tokenRecovered) {
    return { kind: 'captured', expiresAt: fresh.adminTokenExpiresAt || null, chain: (fresh.browserLogin && fresh.browserLogin.chain) || null }
  }
  if (bl === 'failed' || bl === 'timeout') {
    return {
      kind: bl,
      reason: (fresh.browserLogin && (fresh.browserLogin.reason || fresh.browserLogin.detail)) || '',
    }
  }
  return { kind: 'wait' }
}

function monitorBrowserLoginPayload(user, pass) {
  var u = String(user || '').trim()
  var pw = String(pass || '')
  // 都空：完全用库里已保存的凭据
  if (!u && !pw) return {}
  // 只填了账号：密码沿用已保存的那份（后端支持 {user} 不带 password）
  if (!pw) return { user: u }
  return { user: u, password: pw }
}

function monitorCaptureText(reason, chain, expiresAt, fallbackExpiresAt) {
  var ch = chain || {}
  var raw = expiresAt || ch.expiresAt || fallbackExpiresAt || null
  var when = raw ? monitorStamp(raw) : '时间未知'
  if (reason === 'already-valid') {
    if (ch.final === 'renewed' || (ch.method && ch.final !== 'failed')) {
      return '浏览器登录态已是最新（到期 ' + when + '）' + (ch.expiresAt ? '，已自动续期到 ' + monitorStamp(ch.expiresAt) : '，已自动续期')
    }
    return '浏览器登录态可用（到期 ' + when + '），但不能自动续期——到期后请重登一次'
  }
  return '已抓到新令牌并自动导入' + (raw ? '（到期 ' + when + '）' : '')
}

function monitorCaptureLogin(providerId, ctx, onUpdate, fallbackExpiresAt) {
  var CAPTURE_INTERVAL_MS = 2000
  var CAPTURE_MAX_MS = 180000
  var cancelled = false
  var timer = null
  var base = null
  function tell(phase, text) {
    if (!cancelled && typeof onUpdate === 'function') onUpdate(phase, text)
  }
  function stop() {
    cancelled = true
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }
  function finish(ok, result, failText) {
    stop()
    if (ok) {
      var res = result || {}
      tell('captured', monitorCaptureText(res.reason || '', res.chain || {}, res.expiresAt, fallbackExpiresAt))
      if (ctx && typeof ctx.reload === 'function') ctx.reload()
    } else {
      tell('timeout', failText || '没读到新令牌：确认你在浏览器里登录的是这个站；也可以改用「导入登录响应」')
    }
  }
  function findProvider(body) {
    var inner = body && body.state ? body.state : body
    var list = inner && Array.isArray(inner.providers) ? inner.providers : []
    for (var i = 0; i < list.length; i += 1) if (list[i] && list[i].id === providerId) return list[i]
    return null
  }
  function poll(startedAt) {
    if (cancelled) return
    if (Date.now() - startedAt > CAPTURE_MAX_MS) {
      finish(false, null, '等了 3 分钟没读到新令牌：确认你登录的是这个站；也可以改用「导入登录响应」')
      return
    }
    fetchJson('state?light=1').then(function (res) {
      if (cancelled) return
      var fresh = res && res.ok ? findProvider(res.body) : null
      var changed = fresh && (
        String(fresh.adminTokenTail || '') !== String((base && base.tail) || '') ||
        String(fresh.tokenRenewedAt || '') !== String((base && base.renewedAt) || '')
      )
      if (changed) {
        finish(true, { reason: 'new-token' })
        return
      }
      timer = setTimeout(function () { poll(startedAt) }, CAPTURE_INTERVAL_MS)
    }).catch(function () {
      if (!cancelled) timer = setTimeout(function () { poll(startedAt) }, CAPTURE_INTERVAL_MS)
    })
  }
  // 基线：当前令牌尾号 / 续期时间，只有「变了」才算捕获
  fetchJson('state?light=1').then(function (res) {
    var now = res && res.ok ? findProvider(res.body) : null
    base = { tail: now && now.adminTokenTail, renewedAt: now && now.tokenRenewedAt }
  }).catch(function () { base = {} })
  tell('waiting', '已用系统浏览器打开站点登录页：在里面完成人机验证并登录，这里会自动抓取新令牌（最多等 3 分钟）')
  var startedAt = Date.now()
  fetchJson('write', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    timeoutMs: 200000,
    body: JSON.stringify({ method: 'POST', path: '/api/providers/' + encodeURIComponent(providerId) + '/capture-login', payload: {} }),
  }).then(function (res) {
    if (cancelled) return
    var body = (res && res.body) || {}
    var result = (body.summary && body.summary.capture) || body || {}
    if (res && res.ok && result.phase === 'captured') {
      finish(true, { reason: result.reason, expiresAt: result.expiresAt, chain: result.chain || {} })
      return
    }
    if (res && !res.ok) {
      finish(false, null, (body && body.error) || (res && res.error) || '启动捕获失败')
      return
    }
    poll(startedAt)
  }).catch(function (error) {
    finish(false, null, error && error.message ? error.message : String(error || '启动捕获失败'))
  })
  return { cancel: stop }
}


/**
 * 登录成功后的余额同步轮询（模块级，故意放组件外面）。
 *
 * 为什么放外面：后端采余额是异步的，采集完要到下一次 state 才看得到。原先这段轮询写在
 * 组件的 startBalanceSync 里、定时器挂在组件 ref 上——用户一关窗格组件卸载，轮询就没了，
 * 于是「验证完余额不刷新，得自己按浏览器刷新」（实测）。这里用模块级注册表，
 * 只有用户点「取消」或拿到结果才停。
 */
var monitorBalanceSyncs = {}

function monitorBalanceSync(providerId, ctx, baseline, onUpdate) {
  var INTERVAL_MS = 2000
  var MAX_MS = 40000
  var startedAt = Date.now()
  var cancelled = false
  var timer = null
  var base = baseline || {}
  function tell(text, fresh) {
    if (!cancelled && typeof onUpdate === 'function') onUpdate(text, fresh || null)
  }
  function stop() {
    cancelled = true
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (monitorBalanceSyncs[providerId] && monitorBalanceSyncs[providerId].stop === stop) delete monitorBalanceSyncs[providerId]
  }
  function findProvider(body) {
    var inner = body && body.state ? body.state : body
    var list = inner && Array.isArray(inner.providers) ? inner.providers : []
    for (var i = 0; i < list.length; i += 1) if (list[i] && list[i].id === providerId) return list[i]
    return null
  }
  /** 余额 / 采集时间 / 令牌状态任一变化都算「已更新」（后端异步采集，不只余额一个信号） */
  function changed(fresh) {
    if (!fresh) return false
    var bal = String(fresh.quotaRemaining === null || fresh.quotaRemaining === undefined ? '' : fresh.quotaRemaining)
    var at = String(fresh.balanceCheckedAt || '')
    var st = String(fresh.tokenStatus || '')
    return (bal && bal !== String(base.balance || '')) || (at && at !== String(base.at || '')) || (st && st !== String(base.status || ''))
  }
  function tick() {
    timer = null
    if (cancelled) return
    if (Date.now() - startedAt > MAX_MS) {
      tell('已导入（余额还没同步上来，可点卡片上的「立即同步」）')
      stop()
      return
    }
    fetchJson('state?light=1', { timeoutMs: 8000 }).then(function (res) {
      if (cancelled) return
      var fresh = res && res.ok ? findProvider(res.body) : null
      if (changed(fresh)) {
        if (ctx && typeof ctx.reload === 'function') ctx.reload()
        tell('已导入，余额已同步（' + monitorMoneyShort(fresh.quotaRemaining) + '）', fresh)
        stop()
        return
      }
      timer = setTimeout(tick, INTERVAL_MS)
    }).catch(function () {
      if (!cancelled) timer = setTimeout(tick, INTERVAL_MS)
    })
  }
  timer = setTimeout(tick, INTERVAL_MS)
  var handle = { stop: stop, get cancelled() { return cancelled } }
  monitorBalanceSyncs[providerId] = handle
  return handle
}

function stopMonitorBalanceSync(providerId) {
  var live = monitorBalanceSyncs[providerId]
  if (live && typeof live.stop === 'function') live.stop()
}

function MonitorTokenCard(props) {
  var p = props.provider || {}
  var ctx = props.ctx || {}
  var renewal = monitorTokenRenewal(p)
  var expiry = monitorTokenExpiry(p)
  var warning = monitorTokenSessionWarning(p)
  var advice = monitorTokenAdvice(p)
  var busyPair = React.useState(false)
  var busy = busyPair[0]
  var setBusy = busyPair[1]
  var resultPair = React.useState(null)
  var result = resultPair[0]
  var setResult = resultPair[1]
  // 浏览器静默同步：daemon 直接读本机 Chrome 的 Local Storage，面板只发一次请求
  var syncPair = React.useState(false)
  var syncBusy = syncPair[0]
  var setSyncBusy = syncPair[1]
  var probePair = React.useState(false)
  var probeBusy = probePair[0]
  var setProbeBusy = probePair[1]
  var chainPair = React.useState(false)
  var chainBusy = chainPair[0]
  var setChainBusy = chainPair[1]
  var detailPair = React.useState(false)
  var detailOpen = detailPair[0]
  var setDetailOpen = detailPair[1]
  // 「去验证」：后端判定要实现（manualVerifyNeeded）时，卡片上直接给一键捕获
  var verifyMsgPair = React.useState('')
  var verifyMsg = verifyMsgPair[0]
  var setVerifyMsg = verifyMsgPair[1]
  var verifyBusyPair = React.useState(false)
  var verifyBusy = verifyBusyPair[0]
  var setVerifyBusy = verifyBusyPair[1]
  var verifyRef = React.useRef(null)
  var cleanupBusyPair = React.useState(false)
  var cleanupBusy = cleanupBusyPair[0]
  var setCleanupBusy = cleanupBusyPair[1]
  React.useEffect(function () {
    return function () {
      if (verifyRef.current && typeof verifyRef.current.cancel === 'function') verifyRef.current.cancel()
    }
  }, [])
  function startVerify() {
    if (verifyBusy) return
    setVerifyBusy(true)
    setVerifyMsg('')
    verifyRef.current = monitorCaptureLogin(p.id, ctx, function (phase, text) {
      setVerifyMsg(text)
      if (phase !== 'waiting') setVerifyBusy(false)
    }, p.adminTokenExpiresAt)
  }

  // 「重新尝试全链」：依次试账号登录 / refresh / 重读 Chrome / 长期令牌 / 只读校验
  function renewChainNow() {
    if (chainBusy) return
    setChainBusy(true)
    writeOp('POST', '/api/providers/' + encodeURIComponent(p.id) + '/renew-chain', {}).then(function (res) {
      setChainBusy(false)
      var chain = (res && res.summary && res.summary.chain) || (res && res.chain) || res || {}
      setResult({ ok: chain && chain.ok !== false, text: monitorRenewChainSummary(chain) || '全链没有拿到新令牌' })
      if (typeof ctx.reload === 'function') ctx.reload()
    })
  }

  function probeNow() {
    if (probeBusy) return
    setProbeBusy(true)
    writeOp('POST', '/api/providers/' + encodeURIComponent(p.id) + '/probe-longterm', { full: true }).then(function (res) {
      setProbeBusy(false)
      var probe = (res && res.summary && res.summary.probe) || (res && res.probe) || {}
      var label = probe.tier === 'auto' ? '长期自动' : probe.tier === 'conditional' ? '半自动' : '需手动'
      setResult({ ok: res && res.ok !== false, text: '检测完成：' + label + (probe.reason ? '（' + probe.reason + '）' : '') })
      if (typeof ctx.reload === 'function') ctx.reload()
    })
  }

  var sync = p.browserSync || null
  var syncPhase = sync && sync.phase ? String(sync.phase) : ''
  var syncLabel =
    syncPhase === 'synced'
      ? '已同步 ' + (sync.at ? monitorStamp(sync.at) : '') + (sync.source ? '（' + sync.source + '）' : '')
      : syncPhase === 'failed'
        ? '失败：' + (sync.error || '未知原因')
        : syncPhase === 'not-found'
          ? '未找到登录态（在 Chrome 里登录该站一次即可）'
          : '还没同步过'

  function syncFromBrowser() {
    if (syncBusy) return
    setSyncBusy(true)
    writeOp('POST', '/api/providers/' + encodeURIComponent(p.id) + '/sync-from-browser', {}).then(function (res) {
      setSyncBusy(false)
      var summary = (res && res.summary) || {}
      var state = (res && res.state) || null
      void state
      if (res && res.ok && summary.found && summary.ok !== false) {
        setResult({ ok: true, text: '已从浏览器同步' + (summary.source ? '（' + summary.source + '）' : '') + (summary.expiresAt ? ' · 到期 ' + monitorStamp(summary.expiresAt) : '') })
      } else if (res && res.ok && summary.found === false) {
        setResult({ ok: false, text: '浏览器里没找到该站的登录态：在 Chrome 里打开该站登录一次即可' })
      } else {
        setResult({ ok: false, text: '同步失败：' + (summary.error || (res && res.error) || '未知原因') })
      }
      if (typeof ctx.reload === 'function') ctx.reload()
    })
  }

  /** 清理后台浏览器进程：只关我们起的 Chrome，不动 profile 数据（登录会话还在）。 */
  function cleanupBrowsers() {
    if (cleanupBusy) return
    var ask = typeof window !== 'undefined' && window.confirm ? window.confirm : null
    if (ask && !ask('清理后台浏览器？只关进程，不删登录会话。')) return
    setCleanupBusy(true)
    writeOp('POST', '/api/browser/cleanup', {}).then(function (res) {
      setCleanupBusy(false)
      var n = (res && res.summary && res.summary.cleanup && res.summary.cleanup.killed) || 0
      if (res && res.ok) {
        setResult({ ok: true, text: n > 0 ? '已关闭 ' + n + ' 个后台浏览器进程' : '没有需要清理的' })
        if (typeof ctx.reload === 'function') ctx.reload()
      } else {
        setResult({ ok: false, text: '清理失败：' + ((res && res.error) || '未知原因') })
      }
    })
  }

  /** 清除后台浏览器配置：删掉独立 profile，下次登录重建（会丢已存的登录会话）。 */
  function clearBrowserProfile() {
    var ask = typeof window !== 'undefined' && window.confirm ? window.confirm : null
    if (ask && !ask('清除这个站的后台浏览器配置？\n\n已保存的登录会话会一起删掉，下次自动登录要重新登一次；站点凭据不受影响。')) return
    writeOp('DELETE', '/api/providers/' + encodeURIComponent(p.id) + '/browser-profile', {}).then(function (res) {
      if (res && res.ok) {
        setResult({ ok: true, text: '已清除浏览器配置，下次登录会重新建一份' })
        if (typeof ctx.reload === 'function') ctx.reload()
      } else {
        setResult({ ok: false, text: '清除失败：' + ((res && res.error) || '未知原因') })
      }
    })
  }

  function testRenew() {
    if (busy) return
    setBusy(true)
    setResult(null)
    writeOp('POST', '/api/providers/' + encodeURIComponent(p.id) + '/test-renew', {}).then(function (res) {
      setBusy(false)
      var summary = (res && res.summary) || {}
      var renew = summary.renew || {}
      if (res && res.ok && renew.ok !== false) {
        setResult({ ok: true, text: '续期成功' + (renew.expiresAt ? ' · 新到期 ' + monitorStamp(renew.expiresAt) : '') + (renew.method ? '（' + renew.method + '）' : '') })
      } else {
        var reason = renew.error || renew.reason || (res && res.error) || '未知原因'
        if (reason === 'no-refresh-token') reason = '没有 refresh_token（这件令牌只能撑到过期，需要导入完整登录响应）'
        setResult({ ok: false, text: '续期失败：' + reason })
      }
      if (typeof ctx.reload === 'function') ctx.reload()
    })
  }

  var longTermBadge = monitorLongTerm(p)
  var hasToken = Boolean(p.hasAdminToken)
  // 一句话短原因（≤30 字）：错误原文、根因全文都在详情弹窗里
  var shortReason = p.tokenRenewError
    ? '上次续期失败'
    : warning
      ? '此站只能撑到过期'
      : monitorLongTermShortReason(p)
  var reasonTitle = p.tokenRenewError || (warning ? '此站只能撑到过期，无法自动续期：点「详情」看怎么补' : (longTermBadge.reason || ''))

  // 卡片只有一行：状态徽章 + 到期 + 档位 + 短原因 + 4 个动作
  return h('div', { className: 'token-card' + (warning ? ' is-warn' : '') + (expiry.state === 'expired' ? ' is-expired' : '') },
    h('div', { className: 'token-card-line' },
      h('span', { className: 'token-card-label' }, '长期验证'),
      h('span', {
        className: 'badge ' + (hasToken ? (p.tokenStatus === 'invalid' ? 'danger' : '') : 'warn'),
        title: hasToken
          ? (p.tokenStatus === 'invalid' ? '站点已拒绝这枚令牌（401），需要重新登录/导入' : '已填站点后台令牌（尾号 ' + String(p.adminTokenTail || '----') + '）')
          : '还没有站点后台令牌',
      }, hasToken ? (p.tokenStatus === 'invalid' ? '已失效' : '已填') : '未填'),
      h('span', {
        className: 'token-card-when',
        title: '站点后台令牌到期时间' + (renewal.hint ? '；' + renewal.hint : ''),
      }, '到期 ' + (expiry.state === 'unknown' ? '未知' : expiry.text) + (expiry.state === 'expiring' || expiry.state === 'expired' ? ' · ' + expiry.label : '')),
      h('button', {
        type: 'button',
        className: 'badge ' + longTermBadge.cls,
        style: { border: 0, cursor: 'pointer' },
        title: '点开看详情：根因、怎么变绿、续期链每步',
        onClick: function () { setDetailOpen(true) },
      }, longTermBadge.label),
      h('span', { className: 'token-card-reason', title: reasonTitle }, shortReason),
      h('span', { className: 'grow' }),
      h('button', {
        type: 'button',
        className: 'ghost tiny',
        disabled: syncBusy,
        title: '浏览器自动同步：' + syncLabel,
        onClick: syncFromBrowser,
      }, syncBusy ? '同步中…' : '立即同步'),
      p.manualVerifyNeeded
        ? h('button', {
            type: 'button',
            className: 'badge manual',
            style: { border: 0, cursor: 'pointer' },
            title: (p.manualVerifyNeeded && p.manualVerifyNeeded.reason ? p.manualVerifyNeeded.reason + ' ' : '') + '点它：打开站点登录页，你完成人机验证后自动导入新令牌',
            onClick: startVerify,
          }, verifyBusy ? '等待验证…' : '去验证')
        : null,
      h('button', {
        type: 'button',
        className: 'ghost tiny',
        title: '填 / 重新导入站点后台凭据（账号密码、登录响应、长期令牌）',
        onClick: function () { if (ctx.openLogin) ctx.openLogin(p.id, 'account'); else if (ctx.togglePane) ctx.togglePane(p.id, 'login') },
      }, '更换'),
      h('button', {
        type: 'button',
        className: 'ghost tiny',
        disabled: busy,
        title: '只测 refresh：不触发账号登录，不会撞人机验证；失败不会覆盖现有令牌',
        onClick: testRenew,
      }, busy ? '测试中…' : '测试续期'),
      h('button', { type: 'button', className: 'ghost tiny', onClick: function () { setDetailOpen(true) } }, '详情')),
    verifyMsg
      ? h('p', { className: 'hint', style: { margin: '4px 0 0', color: verifyBusy ? 'var(--muted)' : 'var(--faint)' } }, verifyMsg)
      : null,
    result
      ? h('p', { className: 'msg-line ' + (result.ok ? 'is-ok' : 'is-err'), role: result.ok ? 'status' : 'alert' }, result.text)
      : null,
    detailOpen
      ? h(MonitorTokenDetail, {
          provider: p,
          testBusy: busy,
          chainBusy: chainBusy,
          probeBusy: probeBusy,
          cleanupBusy: cleanupBusy,
          onClose: function () { setDetailOpen(false) },
          actions: {
            testRenew: testRenew,
            renewChain: renewChainNow,
            probe: probeNow,
            openLogin: function (tab) {
              setDetailOpen(false)
              if (ctx.openLogin) ctx.openLogin(p.id, tab || 'account')
              else if (ctx.togglePane) ctx.togglePane(p.id, 'login')
            },
            capture: function () { setDetailOpen(false); startVerify() },
            syncBrowser: function () { setDetailOpen(false); syncFromBrowser() },
            clearProfile: function () { clearBrowserProfile() },
            cleanupBrowsers: function () { cleanupBrowsers() },
          },
        })
      : null,
  )
}

function monitorMs(value) {
  var n = monitorNum(value)
  if (n === null || n <= 0) return '—'
  if (n < 1000) return Math.round(n) + 'ms'
  var s = n / 1000
  return (s < 10 ? s.toFixed(1) : String(Math.round(s))) + 's'
}

/** 0..1 → 百分比 */
function monitorPct(value) {
  var n = monitorNum(value)
  return n === null ? '—' : (n * 100).toFixed(1) + '%'
}

function monitorMoney(value) {
  var n = monitorNum(value)
  return n === null ? '—' : fmtMoney(n)
}

function monitorTokens(value) {
  var n = monitorNum(value)
  return n === null ? '—' : n >= 10000 ? fmtCompact(n) : fmtInt(n)
}

/** 美元 → 人民币：settings.fxUsdCny，其次 settings.fx.USD，最后 7.2 */
function monitorFx(settings) {
  var s = settings || {}
  var direct = monitorNum(s.fxUsdCny)
  if (direct && direct > 0) return direct
  if (s.fx && typeof s.fx === 'object') return monitorNum(s.fx.USD) || monitorNum(s.fx.usd) || MONITOR_FX_FALLBACK
  return MONITOR_FX_FALLBACK
}

/** 站点余额折成人民币；没有余额数据返回 null（不能拿 0 冒充）。 */
function monitorCnyOf(provider, fx) {
  var p = provider || {}
  var q = monitorNum(p.quotaRemaining)
  if (q === null) return null
  var cur = String(p.currency || 'USD').toUpperCase()
  return cur === 'CNY' || cur === 'RMB' ? q : q * (fx || MONITOR_FX_FALLBACK)
}

/** 网页版 money()：不带符号——>=100 取整、>=1 两位、其余三位，没有数据给「—」。 */
function monitorMoneyShort(value) {
  var n = monitorNum(value)
  if (n === null) return '—'
  var abs = Math.abs(n)
  if (abs >= 100) return n.toFixed(0)
  if (abs >= 1) return n.toFixed(2)
  return n.toFixed(3)
}

/** 网页版 priceSym() + money()：插件统一按人民币显示（不做 displayCurrency 切换）。 */
function monitorPriceText(cny) {
  return '¥' + monitorMoneyShort(cny)
}

function monitorTimeOnly(ts) {
  var t = monitorTs(ts)
  if (!t) return ''
  var d = new Date(t)
  var p = function (v) { return v < 10 ? '0' + v : String(v) }
  return p(d.getHours()) + ':' + p(d.getMinutes())
}

/** 网页版 siteUnitPriceForTotal()：站点账单金额按「1 单位值多少人民币」换算，默认 1。 */
function monitorUnitPrice(settings) {
  var n = monitorNum((settings || {}).defaultUnitPrice)
  return n !== null && n > 0 ? n : 1
}

/** 网页版 latestSiteFetchedAt()：所有站点里最晚一次读到账单的时间（字符串比较即可）。 */
function monitorLatestSiteFetchedAt(data) {
  var by = (data && data.siteSpend && data.siteSpend.byProvider) || {}
  var latest = ''
  Object.keys(by).forEach(function (pid) {
    var at = String((by[pid] && by[pid].todayFetchedAt) || '')
    if (at > latest) latest = at
  })
  return latest
}

/** SVG 要当字符串塞进 DOM，站点名里的 & / < 得先转义。 */
function monitorEsc(text) {
  return String(text === null || text === undefined ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// ── 数据整形 ──────────────────────────────────────────────────

function monitorDayKeys(usage) {
  var keys = Object.keys((usage && usage.byDay) || {})
  if (keys.length === 0 && usage && Array.isArray(usage.days)) keys = usage.days.slice()
  return keys.sort()
}

/** 取最后 N 天的逐日序列；整段没数据时返回空数组，由调用方兜底。 */
function monitorDaySeries(usage, days) {
  var byDay = (usage && usage.byDay) || {}
  var keys = monitorDayKeys(usage)
  if (keys.length === 0) return []
  return keys.slice(Math.max(0, keys.length - days)).map(function (day) {
    var s = byDay[day] || {}
    return {
      day: String(day), requests: monitorNum(s.requests) || 0, ttft: monitorNum(s.avgTtftMs) || 0,
      input: monitorNum(s.input) || 0, output: monitorNum(s.output) || 0, cached: monitorNum(s.cached) || 0,
    }
  })
}

/** 每个站点一份视图：Key、供给、已定价数、分组倍率、折人民币余额。 */
function monitorBuildViews(state) {
  var fx = monitorFx(state.settings)
  var credBy = {}
  var offerBy = {}
  ;(Array.isArray(state.credentials) ? state.credentials : []).forEach(function (c) {
    if (c && c.providerId) (credBy[c.providerId] = credBy[c.providerId] || []).push(c)
  })
  ;(Array.isArray(state.offers) ? state.offers : []).forEach(function (o) {
    if (o && o.providerId) (offerBy[o.providerId] = offerBy[o.providerId] || []).push(o)
  })
  var providers = Array.isArray(state.providers) ? state.providers : []
  return providers.map(function (p) {
    var offs = offerBy[p.id] || []
    var priced = 0
    var groups = []
    var seen = {}
    offs.forEach(function (o) {
      if (monitorNum(o.inPrice) !== null || monitorNum(o.outPrice) !== null) priced += 1
      // key 永远是站点原名（内部键），label 才是给人看的（别名优先）
      var raw = String(o.group || '').trim() || '默认分组'
      if (seen[raw]) return
      seen[raw] = true
      var ratio = monitorNum(o.ratio)
      var alias = groupAliasOf(o)
      groups.push({ key: raw, label: alias || raw, raw: raw, alias: alias, ratio: ratio === null ? monitorNum(o.siteRatio) : ratio })
    })
    groups.sort(function (a, b) { return (a.ratio || 0) - (b.ratio || 0) })
    return { provider: p, credentials: credBy[p.id] || [], priced: priced, total: offs.length, groups: groups, cny: monitorCnyOf(p, fx) }
  })
}

/** 告警由快照派生：令牌失效 / 余额低于阈值 / 已暂停 / 最近路由失败。 */
function monitorBuildAlerts(state, views) {
  var settings = state.settings || {}
  var fx = monitorFx(settings)
  var warnCny = monitorNum(settings.balanceWarnCny)
  var warnUsd = monitorNum(settings.balanceWarnUsd)
  var limit = warnCny !== null ? warnCny : warnUsd !== null ? warnUsd * fx : null
  var items = []
  views.forEach(function (view) {
    var p = view.provider
    var name = p.name || p.id
    if (p.tokenStatus === 'invalid') {
      items.push({
        key: 'tok:' + p.id, level: 'red', title: name + ' 的令牌已失效',
        detail: p.tokenStatusMessage || '站点返回鉴权失败，重新填一次后台令牌就会恢复采集。',
        meta: name + ' · ' + (monitorAgo(p.tokenStatusAt || p.updatedAt) || '刚刚'),
        at: monitorTs(p.tokenStatusAt || p.updatedAt),
      })
    }
    if (limit !== null && view.cny !== null && view.cny < limit) {
      items.push({
        key: 'bal:' + p.id, level: 'yellow', title: name + ' 余额低于阈值',
        detail: '剩余 ' + monitorMoney(view.cny) + '，阈值 ' + monitorMoney(limit) + '。',
        meta: name + ' · ' + (monitorAgo(p.quotaUpdatedAt) || '还没同步过'), at: monitorTs(p.quotaUpdatedAt),
      })
    }
    if (p.paused) {
      items.push({
        key: 'pause:' + p.id, level: 'yellow', title: name + ' 已暂停',
        detail: '暂停后不接新请求、不跑探针，也不进决策。',
        meta: name + ' · 手动暂停', at: monitorTs(p.updatedAt),
      })
    }
  })
  ;(Array.isArray(state.routing) ? state.routing : []).slice(0, 12).forEach(function (r, i) {
    if (!r || r.outcome === 'ok') return
    var fails = Array.isArray(r.failures) ? r.failures : []
    items.push({
      key: 'route:' + (r.id || i), level: 'red', title: '路由失败：' + (r.model || '未知模型'),
      detail: fails.length ? String(fails[0].error || fails[0].reason || '') || '所有候选站点都没打通。' : '所有候选站点都没打通，看一眼探针和令牌。',
      meta: (r.chosenProviderName || '未选中站点') + ' · ' + (monitorAgo(r.ts) || '刚刚'), at: monitorTs(r.ts),
    })
  })
  return items.sort(function (a, b) { return b.at - a.at })
}

/** 同步设置面板的初始值（settings 变化后也用它回填）。 */
function monitorSyncForm(settings) {
  var s = settings || {}
  var fill = function (v, fallback) { var n = monitorNum(v); return n === null ? fallback : String(n) }
  return {
    interval: fill(s.monitorIntervalMinutes, '30'),
    warn: fill(s.balanceWarnUsd, '1.5'),
    price: fill(s.defaultUnitPrice, ''),
  }
}

// ── 网页版独有图标（ICONS 表里没有的，就地内联）─────────────────

function monitorSvg(size, paths) {
  return h('svg', {
    viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
  }, paths.map(function (d, i) { return h('path', { key: 'p' + i, d: d }) }))
}

function monitorPauseIcon(size) {
  return h('svg', {
    viewBox: '0 0 24 24', width: size, height: size, fill: 'currentColor', stroke: 'none', 'aria-hidden': 'true',
  }, h('rect', { x: 7, y: 5, width: 3.5, height: 14, rx: 1 }), h('rect', { x: 13.5, y: 5, width: 3.5, height: 14, rx: 1 }))
}

function monitorLoginIcon(size) { return monitorSvg(size, ['M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4', 'M15 8l4 4-4 4', 'M19 12H9']) }
function monitorDownloadIcon(size) { return monitorSvg(size, ['M12 4v10', 'M8 10l4 4 4-4', 'M5 19h14']) }

// ── KPI ──────────────────────────────────────────────────────

/**
 * 一张 KPI 卡。item 里的 k / v 是 React 节点（真实花费卡要塞时间段按钮），
 * hint 走 title，wrap 对应网页版的 sub--wrap。
 */
function monitorKpiCard(key, item) {
  var it = item || {}
  return h('div', { key: key, className: 'stat' },
    h('div', { className: 'stat-main' },
      h('div', { className: 'k', title: it.hint || '' }, it.k || ''),
      h('div', { className: 'v' }, it.v === undefined || it.v === null ? '—' : it.v),
      h('div', { className: 'sub' + (it.wrap ? ' sub--wrap' : '') }, it.sub || '')),
    h('div', { className: 'stat-icon ' + (it.tint || 'tint-muted') }, Icon(it.ic || 'info', { size: 18 })))
}

/**
 * 网页版 spendStat(range)：真实花费只认站点自己的账单（siteSpend），不是估算口径。
 * 时间段按钮只改上层状态，不重新拉数据。
 */
function monitorSpendKpi(data, settings, range, onRange) {
  var siteSpend = (data && data.siteSpend) || {}
  var site = siteSpend[range] || null
  var siteCount = site ? monitorNum(site.providers) : null
  var hasSite = siteCount !== null && siteCount > 0
  var actualCny = hasSite ? (monitorNum(site.actual) || 0) * monitorUnitPrice(settings) : null

  var label = '今天'
  MONITOR_SPEND_RANGES.forEach(function (item) { if (item.key === range) label = item.label })

  var seg = h('span', { className: 'spend-range' }, MONITOR_SPEND_RANGES.map(function (item) {
    return h('button', {
      key: 'spend-' + item.key, type: 'button', className: item.key === range ? 'is-on' : '',
      onClick: function () { if (typeof onRange === 'function') onRange(item.key) },
    }, item.label)
  }))

  var asOf = ''
  if (range === 'today') {
    var timeText = monitorTimeOnly(monitorLatestSiteFetchedAt(data))
    if (timeText) asOf = '截至 ' + timeText
  }
  var truncated = range === 'today' && !!siteSpend.anyTruncated
  var sub = [
    hasSite ? siteCount + ' 个站点账单' : '站点未提供账单接口或令牌无效',
    asOf,
    truncated ? '有明细未拉全' : '',
  ].filter(function (part) { return !!part }).join(' · ')

  return {
    k: [h('span', { key: 'k-em', className: 'k-em' }, '真实花费'), ' · ' + label],
    v: [
      hasSite
        ? h('b', { key: 'amount', className: 'spend-actual' }, monitorPriceText(actualCny))
        : h('b', { key: 'amount', className: 'spend-actual spend-muted' }, '读不到账单'),
      h('span', { key: 'range-row', className: 'spend-range-row' }, seg),
    ],
    sub: sub,
    wrap: true,
    ic: 'receipt',
    tint: 'tint-warn',
    hint: '站点账单接口读到的真实扣费 | 按「默认充值汇率」换算成人民币 | 只有「今天」会标未拉全的明细 | 读不到账单时先检查站点令牌',
  }
}

// ── 余额概览（网页版 monitorChartSvg + chartCard 的移植）─────────

/** 图表几何：和网页版 760×240 / 54 边距保持一致。 */
var MONITOR_CHART_W = 760
var MONITOR_CHART_H = 240
var MONITOR_CHART_PAD_L = 54
var MONITOR_CHART_PAD_R = 54
var MONITOR_CHART_PAD_T = 14
var MONITOR_CHART_PAD_B = 26

/** 第 i 天的横坐标；只有一天时居中。 */
function monitorChartX(i, n) {
  var innerW = MONITOR_CHART_W - MONITOR_CHART_PAD_L - MONITOR_CHART_PAD_R
  return MONITOR_CHART_PAD_L + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW)
}

/** 折线的一段（至少两个点才画得出来）。 */
function monitorChartPath(points) {
  if (!points || points.length < 2) return ''
  return '<path class="line" d="' + points.map(function (p, idx) {
    return (idx === 0 ? 'M' : 'L') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)
  }).join(' ') + '"/>'
}

/**
 * 余额折线 + 各站花费堆叠柱。网页版 monitorChartSvg() 的 1:1 移植，只是返回字符串
 * （挂到 dangerouslySetInnerHTML 上）——170 行 SVG 用 h() 重写一遍可读性反而更差。
 *
 * options: { selected, providerIds, colorOf, seriesClassOf, fx }
 */
function monitorChartSvg(balanceSeries, spendSeries, options) {
  var bal = Array.isArray(balanceSeries) ? balanceSeries : []
  var spend = Array.isArray(spendSeries) ? spendSeries : []
  var opt = options || {}
  var selected = opt.selected || 'ALL'
  var providerIds = Array.isArray(opt.providerIds) ? opt.providerIds : []
  var fx = monitorNum(opt.fx) || MONITOR_FX_FALLBACK
  var colorOf = typeof opt.colorOf === 'function'
    ? opt.colorOf
    : function () { return MONITOR_SERIES_COLORS[0] }
  var isAll = selected === 'ALL'
  var accent = isAll ? 'var(--accent)' : colorOf(selected)
  var W = MONITOR_CHART_W
  var H = MONITOR_CHART_H
  var padL = MONITOR_CHART_PAD_L
  var padR = MONITOR_CHART_PAD_R
  var padT = MONITOR_CHART_PAD_T
  var padB = MONITOR_CHART_PAD_B
  var innerW = W - padL - padR
  var innerH = H - padT - padB
  var n = Math.max(bal.length, spend.length)
  if (n === 0) return ''
  var i

  // 余额序列：全部站点用 total（已折人民币），单站用 perProvider × 汇率
  var balVals = []
  for (i = 0; i < n; i += 1) {
    var brow = bal[i] || {}
    if (isAll) {
      balVals.push(typeof brow.total === 'number' ? brow.total : null)
    } else {
      var per = (brow.perProvider || {})[selected]
      balVals.push(typeof per === 'number' ? per * fx : null)
    }
  }
  var known = balVals.filter(function (v) { return v !== null })

  var hasSpend = false
  for (i = 0; i < n && !hasSpend; i += 1) {
    var srow = spend[i] || {}
    var by = srow.byProvider || {}
    if (isAll) {
      for (var k = 0; k < providerIds.length; k += 1) {
        if ((monitorNum(by[providerIds[k]]) || 0) > 0) { hasSpend = true; break }
      }
    } else if ((monitorNum(by[selected]) || 0) > 0) {
      hasSpend = true
    }
  }
  // 余额和花费全空时不画图，交给调用方出 .empty
  if (known.length === 0 && !hasSpend) return ''

  var min = known.length ? Math.min.apply(null, known) : 0
  var max = known.length ? Math.max.apply(null, known) : 1
  if (min === max) { min = Math.max(0, min - 1); max += 1 }
  max += (max - min) * 0.15

  var spendVals = []
  for (i = 0; i < n; i += 1) {
    var spRow = spend[i] || {}
    if (isAll) {
      var sum = 0
      providerIds.forEach(function (pid) { sum += monitorNum((spRow.byProvider || {})[pid]) || 0 })
      spendVals.push(sum)
    } else {
      spendVals.push(monitorNum((spRow.byProvider || {})[selected]) || 0)
    }
  }
  var spendMax = Math.max.apply(null, [0.01].concat(spendVals)) * 1.15

  var x = function (idx) { return monitorChartX(idx, n) }
  var yBal = function (v) { return padT + innerH * (1 - (v - min) / (max - min || 1)) }
  var slot = innerW / Math.max(n, 1)
  var barW = Math.max(3, Math.min(24, slot * 0.5))
  var parts = []

  // 网格 + 左右两侧刻度（左余额、右花费，都是人民币）
  ;[0, 1, 2, 3].forEach(function (step) {
    var ratio = step / 3
    var y = padT + innerH * ratio
    parts.push('<line class="grid-line" x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '"/>')
    parts.push('<text class="axis-label" x="' + (padL - 8) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end">' +
      '¥' + monitorEsc(monitorMoneyShort(max - (max - min) * ratio)) + '</text>')
    parts.push('<text class="axis-label" x="' + (W - padR + 8) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="start">' +
      '¥' + monitorEsc(monitorMoneyShort(spendMax * (1 - ratio))) + '</text>')
  })

  // 柱：全部站点时按站堆叠，选中单站时只有一根淡色柱
  for (i = 0; i < n; i += 1) {
    var left = (x(i) - barW / 2).toFixed(1)
    if (isAll) {
      var stackRow = spend[i] || {}
      var cum = 0
      providerIds.forEach(function (pid) {
        var v = monitorNum((stackRow.byProvider || {})[pid]) || 0
        if (v <= 0) return
        var hgt = Math.max(0.8, (v / spendMax) * innerH)
        var top = padT + innerH - ((cum + v) / spendMax) * innerH
        parts.push('<rect x="' + left + '" y="' + top.toFixed(1) + '" width="' + barW.toFixed(1) +
          '" height="' + hgt.toFixed(1) + '" fill="' + monitorEsc(colorOf(pid)) + '" opacity="0.85"/>')
        cum += v
      })
    } else if (spendVals[i] > 0) {
      var h2 = Math.max(1, (spendVals[i] / spendMax) * innerH)
      parts.push('<rect x="' + left + '" y="' + (padT + innerH - h2).toFixed(1) + '" width="' + barW.toFixed(1) +
        '" height="' + h2.toFixed(1) + '" fill="' + monitorEsc(accent) + '" opacity="0.3"/>')
    }
  }

  // 折线：中间断档（那天没采到余额）要断开，不能连成一条假线
  var seg = []
  balVals.forEach(function (v, idx) {
    if (v === null) {
      if (seg.length) { parts.push(monitorChartPath(seg)); seg = [] }
      return
    }
    seg.push([x(idx), yBal(v)])
  })
  if (seg.length) parts.push(monitorChartPath(seg))

  var dots = []
  balVals.forEach(function (v, idx) {
    if (v === null) return
    dots.push('<circle cx="' + x(idx).toFixed(1) + '" cy="' + yBal(v).toFixed(1) + '" r="2.6"/>')
  })
  if (dots.length) parts.push('<g class="dots">' + dots.join('') + '</g>')

  // 日标签：太密就抽稀，最后一天永远显示
  var labelStep = Math.max(1, Math.ceil(n / 7))
  for (i = 0; i < n; i += 1) {
    var keep = (i > 0 && i % labelStep === 0) || (i === n - 1 && n > 1)
    if (!keep) continue
    var dayRow = bal[i] || spend[i] || {}
    var day = String(dayRow.day || '')
    if (!day) continue
    parts.push('<text class="axis-label" x="' + x(i).toFixed(1) + '" y="' + (H - 8) +
      '" text-anchor="' + (i === n - 1 ? 'end' : 'middle') + '">' + monitorEsc(day.slice(5)) + '</text>')
  }

  // 每列一块透明命中区，hover 靠 data-chart-day 定位
  for (i = 0; i < n; i += 1) {
    parts.push('<rect x="' + (x(i) - slot / 2).toFixed(1) + '" y="' + padT + '" width="' + slot.toFixed(1) +
      '" height="' + innerH + '" fill="transparent" pointer-events="all" data-chart-day="' + i + '"/>')
  }

  return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="余额与花费趋势"' +
    ' style="--chart-accent:' + monitorEsc(accent) + '">' + parts.join('') + '</svg>'
}

/** 「余额概览」卡片：7/14/30 天、站点胶囊、hover 明细。 */
function MonitorChartCard(props) {
  var data = props.data || {}
  var days = props.days || 7
  var balanceSeries = Array.isArray(data.balanceSeries) ? data.balanceSeries : []
  var spendSeries = Array.isArray(data.spendSeries) ? data.spendSeries : []
  var rows = Array.isArray(data.balanceByProvider) ? data.balanceByProvider : []
  var fx = monitorFx(props.settings)
  var hoverPair = React.useState(-1)
  var hover = hoverPair[0]
  var setHover = hoverPair[1]

  // 有余额或有花费的站点才进图例与胶囊（否则一排 0 线只会误导）
  var chartProviders = []
  var nameOf = {}
  rows.forEach(function (row) {
    if (!row || row.providerId === undefined || row.providerId === null) return
    nameOf[row.providerId] = row.name || String(row.providerId)
    if (row.balance !== null && row.balance !== undefined) { chartProviders.push(row.providerId); return }
    var spent = spendSeries.some(function (d) {
      return (monitorNum(((d && d.byProvider) || {})[row.providerId]) || 0) > 0
    })
    if (spent) chartProviders.push(row.providerId)
  })

  var colorOf = function (pid) {
    var idx = Math.max(0, chartProviders.indexOf(pid))
    return MONITOR_SERIES_COLORS[idx % MONITOR_SERIES_COLORS.length]
  }
  var seriesClassOf = function (pid) {
    var idx = Math.max(0, chartProviders.indexOf(pid))
    return 'series-' + (idx % MONITOR_SERIES_COLORS.length + 1)
  }

  var selected = props.selected || 'ALL'
  if (selected !== 'ALL' && chartProviders.indexOf(selected) < 0) selected = 'ALL'

  var n = Math.max(balanceSeries.length, spendSeries.length)
  var svg = monitorChartSvg(balanceSeries, spendSeries, {
    selected: selected, providerIds: chartProviders, colorOf: colorOf, seriesClassOf: seriesClassOf, fx: fx,
  })

  var balAt = function (idx) {
    var row = balanceSeries[idx] || {}
    if (selected === 'ALL') return typeof row.total === 'number' ? row.total : null
    var v = (row.perProvider || {})[selected]
    return typeof v === 'number' ? v * fx : null
  }
  var spendAt = function (idx, pid) {
    return monitorNum((((spendSeries[idx] || {}).byProvider) || {})[pid]) || 0
  }
  var spendSum = function (idx) {
    if (selected !== 'ALL') return spendAt(idx, selected)
    var sum = 0
    chartProviders.forEach(function (pid) { sum += spendAt(idx, pid) })
    return sum
  }
  var dayAt = function (idx) {
    var row = balanceSeries[idx] || spendSeries[idx] || {}
    return String(row.day || '')
  }

  var tipRows = null
  if (hover >= 0 && hover < n) {
    var balValue = balAt(hover)
    tipRows = [
      h('div', { key: 'head', className: 'chart-tip-head' },
        dayAt(hover) + (selected === 'ALL' ? '' : ' · ' + (nameOf[selected] || selected))),
      h('div', { key: 'bal', className: 'chart-tip-row' },
        h('span', null, selected === 'ALL' ? '余额合计' : '余额'),
        h('b', null, balValue === null ? '—' : monitorPriceText(balValue))),
    ]
    if (selected === 'ALL') {
      var ranked = chartProviders.map(function (pid) {
        return { id: pid, value: spendAt(hover, pid) }
      }).filter(function (row) { return row.value > 0 }).sort(function (a, b) { return b.value - a.value })
      if (ranked.length) {
        tipRows.push(h('div', { key: 'sep1', className: 'chart-tip-sep' }))
        ranked.forEach(function (row) {
          tipRows.push(h('div', { key: 'site-' + row.id, className: 'chart-tip-row' },
            h('span', null, h('i', { className: 'chart-tip-dot', style: { background: colorOf(row.id) } }),
              nameOf[row.id] || String(row.id)),
            h('b', null, monitorPriceText(row.value))))
        })
        tipRows.push(h('div', { key: 'sep2', className: 'chart-tip-sep' }))
        tipRows.push(h('div', { key: 'sum', className: 'chart-tip-row' },
          h('span', null, '花费合计'), h('b', null, monitorPriceText(spendSum(hover)))))
      }
    } else {
      tipRows.push(h('div', { key: 'spend', className: 'chart-tip-row' },
        h('span', null, '花费'), h('b', null, monitorPriceText(spendSum(hover)))))
    }
  }

  var tip = h('div', {
    className: 'chart-tip' + (tipRows ? ' is-on' : ''),
    role: 'tooltip',
    style: tipRows ? { left: (monitorChartX(hover, n) / MONITOR_CHART_W) * 100 + '%' } : undefined,
  }, tipRows)

  var seg = h('span', { className: 'seg' }, MONITOR_CHART_WINDOWS.map(function (w) {
    return h('button', {
      key: 'days-' + w, type: 'button', className: days === w ? 'active' : '',
      onClick: function () { setHover(-1); if (typeof props.onDays === 'function') props.onDays(w) },
    }, w + ' 天')
  }))

  var chips = h('div', { className: 'monitor-chips' },
    h('button', {
      key: 'chip-all', type: 'button', className: 'monitor-chip' + (selected === 'ALL' ? ' is-on' : ''),
      onClick: function () { setHover(-1); if (typeof props.onSelect === 'function') props.onSelect('ALL') },
    }, h('span', { className: 'dot' }), '全部站点'),
    chartProviders.map(function (pid) {
      return h('button', {
        key: 'chip-' + pid, type: 'button',
        className: 'monitor-chip ' + seriesClassOf(pid) + (selected === pid ? ' is-on' : ''),
        onClick: function () { setHover(-1); if (typeof props.onSelect === 'function') props.onSelect(pid) },
      }, h('span', { className: 'dot' }), nameOf[pid] || String(pid))
    }))

  var body = svg
    ? h('div', {
        className: 'chart-wrap',
        onMouseMove: function (e) {
          var target = e && e.target
          var raw = target && target.getAttribute ? target.getAttribute('data-chart-day') : null
          if (raw === null || raw === undefined || raw === '') return
          var idx = Number(raw)
          if (isFinite(idx) && idx >= 0 && idx < n && idx !== hover) setHover(idx)
        },
        onMouseLeave: function () { setHover(-1) },
      },
      h('div', { dangerouslySetInnerHTML: { __html: svg } }),
      tip)
    : h('div', { className: 'empty small' }, h('p', null, '还没有同步到余额。点右上角「立即同步」跑一轮。'))

  return h('div', { className: 'card monitor-chart-card' },
    h('div', { className: 'card-head' },
      h('div', null, h('h3', null, '余额概览'), h('div', { className: 'meta' }, '余额合计与各站花费，按天')),
      seg),
    body,
    h('div', { className: 'chart-legend' },
      h('span', null, h('i', { className: 'legend-line' }),
        selected === 'ALL' ? '余额合计（¥，其他币种按汇率折算）' : '该站余额（¥）'),
      h('span', null, h('i', { className: 'legend-bar' }),
        selected === 'ALL' ? '各站花费（堆叠）' : '该站每日花费')),
    chips)
}

// ── 实时流量（最近路由决策）────────────────────────────────────

function MonitorFlowCard(props) {
  var list = (props.routing || []).slice(0, 14)
  var body = list.length === 0
    ? h('div', { className: 'empty small' }, h('p', null, '还没有路由记录。经 ManageAPI 网关转发的请求会实时出现在这里。'))
    : h('div', { className: 'monitor-flow-list' }, list.map(function (r, i) {
        var ok = r.outcome === 'ok'
        return h('div', { key: r.id || 'route' + i, className: 'monitor-flow-row' },
          h('div', { className: 'monitor-flow-top' },
            h('span', { className: 'monitor-flow-key', title: r.model || '' }, r.model || '未知模型'),
            h('span', { className: 'badge ' + (ok ? 'ok' : 'danger') }, ok ? '成功' : '失败')),
          h('div', { className: 'monitor-flow-meta' },
            h('span', null, r.chosenProviderName || '未选中站点'),
            h('span', null, monitorMs(monitorNum(r.ttftMs) !== null ? r.ttftMs : r.latencyMs)),
            monitorNum(r.attempts) > 1 ? h('span', null, r.attempts + ' 次尝试') : null,
            h('span', null, monitorAgo(r.ts) || '刚刚')))
      }))

  return h('div', { className: 'card monitor-flow-card' },
    h('div', { className: 'card-head' },
      h('div', null, h('h3', null, '实时流量'), h('div', { className: 'meta' }, '最近 ' + list.length + ' 条路由决策')),
      h('span', { className: 'hint', style: { margin: 0 } }, '模型 → 实际选中的站点')),
    body)
}

// ── 告警动态 / 站点排名 ───────────────────────────────────────

function MonitorAlertsCard(props) {
  // 优先用 daemon 的告警流水（有已读状态）；拿不到时退回由快照派生的本地提醒
  var fromDaemon = Array.isArray(props.monitorAlerts)
  var rows = fromDaemon && props.monitorAlerts.length ? props.monitorAlerts : (props.alerts || []).slice(0, 40)
  var unread = monitorNum(props.unread)
  var verifyNotices = Array.isArray(props.verifyNotices) ? props.verifyNotices : []
  var verifyNodes = verifyNotices.map(function (n, i) {
    var pid = n && n.providerId
    var busy = props.verifyBusy === pid
    return h('div', { key: 'verify:' + (pid || i), className: 'monitor-feed-row' },
      h('span', { className: 'dot red' }),
      h('div', { className: 'monitor-feed-body' },
        h('div', { className: 'monitor-feed-title' }, (n && n.title) || '需要你在浏览器里验证一次'),
        n && n.desc ? h('div', { className: 'monitor-feed-detail' }, n.desc) : null,
        h('div', { className: 'monitor-feed-meta' },
          h('button', {
            type: 'button',
            className: 'ghost tiny',
            disabled: busy,
            title: '打开该站登录页，你完成人机验证后自动导入新令牌',
            onClick: function () { if (!busy && typeof props.onVerify === 'function') props.onVerify(pid) },
          }, busy ? '等待验证…' : '去验证'))))
  })
  var body = (verifyNodes.length === 0 && rows.length === 0)
    ? h('div', { className: 'empty small' },
      h('p', null, fromDaemon
        ? '还没有告警。余额低于阈值、倍率变化、同步失败都会记在这里。'
        : '没有需要处理的告警，余额、令牌和路由都正常。'))
    : h('div', { className: 'monitor-feed-scroll' }, verifyNodes.concat(rows.slice(0, 40).map(function (a) {
        var level = a.level === 'danger' ? 'red' : 'yellow'
        var meta = [a.providerName, monitorAgo(a.at) || '刚刚'].filter(function (part) { return !!part }).join(' · ')
        return h('div', { key: a.id || a.key, className: 'monitor-feed-row' + (a.readAt ? ' read' : '') },
          h('span', { className: 'dot ' + level }),
          h('div', { className: 'monitor-feed-body' },
            h('div', { className: 'monitor-feed-title' }, a.title),
            a.detail ? h('div', { className: 'monitor-feed-detail' }, a.detail) : null,
            h('div', { className: 'monitor-feed-meta' }, meta)))
      })))

  var readDisabled = props.busy === 'alerts' || (unread !== null && unread <= 0)
  return h('div', { className: 'card monitor-feed-card' },
    h('div', { className: 'card-head' },
      h('div', null, h('h3', null, '告警动态'),
        h('div', { className: 'meta' }, unread === null
          ? '由当前快照派生：令牌 / 余额 / 暂停 / 路由失败'
          : '余额低于阈值、倍率变化、同步失败都会记在这里')),
      h('div', { className: 'monitor-head-actions' },
        h('span', { className: 'hint', style: { margin: 0 } },
          unread === null ? rows.length + ' 条' : unread + ' 条未读'),
        h('button', {
          type: 'button', className: 'ghost tiny', disabled: readDisabled,
          title: readDisabled ? '没有未读告警' : '把 daemon 里所有未读告警标成已读',
          onClick: function () { if (!readDisabled && typeof props.onRead === 'function') props.onRead() },
        }, '全部已读'))),
    body)
}

function MonitorRankingCard(props) {
  var rows = (props.ranking || []).slice(0, 20)
  var body = rows.length === 0
    ? h('div', { className: 'empty small' }, h('p', null, '还没有站点排名，跑一轮探针后按得分排序。'))
    : h('div', { className: 'monitor-feed-scroll' }, rows.map(function (r, i) {
        var score = monitorNum(r.score)
        var tone = score === null ? 'info' : score >= 80 ? 'ok' : score >= 60 ? 'warn' : 'danger'
        return h('div', { key: r.providerId || 'rank' + i, className: 'monitor-flow-row' },
          h('div', { className: 'monitor-flow-top' },
            h('span', { className: 'monitor-flow-key', title: r.providerName || '' }, (i + 1) + '. ' + (r.providerName || r.providerId || '未知站点')),
            h('span', { className: 'badge ' + tone }, score === null ? '未评分' : score.toFixed(1))),
          h('div', { className: 'monitor-flow-meta' },
            h('span', null, '在线率 ' + monitorPct(r.uptime)),
            h('span', null, '平均首字 ' + monitorMs(r.avgTtft)),
            h('span', null, (monitorNum(r.modelCount) || 0) + ' 个模型'),
            h('span', null, (monitorNum(r.probes) || 0) + ' 次探针'),
            h('span', null, monitorAgo(r.lastAt) || '还没探过')))
      }))

  return h('div', { className: 'card monitor-feed-card' },
    h('div', { className: 'card-head' },
      h('div', null, h('h3', null, '站点排名'), h('div', { className: 'meta' }, '得分 / 在线率 / 首字，来自探针与流量样本')),
      h('span', { className: 'hint', style: { margin: 0 } }, (monitorNum(props.probeTotal) || 0) + ' 次探针')),
    body)
}

/** 公告正文压成纯文本：剥图片/链接/标题/粗体/行内码/列表/引用（与网页版 plainNotice 同口径）。 */
function monitorPlainNotice(text) {
  return String(text || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '· ')
    .replace(/^\s*>\s?/gm, '')
    .trim()
}

// ── 上游公告（按站点分组 + 全部已读；数据来自 /api/monitor 的 announcements）──

function MonitorAnnouncementsCard(props) {
  var rows = Array.isArray(props.announcements) ? props.announcements : []
  var groups = []
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i]
    var key = row.providerId || 'p'
    var group = null
    for (var g = 0; g < groups.length; g++) if (groups[g].id === key) group = groups[g]
    if (!group) {
      group = { id: key, name: row.providerName || key, rows: [], unread: 0 }
      groups.push(group)
    }
    group.rows.push(row)
    if (!row.readAt) group.unread += 1
  }
  var unread = groups.reduce(function (sum, g) { return sum + g.unread }, 0)
  var body = groups.length === 0
    ? h('div', { className: 'empty small' }, h('p', null, '还没有读到公告。多数站点是公共接口，加了站点就会自动拉。'))
    : h('div', { className: 'monitor-feed-scroll' },
        groups.map(function (group) {
          return h('div', { key: group.id },
            h('div', { className: 'monitor-feed-group' },
              h('span', null, group.name),
              h('span', { className: 'hint' }, group.rows.length + ' 条' + (group.unread ? ' · ' + group.unread + ' 条未读' : ''))),
            group.rows.map(function (row, idx) {
              var content = monitorPlainNotice(row.content)
              return h('div', { key: row.sourceKey || row.publishedAt || 'a' + idx, className: 'monitor-feed-row' + (row.readAt ? ' read' : '') },
                h('div', { className: 'monitor-feed-body' },
                  h('div', { className: 'monitor-feed-title' }, row.title || '（无标题）'),
                  content ? h('div', { className: 'monitor-feed-detail' }, content) : null,
                  h('div', { className: 'monitor-feed-meta' }, monitorAgo(row.publishedAt) || '')))
            }))
        }))
  return h('div', { className: 'card monitor-feed-card' },
    h('div', { className: 'card-head' },
      h('div', null, h('h3', null, '上游公告'), h('div', { className: 'meta' }, '站点发的变化与维护通知')),
      h('span', { className: 'hint', style: { margin: 0 } }, unread + ' 条未读'),
      unread > 0
        ? h('button', { type: 'button', className: 'ghost tiny', disabled: props.busy, onClick: props.onReadAll }, '全部已读')
        : null),
    body)
}

// ── 路由明细表 ────────────────────────────────────────────────

function MonitorRoutingTable(props) {
  var all = props.routing || []
  if (all.length === 0) {
    return h('div', { className: 'card' },
      h('div', { className: 'card-head' }, h('h3', null, '最近路由明细')),
      h('div', { className: 'empty small' }, h('p', null, '还没有路由记录。')))
  }
  return h('div', { className: 'card' },
    h('div', { className: 'card-head' },
      h('h3', null, '最近路由明细'),
      h('span', { className: 'hint', style: { margin: 0 } }, '共 ' + all.length + ' 条')),
    h('div', { className: 'table-wrap' }, h('table', null,
      h('thead', null, h('tr', null,
        h('th', null, '时间'), h('th', null, '模型'), h('th', null, '选中站点'), h('th', null, '结果'),
        h('th', { className: 'num' }, '耗时'), h('th', { className: 'num' }, '首字'))),
      h('tbody', null, all.slice(0, 12).map(function (r, i) {
        var ok = r.outcome === 'ok'
        return h('tr', { key: r.id || 'row' + i },
          h('td', { className: 'mono' }, monitorStamp(r.ts)),
          h('td', null, r.model || '—'),
          h('td', null, r.chosenProviderName || '—'),
          h('td', null, h('span', { className: 'badge ' + (ok ? 'ok' : 'danger') }, ok ? '成功' : '失败')),
          h('td', { className: 'num' }, monitorMs(r.latencyMs)),
          h('td', { className: 'num' }, monitorMs(r.ttftMs)))
      })))),
    h('p', { className: 'hint' }, '同步只读站点公开 / 后台数据，不会改站点设置。'))
}

// ── 新增站点（POST /api/providers，再 POST /api/credentials）─────

function MonitorAddProvider(props) {
  var formPair = React.useState({ name: '', baseUrl: '', siteUrl: '', secret: '', kind: 'unknown' })
  var form = formPair[0]
  var setForm = formPair[1]
  var busyPair = React.useState(false)
  var busy = busyPair[0]
  var setBusy = busyPair[1]
  var errPair = React.useState('')
  var err = errPair[0]
  var setErr = errPair[1]
  var inputStyle = { minWidth: '150px', flex: '1 1 180px' }

  /** 每个输入框共用一份样板 onChange，省掉五份重复的 setState。 */
  function input(key, placeholder, extra) {
    var p = {
      key: key, style: inputStyle, placeholder: placeholder, value: form[key],
      onChange: function (e) { var next = Object.assign({}, form); next[key] = e.target.value; setForm(next) },
    }
    Object.keys(extra || {}).forEach(function (k) { p[k] = extra[k] })
    return h('input', p)
  }

  function submit() {
    if (busy) return
    if (!String(form.name).trim()) { setErr('站点名称不能为空'); return }
    if (!String(form.baseUrl).trim() && !String(form.siteUrl).trim()) { setErr('网站地址和 API 端点至少要填一个'); return }
    setErr('')
    setBusy(true)
    writeOp('POST', '/api/providers', {
      name: String(form.name).trim(), baseUrl: String(form.baseUrl).trim(),
      siteUrl: String(form.siteUrl).trim(), kind: form.kind || 'unknown',
    }).then(function (res) {
      if (!res.ok) throw new Error(res.error || 'HTTP ' + res.status)
      var created = res.summary && res.summary.provider
      var secret = String(form.secret).trim()
      if (!created || !created.id || !secret) return null
      return writeOp('POST', '/api/credentials', { providerId: created.id, label: '默认', secret: secret })
        .then(function (rk) {
          if (!rk.ok) throw new Error('站点建好了，但 Key 没存上：' + (rk.error || 'HTTP ' + rk.status))
          return null
        })
    }).then(function () {
      setBusy(false)
      setForm({ name: '', baseUrl: '', siteUrl: '', secret: '', kind: 'unknown' })
      if (props.onDone) props.onDone()
    }).catch(function (error) {
      setBusy(false)
      setErr((error && error.message) || String(error))
    })
  }

  return h('div', { className: 'card' },
    h('div', { className: 'card-head' },
      h('div', null, h('h3', null, '新增站点'), h('div', { className: 'meta' }, '填地址和一个 Key，保存后自动探测系别并拉模型列表')),
      h('button', { type: 'button', className: 'ghost tiny', onClick: props.onCancel }, '关闭')),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '8px' } },
      input('name', '站点名称，例如「凌风」'),
      input('baseUrl', 'API 端点，例如 https://api.example.com/v1'),
      input('siteUrl', '网站地址（可选，卡片上的「打开站点」）'),
      h('select', {
        key: 'kind', style: { minWidth: '120px', flex: '0 0 auto' }, value: form.kind,
        title: '站点系别，留空由 daemon 自动探测',
        onChange: function (e) { var next = Object.assign({}, form); next.kind = e.target.value; setForm(next) },
      },
        h('option', { value: 'unknown' }, '自动识别'),
        h('option', { value: 'new-api' }, 'NewAPI'),
        h('option', { value: 'one-api' }, 'OneAPI'),
        h('option', { value: 'sub2api' }, 'Sub2API'),
        h('option', { value: 'vendor' }, '厂商直连')),
      input('secret', 'API Key（可选，填了立刻能同步）', { type: 'password' }),
      h('button', { key: 'save', type: 'button', className: 'primary', disabled: busy, onClick: submit }, busy ? '保存中…' : '保存站点')),
    err ? h('p', { className: 'hint', style: { color: 'var(--danger)' } }, err) : null,
    h('p', { className: 'hint' }, '只有站点名是必填；Key 可以之后再补，但没 Key 就同步不了模型。'))
}

/**
 * 分组倍率行：站点值 / 自定义 徽章 + 倍率输入框 + 恢复按钮。
 * 输入框失焦即 POST group-ratio（group 为空串 = 未指定分组）；恢复走 restore-ratio。
 */
/**
 * 分组改名的请求：**只在这里拼一次**（留空或填回原名 = null 清除别名）。
 * 改名只改 settings.groupAliases 的显示文案，站点原名与所有内部键都不动。
 */
function groupAliasRequest(providerId, group, raw) {
  var value = String(raw == null ? '' : raw).trim()
  var alias = value === '' || value === String(group || '') ? null : value
  return {
    method: 'PUT',
    path: '/api/providers/' + encodeURIComponent(providerId) + '/group-alias',
    body: { group: group || '', alias: alias },
  }
}

/**
 * 分组 chip（就地改名）：显示 groupAlias || group，**悬停才露出铅笔**，点铅笔变输入框，
 * Enter / 失焦保存，留空恢复原名。
 *
 * 只改显示文案（settings.groupAliases）；提交的 `group` 永远是站点原名 —— 判档、决策打分、
 * 比价、expose 规则、倍率这些内部键一个都不吃别名。铅笔是 chip 里的一个字符，不撑行高；
 * 放在 <button>/<label> 里时靠 stopPropagation 避免顺手触发展开或勾选。
 */
function GroupChip(props) {
  var offer = props.offer || {}
  var providerId = String(props.providerId || offer.providerId || '')
  var group = props.group === undefined ? String(offer.group || '') : String(props.group || '')
  var alias = props.alias === undefined ? groupAliasOf(offer) : String(props.alias || '')
  var ctx = props.ctx || {}
  var editable = props.editable !== false && providerId !== '' && group !== ''
  var label = alias || group || String(props.fallback || '')
  var hoverPair = React.useState(false)
  var hover = hoverPair[0]
  var setHover = hoverPair[1]
  var editPair = React.useState(false)
  var editing = editPair[0]
  var setEditing = editPair[1]

  // chip 经常嵌在可点的整行/勾选 label 里：事件必须止在自己身上
  function stop(event) {
    if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
  }

  function commit(event) {
    if (!editing) return
    var req = groupAliasRequest(providerId, group, event.target.value)
    var next = req.body.alias
    setEditing(false)
    if ((next || '') === alias) return
    writeOp(req.method, req.path, req.body).then(function (res) {
      var say = typeof ctx.notify === 'function' ? ctx.notify : function () {}
      if (res && res.ok) {
        say(next
          ? '已改名：' + next + '（原名 ' + (group || '未指定分组') + '）'
          : '已恢复原名：' + (group || '未指定分组'))
      } else {
        var err = res && res.error
        say('改名失败：' + (err && typeof err === 'object' && err.message ? err.message : String(err || '未知错误')))
      }
      // 成功要刷同页其它位置的 chip，失败要把输入框打回真实值
      if (typeof ctx.reload === 'function') ctx.reload()
    })
  }

  if (editing) {
    return h('input', {
      key: 'gr-edit',
      type: 'text',
      autoFocus: true,
      defaultValue: alias,
      placeholder: group || '分组名',
      title: '改名（只改显示，不改站点数据；留空恢复原名）',
      style: { width: '120px' },
      onClick: stop,
      onMouseDown: stop,
      onKeyDown: function (event) {
        stop(event)
        if (event.key === 'Enter') commit(event)
        else if (event.key === 'Escape') setEditing(false)
      },
      onBlur: commit,
    })
  }

  return h(
    'span',
    {
      key: 'gr',
      className: props.className === undefined ? 'badge' : props.className,
      title: alias ? '原名：' + (group || '未指定分组') : (props.title || group),
      onMouseEnter: function () { setHover(true) },
      onMouseLeave: function () { setHover(false) },
    },
    label || '未指定分组',
    hover && editable
      ? h('span', {
          key: 'pencil',
          role: 'button',
          title: '改名（留空恢复原名 ' + (group || '—') + '）',
          onClick: function (event) { stop(event); setEditing(true) },
          onMouseDown: stop,
        }, ' ✎')
      : null,
  )
}

function monitorGroupRow(st, providerId, ctx) {
  var inputKey = providerId + ':gr:' + st.name + ':' + (st.uniform === '' ? '' : st.uniform)
  // 分组别名：改的只是显示文案（settings.groupAliases），站点原名永远是 key。
  var alias = st.alias || ''
  var aliasKey = providerId + ':ga:' + st.name + ':' + alias
  function commitAlias(event) {
    var req = groupAliasRequest(providerId, st.name, event.target.value)
    var next = req.body.alias
    if ((next || '') === alias) return
    alias = next || ''
    writeOp(req.method, req.path, req.body).then(function (res) {
      if (res && res.ok) {
        ctx.notify(next
          ? '已改名：' + next + '（原名 ' + (st.name || '未指定分组') + '）'
          : '已恢复原名：' + (st.name || '未指定分组'))
      } else {
        var err = res && res.error
        ctx.notify('改名失败：' + (err && typeof err === 'object' && err.message ? err.message : String(err || '未知错误')))
      }
      // 成功失败都重拉一次：成功要刷所有 chip，失败要把输入框打回真实值
      if (typeof ctx.reload === 'function') ctx.reload()
    })
  }
  function commit(event) {
    var raw = String(event.target.value == null ? '' : event.target.value).trim()
    var ratio = raw === '' ? null : Number(raw)
    if (ratio !== null && !isFinite(ratio)) return
    var current = st.uniform === '' ? null : Number(st.uniform)
    if (ratio === current) return
    writeOp('POST', '/api/providers/' + encodeURIComponent(providerId) + '/group-ratio', { group: st.name, ratio: ratio }).then(function (res) {
      if (res && res.ok) {
        var gr = (res.summary && res.summary.groupRatioResult) || {}
        var isSite = gr.siteRatio !== null && gr.siteRatio !== undefined && Number(gr.siteRatio) === ratio
        ctx.notify(isSite
          ? '「' + (st.name || '未指定分组') + '」' + (gr.updated || 0) + ' 个模型已更新，和站点值一致'
          : '「' + (st.name || '未指定分组') + '」' + (gr.updated || 0) + ' 个模型已改为自定义倍率' + (gr.siteRatio !== null && gr.siteRatio !== undefined ? '（站点值 ×' + gr.siteRatio + '，可随时恢复）' : ''))
        if (typeof ctx.reload === 'function') ctx.reload()
      } else {
        var err = res && res.error
        ctx.notify('失败：' + (err && typeof err === 'object' && err.message ? err.message : String(err || '未知错误')))
      }
    })
  }
  return h('div', { key: 'gr:' + st.name, className: 'keyrow', 'data-group-ratio': st.name },
    h('span', { title: alias ? '原名：' + (st.name || '未指定分组') : (st.name || '默认分组') },
      alias || st.name || h('span', { style: { color: 'var(--faint)' } }, '未指定分组'),
      alias ? h('span', { key: 'alias', className: 'badge', title: '本地改名，原名：' + (st.name || '未指定分组') }, '改名') : null),
    h('input', {
      key: aliasKey,
      type: 'text',
      defaultValue: alias,
      placeholder: '改名',
      style: { width: '96px' },
      title: '自定义这个分组的显示名；留空恢复站点原名（不动站点数据，也不影响决策用的分组键）',
      onKeyDown: function (event) { if (event.key === 'Enter') commitAlias(event) },
      onBlur: commitAlias,
    }),
    h('span', { className: 'dim' }, st.count + ' 个模型'),
    h('span', { className: 'grow' }),
    st.mixed ? h('span', { style: { color: 'var(--warn)', fontSize: 'var(--fs-1)' } }, '混合') : null,
    st.custom ? h('span', { className: 'badge warn' }, '自定义') : st.siteRatio !== '' ? h('span', { className: 'badge' }, '站点值') : null,
    st.siteRatio !== '' ? h('span', { className: 'dim' }, '站点 ×' + st.siteRatio) : null,
    h('input', {
      key: inputKey, type: 'number', step: '0.01', min: 0, placeholder: '倍率',
      defaultValue: st.uniform, style: { width: '86px' },
      title: '改这里就是自定义倍率，不影响站点原始值',
      onBlur: commit,
    }),
    st.custom
      ? h('button', {
          type: 'button', className: 'ghost tiny', disabled: ctx.busy !== '', title: '恢复成站点公布的倍率',
          onClick: function () {
            ctx.run('restore:' + providerId + ':' + st.name, '「' + (st.name || '未指定分组') + '」已恢复站点倍率', function () {
              return writeOp('POST', '/api/providers/' + encodeURIComponent(providerId) + '/restore-ratio', { group: st.name })
            })
          },
        }, '恢复')
      : null)
}

/** 站点卡「应用分组」窗格：GET groups（读代理透传）列分组 → POST apply-group 落价。 */
function MonitorGroupPickPane(props) {
  var providerId = props.providerId
  var name = props.name
  var ctx = props.ctx
  // 这里列的是站点报上来的原始分组名；显示时套本地别名，提交给后端（apply-group）的仍是原名
  var pickAliasIndex = groupAliasIndex(ctx.offers)
  var dataPair = React.useState(null)
  var data = dataPair[0]
  var setData = dataPair[1]
  var loadErrPair = React.useState('')
  var loadErr = loadErrPair[0]
  var setLoadErr = loadErrPair[1]
  var selectedPair = React.useState(null)
  var selected = selectedPair[0]
  var setSelected = selectedPair[1]
  var credPair = React.useState('')
  var credId = credPair[0]
  var setCredId = credPair[1]
  var busyPair = React.useState(false)
  var busy = busyPair[0]
  var setBusy = busyPair[1]
  var tickPair = React.useState(0)
  var tick = tickPair[0]
  var setTick = tickPair[1]

  React.useEffect(
    function () {
      var alive = true
      setLoadErr('')
      setData(null)
      fetchJson('providers/' + encodeURIComponent(providerId) + '/groups').then(function (res) {
        if (!alive) return
        var body = (res && res.body) || null
        if (res && res.ok && body && Array.isArray(body.groups)) {
          setData(body)
          setCredId(body.credentialId || '')
        } else {
          var err = res && res.error
          setLoadErr(err && typeof err === 'object' && err.message ? err.message : String(err || '读取分组失败'))
        }
      })
      return function () { alive = false }
    },
    [providerId, tick],
  )

  function errText(err) {
    return err && typeof err === 'object' && err.message ? err.message : String(err || '未知错误')
  }

  function apply() {
    if (busy || !selected) return
    setBusy(true)
    writeOp('POST', '/api/providers/' + encodeURIComponent(providerId) + '/apply-group', {
      group: selected,
      credentialId: credId || undefined,
    }).then(function (res) {
      setBusy(false)
      if (res && res.ok) {
        var r = (res.summary && res.summary.groupResult) || {}
        var parts = ['「' + (r.group || selected || '未指定分组') + '」已应用']
        if (r.rate !== null && r.rate !== undefined) parts.push('倍率 ×' + r.rate)
        if (r.updated !== null && r.updated !== undefined) parts.push(r.updated + ' 个模型已更新')
        ctx.notify(parts.join('，'))
        if (typeof ctx.reload === 'function') ctx.reload()
        setTick(function (t) { return t + 1 })
      } else {
        ctx.notify('应用失败：' + errText(res && res.error))
      }
    })
  }

  function redetect() {
    if (busy) return
    setBusy(true)
    writeOp('POST', '/api/providers/' + encodeURIComponent(providerId) + '/detect-groups', {}).then(function (res) {
      setBusy(false)
      if (res && res.ok) {
        ctx.notify('分组已重新识别')
        setTick(function (t) { return t + 1 })
      } else {
        ctx.notify('识别失败：' + errText(res && res.error))
      }
    })
  }

  return h('div', { className: 'prov-detail', 'data-pane': 'pick' },
    loadErr ? h('p', { className: 'hint', style: { color: 'var(--danger)', margin: '0 0 8px' } }, loadErr) : null,
    !loadErr && !data ? h('p', { className: 'hint', style: { margin: 0 } }, '读取分组中…（首次会去站点拉分组，慢几秒）') : null,
    data
      ? [
          h('p', { className: 'hint', style: { margin: '0 0 8px' } },
            h('b', null, name),
            ' 共 ' + data.groups.length + ' 个分组，数据来自 ' + (data.source === 'channels' ? '「可用渠道」' : '「模型广场」') + '。',
            data.keyCount > 1 ? '选的分组只作用于选中的那把 Key。' : '',
            ' 选你实际买的那个，倍率会立刻落到这把 Key 对应的模型上。'),
          data.groups.length === 0 || !data.hasGroupInfo
            ? h('p', { className: 'hint', style: { color: 'var(--warn)', margin: '4px 0' } }, '这个站读不到分组倍率，只能填绝对价。')
            : null,
          data.keyCount > 1
            ? h('div', { className: 'keyrow' },
                h('span', null, '作用于哪把 Key'),
                h('span', { className: 'grow' }),
                h('select', { value: credId, onChange: function (event) { setCredId(event.target.value) }, style: { width: '150px' } },
                  (data.credentials || []).map(function (c) {
                    return h('option', { key: c.id, value: c.id }, (c.label || '默认') + (c.group ? '（' + c.group + '）' : ''))
                  })))
            : null,
          h(
            'div',
            { className: 'group-pick' },
            data.groups.map(function (g) {
              return h('label', {
                key: g.name,
                style: {
                  display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 8px',
                  borderRadius: 'var(--radius-sm)', cursor: 'pointer',
                  background: selected === g.name ? 'var(--accent-soft)' : 'transparent',
                },
                onClick: function () { setSelected(g.name) },
              },
                h('input', { type: 'radio', name: 'pick-group-' + providerId, checked: selected === g.name, onChange: function () { setSelected(g.name) } }),
                h(GroupChip, {
                  providerId: providerId,
                  group: g.name || '',
                  alias: groupAliasAt(pickAliasIndex, providerId, g.name),
                  ctx: ctx,
                }),
                g.isCurrent ? h('span', { className: 'badge ok' }, '当前') : null,
                h('span', { className: 'grow' }),
                h('span', { className: 'hint', style: { margin: 0 } }, (g.rate === null || g.rate === undefined ? '÷' : '×' + Number(g.rate).toFixed(2)) + ' · ' + g.modelCount + ' 个模型'))
            })),
          h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px', alignItems: 'center' } },
            h('span', { className: 'hint', style: { margin: 0 } }, '选中的分组会记在这把 Key 上，下次不用再选'),
            h('span', { className: 'grow' }),
            h('button', { type: 'button', className: 'ghost tiny', onClick: function () { ctx.togglePane(providerId, 'pick') } }, '取消'),
            h('button', { type: 'button', className: 'primary', disabled: busy || !selected, onClick: apply }, busy ? '应用中…' : '应用倍率')),
        ]
      : null,
    h('div', { style: { marginTop: '8px' } },
      h('button', {
        type: 'button', className: 'ghost tiny', disabled: busy,
        title: '从站点的「可用渠道 / 模型广场」重新读一遍分组与倍率',
        onClick: redetect,
      }, '重新识别分组')))
}

// ── 站点卡（1:1 照 providersHtml）───────────────────────────────

function monitorSiteCard(view, ctx) {
  var p = view.provider
  var id = p.id
  var name = p.name || p.id
  var pane = ctx.panes[id] || ''
  var expanded = !!ctx.groupOpen[id]
  var groups = view.groups || []
  var moreGroups = Math.max(0, groups.length - 6)
  var hasToken = !!p.hasAdminToken
  var tokenBroken = p.tokenStatus === 'invalid'
  var openUrl = p.siteUrl || p.baseUrl || ''
  var kindLabel = KIND_LABEL[p.kind] || (p.kind === 'relay' ? '中转' : '')
  var freeCount = Array.isArray(p.freeModels) ? p.freeModels.length : 0
  var busyHere = String(ctx.busy || '').indexOf(id) >= 0
  var limit = ctx.limit

  function iconBtn(key, cls, title, icon, handler) {
    return h('button', { key: key, type: 'button', className: 'icon-btn ' + cls, title: title, disabled: busyHere, onClick: handler }, icon)
  }

  function act(key, icon, label, tip, handler, on) {
    return h('button', {
      key: key, type: 'button', className: on ? 'primary' : '', title: tip || label,
      disabled: busyHere && !on, onClick: handler,
    }, icon, label)
  }

  function actPost(key, icon, label, tip, path, okText) {
    return act(key, icon, label, tip, function () {
      ctx.run(key + ':' + id, okText, function () {
        return writeOp('POST', '/api/providers/' + encodeURIComponent(id) + path, {})
      })
    })
  }

  function confirmThen(text, okText, fn) {
    var ask = typeof window !== 'undefined' && window.confirm ? window.confirm : null
    if (ask && !ask(text)) return
    ctx.run('del:' + id, okText, fn)
  }

  var balanceTitle = monitorNum(p.quotaRemaining) === null
    ? '还没有余额数据：需要站点后台令牌'
    : '原始币种 ' + String(p.currency || 'USD') + ' ' + Number(p.quotaRemaining).toFixed(3) + '，按汇率折算成人民币'

  var statusNode
  if (limit === null) statusNode = h('span', { className: 'hint', style: { margin: 0 } }, '未设阈值')
  else if (view.cny === null) statusNode = h('span', { className: 'badge' }, '无余额数据')
  else if (view.cny < limit) statusNode = h('span', { className: 'badge warn' }, '低于阈值')
  else statusNode = h('span', { className: 'badge ok' }, '正常')

  var tokenNode = tokenBroken
    ? h('span', { className: 'badge danger', title: p.tokenStatusMessage || '' }, '已失效')
    : hasToken
      ? h('span', { className: 'badge ok', title: '尾号 ' + String(p.adminTokenTail || '----') }, '已填')
      : h('span', { className: 'badge' }, '未填')

  // 分组倍率统计：从本站供给聚合（数量 / 统一倍率 / 混合 / 站点值 / 自定义）
  var groupStats = []
  {
    var byKey = {}
    var allOffers = ctx.offers || []
    for (var oi = 0; oi < allOffers.length; oi++) {
      var of = allOffers[oi]
      if (!of || of.providerId !== id) continue
      var gname = of.group || ''
      var gst = byKey[gname]
      if (!gst) { gst = byKey[gname] = { name: gname, alias: '', count: 0, ratios: {}, siteRatios: {}, custom: false } }
      var galias = groupAliasOf(of)
      if (galias) gst.alias = galias
      gst.count += 1
      if (of.ratio !== null && of.ratio !== undefined) gst.ratios[String(of.ratio)] = true
      if (of.siteRatio !== null && of.siteRatio !== undefined) gst.siteRatios[String(of.siteRatio)] = true
      if (of.ratioSource === 'custom') gst.custom = true
    }
    for (var gk in byKey) {
      if (Object.prototype.hasOwnProperty.call(byKey, gk)) {
        var stt = byKey[gk]
        var ratioKeys = Object.keys(stt.ratios)
        var siteKeys = Object.keys(stt.siteRatios)
        groupStats.push({
          name: stt.name,
          alias: stt.alias,
          count: stt.count,
          uniform: ratioKeys.length === 1 ? ratioKeys[0] : '',
          mixed: ratioKeys.length > 1,
          siteRatio: siteKeys.length === 1 ? siteKeys[0] : '',
          custom: stt.custom,
        })
      }
    }
  }

  var keyPane = pane === 'keys' ? h('div', { className: 'prov-detail', 'data-pane': 'keys' },
    h('div', { className: 'keylist' }, view.credentials.length === 0
      ? h('div', { className: 'detail-line dim' }, '这个站还没有 Key。')
      : view.credentials.map(function (c) {
          return h('div', { key: c.id, className: 'detail-line', style: { display: 'flex', alignItems: 'center', gap: '8px' } },
            h('b', null, c.label || '默认'),
            h('span', { className: 'dim' }, '尾号 ' + (c.tail || '----')),
            c.group ? h('span', { className: 'dim', title: c.group }, '· ' + c.group) : null,
            h('button', {
              type: 'button', className: 'ghost tiny', style: { marginLeft: 'auto' }, title: '删除这把 Key',
              onClick: function () {
                confirmThen('删除 Key「' + (c.label || '默认') + '」？对应的模型供给会一起消失。', 'Key 已删除', function () {
                  return writeOp('DELETE', '/api/credentials/' + encodeURIComponent(c.id))
                })
              },
            }, '删除'))
        }))) : null

  var ratePane = pane === 'rates' ? h('div', { className: 'prov-detail', 'data-pane': 'rates' },
    h('div', { className: 'prov-groups' },
      h('div', { className: 'k' }, '分组倍率（改输入框 = 自定义倍率，站点原始值不受影响）'),
      groupStats.length === 0
        ? h('span', { className: 'hint', style: { margin: 0 } }, '还没同步模型，读不到分组倍率。')
        : groupStats.map(function (st) { return monitorGroupRow(st, id, ctx) }),
      h('div', { style: { marginTop: '8px', display: 'flex', gap: '8px' } },
        h('button', {
          type: 'button', className: 'ghost tiny', disabled: ctx.busy !== '',
          title: '把这个站所有自定义倍率改回站点公布的值',
          onClick: function () {
            confirmThen('把这个站所有自定义倍率改回站点公布的值？', '已全部恢复为站点值', function () {
              return writeOp('POST', '/api/providers/' + encodeURIComponent(id) + '/restore-ratio', {})
            })
          },
        }, '全部恢复为站点值')))) : null

  var loginPane = pane === 'login'
    ? h(MonitorLoginForm, { providerId: id, name: name, provider: p, ctx: ctx, tab: (ctx.loginTab && ctx.loginTab[id]) || 'account' })
    : null

  var pickPane = pane === 'pick' ? h(MonitorGroupPickPane, { providerId: id, name: name, ctx: ctx }) : null

  return h('details', {
    key: id, className: 'prov-row' + (p.paused ? ' is-paused' : ''),
    'data-provider': id, 'data-has-token': hasToken ? '1' : '0',
  },
    h('summary', { className: 'prov-head prov-row-head', title: '点一下展开这个站的分组、令牌与操作' },
      h('div', { className: 'prov-id' },
        h('span', {
          className: 'dot ' + (tokenBroken ? 'red' : hasToken ? 'green' : ''),
          title: tokenBroken ? '令牌已失效' : hasToken ? '令牌可用' : '还没填后台令牌',
        }),
        h('b', { title: name }, name),
        openUrl ? h('a', {
          className: 'icon-btn prov-open', href: openUrl, target: '_blank', rel: 'noopener noreferrer', title: '打开站点',
          onClick: function (e) { e.stopPropagation() },
        }, Icon('external', { size: 13 })) : null,
        kindLabel ? h('span', { className: 'badge ' + (p.kind === 'vendor' ? 'kindchip-vendor' : 'kindchip-relay') }, kindLabel) : null,
        freeCount > 0 ? h('span', { className: 'badge prov-free', title: '免费模型' }, Icon('gift', { size: 11 }), '免费 ' + freeCount) : null,
        p.paused ? h('span', { className: 'badge warn' }, '已暂停') : null),
      h('div', { className: 'prov-head-right' },
        // 行内只放「一眼要看的三个数」：余额 / 已定价 / Key 数。
        // 其余（阈值、汇率、令牌、分组倍率）在展开区里，不占这一行。
        h('span', { className: 'prov-row-num', title: balanceTitle }, h('i', null, '余额'), h('b', null, view.cny === null ? '—' : monitorMoney(view.cny))),
        h('span', { className: 'prov-row-num', title: '已定价 / 供给总数' }, h('i', null, '已定价'), h('b', null, view.priced, h('span', { className: 'of' }, '/ ' + view.total))),
        h('span', { className: 'prov-row-num', title: '这个站的 Key 数量' }, h('i', null, 'Key'), h('b', null, view.credentials.length)),
        h('span', { className: 'hint', title: p.quotaUpdatedAt || '还没同步过' }, monitorAgo(p.quotaUpdatedAt) || '还没同步过'),
        h('span', { className: 'prov-more', title: '展开：密钥、分组倍率、落价工具、登录、排序、删除' }, '⋯'),
        iconBtn('order-up', 'prov-order-up', '上移站点（保存在整站顺序里）', '↑', function () { ctx.moveProvider(id, -1) }),
        iconBtn('order-down', 'prov-order-down', '下移站点', '↓', function () { ctx.moveProvider(id, 1) }),
        iconBtn('pause', 'prov-pause', p.paused ? '恢复：重新接请求、跑探针、进决策' : '暂停：不接新请求、不探针、不进决策', monitorPauseIcon(13), function () {
          ctx.run((p.paused ? 'resume:' : 'pause:') + id, p.paused ? '已恢复' : '已暂停', function () {
            return writeOp('PATCH', '/api/providers/' + encodeURIComponent(id), { paused: !p.paused })
          })
        }),
        iconBtn('del', 'prov-del-icon', '删除站点', Icon('trash', { size: 13 }), function () {
          confirmThen('删除站点「' + name + '」？它的 Key 和模型列表会一起删掉，这个操作不能撤销。', '站点已删除', function () {
            return writeOp('DELETE', '/api/providers/' + encodeURIComponent(id))
          })
        }))),
    h('div', { className: 'prov-row-body' },
    h('div', { className: 'prov-tiles' },
      h('div', null, h('div', { className: 'k' }, '余额'), h('b', { title: balanceTitle }, view.cny === null ? '—' : monitorMoney(view.cny))),
      h('div', null, h('div', { className: 'k' }, '已定价'), h('b', null, view.priced, h('span', { className: 'of' }, '/ ' + view.total))),
      h('div', null, h('div', { className: 'k' }, 'Key'), h('b', null, view.credentials.length, h('span', { className: 'of' }, '把')))),
    h('div', { className: 'prov-tiles prov-tiles--3' },
      h('div', null, h('div', { className: 'k' }, '阈值 · 状态'), h('b', null, statusNode)),
      h('div', null, h('div', { className: 'k' }, '充值汇率'), h('input', {
        className: 'unit-price', type: 'number', step: '0.01', min: '0',
        defaultValue: monitorNum(p.unitPrice) === null ? '' : String(p.unitPrice),
        title: '1 个站点货币单位值多少人民币，回车或失焦保存',
        onKeyDown: function (e) { if (e.key === 'Enter') e.target.blur() },
        onBlur: function (event) {
          var raw = String(event.target.value || '').trim()
          var next = raw === '' ? null : monitorNum(raw)
          if (raw !== '' && (next === null || next <= 0)) {
            ctx.notify('充值汇率要是正数')
            event.target.value = monitorNum(p.unitPrice) === null ? '' : String(p.unitPrice)
            return
          }
          if (next === monitorNum(p.unitPrice)) return
          ctx.run('unit:' + id, '充值汇率已保存', function () {
            return writeOp('PATCH', '/api/providers/' + encodeURIComponent(id), { unitPrice: next })
          })
        },
      })),
      h('div', null, h('div', { className: 'k' }, '令牌'), h('b', null, tokenNode))),
    h(MonitorTokenCard, { provider: p, ctx: ctx }),
    groups.length ? h('div', { className: 'prov-groups' },
      h('div', { className: 'k' }, '分组'),
      h('div', { className: 'prov-group-chips' },
        (expanded ? groups : groups.slice(0, 6)).map(function (g) {
          return h('span', { key: 'grp' + g.key, className: 'group-chip', title: g.label },
            monitorNum(g.ratio) === null ? g.label : '×' + Number(g.ratio).toFixed(2),
            monitorNum(g.ratio) === null ? null : h('span', { className: 'chip-note' }, ' ' + g.label))
        }),
        moreGroups > 0 ? h('button', {
          type: 'button', className: 'group-chip group-more', onClick: function () { ctx.toggleGroups(id) },
        }, expanded ? '收起' : '还有 ' + moreGroups + ' 个') : null)) : null,
    h('div', { className: 'prov-actions' },
      act('login', monitorLoginIcon(14), '账号登录', '用站点后台账号密码登录，自动获取令牌并识别系别', function () { ctx.togglePane(id, 'login') }, pane === 'login'),
      act('pick', Icon('layers', { size: 14 }), '应用分组', '选你实际买的分组，倍率立刻落到这把 Key 的模型上', function () { ctx.togglePane(id, 'pick') }, pane === 'pick'),
      actPost('sync', Icon('refresh', { size: 14 }), '一键同步', '重新拉这个站的模型列表', '/sync', '已同步「' + name + '」'),
      act('keys', Icon('key', { size: 14 }), '密钥', '查看这个站的 Key', function () { ctx.togglePane(id, 'keys') }, pane === 'keys'),
      act('rates', Icon('columns', { size: 14 }), '分组倍率', '站点公布的分组与倍率', function () { ctx.togglePane(id, 'rates') }, pane === 'rates'),
      actPost('balance', Icon('wallet', { size: 14 }), '查余额', '重新读一次站点余额', '/balance', '已刷新「' + name + '」的余额'),
      actPost('usage', Icon('receipt', { size: 14 }), '用量核对', '核对站点侧用量与实际消耗', '/usage-check', '已核对「' + name + '」的用量'),
      h('button', {
        key: 'export', type: 'button', disabled: true,
        title: '宿主白名单没开放导出接口，先备份 daemon 的 data 目录',
      }, monitorDownloadIcon(14), '导出配置')),
    keyPane,
    ratePane,
    loginPane,
    pickPane))
}

/**
 * 站点卡登录窗格：双协议登录（Sub2API / OneAPI·NewAPI），daemon 会顺带识别系别。
 * 409 needConfirm = 系别识别不出、登录会向站点发一次错误协议的失败登录——
 * 先向用户确认再带 confirmUnknown: true 重试（与网页版 #form-login 同流程）。
 */
function MonitorLoginForm(props) {
  var providerId = props.providerId
  var provider = props.provider || null
  var ctx = props.ctx
  // 三个分区：账号密码 / 导入登录响应 / 长期令牌——详情弹窗的入口直接落到对应分区
  var sectionPair = React.useState(props.tab || 'account')
  var section = sectionPair[0]
  var setSection = sectionPair[1]
  React.useEffect(function () {
    if (props.tab) setSection(props.tab)
  }, [props.tab])

  // 账号预填已保存的用户名；密码永远留空（留空＝沿用库里加密保存的那份）
  var userPair = React.useState(String((provider && provider.loginUserName) || ''))
  var user = userPair[0]
  var setUser = userPair[1]
  var passPair = React.useState('')
  var pass = passPair[0]
  var setPass = passPair[1]
  var busyPair = React.useState(false)
  var busy = busyPair[0]
  var setBusy = busyPair[1]
  var errPair = React.useState('')
  var err = errPair[0]
  var setErr = errPair[1]

  var sessPair = React.useState('')
  var sessText = sessPair[0]
  var setSessText = sessPair[1]
  var importPair = React.useState(false)
  var importBusy = importPair[0]
  var setImportBusy = importPair[1]
  var importErrPair = React.useState('')
  var importErr = importErrPair[0]
  var setImportErr = importErrPair[1]

  var longPair = React.useState(false)
  var longBusy = longPair[0]
  var setLongBusy = longPair[1]
  var longErrPair = React.useState('')
  var longErr = longErrPair[0]
  var setLongErr = longErrPair[1]

  function errText(value) {
    return value && typeof value === 'object' && value.message ? value.message : String(value || '未知错误')
  }

  // ── 一键验证捕获：后端打开系统浏览器，你完成人机验证，共享 helper 负责轮询与导入 ──
  var capturePhasePair = React.useState('')
  var capturePhase = capturePhasePair[0]
  var setCapturePhase = capturePhasePair[1]
  var captureMsgPair = React.useState('')
  var captureMsg = captureMsgPair[0]
  var setCaptureMsg = captureMsgPair[1]
  var captureBusyPair = React.useState(false)
  var captureBusy = captureBusyPair[0]
  var setCaptureBusy = captureBusyPair[1]
  var captureRef = React.useRef(null)

  React.useEffect(function () {
    return function () {
      if (captureRef.current && typeof captureRef.current.cancel === 'function') captureRef.current.cancel()
      stopBLoginPoll()
    }
  }, [])

  // 自动登录（后台真实 Chrome）：首选方式，Turnstile 由浏览器自己过
  var bLoginBusyPair = React.useState(false)
  var bLoginBusy = bLoginBusyPair[0]
  var setBLoginBusy = bLoginBusyPair[1]
  var bLoginMsgPair = React.useState('')
  var bLoginMsg = bLoginMsgPair[0]
  var setBLoginMsg = bLoginMsgPair[1]
  var bLoginPhasePair = React.useState('')
  var bLoginPhase = bLoginPhasePair[0]
  var setBLoginPhase = bLoginPhasePair[1]
  // 等用户在弹窗里过验证时的状态轮询：否则前端只拿到一次 needs-manual 就永远停在那儿
  var bLoginPollRef = React.useRef(null)
  var bLoginStartRef = React.useRef(0)

  var BLOGIN_POLL_MS = 2500
  var BLOGIN_POLL_MAX_MS = 600000

  function stopBLoginPoll() {
    if (bLoginPollRef.current) {
      clearTimeout(bLoginPollRef.current)
      bLoginPollRef.current = null
    }
  }

  /** 从 /state 信封里找这个站。 */
  function findProviderInBody(body) {
    var inner = body && body.state ? body.state : body
    var list = inner && Array.isArray(inner.providers) ? inner.providers : []
    for (var i = 0; i < list.length; i += 1) if (list[i] && list[i].id === providerId) return list[i]
    return null
  }

  /**
   * 等验证完成：每 2.5s 拉一次 state，三种信号任一成立就算成功
   * （browserLogin.phase=captured / tokenStatus 由非 ok 变 ok / 到期时间变了）。
   * 最多 10 分钟；失败与超时都停表并给出原因。
   */
  function startBLoginPoll(baseline) {
    stopBLoginPoll()
    bLoginStartRef.current = Date.now()
    function tick() {
      bLoginPollRef.current = null
      var elapsed = Date.now() - bLoginStartRef.current
      var left = Math.max(0, Math.ceil((BLOGIN_POLL_MAX_MS - elapsed) / 1000))
      if (elapsed > BLOGIN_POLL_MAX_MS) {
        setBLoginPhase('timeout')
        setBLoginMsg('10 分钟内没检测到验证完成，窗口已关，可再点一次')
        return
      }
      setBLoginMsg('正在等你完成验证…（还剩 ' + Math.ceil(left / 60) + ' 分钟；验证完会自动刷新）')
      fetchJson('state?light=1', { timeoutMs: 8000 }).then(function (res) {
        var fresh = res && res.ok ? findProviderInBody(res.body) : null
        var verdict = monitorBLoginVerdict(fresh, baseline)
        if (verdict.kind === 'captured') {
          stopBLoginPoll()
          setBLoginPhase('captured')
          setBLoginBusy(false)
          setPass('')
          setBLoginMsg('已在窗口里读到令牌并导入' + (verdict.expiresAt ? '（到期 ' + monitorStamp(verdict.expiresAt) + '）' : ''))
          // 和 POST 成功那条同一个收工动作：收起表单 + 提示 + 余额同步
          finishLoginSuccess(verdict.expiresAt)
          return
        }
        if (verdict.kind === 'failed' || verdict.kind === 'timeout') {
          setBLoginPhase(verdict.kind)
          setBLoginMsg(verdict.kind === 'timeout'
            ? '10 分钟内没检测到验证完成，窗口已关，可再点一次'
            : '自动登录失败：' + (verdict.reason || '窗口里没能拿到令牌'))
          return
        }
        bLoginPollRef.current = setTimeout(tick, BLOGIN_POLL_MS)
      }).catch(function () {
        // 单次读失败不算失败：继续等，直到 10 分钟
        bLoginPollRef.current = setTimeout(tick, BLOGIN_POLL_MS)
      })
    }
    bLoginPollRef.current = setTimeout(tick, BLOGIN_POLL_MS)
  }

  // ── 异步启动：POST 只负责「开始」，进度靠 GET .../browser-login/status 轮讯 ──
  // 用户实测：原先 POST 同步跑完才返回，点完得干等十几秒才有反应。
  var bStatusRef = React.useRef(null)
  var bStatusStartRef = React.useRef(0)
  var BALANCE_SYNC_MS = 2000
  var BALANCE_SYNC_MAX_MS = 40000

  function stopBStatusPoll() {
    if (bStatusRef.current) {
      clearTimeout(bStatusRef.current)
      bStatusRef.current = null
    }
  }

  function findProviderInState(body) {
    var inner = body && body.state ? body.state : body
    var list = inner && Array.isArray(inner.providers) ? inner.providers : []
    for (var i = 0; i < list.length; i += 1) if (list[i] && list[i].id === providerId) return list[i]
    return null
  }

  /** 登录成功后余额是后端异步采集的：这里盯着 state，直到余额变化或超时 */
  function startBalanceSync(baselineBalance) {
    // 交给模块级轮询：窗格关掉（组件卸载）也继续跑，直到拿到余额变化或满 40 秒
    stopMonitorBalanceSync(providerId)
    setBLoginMsg('已导入，正在同步余额…')
    var fresh = findProviderInState(ctx && ctx.state ? ctx.state : null)
    monitorBalanceSync(providerId, ctx, {
      balance: baselineBalance,
      at: String((fresh && fresh.balanceCheckedAt) || (provider && provider.balanceCheckedAt) || ''),
      status: String((provider && provider.tokenStatus) || ''),
    }, function (text, fresh) {
      setBLoginMsg(text)
      // 表单已经收起（用户看不到状态行了）：余额到了补一条轻提示，只这一条
      if (formCollapsedRef.current && fresh && typeof ctx.notify === 'function' && /余额已同步/.test(text)) {
        ctx.notify((provider && provider.name ? provider.name : '站点') + ' 余额已同步：' + monitorMoneyShort(fresh.quotaRemaining))
      }
    })
  }

  /** 轮询后台登录进度：started/running → 等待 → 最终态；期间取消按钮仍可用 */
  function startBStatusPoll(baselineBalance) {
    stopBStatusPoll()
    bStatusStartRef.current = Date.now()
    function tick() {
      bStatusRef.current = null
      fetchJson('providers/' + encodeURIComponent(providerId) + '/browser-login/status', { timeoutMs: 8000 }).then(function (res) {
        if (!res || !res.ok) {
          // 老网关没有这个端点（404）：退回旧行为——直接等那次 POST 的结果
          bStatusRef.current = null
          return
        }
        var body = (res.body && res.body.summary) || res.body || {}
        var st = body.browserLoginStatus || body
        var phase = String(st.phase || 'idle')
        var result = st.result || null
        var finalPhase = result ? String(result.phase || '') : ''
        if (phase === 'starting' || phase === 'running' || phase === 'idle') {
          if (phase === 'idle' && Date.now() - bStatusStartRef.current > 15000) {
            setBLoginPhase('failed')
            setBLoginMsg('后台登录没有起来（等 15 秒仍是 idle），可再点一次')
            return
          }
          setBLoginPhase('running')
          setBLoginMsg(phase === 'idle' ? '正在启动浏览器…' : '正在加载登录页…')
          bStatusRef.current = setTimeout(tick, 2000)
          return
        }
        // 后台流程已经结束：按最终结果分派
        handleBrowserLoginResult({ phase: finalPhase || phase, out: result || {} }, baselineBalance)
      }).catch(function () {
        bStatusRef.current = setTimeout(tick, 2000)
      })
    }
    bStatusRef.current = setTimeout(tick, 2000)
  }

  /** 成功后收起表单：用户要的是「登录成功就该收工」，留着框反而像没登上 */
  var formCollapsedRef = React.useRef(false)

  /**
   * 收工：刷新卡片 → 收起表单 → 一条轻提示 → 进余额同步。
   * 两条成功路径（POST 直接 captured / 轮询发现已 captured）**必须都走这里**——
   * 上一轮只在 POST 那条写了一遍，用户走「交人验证」时轮询成功没收框，框就一直留着。
   */
  function finishLoginSuccess(expiresAt) {
    if (typeof ctx.reload === 'function') ctx.reload()
    collapseLoginForm((provider && provider.name ? provider.name : '站点') + ' 登录成功，令牌已更新'
      + (expiresAt ? '（到期 ' + monitorStamp(expiresAt) + '）' : ''))
    startBalanceSync(String(provider && provider.quotaRemaining !== null && provider.quotaRemaining !== undefined ? provider.quotaRemaining : ''))
  }

  function collapseLoginForm(reason) {
    if (formCollapsedRef.current) return
    formCollapsedRef.current = true
    if (typeof ctx.togglePane === 'function') ctx.togglePane(providerId, 'login')
    if (reason && typeof ctx.notify === 'function') ctx.notify(reason)
  }

  /** 统一分派：同步 POST 的结果和 status 的 result 都走这里 */
  function handleBrowserLoginResult(payload, baselineBalance) {
    var phase = String((payload && payload.phase) || 'failed')
    var out = (payload && payload.out) || {}
    if (phase === 'captured') {
      stopBStatusPoll()
      stopBLoginPoll()
      setBLoginBusy(false)
      setBLoginPhase('captured')
      var exp = out.expiresAt || (out.chain && out.chain.expiresAt) || null
      setPass('')
      setBLoginMsg('已自动登录并导入' + (exp ? '（到期 ' + monitorStamp(exp) + '）' : '') + (out.chain && out.chain.method ? '；续期链：' + monitorRenewMethodLabel(out.chain.method) : '') + (out.closed === true ? '；后台浏览器已关闭' : ''))
      // 真的成功才收工：与轮询成功那条同一出口
      finishLoginSuccess(exp)
      return
    }
    if (phase === 'needs-manual') {
      setBLoginBusy(false)
      setBLoginPhase('needs-manual')
      var keepOpen = out.keepOpen === true
      var baseline = {
        expiresAt: (provider && provider.adminTokenExpiresAt) || '',
        status: (provider && provider.tokenStatus) || '',
        browserLoginAt: (provider && provider.browserLogin && provider.browserLogin.at) || '',
      }
      if (keepOpen) {
        stopBStatusPoll()
        setBLoginMsg('需要你动手过验证：窗口已经弹出来了，正在等你完成验证…')
        startBLoginPoll(baseline)
      } else {
        stopBStatusPoll()
        setBLoginMsg('浏览器没能自动过验证，请点旁边的「打开站点完成验证并自动导入」手动过一次')
      }
      return
    }
    if (phase === 'needs-credentials') {
      stopBStatusPoll()
      setBLoginBusy(false)
      setBLoginPhase('needs-credentials')
      setBLoginMsg('请先填账号密码（密码只在本机加密保存，不会发给别处）')
      return
    }
    if (phase === 'cancelled') {
      stopBStatusPoll()
      setBLoginBusy(false)
      setBLoginPhase('cancelled')
      setBLoginMsg('已取消（令牌没有改动）')
      return
    }
    if (phase === 'timeout') {
      stopBStatusPoll()
      setBLoginBusy(false)
      setBLoginPhase('timeout')
      setBLoginMsg('10 分钟内没检测到验证完成，窗口已关，可再点一次')
      return
    }
    stopBStatusPoll()
    setBLoginBusy(false)
    setBLoginPhase('failed')
    setBLoginMsg('自动登录失败：' + ((out.error || out.reason || out.detail) || '未知原因'))
  }

  /** 取消：先停表（否则轮询会把状态又刷回「正在等…」），再让后端关掉那个 Chrome */
  function cancelBrowserLoginRun() {
    if (cancelBusy) return
    stopBLoginPoll()
    stopBStatusPoll()
    stopMonitorBalanceSync(providerId)
    setCancelBusy(true)
    setBLoginMsg('正在取消…')
    fetchJson('write', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      timeoutMs: 20000,
      body: JSON.stringify({
        method: 'POST',
        path: '/api/providers/' + encodeURIComponent(providerId) + '/browser-login/cancel',
      }),
    }).then(function (res) {
      setCancelBusy(false)
      setBLoginBusy(false)
      if (res && res.ok) {
        setBLoginPhase('cancelled')
        setBLoginMsg('已取消（后台浏览器已关，令牌没动）')
        if (typeof ctx.reload === 'function') ctx.reload()
        return
      }
      if (res && res.status === 404) {
        // 其实早就结束了：照样落到明确文案，不许留在「正在取消…」
        setBLoginPhase('cancelled')
        setBLoginMsg('已经结束了（这个站现在没有在跑后台登录）')
        return
      }
      setBLoginPhase('cancelled')
      setBLoginMsg('取消失败：' + ((res && res.error) || '未知原因'))
    }).catch(function (error) {
      setCancelBusy(false)
      setBLoginBusy(false)
      setBLoginPhase('cancelled')
      setBLoginMsg('取消失败：' + (error && error.message ? error.message : String(error || '未知错误')))
    })
  }

  /** 空账号/空密码且库里没存过 → 提示并拦下（不发请求，免得白转一圈还没法停） */
  function blockBrowserLoginWithoutCredentials() {
    var typedUser = String(user || '').trim()
    var typedPass = String(pass || '')
    var hasStoredCred = Boolean(provider && provider.hasLoginCred === true)
    // 库里有密码的话，打开窗格时框里已经填好了；所以这里只剩「真的什么都没有」才拦
    if (typedPass || hasStoredCred) return false
    setBLoginPhase('needs-credentials')
    setBLoginMsg('先在账号密码区填一次（账号 + 密码），不然会白转一圈')
    return true
  }

  function doBrowserLogin() {
    if (bLoginBusy) return
    if (blockBrowserLoginWithoutCredentials()) return
    stopBLoginPoll()
    stopBStatusPoll()
    setBLoginBusy(true)
    setBLoginPhase('running')
    // 点完立刻有反馈：后端现在是「异步启动」，POST 只负责开始，进度靠 status 轮询
    setBLoginMsg('正在启动浏览器…')
    var baseline = {
      expiresAt: (provider && provider.adminTokenExpiresAt) || '',
      status: (provider && provider.tokenStatus) || '',
      browserLoginAt: (provider && provider.browserLogin && provider.browserLogin.at) || '',
    }
    var baselineBalance = String(provider && provider.quotaRemaining !== null && provider.quotaRemaining !== undefined ? provider.quotaRemaining : '')
    fetchJson('write', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      timeoutMs: 30000,
      body: JSON.stringify({
        method: 'POST',
        path: '/api/providers/' + encodeURIComponent(providerId) + '/browser-login',
        payload: monitorBrowserLoginPayload(user, pass),
      }),
    }).then(function (res) {
      var body = (res && res.body) || {}
      var out = (body.summary && body.summary.browserLogin) || body || {}
      var phase = out.phase || (res && res.ok ? '' : 'failed')
      if (res && res.status === 404) {
        setBLoginBusy(false)
        setBLoginPhase('failed')
        setBLoginMsg('升级网关后可用（当前网关还没有 browser-login 接口）')
        return
      }
      if (res && res.ok && (phase === 'starting' || !phase)) {
        // 异步模式：后台起来了，转去轮询进度
        setBLoginMsg('正在启动浏览器…')
        startBStatusPoll(baselineBalance)
        return
      }
      if (!res || !res.ok) {
        setBLoginBusy(false)
        setBLoginPhase('failed')
        setBLoginMsg('自动登录失败：' + ((out.error || out.reason) || (res && res.error) || '未知原因'))
        return
      }
      // 老网关（同步返回最终 phase）：直接分派
      handleBrowserLoginResult({ phase: phase, out: out }, baselineBalance)
    }).catch(function (error) {
      setBLoginBusy(false)
      setBLoginPhase('failed')
      setBLoginMsg('自动登录失败：' + (error && error.message ? error.message : String(error || '未知错误')))
    })
  }

  function startCapture() {
    if (captureBusy) return
    stopBLoginPoll()
    setCaptureBusy(true)
    setCapturePhase('waiting')
    captureRef.current = monitorCaptureLogin(providerId, ctx, function (phase, text) {
      setCapturePhase(phase)
      setCaptureMsg(text)
      if (phase !== 'waiting') setCaptureBusy(false)
    }, provider && provider.adminTokenExpiresAt)
  }

  /** 登录成功：立刻跑一次续期链，让档位/到期跟着变（不然要等下一轮调度）。 */
  function afterLoginSuccess() {
    if (typeof ctx.reload === 'function') ctx.reload()
    writeOp('POST', '/api/providers/' + encodeURIComponent(providerId) + '/renew-chain', {}).then(function () {
      if (typeof ctx.reload === 'function') ctx.reload()
    }).catch(function () {})
  }

  function submit() {
    if (busy) return
    var hasSaved = Boolean(provider && provider.hasLoginCred)
    if (!user.trim() && !pass && !hasSaved) {
      setErr('请先填账号密码')
      return
    }
    setBusy(true)
    setErr('')
    function attempt(confirmUnknown) {
      // 站点慢/不响应时不能让按钮永远停在「登录中」：20 秒没有结果就当超时失败
      var timer = null
      var loginBody = monitorBrowserLoginPayload(user, pass)
      if (confirmUnknown) loginBody.confirmUnknown = true
      var request = writeOp('POST', '/api/providers/' + encodeURIComponent(providerId) + '/login', loginBody)
      var timeout = new Promise(function (resolve) {
        timer = setTimeout(function () {
          resolve({ ok: false, error: '请求超时：20 秒没有响应（站点慢或不可达）。若稍后其实成功了，刷新面板即可看到；没成功请重试，或改用「导入登录响应」' })
        }, 20000)
      })
      return Promise.race([request, timeout]).then(function (res) {
        // 无论先到的是请求还是超时，都清掉计时器，别让它继续挂着
        if (timer) { clearTimeout(timer); timer = null }
        return res
      }, function (error) {
        if (timer) { clearTimeout(timer); timer = null }
        throw error
      })
    }
    function finish(res) {
      setBusy(false)
      if (res && res.ok) {
        var lr = (res.summary && res.summary.loginResult) || {}
        var label = lr.via === 'sub2api' ? 'Sub2API' : lr.via === 'oneapi' ? 'OneAPI/NewAPI' : String(lr.via || lr.kind || '未知系别')
        ctx.notify('登录成功 · 识别为 ' + label + '，正在跑一次续期链')
        setPass('')
        afterLoginSuccess()
      } else {
        setErr('登录失败：' + errText(res && res.error))
      }
    }
    function fail(error) {
      // 无论抛错/超时/取消，按钮都要恢复可点，错误要看得见
      setBusy(false)
      setErr('登录失败：' + errText(error))
    }
    attempt(false).then(function (res) {
      var errObj = res && res.error && typeof res.error === 'object' ? res.error : null
      if (res && !res.ok && res.status === 409 && errObj && errObj.needConfirm) {
        if (window.confirm(String(errObj.message || '识别不出站点系别。继续会向站点发送一次试探登录，继续吗？'))) {
          attempt(true).then(finish).catch(fail)
        } else {
          setBusy(false)
          setErr('已取消：没有向站点发送登录试探。')
        }
        return
      }
      finish(res)
    }).catch(fail)
  }

  /** 导入登录响应：整段 JSON（含 access_token / refresh_token）交给后端解析校验。 */
  function doImportSession() {
    if (importBusy) return
    var text = String(sessText || '').trim()
    if (!text) {
      setImportErr('把浏览器里 /api/v1/auth/login 的 Response 整段粘进来')
      return
    }
    setImportBusy(true)
    setImportErr('')
    writeOp('POST', '/api/providers/' + encodeURIComponent(providerId) + '/import-session', { session: text }).then(function (res) {
      setImportBusy(false)
      if (res && res.ok) {
        ctx.notify('已导入登录响应：令牌与 refresh 已更新，开始自动续期')
        setSessText('')
        afterLoginSuccess()
      } else {
        setImportErr('导入失败：' + errText(res && res.error))
      }
    }).catch(function (error) {
      setImportBusy(false)
      setImportErr('导入失败：' + errText(error))
    })
  }

  /** 长期令牌（one-api / new-api 的 /api/user/token）：会替换旧管理令牌，先确认。 */
  function doLongLived() {
    if (longBusy) return
    var ask = typeof window !== 'undefined' && window.confirm ? window.confirm : null
    if (ask && !ask('生成长期令牌会让该账号旧的管理令牌失效，正在用旧令牌的客户端要换新的。继续？')) {
      setLongErr('已取消：没有生成新令牌。')
      return
    }
    setLongBusy(true)
    setLongErr('')
    writeOp('POST', '/api/providers/' + encodeURIComponent(providerId) + '/long-lived-token', { confirmReplace: true }).then(function (res) {
      setLongBusy(false)
      if (res && res.ok) {
        ctx.notify('长期令牌已生成并写入本站')
        afterLoginSuccess()
      } else {
        setLongErr('生成失败：' + errText(res && res.error))
      }
    }).catch(function (error) {
      setLongBusy(false)
      setLongErr('生成失败：' + errText(error))
    })
  }

  // 折叠区状态：详情弹窗的三个入口要能直达对应区块（账号 / 导入 / 长期令牌）
  var importOpenPair = React.useState(props.tab === 'import')
  var importOpen = importOpenPair[0]
  var setImportOpen = importOpenPair[1]
  var longOpenPair = React.useState(props.tab === 'long')
  var longOpen = longOpenPair[0]
  var setLongOpen = longOpenPair[1]
  React.useEffect(function () {
    setImportOpen(props.tab === 'import')
    setLongOpen(props.tab === 'long')
  }, [props.tab])

  // ── 库里存的账号密码：打开窗格就取回来填上（用户：「库里有密码，就让它显示出来呀」）──
  // 单独接口读，不进 /api/state：状态是全局轮询的，不能每次都把明文密码带上。
  var userEditedPair = React.useState(false)
  var userEdited = userEditedPair[0]
  var setUserEdited = userEditedPair[1]
  var passEditedPair = React.useState(false)
  var passEdited = passEditedPair[0]
  var setPassEdited = passEditedPair[1]
  var credNotePair = React.useState('')
  var credNote = credNotePair[0]
  var setCredNote = credNotePair[1]
  React.useEffect(function () {
    var alive = { ok: true }
    setPassEdited(false)
    setUserEdited(false)
    setCredNote('')
    fetchJson('providers/' + encodeURIComponent(providerId) + '/login-credential', { timeoutMs: 8000 })
      .then(function (res) {
        if (!alive.ok || !res || !res.ok) return   // 404/未升级：安静退回旧行为，不弹错
        var body = (res.body && res.body.summary) || res.body || {}
        var cred = body.loginCredential || body
        var pwd = cred && typeof cred.password === 'string' ? cred.password : ''
        var usr = cred && typeof cred.user === 'string' ? cred.user : ''
        // 用户已经在改了就别覆盖他正在输的东西
        if (passEdited) return
        if (pwd) {
          setPass(pwd)
          setCredNote('已填入库里保存的密码；要换成新的就直接改这个框')
        } else if (cred && cred.error) {
          setCredNote('库里那份凭据解不开：' + cred.error)
        } else {
          setCredNote('库里还没存过密码：留空 = 沿用已保存的（现在没有）')
        }
        if (usr && !user && !userEdited) setUser(usr)
      })
      .catch(function () { /* 读不到就当没有，不影响手输 */ })
    return function () { alive.ok = false }
  }, [providerId])

  // ── 验证码类型：可以让 AI 探，也可以由人一次标好，标好就不再探 ──
  // 用户原话：「人类第一次登录之后就知道这个网站什么类型了，就不用去手动探了，我直接标好」
  var KIND_OPTIONS = [
    { value: '', label: '自动探测（默认）' },
    { value: 'none', label: '没有验证码' },
    { value: 'turnstile', label: '等待即可自动过（Turnstile）' },
    { value: 'image', label: '图片 / 点选验证（需要人过）' },
    { value: 'slider', label: '滑块 / 拼图（需要人过）' },
    { value: 'altcha', label: 'ALTCHA 计算（可自算）' },
  ]
  var MANUAL_KINDS = ['image', 'slider', 'altcha']
  function kindLabel(value) {
    for (var i = 0; i < KIND_OPTIONS.length; i += 1) if (KIND_OPTIONS[i].value === String(value || '')) return KIND_OPTIONS[i].label
    return String(value || '')
  }
  var kindPair = React.useState(String((provider && provider.captchaKind) || ''))
  var captchaKind = kindPair[0]
  var setCaptchaKind = kindPair[1]
  var kindBusyPair = React.useState(false)
  var kindBusy = kindBusyPair[0]
  var setKindBusy = kindBusyPair[1]
  var kindMsgPair = React.useState('')
  var kindMsg = kindMsgPair[0]
  var setKindMsg = kindMsgPair[1]
  // 面板刷新后以后端为准（别把用户改过的值锁在本地状态里）
  React.useEffect(function () {
    setCaptchaKind(String((provider && provider.captchaKind) || ''))
  }, [provider && provider.captchaKind])
  var isManualKind = MANUAL_KINDS.indexOf(captchaKind) >= 0

  /** 改选即存：成功以后端为准刷新，失败把下拉恢复原值并显示后端原文 */
  function saveCaptchaKind(next) {
    if (kindBusy) return
    var prev = captchaKind
    setCaptchaKind(next)
    setKindBusy(true)
    setKindMsg('')
    writeOp('PATCH', '/api/providers/' + encodeURIComponent(providerId), { captchaKind: next || null }).then(function (res) {
      setKindBusy(false)
      if (res && res.ok) {
        setKindMsg('已标注为：' + kindLabel(next) + '，后台登录不再探测')
        if (typeof ctx.reload === 'function') ctx.reload()
        return
      }
      setCaptchaKind(prev)
      setKindMsg('保存失败：' + ((res && res.error) || '未知原因'))
    }).catch(function (error) {
      setKindBusy(false)
      setCaptchaKind(prev)
      setKindMsg('保存失败：' + (error && error.message ? error.message : String(error || '未知错误')))
    })
  }

  // ── 最常用：账号密码（放最上面）──
  var accountBlock = h('div', null,
    h('div', { className: 'inline-form' },
      h('input', {
        type: 'text',
        placeholder: '站点后台账号（邮箱或用户名）',
        value: user,
        disabled: busy,
        onChange: function (event) { setUserEdited(true); setUser(event.target.value) },
        onKeyDown: function (event) { if (event.key === 'Enter') submit() },
      }),
      h('input', {
        type: 'password',
        placeholder: (provider && provider.hasLoginCred) ? '已保存的密码（已填好，可直接登录）' : '密码',
        value: pass,
        disabled: busy,
        onChange: function (event) { setPassEdited(true); setPass(event.target.value) },
        onKeyDown: function (event) { if (event.key === 'Enter') submit() },
      }),
      h('button', { type: 'button', className: 'primary', disabled: busy, onClick: submit }, busy ? '登录中…' : '登录并启用续期')),
    credNote ? h('p', { className: 'hint', style: { margin: '4px 0 0', color: 'var(--muted)' } }, credNote) : null,
    err ? h('p', { className: 'hint', style: { color: 'var(--danger)' } }, err) : null,
    h('p', { className: 'hint', style: { margin: '4px 0 0' } }, '用站点后台账号密码（不是 API Key）；登录后自动续期。'))

  // ── 验证码类型选择器：一行，不占大块 ──
  var kindBlock = h('div', { className: 'captcha-kind-row', style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', margin: '4px 0 0' } },
    h('label', { className: 'hint', style: { margin: 0, display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
      '验证码类型',
      h('select', {
        value: captchaKind,
        disabled: kindBusy,
        title: '标好之后后台登录不再探测验证码类型；标成「需要人过」的，点「自动登录」会直接打开窗口把账号密码填好等你',
        onChange: function (event) { saveCaptchaKind(event.target.value) },
      }, KIND_OPTIONS.map(function (opt) { return h('option', { value: opt.value, key: opt.value }, opt.label) }))),
    h('span', { className: 'hint', style: { margin: 0, color: kindMsg && kindMsg.indexOf('保存失败') === 0 ? 'var(--danger)' : 'var(--muted)' } },
      kindMsg || (isManualKind
        ? '已标注需要人过：点「自动登录」会直接开窗口、填好账号密码等你'
        : '标注后后台登录不再探测验证码类型')))

  // 运行中 / 等验证中都要有可点的取消（用户实测：没有任何取消方式）
  var cancelBusyPair = React.useState(false)
  var cancelBusy = cancelBusyPair[0]
  var setCancelBusy = cancelBusyPair[1]
  var cancelable = bLoginBusy || bLoginPhase === 'running' || bLoginPhase === 'needs-manual'

  // ── 次常用：需要人过验证时的一条捷径（一行，不占大块）──
  var captureBlock = h('div', { className: 'capture-row' },
    h('button', {
      type: 'button',
      className: 'primary',
      disabled: bLoginBusy,
      title: isManualKind
        ? '已标注需要人工验证：点它会直接打开窗口等你过验证'
        : '后台起一个看不到的 Chrome 自动登录：Turnstile 由浏览器自己过，读到令牌就导入并跑续期链（最多等 120 秒）',
      onClick: doBrowserLogin,
    }, bLoginBusy ? '后台浏览器登录中…' : '自动登录（后台浏览器）'),
    h('button', {
      type: 'button',
      className: 'ghost' + (bLoginPhase === 'needs-manual' ? ' is-highlight' : ''),
      disabled: captureBusy,
      title: '用系统浏览器打开该站登录页；你在里面完成人机验证后，这里每 2 秒读一次 Chrome 登录态，读到有效令牌就自动导入',
      onClick: startCapture,
    }, captureBusy ? '等待你在浏览器完成验证…' : '打开站点完成验证并自动导入'),
    cancelable
      ? h('button', {
        type: 'button',
        className: 'ghost',
        disabled: cancelBusy,
        title: '关掉那个后台 Chrome 并停止等待（不会改动任何令牌）',
        onClick: cancelBrowserLoginRun,
      }, cancelBusy ? '取消中…' : '取消')
      : null,
    h('span', { className: 'hint', style: { margin: 0, flex: '1 1 240px' } },
      captureMsg || (capturePhase === 'captured' ? '' : '已经登录着？直接点它，会读当前登录态。')),
    capturePhase === 'timeout' || capturePhase === 'captured'
      ? h('span', { className: 'hint', style: { margin: 0, color: capturePhase === 'captured' ? 'var(--accent)' : 'var(--danger)' } }, captureMsg)
      : null)

  var browserLoginMsg = bLoginMsg
    ? h('p', { className: 'hint', style: { margin: '4px 0 0', color: bLoginPhase === 'captured' ? 'var(--accent)' : bLoginPhase === 'running' ? 'var(--muted)' : 'var(--danger)' } }, bLoginMsg)
    : null

  // ── 少见：导入登录响应 / 长期令牌，默认收起 ──
  var importDetails = h('details', { className: 'login-more', open: importOpen, onToggle: function (event) { setImportOpen(event.target.open) } },
    h('summary', null, '导入登录响应（可选）'),
    h('div', { className: 'login-more-body' },
      h('p', { className: 'hint', style: { margin: '0 0 8px' } }, 'F12 → Network → auth/login 的 Response，整段粘贴；含 refresh_token 才能长期自动续。'),
      h('textarea', {
        className: 'diagnose-text',
        rows: 2,
        style: { maxWidth: '420px' },
        placeholder: '{ "access_token": "...", "refresh_token": "..." }',
        value: sessText,
        disabled: importBusy,
        onChange: function (event) { setSessText(event.target.value) },
      }),
      importErr ? h('p', { className: 'hint', style: { color: 'var(--danger)' } }, importErr) : null,
      h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } },
        h('button', { type: 'button', className: 'primary', disabled: importBusy, onClick: doImportSession }, importBusy ? '导入中…' : '验证并导入'),
        h('span', { className: 'hint', style: { margin: 0 } }, '导入后立刻校验一次'))))

  var longDetails = h('details', { className: 'login-more', open: longOpen, onToggle: function (event) { setLongOpen(event.target.open) } },
    h('summary', null, '长期令牌（one-api / new-api）'),
    h('div', { className: 'login-more-body' },
      h('p', { className: 'hint', style: { margin: '0 0 8px' } }, '生成会让该账号旧管理令牌失效；正在用旧令牌的客户端要换新的。'),
      longErr ? h('p', { className: 'hint', style: { color: 'var(--danger)' } }, longErr) : null,
      h('button', { type: 'button', className: 'primary', disabled: longBusy, onClick: doLongLived }, longBusy ? '生成中…' : '生成长期令牌并写入')))

  // 顺序按「常用在上、少见收起」：账号密码 → 验证捷径 → 两个折叠区
  return h('div', { className: 'prov-detail', 'data-pane': 'login' },
    accountBlock,
    kindBlock,
    captureBlock,
    browserLoginMsg,
    h('div', { className: 'login-more-wrap' }, importDetails, longDetails))
}

// ── 主视图 ────────────────────────────────────────────────────

function MonitorView(props) {
  var api = (props && props.api) || {}
  var env = (props && props.state) || null
  var state = pickState(props || {}) || {}
  var providers = Array.isArray(state.providers) ? state.providers : []
  var routing = Array.isArray(state.routing) ? state.routing : []
  var ranking = Array.isArray(state.siteRanking) ? state.siteRanking : []
  var offers = Array.isArray(state.offers) ? state.offers : []
  var settings = state.settings || {}
  var fx = monitorFx(settings)

  var queryPair = React.useState('')
  var query = queryPair[0]
  var setQuery = queryPair[1]
  var pagePair = React.useState(1)
  var page = pagePair[0]
  var setPage = pagePair[1]
  var addPair = React.useState(false)
  var showAdd = addPair[0]
  var setShowAdd = addPair[1]
  var panePair = React.useState({})
  var panes = panePair[0]
  var setPanes = panePair[1]
  // 登录窗格里的三个分区：账号密码 / 导入登录响应 / 长期令牌（详情弹窗的入口要能直达）
  var loginTabPair = React.useState({})
  var loginTab = loginTabPair[0]
  var setLoginTab = loginTabPair[1]
  var groupPair = React.useState({})
  var groupOpen = groupPair[0]
  var setGroupOpen = groupPair[1]
  var busyPair = React.useState('')
  var busy = busyPair[0]
  var setBusy = busyPair[1]
  // 通知中心「去验证」：按 provider 记当前阶段（waiting/captured/timeout）
  var verifyPhasePair = React.useState({})
  var verifyPhase = verifyPhasePair[0]
  var setVerifyPhase = verifyPhasePair[1]
  var verifyRefs = React.useRef({})
  React.useEffect(function () {
    return function () {
      Object.keys(verifyRefs.current || {}).forEach(function (pid) {
        var handle = verifyRefs.current[pid]
        if (handle && typeof handle.cancel === 'function') handle.cancel()
      })
      verifyRefs.current = {}
    }
  }, [])
  function runVerify(providerId) {
    if (!providerId || verifyRefs.current[providerId]) return
    setVerifyPhase(function (prev) {
      var next = Object.assign({}, prev)
      next[providerId] = 'waiting'
      return next
    })
    verifyRefs.current[providerId] = monitorCaptureLogin(providerId, { reload: reload }, function (phase) {
      setVerifyPhase(function (prev) {
        var next = Object.assign({}, prev)
        next[providerId] = phase
        return next
      })
      if (phase !== 'waiting') delete verifyRefs.current[providerId]
    })
  }
  var noticePair = React.useState(null)
  var notice = noticePair[0]
  var setNotice = noticePair[1]
  var formPair = React.useState(function () { return monitorSyncForm(settings) })
  var syncForm = formPair[0]
  var setSyncForm = formPair[1]

  // 监控数据（宿主 GET /api/manage-api/monitor → daemon /api/monitor）
  var daysPair = React.useState(7)
  var days = daysPair[0]
  var setDays = daysPair[1]
  var dataPair = React.useState(null)
  var monitorData = dataPair[0]
  var setMonitorData = dataPair[1]
  var loadingPair = React.useState(true)
  var loading = loadingPair[0]
  var setLoading = loadingPair[1]
  var errorPair = React.useState('')
  var loadError = errorPair[0]
  var setLoadError = errorPair[1]
  var tickPair = React.useState(0)
  var reloadTick = tickPair[0]
  var setReloadTick = tickPair[1]


  React.useEffect(function () {
    setSyncForm(monitorSyncForm(settings))
  }, [settings.monitorIntervalMinutes, settings.balanceWarnUsd, settings.defaultUnitPrice])

  // 拉监控数据：切天数或点完「立即同步 / 全部已读」都会重跑（alive 防止旧请求盖掉新结果）
  React.useEffect(function () {
    var alive = true
    setLoading(true)
    setLoadError('')
    fetchJson('monitor?days=' + days).then(function (res) {
      if (!alive) return
      var body = res && res.body
      if (!res || !res.ok || !body || body.ok === false || !body.data) {
        setLoading(false)
        setLoadError((body && body.error) || (res && res.error) || ('HTTP ' + ((res && res.status) || '?')))
        return
      }
      setMonitorData(body.data)
      setLoading(false)
    }).catch(function (error) {
      if (!alive) return
      setLoading(false)
      setLoadError((error && error.message) || String(error))
    })
    return function () { alive = false }
  }, [days, reloadTick])

  var views = React.useMemo(function () { return monitorBuildViews(state) }, [state])
  var alerts = React.useMemo(function () { return monitorBuildAlerts(state, views) }, [state, views])
  var warnCny = monitorNum(settings.balanceWarnCny)
  var warnUsd = monitorNum(settings.balanceWarnUsd)
  var limit = warnCny !== null ? warnCny : warnUsd !== null ? warnUsd * fx : null

  function reload() {
    try {
      if (api && typeof api.reload === 'function') api.reload()
    } catch (e) {
      /* 刷新失败不影响已经提示的结果 */
    }
  }

  function notify(text) {
    setNotice({ tone: 'warn', text: text })
  }

  /** 统一的写操作包装：跑之前置忙、跑完给结果并刷新快照。 */
  function run(key, okText, fn) {
    if (busy) return
    setBusy(key)
    setNotice(null)
    Promise.resolve().then(fn).then(function (res) {
      setBusy('')
      if (res && res.ok === false) setNotice({ tone: 'warn', text: '失败：' + (res.error || 'HTTP ' + res.status) })
      else setNotice({ tone: 'ok', text: okText || '完成' })
      reload()
    }).catch(function (error) {
      setBusy('')
      setNotice({ tone: 'warn', text: '失败：' + ((error && error.message) || String(error)) })
    })
  }

  function togglePane(id, name) {
    var next = Object.assign({}, panes)
    next[id] = panes[id] === name ? '' : name
    setPanes(next)
  }

  /** 站点排序：在全量站点序列里与相邻位对调，一次 POST 整份顺序。 */
  function moveProvider(id, delta) {
    var ids = providers.map(function (p) { return p.id })
    var index = ids.indexOf(id)
    var target = index + delta
    if (index === -1 || target < 0 || target >= ids.length) return
    var tmp = ids[index]
    ids[index] = ids[target]
    ids[target] = tmp
    run('order:' + id, '站点顺序已保存', function () {
      return writeOp('POST', '/api/providers/reorder', { ids: ids })
    })
  }

  function toggleGroups(id) {
    var next = Object.assign({}, groupOpen)
    next[id] = !groupOpen[id]
    setGroupOpen(next)
  }

  function saveSettings() {
    var payload = {}
    var iv = monitorNum(syncForm.interval)
    var wn = monitorNum(syncForm.warn)
    var pr = monitorNum(syncForm.price)
    if (iv !== null && iv > 0) payload.monitorIntervalMinutes = iv
    if (wn !== null && wn >= 0) payload.balanceWarnUsd = wn
    if (pr !== null && pr > 0) payload.defaultUnitPrice = pr
    if (Object.keys(payload).length === 0) {
      notify('同步设置三项都空着，没东西可保存')
      return
    }
    run('settings', '同步设置已保存', function () { return writeOp('PATCH', '/api/settings', payload) })
  }

  // KPI：站点 / 24 小时变动 / 未读告警（全部来自 monitor 数据）。
  // 总金额与真实花费卡已按用户要求移到概览页（2026-11-02），本页只留采集与运营状态。
  var mkpi = (monitorData && monitorData.kpi) || {}
  var withBalance = monitorNum(mkpi.withBalance)
  var providerCount = monitorNum(mkpi.providerCount)
  var rateChanges = monitorNum(mkpi.rateChanges24h)
  var unreadAlerts = monitorNum(mkpi.unreadAlerts)

  var kpi = h('div', { className: 'stats monitor-kpi' },
    monitorKpiCard('kpi-sites', {
      k: '站点',
      v: (withBalance === null ? 0 : withBalance) + '/' + (providerCount === null ? providers.length : providerCount),
      sub: '有余额数据',
      ic: 'servers', tint: 'tint-muted',
      hint: '已读到余额的站点数 / 站点总数（来自 daemon 的余额快照）',
    }),
    monitorKpiCard('kpi-change', {
      k: '24 小时变动',
      v: rateChanges === null ? 0 : rateChanges,
      sub: '倍率 / 价格',
      ic: 'swap', tint: 'tint-muted',
      hint: '最近 24 小时里检测到的分组倍率或模型价格变动条数',
    }),
    monitorKpiCard('kpi-alert', {
      k: '未读告警',
      v: unreadAlerts === null ? 0 : unreadAlerts,
      sub: '上次同步 ' + (monitorAgo(mkpi.lastRunAt) || '还没同步过'),
      ic: 'alert', tint: (unreadAlerts || 0) > 0 ? 'tint-warn' : 'tint-muted',
      hint: '余额低于阈值、倍率变动、同步失败等未读告警数',
    }))

  /** 「立即同步」：让 daemon 现采一轮（会真的去站点拉余额与账单），成功后重拉监控数据。 */
  function collectNow() {
    if (busy) return
    setBusy('collect')
    setNotice(null)
    writeOp('POST', '/api/monitor/collect', { days: days }).then(function (res) {
      setBusy('')
      if (!res || res.ok === false) {
        setNotice({ tone: 'warn', text: '同步失败：' + ((res && (res.error || ('HTTP ' + res.status))) || '未知错误') })
        return
      }
      setNotice({ tone: 'ok', text: '已同步一轮站点余额与账单' })
      setReloadTick(function (n) { return n + 1 })
      reload()
    }).catch(function (error) {
      setBusy('')
      setNotice({ tone: 'warn', text: '同步失败：' + ((error && error.message) || String(error)) })
    })
  }

  /** 全部已读：daemon 侧 POST /api/monitor/alerts/read。 */
  function readAlerts() {
    if (busy) return
    setBusy('alerts')
    setNotice(null)
    writeOp('POST', '/api/monitor/alerts/read', {}).then(function (res) {
      setBusy('')
      if (!res || res.ok === false) {
        setNotice({ tone: 'warn', text: '标记已读失败：' + ((res && (res.error || ('HTTP ' + res.status))) || '未知错误') })
        return
      }
      setNotice({ tone: 'ok', text: '告警已全部标记为已读' })
      setReloadTick(function (n) { return n + 1 })
    }).catch(function (error) {
      setBusy('')
      setNotice({ tone: 'warn', text: '标记已读失败：' + ((error && error.message) || String(error)) })
    })
  }

  /** 监控数据读取失败后的重试（不动 /api/state 快照）。 */
  function retryMonitor() {
    setLoadError('')
    setReloadTick(function (n) { return n + 1 })
  }

  // 站点区：搜索 + 分页（每页 9 张，和网页版一致）
  var matched = React.useMemo(function () {
    var q = String(query || '').trim().toLowerCase()
    if (!q) return views
    return views.filter(function (v) {
      var p = v.provider || {}
      return String(p.name || '').toLowerCase().indexOf(q) >= 0 ||
        String(p.baseUrl || '').toLowerCase().indexOf(q) >= 0 ||
        String(p.siteUrl || '').toLowerCase().indexOf(q) >= 0
    })
  }, [views, query])

  var pageCount = Math.max(1, Math.ceil(matched.length / MONITOR_PAGE_SIZE))
  var safePage = Math.min(Math.max(1, page), pageCount)
  var from = matched.length ? (safePage - 1) * MONITOR_PAGE_SIZE + 1 : 0
  var to = Math.min(safePage * MONITOR_PAGE_SIZE, matched.length)
  var pageRows = matched.slice((safePage - 1) * MONITOR_PAGE_SIZE, safePage * MONITOR_PAGE_SIZE)

  var ctx = {
    busy: busy, panes: panes, groupOpen: groupOpen, limit: limit,
    run: run, notify: notify, togglePane: togglePane, toggleGroups: toggleGroups,
    reload: reload, offers: offers, moveProvider: moveProvider,
    loginTab: loginTab,
    openLogin: function (id, tab) {
      var nextPanes = Object.assign({}, panes)
      nextPanes[id] = 'login'
      setPanes(nextPanes)
      var nextTabs = Object.assign({}, loginTab)
      nextTabs[id] = tab || 'account'
      setLoginTab(nextTabs)
    },
  }

  var syncNumber = function (key, placeholder, title) {
    return h('input', {
      key: key, type: 'number', placeholder: placeholder, title: title, value: syncForm[key],
      onChange: function (e) {
        var next = Object.assign({}, syncForm)
        next[key] = e.target.value
        setSyncForm(next)
      },
    })
  }

  var syncPanel = h('div', { className: 'sync-panel' },
    syncNumber('interval', '间隔', '同步间隔（分钟）'),
    syncNumber('warn', '阈值', '告警阈值（美元）'),
    syncNumber('price', '汇率', '默认充值汇率：1 个站点货币单位值多少人民币'),
    h('button', { type: 'button', className: 'primary tiny', disabled: busy === 'settings', onClick: saveSettings }, '保存'))

  var sitesHead = providers.length ? h('div', { className: 'sites-head' },
    h('div', { className: 'sites-title-block' },
      h('h3', null, '站点余额与分组'),
      h('span', { className: 'hint' }, '分组倍率来自站点公布的可用渠道')),
    h('p', { className: 'hint token-summary' }, (function () {
      var sum = monitorTokenSummary(providers)
      // 快到期且不能自动续的站：在区块顶部直接点名，别等人逐个翻卡片
      var urgent = (providers || []).filter(function (item) {
        var d = item && item.tokenDeadline
        return d && d.level === 'urgent' && d.mustReloginBy
      }).map(function (item) { return item.name || item.id }).filter(Boolean)
      if (urgent.length) {
        return '长期验证：' + sum.silent + ' 完全自动 / ' + sum.background + ' 后台静默 / ' + sum.assisted + ' 需人工辅助 / ' + sum.manual + ' 需手动（共 ' + sum.total + ' 个站）'
          + ' ⚠️ ' + urgent.join('、') + ' 的令牌 24 小时内到期且无法自动续期，请在这些日期前到 Chrome 重新登录'
      }
      return '长期验证：' + sum.silent + ' 完全自动 / ' + sum.background + ' 后台静默 / ' + sum.assisted + ' 需人工辅助 / ' + sum.manual + ' 需手动（共 ' + sum.total + ' 个站）'
    })()),
    h('div', { className: 'sites-bar' },
      h('input', {
        id: 'site-search', type: 'search', placeholder: '搜索站点名或地址', value: query,
        onChange: function (e) { setQuery(e.target.value); setPage(1) },
      }),
      h('span', { className: 'site-pager' },
        h('span', { className: 'hint range' }, '显示 ' + from + '-' + to + '，共 ' + matched.length + ' 个'),
        h('button', { type: 'button', className: 'ghost tiny', disabled: safePage <= 1, onClick: function () { setPage(safePage - 1) } }, '上一页'),
        h('span', { className: 'hint' }, safePage + ' / ' + pageCount),
        h('button', { type: 'button', className: 'ghost tiny', disabled: safePage >= pageCount, onClick: function () { setPage(safePage + 1) } }, '下一页')),
      h('span', { className: 'grow' }),
      syncPanel,
      h('div', { className: 'sites-actions' },
        h('button', {
          type: 'button', disabled: busy === 'collect',
          title: '让 daemon 现采一轮余额与站点账单（要几秒到几十秒）',
          onClick: collectNow,
        }, Icon('refresh', { size: 14 }), '立即同步'),
        h('button', { type: 'button', className: 'primary', onClick: function () { setShowAdd(true) } },
          Icon('plus', { size: 14 }), '新增站点')))) : null

  var siteCards = h('div', { className: 'site-cards' }, pageRows.length
    ? pageRows.map(function (v) { return monitorSiteCard(v, ctx) })
    : h('div', { className: 'empty small' }, h('p', null, '没有匹配的站点。')))

  var addSiteBtn = h('button', { type: 'button', className: 'primary', onClick: function () { setShowAdd(true) } },
    Icon('plus', { size: 14 }), '新增站点')

  var sitesSection = providers.length
    ? h('div', { className: 'sites-section' }, h('div', { className: 'monitor-sites' }, sitesHead, siteCards))
    : h('div', { className: 'sites-section' }, h(Empty, {
        title: '还没有站点',
        desc: '先添加一个中转站，填上它的地址和一个 Key，就能拉取模型列表开始对比价格。',
        action: addSiteBtn,
      }))

  var noticeBar = notice ? h('div', { className: 'notice' + (notice.tone === 'warn' ? ' danger' : '') },
    h('span', { className: 'name' }, notice.tone === 'warn' ? '操作失败' : '操作完成'),
    h('span', { className: 'grow' }),
    h('span', { className: 'desc' }, notice.text)) : null

  var offlineBar = env && env.ok === false ? h('div', { className: 'notice danger' },
    h('span', { className: 'name' }, '读不到 daemon 状态'),
    h('span', { className: 'grow' }),
    h('span', { className: 'desc' }, '宿主路由没有返回快照，先确认 ManageAPI daemon 起起来了。')) : null

  // 首次加载 / 拉失败：整页只给 loading 或重试入口（和网页版一致），站点卡等数据就绪后再出
  if (!monitorData) {
    if (loading) {
      return h('section', { className: 'view wide' },
        h('div', { className: 'empty' },
          h('h3', null, '正在读取监控数据…'),
          h('p', null, '第一次打开会现采一轮，稍等一下。')))
    }
    return h('section', { className: 'view wide' },
      h('div', { className: 'empty' },
        h('h3', null, '监控数据读取失败'),
        h('p', null, loadError || '宿主没有返回监控数据，先确认 ManageAPI daemon 起起来了。'),
        h('button', { type: 'button', className: 'primary', onClick: retryMonitor }, '重试')))
  }

  // 已经有数据、但后台重拉失败：只在顶部提示，不清空页面
  var staleBar = loadError ? h('div', { className: 'notice danger' },
    h('span', { className: 'name' }, '监控数据没有刷新'),
    h('span', { className: 'grow' }),
    h('span', { className: 'desc' }, loadError),
    h('button', { type: 'button', className: 'ghost tiny', onClick: retryMonitor }, '重试')) : null

  return h('section', { className: 'view wide' },
    offlineBar,
    staleBar,
    noticeBar,
    kpi,
    // 余额概览 / 实时流量两卡已按用户要求移到概览页（2026-11-02），本页不再渲染
    sitesSection,
    showAdd ? h(MonitorAddProvider, {
      onDone: function () {
        setShowAdd(false)
        setNotice({ tone: 'ok', text: '站点已添加' })
        reload()
      },
      onCancel: function () { setShowAdd(false) },
    }) : null,
    h('div', { className: 'monitor-cols monitor-cols--feed' },
      h(MonitorAlertsCard, {
        monitorAlerts: Array.isArray(monitorData.alerts) ? monitorData.alerts : null,
        alerts: alerts,
        unread: unreadAlerts,
        busy: busy,
        onRead: readAlerts,
        verifyNotices: Array.isArray(state.verifyNotices) ? state.verifyNotices : [],
        verifyBusy: (function () {
          var ids = Object.keys(verifyPhase).filter(function (id) { return verifyPhase[id] === 'waiting' })
          return ids.length ? ids[0] : ''
        })(),
        onVerify: runVerify,
      }),
      h(MonitorAnnouncementsCard, {
        announcements: Array.isArray(monitorData.announcements) ? monitorData.announcements : [],
        busy: busy,
        onReadAll: function () {
          ctx.run('announce-read', '公告已全部标为已读', function () {
            return writeOp('POST', '/api/monitor/announcements/read', {})
          })
        },
      })),
    h('div', { className: 'monitor-cols monitor-cols--feed' },
      h(MonitorRankingCard, { ranking: ranking, probeTotal: state.probeTotal })),
    h(MonitorRoutingTable, { routing: routing }))
}
