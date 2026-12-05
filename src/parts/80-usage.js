// ── 用量页（2026-12-05 改版：今日 / 近 7 天切换 + 一张趋势图 + 一张表）─────
// 数据来自宿主的只读透传 GET /api/manage-api/usage?days=N（主仓 /api/usage 按天分桶，
// 并给出该窗口内的按站 / 按模型聚合）。拿不到时退回快照里自带的 usage，页面不空转。

function usageFormatTokens(value) {
  var n = Number(value) || 0
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B'
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M'
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K'
  return String(n)
}

function usageTokenTotal(row) {
  if (!row) return 0
  return (Number(row.input) || 0) + (Number(row.output) || 0)
}

/** byKey / byModel / byProvider 都是 map → 按 token 总量降序的条目数组。 */
function usageSortedEntries(map) {
  var entries = []
  Object.keys(map || {}).forEach(function (key) {
    entries.push([key, map[key] || {}])
  })
  entries.sort(function (a, b) {
    return usageTokenTotal(b[1]) - usageTokenTotal(a[1])
  })
  return entries
}

function usageTable(heads, rows, emptyCols) {
  return h(
    'div',
    { className: 'table-wrap' },
    h(
      'table',
      null,
      h(
        'thead',
        null,
        h(
          'tr',
          null,
          heads.map(function (head, index) {
            return h('th', { key: 'h' + index, className: head.num ? 'num' : undefined, title: head.title }, head.label)
          }),
        ),
      ),
      h('tbody', null,
        rows.length
          ? rows
          : h('tr', null, h('td', { colSpan: emptyCols || heads.length, style: { textAlign: 'center', color: 'var(--faint)', padding: '24px' } }, '这个窗口还没有用量'))),
    ),
  )
}

/** 趋势：按天柱状，今天那根高亮。悬停看当天明细。 */
function UsageBars(props) {
  var entries = props.entries || []
  var maxTokens = props.maxTokens || 1
  var todayKey = props.todayKey || ''
  return h(
    'div',
    { className: 'card usage-chart' },
    h(
      'div',
      { className: 'bars' },
      entries.map(function (entry) {
        var day = entry[0]
        var row = entry[1]
        var total = usageTokenTotal(row)
        var height = total ? Math.max(Math.round((total / maxTokens) * 100), 3) : 1
        var isToday = String(day) === todayKey
        return h(
          'div',
          {
            key: day,
            className: 'bar-item' + (total ? '' : ' zero') + (isToday ? ' is-today' : ''),
            title: day + ' · ' + total + ' token · ' + (row.requests || 0) + ' 次请求',
          },
          h('div', { className: 'bar', style: { height: height + '%' } }),
          h('span', { className: 'bar-label' }, String(day).slice(5)),
        )
      }),
    ),
    h('div', { className: 'chart-legend' },
      h('span', null, h('i', { className: 'legend-bar' }), '每日 token 总量'),
      props.caption ? h('span', { className: 'hint', style: { margin: 0 } }, props.caption) : null),
  )
}

