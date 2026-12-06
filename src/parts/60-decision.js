// ── 智能决策页：移植 web/app.js renderDecision()（2171-2281）──────────
// 与网页版一致：↑↓ 手动排序 / 「恢复自动」走 PUT /api/decisions/:model/order
// （P3.2 起在写代理白名单里），只在「可路由」的候选之间调换，保存后重拉全量快照。
// decisions 只在全量 state 里（GET state?full=1），轻量快照没有，所以要自己取。

function decisionBlockedLabel(blocked) {
  var labels = {
    quota: '额度不足',
    budget: '单次预算超限',
    'rate-limit': '限流中',
    'model-missing': '模型不可用',
  }
  var label = (blocked && labels[blocked.kind]) || '暂时不可用'
  return label + ' · 冷却中'
}

/** 与网页版 decisionState() 同序同文案：tooSlow → 放行标记 → blocked → 状态机。 */
function decisionStatus(candidate) {
  if (!candidate) return { label: '未探测', cls: '' }
  if (candidate.tooSlow) return { label: '太慢', cls: 'warn' }
  var passed = candidate.routable && candidate.probeOk === false
  function tag(label, cls) {
    return { label: passed ? label + ' · 已放行' : label, cls: passed ? 'warn' : cls }
  }
  if (candidate.blocked) return tag(decisionBlockedLabel(candidate.blocked), 'warn')
  if (candidate.status === 'stale') return tag('评分过期', 'warn')
  if (candidate.status === 'degraded') return tag('结果可疑', 'warn')
  if (candidate.status === 'unstable') return tag('不稳定', 'danger')
  if (candidate.status === 'inconclusive') return tag('证据不足', '')
  if (candidate.status === 'unknown') return tag('未探测', '')
  return { label: '可用', cls: 'ok' }
}

/**
 * 原因小字：`未探测` 与 `证据不足` 服务端给的是同一句「没有可信样本」，
 * 但「没跑过探测」和「跑了但样本太少」是两件事，放进同一句话会互相误导。
 * 这两种状态由面板按状态分开说，其余状态仍用服务端更具体的原因。
 */
function decisionReasonText(candidate) {
  if (!candidate) return ''
  if (candidate.status === 'unknown') return '还没跑过探测，没有证据'
  if (candidate.status === 'inconclusive') return '探测样本太少，暂时不算数'
  return candidate.statusReason || ''
}

function decisionPriceText(cny, settings) {
  if (typeof pricingPriceText === 'function') return pricingPriceText(cny, settings)
  return fmtMoney(cny)
}

/**
 * 跨站对比（原比价页的核心信息并进这一页）：
 * 同一模型的所有候选里，谁最便宜、价差多大。口径跟决策页一致——只看有价格的候选，
 * 忽略名单里的模型根本不在 decisions 里（服务端已排除），所以这里不需要再过一遍。
 */
function decisionCheapest(candidates) {
  var best = null
  ;(candidates || []).forEach(function (c) {
    if (!c || c.price === null || c.price === undefined || !isFinite(Number(c.price))) return
    if (best === null || Number(c.price) < Number(best.price)) best = c
  })
  return best
}

/** 同模型最贵 ÷ 最便宜 - 1，百分比取整；不足两条有价候选时返回 null。 */
function decisionSpread(candidates) {
  var prices = (candidates || [])
    .filter(function (c) { return c && c.price !== null && c.price !== undefined && isFinite(Number(c.price)) })
    .map(function (c) { return Number(c.price) })
  if (prices.length < 2) return null
  var min = Math.min.apply(null, prices)
  var max = Math.max.apply(null, prices)
  if (!(min > 0)) return null
  var pct = Math.round(((max - min) / min) * 100)
  return pct > 0 ? pct : null
}

/** 基准价口径角标（服务端 baseBasis：峰 / 谷 / 自定）。自定用中性灰，不抢眼。 */
function decisionBasisChip(candidate) {
  var basis = candidate && candidate.baseBasis
  if (!basis || !basis.kind || basis.kind === 'none') return null
  var label = basis.kind === 'peak' ? '峰' : basis.kind === 'offpeak' ? '谷' : basis.kind === 'custom' ? '自定' : ''
  if (!label) return null
  var official = basis.official || {}
  var title = basis.kind === 'custom'
    ? '基准价口径：与官方峰价（' + (official.in === undefined ? '—' : official.in) + '/' + (official.out === undefined ? '—' : official.out) + '）和谷价都不一致，是按自己的基准标的。倍率不可横向比较。'
    : '基准价口径：' + (basis.kind === 'peak' ? '与官方峰价' : '与官方谷价') + '一致（±3%）。同样实际单价，拿峰价当基准的站倍率天然只有拿谷价的一半。'
  return h('sup', { className: 'base-chip ' + basis.kind, title: title }, label)
}

