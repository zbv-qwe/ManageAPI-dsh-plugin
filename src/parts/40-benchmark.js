    /**
     * 基准价视图（2026-12-05 改版：一行一模型，不再是 6 列宽表）。
     *
     * 这一页只回答「官方的原厂价是多少、我这条是怎么来的」。三条导入路径与
     * 汇率/显示币种属于设置动作，收进次要区；顶部主动作是「从账单校准」——
     * 用站点自己的账单反推实付单价，和标价对比（只读，不写价格）。
     *
     * 写操作（2026-11-02 独立化第四批起全部接通）：单条编辑走 PUT /api/benchmarks
     * （整条 entry 回写）、删除走 DELETE、三种导入各自的 POST 都在白名单里；
     * 「显示币种」和「汇率」走 PATCH /api/settings。
     */

    var BENCH_IMPORT_HINT = '从站点导入官方价：优先用「令牌」读该站的「可用渠道」（数据最全，不要求开广场），读不到再回落「模型广场」。只补空缺、不覆盖你已有的条目。'

    function benchmarkEnv(props) {
      var p = props || {}
      var api = p.api || {}
      return { api: api, state: pickState({ state: p.state || api.state || null }), reload: p.onReload || api.reload || function () {} }
    }

    function benchmarkAgo(iso) {
      if (!iso) return '还没采过'
      var ms = Date.now() - new Date(iso).getTime()
      if (!isFinite(ms)) return '—'
      if (ms < 60 * 1000) return '刚刚'
      var minutes = Math.floor(ms / 60000)
      if (minutes < 60) return minutes + ' 分钟前'
      var hours = Math.floor(minutes / 60)
      if (hours < 24) return hours + ' 小时前'
      return Math.floor(hours / 24) + ' 天前'
    }

    /** 汇率：设置里存的是 settings.fx.rates.CNY，老快照可能只有 fxUsdCny。 */
    function benchmarkRate(state) {
      var settings = state.settings || {}
      var fromFx = Number(settings.fx && settings.fx.rates && settings.fx.rates.CNY)
      if (isFinite(fromFx) && fromFx > 0) return fromFx
      var legacy = Number(settings.fxUsdCny)
      return isFinite(legacy) && legacy > 0 ? legacy : 7.2
    }

    function benchmarkFx(state) {
      var raw = state.settings && state.settings.fx
      return {
        manual: Boolean(raw && raw.manual),
        source: (raw && raw.source) || 'default',
        updatedAt: (raw && raw.updatedAt) || null,
      }
    }

    /** 币种符号：RUSD = 真实美元（R$），USD = 站内美元，CNY = 人民币。 */
    function benchmarkSym(currency) {
      var c = String(currency || 'USD').toUpperCase()
      if (c === 'CNY') return '¥'
      if (c === 'RUSD') return 'R$'
      return '$'
    }

    function benchmarkPriceText(entry, field) {
      var value = entry ? entry[field] : null
      if (value === null || value === undefined || value === '' || !isFinite(Number(value))) return '—'
      return benchmarkSym(entry.currency) + Number(value).toFixed(Number(value) >= 1 ? 2 : 3)
    }

    /** 来源展示：manual 不显示（默认就是手填），其余降级成小字。 */
    function benchmarkSourceLabel(source, providers) {
      var s = String(source || 'manual')
      if (s === 'manual') return ''
      if (s === 'seed') return '内置'
      if (s.indexOf('reference:') === 0) return '参考价'
      if (s.indexOf('imported:') === 0) {
        var pid = s.slice('imported:'.length)
        var hit = null
        providers.forEach(function (p) { if (p.id === pid) hit = p })
        return '从站导入 · ' + (hit ? hit.name : pid)
      }
      return s
    }

    /** 正在编辑的一行：四个价 + 币种，一次 PUT 回写整条（与网页版同契约）。 */
    function BenchmarkEditor(props) {
      var entry = props.entry || {}
      var busy = props.busy
      var inPair = React.useState(entry.in === null || entry.in === undefined ? '' : String(entry.in))
      var valueIn = inPair[0]
      var setIn = inPair[1]
      var outPair = React.useState(entry.out === null || entry.out === undefined ? '' : String(entry.out))
      var valueOut = outPair[0]
      var setOut = outPair[1]
      var opiPair = React.useState(entry.offPeakIn === null || entry.offPeakIn === undefined ? '' : String(entry.offPeakIn))
      var valueOpi = opiPair[0]
      var setOpi = opiPair[1]
      var opoPair = React.useState(entry.offPeakOut === null || entry.offPeakOut === undefined ? '' : String(entry.offPeakOut))
      var valueOpo = opoPair[0]
      var setOpo = opoPair[1]
      var curPair = React.useState(String(entry.currency || 'USD').toUpperCase())
      var valueCur = curPair[0]
      var setCur = curPair[1]

      function num(text) {
        var raw = String(text == null ? '' : text).trim()
        if (raw === '') return null
        var n = Number(raw)
        return isFinite(n) ? n : null
      }

      function save() {
        var next = Object.assign({}, entry, {
          in: num(valueIn),
          out: num(valueOut),
          offPeakIn: num(valueOpi),
          offPeakOut: num(valueOpo),
          currency: valueCur,
        })
        props.onSave(next)
      }

      var field = function (label, value, onChange, extra) {
        return h('label', { className: 'field-inline' }, label,
          h('input', Object.assign({ type: 'number', step: '0.001', placeholder: '—', value: value, disabled: busy, style: { width: '96px' }, onChange: onChange }, extra || {})))
      }

      return h(
        'div',
        { className: 'bench-editor' },
        field('输入价', valueIn, function (event) { setIn(event.target.value) }),
        field('输出价', valueOut, function (event) { setOut(event.target.value) }),
        field('谷价入', valueOpi, function (event) { setOpi(event.target.value) }, { placeholder: '可空' }),
        field('谷价出', valueOpo, function (event) { setOpo(event.target.value) }, { placeholder: '可空' }),
        h('label', { className: 'field-inline' }, '币种',
          h('select', { value: valueCur, disabled: busy, style: { width: '92px' }, onChange: function (event) { setCur(event.target.value) } },
            h('option', { value: 'RUSD' }, 'RUSD'),
            h('option', { value: 'USD' }, 'USD'),
            h('option', { value: 'CNY' }, 'CNY'))),
        h('button', { type: 'button', className: 'primary sm', disabled: busy, onClick: save }, busy ? '保存中…' : '保存'),
        h('button', { type: 'button', className: 'ghost sm', disabled: busy, onClick: props.onCancel }, '取消'),
      )
    }

    function BenchmarkView(props) {
      var env = benchmarkEnv(props)
      var state = env.state
      var reload = env.reload
      var benchmarks = state.benchmarks || {}
      var providers = Array.isArray(state.providers) ? state.providers : []
      var offers = Array.isArray(state.offers) ? state.offers : []
      var settings = state.settings || {}
      var reference = state.reference || {}

      var filterPair = React.useState('')
      var filter = filterPair[0]
      var setFilter = filterPair[1]
      var showAllPair = React.useState(false)
      var showAll = showAllPair[0]
      var setShowAll = showAllPair[1]
      var msgPair = React.useState('')
      var message = msgPair[0]
      var setMessage = msgPair[1]
      var fxBusyPair = React.useState(false)
      var fxBusy = fxBusyPair[0]
      var setFxBusy = fxBusyPair[1]
      var benchBusyPair = React.useState(false)
      var benchBusy = benchBusyPair[0]
      var setBenchBusy = benchBusyPair[1]
      var editingPair = React.useState('')
      var editing = editingPair[0]
      var setEditing = editingPair[1]
      var importProviderPair = React.useState(providers[0] ? providers[0].id : '')
      var importProvider = importProviderPair[0]
      var setImportProvider = importProviderPair[1]

      // 从账单校准（只读）：providerId 默认空，让用户先选站，避免拿空 id 打接口
      var calPair = React.useState({ open: false, providerId: '', days: 7, busy: false, data: null, error: '' })
      var cal = calPair[0]
      var setCal = calPair[1]

      var filterText = String(filter || '').trim().toLowerCase()

      var entries = React.useMemo(
        function () {
          return Object.keys(benchmarks)
            .filter(function (key) {
              if (!filterText) return true
              var entry = benchmarks[key] || {}
              return key.toLowerCase().indexOf(filterText) >= 0 || String(entry.display || '').toLowerCase().indexOf(filterText) >= 0
            })
            .sort(function (a, b) { return a.localeCompare(b) })
            .map(function (key) { return [key, benchmarks[key] || {}] })
        },
        [benchmarks, filterText],
      )

      // 与本地供给相关的判定：基准 key 被任何一条供给引用（benchmarkKey / modelKey / upstreamName 任一命中）
      var usedKeys = React.useMemo(
        function () {
          var set = {}
          offers.forEach(function (o) {
            ;[o.benchmarkKey, o.modelKey, o.upstreamName].forEach(function (k) {
              if (k) set[String(k).toLowerCase()] = true
            })
          })
          return set
        },
        [offers],
      )

      function isRelevant(pair) {
        return Boolean(usedKeys[pair[0].toLowerCase()]) || String(pair[1].source || '') === 'manual'
      }

      // 搜索时强制看全部（搜索意图就是找，别再分层）
      var layering = !filterText && !showAll
      var matching = layering ? entries.filter(isRelevant) : entries
      // 相关条目为空时不分层：新用户还没有供给，全部折叠会让页面空白，看起来像「导入失败」
      if (layering && matching.length === 0 && entries.length > 0) matching = entries
      var relevantCount = entries.filter(isRelevant).length

      function benchErr(err) {
        return err && typeof err === 'object' && err.message ? err.message : String(err || '未知错误')
      }

      function patchSettings(payload, okText) {
        return writeOp('PATCH', '/api/settings', payload).then(function (res) {
          if (!res || res.ok === false) {
            setMessage('失败：' + ((res && res.error) || '写操作被拒绝'))
            return
          }
          setMessage(okText)
          reload()
        })
      }

      /** 一次保存整条 entry（PUT /api/benchmarks）。 */
      function saveEntry(key, entry) {
        setBenchBusy(true)
        setMessage('')
        writeOp('PUT', '/api/benchmarks', Object.assign({}, entry, { modelKey: key })).then(function (res) {
          setBenchBusy(false)
          if (res && res.ok) {
            setEditing('')
            setMessage('基准价「' + key + '」已保存')
            reload()
          } else {
            setMessage('保存失败：' + benchErr(res && res.error))
          }
        })
      }

      function benchDelete(key) {
        if (benchBusy) return
        if (!window.confirm('删除基准价「' + key + '」？删掉后依赖它的倍率换算会失去参照。')) return
        setBenchBusy(true)
        writeOp('DELETE', '/api/benchmarks/' + encodeURIComponent(key), {}).then(function (res) {
          setBenchBusy(false)
          if (res && res.ok) {
            setMessage('基准价「' + key + '」已删除')
            reload()
          } else {
            setMessage('删除失败：' + benchErr(res && res.error))
          }
        })
      }

      /** 三种导入：从站（channels→广场回落）/ 广场（以站点已填价为准）/ 内置参考价。 */
      function runBenchImport(kind) {
        if (benchBusy) return
        if (kind !== 'seed' && !importProvider) {
          setMessage('先在上面选一个站点')
          return
        }
        setBenchBusy(true)
        var path = kind === 'seed' ? '/api/benchmarks/seed' : kind === 'import' ? '/api/benchmarks/import' : '/api/benchmarks/import-plaza'
        var payload = kind === 'seed' ? {} : { providerId: importProvider }
        writeOp('POST', path, payload).then(function (res) {
          setBenchBusy(false)
          var summary = (res && res.summary) || {}
          if (res && res.ok) {
            if (kind === 'seed') {
              var added = ((summary.seedResult || {}).added || []).length
              setMessage(added ? '已载入 ' + added + ' 条参考价，请核对后再用' : '没有可匹配的新模型（可能都已存在或不在内置列表里）')
            } else if (kind === 'import') {
              setMessage('导入 ' + (((summary.importResult || {}).imported) || 0) + ' 条基准价')
            } else {
              var r = summary.plazaBenchResult || {}
              var via = r.source === 'channels' ? '可用渠道' : '模型广场'
              setMessage(r.added > 0
                ? '从' + via + '导入 ' + r.added + ' 条官方价' + (r.skipped ? '（跳过 ' + r.skipped + ' 条：已存在或无官方价）' : '')
                : '没有新增（都已有基准价，或' + via + '没给官方价）')
            }
            reload()
          } else {
            setMessage('导入失败：' + benchErr(res && res.error))
          }
        })
      }

      /** 从账单校准：只读（GET /api/price-calibrate），拿站点账单反推实付单价与标价对比。 */
      function runCalibration() {
        if (cal.busy || !cal.providerId) return
        setCal(Object.assign({}, cal, { busy: true, error: '', data: null }))
        fetchJson('price-calibrate?providerId=' + encodeURIComponent(cal.providerId) + '&days=' + cal.days).then(function (res) {
          var body = (res && res.body) || {}
          if (!res || !res.ok) {
            setCal(Object.assign({}, cal, { busy: false, error: (body && body.error) || (res && res.error) || '读取失败' }))
            return
          }
          setCal(Object.assign({}, cal, { busy: false, data: body.calibration || null }))
        })
      }

      var rate = benchmarkRate(state)
      var fx = benchmarkFx(state)
      var fxNote = fx.manual ? '手动汇率' : !fx.updatedAt ? '还没拉取过自动汇率' : '自动 · ' + benchmarkAgo(fx.updatedAt) + '更新'

      var providerOptions = providers.map(function (p) { return h('option', { key: p.id, value: p.id }, p.name) })

      var calModels = cal.data && Array.isArray(cal.data.models) ? cal.data.models : []
      var calBody = null
      if (cal.data) {
        if (cal.data.ok === false) {
          calBody = h('p', { className: 'hint', style: { margin: '8px 0 0' } }, cal.data.reason || '读不到这个站的账单')
        } else if (cal.data.unitBlocked) {
          calBody = h('p', { className: 'hint', style: { margin: '8px 0 0' } }, '单位对不上：' + (cal.data.unitReason || '站点账单单位与标价单位不同，换算不了'))
        } else if (!calModels.length) {
          calBody = h('p', { className: 'hint', style: { margin: '8px 0 0' } }, '这个站最近 ' + cal.data.days + ' 天没有可对账的账单明细。')
        } else {
          calBody = h('div', { className: 'bench-cal-list' },
            h('div', { className: 'bench-cal-head' },
              h('span', null, cal.data.providerName || cal.data.providerId),
              h('span', { className: 'grow' }),
              h('span', { className: 'hint' }, '最近 ' + cal.data.days + ' 天' + (cal.data.stale ? ' · 账单不新鲜' : '') + (cal.data.needsCalibration ? ' · 建议校准' : ''))),
            calModels.map(function (m) {
              var inPct = m.inPct === null || m.inPct === undefined ? null : Number(m.inPct)
              var outPct = m.outPct === null || m.outPct === undefined ? null : Number(m.outPct)
              var pctText = function (v) { return v === null ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + '%' }
              return h('div', { key: m.modelKey + ':' + (m.group || ''), className: 'bench-cal-row' },
                h('span', { className: 'bench-cal-model mono', title: m.group || '' }, m.modelKey, m.group ? h('span', { className: 'badge' }, m.group) : null),
                h('span', { className: 'bench-cal-num' }, '标价 ' + (m.listedIn === null ? '—' : String(m.listedIn)) + '/' + (m.listedOut === null ? '—' : String(m.listedOut)) + ' ' + (m.listedUnit || '')),
                h('span', { className: 'bench-cal-num' }, '账单 ' + (m.billedInCny === null || m.billedInCny === undefined ? '—' : Number(m.billedInCny).toFixed(4)) + '/' + (m.billedOutCny === null || m.billedOutCny === undefined ? '—' : Number(m.billedOutCny).toFixed(4)) + ' ¥'),
                h('span', { className: 'bench-cal-num' + (Math.abs(inPct || 0) > 10 ? ' is-off' : '') }, '偏差 ' + pctText(inPct) + ' / ' + pctText(outPct)),
              )
            }),
          )
        }
      }

      var calCard = h('div', { className: 'card bench-cal' },
        h('div', { className: 'card-head' },
          h('div', null,
            h('h3', null, '从账单校准'),
            h('p', { className: 'desc' }, '用站点自己的账单反推每模型实付单价，和这里标的官方价对比。只读，不改任何价格。')),
          h('div', { className: 'card-actions' },
            h('button', {
              type: 'button',
              className: 'ghost',
              onClick: function () { setCal(Object.assign({}, cal, { open: !cal.open })) },
            }, cal.open ? '收起' : '打开'))),
        cal.open
          ? h('div', { className: 'bench-cal-controls' },
              h('select', { value: cal.providerId, onChange: function (event) { setCal(Object.assign({}, cal, { providerId: event.target.value, data: null })) }, style: { maxWidth: '210px' } },
                h('option', { value: '' }, '选一个站点'),
                providerOptions),
              h('label', { className: 'field-inline' }, '窗口',
                h('select', { value: String(cal.days), onChange: function (event) { setCal(Object.assign({}, cal, { days: Number(event.target.value), data: null })) }, style: { width: '92px' } },
                  h('option', { value: '7' }, '近 7 天'),
                  h('option', { value: '30' }, '近 30 天'))),
              h('button', { type: 'button', className: 'primary', disabled: cal.busy || !cal.providerId, onClick: runCalibration }, cal.busy ? '读取中…' : '读取账单'),
              cal.error ? h('span', { className: 'msg-line is-err' }, cal.error) : null,
              calBody)
          : null)

      var rows = matching.map(function (pair) {
        var key = pair[0]
        var entry = pair[1]
        var src = benchmarkSourceLabel(entry.source, providers)
        var isEditing = editing === key
        var peakText = benchmarkPriceText(entry, 'in') + ' / ' + benchmarkPriceText(entry, 'out')
        var hasOffPeak = (entry.offPeakIn !== null && entry.offPeakIn !== undefined) || (entry.offPeakOut !== null && entry.offPeakOut !== undefined)
        return h('div', { key: key, className: 'bench-row' + (isEditing ? ' is-editing' : '') },
          h('span', { className: 'bench-row-main' },
            h('b', { className: 'mono' }, key),
            entry.display && entry.display !== key ? h('span', { className: 'bench-row-alias' }, entry.display) : null,
            src ? h('span', { className: 'badge' }, src) : null),
          h('span', { className: 'bench-row-price' }, peakText, h('span', { className: 'bench-row-unit' }, '/M'),
            hasOffPeak
              ? h('span', { className: 'bench-row-off' }, '谷 ' + benchmarkPriceText(entry, 'offPeakIn') + ' / ' + benchmarkPriceText(entry, 'offPeakOut'))
              : null),
          h('span', { className: 'bench-row-cur' }, String(entry.currency || 'USD').toUpperCase()),
          h('span', { className: 'bench-row-time', title: entry.updatedAt || '' }, entry.updatedAt ? benchmarkAgo(entry.updatedAt) : '—'),
          h('span', { className: 'grow' }),
          h('span', { className: 'bench-row-actions' },
            h('button', {
              type: 'button',
              className: 'ghost tiny',
              disabled: benchBusy,
              onClick: function () { setEditing(isEditing ? '' : key) },
            }, isEditing ? '收起' : '编辑'),
            h('button', {
              type: 'button',
              className: 'ghost tiny danger',
              disabled: benchBusy,
              onClick: function () { benchDelete(key) },
            }, '删除')),
          isEditing
            ? h(BenchmarkEditor, {
                entry: entry,
                busy: benchBusy,
                onSave: function (next) { saveEntry(key, next) },
                onCancel: function () { setEditing('') },
              })
            : null)
      })

      if (!rows.length) {
        rows = [h('div', { key: 'empty', className: 'empty small' }, h('h3', null, filterText ? '没有匹配的基准价' : '还没有基准价'),
          h('p', null, filterText ? '换个关键词，或清空搜索。' : '点下面的「载入内置参考价」先铺一份，再逐条核对。'))]
      }

      var footer = null
      if (layering && entries.length > matching.length) {
        footer = h('button', { type: 'button', className: 'ghost tiny bench-more', onClick: function () { setShowAll(true) } },
          '显示其余 ' + (entries.length - matching.length) + ' 条（未匹配本地供给）')
      } else if (showAll && !filterText && relevantCount < entries.length) {
        footer = h('button', { type: 'button', className: 'ghost tiny bench-more', onClick: function () { setShowAll(false) } },
          '收起，只看与本地供给相关的 ' + relevantCount + ' 条')
      }

      var toolbar = h('div', { className: 'bench-toolbar' },
        h('input', {
          className: 'search',
          type: 'search',
          placeholder: '搜索模型名…',
          value: filter,
          onChange: function (event) { setFilter(event.target.value) },
        }),
        h('span', { className: 'hint' },
          (layering ? matching.length + ' 条相关 / ' : '') + '共 ' + entries.length + ' 条'),
        h('span', { className: 'grow' }),
        h('label', { className: 'field-inline', title: '只影响价格显示，不影响比较口径（比较一律按美元）' },
          h('span', null, '显示币种'),
          h('select', {
            value: settings.displayCurrency === 'CNY' ? 'CNY' : 'USD',
            style: { width: '78px' },
            onChange: function (event) { patchSettings({ displayCurrency: event.target.value }, '显示币种已切换') },
          },
            h('option', { value: 'USD' }, 'USD $'),
            h('option', { value: 'CNY' }, 'CNY ¥'))),
        h('label', { className: 'field-inline', title: '只影响人民币标价/展示的折算' },
          h('span', null, 'USD→CNY'),
          h('input', {
            type: 'number',
            step: '0.0001',
            min: 1,
            key: 'fx-' + rate,
            defaultValue: String(rate),
            style: { width: '92px' },
            onBlur: function (event) {
              var value = Number(event.target.value)
              // 清空或非正数不提交：Number('') 是 0，直接 PATCH 会把 0 存进设置
              if (!(value > 0) || value === rate) return
              patchSettings({ fxUsdCny: value }, '汇率已更新（手动）')
            },
          })),
        h('span', { className: 'hint', title: fx.source }, fxNote),
        h('button', {
          type: 'button',
          className: 'ghost tiny',
          disabled: fxBusy,
          title: '从公开汇率源拉一次 USD→CNY（手动模式下 daemon 会提示先恢复自动）',
          onClick: function () {
            setFxBusy(true)
            // 不走 writeOp：fx/refresh 的失败响应带 hint（比如「手动汇率先恢复自动」），要透出来
            fetchJson('write', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ method: 'POST', path: '/api/fx/refresh', payload: {} }),
            }).then(function (res) {
              setFxBusy(false)
              var body = (res && res.body) || {}
              if (res && res.ok && body.ok) {
                setMessage('汇率已更新，下一轮比价按新汇率折算')
                reload()
              } else {
                setMessage((body && body.hint) || '汇率没更新')
              }
            })
          },
        }, fxBusy ? '拉取中…' : '刷新汇率'),
        fx.manual
          ? h('button', {
              type: 'button',
              className: 'ghost tiny',
              title: '清掉手动汇率，恢复自动拉取（下一轮刷新生效）',
              onClick: function () { patchSettings({ fxAuto: true }, '已恢复自动汇率，下一轮会去拉取') },
            }, '恢复自动')
          : null)

      var importCard = h('details', { className: 'bench-import' },
        h('summary', null, '导入官方价（从站点 / 以此站已填价为准 / 内置参考价）'),
        h('div', { className: 'bench-import-body' },
          h('div', { className: 'inline-form', style: { borderTop: 'none', marginTop: 0, paddingTop: 0 } },
            h('select', { value: importProvider, onChange: function (event) { setImportProvider(event.target.value) }, style: { maxWidth: '210px' } },
              providerOptions.length ? providerOptions : h('option', { value: '' }, '还没有站点')),
            h('button', { type: 'button', disabled: benchBusy || !importProvider, title: BENCH_IMPORT_HINT, onClick: function () { runBenchImport('import') } }, '从站点导入官方价'),
            h('button', { type: 'button', disabled: benchBusy || !importProvider, title: '把这个站已经填好的实际价整体设为基准，适合你确信它没虚标的情况', onClick: function () { runBenchImport('plaza') } }, '以此站已填价为准'),
            h('button', { type: 'button', disabled: benchBusy, title: '用工具内置的一份官方价（截至 ' + (reference.asOf || '—') + '），价格常变，务必核对', onClick: function () { runBenchImport('seed') } }, '载入内置参考价')),
          h('p', { className: 'hint', style: { margin: '8px 0 0' } }, BENCH_IMPORT_HINT + ' 内置参考价截至 ' + (reference.asOf || '—') + '，价格常变，务必核对。')))

      return h('section', { className: 'view wide' },
        h('div', { className: 'view-head' },
          h('div', null,
            h('h2', null, '基准价'),
            h('p', { className: 'desc' }, '官方原厂价，是「倍率」的换算参照。一行一个模型；点「编辑」改价，改完立刻保存。')),
          h('div', { className: 'view-actions' }, h('button', { className: 'ghost', onClick: reload }, '刷新'))),
        calCard,
        message ? h('p', { className: 'hint' }, message) : null,
        toolbar,
        h('div', { className: 'bench-list' }, rows),
        footer,
        importCard,
      )
    }
