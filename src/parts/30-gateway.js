    /**
     * 接入视图（原「网关」页，2026-11-02 改版：网关挪到第 2 个页签并更名「接入」）。
     *
     * 2026-12-05 二次改版：这一页恢复「管网关」的主动作——
     *   1. 顶部状态行：网关开关 + 启用/停用 + 监听地址 + Key 数量；
     *   2. 「网关 Key」卡：一行一把，新建 / 重命名 / 停用 / 轮换 / 删除；
     *      明文只在新建与轮换后显示一次（宿主写代理只在这两种响应里回传），
     *      其余时候列表里只有尾号（sanitizeState 只保留 tail）。
     *   3. 次级块：模型接入卡（把模型写进 DSH 的 provider 分组）+ 最近请求路由表。
     *
     * ## Key 的展示口径
     *
     * 旧版为了不把 `sk-mapi-...` 明文带进渲染进程，整块 Key UI 都删掉了；现在改成
     * 「宿主只发尾号 + 新建那一次回传明文」，渲染进程里只有尾号和用户刚建的那一把。
     * 凭据操作仍然只给人点：工具层（lib/tool-actions.js）刻意不开放 key-* 动作。
     *
     * 网关开关：PATCH /api/gateway（在写白名单里）。关掉会打死 DSH 的模型请求，
     * 所以关闭必须二次确认。
     */

    var GATEWAY_CN = ['deepseek', 'glm', 'chatglm', 'qwen', 'kimi', 'moonshot', 'doubao', 'hunyuan', 'ernie', 'minimax', 'abab', 'spark', 'yi', 'k3']
    var GATEWAY_OVERSEAS = { gpt: 'vchip-openai', o1: 'vchip-openai', o3: 'vchip-openai', o4: 'vchip-openai', codex: 'vchip-openai', claude: 'vchip-anthropic', gemini: 'vchip-google' }

    function gatewayEnv(props) {
      var p = props || {}
      var api = p.api || {}
      return { api: api, state: pickState({ state: p.state || api.state || null }), reload: p.onReload || api.reload || function () {} }
    }

    /** 与网页版 formatTokens 同口径：B / M / K。 */
    function gatewayTokens(value) {
      var n = Number(value) || 0
      if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B'
      if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M'
      if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K'
      return String(n)
    }

    function gatewayDateTime(iso) {
      var d = new Date(iso)
      if (!isFinite(d.getTime())) return '—'
      function pad(n) { return String(n).length < 2 ? '0' + n : String(n) }
      return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
    }

    /** 模型前缀 → 厂商胶囊 class（与 free-relay.js 的 vendorChipClass 同一套判定）。 */
    function gatewayVendorChip(modelName) {
      var first = String(modelName || '').toLowerCase().split(/[-_./:]/)[0]
      if (!first) return ''
      if (GATEWAY_CN.indexOf(first) >= 0) return 'vchip-cn'
      if (GATEWAY_OVERSEAS[first]) return GATEWAY_OVERSEAS[first]
      if (!/[0-9]/.test(first)) return ''
      var stem = first.match(/^[a-z]+/)
      if (!stem) return ''
      return GATEWAY_CN.indexOf(stem[0]) >= 0 ? 'vchip-cn' : GATEWAY_OVERSEAS[stem[0]] || ''
    }

    /** 「站点 × 分组」→ 胶囊色：同一分组在所有页面必须同色，所以看该分组的全部供给。 */
    function gatewayGroupChip(offers, providerId, group) {
      var first = null
      for (var i = 0; i < offers.length; i++) {
        var offer = offers[i]
        if (!offer || offer.providerId !== providerId) continue
        if (String(offer.group || '') !== String(group || '')) continue
        if (first == null) first = offer
      }
      var chipClass = gatewayVendorChip(first && first.modelKey)
      return h('span', { className: 'vchip ' + (chipClass || '') , title: group || '' }, group || '默认')
    }

    /**
     * 「模型接入」卡片（自概览页挪入）：把 ManageAPI 的模型接进 DSH 自己的 provider 列表
     * + 设为默认模型。
     *
     * 数据来源两处：
     *   - 可选模型 = `state.modelIndex` 去掉 `state.settings.panelIgnoredModels`（面板自己的忽略名单，
     *     与路由端 `ignoredModels` 各走各的：面板里忽略不影响网关/网页版）
     *   - DSH 侧现状 = `GET /api/manage-api/dsh-model`（由 host 半边读 configEditor + agentDefaultModel）
     *
     * 选择即保存（单选 + 持久化）：选中后 POST 同一个端点，host 侧幂等追加到
     * provider 分组的 `models` 列表并调用 `agentDefaultModel.saveSelection()`。
     */
    function autoDshModelRows(state) {
      var raw = state || {}
      var snapshot = raw && raw.state && typeof raw.state === 'object' ? raw.state : raw
      var index = Array.isArray(snapshot.modelIndex) ? snapshot.modelIndex : []
      var settings = snapshot.settings || {}
      var ignored = panelIgnoreList(settings)
      var ignoredSet = {}
      for (var i = 0; i < ignored.length; i++) ignoredSet[ignored[i]] = true
      // 裸名只能在付费池路由（daemon 侧 resolvePool 只认 free/ 前缀强制免费），所以付费榜单
      // （state.ranked）里的名字才能裸名接入；不在榜单里的名字是免费池独有，裸名接进去也调不通，
      // 只能以 free/ 前缀接入（settings.dshFreeModels 开着才列出）。
      var ranked = Array.isArray(snapshot.ranked) ? snapshot.ranked : []
      var hasRanked = ranked.length > 0
      var paidSet = {}
      for (var r = 0; r < ranked.length; r++) {
        var key = ranked[r] && ranked[r].modelKey
        if (key) paidSet[String(key)] = true
      }
      var includeFree = settings.dshFreeModels === true
      var seen = {}
      var rows = []
      var freeRows = []
      for (var j = 0; j < index.length; j++) {
        var item = index[j]
        if (!item) continue
        var name = typeof item === 'string' ? item : item.name
        if (!name || ignoredSet[name] || seen[name]) continue
        seen[name] = true
        var sites = typeof item === 'object' && item.sites != null ? Number(item.sites) || 0 : 0
        if (hasRanked && !paidSet[name]) {
          if (includeFree) freeRows.push({ name: 'free/' + name, sites: sites, free: true })
          continue
        }
        rows.push({ name: name, sites: sites })
      }
      if (includeFree) {
        // 免费池补充段：freePool.relay（免费页同源）里 modelIndex 没有的模型也补进来
        var relay = snapshot.freePool && Array.isArray(snapshot.freePool.relay) ? snapshot.freePool.relay : []
        var extra = {}
        for (var q = 0; q < relay.length; q++) {
          var src = relay[q] && relay[q].offer ? relay[q].offer : relay[q]
          var fname = (src && (src.modelKey || src.upstreamName)) || ''
          if (!fname || ignoredSet[fname] || seen[fname]) continue
          extra[fname] = (extra[fname] || 0) + 1
        }
        for (var fname2 in extra) {
          if (Object.prototype.hasOwnProperty.call(extra, fname2)) {
            seen[fname2] = true
            freeRows.push({ name: 'free/' + fname2, sites: extra[fname2], free: true })
          }
        }
      }
      rows.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)) })
      freeRows.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)) })
      return rows.concat(freeRows)
    }

    /**
     * 客户端 ctx 的引用（由 lib/client.js 的 apply() 赋值）。
     *
     * 需要在面板里手动催一下「会话输入框下方的模型选择器」刷新时用得到：
     * 那个选择器的数据来自宿主 `buildModelCatalog()`，客户端把它按 Host generation
     * 缓存起来，只有 `llm/adapters-updated` / `settings/document-updated` 这类远端事件
     * 才会重拉。而我们往 DSH 写模型走的是宿主 configEditor，事件不保证送到客户端，
     * 于是会出现「配置已经写进去了、选择器里还是看不到」。
     */
    var MANAGE_CLIENT_CTX = null

    /**
     * 主动刷新模型选择器的数据源。
     *
     * 选择器插件把 `ModelCatalogDirectory` 挂在客户端服务 `ctx.modelDirectories.catalog` 上，
     * 它的 `refresh()` 会 invalidate + 重新 `remote.session.modelCatalog()`。
     * 服务或方法不存在（用户把那个内置 UI 插件关了）时静默返回 false。
     */
    function nudgeModelCatalog() {
      var ctx = MANAGE_CLIENT_CTX
      if (!ctx || typeof ctx.get !== 'function') return false
      try {
        var dirs = ctx.get('modelDirectories', false)
        var catalog = dirs && dirs.catalog
        if (catalog && typeof catalog.refresh === 'function') {
          catalog.refresh()
          return true
        }
      } catch (err) {
        /* 选择器插件没启用：静默 */
      }
      return false
    }

    function AutoDshCard(props) {
      var api = (props && props.api) || {}
      var baseUrl = (props && props.baseUrl) || ''
      var gateway = (props && props.gateway) || {}
      var models = autoDshModelRows(props && props.state)
      var busyState = React.useState('')
      var busy = busyState[0]
      var setBusy = busyState[1]
      var msgState = React.useState(null)
      var msg = msgState[0]
      var setMsg = msgState[1]
      var infoState = React.useState(null)
      var info = infoState[0]
      var setInfo = infoState[1]

      React.useEffect(function () {
        fetchJson('dsh-model').then(function (r) {
          if (r && r.ok && r.body && r.body.dsh) setInfo(r.body.dsh)
          else setMsg({ kind: 'err', text: '读不到 DSH 现状：' + String((r && r.body && r.body.error) || (r && r.error) || '未知错误') })
        })
      }, [])

      function save(model, want) {
        if (!model || busy) return
        setBusy(model)
        setMsg(null)
        fetchJson('dsh-model', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: model, enabled: want }),
        }).then(function (r) {
          setBusy('')
          var body = (r && r.body) || {}
          if (r && r.ok && body.ok) {
            // 写完立刻催一次客户端模型目录：选择器按 Host generation 缓存，
            // 不主动 refresh 的话要等页面刷新才看得到新模型。
            var nudged = nudgeModelCatalog()
            var group = (body.state && body.state.displayName) || (info && info.displayName) || 'DSH ManageAPI'
            var text = want
              ? '已打开 ' + model + '：写进模型选择器分组「' + group + '」，并设为 DSH 默认模型'
              : '已关闭 ' + model + (body.removed === false ? '（本来就不在分组里）' : '：已从分组「' + group + '」移除')
            setMsg({ kind: 'ok', text: text + (nudged ? '，选择器已刷新。' : '；选择器没自动刷新就刷新一次页面。') })
            if (body.state) setInfo(body.state)
            if (typeof api.reload === 'function') api.reload()
          } else {
            setMsg({ kind: 'err', text: '操作失败：' + String(body.error || (r && r.error) || (r && r.text) || '未知错误') })
          }
        })
      }

      var registered = {}
      if (info && Array.isArray(info.models)) {
        for (var k = 0; k < info.models.length; k++) {
          var entry = info.models[k]
          // 宿主 `/dsh-model` 下发的 models 是 id 字符串数组；兼容老版本的对象形态 `{ id, name }`。
          var entryId = typeof entry === 'string' ? entry : entry && entry.id
          if (entryId) registered[entryId] = true
        }
      }
      var current = (info && info.selection && info.selection.provider === (info && info.provider) && info.selection.model) || ''
      var configurable = !info || info.configurable !== false
      var groupName = (info && info.displayName) || 'DSH ManageAPI'

      var body
      if (!models.length) {
        body = h(
          'div',
          { className: 'empty' },
          '没有可选的模型',
          h('span', { className: 'hint' }, '所有模型都在忽略名单里。到「智能决策」页 →「忽略模型」取消几个再回来。'),
        )
      } else {
        var rows = []
        for (var m = 0; m < models.length; m++) {
          var item = models[m]
          var on = Boolean(registered[item.name])
          var isDefault = on && current === item.name
          rows.push(
            h(
              'div',
              { key: item.name, className: 'switch-row auto-dsh-row' + (isDefault ? ' is-current' : '') },
              h(
                'label',
                {
                  className: 'switch',
                  title: on ? '点击关闭：从 DSH 的「' + groupName + '」分组里移除' : '点击打开：写进 DSH 的「' + groupName + '」分组',
                },
                h('input', {
                  type: 'checkbox',
                  checked: on,
                  disabled: busy != '' || !configurable,
                  onChange: function (name, next) {
                    return function () {
                      save(name, next)
                    }
                  }(item.name, !on),
                }),
                h('span', { className: 'switch-track' }, h('span', { className: 'switch-knob' })),
                h(
                  'span',
                  { className: 'switch-text' },
                  h('b', { className: 'auto-dsh-name' }, item.name,
                    item.free
                      ? h('span', { className: 'vchip vchip-free', style: { marginLeft: '6px' } }, '免费')
                      : null),
                  h(
                    'span',
                    null,
                    (item.free
                      ? '免费池' + (item.sites ? ' · ' + item.sites + ' 条供给' : '')
                      : item.sites
                        ? item.sites + ' 个站'
                        : '已不在榜单') +
                      ' · ' +
                      (isDefault ? 'DSH 当前默认模型' : on ? '已进 DSH' : '未进 DSH'),
                  ),
                ),
              ),
              isDefault ? h(Badge, { tone: 'ok' }, '默认') : null,
              on && !isDefault
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'ghost tiny',
                      disabled: busy != '',
                      onClick: function (name) {
                        return function () {
                          save(name, true)
                        }
                      }(item.name),
                    },
                    '设为默认',
                  )
                : null,
              busy === item.name ? h('span', { className: 'hint' }, '保存中…') : null,
            ),
          )
        }
        body = h(
          'div',
          { className: 'ig-list auto-dsh-list', role: 'group', 'aria-label': '选择要接进 DSH 的 ManageAPI 模型' },
          h(
            'div',
            { className: 'hint' },
            '每个模型一个开关：打开＝写进模型选择器的分组「' +
              groupName +
              '」并可用，关闭＝从该组移出。多选互不影响；默认模型是最后打开的那个，也可以点「设为默认」换。',
          ),
          rows,
        )
      }

      return h(
        'div',
        { className: 'card auto-dsh-card' },
        h(
          'div',
          { className: 'card-head' },
          h(
            'div',
            null,
            h('h3', null, '模型接入'),
            h(
              'p',
              { className: 'desc' },
              '把 ManageAPI 的模型接进 DSH：在模型选择器的独立分组「' + groupName + '」里多选，默认模型随时可换，不用改配置文件。',
            ),
          ),
          h('div', { className: 'card-actions' }, h(Badge, null, models.length + ' 个未忽略模型')),
        ),
        // 接入地址：原「网关入口」卡收编成一行。DSH 的 ManageAPI provider 就指向它；
        // 开关与 Key 管理在页面顶部的「网关」卡里，这里只留地址本身。
        baseUrl
          ? h(
              'div',
              { className: 'keyrow' },
              h('span', { className: 'mono' }, baseUrl),
              h('button', {
                className: 'ghost tiny',
                onClick: function () {
                  if (navigator && navigator.clipboard) navigator.clipboard.writeText(baseUrl)
                },
                title: '复制接入地址',
              }, '复制地址'),
            )
          : null,
        body,
        info && info.selection && info.selection.provider && info.selection.model
          ? h('p', { className: 'hint' }, 'DSH 当前默认模型：' + info.selection.provider + ' / ' + info.selection.model)
          : h('p', { className: 'hint' }, 'DSH 当前还没有设置默认模型。'),
        msg
          ? h(
              'p',
              { className: 'msg-line ' + (msg.kind === 'err' ? 'is-err' : 'is-ok'), role: msg.kind === 'err' ? 'alert' : 'status' },
              msg.text,
            )
          : null,
        configurable ? null : h('p', { className: 'hint' }, '当前 DSH 版本不允许插件修改配置（configEditor 不可用），请在 profile 的 cordis.patch.yml 里手动添加模型。'),
      )
    }

    /** 一行状态：开没开、听哪个地址、几把 Key。开关就在这里，不用翻页找。 */
    function GatewayStatusBar(props) {
      var gateway = props.gateway || {}
      var keys = Array.isArray(gateway.keys) ? gateway.keys : []
      var baseUrl = props.baseUrl || ''
      var reload = props.reload || function () {}
      var busyPair = React.useState(false)
      var busy = busyPair[0]
      var setBusy = busyPair[1]
      var msgPair = React.useState(null)
      var msg = msgPair[0]
      var setMsg = msgPair[1]

      var enabled = gateway.enabled
      var off = enabled === false

      function toggle(next, okText) {
        if (busy) return
        setBusy(true)
        setMsg(null)
        writeOp('PATCH', '/api/gateway', { enabled: next }).then(function (res) {
          setBusy(false)
          if (res && res.ok) {
            setMsg({ kind: 'ok', text: okText })
            reload()
          } else {
            var err = res && res.error
            var text = err && typeof err === 'object' && err.message ? err.message : String(err || '未知错误')
            setMsg({ kind: 'err', text: '网关开关失败：' + text })
          }
        })
      }

      return h(
        'div',
        { className: 'gw-status' + (off ? ' is-off' : '') },
        h(
          'div',
          { className: 'gw-status-main' },
          h('span', { className: 'gw-status-dot' + (off ? ' off' : ''), 'aria-hidden': 'true' }),
          h('b', null, '网关'),
          h(Badge, { tone: off ? 'danger' : enabled === true ? 'ok' : '' }, off ? '已停用' : enabled === true ? '已启用' : '状态未知'),
          h(
            'span',
            { className: 'gw-status-meta' },
            '监听 ',
            h('span', { className: 'ma-mono' }, baseUrl.replace(/^https?:\/\//, '').replace(/\/v1$/, '')),
            ' · ',
            keys.length,
            ' 把 Key',
          ),
        ),
        h(
          'div',
          { className: 'gw-status-actions' },
          off
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'primary',
                  disabled: busy,
                  onClick: function () {
                    toggle(true, '网关已开启，模型请求恢复')
                  },
                },
                busy ? '处理中…' : '打开网关',
              )
            : h(
                'button',
                {
                  type: 'button',
                  className: 'ghost',
                  disabled: busy,
                  title: '关闭后本机所有走网关的调用（包括 DSH 的模型请求）都会失败',
                  onClick: function () {
                    if (window.confirm('关闭网关后，本机走网关的调用会全部失败（包括 DSH 的模型请求）。确定关闭？')) {
                      toggle(false, '网关已关闭')
                    }
                  },
                },
                off ? '打开网关' : '关闭网关',
              ),
        ),
        msg
          ? h('p', { className: 'gw-status-msg ' + (msg.kind === 'err' ? 'is-err' : 'is-ok'), role: msg.kind === 'err' ? 'alert' : 'status' }, msg.text)
          : null,
      )
    }

    // ── Key 的「模型范围」：全部（智能择优）/ 自定义（模型×站点）──────────
    //
    // 形状与后端一致（core/model/inventory.js 的 normalizeGatewayModelAccess）：
    //   all    → modelAccess 为 null，或 { enabled:false, mode:'all' }
    //   picked → { enabled:true, mode:'picked', offers:[{ modelKey, providerId }] }
    //
    // 老形状 { enabled:true, models:[...] }（当前库里没有，防御性）只带 modelKey，
    // 还原不出站点；这种情况按「部分无法还原」提示，绝不猜站点。

    var GW_SCOPE_ALL = 'all'
    var GW_SCOPE_PICKED = 'picked'
    var GW_SCOPE_SEP = '\u0000'

    /** 这把 Key 的范围模式：'all' 或 'picked'。 */
    function gwScopeMode(modelAccess) {
      if (!modelAccess || typeof modelAccess !== 'object') return GW_SCOPE_ALL
      if (modelAccess.enabled !== true) return GW_SCOPE_ALL
      var mode = String(modelAccess.mode || '').toLowerCase()
      if (mode === 'picked') return GW_SCOPE_PICKED
      if (Array.isArray(modelAccess.offers) || Array.isArray(modelAccess.models)) return GW_SCOPE_PICKED
      return GW_SCOPE_ALL
    }

    /** 「模型×站点」的稳定键，用于勾选态的去重与比对。 */
    function gwScopeOfferKey(modelKey, providerId) {
      return String(modelKey || '') + GW_SCOPE_SEP + String(providerId || '')
    }

    /** 去重：同 (modelKey, providerId) 只留一条，保持原顺序。 */
    function gwScopeDedupe(offers) {
      var seen = {}
      var out = []
      ;(offers || []).forEach(function (item) {
        if (!item || !item.modelKey || !item.providerId) return
        var k = gwScopeOfferKey(item.modelKey, item.providerId)
        if (seen[k]) return
        seen[k] = true
        out.push({ modelKey: String(item.modelKey), providerId: String(item.providerId) })
      })
      return out
    }

    /** 从 modelAccess 还原勾选的「模型×站点」。 */
    function gwScopeOffers(modelAccess) {
      if (!modelAccess || typeof modelAccess !== 'object') return []
      if (Array.isArray(modelAccess.offers)) return gwScopeDedupe(modelAccess.offers)
      if (Array.isArray(modelAccess.models)) {
        // 老形状只有 modelKey：保留下来交给界面提示「无法还原站点」，
        // 不能用 gwScopeDedupe（它会把没有 providerId 的条目丢掉）。
        var seen = {}
        var rows = []
        modelAccess.models.forEach(function (m) {
          var modelKey = typeof m === 'string' ? m : m && (m.modelKey || m.id)
          var providerId = typeof m === 'object' && m ? String(m.providerId || '') : ''
          if (!modelKey) return
          var k = gwScopeOfferKey(modelKey, providerId)
          if (seen[k]) return
          seen[k] = true
          rows.push({ modelKey: String(modelKey), providerId: providerId })
        })
        return rows
      }
      return []
    }

    /** 生成 PATCH 的 modelAccess 载荷。 */
    function gwScopePayload(mode, offers) {
      if (mode !== GW_SCOPE_PICKED) return { enabled: false, mode: 'all' }
      return { enabled: true, mode: 'picked', offers: gwScopeDedupe(offers) }
    }

    /** 把 modelOptions（站点→分组→模型）摊平成勾选项，同站同模型的重复分组只留一条。 */
    function gwScopeFlatten(options) {
      var sites = options && Array.isArray(options.sites) ? options.sites : []
      var seen = {}
      var items = []
      sites.forEach(function (site) {
        var groups = Array.isArray(site.groups) ? site.groups : []
        groups.forEach(function (group) {
          var models = Array.isArray(group.models) ? group.models : []
          models.forEach(function (model) {
            var modelId = typeof model === 'string' ? model : model && model.id
            if (!modelId || !site.id) return
            var k = gwScopeOfferKey(modelId, site.id)
            if (seen[k]) return
            seen[k] = true
            items.push({
              key: k,
              modelKey: String(modelId),
              providerId: String(site.id),
              siteName: site.name || site.id,
              groupName: group.name || '默认',
              modelName: (model && model.name) || String(modelId),
            })
          })
        })
      })
      return items
    }

    /** 当前勾选在页面上怎么念：给一句人话。 */
    function gwScopeSummary(mode, count) {
      if (mode !== GW_SCOPE_PICKED) return '全部模型，走智能择优'
      if (!count) return '还没勾任何模型（保存后这把 Key 将调不到任何模型）'
      return '只放 ' + count + ' 条（模型 × 站点）'
    }

    /**
     * 每把 Key 下面的「模型范围」区块。
     *
     * 勾选草稿放在这个组件自己的 state 里，组件按 key.id 做 React key 挂载、
     * 15 秒轮询重渲染时不会卸载重建，所以「改了一半没保存」的勾选不会丢。
     */
    function GatewayKeyScope(props) {
      var keyRecord = props.keyRecord || {}
      var options = props.options || {}
      var busy = Boolean(props.busy)
      var onSave = props.onSave || function () {}

      var initialMode = gwScopeMode(keyRecord.modelAccess)
      var initialOffers = gwScopeOffers(keyRecord.modelAccess)
      var initialMap = {}
      initialOffers.forEach(function (o) {
        if (o.providerId) initialMap[gwScopeOfferKey(o.modelKey, o.providerId)] = true
      })

      var openPair = React.useState(initialMode === GW_SCOPE_PICKED)
      var open = openPair[0]
      var setOpen = openPair[1]
      var modePair = React.useState(initialMode)
      var mode = modePair[0]
      var setMode = modePair[1]
      var draftPair = React.useState(initialMap)
      var draft = draftPair[0]
      var setDraft = draftPair[1]
      // 老形状还原不出的条目（只有 modelKey 没站点）：提示一句，不猜站点
      var legacyOrphan = initialOffers.some(function (o) { return !o.providerId })

      var items = React.useMemo(function () { return gwScopeFlatten(options) }, [options])
      var checkedCount = 0
      items.forEach(function (item) { if (draft[item.key]) checkedCount += 1 })

      function toggleItem(itemKey) {
        setDraft(function (prev) {
          var next = Object.assign({}, prev || {})
          if (next[itemKey]) delete next[itemKey]
          else next[itemKey] = true
          return next
        })
      }

      function selectAll(next) {
        var map = {}
        if (next) items.forEach(function (item) { map[item.key] = true })
        setDraft(map)
      }

      function save(nextMode) {
        if (busy) return
        var picked = []
        items.forEach(function (item) { if (draft[item.key]) picked.push({ modelKey: item.modelKey, providerId: item.providerId }) })
        onSave(gwScopePayload(nextMode, picked), nextMode)
      }

      function switchMode(next) {
        setMode(next)
        if (next === GW_SCOPE_PICKED) setOpen(true)
        // 切到「全部」不自动保存：让用户看到摘要变化后再点保存，避免误改在用的 Key
      }

      var head = h(
        'div',
        { className: 'gw-scope-head' },
        h('span', { className: 'gw-scope-label' }, '模型范围'),
        h(
          'div',
          { className: 'seg seg-mini' },
          h('button', { type: 'button', className: mode === GW_SCOPE_ALL ? 'is-on' : '', disabled: busy, onClick: function () { switchMode(GW_SCOPE_ALL) } }, '全部'),
          h('button', { type: 'button', className: mode === GW_SCOPE_PICKED ? 'is-on' : '', disabled: busy, onClick: function () { switchMode(GW_SCOPE_PICKED) } }, '自定义'),
        ),
        h('span', { className: 'gw-scope-summary hint' }, gwScopeSummary(mode, checkedCount)),
        h('span', { className: 'grow' }),
        mode === GW_SCOPE_PICKED
          ? h(
              'span',
              { className: 'gw-scope-bulk' },
              h('button', { type: 'button', className: 'ghost tiny', disabled: busy, onClick: function () { selectAll(true) } }, '全选'),
              h('button', { type: 'button', className: 'ghost tiny', disabled: busy, onClick: function () { selectAll(false) } }, '清空'),
            )
          : null,
        h('button', { type: 'button', className: 'primary tiny', disabled: busy, onClick: function () { save(mode) } }, busy ? '保存中…' : '保存范围'),
      )

      var body = null
      if (mode === GW_SCOPE_PICKED && open) {
        var siteBlocks = []
        var sites = options && Array.isArray(options.sites) ? options.sites : []
        sites.forEach(function (site) {
          var groupBlocks = []
          var groups = Array.isArray(site.groups) ? site.groups : []
          groups.forEach(function (group, gi) {
            var rows = []
            var models = Array.isArray(group.models) ? group.models : []
            models.forEach(function (model, mi) {
              var modelId = typeof model === 'string' ? model : model && model.id
              if (!modelId) return
              var k = gwScopeOfferKey(modelId, site.id)
              var checked = Boolean(draft[k])
              rows.push(
                h(
                  'label',
                  { key: k + ':' + mi, className: 'gw-scope-item' + (checked ? ' is-on' : ''), title: modelId + ' · ' + (site.name || site.id) },
                  h('input', { type: 'checkbox', checked: checked, disabled: busy, onChange: function () { toggleItem(k) } }),
                  h('span', { className: 'gw-scope-item-name mono' }, (model && model.name) || String(modelId)),
                ),
              )
            })
            if (!rows.length) return
            groupBlocks.push(
              h('div', { key: site.id + ':g' + gi, className: 'gw-scope-group' },
                h('div', { className: 'gw-scope-group-name' }, group.name || '默认'),
                h('div', { className: 'gw-scope-items' }, rows)),
            )
          })
          if (!groupBlocks.length) return
          siteBlocks.push(
            h('div', { key: site.id, className: 'gw-scope-site' },
              h('div', { className: 'gw-scope-site-name' }, site.name || site.id),
              groupBlocks),
          )
        })
        body = h(
          'div',
          { className: 'gw-scope-tree' },
          legacyOrphan
            ? h('p', { className: 'gw-scope-warn' }, '这把 Key 存的是旧格式（只有模型名、没有站点），无法在这里还原勾选；重新勾一次并保存即可换成新格式。')
            : null,
          siteBlocks.length ? siteBlocks : h('p', { className: 'hint' }, '网关没有可勾选的模型（站点还没同步模型，或全部被忽略）。'),
          h('p', { className: 'hint gw-scope-note' }, '勾的是「模型 × 站点」。同一个模型在多个站各自一条；同一模型在同一把 Key 里勾了 2 条以上时，会自动留一条裸名在你勾的站里择优。'),
        )
      }

      return h('div', { className: 'gw-key-scope' }, head, body)
    }

    // ── 「对外输出」：插件挂在 DS Bot 的 ManageAPI 提供商显示哪些模型 ──────────
    //
    // 全局一份（不是每把 Key 一份）。并集语义，四种规则：
    //   { type:'site',  providerId }               整站
    //   { type:'group', providerId, group }        整分组
    //   { type:'model', modelKey }                 单模型（跨站全部变体）
    //   { type:'key',   keyId }                    整把 Key（该 Key 自己 modelAccess 允许的那批）
    //
    // mode:'all' = 全输出（默认，与现状一致）。过滤本身在网关 /v1/models 上做，
    // 面板只写这份配置并触发一次模型清单刷新。

    var GW_EXPOSE_ALL = 'all'
    var GW_EXPOSE_CUSTOM = 'custom'

    function gwExposeMode(expose) {
      if (!expose || typeof expose !== 'object') return GW_EXPOSE_ALL
      return String(expose.mode || '').toLowerCase() === 'custom' ? GW_EXPOSE_CUSTOM : GW_EXPOSE_ALL
    }

    function gwExposeRawRules(expose) {
      if (!expose || typeof expose !== 'object' || !Array.isArray(expose.rules)) return []
      return expose.rules.filter(function (r) { return r && typeof r === 'object' && r.type })
    }

    /** 规则的稳定键（去重与比对用）。 */
    function gwExposeRuleKey(rule) {
      if (!rule) return ''
      var t = String(rule.type || '')
      if (t === 'site') return 'site:' + String(rule.providerId || '')
      if (t === 'group') return 'group:' + String(rule.providerId || '') + '\u0000' + String(rule.group || '')
      if (t === 'model') return 'model:' + String(rule.modelKey || '')
      if (t === 'key') return 'key:' + String(rule.keyId || '')
      return t + ':' + JSON.stringify(rule)
    }

    /** 去重 + 只保留合法字段（不把多余键写进配置）。 */
    function gwExposeDedupe(rules) {
      var seen = {}
      var out = []
      ;(rules || []).forEach(function (rule) {
        if (!rule || typeof rule !== 'object') return
        var norm = null
        if (rule.type === 'site' && rule.providerId) norm = { type: 'site', providerId: String(rule.providerId) }
        else if (rule.type === 'group' && rule.providerId && rule.group) norm = { type: 'group', providerId: String(rule.providerId), group: String(rule.group) }
        else if (rule.type === 'model' && rule.modelKey) norm = { type: 'model', modelKey: String(rule.modelKey) }
        else if (rule.type === 'key' && rule.keyId) norm = { type: 'key', keyId: String(rule.keyId) }
        if (!norm) return
        var k = gwExposeRuleKey(norm)
        if (seen[k]) return
        seen[k] = true
        out.push(norm)
      })
      return out
    }

    /** 保存载荷：custom → 去重后的规则；其它 → {mode:'all', rules:[]}。 */
    function gwExposePayload(mode, rules) {
      if (mode !== GW_EXPOSE_CUSTOM) return { mode: 'all', rules: [] }
      return { mode: 'custom', rules: gwExposeDedupe(rules) }
    }

    /** 从 expose 还原勾选态（四类各自的集合）。 */
    function gwExposeSelection(expose) {
      var sel = { sites: {}, groups: {}, models: {}, keys: {} }
      gwExposeRawRules(expose).forEach(function (rule) {
        if (rule.type === 'site' && rule.providerId) sel.sites[String(rule.providerId)] = true
        else if (rule.type === 'group' && rule.providerId && rule.group) sel.groups[String(rule.providerId) + '\u0000' + String(rule.group)] = true
        else if (rule.type === 'model' && rule.modelKey) sel.models[String(rule.modelKey)] = true
        else if (rule.type === 'key' && rule.keyId) sel.keys[String(rule.keyId)] = true
      })
      return sel
    }

    /** 把勾选态汇总成规则数组（去重）。 */
    function gwExposeRulesFrom(sel) {
      var s = sel || {}
      var rules = []
      Object.keys(s.sites || {}).forEach(function (pid) { if (s.sites[pid]) rules.push({ type: 'site', providerId: pid }) })
      Object.keys(s.groups || {}).forEach(function (k) {
        if (!s.groups[k]) return
        var parts = k.split('\u0000')
        if (parts[0] && parts[1]) rules.push({ type: 'group', providerId: parts[0], group: parts[1] })
      })
      Object.keys(s.models || {}).forEach(function (m) { if (s.models[m]) rules.push({ type: 'model', modelKey: m }) })
      Object.keys(s.keys || {}).forEach(function (kid) { if (s.keys[kid]) rules.push({ type: 'key', keyId: kid }) })
      return gwExposeDedupe(rules)
    }

    /** 勾选数量（摘要用）。 */
    function gwExposeCount(sel) {
      var s = sel || {}
      function n(map) { var c = 0; Object.keys(map || {}).forEach(function (k) { if (map[k]) c += 1 }); return c }
      return n(s.sites) + n(s.groups) + n(s.models) + n(s.keys)
    }

    /** 一把 Key 是否「未限定模型」（modelAccess 为空或未启用）→ 勾它等于全部外放。 */
    function gwKeyScopeIsAll(key) {
      var access = key && key.modelAccess
      return !access || access.enabled !== true
    }

    /** 当前可选的合法节点集合（用于过滤已删除的规则）。 */
    function gwExposeValidity(options, keys) {
      var siteIds = {}
      var groupKeys = {}
      var modelKeys = {}
      ;(options && Array.isArray(options.sites) ? options.sites : []).forEach(function (site) {
        if (!site || !site.id) return
        siteIds[String(site.id)] = true
        ;(Array.isArray(site.groups) ? site.groups : []).forEach(function (group) {
          groupKeys[String(site.id) + '\u0000' + String((group && group.name) || '默认')] = true
          ;(Array.isArray(group && group.models) ? group.models : []).forEach(function (model) {
            var id = typeof model === 'string' ? model : model && model.id
            if (id) modelKeys[String(id)] = true
          })
        })
      })
      var keyById = {}
      ;(Array.isArray(keys) ? keys : []).forEach(function (k) { if (k && k.id) keyById[String(k.id)] = k })
      return { siteIds: siteIds, groupKeys: groupKeys, modelKeys: modelKeys, keyById: keyById }
    }

    /**
     * 过滤勾选态里已不存在的节点，以及「未限定模型的 Key」。
     *
     * 为什么要丢「未限定模型的 Key」：网关语义里那种 Key 等于「全部」，勾它等于全出，
     * 在「收窄对外输出」的语境下只会把范围放大到全部，是个陷阱，所以不把它当有效规则。
     *
     * @returns {{sel:object, droppedStale:number, droppedKeyAll:number}}
     */
    function gwExposeSanitize(sel, options, keys) {
      var v = gwExposeValidity(options, keys)
      var s = sel || {}
      var out = { sites: {}, groups: {}, models: {}, keys: {} }
      var droppedStale = 0
      var droppedKeyAll = 0
      Object.keys(s.sites || {}).forEach(function (pid) {
        if (!s.sites[pid]) return
        if (v.siteIds[pid]) out.sites[pid] = true
        else droppedStale += 1
      })
      Object.keys(s.groups || {}).forEach(function (k) {
        if (!s.groups[k]) return
        if (v.groupKeys[k]) out.groups[k] = true
        else droppedStale += 1
      })
      Object.keys(s.models || {}).forEach(function (m) {
        if (!s.models[m]) return
        if (v.modelKeys[m]) out.models[m] = true
        else droppedStale += 1
      })
      Object.keys(s.keys || {}).forEach(function (kid) {
        if (!s.keys[kid]) return
        var key = v.keyById[kid]
        if (!key) { droppedStale += 1; return }
        if (gwKeyScopeIsAll(key)) { droppedKeyAll += 1; return }
        out.keys[kid] = true
      })
      return { sel: out, droppedStale: droppedStale, droppedKeyAll: droppedKeyAll }
    }

    /** 粗算并集命中的供给/模型数（基于 modelOptions，本就是「未忽略」口径）。 */
    function gwExposeImpact(sel, options, keys) {
      var s = sel || {}
      var offers = []
      ;(options && Array.isArray(options.sites) ? options.sites : []).forEach(function (site) {
        if (!site || !site.id) return
        ;(Array.isArray(site.groups) ? site.groups : []).forEach(function (group) {
          ;(Array.isArray(group && group.models) ? group.models : []).forEach(function (model) {
            var id = typeof model === 'string' ? model : model && model.id
            if (id) offers.push({ providerId: String(site.id), group: String((group && group.name) || '默认'), modelKey: String(id) })
          })
        })
      })
      var keyById = {}
      ;(Array.isArray(keys) ? keys : []).forEach(function (k) { if (k && k.id) keyById[String(k.id)] = k })
      var keyModels = {}
      Object.keys(s.keys || {}).forEach(function (kid) {
        if (!s.keys[kid]) return
        var key = keyById[kid]
        if (!key || gwKeyScopeIsAll(key)) return
        var access = key.modelAccess
        var list = Array.isArray(access && access.offers) ? access.offers : (Array.isArray(access && access.models) ? access.models : [])
        list.forEach(function (item) {
          var mk = typeof item === 'string' ? item : item && (item.modelKey || item.id)
          if (mk) keyModels[String(mk)] = true
        })
      })
      var hitOffers = 0
      var hitModels = {}
      offers.forEach(function (o) {
        var hit = Boolean(s.sites[o.providerId]) ||
          Boolean(s.groups[o.providerId + '\u0000' + o.group]) ||
          Boolean(s.models[o.modelKey]) ||
          Boolean(keyModels[o.modelKey])
        if (hit) { hitOffers += 1; hitModels[o.modelKey] = true }
      })
      return { offers: hitOffers, models: Object.keys(hitModels).length }
    }

    function gwExposeSummary(mode, count, impact, dropped) {
      if (mode !== GW_EXPOSE_CUSTOM) return '全部模型都对外展示（当前行为）'
      if (!count) return '还没有勾选任何项：请至少勾一项，或切回「全部」（空规则不会等于「一个都不给」）'
      var text = '按 ' + count + ' 条规则取并集'
      if (impact && (impact.models || impact.offers)) text += ' · ≈' + impact.models + ' 个模型（' + impact.offers + ' 条供给）'
      var d = dropped || {}
      var dead = (d.droppedStale || 0) + (d.droppedKeyAll || 0)
      if (dead > 0) text += ' · 另有 ' + dead + ' 条已失效规则（已自动忽略）'
      return text
    }

    /**
     * 「对外输出」区块。
     *
     * 勾选草稿放在组件自己的 state 里；组件在 GatewayView 里位置固定、不随轮询卸载，
     * 所以改到一半没保存的勾选不会丢。
     */
    function GatewayExposeCard(props) {
      var gateway = props.gateway || {}
      var options = gateway.modelOptions || { sites: [] }
      var keys = Array.isArray(gateway.keys) ? gateway.keys : []
      var expose = gateway.expose
      var reload = props.reload || function () {}

      var startMode = gwExposeMode(expose)
      // 回显时先过滤掉已删除的节点 / 未限定模型的 Key，避免把死规则带进草稿
      var startSanitized = gwExposeSanitize(gwExposeSelection(expose), options, keys)
      var startSel = startSanitized.sel
      var droppedInfo = { droppedStale: startSanitized.droppedStale, droppedKeyAll: startSanitized.droppedKeyAll }

      var modePair = React.useState(startMode)
      var mode = modePair[0]
      var setMode = modePair[1]
      var selPair = React.useState(startSel)
      var sel = selPair[0]
      var setSel = selPair[1]
      var openPair = React.useState(startMode === GW_EXPOSE_CUSTOM)
      var open = openPair[0]
      var setOpen = openPair[1]
      var busyPair = React.useState(false)
      var busy = busyPair[0]
      var setBusy = busyPair[1]
      var msgPair = React.useState(null)
      var msg = msgPair[0]
      var setMsg = msgPair[1]

      var sites = React.useMemo(function () {
        return options && Array.isArray(options.sites) ? options.sites : []
      }, [options])
      var count = gwExposeCount(sel)
      var impact = gwExposeImpact(sel, options, keys)

      function errText(err) {
        return err && typeof err === 'object' && err.message ? err.message : String(err || '未知错误')
      }

      /** 切换一个节点：setName ∈ sites|groups|models|keys。 */
      function toggle(setName, key) {
        setSel(function (prev) {
          var next = {
            sites: Object.assign({}, prev.sites),
            groups: Object.assign({}, prev.groups),
            models: Object.assign({}, prev.models),
            keys: Object.assign({}, prev.keys),
          }
          if (next[setName][key]) delete next[setName][key]
          else next[setName][key] = true
          return next
        })
      }

      function clearAll() {
        setSel({ sites: {}, groups: {}, models: {}, keys: {} })
      }

      function switchMode(next) {
        setMode(next)
        if (next === GW_EXPOSE_CUSTOM) setOpen(true)
      }

      function save(nextMode) {
        if (busy) return
        // 自定义但一条规则都没有：网关会把它当「全部」，与「收窄」相反，直接拦住
        var cleanSel = gwExposeSanitize(sel, options, keys).sel
        if (nextMode === GW_EXPOSE_CUSTOM && gwExposeCount(cleanSel) === 0) {
          setMsg({ kind: 'err', text: '还没有勾选任何项：请至少勾一项，或切回「全部」（空规则不会等于「一个都不给」）。' })
          return
        }
        setBusy(true)
        setMsg(null)
        var payload = gwExposePayload(nextMode, gwExposeRulesFrom(cleanSel))
        writeOp('PUT', '/api/gateway/expose', payload).then(function (res) {
          if (!res || !res.ok) {
            setBusy(false)
            setMsg({ kind: 'err', text: '保存范围失败：' + errText(res && res.error) })
            return
          }
          // 保存成功 → 立刻让静态块的 models 按新范围重写；失败要把原因说清楚，不能静默
          fetchJson('refresh-models', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({}),
          }).then(function (r) {
            setBusy(false)
            var body = (r && r.body) || {}
            if (r && r.ok && body.ok) {
              var nudged = typeof nudgeModelCatalog === 'function' ? nudgeModelCatalog() : false
              var detail = body.reason === 'unchanged'
                ? '清单没有变化（' + (body.modelCount || 0) + ' 条）'
                : '清单已重写为 ' + (body.modelCount || 0) + ' 条'
              setMsg({ kind: 'ok', text: '已保存；' + detail + (nudged ? '，选择器已刷新。' : '；选择器没自动刷新就刷新一次页面。') })
            } else {
              var reason = body.error || body.reason || (r && r.error) || '未知原因'
              setMsg({ kind: 'err', text: '范围已生效，只是列表刷新失败：' + reason + '（可稍后点上方「刷新」或重启后重试）' })
            }
            reload()
          })
        })
      }

      var head = h(
        'div',
        { className: 'gw-scope-head' },
        h('span', { className: 'gw-scope-label' }, '对外输出'),
        h(
          'div',
          { className: 'seg seg-mini' },
          h('button', { type: 'button', className: mode === GW_EXPOSE_ALL ? 'is-on' : '', disabled: busy, onClick: function () { switchMode(GW_EXPOSE_ALL) } }, '全部'),
          h('button', { type: 'button', className: mode === GW_EXPOSE_CUSTOM ? 'is-on' : '', disabled: busy, onClick: function () { switchMode(GW_EXPOSE_CUSTOM) } }, '自定义'),
        ),
        h('span', { className: 'gw-scope-summary hint' }, gwExposeSummary(mode, count, impact, droppedInfo)),
        h('span', { className: 'grow' }),
        mode === GW_EXPOSE_CUSTOM
          ? h('button', { type: 'button', className: 'ghost tiny', disabled: busy, onClick: clearAll }, '清空')
          : null,
        h('button', {
          type: 'button',
          className: 'primary tiny',
          disabled: busy || (mode === GW_EXPOSE_CUSTOM && count === 0),
          title: mode === GW_EXPOSE_CUSTOM && count === 0 ? '还没有勾选任何项：请至少勾一项，或切回「全部」' : '保存范围并重写模型清单',
          onClick: function () { save(mode) },
        }, busy ? '保存中…' : '保存并刷新清单'),
      )

      var body = null
      if (mode === GW_EXPOSE_CUSTOM && open) {
        var blocks = sites.map(function (site) {
          var siteKey = String(site.id)
          var groupBlocks = (Array.isArray(site.groups) ? site.groups : []).map(function (group, gi) {
            var groupKey = siteKey + '\u0000' + String(group.name || '默认')
            var modelItems = (Array.isArray(group.models) ? group.models : []).map(function (model, mi) {
              var modelId = typeof model === 'string' ? model : model && model.id
              if (!modelId) return null
              var on = Boolean(sel.models[String(modelId)])
              return h(
                'label',
                { key: modelId + ':' + mi, className: 'gw-expose-node is-model' + (on ? ' is-on' : ''), title: '模型 ' + modelId + '（跨站全部变体）' },
                h('input', { type: 'checkbox', checked: on, disabled: busy, onChange: function () { toggle('models', String(modelId)) } }),
                h('span', { className: 'gw-expose-node-name mono' }, (model && model.name) || String(modelId)),
              )
            }).filter(Boolean)
            var groupOn = Boolean(sel.groups[groupKey])
            return h(
              'div',
              { key: siteKey + ':g' + gi, className: 'gw-expose-group' },
              h(
                'label',
                { className: 'gw-expose-node is-group' + (groupOn ? ' is-on' : ''), title: '整分组 ' + (site.name || site.id) + ' / ' + (group.name || '默认') },
                h('input', { type: 'checkbox', checked: groupOn, disabled: busy, onChange: function () { toggle('groups', groupKey) } }),
                h(GroupChip, {
                  className: 'gw-expose-node-name',
                  providerId: site.id,
                  group: group.name || '',
                  alias: groupAliasAt(props.aliasIndex, site.id, group.name || ''),
                  fallback: '默认',
                  ctx: { notify: function (text) { setMsg({ kind: 'ok', text: text }) }, reload: reload },
                }),
              ),
              modelItems.length ? h('div', { className: 'gw-scope-items' }, modelItems) : null,
            )
          })
          var siteOn = Boolean(sel.sites[siteKey])
          return h(
            'div',
            { key: siteKey, className: 'gw-scope-site' },
            h(
              'label',
              { className: 'gw-expose-node is-site' + (siteOn ? ' is-on' : ''), title: '整站 ' + (site.name || site.id) },
              h('input', { type: 'checkbox', checked: siteOn, disabled: busy, onChange: function () { toggle('sites', siteKey) } }),
              h('span', { className: 'gw-expose-node-name' }, site.name || site.id),
            ),
            groupBlocks,
          )
        })

        var keyRows = keys.map(function (key) {
          var all = gwKeyScopeIsAll(key)
          var on = Boolean(sel.keys[String(key.id)])
          return h(
            'label',
            {
              key: key.id,
              className: 'gw-expose-node is-key' + (on ? ' is-on' : '') + (all ? ' is-disabled' : ''),
              title: all
                ? '这把 Key 未限定模型（等于全部）→ 勾它等于全部外放，收窄语境下不给勾'
                : '勾它 = 并入该 Key 自己允许的模型',
            },
            h('input', {
              type: 'checkbox',
              checked: on,
              disabled: busy || all,
              onChange: function () { if (!all) toggle('keys', String(key.id)) },
            }),
            h('span', { className: 'gw-expose-node-name' }, key.name || key.id),
            h('span', { className: 'ma-mono gw-expose-key-tail' }, key.tail ? '…' + key.tail : ''),
            all ? h('span', { className: 'gw-expose-key-note' }, '未限定模型 → 勾它等于全部外放') : null,
          )
        })
        var keyList = keys.length
          ? h(
              'div',
              { className: 'gw-expose-keys' },
              h('div', { className: 'gw-expose-keys-title' }, '按密钥（只列已限定模型的 Key；勾它 = 并入该 Key 允许的模型）'),
              h('div', { className: 'gw-scope-items' }, keyRows),
            )
          : null

        body = h(
          'div',
          { className: 'gw-scope-tree gw-expose-tree' },
          blocks.length ? blocks : h('p', { className: 'hint' }, '网关没有可筛选的模型（站点还没同步模型，或全部被忽略）。'),
          keyList,
          h('p', { className: 'hint gw-scope-note' }, '四种规则取并集：整站 / 整分组 / 单模型 / 整把 Key 各勾各的，重复的自动合并。只影响插件这个提供商显示什么，不改网关的路由与计费。'),
        )
      }

      return h(
        'div',
        { className: 'card gw-expose' },
        h(
          'div',
          { className: 'card-head' },
          h(
            'div',
            null,
            h('h3', null, '对外输出'),
            h('p', { className: 'desc' }, '控制插件在 DS Bot 里挂的 ManageAPI 提供商显示哪些模型。默认全部展示；保存后立即重写模型清单。'),
          ),
          h('div', { className: 'card-actions' }, h(Badge, null, mode === GW_EXPOSE_ALL ? '全部' : count + ' 条规则')),
        ),
        h('div', { className: 'gw-expose-body' }, head, body),
        msg
          ? h('p', { className: 'msg-line ' + (msg.kind === 'err' ? 'is-err' : 'is-ok'), role: msg.kind === 'err' ? 'alert' : 'status' }, msg.text)
          : null,
      )
    }

    /**
     * 网关 Key：一行一把，新建/重命名/停用/轮换/删除。
     *
     * 明文只在「刚建出来或刚轮换完」时显示一次（宿主写代理只在这两种响应里回传），
     * 之后列表里永远只有尾号——渲染进程里没有留完整 Key 的理由。
     */
    function GatewayKeysCard(props) {
      var gateway = props.gateway || {}
      var keys = Array.isArray(gateway.keys) ? gateway.keys : []
      var modelOptions = gateway.modelOptions || { sites: [] }
      var reload = props.reload || function () {}
      var busyPair = React.useState('')
      var busy = busyPair[0]
      var setBusy = busyPair[1]
      var msgPair = React.useState(null)
      var msg = msgPair[0]
      var setMsg = msgPair[1]
      var freshPair = React.useState(null)
      var fresh = freshPair[0]
      var setFresh = freshPair[1]
      var formPair = React.useState(false)
      var formOpen = formPair[0]
      var setFormOpen = formPair[1]
      var namePair = React.useState('')
      var name = namePair[0]
      var setName = namePair[1]
      var limitPair = React.useState('')
      var limit = limitPair[0]
      var setLimit = limitPair[1]
      var editPair = React.useState(null)
      var editing = editPair[0]
      var setEditing = editPair[1]
      var editNamePair = React.useState('')
      var editName = editNamePair[0]
      var setEditName = editNamePair[1]

      function errText(err) {
        return err && typeof err === 'object' && err.message ? err.message : String(err || '未知错误')
      }

      /** 收尾：成功后刷新快照，并把「刚出来的那一把」明文交出来显示一次。 */
      function finish(res, okText) {
        setBusy('')
        if (!res || !res.ok) {
          setMsg({ kind: 'err', text: '操作失败：' + errText(res && res.error) })
          return false
        }
        var made = res.summary && res.summary.gatewayKey
        if (made && made.key) setFresh(made)
        setMsg({
          kind: 'ok',
          text: okText + (made && made.key ? '；明文在下面显示一次，关了只剩尾号。' : '。'),
        })
        reload()
        return true
      }

      function create() {
        if (busy) return
        setBusy('new')
        setMsg(null)
        var payload = { name: String(name || '').trim() || '未命名' }
        var raw = String(limit || '').trim()
        if (raw !== '') payload.monthlyTokenLimit = Number(raw)
        writeOp('POST', '/api/gateway/keys', payload).then(function (res) {
          if (finish(res, '已创建 Key「' + payload.name + '」')) {
            setName('')
            setLimit('')
            setFormOpen(false)
          }
        })
      }

      function rename(key) {
        var next = String(editName || '').trim()
        if (!next || next === key.name) {
          setEditing(null)
          return
        }
        setBusy(key.id)
        writeOp('PATCH', '/api/gateway/keys/' + encodeURIComponent(key.id), { name: next }).then(function (res) {
          if (finish(res, '已重命名为「' + next + '」')) setEditing(null)
        })
      }

      function toggleEnabled(key) {
        if (busy) return
        setBusy(key.id)
        writeOp('PATCH', '/api/gateway/keys/' + encodeURIComponent(key.id), { enabled: key.enabled === false }).then(function (res) {
          finish(res, key.enabled === false ? '已启用「' + key.name + '」' : '已停用「' + key.name + '」')
        })
      }

      function rotate(key) {
        if (busy) return
        var ok = window.confirm(
          '轮换后「' + key.name + '」的旧 Key 立刻失效，用它接入的客户端必须换新 Key。\n\n确定轮换？',
        )
        if (!ok) return
        setBusy(key.id)
        setMsg(null)
        writeOp('POST', '/api/gateway/keys/' + encodeURIComponent(key.id) + '/rotate', {}).then(function (res) {
          finish(res, '已轮换「' + key.name + '」')
        })
      }

      function remove(key) {
        if (busy) return
        var ok = window.confirm(
          '删除后「' + key.name + '」立刻失效且无法恢复，用它接入的客户端会全部报错。\n\n确定删除？',
        )
        if (!ok) return
        setBusy(key.id)
        setMsg(null)
        writeOp('DELETE', '/api/gateway/keys/' + encodeURIComponent(key.id)).then(function (res) {
          finish(res, '已删除「' + key.name + '」')
        })
      }

      /** 保存某把 Key 的模型范围（PATCH /api/gateway/keys/:id）。 */
      function saveScope(key, modelAccess, mode) {
        if (busy) return
        setBusy(key.id)
        setMsg(null)
        writeOp('PATCH', '/api/gateway/keys/' + encodeURIComponent(key.id), { modelAccess: modelAccess }).then(function (res) {
          finish(res, mode === 'picked'
            ? '「' + (key.name || key.id) + '」的模型范围已改为自定义（' + ((modelAccess.offers || []).length) + ' 条）'
            : '「' + (key.name || key.id) + '」的模型范围已恢复为「全部」')
        })
      }

      function copyFresh() {
        if (!fresh || !fresh.key) return
        if (navigator && navigator.clipboard) navigator.clipboard.writeText(fresh.key)
        setMsg({ kind: 'ok', text: '已复制到剪贴板' })
      }

      var rows = keys.map(function (key) {
        var isEditing = editing === key.id
        var rowBusy = busy === key.id
        return h(
          'div',
          { key: key.id, className: 'gw-key-row' + (key.enabled === false ? ' is-off' : '') },
          h(
            'div',
            { className: 'gw-key-main' },
          isEditing
            ? h('input', {
                className: 'gw-key-edit',
                value: editName,
                autoFocus: true,
                disabled: rowBusy,
                onChange: function (event) {
                  setEditName(event.target.value)
                },
                onKeyDown: function (event) {
                  if (event.key === 'Enter') rename(key)
                  if (event.key === 'Escape') setEditing(null)
                },
              })
            : h('b', { className: 'gw-key-name', title: key.name }, key.name || '未命名'),
          h(
            'span',
            { className: 'ma-mono gw-key-tail', title: '完整 Key 只在新建/轮换时显示一次，之后只有尾号' },
            key.tail ? 'sk-mapi-••••' + key.tail : 'sk-mapi-••••',
          ),
          h('span', { className: 'gw-key-meta' }, gatewayDateTime(key.createdAt)),
          key.monthlyTokenLimit === null || key.monthlyTokenLimit === undefined
            ? null
            : h(Badge, null, '每月 ' + gatewayTokens(key.monthlyTokenLimit)),
          h(Badge, null, key.enabled === false ? '已停用' : '启用'),
          h('span', { className: 'grow' }),
          h(
            'div',
            { className: 'gw-key-actions' },
            isEditing
              ? [
                  h('button', { key: 'ok', type: 'button', className: 'ghost tiny', disabled: rowBusy, onClick: function () { rename(key) } }, '保存'),
                  h('button', { key: 'no', type: 'button', className: 'ghost tiny', onClick: function () { setEditing(null) } }, '取消'),
                ]
              : h(
                  'button',
                  {
                    type: 'button',
                    className: 'ghost tiny',
                    disabled: Boolean(busy),
                    onClick: function () {
                      setEditing(key.id)
                      setEditName(key.name || '')
                    },
                  },
                  '重命名',
                ),
            isEditing
              ? null
              : h(
                  'button',
                  { type: 'button', className: 'ghost tiny', disabled: Boolean(busy), onClick: function () { toggleEnabled(key) } },
                  key.enabled === false ? '启用' : '停用',
                ),
            h(
              'button',
              {
                type: 'button',
                className: 'ghost tiny',
                disabled: Boolean(busy),
                title: '换一把新 Key；旧的立刻失效',
                onClick: function () {
                  rotate(key)
                },
              },
              rowBusy ? '处理中…' : '轮换',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'ghost tiny danger',
                disabled: Boolean(busy),
                onClick: function () {
                  remove(key)
                },
              },
              '删除',
            ),
          ),
          ),
          h(GatewayKeyScope, {
            key: key.id + ':scope',
            keyRecord: key,
            options: modelOptions,
            busy: busy === key.id,
            onSave: function (modelAccess, mode) { saveScope(key, modelAccess, mode) },
          }),
        )
      })

      var form = formOpen
        ? h(
            'div',
            { className: 'gw-key-form' },
            h('input', {
              type: 'text',
              value: name,
              autoFocus: true,
              placeholder: 'Key 名称（例：pi chat）',
              disabled: busy === 'new',
              onChange: function (event) {
                setName(event.target.value)
              },
              onKeyDown: function (event) {
                if (event.key === 'Enter') create()
                if (event.key === 'Escape') setFormOpen(false)
              },
            }),
            h('input', {
              type: 'number',
              min: 0,
              value: limit,
              placeholder: '每月 token 上限（可空 = 不限）',
              disabled: busy === 'new',
              onChange: function (event) {
                setLimit(event.target.value)
              },
            }),
            h('button', { type: 'button', className: 'primary', disabled: busy === 'new', onClick: create }, busy === 'new' ? '创建中…' : '创建'),
            h('button', { type: 'button', className: 'ghost', onClick: function () { setFormOpen(false) } }, '取消'),
          )
        : null

      var freshBox =
        fresh && fresh.key
          ? h(
              'div',
              { className: 'gw-key-once', role: 'status' },
              h(
                'div',
                { className: 'gw-key-once-head' },
                h('b', null, '「' + (fresh.name || '新 Key') + '」的明文只显示这一次'),
                h('span', { className: 'hint' }, '关掉后列表里只剩尾号。要换就给这把轮换一次。'),
              ),
              h('code', { className: 'gw-key-once-value' }, fresh.key),
              h(
                'div',
                { className: 'gw-key-once-actions' },
                h('button', { type: 'button', className: 'primary', onClick: copyFresh }, '复制'),
                h('button', { type: 'button', className: 'ghost', onClick: function () { setFresh(null) } }, '我已保存，关闭'),
              ),
            )
          : null

      return h(
        'div',
        { className: 'card gw-keys' },
        h(
          'div',
          { className: 'card-head' },
          h(
            'div',
            null,
            h('h3', null, '网关 Key'),
            h(
              'p',
              { className: 'desc' },
              '客户端调 /v1 时用的凭据，按 Key 分别记账。新建后明文只显示一次；轮换和删除会让旧 Key 立刻失效。',
            ),
          ),
          h(
            'div',
            { className: 'card-actions' },
            h(Badge, null, keys.length + ' 把'),
            h(
              'button',
              {
                type: 'button',
                className: 'primary',
                onClick: function () {
                  setFormOpen(!formOpen)
                  setMsg(null)
                },
              },
              formOpen ? '收起' : '新建 Key',
            ),
          ),
        ),
        freshBox,
        form,
        keys.length
          ? h('div', { className: 'gw-key-list' }, rows)
          : h('div', { className: 'empty small' }, h('h3', null, '还没有 Key'), h('p', null, 'daemon 首次启动会自动补一把「默认 Key」；没有就新建一把。')),
        msg
          ? h(
              'p',
              { className: 'msg-line ' + (msg.kind === 'err' ? 'is-err' : 'is-ok'), role: msg.kind === 'err' ? 'alert' : 'status' },
              msg.text,
            )
          : null,
      )
    }

    /**
     * 「插件 provider（自动注册进 DSH）」卡片。
     *
     * 这里每条 provider 都是宿主 llm-pi-ai 里的原生条目（设置→模型里能直接编辑上下文窗口 /
     * 最大输出 / 输入模态 / 推理档位）。口径是「选中的每把 Key 各写一条」：**用哪把 Key 拉
     * 的 /v1/models 就写哪条的模型清单**，所以模型范围天生按该 Key 的权限隔离（Key 级
     * modelAccess 由网关裁，插件不重复算）。第一把 → `manage-api`，其余 → `manage-api-2`…
     * （按选择顺序编号，稳定后缀），取消选中就把那条整块删掉。
     */
    function gwKeyAccessSummary(item) {
      var access = item && item.modelAccess
      if (!access || typeof access !== 'object') return '全部模型'
      var models = Array.isArray(access.models) ? access.models.length : 0
      var groups = Array.isArray(access.groups) ? access.groups.length : 0
      var vendors = Array.isArray(access.providers) ? access.providers.length : 0
      if (models === 0 && groups === 0 && vendors === 0) return '全部模型'
      var parts = []
      if (models > 0) parts.push('限 ' + models + ' 个模型')
      if (groups + vendors > 0) parts.push(groups + vendors + ' 个分组')
      return parts.join(' · ')
    }

    function GatewayNativeProviderCard(props) {
      var state = props.state || {}
      var reload = props.reload || function () {}
      var gateway = state.gateway || {}
      var keys = Array.isArray(gateway.keys) ? gateway.keys : []
      var settings = state.settings || {}
      var rawSelected = Array.isArray(state.nativeProviderKeyIds)
        ? state.nativeProviderKeyIds
        : (Array.isArray(settings.nativeProviderKeyIds) ? settings.nativeProviderKeyIds : (settings.nativeProviderKeyId ? [settings.nativeProviderKeyId] : []))
      var selected = rawSelected.map(function (id) { return String(id) })
      var rawEffective = Array.isArray(state.nativeProviderKeyEffectiveIds)
        ? state.nativeProviderKeyEffectiveIds
        : (state.nativeProviderKeyEffectiveId ? [state.nativeProviderKeyEffectiveId] : [])
      var effective = rawEffective.map(function (id) { return String(id) })

      var dataPair = React.useState(null)
      var data = dataPair[0]
      var setData = dataPair[1]
      var busyPair = React.useState(false)
      var busy = busyPair[0]
      var setBusy = busyPair[1]
      var msgPair = React.useState('')
      var msg = msgPair[0]
      var setMsg = msgPair[1]

      React.useEffect(function () {
        var alive = true
        fetchJson('native-provider').then(function (res) {
          if (alive) setData(res && res.ok ? res : null)
        })
        return function () { alive = false }
      }, [])

      function errText(value) {
        if (!value) return '未知错误'
        if (typeof value === 'object') return String(value.message || JSON.stringify(value))
        return String(value)
      }

      /** 同步一次 profile；失败原因原样显示（后端中文提示是给用户看的）。 */
      function runSync(nextIds) {
        return fetchJson('native-provider/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }).then(function (res) {
          var body = (res && res.body) || {}
          var result = body.result || {}
          setData({ ok: true, enabled: body.enabled !== false, provider: body.provider || null })
          if (res && res.ok) setMsg('已同步 ' + (result.models || 0) + ' 个模型（' + (result.keyCount || 0) + ' 把 Key）')
          else setMsg('同步失败：' + errText(res && res.error ? res.error : result.error))
          reload()
        })
      }

      function sync() {
        if (busy) return
        setBusy(true)
        setMsg('')
        runSync().then(function () { setBusy(false) })
      }

      /** 保存键名/显示名：先 PATCH settings，成功再重写 profile（改名会顺手删掉旧块）。 */
      function saveNames() {
        if (busy) return
        var nextId = String(idDraft === null ? baseId : idDraft).trim()
        var nextName = String(nameDraft === null ? displayName : nameDraft).trim()
        if (!nextId || !nextName) {
          setMsg('键名和显示名都不能为空')
          return
        }
        setBusy(true)
        setMsg('')
        writeOp('PATCH', '/api/settings', { nativeProviderId: nextId, nativeProviderName: nextName }).then(function (res) {
          if (!res || !res.ok) {
            setBusy(false)
            setMsg('保存失败：' + errText(res && res.error ? res.error : ''))
            reload()
            return
          }
          setIdDraft(null)
          setNameDraft(null)
          return runSync().then(function () { setBusy(false) })
        })
      }

      /** 切换模式：先写设置，成功立刻重写 profile（per-key → merged 会顺手删掉多出来的块）。 */
      function setMode(next) {
        if (busy || next === mode) return
        setBusy(true)
        setMsg('')
        writeOp('PATCH', '/api/settings', { nativeProviderMode: next }).then(function (res) {
          if (!res || !res.ok) {
            setBusy(false)
            setMsg('保存失败：' + errText(res && res.error ? res.error : ''))
            reload()
            return
          }
          return runSync().then(function () { setBusy(false) })
        })
      }

      /** 合并模式选主 Key：DSH 一条 provider 只有一个 apiKey，所以只有它在发请求。 */
      function setPrimary(id) {
        if (busy || !id || id === primaryId) return
        setBusy(true)
        setMsg('')
        writeOp('PATCH', '/api/settings', { nativeProviderMergedKeyId: id }).then(function (res) {
          if (!res || !res.ok) {
            setBusy(false)
            setMsg('保存失败：' + errText(res && res.error ? res.error : ''))
            reload()
            return
          }
          return runSync().then(function () { setBusy(false) })
        })
      }

      /** 勾/取消一把 Key：先写设置，成功再立刻按新 Key 重写 profile；失败回滚并显示原文。 */
      function toggle(id) {
        if (busy || !id) return
        var next = selected.slice()
        var at = next.indexOf(id)
        if (at >= 0) next.splice(at, 1)
        else next.push(id)
        setBusy(true)
        setMsg('')
        writeOp('PATCH', '/api/settings', { nativeProviderKeyIds: next }).then(function (res) {
          if (!res || !res.ok) {
            setBusy(false)
            setMsg('保存失败：' + errText(res && res.error ? res.error : ''))
            // 回滚：以服务端为准（选择器直接由 state 派生，reload 即恢复真实值）
            reload()
            return
          }
          return runSync().then(function () { setBusy(false) })
        })
      }

      var mode = String((state.nativeProviderMode || settings.nativeProviderMode) || 'per-key') === 'merged' ? 'merged' : 'per-key'
      // 输出到 DSH 的键名/显示名（后端存与校验，改名迁移与冲突保护在写入层）
      var baseId = String(state.nativeProviderId || settings.nativeProviderId || 'manage-api')
      var displayName = String(state.nativeProviderName || settings.nativeProviderName || 'ManageAPI')
      var idDraftPair = React.useState(null)
      var idDraft = idDraftPair[0]
      var setIdDraft = idDraftPair[1]
      var nameDraftPair = React.useState(null)
      var nameDraft = nameDraftPair[0]
      var setNameDraft = nameDraftPair[1]
      var primaryId = String(state.nativeProviderMergedKeyEffectiveId || settings.nativeProviderMergedKeyId || '')

      var provider = (data && data.provider) || null
      var conflict = Boolean(provider && provider.state === 'conflict')
      var enabled = data ? data.enabled !== false : true
      var stateName = provider ? String(provider.state || 'idle') : 'idle'
      var label
      if (!enabled || stateName === 'manual') label = '已关闭，profile 里那块你自己管'
      else if (stateName === 'synced') label = '已同步 ' + (provider.models || 0) + ' 个模型'
      else if (stateName === 'deferred') label = '等宿主空闲再写（HMR 占用中）'
      else if (stateName === 'no-key') label = '未同步：网关里还没有可用 Key'
      else if (stateName === 'failed' || stateName === 'unavailable') label = '未同步：' + (provider.error || '未知原因')
      else label = '还没同步（等 daemon 就绪）'

      var summary = ''
      if (provider && Array.isArray(provider.providers) && provider.providers.length) {
        summary = '已同步：' + provider.providers.map(function (item) {
          return String(item.providerId || '') + '(' + (item.models || 0) + ')'
        }).join(' / ')
      }

      return h('div', { className: 'card gw-native-provider' },
        h('h3', { className: 'section-title' }, '插件 provider（自动注册进 DSH）'),
        h('div', { className: 'gw-native-status' },
          h('span', { className: 'hint', style: { margin: 0 } }, label),
          summary ? h('span', { className: 'dim' }, summary) : null,
          msg ? h('span', { className: 'hint', style: { margin: 0 } }, msg) : null,
          h('span', { className: 'grow' }),
          h('button', { type: 'button', className: 'ghost tiny', disabled: busy, onClick: sync }, busy ? '同步中…' : '立即同步')),
        h('div', { className: 'gw-native-name' },
          h('label', { className: 'gw-native-field' },
            h('span', { className: 'dim' }, '键名'),
            h('input', {
              type: 'text',
              className: 'mono' + (conflict ? ' is-invalid' : ''),
              value: idDraft === null ? baseId : idDraft,
              disabled: busy,
              spellCheck: false,
              title: '写进 DSH 的 provider id，只能用 a-z 0-9 -',
              onChange: function (event) { setIdDraft(event.target.value) },
            })),
          h('label', { className: 'gw-native-field' },
            h('span', { className: 'dim' }, '显示名'),
            h('input', {
              type: 'text',
              value: nameDraft === null ? displayName : nameDraft,
              disabled: busy,
              maxLength: 40,
              onChange: function (event) { setNameDraft(event.target.value) },
            })),
          h('button', { type: 'button', className: 'ghost tiny', disabled: busy, onClick: saveNames }, '保存名称')),
        conflict
          ? h('p', { className: 'hint', style: { margin: 0 } }, '键名已被其它 provider 占用：' + ((data && data.provider && data.provider.error) || baseId))
          : null,
        h('div', { className: 'gw-native-mode' },
          h('label', { className: 'gw-native-mode-opt' },
            h('input', { type: 'radio', name: 'gw-native-mode', checked: mode === 'per-key', disabled: busy, onChange: function () { setMode('per-key') } }),
            '按 Key 分条'),
          h('label', { className: 'gw-native-mode-opt' },
            h('input', { type: 'radio', name: 'gw-native-mode', checked: mode === 'merged', disabled: busy, onChange: function () { setMode('merged') } }),
            '合并成一条')),
        mode === 'merged'
          ? h('div', { className: 'gw-native-primary' },
              h('span', { className: 'hint', style: { margin: 0 } }, '主 Key'),
              h('select', {
                value: primaryId,
                disabled: busy,
                onChange: function (event) { setPrimary(event.target.value) },
              }, keys.map(function (item, index) {
                var id = String((item && item.id) || '')
                return h('option', { key: id || 'k' + index, value: id }, (item && (item.label || item.name)) || 'Key ' + (index + 1))
              })),
              h('span', { className: 'hint', style: { margin: 0 } }, '合并后只有主 Key 在发请求；并集里超出它权限的模型会被网关拒。建议选全权限 Key。'))
          : null,
        keys.length === 0
          ? h('p', { className: 'hint', style: { margin: 0 } }, '网关里还没有 Key。')
          : h('div', { className: 'gw-native-keys' }, keys.map(function (item, index) {
              var id = String((item && item.id) || '')
              var at = selected.indexOf(id)
              var on = at >= 0
              var providerId = at === 0 ? 'manage-api' : (at > 0 ? 'manage-api-' + (at + 1) : '')
              return h('label', {
                key: id || 'k' + index,
                className: 'gw-native-key' + (on ? ' is-on' : ''),
                title: providerId ? '选中后写进 DSH 的 ' + providerId : '选中后写进 DSH（按选择顺序编号）',
              },
                h('input', { type: 'checkbox', checked: on, disabled: busy, onChange: function () { toggle(id) } }),
                h('b', null, (item && (item.label || item.name)) || 'Key ' + (index + 1)),
                h('span', { className: 'dim' }, gwKeyAccessSummary(item)),
                effective.indexOf(id) >= 0 ? h('span', { className: 'badge' }, '生效中') : null,
                on ? h('span', { className: 'badge ok' }, providerId) : null)
            })),
        h('p', { className: 'hint', style: { margin: 0 } },
          selected.length === 0
            ? '没选任何 Key → 自动挑第一把可用。'
            : (mode === 'merged'
              ? '合并模式：所有选中 Key 的模型取并集写进一条 manage-api，发请求用主 Key。'
              : '每把各写一条：manage-api / manage-api-2…；Key 的模型范围决定它会输出哪些模型。')))
    }

    function GatewayView(props) {
      var env = gatewayEnv(props)
      var state = env.state || {}
      var gateway = state.gateway || {}
      var api = env.api || {}
      var reload = env.reload

      var health = (api && api.health) || (props && props.health) || {}
      var daemonPort = (health.daemon && health.daemon.port) || (api && api.port) || 4319
      var baseUrl = 'http://127.0.0.1:' + daemonPort + '/v1'

      var routing = Array.isArray(state.routing) ? state.routing : []
      var offers = Array.isArray(state.offers) ? state.offers : []
      var okCount = 0
      for (var i = 0; i < routing.length; i++) if (routing[i] && routing[i].outcome === 'ok') okCount++

      // 最近请求：只看「哪个模型 → 选中哪个站点」以及耗时/结果。
      var logHeads = [
        '时间',
        '请求模型',
        '选中站点',
        { label: 'token', num: true },
        { label: '尝试', num: true },
        { label: '首字', num: true },
        { label: '耗时', num: true },
        '结果',
      ]

      var logRows = []
      var recent = routing.slice().reverse().slice(0, 200)
      for (var r = 0; r < recent.length; r++) {
        var row = recent[r]
        if (!row) continue
        var usage = row.usage || {}
        var tokens = (Number(usage.input) || 0) + (Number(usage.output) || 0)
        var selected = row.chosenOfferId
          ? gatewayGroupChip(offers, row.chosenProviderId, row.chosenGroup)
          : h('span', { className: 'vchip vchip-free' }, row.pool === 'free' ? '免费通道' : '未选中')
        var ok = row.outcome === 'ok'
        logRows.push({
          cells: [
            { cls: 'mono dim', node: gatewayDateTime(row.ts) },
            h('span', { className: 'mono' }, row.model || '—'),
            selected,
            { num: true, node: tokens ? gatewayTokens(tokens) : '—' },
            { num: true, node: String(row.attempts == null ? 1 : row.attempts) },
            { num: true, node: row.ttftMs == null ? '—' : Math.round(row.ttftMs) + 'ms' },
            { num: true, node: row.latencyMs == null ? '—' : (row.latencyMs / 1000).toFixed(1) + 's' },
            h(Badge, { tone: ok ? '' : 'danger' }, ok ? '成功' : '失败'),
          ],
        })
      }

      var logTable = logRows.length
        ? h(Table, { heads: logHeads, rows: logRows, scroll: true })
        : h('div', { className: 'empty' }, '还没有请求经过网关')

      var logBlock = h('div', { className: 'table-wrap' },
        h('h3', { className: 'section-title' }, '最近请求'),
        h('div', { className: 'group-head' }, '路由决策', h('span', { className: 'hint' }, okCount + ' / ' + routing.length + ' 成功')),
        logTable,
      )

      // 一页一主任务：这页的主动作是「网关 + Key」，模型接入与最近请求是它下面的次级块。
      return h('section', { className: 'view' },
        h('div', { className: 'view-head' },
          h('div', null,
            h('h2', null, '接入'),
            h('p', { className: 'desc' }, '网关开没开、Key 有哪几把；把模型接进 DSH，并看每个请求走到了哪个站。'),
          ),
          h('div', { className: 'view-actions' }, h('button', { className: 'ghost', onClick: reload }, '刷新')),
        ),
        h(GatewayStatusBar, { gateway: gateway, baseUrl: baseUrl, reload: reload }),
        h(GatewayNativeProviderCard, { state: state, reload: reload }),
        h(GatewayKeysCard, { gateway: gateway, reload: reload }),
        h(GatewayExposeCard, { gateway: gateway, reload: reload, aliasIndex: groupAliasIndex(offers) }),
        h(
          'div',
          { className: 'card gw-ops' },
          h(
            'div',
            { className: 'card-head' },
            h(
              'div',
              null,
              h('h3', null, '运行指标与审计日志'),
              h('p', { className: 'desc' }, '后端接口（/api/metrics 与 /api/audit）还在做。这一版只留入口，不显示任何数据，也不猜数字。'),
            ),
          ),
          h(
            'div',
            { className: 'gw-ops-actions' },
            h('button', { type: 'button', className: 'ghost', disabled: true, title: '等待后端 GET /api/metrics' }, '运行指标 · 等待后端接口'),
            h('button', { type: 'button', className: 'ghost', disabled: true, title: '等待后端 GET /api/audit' }, '审计日志 · 等待后端接口'),
          ),
        ),
        h(AutoDshCard, { state: props.state, api: api, baseUrl: baseUrl }),
        logBlock,
      )
    }