/** 行内改价：两个数字框 + 保存/取消，保存走 PATCH /api/offers/:id（与网页版同一契约）。 */
function decisionPriceEditor(candidate, ctx) {
  var offer = (ctx.offersById && ctx.offersById[candidate.offerId]) || {}
  function num(text) {
    var raw = String(text === null || text === undefined ? '' : text).trim()
    if (raw === '') return null
    var n = Number(raw)
    return isFinite(n) ? n : null
  }
  var busy = ctx.busy !== ''
  return h(
    'span',
    { className: 'dec-price-edit', onClick: function (event) { event.stopPropagation() } },
    h('input', {
      type: 'number', step: '0.001', placeholder: '输入', disabled: busy,
      defaultValue: offer.inPrice === null || offer.inPrice === undefined ? '' : String(offer.inPrice),
      title: '输入单价（' + (offer.currency || 'USD') + '/百万 token）',
      onKeyDown: function (event) { if (event.key === 'Enter') event.target.blur() },
      onBlur: function (event) { ctx.setPendingPrice({ inPrice: num(event.target.value) }) },
    }),
    h('input', {
      type: 'number', step: '0.001', placeholder: '输出', disabled: busy,
      defaultValue: offer.outPrice === null || offer.outPrice === undefined ? '' : String(offer.outPrice),
      title: '输出单价（' + (offer.currency || 'USD') + '/百万 token）',
      onKeyDown: function (event) { if (event.key === 'Enter') event.target.blur() },
      onBlur: function (event) { ctx.setPendingPrice({ outPrice: num(event.target.value) }) },
    }),
    h('button', { type: 'button', className: 'primary tiny', disabled: busy, onClick: function () { ctx.savePrice(candidate, ctx.getPendingPrice()) } }, '保存'),
    h('button', { type: 'button', className: 'ghost tiny', disabled: busy, onClick: function () { ctx.setPriceEdit('') } }, '取消'),
  )
}

function decisionRow(candidate, index, decision, ctx) {
  var cheapest = decisionCheapest(decision.candidates)
  var badge = decisionStatus(candidate)
  var isChosen = candidate.offerId === decision.chosenOfferId
  var busy = ctx.busy !== '' && ctx.busy !== decision.modelKey
  var arrows = candidate.routable
    ? [
        h(
          'button',
          {
            key: 'up',
            type: 'button',
            className: 'ghost tiny',
            disabled: busy,
            title: '上移（只在可路由的候选之间调换，手动顺序优先于自动排序）',
            onClick: function () {
              ctx.move(decision, candidate.offerId, 'up')
            },
          },
          '↑',
        ),
        h(
          'button',
          {
            key: 'down',
            type: 'button',
            className: 'ghost tiny',
            disabled: busy,
            title: '下移（只在可路由的候选之间调换，手动顺序优先于自动排序）',
            onClick: function () {
              ctx.move(decision, candidate.offerId, 'down')
            },
          },
          '↓',
        ),
      ]
    : null
  var showUpstream = candidate.upstreamName && candidate.upstreamName !== decision.modelKey
  // 展示用分组名：别名优先，但下面所有键（pricingGroupChipClass / 决策）仍用原件 candidate.group
  var candidateGroupAlias = groupAliasAt(groupAliasIndex(ctx.offers), candidate.providerId, candidate.group)
  var qualitySub =
    candidate.confidence && candidate.confidence !== 'high'
      ? h('div', { className: 'sub' }, fmtInt(candidate.samples) + ' 样本')
      : null

  return h(
    'tr',
    { key: candidate.offerId || 'c' + index, className: isChosen ? 'cheapest' : undefined },
    h('td', { style: { whiteSpace: 'nowrap' } }, arrows),
    h('td', { className: 'num', style: { color: 'var(--faint)' } }, index + 1),
    h(
      'td',
      null,
      candidate.providerName || '—',
      isChosen ? h('span', { key: 'chosen', className: 'badge ok' }, '当前') : null,
      showUpstream ? h('div', { className: 'sub mono' }, candidate.upstreamName) : null,
    ),
    h(
      'td',
      null,
      candidate.group
        ? h(GroupChip, {
            key: 'g',
            className: 'badge ' + (typeof pricingGroupChipClass === 'function' ? pricingGroupChipClass(ctx.freeMap, candidate.providerId, candidate.group) : ''),
            providerId: candidate.providerId,
            group: candidate.group,
            alias: candidateGroupAlias,
            ctx: ctx,
          })
        : h('span', { style: { color: 'var(--faint)' } }, '默认'),
    ),
    h(
      'td',
      { className: 'num' },
      ctx.priceEdit === candidate.offerId
        ? decisionPriceEditor(candidate, ctx)
        : [
            h('span', { key: 'p' }, candidate.price === null || candidate.price === undefined ? '—' : decisionPriceText(candidate.price, ctx.settings)),
            decisionBasisChip(candidate),
            cheapest && cheapest.offerId === candidate.offerId
              ? h('span', { key: 'c', className: 'badge', title: '同一模型里标价最低的一条' }, '最便宜')
              : null,
            h(
              'button',
              {
                key: 'e',
                type: 'button',
                className: 'ghost tiny dec-price-btn',
                title: '改这一条的输入/输出单价（站点币种），保存即写 PATCH /api/offers/:id',
                onClick: function (event) {
                  event.stopPropagation()
                  if (ctx.resetPendingPrice) ctx.resetPendingPrice()
                  if (ctx.setPriceEdit) ctx.setPriceEdit(candidate.offerId)
                },
              },
              '改价',
            ),
          ],
    ),
    h(
      'td',
      { className: 'num' },
      candidate.quality === null || candidate.quality === undefined ? '—' : Number(candidate.quality).toFixed(2),
      qualitySub,
    ),
    h(
      'td',
      { className: 'num' },
      candidate.effective === null || candidate.effective === undefined ? '—' : decisionPriceText(candidate.effective, ctx.settings),
    ),
    h('td', { className: 'num' }, candidate.ttftMs === null || candidate.ttftMs === undefined ? '—' : candidate.ttftMs + 'ms'),
    h(
      'td',
      null,
      h('span', { className: 'badge ' + badge.cls }, badge.label),
      decisionReasonText(candidate) ? h('div', { className: 'sub' }, decisionReasonText(candidate)) : null,
    ),
  )
}