function UsageView(props) {
  var api = props.api || {}
  var state = pickState({ state: api.state }) || {}
  var snapshotUsage = state.usage || {}
  var providers = Array.isArray(state.providers) ? state.providers : []

  var rangePair = React.useState('today')
  var range = rangePair[0]
  var setRange = rangePair[1]
  var tablePair = React.useState('provider')
  var tableMode = tablePair[0]
  var setTableMode = tablePair[1]
  var fetchedPair = React.useState({ today: null, week: null, error: '' })
  var fetched = fetchedPair[0]
  var setFetched = fetchedPair[1]

  // 今日 = days:1，近 7 天 = days:7；趋势图永远用 7 天（今天的柱高亮）。
  React.useEffect(function () {
    var alive = true
    Promise.all([
      fetchJson('usage?days=1').then(function (r) { return r && r.ok && r.body ? r.body.usage : null }).catch(function () { return null }),
      fetchJson('usage?days=7').then(function (r) { return r && r.ok && r.body ? r.body.usage : null }).catch(function () { return null }),
    ]).then(function (pair) {
      if (!alive) return
      setFetched({ today: pair[0] || null, week: pair[1] || null, error: pair[0] || pair[1] ? '' : '读不到用量接口，显示的是快照里的窗口' })
    })
    return function () { alive = false }
  }, [api.state])

  var todayKey = React.useMemo(
    function () {
      var now = new Date()
      var pad = function (n) { return String(n).length < 2 ? '0' + n : String(n) }
      return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate())
    },
    [],
  )

  var weekUsage = fetched.week || snapshotUsage
  var todayUsage = fetched.today || null
  // 拿不到 days=1 时（daemon 旧版 / 接口失败），至少从快照的按天分桶里抠出今天，
  // 不能把 30 天的总数当成「今天」显示。
  var todayFromSnapshot = (snapshotUsage.byDay || {})[todayKey] || null
  // byDay 的一行是「扁平的当日统计」，而 current 期望 {totals, byProvider, byModel} 的形状；
  // 回退时包一层，否则今日会显示 0（按站/按模型的拆分只有 days=1 接口才给）。
  var todayFallback = todayFromSnapshot
    ? { totals: todayFromSnapshot, byDay: snapshotUsage.byDay || {}, byProvider: {}, byModel: {} }
    : null
  var current = range === 'today' ? (todayUsage || todayFallback || weekUsage) : weekUsage
  var totals = current.totals || {}

  var dayEntries = React.useMemo(
    function () {
      return Object.keys(weekUsage.byDay || {})
        .sort(function (a, b) { return String(a).localeCompare(String(b)) })
        // 图标题写的是「近 7 天」，快照回退时也只画最近 7 天，不拿 30 天冒充
        .slice(-7)
        .map(function (day) { return [day, weekUsage.byDay[day] || {}] })
    },
    [weekUsage],
  )

  var maxTokens = React.useMemo(
    function () {
      var max = 1
      dayEntries.forEach(function (entry) {
        var total = usageTokenTotal(entry[1])
        if (total > max) max = total
      })
      return max
    },
    [dayEntries],
  )

  var providerNames = React.useMemo(
    function () {
      var map = {}
      providers.forEach(function (provider) { map[provider.id] = provider.name || provider.id })
      return map
    },
    [providers],
  )

  var tableRows = React.useMemo(
    function () {
      if (tableMode === 'model') {
        return usageSortedEntries(current.byModel)
          .slice(0, 20)
          .map(function (entry) {
            return h('tr', { key: 'm' + entry[0] },
              h('td', { className: 'mono' }, entry[0]),
              h('td', { className: 'num' }, entry[1].requests || 0),
              h('td', { className: 'num' }, usageFormatTokens(usageTokenTotal(entry[1]))),
              h('td', { className: 'num' }, entry[1].errors || 0),
              h('td', { className: 'num' }, entry[1].avgTtftMs ? entry[1].avgTtftMs + 'ms' : '—'))
          })
      }
      return usageSortedEntries(current.byProvider).map(function (entry) {
        var id = entry[0]
        var name = providerNames[id] || (id === 'dsh:dsh-manage-api' ? 'DSH 插件' : id === '-' ? '（未成功）' : id)
        return h('tr', { key: 'p' + id },
          h('td', null, name),
          h('td', { className: 'num' }, entry[1].requests || 0),
          h('td', { className: 'num' }, usageFormatTokens(usageTokenTotal(entry[1]))),
          h('td', { className: 'num' }, entry[1].errors || 0),
          h('td', { className: 'num' }, entry[1].avgLatencyMs ? entry[1].avgLatencyMs + 'ms' : '—'))
      })
    },
    [current, tableMode, providerNames],
  )

  if (!weekUsage || !weekUsage.totals || !weekUsage.totals.requests) {
    return h('section', { className: 'view' },
      h('div', { className: 'empty' },
        h('h3', null, '暂无用量数据'),
        h('p', null, '在客户端里把 Base URL 指向网关、填上 Key 之后，这里会开始记录。'),
        h('button', { className: 'primary', type: 'button', onClick: function () { if (props.onGoTab) props.onGoTab('gateway') } }, '去配置网关')))
  }

  var seg = h('div', { className: 'seg' },
    h('button', { type: 'button', className: range === 'today' ? 'active' : '', onClick: function () { setRange('today') } }, '今日'),
    h('button', { type: 'button', className: range === '7d' ? 'active' : '', onClick: function () { setRange('7d') } }, '近 7 天'))

  return h('section', { className: 'view' },
    h('div', { className: 'view-head' },
      h('div', null,
        h('h2', null, '用量'),
        h('p', { className: 'desc' }, '网关的实际消耗：' + (range === 'today' ? '今天' : '最近 7 天') + ' ' + (totals.requests || 0) + ' 次请求，' + usageFormatTokens(usageTokenTotal(totals)) + ' token。')),
      h('div', { className: 'view-actions' }, h('button', { className: 'ghost', onClick: function () { if (api.reload) api.reload() } }, '刷新'))),

    seg,

    h('div', { className: 'stats', style: { marginTop: '16px' } },
      h(StatCard, { k: '请求', v: totals.requests || 0 }),
      h(StatCard, { k: '输入 token', v: usageFormatTokens(totals.input) }),
      h(StatCard, { k: '输出 token', v: usageFormatTokens(totals.output) }),
      h(StatCard, { k: '错误', v: totals.errors || 0 }),
      h(StatCard, { k: '平均首字', v: totals.avgTtftMs ? totals.avgTtftMs + 'ms' : '—' })),

    fetched.error ? h('p', { className: 'hint' }, fetched.error) : null,

    h('h3', { className: 'section-title' }, '近 7 天趋势'),
    h(UsageBars, {
      entries: dayEntries,
      maxTokens: maxTokens,
      todayKey: todayKey,
      caption: range === 'today' ? '今天的柱已高亮；上面四个数字只算今天' : '',
    }),

    h('div', { className: 'usage-table-head' },
      h('h3', { className: 'section-title' }, '按' + (tableMode === 'model' ? '模型' : '站点')),
      h('span', { className: 'grow' }),
      h('div', { className: 'seg' },
        h('button', { type: 'button', className: tableMode === 'provider' ? 'active' : '', onClick: function () { setTableMode('provider') } }, '按站点'),
        h('button', { type: 'button', className: tableMode === 'model' ? 'active' : '', onClick: function () { setTableMode('model') } }, '按模型'))),

    usageTable(
      tableMode === 'model'
        ? [{ label: '模型' }, { label: '请求', num: true }, { label: 'token', num: true }, { label: '错误', num: true }, { label: '平均首字', num: true }]
        : [{ label: '站点' }, { label: '请求', num: true }, { label: 'token', num: true }, { label: '错误', num: true }, { label: '平均耗时', num: true }],
      tableRows,
      5,
    ),
  )
}