/** 毫秒 → 人话：<1000 用 ms，≥1000 用 s（一位小数）。没有数就空串（调用方决定写「未测」）。 */
function decisionMsText(value) {
  if (value === null || value === undefined || value === '') return ''
  var ms = Number(value)
  if (!Number.isFinite(ms) || ms < 0) return ''
  return ms < 1000 ? Math.round(ms) + 'ms' : (ms / 1000).toFixed(1) + 's'
}

/** 数量 → 人话：<1万写原数，≥1万用「万」（一位小数，整万不带 .0）。 */
function decisionTokensText(value) {
  if (value === null || value === undefined || value === '') return ''
  var num = Number(value)
  if (!Number.isFinite(num) || num < 0) return ''
  if (num >= 10000) {
    var w = num / 10000
    return (w >= 100 ? String(Math.round(w)) : w.toFixed(1).replace(/\.0$/, '')) + '万'
  }
  return String(Math.round(num))
}

/**
 * 次行文案：`首字 1.2s · 生成 5.3s · 今日 3.4万 token · 比第 2 名便宜 38%`。
 * 缺数据不编：没速度写「未测」；没用量、只有一个供给时那两段整段不写。
 */
function decisionSublineText(parts) {
  var src = parts || {}
  var out = []
  out.push('首字 ' + (src.ttftMs === null || src.ttftMs === undefined ? '未测' : (decisionMsText(src.ttftMs) || '未测')))
  var gen = decisionMsText(src.genMs)
  if (gen) out.push('生成 ' + gen)
  if (src.tokens !== null && src.tokens !== undefined) out.push('今日 ' + decisionTokensText(src.tokens) + ' token')
  if (src.deltaPct !== null && src.deltaPct !== undefined && Number.isFinite(Number(src.deltaPct))) {
    out.push('比第 2 名便宜 ' + Math.round(Number(src.deltaPct)) + '%')
  }
  return out.join(' · ')
}

/**
 * 结论优先的单行：一行一个模型，四样东西，不换行。
 * 站点（分组做 chip）/ 价格 / 有效成本 / 状态徽章 + 一行原因。
 * 复用网页版那套 simple-row 样式（主题里已有），不新造视觉。
 */
function decisionSummaryRow(decision, ctx, isCollapsed) {
  var candidates = Array.isArray(decision.candidates) ? decision.candidates : []
  var chosen = null
  for (var i = 0; i < candidates.length; i += 1) {
    if (candidates[i].offerId === decision.chosenOfferId) { chosen = candidates[i]; break }
  }
  var badge = chosen ? decisionStatus(chosen) : { cls: '', label: '无可用' }
  var cheapest = decisionCheapest(candidates)
  var spread = decisionSpread(candidates)
  // 没有选中项时，原因取自第一个候选：说清「为什么一个都用不上」，
  // 而不是笼统写「准入通过」（那会把不可用的行读成可用）。
  var reasonCandidate = chosen || (candidates.length ? candidates[0] : null)
  var panelKey = 'decision:' + decision.modelKey
  var chipClass = ''
  if (chosen && chosen.group && typeof pricingGroupChipClass === 'function') {
    chipClass = pricingGroupChipClass(ctx.freeMap, chosen.providerId, chosen.group)
  }
  var chosenGroupAlias = chosen && chosen.group
    ? groupAliasAt(groupAliasIndex(ctx.offers), chosen.providerId, chosen.group)
    : ''
  var reasonFull = decisionReasonText(reasonCandidate) || ''
  var reasonShort = reasonFull.length > 40 ? reasonFull.slice(0, 40) + '…' : reasonFull
  // 次行数据全部来自已有的 state（usage.byModel / candidate.ttftMs），**不新增任何请求**
  var usageRow = (ctx.usageByModel && ctx.usageByModel[decision.modelKey]) || null
  var ttftMs = chosen && chosen.ttftMs !== null && chosen.ttftMs !== undefined
    ? chosen.ttftMs
    : (usageRow && usageRow.avgTtftMs !== null && usageRow.avgTtftMs !== undefined ? usageRow.avgTtftMs : null)
  var genMs = usageRow && usageRow.avgLatencyMs && usageRow.avgTtftMs
    ? Math.max(0, Number(usageRow.avgLatencyMs) - Number(usageRow.avgTtftMs))
    : null
  var tokensToday = usageRow
    ? (usageRow.tokens !== undefined && usageRow.tokens !== null
      ? usageRow.tokens
      : (Number(usageRow.input) || 0) + (Number(usageRow.output) || 0) + (Number(usageRow.cached) || 0))
    : null
  var priceList = candidates
    .map(function (c) { return c && c.price !== null && c.price !== undefined ? Number(c.price) : null })
    .filter(function (v) { return v !== null && Number.isFinite(v) })
    .sort(function (a, b) { return a - b })
  var deltaPct = priceList.length >= 2 && priceList[0] > 0
    ? ((priceList[1] - priceList[0]) / priceList[1]) * 100
    : null
  var subline = decisionSublineText({ ttftMs: ttftMs, genMs: genMs, tokens: tokensToday, deltaPct: deltaPct })
  return h(
    'button',
    {
      type: 'button',
      className: 'simple-row' + (isCollapsed ? '' : ' open'),
      style: { flexWrap: 'wrap' },
      title: chosen ? '点一下展开这个模型的全部候选（质量/首字/排序分都在展开后）' : '这个模型当前没有可用供给',
      onClick: function () { ctx.toggle(panelKey) },
    },
    h('span', { className: 'simple-caret' }, isCollapsed ? '▸' : '▾'),
    h(
      'span',
      { className: 'simple-main' },
      h('span', { className: 'simple-model mono' }, decision.modelKey),
      h(
        'span',
        { className: 'simple-where' },
        chosen ? (chosen.providerName || '—') : '没有可用供给',
        chosen && chosen.group
          ? h(GroupChip, {
              key: 'g',
              className: 'badge ' + chipClass,
              providerId: chosen.providerId,
              group: chosen.group,
              alias: chosenGroupAlias,
              ctx: ctx,
            })
          : null,
      ),
    ),
    h('span', { className: 'simple-metric' }, h('i', null, '价格'), h('b', { className: 'num' }, chosen && chosen.price !== null && chosen.price !== undefined ? decisionPriceText(chosen.price, ctx.settings) : '—', decisionBasisChip(chosen))),
    h(
      'span',
      { className: 'simple-metric', title: cheapest ? '本模型最低标价：' + (cheapest.providerName || '—') + (cheapest.group ? ' · ' + cheapest.group : '') : '没有报价' },
      h('i', null, '最低'),
      h('b', { className: 'num' }, cheapest ? decisionPriceText(cheapest.price, ctx.settings) : '—'),
    ),
    spread === null ? null : h('span', { className: 'badge warn', title: '同一模型最贵与最便宜的标价差' }, '价差 ' + spread + '%'),
    h('span', { className: 'simple-metric' }, h('i', null, '有效成本'), h('b', { className: 'num' }, chosen && chosen.effective !== null && chosen.effective !== undefined ? decisionPriceText(chosen.effective, ctx.settings) : '—')),
    h(
      'span',
      { className: 'simple-status' },
      h('span', { className: 'badge ' + badge.cls }, badge.label),
      h('span', { className: 'simple-reason', title: reasonFull }, reasonShort || (chosen ? '准入通过' : '没有可用供给')),
    ),
    // 次行固定 16px、单行省略，title 放全文——不加列、不横向滚动
    h('span', {
      className: 'simple-sub cell-subline',
      style: { flex: '0 0 100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      title: subline,
    }, subline),
  )
}

function decisionPanel(decision, ctx) {
  var panelKey = 'decision:' + decision.modelKey
  // 结论优先：默认收起，只出那一行；用户点开才铺全部候选列
  var isCollapsed = ctx.collapse[panelKey] !== 'open'
  var candidates = Array.isArray(decision.candidates) ? decision.candidates : []
  var rows = candidates.map(function (candidate, index) {
    return decisionRow(candidate, index, decision, ctx)
  })
  return h(
    'div',
    { className: 'table-wrap', key: decision.modelKey },
    decisionSummaryRow(decision, ctx, isCollapsed),
    isCollapsed ? null : h(
      'div',
      { className: 'group-head' },
      h(
        'button',
        {
          type: 'button',
          className: 'ghost tiny',
          title: isCollapsed ? '展开' : '折叠',
          onClick: function () {
            ctx.toggle(panelKey)
          },
        },
        isCollapsed ? '▸' : '▾',
      ),
      h('span', { className: 'model mono' }, decision.modelKey),
      h('span', { className: 'spread' }, decision.chosenProviderName ? '当前选 ' + decision.chosenProviderName : '没有可用供给'),
      decision.manual
        ? h(
            'button',
            {
              type: 'button',
              className: 'ghost tiny',
              disabled: ctx.busy !== '',
              title: '清掉手动顺序，恢复「有效成本 = 价格 ÷ 质量」自动排序',
              onClick: function () {
                ctx.reset(decision, [], '已恢复自动排序')
              },
            },
            '恢复自动',
          )
        : null,
    ),
    isCollapsed
      ? null
      : h(
          'table',
          null,
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', { style: { width: '66px' } }),
              h('th', { className: 'num' }, '#'),
              h('th', null, '站点'),
              h('th', null, '分组'),
              h('th', { className: 'num' }, '价格'),
              h('th', { className: 'num' }, '质量'),
              h('th', { className: 'num' }, '有效成本'),
              h('th', { className: 'num' }, '首字'),
              h('th', null, '状态'),
            ),
          ),
          h('tbody', null, rows),
        ),
  )
}

function DecisionUntrustedSwitch(props) {
  var settings = props.settings
  var saving = props.saving
  var checked = props.checked
  return h(
    'div',
    { className: 'switch-row', style: { marginBottom: '12px' } },
    h(
      'label',
      { className: 'switch', title: saving ? '正在保存…' : '写入 PATCH /api/settings 的 allowUntrusted' },
      h('input', {
        type: 'checkbox',
        checked: checked,
        disabled: saving,
        onChange: function (event) {
          props.onChange(event.target.checked)
        },
      }),
      h('span', { className: 'switch-track' }, h('span', { className: 'switch-knob' })),
      h(
        'span',
        { className: 'switch-text' },
        h('b', null, '放行可疑供给'),
        h('span', null, '探针判定可疑（指纹不符 / 输出截断 / 用量虚报 / 评分过期）的站，也按有效成本正常参与选站'),
      ),
    ),
    checked
      ? h(
          'div',
          { className: 'alert', style: { marginTop: '10px', background: 'var(--warn-soft)', borderColor: 'var(--warn-border)' } },
          h(
            'div',
            null,
            h('div', { className: 'name' }, '已放行：可疑的站会正常参与选站'),
            h(
              'div',
              { className: 'desc' },
              '它们仍然按「价格 ÷ 质量」排序——质量差一半，成本就翻倍，只有便宜到足够多才会被选中。首字上限仍然独立生效。如果你更在意输出是否可信，把这个开关关掉。',
            ),
          ),
        )
      : null,
  )
}

function DecisionView(props) {
  var api = props.api || {}
  var state = pickState({ state: api.state }) || {}
  var settings = state.settings || {}
  var providers = Array.isArray(state.providers) ? state.providers : []
  var offers = Array.isArray(state.offers) ? state.offers : []
  var embedded = Array.isArray(state.decisions) ? state.decisions : null
  var at = api.state && api.state.at

  var searchPair = React.useState('')
  var search = searchPair[0]
  var setSearch = searchPair[1]
  var collapsePair = React.useState({})
  var collapse = collapsePair[0]
  var setCollapse = collapsePair[1]
  var fetchedPair = React.useState(null)
  var fetched = fetchedPair[0]
  var setFetched = fetchedPair[1]
  var loadingPair = React.useState(false)
  var loading = loadingPair[0]
  var setLoading = loadingPair[1]
  var loadErrorPair = React.useState('')
  var loadError = loadErrorPair[0]
  var setLoadError = loadErrorPair[1]
  var savingPair = React.useState(false)
  var saving = savingPair[0]
  var setSaving = savingPair[1]
  var saveErrorPair = React.useState('')
  var saveError = saveErrorPair[0]
  var setSaveError = saveErrorPair[1]
  var pendingPair = React.useState(null)
  var pending = pendingPair[0]
  var setPending = pendingPair[1]
  // 「忽略模型」从原比价页挪到这里：决策页只列未忽略的模型，入口必须跟它在一起
  var ignoredOpenPair = React.useState(false)
  var ignoredOpen = ignoredOpenPair[0]
  var setIgnoredOpen = ignoredOpenPair[1]
  // 行内改价：比价页删掉后，per-offer 的输入/输出价编辑搬到这里
  var priceEditPair = React.useState('')
  var priceEdit = priceEditPair[0]
  var setPriceEdit = priceEditPair[1]

  var mountedRef = React.useRef(true)
  var lastFetchRef = React.useRef(0)
  var stampRef = React.useRef('')
  var stamp = String(at === undefined || at === null ? '' : at)

  React.useEffect(function () {
    mountedRef.current = true
    return function () {
      mountedRef.current = false
    }
  }, [])

  var loadDecisions = React.useCallback(
    function (force) {
      if (embedded) return
      var now = Date.now()
      if (!force) {
        if (stamp && stampRef.current === stamp && lastFetchRef.current) return
        if (lastFetchRef.current && now - lastFetchRef.current < 60000) return
      }
      setLoading(true)
      setLoadError('')
      fetchJson('state?full=1').then(function (res) {
        if (!mountedRef.current) return
        setLoading(false)
        if (!res || !res.ok) {
          setLoadError((res && res.error) || '读取全量快照失败')
          return
        }
        var body = res.body || {}
        var inner = body.state || body
        var list = inner && Array.isArray(inner.decisions) ? inner.decisions : []
        lastFetchRef.current = Date.now()
        stampRef.current = stamp
        setFetched(list)
      })
    },
    [embedded, stamp],
  )

  React.useEffect(
    function () {
      if (embedded) return
      if (!providers.length) return
      loadDecisions(false)
    },
    [embedded, providers.length, loadDecisions],
  )

  var decisions = embedded || fetched || []
  var freeMap = React.useMemo(
    function () {
      return typeof pricingGroupFreeMap === 'function' ? pricingGroupFreeMap(offers) : {}
    },
    [offers],
  )
  // 结论优先档默认收起：只有显式标 'open' 才展开，所以 toggle 在 open / 无值之间切
  var toggle = React.useCallback(function (key) {
    setCollapse(function (prev) {
      var next = Object.assign({}, prev)
      if (next[key] === 'open') delete next[key]
      else next[key] = 'open'
      return next
    })
  }, [])

  var visible = React.useMemo(
    function () {
      var text = String(search || '').trim().toLowerCase()
      if (!text) return decisions
      return decisions.filter(function (decision) {
        return String(decision.modelKey || '').toLowerCase().indexOf(text) >= 0
      })
    },
    [decisions, search],
  )

  var busyPair = React.useState('')
  var busy = busyPair[0]
  var setBusy = busyPair[1]
  var msgPair = React.useState(null)
  var msg = msgPair[0]
  var setMsg = msgPair[1]

  function saveOrder(decision, order, okText) {
    if (busy) return
    setBusy(decision.modelKey)
    setMsg(null)
    writeOp('PUT', '/api/decisions/' + encodeURIComponent(decision.modelKey) + '/order', { order: order }).then(
      function (res) {
        setBusy('')
        if (res && res.ok) {
          setMsg({ kind: 'ok', text: okText || '排序已保存' })
          loadDecisions(true)
        } else {
          var err = res && res.error
          var text = err && typeof err === 'object' && err.message ? err.message : String(err || '未知错误')
          setMsg({ kind: 'err', text: '排序保存失败：' + text })
        }
      },
    )
  }

  /** 与网页版 move-up/move-down 同逻辑：只在「可路由」的候选之间调换。 */
  function moveCandidate(decision, offerId, direction) {
    var ids = (decision.candidates || [])
      .filter(function (c) {
        return c.routable
      })
      .map(function (c) {
        return c.offerId
      })
    var index = ids.indexOf(offerId)
    var target = direction === 'up' ? index - 1 : index + 1
    if (index === -1 || target < 0 || target >= ids.length) return
    var tmp = ids[index]
    ids[index] = ids[target]
    ids[target] = tmp
    saveOrder(decision, ids)
  }

  var offersById = React.useMemo(
    function () {
      var map = {}
      offers.forEach(function (offer) { if (offer && offer.id) map[offer.id] = offer })
      return map
    },
    [offers],
  )

  var pendingPriceRef = React.useRef({})
  function savePrice(candidate, patch) {
    if (busy) return
    var body = {}
    if (Object.prototype.hasOwnProperty.call(patch || {}, 'inPrice')) body.inPrice = patch.inPrice
    if (Object.prototype.hasOwnProperty.call(patch || {}, 'outPrice')) body.outPrice = patch.outPrice
    if (!Object.keys(body).length) {
      setMsg({ kind: 'err', text: '没有要保存的价格（先改一下输入/输出再点保存）' })
      return
    }
    setBusy(candidate.offerId)
    setMsg(null)
    writeOp('PATCH', '/api/offers/' + encodeURIComponent(candidate.offerId), body).then(function (res) {
      setBusy('')
      if (res && res.ok) {
        setPriceEdit('')
        pendingPriceRef.current = {}
        setMsg({ kind: 'ok', text: '「' + (candidate.providerName || '这一条') + '」的价格已保存' })
        loadDecisions(true)
        if (api.reload) api.reload()
      } else {
        var err = res && res.error
        var text = err && typeof err === 'object' && err.message ? err.message : String(err || '未知错误')
        setMsg({ kind: 'err', text: '改价失败：' + text })
      }
    })
  }

  var ctx = React.useMemo(
    function () {
      return {
        settings: settings, collapse: collapse, toggle: toggle, freeMap: freeMap, busy: busy,
        // 模型维度的今日用量与延迟：只读 state 里已有的一份，绝不为某一行单独发请求
        usageByModel: (state.usage && state.usage.byModel) || {},
        move: moveCandidate, reset: saveOrder,
        // 分组别名要按 providerId+原始 group 查（决策行里只有这两把钥匙），所以整份 offers 进 ctx
        offers: offers,
        notify: function (text) { setMsg({ kind: 'ok', text: text }) },
        offersById: offersById, priceEdit: priceEdit, setPriceEdit: setPriceEdit, savePrice: savePrice,
        setPendingPrice: function (patch) { pendingPriceRef.current = Object.assign({}, pendingPriceRef.current || {}, patch || {}) },
        getPendingPrice: function () { return pendingPriceRef.current || {} },
        resetPendingPrice: function () { pendingPriceRef.current = {} },
      }
    },
    [settings, collapse, toggle, freeMap, busy, offers, offersById, priceEdit],
  )

  var panels = React.useMemo(
    function () {
      return visible.map(function (decision) {
        return decisionPanel(decision, ctx)
      })
    },
    [visible, ctx],
  )

  var allowUntrusted = pending === null ? Boolean(settings.allowUntrusted) : Boolean(pending)

  function saveAllowUntrusted(next) {
    setPending(next)
    setSaving(true)
    setSaveError('')
    writeOp('PATCH', '/api/settings', { allowUntrusted: next }).then(function (res) {
      setSaving(false)
      if (!res || !res.ok) {
        setPending(null)
        setSaveError((res && (res.error || res.message)) || '保存失败')
        return
      }
      if (api.reload) {
        Promise.resolve(api.reload()).then(
          function () {
            setPending(null)
          },
          function () {
            setPending(null)
          },
        )
      } else {
        setPending(null)
      }
    })
  }

  if (!providers.length) {
    return h(
      'section',
      { className: 'view wide' },
      h(
        'div',
        { className: 'empty' },
        h('h3', null, '还没有站点'),
        h('p', null, '先添加站点并同步模型，这里会显示路由怎么选。'),
        h(
          'button',
          {
            className: 'primary',
            type: 'button',
            onClick: function () {
              if (props.onGoTab) props.onGoTab('monitor')
            },
          },
          Icon('plus', { size: 14 }),
          '新增站点',
        ),
      ),
    )
  }

  if (!decisions.length) {
    return h(
      'section',
      { className: 'view wide' },
      loading
        ? h('p', { className: 'hint' }, '正在读取全量快照（决策需要 GET state?full=1）…')
        : loadError
          ? h(
              'div',
              { className: 'alert' },
              h(
                'div',
                { className: 'grow' },
                h('div', { className: 'name' }, '读不到决策数据'),
                h('div', { className: 'desc' }, loadError),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'ghost tiny',
                  onClick: function () {
                    loadDecisions(true)
                  },
                },
                Icon('refresh', { size: 14 }),
                '重试',
              ),
            )
          : h(
              'div',
              { className: 'empty' },
              h('h3', null, '还没有可决策的模型'),
              h('p', null, '先在「站点」页给模型填上价格。'),
            ),
    )
  }

  return h(
    'section',
    { className: 'view wide' },
    h(
      'div',
      { className: 'toolbar' },
      h('input', {
        id: 'decision-search',
        className: 'search',
        type: 'search',
        placeholder: '搜索模型名…',
        value: search,
        onChange: function (event) {
          setSearch(event.target.value)
        },
      }),
      h('span', { className: 'hint', style: { margin: 0 } }, visible.length + ' / ' + decisions.length + ' 个模型'),
      h('span', { className: 'grow' }),
      h(
        'button',
        {
          type: 'button',
          className: 'with-icon',
          disabled: loading,
          title: '决策数据来自全量快照（GET state?full=1），大概 400KB，点了才重新取',
          onClick: function () {
            loadDecisions(true)
          },
        },
        Icon('refresh', { size: 14 }),
        loading ? '读取中…' : '刷新决策',
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'with-icon',
          title: '只影响本面板显示：勾掉的模型不进这个决策列表（网关仍按它自己的忽略名单路由）',
          onClick: function () {
            setIgnoredOpen(true)
          },
        },
        Icon('eye-off', { size: 14 }),
        '忽略模型' + (panelIgnoreList(settings).length ? ' ' + panelIgnoreList(settings).length : ''),
      ),
    ),
    loadError
      ? h(
          'div',
          { className: 'alert' },
          h('div', { className: 'grow' }, h('div', { className: 'name' }, '决策没刷新成功'), h('div', { className: 'desc' }, loadError)),
        )
      : null,
    msg
      ? h(
          'p',
          { className: 'msg-line ' + (msg.kind === 'err' ? 'is-err' : 'is-ok'), role: msg.kind === 'err' ? 'alert' : 'status' },
          msg.text,
        )
      : null,
    h(DecisionUntrustedSwitch, {
      settings: settings,
      loading: loading,
      saving: saving,
      checked: allowUntrusted,
      onChange: saveAllowUntrusted,
    }),
    saveError
      ? h(
          'div',
          { className: 'alert danger' },
          h('div', { className: 'grow' }, h('div', { className: 'name' }, '保存失败'), h('div', { className: 'desc' }, saveError)),
        )
      : null,
    ignoredOpen
      ? h(IgnoredModelsModal, {
          state: props.state || api.state || { state: state },
          api: api,
          onClose: function () {
            setIgnoredOpen(false)
            loadDecisions(true)
          },
        })
      : null,
    h('p', { className: 'hint' }, '跨站对比并进了这一页：每个模型一行显示当前选中的站、价格与有效成本，展开能看到各站的报价、最便宜的一条和价差。'),
    h(
      'p',
      { className: 'hint' },
      '注意：',
      h('b', null, '同一个模型在不同站的状态是各自独立的'),
      '（A 站健康、B 站掉包很正常），所以这里按「站 × 模型」逐条评估，状态下方会写明具体原因。',
    ),
    h(ModelCapsEditor),
    panels,
  )
}

// ── 模型能力编辑区（手动覆盖：上下文 / 最大输出 / 图片 / 推理档位）──────
//
// 为什么在这里：DSH 的模型编辑页只给 llm-pi-ai / llm-deepseek 两个命名空间渲染
// 可编辑字段（ProviderEditor.tsx:162-165），我们的命名空间落到 unknown，只有一行
// 提示。所以「能手动改」只能由我们自己的面板提供：读写 daemon 的
// `GET /api/model-capabilities` 与 `PATCH /api/settings {modelOverrides}`，
// 优先级 override > 官方目录 > 站点自报，改完立即生效、不用重启。
//
// 只影响「模型能力声明」，不碰路由与计费。
function modelCapsSourceLabel(source) {
  if (source === 'override') return '覆盖中'
  if (source === 'catalog') return '来自目录'
  if (source === 'site') return '来自站点'
  return '未知'
}

function ModelCapsEditor() {
  var openPair = React.useState(false)
  var open = openPair[0]
  var setOpen = openPair[1]
  var dataPair = React.useState(null)
  var data = dataPair[0]
  var setData = dataPair[1]
  var statusPair = React.useState('')
  var status = statusPair[0]
  var setStatus = statusPair[1]

  function load() {
    setStatus('读取中…')
    fetchJson('model-capabilities').then(function (res) {
      if (!res || !res.ok) {
        setStatus('读取失败：' + ((res && res.error) || '未知原因'))
        return
      }
      setData(res.body || { models: [], overrides: {} })
      setStatus('')
    })
  }

  function toggle() {
    var next = !open
    setOpen(next)
    if (next && !data) load()
  }

  function rowOf(ev) {
    return ev.currentTarget.closest('.mc-row')
  }

  function readRow(row) {
    var entry = {}
    var ctx = row.querySelector('[data-field="contextWindow"]').value.trim()
    if (ctx) {
      var n = Number(ctx)
      if (!isFinite(n) || n <= 0 || Math.floor(n) !== n) throw new Error('上下文必须是正整数')
      entry.contextWindow = n
    }
    var max = row.querySelector('[data-field="maxTokens"]').value.trim()
    if (max) {
      var m = Number(max)
      if (!isFinite(m) || m <= 0 || Math.floor(m) !== m) throw new Error('最大输出必须是正整数')
      entry.maxTokens = m
    }
    var image = Boolean(row.querySelector('[data-field="image"]').checked)
    entry.inputModalities = image ? ['text', 'image'] : ['text']
    if (row.querySelector('[data-field="noReasoning"]').checked) entry.reasoningEfforts = []
    else {
      var text = row.querySelector('[data-field="efforts"]').value.trim()
      if (text) {
        entry.reasoningEfforts = text.split(',').map(function (s) { return s.trim() }).filter(Boolean)
      }
    }
    return entry
  }

  function saveOne(ev, clear) {
    var row = rowOf(ev)
    var id = row.getAttribute('data-model')
    if (!id) return
    var next = Object.assign({}, (data && data.overrides) || {})
    try {
      if (clear) delete next[id]
      else next[id] = readRow(row)
    } catch (error) {
      setStatus('没保存：' + error.message)
      return
    }
    setStatus('保存中…')
    writeOp('PATCH', '/api/settings', { modelOverrides: next }).then(function (res) {
      if (!res || res.ok === false) {
        setStatus('保存失败：' + ((res && res.error) || '未知原因'))
        return
      }
      setStatus(clear ? '已清除覆盖，回落到目录值' : '已保存，立刻生效')
      load()
    })
  }

  var body = null
  if (open) {
    if (!data) body = h('p', { className: 'hint' }, status || '读取中…')
    else {
      var overrides = data.overrides || {}
      var models = data.models || []
      body = h(
        'div',
        null,
        h('p', { className: 'hint' }, '只影响「模型能力声明」（上下文 / 最大输出 / 图片 / 推理档位），不改路由与计费。留空 = 用官方目录的值；「清除覆盖」整条回落。'),
        status ? h('p', { className: 'hint' }, status) : null,
        models.length === 0
          ? h('p', { className: 'hint' }, '还没有模型清单')
          : models.map(function (m) {
              var ov = overrides[m.id] || {}
              var overridden = Object.keys(ov).length > 0
              var efforts = ov.reasoningEfforts !== undefined ? ov.reasoningEfforts : (m.reasoningEfforts || [])
              var imageOn = ov.inputModalities ? ov.inputModalities.indexOf('image') >= 0
                : Array.isArray(m.inputModalities) && m.inputModalities.indexOf('image') >= 0
              return h(
                'div',
                {
                  key: 'mc-' + m.id,
                  className: 'mc-row',
                  'data-model': m.id,
                  style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--border)' },
                },
                h('b', { style: { minWidth: '170px' } }, m.name || m.id),
                h('span', { className: 'badge' + (overridden ? ' ok' : '') }, overridden ? '覆盖中' : modelCapsSourceLabel(m.source)),
                h('label', null, '上下文 ', h('input', { type: 'number', 'data-field': 'contextWindow', defaultValue: ov.contextWindow || '', placeholder: m.contextWindow ? String(m.contextWindow) : '未知', style: { width: '105px' } })),
                h('label', null, '最大输出 ', h('input', { type: 'number', 'data-field': 'maxTokens', defaultValue: ov.maxTokens || '', placeholder: m.maxTokens ? String(m.maxTokens) : '未知', style: { width: '100px' } })),
                h('label', null, h('input', { type: 'checkbox', 'data-field': 'image', defaultChecked: imageOn }), ' 支持图片'),
                h('label', null, '推理档位 ', h('input', { type: 'text', 'data-field': 'efforts', defaultValue: (efforts || []).join(','), placeholder: 'low,high,max', style: { width: '160px' } })),
                h('label', null, h('input', { type: 'checkbox', 'data-field': 'noReasoning', defaultChecked: Array.isArray(ov.reasoningEfforts) && ov.reasoningEfforts.length === 0 }), ' 不支持推理'),
                h('span', { className: 'grow' }),
                h('button', { type: 'button', className: 'ghost tiny', onClick: function (ev) { saveOne(ev, false) } }, '保存'),
                h('button', { type: 'button', className: 'ghost tiny', onClick: function (ev) { saveOne(ev, true) } }, '清除覆盖')
              )
            })
      )
    }
  }

  return h(
    'div',
    { style: { marginTop: '10px' } },
    h(
      'button',
      { type: 'button', className: 'ghost with-icon', onClick: toggle },
      (open ? '收起' : '模型能力') + '（手动覆盖上下文 / 输出 / 图片 / 推理档位）'
    ),
    body
  )
}
