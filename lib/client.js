// dsh-manage-api — Client 半边（手写 bundle，无构建步骤）。
//
// ## 视觉语言
//
// 直接沿用 ManageAPI 网页版（`web/style.css` 的作用域化副本，见 lib/theme.js）：
// 同样的 token（灰底 + 单一青色强调色、12px 圆角、5 档字阶）、同样的
// .topbar / .card / .table-wrap / .stats / .badge / .notice 结构。
// 所有选择器都挂在 `.ma-root` 下，注入宿主页面不会污染宿主样式。
//
// 为什么不用 iframe：宿主明确禁止，且 iframe 里拿不到主题 token、明暗切换和 locale。
// 所以这里是「把网页版的样式搬过来 + 把 DOM 用 React 重写一遍」。
//
// ## 运行环境
//
// client 跑在沙箱渲染进程：sandbox:true / contextIsolation:true / nodeIntegration:false
// → 没有 process、读不了盘。所有数据都走 host 的 /api/manage-api/* route。
// 每一处 fetch 都必须兜底：任何一环失败只应"少一块内容"，绝不能让整页崩。
window.__ModuleLoader__.load({
  id: 'dsh-manage-api',
  factory: function (require) {
    'use strict'

    var React = require('react')
    var h = React.createElement
    var name = 'dsh-manage-api'
    // slots 是硬依赖：写在 inject 里，宿主会等它就绪再激活本插件。
    var inject = ['slots']

    var API_PREFIX = 'manage-api'

    // ── 样式（由 tools/vendor-theme.mjs 从 ManageAPI/web/style.css 生成） ──
    // >>> theme:begin
    // 由 tools/embed-theme.mjs 从 lib/theme.js 灌入，请勿手改这一段。
    var THEME_CSS = ".ma-root { --bg: #fafafa; --surface: #ffffff; --surface-2: #fbfbfc; --hover: #f4f4f5; --code-bg: #f4f4f5; --divider: #f0f0f2; --border: #e6e6e9; --border-strong: #d4d4d9; --text: #14161a; --muted: #616a76; --faint: #949ba6; --accent: #0f766e; --accent-soft: #ecfdf5; --accent-mid: #99f6e4; --success: #0f9d6b; --success-soft: #f1fbf6; --row-cheapest-hover: #f0fbf6; --danger: #b42318; --danger-strong: #e0483f; --danger-soft: #fef3f2; --warn: #92400e; --warn-strong: #e0a216; --warn-soft: #fffaeb; --manual: #c2410c; --manual-soft: #fff7ed; --manual-border: #fed7aa; --info: #3b5bdb; --info-soft: #eef1fd; --info-border: #d9e0fb; --radius: 12px; --shadow: 0 1px 2px rgba(16, 24, 40, 0.04); --topbar-bg: rgba(255, 255, 255, 0.86); --warn-border: #f2e2be; --danger-border: #f2d7d4; --alert-desc: #5a636e; --alarm-bg: #b42318; --alarm-border: #8f1b11; --alarm-fg: #ffffff; --alarm-fg-dim: rgba(255, 255, 255, 0.76); --alarm-row-bg: rgba(255, 255, 255, 0.15); --fs-1: 11px; --fs-2: 12px; --fs-3: 13px; --fs-4: 15px; --fs-5: 22px; --quota-track: #eff0f2; --quota-fill: #0f9d6b; --quota-warn: #e0a216; --quota-empty: #c9ced6; }\n.ma-root[data-ma-theme='dark'] { --bg: #0b0d10; --surface: #111418; --surface-2: #14181d; --hover: #191e24; --code-bg: #171b21; --divider: #1b2027; --border: #232a32; --border-strong: #333c46; --text: #e8edf3; --muted: #98a4b3; --faint: #6b7787; --accent: #34d399; --accent-soft: rgba(52, 211, 153, 0.10); --accent-mid: rgba(52, 211, 153, 0.40); --success: #34d399; --success-soft: rgba(52, 211, 153, 0.07); --row-cheapest-hover: rgba(52, 211, 153, 0.08); --danger: #f87171; --danger-strong: #ef4444; --danger-soft: rgba(248, 113, 113, 0.10); --warn: #fbbf24; --warn-strong: #f59e0b; --warn-soft: rgba(251, 191, 36, 0.10); --manual: #fb923c; --manual-soft: rgba(251, 146, 60, 0.12); --manual-border: rgba(251, 146, 60, 0.32); --info: #93a7f8; --info-soft: rgba(147, 167, 248, 0.14); --info-border: rgba(147, 167, 248, 0.30); --shadow: 0 1px 2px rgba(0, 0, 0, 0.40); --topbar-bg: rgba(11, 13, 16, 0.86); --warn-border: rgba(251, 191, 36, 0.28); --danger-border: rgba(248, 113, 113, 0.42); --alert-desc: rgba(255, 255, 255, 0.76); --alarm-bg: rgba(239, 68, 68, 0.14); --alarm-border: rgba(239, 68, 68, 0.55); --alarm-fg: #fca5a5; --alarm-fg-dim: rgba(252, 165, 165, 0.72); --alarm-row-bg: rgba(239, 68, 68, 0.16); --quota-track: #222a33; --quota-fill: #34d399; --quota-warn: #fbbf24; --quota-empty: #3a4450; color-scheme: dark; }\n.ma-root, .ma-root * { box-sizing: border-box; }\n.ma-root { margin: 0; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, \"Segoe UI\", system-ui, \"Microsoft YaHei\", sans-serif; font-size: 13px; line-height: 1.62; font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased; }\n.ma-root h1, .ma-root h2, .ma-root h3 { margin: 0; font-weight: 500; }\n.ma-root button { font: inherit; cursor: pointer; border: 1px solid var(--border-strong); background: var(--surface); color: var(--text); padding: 5px 11px; border-radius: 8px; transition: background 0.15s, border-color 0.15s, color 0.15s; }\n.ma-root button:hover { background: var(--hover); }\n.ma-root button:active { background: var(--code-bg); }\n.ma-root button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }\n.ma-root button.primary:hover { background: #0d655d; border-color: #0d655d; }\n.ma-root[data-ma-theme='dark'] button.primary { color: #06231b; }\n.ma-root[data-ma-theme='dark'] button.primary:hover { background: #6ee7b7; border-color: #6ee7b7; }\n.ma-root button.ghost { border-color: transparent; color: var(--muted); padding: 4px 8px; }\n.ma-root button.ghost:hover { background: var(--hover); color: var(--text); }\n.ma-root button.danger { color: var(--danger); border-color: var(--danger-border); }\n.ma-root button.danger:hover { background: var(--danger-soft); border-color: var(--danger); }\n.ma-root button:disabled { opacity: 0.5; cursor: default; }\n.ma-root button.is-busy { opacity: 0.6; pointer-events: none; position: relative; }\n.ma-root button.is-busy::after { content: ''; display: inline-block; width: 10px; height: 10px; margin-left: 6px; vertical-align: -1px; border-radius: 50%; border: 2px solid currentColor; border-top-color: transparent; animation: ma-busy-spin 0.7s linear infinite; }\n@keyframes ma-busy-spin { to { transform: rotate(360deg); } }\n.ma-root input, .ma-root select { font: inherit; color: inherit; background: var(--surface); border: 1px solid var(--border-strong); border-radius: 8px; padding: 5px 9px; width: 100%; transition: border-color 0.15s, box-shadow 0.15s; }\n.ma-root input:focus, .ma-root select:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }\n.ma-root .shell { display: flex; height: 100vh; overflow: hidden; }\n.ma-root .sidebar { width: 216px; flex-shrink: 0; background: var(--bg); border-right: 1px solid var(--border); display: flex; flex-direction: column; padding: 14px 0 12px; }\n.ma-root .brand { display: flex; align-items: center; gap: 9px; padding: 0 16px 18px; }\n.ma-root .logo { width: 26px; height: 26px; display: grid; place-items: center; border-radius: 7px; background: linear-gradient(140deg, var(--accent), #115e59); color: #fff; flex-shrink: 0; box-shadow: none; }\n.ma-root .logo svg { width: 16px; height: 16px; }\n.ma-root .brand-text { display: flex; flex-direction: column; line-height: 1.25; }\n.ma-root .brand h1 { font-size: 13px; font-weight: 600; letter-spacing: 0.2px; }\n.ma-root .brand .sub { color: var(--faint); font-size: 11px; }\n.ma-root .nav { display: flex; flex-direction: column; gap: 2px; padding: 0 10px; flex: 1; overflow-y: auto; }\n.ma-root .nav button { display: flex; align-items: center; gap: 10px; border: 1px solid transparent; background: none; text-align: left; padding: 7px 9px; border-radius: 8px; color: var(--muted); font-size: 13px; position: relative; transition: background 0.12s, color 0.12s, border-color 0.12s; }\n.ma-root .nav button svg { width: 16px; height: 16px; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; flex-shrink: 0; opacity: 0.7; }\n.ma-root .nav-text { display: flex; flex-direction: column; line-height: 1.3; min-width: 0; }\n.ma-root .nav-title { font-size: 13px; }\n.ma-root .nav-desc { font-size: 11px; color: var(--faint); margin-top: 1px; white-space: nowrap; }\n.ma-root .nav button:hover { background: var(--hover); color: var(--text); }\n.ma-root .nav button:hover svg { opacity: 1; }\n.ma-root .nav button.active { background: var(--surface); border-color: var(--border); color: var(--text); font-weight: 500; box-shadow: var(--shadow); }\n.ma-root .nav button.active svg { opacity: 1; color: var(--accent); }\n.ma-root .nav button.active .nav-desc { color: var(--accent); opacity: 0.7; }\n.ma-root .sidebar-foot { margin-top: auto; padding: 10px 10px 4px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 2px; }\n.ma-root .side-link { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 10px; border: none; background: none; border-radius: 9px; color: var(--muted); font-size: 13px; text-align: left; cursor: pointer; transition: background 0.12s, color 0.12s; }\n.ma-root .side-link:hover { background: var(--hover); color: var(--text); }\n.ma-root .side-link svg { width: 17px; height: 17px; flex: none; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }\n.ma-root .side-link span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.ma-root .notify-text .notify-meta { font-size: 11px; color: var(--faint); }\n.ma-root .side-duo { display: flex; gap: 4px; }\n.ma-root .side-duo > * { flex: 1; min-width: 0; }\n.ma-root .side-lang { display: block; }\n.ma-root .sidebar-foot .lang-btn { width: 100%; justify-content: center; gap: 7px; height: auto; padding: 9px 8px; border: none; background: none; border-radius: 9px; color: var(--muted); font-size: 13px; font-weight: normal; letter-spacing: normal; }\n.ma-root .sidebar-foot .lang-btn:hover { background: var(--hover); color: var(--text); }\n.ma-root .sidebar-foot .lang-btn svg { width: 16px; height: 16px; flex: none; }\n.ma-root .sidebar-foot .lang-btn #lang-label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.ma-root .sidebar-foot .lang-chev { width: 13px; height: 13px; flex: none; }\n.ma-root .side-lang.open .lang-chev { transform: rotate(180deg); }\n.ma-root .sidebar-foot .lang-menu { top: auto; bottom: calc(100% + 6px); left: 10px; right: auto; }\n.ma-root .sidebar.collapsed .side-duo { flex-direction: column; gap: 2px; }\n.ma-root .sidebar.collapsed .side-lang .lang-btn { justify-content: center; padding: 9px 0; }\n.ma-root .sidebar.collapsed .side-lang #lang-label { display: none; }\n.ma-root .sidebar { transition: width 0.18s ease; }\n.ma-root .sidebar.collapsed { width: 64px; }\n.ma-root .sidebar.collapsed .brand { justify-content: center; padding: 0 0 18px; }\n.ma-root .sidebar.collapsed .brand-text { display: none; }\n.ma-root .sidebar.collapsed .nav { padding: 0 8px; }\n.ma-root .sidebar.collapsed .nav-text { display: none; }\n.ma-root .sidebar.collapsed .nav button { justify-content: center; padding: 9px 0; }\n.ma-root .sidebar.collapsed .nav button.active::before { left: -8px; }\n.ma-root .sidebar.collapsed .sidebar-foot { padding: 10px 8px 4px; }\n.ma-root .sidebar.collapsed .side-link { justify-content: center; padding: 9px 0; }\n.ma-root .sidebar.collapsed .side-link span { display: none; }\n.ma-root .sidebar.collapsed #sidebar-toggle svg { transform: rotate(180deg); }\n.ma-root .modal { position: fixed; inset: 0; z-index: 100; display: grid; place-items: center; }\n.ma-root .modal[hidden] { display: none; }\n.ma-root .modal-backdrop { position: absolute; inset: 0; background: rgba(15, 26, 23, 0.32); backdrop-filter: blur(2px); }\n.ma-root .modal-panel { position: relative; width: min(700px, calc(100vw - 40px)); max-height: min(740px, calc(100vh - 60px)); background: var(--surface); border-radius: 14px; box-shadow: 0 20px 50px rgba(15, 26, 23, 0.18); display: flex; flex-direction: column; overflow: hidden; }\n.ma-root .modal-head { display: flex; align-items: center; justify-content: space-between; padding: 15px 20px; border-bottom: 1px solid var(--border); flex-shrink: 0; }\n.ma-root .modal-head h3 { font-size: 15px; font-weight: 600; }\n.ma-root .diagnose-text { width: 100%; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.55; color: var(--text); background: var(--code-bg); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }\n.ma-root .modal-body { padding: 18px 22px 26px; overflow-y: auto; font-size: 13px; line-height: 1.95; color: var(--muted); }\n.ma-root .modal-body p { margin: 0; }\n.ma-root .modal-body h4 { margin: 20px 0 6px; font-size: 13px; color: var(--text); font-weight: 600; }\n.ma-root .modal-body h5 { margin: 14px 0 4px; font-size: 13px; color: var(--accent); font-weight: 600; }\n.ma-root .modal-body h5 + p { margin-top: 0; }\n.ma-root .modal-body b { color: var(--text); font-weight: 500; }\n.ma-root .modal-body code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: var(--code-bg); padding: 1px 5px; border-radius: 4px; color: var(--text); }\n.ma-root .gs-panel { width: min(520px, calc(100vw - 40px)); max-height: min(680px, calc(100vh - 80px)); }\n.ma-root .gs-panel.gs-panel-wide { width: min(660px, calc(100vw - 40px)); }\n.ma-root .ud-panel { width: min(1120px, calc(100vw - 40px)); max-height: min(760px, calc(100vh - 60px)); }\n.ma-root .gw-model-panel { width: min(760px, calc(100vw - 32px)); max-height: min(820px, calc(100vh - 40px)); display: flex; flex-direction: column; }\n.ma-root .gw-model-panel .modal-body { min-height: 0; }\n.ma-root .gw-model-toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; color: var(--text); }\n.ma-root .gw-model-toolbar strong { white-space: nowrap; font-size: 13px; }\n.ma-root .gw-model-enable { display: flex; align-items: center; gap: 8px; color: var(--text); }\n.ma-root .gw-model-enable input { margin: 0; }\n.ma-root .gw-model-tree { max-height: 58vh; overflow: auto; margin-top: 12px; border: 1px solid var(--border); border-radius: 6px; padding: 4px 10px; }\n.ma-root .gw-model-node { min-width: 0; }\n.ma-root .gw-model-site + .gw-model-site { border-top: 1px solid var(--divider); }\n.ma-root .gw-model-row { display: flex; align-items: center; gap: 6px; min-height: 34px; min-width: 0; }\n.ma-root .gw-model-expand { flex: none; width: 24px; height: 26px; padding: 0; border: 0; background: transparent; color: var(--muted); font-size: 17px; line-height: 1; }\n.ma-root .gw-model-expand:hover { background: var(--hover); }\n.ma-root .gw-model-count { flex: none; color: var(--faint); font-size: 11px; font-variant-numeric: tabular-nums; }\n.ma-root .gw-model-children { margin-left: 24px; padding-left: 10px; border-left: 1px solid var(--border); }\n.ma-root .gw-model-option { display: flex; align-items: flex-start; gap: 7px; padding: 5px 0; line-height: 1.4; cursor: pointer; overflow-wrap: anywhere; min-width: 0; flex: 1; margin: 0; color: var(--text); }\n.ma-root .gw-model-option span { min-width: 0; overflow-wrap: anywhere; }\n.ma-root .gw-model-leaf { font-size: 12px; }\n.ma-root .gw-model-group + .gw-model-group { border-top: 1px solid var(--divider); }\n.ma-root .gw-model-option input { width: auto; flex: none; margin-top: 2px; }\n.ma-root .modal-foot { display: flex; justify-content: flex-end; gap: 8px; padding: 10px 22px 16px; border-top: 1px solid var(--border); }\n.ma-root .ud-seg { margin-bottom: 12px; }\n.ma-root .ud-stats { grid-template-columns: repeat(auto-fit, minmax(116px, 1fr)); gap: 8px; margin-bottom: 10px; }\n.ma-root .ud-stats .stat { padding: 9px 12px 11px; }\n.ma-root .ud-stats .stat .v { font-size: 17px; }\n.ma-root .ud-table { margin-top: 6px; }\n.ma-root .ud-table th, .ma-root .ud-table td { white-space: nowrap; padding-left: 8px; padding-right: 8px; }\n.ma-root .ud-table td.ud-model { max-width: 190px; overflow: hidden; text-overflow: ellipsis; }\n.ma-root .ud-table tr.ud-bad td { background: var(--danger-soft); }\n.ma-root .ud-note { margin: 0 0 4px; font-size: 11px; color: var(--faint); line-height: 1.7; }\n.ma-root .ud-empty { padding: 26px 0; text-align: center; color: var(--faint); }\n.ma-root .ud-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 0 0 10px; }\n.ma-root .ud-filter { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; color: var(--faint); }\n.ma-root .ud-filter select { width: auto; max-width: 240px; padding: 3px 6px; font-size: 12px; border-radius: 7px; }\n.ma-root .ud-subtotal { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 8px 12px; margin-bottom: 10px; background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; font-size: 12px; color: var(--faint); }\n.ma-root .ud-subtotal-title { font-weight: 500; color: var(--text); }\n.ma-root .ud-sub b { color: var(--text); font-weight: 600; }\n.ma-root .gs-head { display: flex; flex-direction: column; gap: 2px; min-width: 0; }\n.ma-root .gs-head .hint { margin: 0; font-size: 11px; color: var(--faint); }\n.ma-root .gs-head h3 { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }\n.ma-root .gs-body { padding: 14px 20px 20px; line-height: 1.55; }\n.ma-root .gs-meta { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }\n.ma-root .gs-meta .hint { margin: 0; font-size: 11px; }\n.ma-root .gs-seg { margin-bottom: 10px; }\n.ma-root .gs-list { display: flex; flex-direction: column; }\n.ma-root .gs-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 7px 2px; border-bottom: 1px solid var(--divider); min-width: 0; }\n.ma-root .gs-row:last-child { border-bottom: none; }\n.ma-root .gs-name { font-size: 12.5px; color: var(--text); overflow-wrap: anywhere; }\n.ma-root .gs-row.is-ignored .gs-name { color: var(--faint); }\n.ma-root .gs-row.is-ignored .gs-price { color: var(--faint); }\n.ma-root .pricing-grip { display: inline-flex; align-items: center; flex: none; color: var(--faint); cursor: grab; border-radius: 4px; padding: 2px; }\n.ma-root .pricing-grip:hover { color: var(--text); background: var(--hover); }\n.ma-root .pricing-grip:active { cursor: grabbing; }\n.ma-root .pricing-grip svg { width: 13px; height: 13px; }\n.ma-root .table-wrap.dragging { opacity: 0.45; }\n.ma-root .table-wrap.drop-before .group-head { box-shadow: inset 0 3px 0 var(--accent); }\n.ma-root .table-wrap.drop-after .group-head { box-shadow: inset 0 -3px 0 var(--accent); }\n.ma-root .ig-chip { cursor: pointer; border: 1px solid transparent; font: inherit; font-size: 11px; line-height: 1.6; transition: background 0.15s, border-color 0.15s, color 0.15s; }\n.ma-root .ig-chip.ig-on { background: var(--divider); color: var(--faint); border-color: var(--divider); }\n.ma-root .ig-chip.ig-on:hover { color: var(--text); border-color: var(--border-strong); }\n.ma-root .ig-chip.ig-off { background: var(--warn-soft); color: var(--warn); border-color: var(--warn-border); }\n.ma-root .ig-chip.ig-off:hover { background: var(--warn-border); }\n.ma-root .ig-chip.ig-exc { background: transparent; color: var(--warn); border: 1px dashed var(--warn-border); }\n.ma-root .ig-chip.ig-exc:hover { background: var(--warn-soft); }\n.ma-root .gs-price { margin-left: auto; font-size: 12px; white-space: nowrap; }\n.ma-root .gs-price .sub { font-size: 10px; color: var(--faint); }\n.ma-root .gs-unpriced { color: var(--faint); }\n.ma-root .gs-sep { color: var(--faint); }\n.ma-root .gs-foot { margin: 12px 0 0; font-size: 11px; }\n.ma-root .contact-intro { display: flex; align-items: center; gap: 14px; padding-bottom: 18px; margin-bottom: 18px; border-bottom: 1px solid var(--border); }\n.ma-root .contact-logo { width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; background: linear-gradient(135deg, var(--accent), #14b8a6); color: #fff; flex-shrink: 0; box-shadow: 0 3px 10px rgba(15, 110, 86, 0.2); }\n.ma-root .contact-logo svg { width: 22px; height: 22px; }\n.ma-root .contact-name { font-size: 15px; font-weight: 600; color: var(--text); }\n.ma-root .contact-tagline { font-size: 12px; color: var(--faint); margin-top: 2px; }\n.ma-root .contact-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }\n.ma-root .contact-card { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; cursor: pointer; background: var(--surface); transition: border-color 0.15s, background 0.15s, transform 0.1s; }\n.ma-root .contact-card:hover { border-color: var(--accent-mid); background: var(--accent-soft); }\n.ma-root .contact-card:active { transform: scale(0.985); }\n.ma-root .contact-icon { width: 34px; height: 34px; border-radius: 9px; display: grid; place-items: center; background: var(--hover); color: var(--muted); flex-shrink: 0; transition: background 0.15s, color 0.15s; }\n.ma-root .contact-card:hover .contact-icon { background: #fff; color: var(--accent); }\n.ma-root .contact-icon svg { width: 17px; height: 17px; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }\n.ma-root .contact-text { display: flex; flex-direction: column; min-width: 0; }\n.ma-root .contact-text b { font-size: 13px; font-weight: 500; color: var(--text); }\n.ma-root .contact-text span { font-size: 11px; color: var(--faint); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.ma-root .contact-note { margin-top: 18px !important; font-size: 12px !important; color: var(--faint) !important; }\n.ma-root .contact-empty { font-size: 12px; color: var(--faint); line-height: 1.9; }\n.ma-root .contact-empty code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: var(--code-bg); padding: 1px 5px; border-radius: 4px; }\n@media (max-width: 560px) {\n  .ma-root .contact-grid { grid-template-columns: 1fr; }\n}\n.ma-root .doc { max-width: 800px; font-size: 13px; line-height: 1.95; color: var(--muted); }\n.ma-root .doc-lead { font-size: 13px; color: var(--text); margin: 0 0 22px; }\n.ma-root .doc-h3 { font-size: 15px; font-weight: 600; color: var(--text); margin: 34px 0 10px; padding-top: 20px; border-top: 1px solid var(--border); }\n.ma-root .doc-h3:first-of-type { border-top: none; padding-top: 0; margin-top: 24px; }\n.ma-root .doc-h4 { font-size: 13px; font-weight: 600; color: var(--accent); margin: 20px 0 6px; }\n.ma-root .doc p { margin: 0 0 10px; }\n.ma-root .doc b { color: var(--text); font-weight: 500; }\n.ma-root .doc code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: var(--code-bg); padding: 1px 5px; border-radius: 4px; color: var(--text); }\n.ma-root .doc-steps { margin: 0 0 10px; padding-left: 22px; }\n.ma-root .doc-steps li { margin-bottom: 6px; }\n.ma-root .doc-note { margin: 12px 0; padding: 8px 12px; border-left: 2px solid var(--accent); background: var(--accent-soft); border-radius: 0 6px 6px 0; color: var(--muted); }\n.ma-root .doc-note a { color: var(--accent); }\n.ma-root .help-panel { width: min(920px, calc(100vw - 40px)); height: min(760px, calc(100vh - 60px)); }\n.ma-root .help-body { display: flex; flex: 1; min-height: 0; }\n.ma-root .help-toc { width: 186px; flex-shrink: 0; border-right: 1px solid var(--border); overflow-y: auto; padding: 12px 8px 20px; background: var(--surface-2); }\n.ma-root .toc-item { display: block; width: 100%; text-align: left; padding: 5px 10px; border: none; background: none; font-size: 12px; color: var(--muted); border-radius: 6px; cursor: pointer; transition: background 0.12s, color 0.12s; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.ma-root .toc-item.lvl1 { font-weight: 500; color: var(--text); margin-top: 6px; }\n.ma-root .toc-item.lvl2 { padding-left: 20px; font-size: 12px; color: var(--faint); }\n.ma-root .toc-item:hover { background: var(--hover); }\n.ma-root .toc-item.active { background: var(--accent-soft); color: var(--accent); }\n.ma-root .help-content { flex: 1; overflow-y: auto; padding: 18px 26px 34px; }\n.ma-root .help-content .doc { max-width: none; }\n.ma-root .ghost-btn { font-size: 12px; color: var(--faint); text-decoration: none; padding: 4px 8px; border-radius: 6px; }\n.ma-root .ghost-btn:hover { background: var(--hover); color: var(--muted); }\n.ma-root main { flex: 1; min-width: 0; display: flex; flex-direction: column; overflow: hidden; }\n.ma-root .topbar { height: 52px; flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 0 28px; background: var(--topbar-bg); backdrop-filter: blur(10px); border-bottom: 1px solid var(--border); z-index: 10; }\n.ma-root .topbar-left { display: flex; align-items: baseline; gap: 12px; min-width: 0; }\n.ma-root .topbar-left h2 { font-size: 15px; font-weight: 600; letter-spacing: 0.2px; }\n.ma-root .topbar-sub { font-size: 12px; color: var(--faint); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.ma-root .topbar-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }\n.ma-root .notify-wrap { position: relative; }\n.ma-root .notify-btn { position: relative; width: 32px; height: 32px; display: grid; place-items: center; padding: 0; border: 1px solid var(--border); background: var(--surface); border-radius: 8px; color: var(--muted); }\n.ma-root .notify-btn:hover { background: var(--hover); color: var(--text); }\n.ma-root .notify-btn svg { width: 16px; height: 16px; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }\n.ma-root .notify-btn .nb-alert { display: none; }\n.ma-root .notify-btn.is-alert .nb-bell { display: none; }\n.ma-root .notify-btn.is-alert .nb-alert { display: block; }\n.ma-root .notify-btn.is-alert { color: var(--warn-strong); }\n.ma-root .notify-dot { position: absolute; top: 4px; right: 4px; width: 7px; height: 7px; border-radius: 50%; background: var(--danger-strong); border: 1.5px solid var(--surface); }\n.ma-root .notify-tabs { display: inline-flex; gap: 2px; }\n.ma-root .notify-tab { display: inline-flex; align-items: center; gap: 5px; padding: 4px 9px; border: none; background: none; border-radius: 7px; color: var(--muted); font-size: 12px; cursor: pointer; transition: background 0.12s, color 0.12s; }\n.ma-root .notify-tab:hover { background: var(--hover); color: var(--text); }\n.ma-root .notify-tab.is-on { background: var(--hover); color: var(--text); font-weight: 600; }\n.ma-root .notify-tab .nt-count { min-width: 16px; padding: 0 4px; border-radius: 999px; background: var(--danger-strong); color: #fff; font-size: 10px; font-weight: 600; line-height: 16px; text-align: center; }\n.ma-root .notify-tab .nt-count[hidden] { display: none; }\n.ma-root .notify-panel { position: absolute; top: 40px; right: 0; width: 330px; max-height: 440px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; box-shadow: 0 12px 32px rgba(15, 26, 23, 0.12); overflow: hidden; display: flex; flex-direction: column; z-index: 60; }\n.ma-root .notify-panel[hidden] { display: none; }\n.ma-root .notify-head { display: flex; align-items: center; justify-content: space-between; padding: 9px 14px; border-bottom: 1px solid var(--border); font-size: 12px; color: var(--muted); }\n.ma-root .notify-list { overflow-y: auto; }\n.ma-root .notify-empty { padding: 30px 14px; text-align: center; color: var(--faint); font-size: 12px; }\n.ma-root .notify-item { display: flex; gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--divider); }\n.ma-root .notify-item:last-child { border-bottom: none; }\n.ma-root .notify-bar { width: 3px; border-radius: 2px; flex-shrink: 0; background: var(--faint); }\n.ma-root .notify-item.danger .notify-bar { background: var(--danger-strong); }\n.ma-root .notify-item.warn .notify-bar { background: var(--warn-strong); }\n.ma-root .notify-item.info .notify-bar { background: var(--accent-mid); }\n.ma-root .notify-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }\n.ma-root .notify-text b { font-size: 13px; font-weight: 500; color: var(--text); }\n.ma-root .notify-text span { font-size: 12px; color: var(--muted); line-height: 1.5; }\n.ma-root .notify-item.read { opacity: 0.88; }\n.ma-root .notify-item.read .notify-bar { opacity: 0.45; }\n.ma-root .content { flex: 1; overflow-y: auto; padding: 22px 28px 80px; }\n.ma-root .content > .view { max-width: 1120px; }\n.ma-root .content > .view.wide { max-width: 1680px; }\n@media (max-width: 820px) {\n  .ma-root .shell { flex-direction: column; height: auto; overflow: visible; }\n  .ma-root .sidebar { width: 100%; height: auto; border-right: none; border-bottom: 1px solid var(--border); padding: 12px 0 0; }\n  .ma-root .brand { padding-bottom: 10px; }\n  .ma-root .nav { flex-direction: row; overflow-x: auto; padding: 0 12px; gap: 2px; flex: none; }\n  .ma-root .nav button { white-space: nowrap; border-radius: 8px 8px 0 0; }\n  .ma-root .nav button.active::before { display: none; }\n  .ma-root .nav button.active { border-radius: 8px; }\n  .ma-root .sidebar-foot { border-top: none; padding: 10px 16px 12px; flex-direction: row; gap: 8px; }\n  .ma-root .sidebar-foot .side-link { width: auto; }\n  .ma-root main { overflow: visible; }\n  .ma-root .topbar { padding: 0 16px; }\n  .ma-root .content { overflow: visible; padding: 18px 16px 60px; }\n}\n.ma-root .headline { position: relative; padding: 0 0 18px; margin-bottom: 20px; border-bottom: 1px solid var(--border); }\n.ma-root .headline-basis { display: inline-flex; align-items: center; gap: 1px; position: relative; top: -1px; margin: 0 3px; padding: 0; vertical-align: middle; border: 1px solid var(--border); border-radius: 6px; background: var(--hover); white-space: nowrap; }\n.ma-root .headline-basis-item { padding: 0 7px; border: none; border-radius: 5px; background: none; color: var(--muted); font: inherit; font-size: 12px; line-height: 1.5; cursor: pointer; transition: background 0.12s, color 0.12s; }\n.ma-root .headline-basis-item:hover { color: var(--text); background: var(--surface-2); }\n.ma-root .headline-basis-item.active { background: var(--accent-soft); color: var(--accent); font-weight: 600; }\n.ma-root .headline .kicker { font-size: 11px; color: var(--faint); letter-spacing: 1.2px; margin-bottom: 6px; }\n.ma-root .headline .line { font-size: 15px; line-height: 1.7; font-weight: 400; color: var(--muted); }\n.ma-root .headline .line strong { color: var(--text); font-weight: 600; }\n.ma-root .headline .line strong:last-of-type { color: var(--accent); }\n.ma-root .headline .line.sub { font-size: 12.5px; color: var(--faint); margin-top: 3px; }\n.ma-root .headline .line.sub strong { color: var(--muted); }\n.ma-root .headline .line.sub strong:last-of-type { color: var(--accent); }\n.ma-root .headline-model { padding: 0; border: none; background: none; font: inherit; font-weight: 500; color: var(--text); cursor: pointer; }\n.ma-root .headline-model .hm-name { border-bottom: 1px dashed var(--border-strong); }\n.ma-root .headline-model:hover { color: var(--accent); }\n.ma-root .headline-model:hover .hm-name { border-bottom-color: var(--accent); }\n.ma-root .headline-model .caret { margin-left: 4px; font-size: 9px; color: var(--muted); }\n.ma-root .headline-model:hover .caret { color: var(--accent); }\n.ma-root .headline-menu { position: absolute; z-index: 30; top: calc(100% - 8px); left: 0; min-width: 320px; max-width: 520px; max-height: 340px; overflow: auto; padding: 6px; background: var(--surface); border: 1px solid var(--border-strong); border-radius: 10px; box-shadow: 0 8px 24px rgba(16, 24, 40, 0.12); }\n.ma-root .headline-menu-head { padding: 4px 8px 6px; font-size: 11px; color: var(--faint); letter-spacing: 0.4px; }\n.ma-root .headline-menu-item { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; width: 100%; padding: 6px 8px; border: none; border-radius: 6px; background: none; color: var(--text); font-size: 12px; text-align: left; cursor: pointer; }\n.ma-root .headline-menu-item:hover { background: var(--hover); }\n.ma-root .headline-menu-item.active { background: var(--accent-soft); }\n.ma-root .headline-menu-item.active .mono { color: var(--accent); font-weight: 600; }\n.ma-root .headline-menu-item[disabled] { color: var(--faint); cursor: not-allowed; }\n.ma-root .headline-menu-item[disabled]:hover { background: none; }\n.ma-root .headline-menu-item .sub { font-size: 11px; color: var(--faint); white-space: nowrap; }\n.ma-root .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 22px; }\n.ma-root .stat { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 12px 16px 14px; }\n.ma-root .stat .k { color: var(--faint); font-size: 11px; letter-spacing: 0.4px; }\n.ma-root .stat .v { font-size: 22px; font-weight: 600; letter-spacing: -0.3px; margin-top: 3px; }\n.ma-root .stat .v small { font-size: 12px; color: var(--muted); font-weight: 500; margin-left: 3px; }\n.ma-root .page-title { font-size: 15px; font-weight: 500; }\n.ma-root .page-sub { color: var(--faint); font-size: 12px; margin: 2px 0 18px; }\n.ma-root .notice-list { display: flex; flex-direction: column; gap: 0; margin-bottom: 10px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; }\n.ma-root .notice { display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--divider); padding: 11px 14px; font-size: 13px; }\n.ma-root .notice:last-child { border-bottom: none; }\n.ma-root .notice .name { font-weight: 500; }\n.ma-root .notice .name::before { content: ''; display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 8px; vertical-align: 1px; background: var(--warn-strong); }\n.ma-root .notice.danger .name::before { background: var(--danger-strong); }\n.ma-root .notice.calm .name::before { background: var(--success); }\n.ma-root .notice .desc { color: var(--muted); }\n.ma-root .notice .grow { flex: 1; }\n.ma-root .notice-more { border: none; border-radius: 0; border-top: 1px solid var(--divider); background: none; width: 100%; text-align: left; padding: 10px 14px; color: var(--accent); font-size: 12px; }\n.ma-root .notice-more:hover { background: var(--hover); }\n.ma-root .alert-list { display: flex; flex-direction: column; gap: 8px; margin-bottom: 8px; }\n.ma-root .alert { display: flex; align-items: center; gap: 12px; background: var(--warn-soft); border: 1px solid var(--warn-border); border-radius: 10px; padding: 10px 14px; font-size: 13px; }\n.ma-root .alert.danger { background: var(--danger-soft); border-color: var(--danger-border); }\n.ma-root .alert .name { font-weight: 500; }\n.ma-root .alert .desc { color: var(--alert-desc); }\n.ma-root .alert .grow { flex: 1; }\n.ma-root .alert.calm { background: var(--success-soft); border-color: var(--border); }\n.ma-root .note-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 12px 14px; font-size: 12px; line-height: 1.7; color: var(--muted); margin-bottom: 14px; }\n.ma-root .note-card b { color: var(--text); font-weight: 600; }\n.ma-root .note-card code { background: var(--code-bg); padding: 1px 5px; border-radius: 4px; font-size: 11px; }\n.ma-root .dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 8px; vertical-align: 1px; background: var(--quota-empty); }\n.ma-root .dot.green { background: var(--success); }\n.ma-root .dot.yellow { background: var(--warn-strong); }\n.ma-root .dot.red { background: var(--danger-strong); }\n.ma-root .score-wrap { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }\n.ma-root .score-bar { width: 54px; height: 4px; background: var(--quota-track); border-radius: 2px; overflow: hidden; flex-shrink: 0; }\n.ma-root .score-bar i { display: block; height: 100%; border-radius: 2px; }\n.ma-root .score-bar i.good { background: var(--success); }\n.ma-root .score-bar i.mid { background: var(--warn-strong); }\n.ma-root .score-bar i.bad { background: var(--danger-strong); }\n.ma-root .bars { display: flex; align-items: flex-end; gap: 3px; height: 132px; padding: 8px 4px 22px; border-bottom: 1px solid var(--border); position: relative; }\n.ma-root .bar-item { flex: 1; min-width: 0; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; position: relative; }\n.ma-root .bar { width: 100%; max-width: 26px; margin: 0 auto; background: var(--accent-mid); border-radius: 3px 3px 0 0; min-height: 2px; transition: background 0.15s; }\n.ma-root .bar-item:hover .bar { background: var(--accent); }\n.ma-root .bar-item.zero .bar { background: #ebeeed; }\n.ma-root .bar-label { position: absolute; bottom: -18px; left: 0; right: 0; text-align: center; font-size: 11px; color: var(--faint); white-space: nowrap; overflow: hidden; }\n.ma-root .seg { display: inline-flex; gap: 2px; background: var(--hover); padding: 2px; border-radius: 8px; }\n.ma-root .usage-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }\n.ma-root .usage-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }\n.ma-root .usage-custom { display: inline-flex; align-items: center; gap: 6px; }\n.ma-root .usage-custom input[type='date'] { width: auto; padding: 3px 6px; font-size: 12px; line-height: 1.4; border-radius: 6px; }\n.ma-root .usage-custom button { padding: 3px 9px; font-size: 12px; line-height: 1.4; }\n.ma-root .seg button { border: none; background: none; padding: 4px 12px; border-radius: 6px; font-size: 12px; color: var(--muted); }\n.ma-root .seg button:hover { background: var(--hover); }\n.ma-root .seg button.active { background: var(--surface); color: var(--text); font-weight: 500; box-shadow: var(--shadow); }\n.ma-root .field-inline { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--muted); white-space: nowrap; }\n.ma-root .field-inline select, .ma-root .field-inline input { width: auto; padding: 4px 8px; font-size: 12px; }\n.ma-root .probe-filter-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; padding-bottom: 10px; border-bottom: 1px dashed var(--border); }\n.ma-root .probe-filter-row select { width: auto; padding: 4px 8px; font-size: 12px; max-width: 220px; }\n.ma-root .pause-inline { gap: 8px; flex-wrap: wrap; }\n.ma-root .pause-title { font-weight: 500; color: var(--text); }\n.ma-root .pause-note { color: var(--muted); }\n.ma-root .pause-row { display: inline-flex; align-items: center; gap: 2px; padding: 1px 2px 1px 6px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface-2); }\n.ma-root .pause-row input { width: auto; padding: 2px 4px; font-size: 12px; border: none; background: transparent; color: var(--text); }\n.ma-root .pause-row .sep { font-size: 12px; color: var(--faint); }\n.ma-root .ttft-scale { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }\n.ma-root .ttft-scale-label { font-size: 12px; font-weight: 500; color: var(--text); white-space: nowrap; }\n.ma-root .ttft-scale-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }\n.ma-root .auto-route-side { flex-basis: 100%; margin-left: 0; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-start; max-width: 100%; }\n.ma-root .ttft-scale-now { font-size: 12px; color: var(--muted); min-width: 108px; }\n.ma-root .ttft-field input { text-align: right; }\n.ma-root .ttft-ticks { display: inline-flex; align-items: center; gap: 2px; }\n.ma-root .ttft-tick { width: 9px; height: 14px; padding: 0; border: none; border-radius: 2px; background: var(--border); cursor: pointer; opacity: 0.45; transition: opacity 0.1s; }\n.ma-root .ttft-tick.lv-ok { background: var(--success); }\n.ma-root .ttft-tick.lv-info { background: var(--info); }\n.ma-root .ttft-tick.lv-warn { background: var(--warn-strong); }\n.ma-root .ttft-tick.lv-danger { background: var(--danger-strong); }\n.ma-root .ttft-tick.off { width: auto; padding: 0 7px; font-size: 11px; line-height: 14px; background: var(--hover); color: var(--muted); }\n.ma-root .ttft-tick:hover { opacity: 0.85; }\n.ma-root .ttft-tick.active { opacity: 1; outline: 2px solid var(--accent); outline-offset: 1px; }\n.ma-root .ttft-tick.off.active { color: var(--text); font-weight: 500; }\n.ma-root .mode-card { padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }\n.ma-root .lockfail-card { padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }\n.ma-root .lockfail-body { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }\n.ma-root .lockfail-select { min-width: 240px; max-width: 420px; padding: 6px 10px; border-radius: 7px; background: var(--hover); color: var(--text); border: 1px solid var(--border); font-size: 12px; cursor: pointer; }\n.ma-root .lockfail-desc { margin: 0; flex: 1 1 320px; min-width: 0; }\n.ma-root .mode-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }\n.ma-root .mode-label { font-size: 12px; font-weight: 500; color: var(--text); }\n.ma-root .mode-note { font-size: 11px; color: var(--faint); }\n.ma-root .mode-bar { display: flex; align-items: stretch; gap: 2px; padding: 3px; border-radius: 9px; background: var(--hover); border: 1px solid var(--border); }\n.ma-root .mode-seg { flex: 1 1 0; min-width: 104px; position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; padding: 6px 12px 7px; border: none; border-radius: 7px; background: transparent; color: var(--muted); cursor: pointer; text-align: left; transition: background 0.12s, color 0.12s; }\n.ma-root .mode-seg + .mode-seg::before { content: ''; position: absolute; left: -1px; top: 8px; bottom: 8px; width: 1px; background: var(--border); }\n.ma-root .mode-seg:hover { background: var(--surface-2); color: var(--text); }\n.ma-root .mode-seg-label { font-size: 12px; font-weight: 500; line-height: 1.3; }\n.ma-root .mode-seg-hint { font-size: 11px; color: var(--faint); line-height: 1.3; }\n.ma-root .mode-seg.active { background: var(--accent-soft); color: var(--text); box-shadow: inset 0 0 0 1px var(--accent-mid); }\n.ma-root .mode-seg.active .mode-seg-label { color: var(--accent); font-weight: 600; }\n.ma-root .mode-seg.active .mode-seg-hint { color: var(--muted); }\n.ma-root .mode-seg.active::before, .ma-root .mode-seg.active + .mode-seg::before { display: none; }\n.ma-root .mode-now { font-size: 11px; color: var(--muted); }\n.ma-root .mode-now .mono { color: var(--accent); font-weight: 600; }\n.ma-root .auto-route-inline { flex: none; }\n.ma-root .auto-route-inline .switch-text b { font-size: 12px; }\n.ma-root .route-now { display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px; border-radius: 999px; background: var(--accent-soft); color: var(--muted); font-size: 11px; white-space: nowrap; flex: 0 1 auto; min-width: 0; max-width: 320px; overflow: hidden; }\n.ma-root .route-now .mono { color: var(--accent); font-weight: 600; font-size: 11px; }\n.ma-root .route-now-where { color: var(--text); font-weight: 500; overflow: hidden; text-overflow: ellipsis; }\n.ma-root .route-now-where.dim { color: var(--faint); font-weight: 400; }\n.ma-root .badge.failover-badge { background: var(--danger); border-color: var(--danger); color: #fff; }\n.ma-root .badge.failover-badge:hover { background: var(--danger-strong); }\n.ma-root .help-dot { display: inline-flex; align-items: center; justify-content: center; width: 15px; height: 15px; border-radius: 50%; flex: none; border: 1px solid var(--border-strong); color: var(--faint); font-size: 10px; font-weight: 600; line-height: 1; cursor: help; user-select: none; }\n.ma-root .help-dot:hover { color: var(--muted); border-color: var(--muted); }\n.ma-root td.sort-by, .ma-root th.sort-by { color: var(--accent); font-weight: 500; }\n.ma-root .group-input { width: 96px; padding: 3px 7px; font-size: 12px; }\n.ma-root button.tiny { padding: 2px 6px; font-size: 12px; line-height: 1.2; vertical-align: middle; }\n.ma-root button.sm { padding: 4px 9px; font-size: 12px; }\n.ma-root .prov-card { padding: 14px 16px; container-type: inline-size; }\n@container (max-width: 400px) {\n  .ma-root .prov-head .hint { display: none; }\n}\n.ma-root .prov-head .hint { white-space: nowrap; }\n.ma-root .prov-head { display: flex; align-items: center; gap: 10px; }\n.ma-root .prov-id { display: flex; align-items: center; gap: 8px; min-width: 0; }\n.ma-root .prov-id > .ghost.tiny { white-space: nowrap; flex: none; }\n.ma-root .spend-pair .spend-muted { color: var(--faint); font-weight: 500; font-size: 15px; }\n.ma-root .spend-pair { display: inline-flex; align-items: flex-start; gap: 14px; }\n.ma-root .spend-item { display: flex; flex-direction: column; gap: 1px; min-width: 0; }\n.ma-root .spend-tag { font-size: 10px; color: var(--faint); font-weight: 400; letter-spacing: 0.2px; white-space: nowrap; }\n.ma-root .spend-tag--actual { color: var(--accent); opacity: 0.8; }\n.ma-root .spend-pair b { font-weight: 600; line-height: 1.25; }\n.ma-root .spend-pair .spend-actual { color: var(--accent); }\n.ma-root .spend-range { display: inline-flex; gap: 2px; }\n.ma-root .spend-range button { white-space: nowrap; }\n.ma-root .spend-range-row { display: block; margin-top: 6px; }\n.ma-root .spend-range button { border: none; background: none; cursor: pointer; padding: 1px 5px; font-size: 10px; color: var(--faint); border-radius: 4px; line-height: 1.4; }\n.ma-root .spend-range button:hover { color: var(--text); background: var(--hover); }\n.ma-root .spend-range button.is-on { color: var(--accent); background: var(--accent-soft); font-weight: 600; }\n.ma-root .prov-id .login-dot { width: 7px; height: 7px; margin-right: 0; flex: none; }\n@keyframes ma-login-dot-breathe { 0%, 100% { transform: scale(1); opacity: 0.7; } 50% { transform: scale(1.3); opacity: 1; } }\n.ma-root .prov-id .login-dot { animation: ma-login-dot-breathe 2.6s ease-in-out infinite; }\n@media (prefers-reduced-motion: reduce) {\n  .ma-root .prov-id .login-dot { animation: none; }\n}\n.ma-root .prov-id b { font-size: 15px; font-weight: 600; max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .prov-head-right { margin-left: auto; display: flex; align-items: center; gap: 6px; }\n.ma-root .prov-head-right .hint { margin: 0; font-size: 11px; }\n.ma-root .icon-btn { display: grid; place-items: center; width: 26px; height: 26px; padding: 0; border: 1px solid transparent; border-radius: 7px; background: none; color: var(--faint); cursor: pointer; }\n.ma-root .icon-btn:hover { background: var(--hover); color: var(--text); }\n.ma-root .icon-btn svg { width: 15px; height: 15px; }\n.ma-root a.icon-btn:hover { text-decoration: none; }\n.ma-root .prov-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin-top: 12px; }\n.ma-root .prov-tiles > div { display: flex; flex-direction: column; gap: 3px; padding: 8px 10px 9px; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; min-width: 0; }\n.ma-root .prov-tiles .k { font-size: 11px; color: var(--faint); display: flex; align-items: center; gap: 6px; }\n.ma-root .prov-tiles b { font-size: 15px; font-weight: 600; letter-spacing: -0.2px; display: flex; align-items: center; gap: 6px; }\n.ma-root .prov-tiles b .of { font-size: 12px; font-weight: 400; color: var(--faint); }\n.ma-root .prov-tiles .badge { font-size: 11px; }\n.ma-root .prov-tiles--duo { grid-template-columns: repeat(3, minmax(0, 1fr)); }\n.ma-root .prov-tiles .prov-tile-duo { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 8px; }\n.ma-root .prov-tile-duo > div { display: flex; flex-direction: column; gap: 3px; min-width: 0; }\n.ma-root .prov-tile-duo .k { font-size: 11px; color: var(--faint); display: flex; align-items: center; gap: 4px; flex-wrap: wrap; row-gap: 2px; }\n.ma-root .prov-tile-duo b { font-size: 13px; font-weight: 600; letter-spacing: -0.2px; display: flex; align-items: center; gap: 6px; }\n.ma-root .prov-tile-duo .badge { font-size: 10px; padding: 1px 4px; }\n.ma-root .prov-tiles b button { flex: none; white-space: nowrap; }\n.ma-root .edit-warn { cursor: pointer; border-bottom: 1px dashed var(--border); }\n.ma-root .edit-warn:hover { color: var(--accent); border-bottom-color: var(--accent); }\n.ma-root .prov-tile-duo .inline-num-edit { width: 100%; min-width: 0; padding: 1px 2px; font-size: 13px; font-weight: 600; appearance: textfield; -moz-appearance: textfield; }\n.ma-root .prov-tile-duo .inline-num-edit::-webkit-outer-spin-button, .ma-root .prov-tile-duo .inline-num-edit::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }\n.ma-root .prov-tiles--2 { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); margin-top: 8px; }\n.ma-root .prov-tiles--2 > div { flex-direction: column; align-items: flex-start; gap: 3px; padding: 8px 10px 9px; position: relative; }\n.ma-root .prov-tiles--2 .k { flex: none; }\n.ma-root .prov-tiles--2 > div > .ghost, .ma-root .prov-tiles--2 > div > button.tiny { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); }\n.ma-root .prov-tiles--2 b { flex-wrap: wrap; row-gap: 4px; }\n.ma-root .prov-tiles--2 b > span { white-space: nowrap; }\n.ma-root .prov-groups { display: flex; flex-direction: column; align-items: stretch; gap: 6px; margin-top: 10px; }\n.ma-root .prov-groups .k { font-size: 12px; color: var(--faint); flex: none; }\n.ma-root .prov-group-chips { display: flex; flex-wrap: wrap; gap: 4px; min-width: 0; }\n.ma-root .prov-group-chips .group-chip { font-size: 11px; padding: 1.5px 7px; line-height: 1.5; background: var(--accent-soft); border: 1px solid transparent; border-radius: 6px; color: var(--accent); font-weight: 500; }\n.ma-root .prov-group-chips .group-chip:hover { border-color: var(--accent); }\n.ma-root .prov-group-chips .group-chip[data-act='open-group-models'] { cursor: pointer; }\n.ma-root .prov-group-chips .group-chip[data-act='open-group-models']:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }\n.ma-root .chip-x { border: none; background: none; padding: 0 0 0 3px; margin: 0; color: inherit; opacity: .35; cursor: pointer; display: inline-flex; align-items: center; }\n.ma-root .chip-x svg { width: 9px; height: 9px; }\n.ma-root .chip-x:hover { opacity: 1; color: var(--danger); }\n.ma-root .prov-group-chips .group-chip-more { cursor: pointer; background: none; border-style: dashed; border-color: var(--border); color: var(--muted); font-weight: 400; }\n.ma-root .prov-group-chips .group-chip-more:hover { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }\n.ma-root { --vendor-free: #7c4de0; --vendor-free-soft: hsl(258 70% 95%); --vendor-free-border: hsl(258 55% 87%); }\n.ma-root[data-ma-theme='dark'] { --vendor-free: #b39df5; --vendor-free-soft: hsl(258 32% 19%); --vendor-free-border: hsl(258 30% 31%); }\n.ma-root .vchip-free { --g-bg: var(--vendor-free-soft); --g-fg: var(--vendor-free); --g-ring: var(--vendor-free-border); }\n.ma-root .vchip-cn { --g-bg: hsl(226 70% 93%); --g-fg: hsl(226 70% 40%); --g-ring: hsl(226 60% 84%); }\n.ma-root .vchip-openai { --g-bg: hsl(166 55% 92%); --g-fg: hsl(166 65% 26%); --g-ring: hsl(166 45% 82%); }\n.ma-root .vchip-anthropic { --g-bg: hsl(18 70% 94%); --g-fg: hsl(18 65% 33%); --g-ring: hsl(18 55% 86%); }\n.ma-root .vchip-google { --g-bg: hsl(43 85% 91%); --g-fg: hsl(43 80% 27%); --g-ring: hsl(43 75% 80%); }\n.ma-root[data-ma-theme='dark'] .vchip-cn { --g-bg: hsl(226 35% 18%); --g-fg: hsl(226 75% 76%); --g-ring: hsl(226 35% 30%); }\n.ma-root[data-ma-theme='dark'] .vchip-openai { --g-bg: hsl(166 30% 14%); --g-fg: hsl(166 55% 62%); --g-ring: hsl(166 30% 25%); }\n.ma-root[data-ma-theme='dark'] .vchip-anthropic { --g-bg: hsl(18 32% 16%); --g-fg: hsl(18 55% 72%); --g-ring: hsl(18 30% 27%); }\n.ma-root[data-ma-theme='dark'] .vchip-google { --g-bg: hsl(43 40% 14%); --g-fg: hsl(43 75% 70%); --g-ring: hsl(43 35% 25%); }\n.ma-root .series-1 { --series: hsl(226 55% 52%); }\n.ma-root .series-2 { --series: hsl(18 60% 52%); }\n.ma-root .series-3 { --series: hsl(166 45% 38%); }\n.ma-root .series-4 { --series: hsl(268 42% 56%); }\n.ma-root .series-5 { --series: hsl(340 48% 55%); }\n.ma-root .series-6 { --series: hsl(43 65% 45%); }\n.ma-root .series-7 { --series: hsl(200 50% 45%); }\n.ma-root .series-8 { --series: hsl(100 30% 42%); }\n.ma-root[data-ma-theme='dark'] .series-1 { --series: hsl(226 70% 68%); }\n.ma-root[data-ma-theme='dark'] .series-2 { --series: hsl(18 70% 66%); }\n.ma-root[data-ma-theme='dark'] .series-3 { --series: hsl(166 55% 58%); }\n.ma-root[data-ma-theme='dark'] .series-4 { --series: hsl(268 60% 72%); }\n.ma-root[data-ma-theme='dark'] .series-5 { --series: hsl(340 60% 68%); }\n.ma-root[data-ma-theme='dark'] .series-6 { --series: hsl(43 75% 62%); }\n.ma-root[data-ma-theme='dark'] .series-7 { --series: hsl(200 60% 62%); }\n.ma-root[data-ma-theme='dark'] .series-8 { --series: hsl(100 40% 58%); }\n.ma-root .monitor-chip.is-on { border-color: var(--text); background: var(--hover); font-weight: 600; }\n.ma-root .monitor-chip .dot { background: var(--series, var(--faint)); }\n.ma-root .group-chip[class*='vchip-'] { background: var(--g-bg); color: var(--g-fg); border-color: var(--g-ring); }\n.ma-root .badge[class*='vchip-'] { background: var(--g-bg); color: var(--g-fg); }\n.ma-root .badge.kindchip-vendor { background: var(--vendor-free-soft); color: var(--vendor-free); }\n.ma-root .badge.kindchip-relay { background: hsl(215 18% 93%); color: hsl(215 15% 38%); }\n.ma-root[data-ma-theme='dark'] .badge.kindchip-relay { background: hsl(215 15% 17%); color: hsl(215 20% 68%); }\n.ma-root .gtag { display: inline-block; font-size: 11px; padding: 1px 7px; border-radius: 6px; background: var(--divider); color: var(--muted); border: 1px solid transparent; white-space: nowrap; max-width: 160px; overflow: hidden; text-overflow: ellipsis; }\n.ma-root .gtag[class*='vchip-'] { background: var(--g-bg); color: var(--g-fg); border-color: var(--g-ring); }\n.ma-root .ratio-tone { font-weight: 600; }\n.ma-root .ratio-tone.warn { color: var(--warn); }\n.ma-root .ratio-tone.bad { color: var(--danger); }\n.ma-root .chip-note { font-size: 10px; opacity: 0.75; font-weight: 400; }\n.ma-root .sync-row { display: flex; align-items: flex-end; gap: 8px; }\n.ma-root .sync-row .field { margin: 0; }\n.ma-root .sync-row .field > span { font-size: 11px; }\n.ma-root .sync-row input[type='number'] { width: 92px; }\n.ma-root .sync-row button { flex: none; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px; }\n.ma-root .prov-order { display: inline-flex; gap: 2px; }\n.ma-root .prov-foot button svg, .ma-root .prov-order svg { width: 13px; height: 13px; }\n.ma-root .prov-del-icon { color: var(--danger, #c0392b); }\n.ma-root .prov-del-icon:hover { background: var(--danger-soft, #fdecec); color: var(--danger, #c0392b); }\n.ma-root .prov-actions { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin-top: 12px; }\n.ma-root .prov-actions button, .ma-root .prov-actions a { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 7px 10px; font-size: 12px; width: 100%; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; text-decoration: none; }\n.ma-root .prov-actions button:hover, .ma-root .prov-actions a:hover { background: var(--hover); }\n.ma-root .prov-actions button svg, .ma-root .prov-actions a svg { width: 14px; height: 14px; flex: none; opacity: .7; }\n.ma-root .prov-foot { display: flex; align-items: center; gap: 6px; margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--border); }\n.ma-root .prov-detail { margin-top: 10px; padding-top: 4px; }\n.ma-root .modal-body .prov-detail { margin-top: 0; padding-top: 0; }\n.ma-root .modal-body .prov-detail .keylist { margin-top: 0 !important; border-top: none !important; padding-top: 0 !important; }\n.ma-root .modal-body .prov-detail .prov-groups { margin-top: 0 !important; }\n.ma-root .modal-body .prov-detail [data-pane] > *:first-child { margin-top: 0 !important; padding-top: 0 !important; border-top: none !important; }\n.ma-root .sub { font-size: 11px; color: var(--faint); margin-top: 2px; font-weight: 400; white-space: nowrap; }\n.ma-root .table-wrap td:last-child { white-space: nowrap; }\n.ma-root .table-wrap td:last-child button { white-space: nowrap; }\n.ma-root .table-wrap td.mono { white-space: nowrap; }\n.ma-root .table-wrap td.mono .badge { margin-left: 6px; vertical-align: 1px; }\n.ma-root .probe-table { table-layout: fixed; min-width: 940px; }\n.ma-root .probe-table th, .ma-root .probe-table td { padding-left: 10px; padding-right: 10px; }\n.ma-root .probe-table .probe-model { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .probe-table td .badge { max-width: 100%; overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; }\n.ma-root .detail-row td { background: var(--surface-2); }\n.ma-root .detail-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; padding: 14px 18px; }\n.ma-root .detail-title { font-size: 11px; font-weight: 500; color: var(--muted); margin-bottom: 6px; letter-spacing: 0.3px; }\n.ma-root .detail-line { font-size: 12px; line-height: 1.95; }\n.ma-root .detail-line .dim { color: var(--faint); }\n.ma-root .detail-line.danger { color: var(--danger); }\n.ma-root .detail-line.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; word-break: break-all; }\n@media (max-width: 820px) {\n  .ma-root .detail-grid { grid-template-columns: 1fr; gap: 14px; }\n}\n.ma-root .toolbar { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; }\n.ma-root .toolbar .search { width: 260px; padding: 6px 10px; font-size: 13px; border-radius: 8px; }\n.ma-root .toolbar .search::-webkit-search-cancel-button { cursor: pointer; }\n.ma-root .help-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); margin-bottom: 16px; overflow: hidden; }\n.ma-root .help-card > summary { padding: 10px 16px; cursor: pointer; font-size: 13px; color: var(--muted); list-style: none; user-select: none; }\n.ma-root .help-card > summary::-webkit-details-marker { display: none; }\n.ma-root .help-card > summary::before { content: '▸ '; color: var(--faint); }\n.ma-root .help-card[open] > summary::before { content: '▾ '; }\n.ma-root .help-card > summary:hover { background: var(--hover); color: var(--text); }\n.ma-root .help-card[open] > summary { border-bottom: 1px solid var(--border); }\n.ma-root .help-body { padding: 12px 18px 16px; }\n.ma-root .help-body p { font-size: 13px; line-height: 1.9; color: var(--muted); margin: 0 0 8px; }\n.ma-root .help-body p:last-child { margin-bottom: 0; }\n.ma-root .help-body b { color: var(--text); font-weight: 500; }\n.ma-root .help-body code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: var(--code-bg); padding: 1px 5px; border-radius: 4px; color: var(--text); }\n.ma-root .help-card .form-card { border: none; box-shadow: none; margin: 0; padding: 4px 16px 16px; }\n.ma-root .mini-table { width: 100%; border-collapse: collapse; font-size: 12px; }\n.ma-root .mini-table th { text-align: left; font-weight: 500; color: var(--faint); font-size: 10px; padding: 4px 6px; border-bottom: 1px solid var(--divider); white-space: nowrap; }\n.ma-root .mini-table td { padding: 4px 6px; border-bottom: 1px solid var(--divider); }\n.ma-root .mini-table tr:last-child td { border-bottom: none; }\n.ma-root .mini-table td.warn { color: var(--warn-strong); }\n.ma-root .mini-table td.danger { color: var(--danger-strong); font-weight: 600; }\n.ma-root .raw-box { max-height: 240px; overflow: auto; background: var(--hover); border: 1px solid var(--border); padding: 10px 12px; border-radius: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; line-height: 1.65; margin: 6px 0 0; white-space: pre-wrap; word-break: break-all; }\n.ma-root .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px 18px; margin-bottom: 14px; }\n.ma-root .card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }\n.ma-root .card-head h3 { font-size: 15px; font-weight: 500; }\n.ma-root .card-head .meta { color: var(--faint); font-size: 12px; margin-top: 2px; word-break: break-all; }\n.ma-root .card-actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }\n.ma-root .probe-run-col { display: flex; flex-direction: column; align-items: stretch; gap: 8px; }\n.ma-root .probe-run-modes { display: flex; gap: 8px; flex-wrap: wrap; }\n.ma-root .probe-run-modes button { flex: 1 1 auto; white-space: nowrap; }\n.ma-root .probe-scheme-note { display: flex; align-items: flex-start; gap: 6px; margin-top: 10px; padding: 7px 10px; border: 1px dashed var(--border); border-radius: 9px; background: var(--hover); font-size: var(--fs-2); color: var(--muted); line-height: 1.55; }\n.ma-root .probe-scheme-note svg { flex: none; width: 13px; height: 13px; margin-top: 2px; color: var(--accent); }\n.ma-root .probe-body { display: flex; align-items: flex-start; gap: 20px; margin-top: 12px; flex-wrap: wrap; }\n.ma-root .probe-body-main { flex: 1 1 300px; min-width: 300px; }\n.ma-root .probe-settings { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; }\n.ma-root .ps-card { flex: 0 0 auto; width: min(540px, 45%); min-width: 300px; max-width: 100%; padding: 10px 14px 9px; background: var(--surface-2); border: 1px solid var(--border); border-radius: 14px; }\n.ma-root .ps-card-head { display: flex; align-items: center; gap: 8px; }\n.ma-root .ps-card-title { font-size: var(--fs-4); font-weight: 500; }\n.ma-root .ps-card-trash { margin-left: auto; width: 26px; height: 26px; }\n.ma-root .ps-card-trash:hover { color: var(--danger); background: var(--danger-soft); }\n.ma-root .ps-total { margin-top: 2px; font-size: 20px; font-weight: 600; line-height: 1.2; letter-spacing: -0.3px; }\n.ma-root .ps-card-meta { margin-top: 3px; font-size: var(--fs-2); color: var(--faint); }\n.ma-root .ps-unpriced { color: var(--warn); }\n.ma-root .ps-bars { display: flex; align-items: flex-end; gap: 2px; }\n.ma-root .ps-card .ps-bars { height: 22px; margin: 7px 0 6px; }\n.ma-root .ps-bar { flex: 1; min-width: 3px; align-self: flex-end; border-radius: 2px 2px 0 0; background: var(--accent); opacity: 0.6; }\n.ma-root .ps-bar.is-empty { background: var(--divider); opacity: 1; }\n.ma-root .ps-rows { display: flex; flex-wrap: wrap; gap: 3px 20px; }\n.ma-root .ps-row { display: flex; align-items: baseline; gap: 7px; font-size: var(--fs-3); }\n.ma-root .ps-row-name { color: var(--muted); }\n.ma-root .ps-row-name.dim { color: var(--faint); }\n.ma-root .ps-row-money { font-weight: 600; }\n.ma-root .badges { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 10px; }\n.ma-root .badge { font-size: 11px; padding: 1px 7px; border-radius: 999px; background: var(--divider); color: var(--muted); white-space: nowrap; display: inline-block; line-height: 1.6; }\n.ma-root button > svg { width: 14px; height: 14px; flex: none; }\n.ma-root button.with-icon { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }\n.ma-root .refresh-group { display: inline-flex; align-items: center; height: 32px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); overflow: hidden; }\n.ma-root .rg-btn { height: 100%; padding: 0 10px; border: none; background: none; color: var(--muted); font-size: 13px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; transition: background 0.12s, color 0.12s; }\n.ma-root .rg-btn:hover { background: var(--hover); color: var(--text); }\n.ma-root .rg-auto .dot { width: 7px; height: 7px; border-radius: 999px; background: var(--success); transition: background 0.15s; }\n.ma-root .rg-auto.is-off .dot { background: var(--faint); }\n.ma-root .rg-sep { width: 1px; height: 16px; background: var(--border); flex: none; }\n.ma-root .rg-manual { font-weight: 500; }\n.ma-root .top-spend-wrap { position: relative; }\n.ma-root .top-spend { display: inline-flex; align-items: center; gap: 7px; height: 32px; padding: 0 11px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); color: var(--muted); cursor: pointer; font-variant-numeric: tabular-nums; transition: background 0.12s, color 0.12s; }\n.ma-root .top-spend:hover { background: var(--hover); color: var(--text); }\n.ma-root .top-spend[hidden] { display: none; }\n.ma-root .top-spend .ts-label { font-size: 12px; white-space: nowrap; }\n.ma-root .top-spend .ts-value { font-size: 13px; font-weight: 600; color: var(--text); }\n.ma-root .top-spend .ts-chev { width: 13px; height: 13px; flex: none; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; transition: transform 0.15s; }\n.ma-root .top-spend-wrap.open .ts-chev { transform: rotate(180deg); }\n.ma-root .top-spend-menu { position: absolute; right: 0; top: calc(100% + 6px); min-width: 116px; padding: 5px; background: var(--surface); border: 1px solid var(--border); border-radius: 11px; box-shadow: 0 10px 28px rgba(15, 26, 23, 0.14); z-index: 60; }\n.ma-root .top-spend-menu[hidden] { display: none; }\n.ma-root .spend-item { display: flex; align-items: center; width: 100%; padding: 8px 10px; border: none; background: none; border-radius: 8px; color: var(--text); font-size: 13px; text-align: left; cursor: pointer; transition: background 0.12s, color 0.12s; }\n.ma-root .spend-item:hover { background: var(--hover); }\n.ma-root .spend-item.is-on { color: var(--accent); font-weight: 600; }\n.ma-root .badge.ok { background: var(--accent-soft); color: var(--accent); }\n.ma-root .ig-split { display: flex; gap: 10px; max-height: 52vh; }\n.ma-root .ig-pane-left { flex: none; width: 192px; overflow-y: auto; display: flex; flex-direction: column; gap: 5px; padding-right: 2px; }\n.ma-root .ig-vendor-row { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--divider); background: var(--surface); cursor: pointer; text-align: left; font: inherit; }\n.ma-root .ig-vendor-row:hover { border-color: var(--border-strong); }\n.ma-root .ig-vendor-row.active { background: var(--accent-soft); border-color: var(--accent); }\n.ma-root .ig-vendor-row.active .ig-vendor { color: var(--accent); }\n.ma-root .ig-vendor-row .ig-vendor { font-weight: 600; font-size: 12.5px; color: var(--text); }\n.ma-root .ig-vendor-row .hint { margin: 0; font-size: 10.5px; }\n.ma-root .ig-pane-right { flex: 1 1 auto; min-width: 0; overflow-y: auto; border: 1px solid var(--divider); border-radius: 10px; padding: 2px 10px 6px; }\n.ma-root .ig-detail-head { display: flex; align-items: center; gap: 8px; padding: 9px 2px; position: sticky; top: 0; background: var(--surface); z-index: 1; }\n.ma-root .ig-model-row { display: flex; align-items: center; gap: 8px; padding: 7px 2px; border-bottom: 1px solid var(--divider); font-size: 12.5px; }\n.ma-root .ig-model-row:last-child { border-bottom: none; }\n.ma-root .ig-model-row:hover { background: var(--hover); }\n.ma-root .ig-model-row .mono { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .ig-model-row .hint { flex: none; margin: 0; }\n.ma-root .ig-model-row .grow { flex: 1 1 auto; }\n.ma-root .ig-detail-head .grow { flex: 1 1 auto; }\n.ma-root .ig-list { display: flex; flex-direction: column; max-height: 46vh; overflow-y: auto; }\n.ma-root .ig-group { display: flex; flex-direction: column; }\n.ma-root .ig-row { display: flex; align-items: center; gap: 10px; padding: 7px 4px; border-bottom: 1px solid var(--divider); font-size: 13px; }\n.ma-root .ig-row:last-child { border-bottom: none; }\n.ma-root .ig-row:hover { background: var(--hover); }\n.ma-root .ig-group-head { background: var(--hover); border-radius: 6px; margin-top: 6px; padding: 6px; font-weight: 600; }\n.ma-root .ig-children[hidden] { display: none; }\n.ma-root .ig-group:first-child .ig-group-head { margin-top: 0; }\n.ma-root .ig-child { padding-left: 26px; }\n.ma-root .ig-child .mono { color: var(--muted); }\n.ma-root .badge.info { background: var(--info-soft); color: var(--info); }\n.ma-root .badge.prov-free { display: inline-flex; align-items: center; gap: 4px; background: var(--vendor-free-soft); color: var(--vendor-free); }\n.ma-root .badge.prov-free svg { width: 11px; height: 11px; }\n.ma-root .badge.warn { background: var(--warn-soft); color: var(--warn); }\n.ma-root .badge.danger { background: var(--danger-soft); color: var(--danger); }\n.ma-root .badge.manual { background: var(--manual-soft); color: var(--manual); }\n.ma-root .keylist { margin-top: 12px; border-top: 1px dashed var(--border); padding-top: 10px; }\n.ma-root .keyrow { display: flex; align-items: center; gap: 10px; padding: 6px 0; font-size: 13px; }\n.ma-root .keyrow .tail { font-family: ui-monospace, \"Cascadia Code\", Consolas, monospace; color: var(--muted); }\n.ma-root .keyrow .gs-count { padding: 0 6px; margin-right: -6px; border: 1px solid transparent; border-radius: 6px; background: none; color: var(--muted); font-size: 12px; }\n.ma-root .keyrow .gs-count:hover { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }\n.ma-root .keyrow .key-models { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); font-size: 12px; }\n.ma-root .keyrow .key-models b { font-weight: 600; }\n.ma-root .keyrow .key-models .gs-count { padding: 0 6px; margin: 0; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); }\n.ma-root .tile-feature { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; width: 100%; padding: 0; margin: 0; border: 0; background: none; font: inherit; color: inherit; cursor: pointer; text-align: left; }\n.ma-root .tile-feature .k { color: var(--accent); font-weight: 600; background: var(--accent-soft); padding: 1px 7px; border-radius: 999px; }\n.ma-root .tile-feature:hover .k { color: #fff; background: var(--accent); }\n.ma-root .tile-feature:hover b { color: var(--accent); text-decoration: underline; }\n.ma-root .tile-feature .of { font-weight: 400; }\n.ma-root .pricing-table.ps-table { min-width: 0; }\n.ma-root .pricing-table.ps-table .unit-cell { flex-direction: row; flex-wrap: wrap; align-items: center; }\n.ma-root .ps-table td input[type='number'] { width: 72px; }\n.ma-root .ps-table .unit-cell { gap: 4px; }\n.ma-root .price-trio { display: inline-flex; align-items: baseline; gap: 1px; font-variant-numeric: tabular-nums; }\n.ma-root .ps-sep { color: var(--faint); margin: 0 3px; }\n.ma-root .price-slot { padding: 1px 4px; border: 0; border-radius: 4px; background: none; color: inherit; font: inherit; cursor: text; min-width: 22px; }\n.ma-root .price-slot:hover { color: var(--accent); background: var(--accent-soft); }\n.ma-root .price-slot.is-empty { color: var(--faint); }\n.ma-root .price-slot.is-off { color: var(--faint); cursor: default; }\n.ma-root .price-slot.is-off:hover { color: var(--faint); background: none; }\n.ma-root .price-slot-input { width: 76px; padding: 2px 5px; font-size: 13px; font-variant-numeric: tabular-nums; }\n.ma-root .keyrow .key-models .gs-count b { color: var(--text); }\n.ma-root .keyrow .key-models .gs-count:hover b { color: var(--accent); }\n.ma-root .keyrow .grow { flex: 1; }\n.ma-root .keyrow input { width: 96px; padding: 3px 8px; }\n.ma-root .inline-form { display: flex; gap: 8px; align-items: center; margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--border); flex-wrap: wrap; }\n.ma-root .inline-form input[name=\"label\"] { width: 110px; }\n.ma-root .inline-form input[name=\"secret\"] { flex: 1; min-width: 200px; font-family: ui-monospace, Consolas, monospace; }\n.ma-root .form-card h3 { margin-bottom: 12px; font-size: 15px; }\n.ma-root .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }\n.ma-root .grid label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }\n.ma-root .form-actions { display: flex; justify-content: flex-end; margin-top: 12px; }\n.ma-root .table-wrap { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow-x: auto; margin-bottom: 16px; }\n.ma-root table { width: 100%; border-collapse: collapse; font-size: 13px; }\n.ma-root thead th { text-align: left; font-weight: 500; color: var(--faint); font-size: 11px; letter-spacing: 0.4px; padding: 9px 14px; background: none; border-bottom: 1px solid var(--border); white-space: nowrap; }\n.ma-root tbody td { padding: 11px 14px; border-bottom: 1px solid var(--divider); vertical-align: middle; }\n.ma-root tbody tr:last-child td { border-bottom: none; }\n.ma-root tbody tr:hover { background: var(--surface-2); }\n.ma-root tbody tr.cheapest { background: var(--success-soft); }\n.ma-root tbody tr.cheapest:hover { background: var(--row-cheapest-hover); }\n.ma-root tr.dec-row { cursor: grab; user-select: none; }\n.ma-root tr.dec-row.dragging { opacity: .5; cursor: grabbing; }\n.ma-root.row-dragging { user-select: none; cursor: grabbing; }\n.ma-root .dec-grip-cell { width: 30px; padding-right: 0 !important; }\n.ma-root .dec-grip { display: inline-flex; color: var(--faint); }\n.ma-root .dec-grip svg { width: 14px; height: 14px; }\n.ma-root tr.dec-row:hover .dec-grip { color: var(--muted); }\n.ma-root td.num, .ma-root th.num { text-align: right; font-variant-numeric: tabular-nums; }\n.ma-root td input { width: 74px; padding: 3px 7px; font-size: 12px; }\n.ma-root td input.ratio { width: 64px; }\n.ma-root .mono { font-family: ui-monospace, \"Cascadia Code\", Consolas, monospace; font-size: 12px; }\n.ma-root .group-head { display: flex; align-items: center; gap: 10px; padding: 12px 16px; background: var(--surface-2); border-bottom: 1px solid var(--border); }\n.ma-root .group-head .model { font-weight: 500; }\n.ma-root .group-head .spread { font-size: 12px; color: var(--warn); background: var(--warn-soft); padding: 2px 8px; border-radius: 999px; }\n.ma-root .group-head .official-chip { font-size: 12px; color: var(--accent); background: var(--accent-soft); padding: 2px 8px; border-radius: 999px; font-variant-numeric: tabular-nums; }\n.ma-root .group-head .count { font-size: 12px; color: var(--faint); margin-left: auto; }\n.ma-root .price-cell { display: flex; align-items: center; gap: 4px; justify-content: flex-end; }\n.ma-root .price-cell select { width: 62px; padding: 3px 4px; font-size: 11px; }\n.ma-root .empty { text-align: center; padding: 48px 20px; color: var(--faint); background: var(--surface); border: 1px dashed var(--border-strong); border-radius: var(--radius); }\n.ma-root .empty h3 { color: var(--muted); margin-bottom: 6px; font-size: 13px; }\n.ma-root .empty p { margin: 0 0 14px; font-size: 13px; }\n.ma-root .toast { position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%); background: var(--text); color: var(--surface); padding: 9px 18px; border-radius: 999px; font-size: 13px; z-index: 300; max-width: 80vw; box-shadow: 0 6px 20px rgba(15, 26, 23, 0.18); }\n.ma-root .toast.error { background: var(--danger); }\n.ma-root .hint { color: var(--faint); font-size: 12px; margin: 8px 0 0; }\n.ma-root .stat { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }\n.ma-root .stat-main { min-width: 0; }\n.ma-root .stat-icon { flex: none; width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; margin-top: 2px; }\n.ma-root .stat-icon svg { width: 17px; height: 17px; }\n.ma-root .tint-accent { background: var(--accent-soft); color: var(--accent); }\n.ma-root .tint-warn { background: var(--warn-soft); color: var(--warn-strong); }\n.ma-root .tint-muted { background: var(--hover); color: var(--muted); }\n.ma-root .section-title { font-size: 13px; font-weight: 600; letter-spacing: 0.2px; color: var(--text); margin: 24px 0 10px; display: flex; align-items: center; gap: 8px; }\n.ma-root .section-title .s-icon { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 7px; background: var(--hover); color: var(--muted); }\n.ma-root .section-title .s-icon svg { width: 13px; height: 13px; }\n.ma-root .section-title .link { margin-left: auto; font-size: 12px; font-weight: 400; color: var(--accent); text-decoration: none; cursor: pointer; }\n.ma-root .section-title .link:hover { text-decoration: underline; }\n.ma-root .group-pick { display: flex; flex-direction: column; gap: 6px; margin: 12px 0 2px; max-height: 44vh; overflow: auto; }\n.ma-root .group-pick label { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface-2); cursor: pointer; transition: border-color 0.12s, background 0.12s; }\n.ma-root .group-pick label:hover { background: var(--hover); }\n.ma-root .group-pick label.on { border-color: var(--accent); background: var(--accent-soft); }\n.ma-root .group-pick input[type='radio'] { accent-color: var(--accent); margin: 0; flex: none; width: auto; height: auto; padding: 0; border: none; background: none; border-radius: 0; }\n.ma-root .group-pick .gname { flex: 1; font-size: 13px; color: var(--text); word-break: break-all; line-height: 1.5; }\n.ma-root .group-pick .grate { font-family: ui-monospace, \"Cascadia Code\", Consolas, monospace; font-size: 12px; color: var(--accent); flex: none; }\n.ma-root .group-pick .gcount { font-size: 11px; color: var(--faint); flex: none; min-width: 58px; text-align: right; }\n.ma-root .group-pick-foot { display: flex; align-items: center; gap: 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--divider); }\n.ma-root .group-pick-foot .grow { flex: 1; }\n.ma-root button.group-chip { max-width: 210px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }\n.ma-root button.group-chip:hover { color: var(--accent); }\n.ma-root .pricing-table { min-width: 1000px; }\n.ma-root .pricing-table th, .ma-root .pricing-table td { padding-left: 8px; padding-right: 8px; }\n.ma-root .pricing-table td input[type='number'] { width: 64px; padding: 4px 6px; }\n.ma-root .pricing-table td input.group-input { width: 84px; }\n.ma-root .pricing-table .seg-mini button { padding: 0 6px; }\n.ma-root .pricing-table .sub { font-size: 11px; }\n.ma-root .pricing-table .unit-cell { display: inline-flex; flex-direction: column; gap: 4px; align-items: flex-start; }\n.ma-root .pricing-table .unit-badge { font-variant-numeric: tabular-nums; }\n.ma-root .badge.currency-custom { cursor: pointer; margin-left: 4px; font-weight: 600; background: transparent; color: var(--muted); border: 1px dashed var(--border-strong); }\n.ma-root .badge.currency-custom:hover { color: var(--text); background: var(--hover); }\n.ma-root .pricing-table td.mono { max-width: 220px; overflow: hidden; }\n.ma-root .pricing-table td.mono .offer-name { display: block; max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .pricing-table td.mono .offer-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 3px; }\n.ma-root .pricing-table td.mono .badge { max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .pricing-table td .group-chip-cell .badge { max-width: 190px; display: inline-flex; align-items: center; }\n.ma-root .pricing-table td .group-chip-cell .badge .gc-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }\n.ma-root .pricing-table td .group-chip-cell { max-width: 200px; display: inline-flex; align-items: center; gap: 4px; }\n.ma-root .pricing-table td .group-chip-cell button:not(.chip-x) svg { width: 11px; height: 11px; }\n.ma-root .pricing-table th:nth-last-child(-n+2), .ma-root .pricing-table td:nth-last-child(-n+2) { position: sticky; right: 0; z-index: 1; background: var(--surface); box-shadow: -6px 0 6px -6px rgba(0, 0, 0, .25); }\n.ma-root[data-ma-theme='dark'] .pricing-table th:nth-last-child(-n+2), .ma-root[data-ma-theme='dark'] .pricing-table td:nth-last-child(-n+2) { box-shadow: -6px 0 6px -6px rgba(0, 0, 0, .6); }\n.ma-root .pricing-table th:first-child, .ma-root .pricing-table td:first-child { position: sticky; left: 0; z-index: 1; background: var(--surface); box-shadow: 6px 0 6px -6px rgba(0, 0, 0, .25); }\n.ma-root[data-ma-theme='dark'] .pricing-table th:first-child, .ma-root[data-ma-theme='dark'] .pricing-table td:first-child { box-shadow: 6px 0 6px -6px rgba(0, 0, 0, .6); }\n.ma-root .pricing-table tbody tr.cheapest td:first-child, .ma-root .pricing-table tbody tr.cheapest td:nth-last-child(-n+2) { background-color: var(--surface); background-image: linear-gradient(var(--success-soft), var(--success-soft)); }\n.ma-root .pricing-table tbody tr:hover td:first-child, .ma-root .pricing-table tbody tr:hover td:nth-last-child(-n+2) { background: var(--surface-2); }\n.ma-root .seg-mini { display: inline-flex; padding: 2px; gap: 2px; background: var(--hover); border: 1px solid var(--border); border-radius: 7px; }\n.ma-root .seg-mini button { height: 22px; padding: 0 8px; border: none; background: none; border-radius: 5px; font-size: 11px; color: var(--muted); cursor: pointer; white-space: nowrap; flex: none; }\n.ma-root .seg-mini button:hover { color: var(--text); }\n.ma-root .seg-mini button.is-on { background: var(--surface); color: var(--accent); font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,.06); }\n.ma-root .sub-cell { color: var(--faint); font-size: 12px; }\n.ma-root .preset-grid { grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); }\n.ma-root .preset-card { display: flex; flex-direction: column; justify-content: space-between; gap: 12px; min-height: 118px; padding: 14px 16px; background: var(--surface); border: 1px dashed var(--border-strong); border-radius: var(--radius); }\n.ma-root .preset-main { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }\n.ma-root .preset-text { min-width: 0; }\n.ma-root .preset-text h3 { margin: 0 0 3px; font-size: 13px; font-weight: 600; }\n.ma-root .preset-text .meta { font-size: 12px; color: var(--muted); line-height: 1.55; }\n.ma-root .preset-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }\n@media (min-width: 1100px) {\n  .ma-root .preset-card { flex-direction: row; align-items: center; min-height: 0; padding: 12px 16px; }\n  .ma-root .preset-main { align-items: center; }\n  .ma-root .preset-actions { flex: none; }\n}\n.ma-root .top-btn { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 9px; border: none; background: none; border-radius: 9px; color: var(--muted); font-size: 13px; cursor: pointer; transition: background 0.12s, color 0.12s; }\n.ma-root .top-btn:hover { background: var(--hover); color: var(--text); }\n.ma-root .top-btn svg { width: 16px; height: 16px; stroke: currentColor; fill: none; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }\n.ma-root .lang-wrap { position: relative; }\n.ma-root .lang-btn { display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 9px; border: 1px solid var(--border); background: var(--surface); color: var(--muted); border-radius: 9px; cursor: pointer; font-size: 12px; font-weight: 600; letter-spacing: 0.4px; transition: background 0.12s, color 0.12s, border-color 0.12s; }\n.ma-root .lang-btn:hover { background: var(--hover); color: var(--text); }\n.ma-root .lang-chev { width: 13px; height: 13px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; transition: transform 0.15s; }\n.ma-root .lang-wrap.open .lang-chev { transform: rotate(180deg); }\n.ma-root .lang-menu { position: absolute; right: 0; top: calc(100% + 6px); min-width: 152px; padding: 5px; background: var(--surface); border: 1px solid var(--border); border-radius: 11px; box-shadow: 0 10px 28px rgba(15, 26, 23, 0.14); z-index: 60; }\n.ma-root .lang-menu[hidden] { display: none; }\n.ma-root .lang-item { display: flex; align-items: center; gap: 9px; width: 100%; padding: 8px 10px; border: none; background: none; border-radius: 8px; color: var(--text); font-size: 13px; text-align: left; cursor: pointer; transition: background 0.12s, color 0.12s; }\n.ma-root .lang-item:hover { background: var(--hover); }\n.ma-root .lang-item.active { color: var(--accent); }\n.ma-root .lang-code { width: 20px; flex: none; font-size: 11px; font-weight: 600; letter-spacing: 0.5px; color: var(--faint); }\n.ma-root .lang-item.active .lang-code { color: var(--accent); }\n.ma-root .lang-name { flex: 1; }\n.ma-root .lang-check { width: 15px; height: 15px; flex: none; stroke: currentColor; fill: none; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; visibility: hidden; }\n.ma-root .lang-item.active .lang-check { visibility: visible; }\n.ma-root .doc[data-lang-block] { display: none; }\n.ma-root[data-lang='zh'] .doc[data-lang-block='zh'] { display: block; }\n.ma-root[data-lang='en'] .doc[data-lang-block='en'] { display: block; }\n.ma-root .switch-row { margin-top: 12px; padding-top: 12px; border-top: 1px dashed var(--border); }\n.ma-root .switch { display: flex; align-items: flex-start; gap: 11px; cursor: pointer; }\n.ma-root .switch input { position: absolute; opacity: 0; width: 0; height: 0; }\n.ma-root .switch-track { position: relative; flex: none; width: 36px; height: 20px; margin-top: 1px; background: var(--border-strong); border-radius: 999px; transition: background 0.16s; }\n.ma-root .switch-knob { position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25); transition: transform 0.16s; }\n.ma-root .switch input:checked + .switch-track { background: var(--accent); }\n.ma-root .switch input:checked + .switch-track .switch-knob { transform: translateX(16px); }\n.ma-root .switch input:focus-visible + .switch-track { outline: 2px solid var(--accent-mid); outline-offset: 2px; }\n.ma-root .switch-text { display: flex; flex-direction: column; gap: 3px; line-height: 1.55; }\n.ma-root .switch-text b { font-size: 13px; font-weight: 500; color: var(--text); }\n.ma-root .switch-text span { font-size: 12px; color: var(--muted); }\n.ma-root .switch-inline { align-items: center; gap: 8px; user-select: none; }\n.ma-root .switch-inline .switch-track { margin-top: 0; }\n.ma-root .switch-inline .switch-text b { font-size: 12px; font-weight: 400; color: var(--muted); }\n.ma-root .switch-inline input:checked ~ .switch-text b { color: var(--text); }\n.ma-root .seg-count { margin-left: 6px; font-family: ui-monospace, \"Cascadia Code\", Consolas, monospace; font-size: 11px; color: var(--faint); padding: 1px 5px; border-radius: 5px; background: var(--hover); }\n.ma-root .seg button.active .seg-count { color: var(--accent); }\n.ma-root .quota { display: flex; align-items: center; gap: 8px; }\n.ma-root .quota-track { flex: 1; min-width: 56px; height: 6px; background: var(--quota-track); border-radius: 999px; overflow: hidden; }\n.ma-root .quota-fill { height: 100%; border-radius: 999px; background: var(--quota-fill); transition: width 0.2s; }\n.ma-root .quota-fill.warn { background: var(--quota-warn); }\n.ma-root .quota-fill.empty { background: var(--quota-empty); }\n.ma-root .quota-text { font-size: 12px; color: var(--muted); white-space: nowrap; }\n.ma-root .monitor-kpi { margin-bottom: 16px; }\n.ma-root .monitor-kpi .stat { padding: 12px 14px; }\n.ma-root .monitor-kpi .stat .v { font-size: 22px; }\n.ma-root .monitor-kpi .stat .sub { margin-top: 4px; font-size: 11px; color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .balance-alarm { display: flex; align-items: flex-start; gap: 10px; margin: -8px 0 16px; padding: 11px 14px; border-radius: var(--radius); background: var(--alarm-bg); border: 1px solid var(--alarm-border); color: var(--alarm-fg); }\n.ma-root .balance-alarm-icon { flex-shrink: 0; line-height: 0; margin-top: 2px; }\n.ma-root .balance-alarm-icon svg { width: 18px; height: 18px; }\n.ma-root .balance-alarm-body { flex: 1; min-width: 0; }\n.ma-root .balance-alarm-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }\n.ma-root .balance-alarm-head b { font-size: 14px; font-weight: 600; letter-spacing: 0.2px; }\n.ma-root .balance-alarm-hint { font-size: 12px; color: var(--alarm-fg-dim); }\n.ma-root .balance-alarm-rows { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }\n.ma-root .balance-alarm-row { display: inline-flex; align-items: center; gap: 6px; padding: 2px 9px 2px 3px; border-radius: 999px; background: var(--alarm-row-bg); font-size: 12px; font-variant-numeric: tabular-nums; }\n.ma-root .balance-alarm-site { border: none; background: none; color: inherit; padding: 0 2px; font-weight: 600; text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 2px; }\n.ma-root .balance-alarm-site:hover { background: none; opacity: 0.8; }\n.ma-root .balance-alarm-row b { font-weight: 700; }\n.ma-root .balance-alarm-th { color: var(--alarm-fg-dim); }\n.ma-root .balance-alarm-tag { padding: 0 6px; border-radius: 999px; background: rgba(0, 0, 0, 0.22); font-size: 11px; font-weight: 600; }\n.ma-root .prov-card.is-flash { border-color: var(--danger-strong); box-shadow: 0 0 0 3px var(--danger-soft); animation: ma-prov-card-flash 0.8s ease-out 2; }\n@keyframes ma-prov-card-flash { 0%, 100% { border-color: var(--danger-strong); box-shadow: 0 0 0 3px var(--danger-soft); } 50% { border-color: var(--border); box-shadow: 0 0 0 0 transparent; } }\n.ma-root .flow-fold { width: 26px; height: 26px; display: grid; place-items: center; border: none; background: none; border-radius: 7px; color: var(--faint); cursor: pointer; transition: background 0.12s, color 0.12s; }\n.ma-root .flow-fold:hover { background: var(--hover); color: var(--text); }\n.ma-root .flow-fold svg { width: 15px; height: 15px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; transition: transform 0.15s; }\n.ma-root .monitor-flow-card.is-folded .flow-fold svg, .ma-root .monitor-notice-card.is-folded .flow-fold svg { transform: rotate(-90deg); }\n.ma-root .monitor-flow-card.is-folded .monitor-flow-list, .ma-root .monitor-notice-card.is-folded .monitor-notice-tabs, .ma-root .monitor-notice-card.is-folded .monitor-feed-scroll { display: none; }\n.ma-root .monitor-cols { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: 14px; margin-bottom: 14px; align-items: start; }\n.ma-root .monitor-cols--feed { grid-auto-rows: 420px; align-items: stretch; }\n@media (max-width: 1080px) {\n  .ma-root .monitor-cols { grid-template-columns: minmax(0, 1fr); }\n}\n.ma-root .monitor-chart-card .card-head { align-items: center; }\n.ma-root .chart-wrap { margin-top: 10px; position: relative; }\n.ma-root .chart-tip { position: absolute; top: 12px; left: 0; display: none; pointer-events: none; z-index: 5; min-width: 160px; max-width: 260px; padding: 8px 10px; border-radius: 8px; background: var(--surface); border: 1px solid var(--border-strong); box-shadow: 0 6px 18px rgba(0, 0, 0, .12); font-size: 12px; line-height: 1.65; }\n.ma-root .chart-tip.is-on { display: block; }\n.ma-root .chart-tip-head { color: var(--muted); margin-bottom: 3px; }\n.ma-root .chart-tip-row { display: flex; justify-content: space-between; gap: 14px; }\n.ma-root .chart-tip-row b { font-weight: 600; font-variant-numeric: tabular-nums; }\n.ma-root .chart-tip-row span { font-variant-numeric: tabular-nums; }\n.ma-root .chart-tip-sep { height: 1px; background: var(--divider); margin: 5px 0; }\n.ma-root .chart-tip-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 5px; vertical-align: 1px; }\n.ma-root[data-ma-theme='dark'] .chart-tip { box-shadow: 0 6px 18px rgba(0, 0, 0, .5); }\n.ma-root .chart { width: 100%; height: auto; max-height: 320px; display: block; }\n.ma-root .chart .grid-line { stroke: var(--divider); stroke-width: 1; }\n.ma-root .chart .axis-label { fill: var(--faint); font-size: 11px; }\n.ma-root .chart .line { fill: none; stroke: var(--chart-accent, var(--accent)); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }\n.ma-root .chart .dots circle { fill: var(--surface); stroke: var(--chart-accent, var(--accent)); stroke-width: 1.6; }\n.ma-root .chart .spend-bar { fill: var(--warn-strong); opacity: 0.35; }\n.ma-root .chart-legend { display: flex; gap: 16px; flex-wrap: wrap; margin-top: 6px; font-size: 12px; color: var(--muted); }\n.ma-root .chart-legend i { display: inline-block; vertical-align: 1px; margin-right: 6px; }\n.ma-root .legend-line { width: 16px; height: 2px; background: var(--accent); }\n.ma-root .legend-bar { width: 10px; height: 10px; border-radius: 2px; background: var(--warn-strong); opacity: 0.45; }\n.ma-root .monitor-chips { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 12px; }\n.ma-root .monitor-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 9px; font-size: 12px; background: var(--surface-2); border: 1px solid var(--border); border-radius: 999px; color: var(--text); cursor: pointer; }\n.ma-root .monitor-chip:hover { border-color: var(--border-strong); background: var(--hover); }\n.ma-root .monitor-chip .dot { margin-right: 0; }\n.ma-root .monitor-chip-value { color: var(--muted); }\n.ma-root .monitor-flow-row { padding: 9px 0; border-bottom: 1px dashed var(--divider); }\n.ma-root .monitor-flow-row:last-child { border-bottom: none; padding-bottom: 2px; }\n.ma-root .monitor-flow-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }\n.ma-root .monitor-flow-key { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .monitor-flow-meta { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 3px; font-size: 11px; color: var(--faint); }\n.ma-root .monitor-sites-head { align-items: flex-start; gap: 12px; flex-wrap: wrap; }\n.ma-root .monitor-sites-title { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; min-width: 0; }\n.ma-root .monitor-sites-title .hint { margin: 0; }\n.ma-root .monitor-sync-controls { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; flex: 0 0 auto; margin-left: auto; }\n.ma-root .sync-panel { display: flex; align-items: center; gap: 8px; height: 30px; padding: 2px 4px; background: var(--bg); border: 1px solid var(--border); border-radius: 8px; }\n.ma-root .sync-panel input[type='number'] { width: 100px; height: 24px; padding: 0 9px; border-radius: 7px; font-size: 12px; }\n.ma-root .sync-panel .sync-interval { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--muted); white-space: nowrap; padding-left: 4px; }\n.ma-root .sync-panel .sync-interval input[type='number'] { width: 44px; height: 24px; padding: 0 4px; text-align: right; }\n.ma-root .sync-panel .sync-interval-unit { color: var(--faint); }\n@media (max-width: 1240px) {\n  .ma-root .sites-bar > .sync-panel .sync-interval-unit { display: none; }\n}\n.ma-root .sync-panel input[type='number']::placeholder { color: var(--faint); }\n.ma-root .sync-panel button.primary { height: 24px; padding: 0 12px; border-radius: 7px; }\n.ma-root .sync-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; }\n.ma-root .sync-actions button { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }\n.ma-root .sync-actions button svg { width: 14px; height: 14px; opacity: .8; }\n.ma-root .monitor-sync-controls .field { margin: 0; }\n.ma-root .monitor-sync-controls .field > span { font-size: 11px; }\n.ma-root .monitor-sync-controls input[type='number'] { width: 74px; }\n.ma-root .monitor-sync-controls button { display: inline-flex; align-items: center; gap: 6px; }\n.ma-root .monitor-sync-controls button svg { width: 14px; height: 14px; opacity: .75; }\n.ma-root .sites-head { display: flex; flex-direction: column; gap: 10px; margin-bottom: 14px; }\n.ma-root .sites-title-block { display: flex; align-items: baseline; gap: 10px; min-width: 0; }\n.ma-root .sites-title-block h3 { margin: 0; font-size: 16px; font-weight: 600; letter-spacing: -0.1px; white-space: nowrap; }\n.ma-root .sites-title-block .hint { margin: 0; font-size: 12px; color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .sites-bar { display: flex; align-items: center; gap: 10px; flex-wrap: nowrap; min-width: 0; }\n.ma-root .sites-bar .grow { flex: 1 1 auto; min-width: 8px; }\n.ma-root .sites-bar > .sync-panel { flex: none; }\n.ma-root .sites-bar > input[type='search'] { flex: 0 1 220px; min-width: 108px; height: 30px; }\n.ma-root .sites-bar .site-pager { display: inline-flex; align-items: center; gap: 8px; flex: none; white-space: nowrap; }\n.ma-root .sites-actions { flex: none; display: flex; align-items: center; gap: 8px; white-space: nowrap; }\n.ma-root .sites-actions button { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; height: 30px; }\n.ma-root .sites-actions button svg { width: 14px; height: 14px; opacity: .8; }\n@media (max-width: 1300px) {\n  .ma-root .sites-bar .site-pager .range { display: none; }\n  .ma-root .sites-bar > input[type='search'] { flex-basis: 150px; }\n  .ma-root .sites-bar { gap: 8px; }\n}\n@media (max-width: 1180px) {\n  .ma-root .sites-bar > input[type='search'] { flex-basis: 120px; min-width: 76px; }\n}\n@media (max-width: 1100px) {\n  .ma-root .sites-bar > .sync-panel input[type='number'] { width: 88px; }\n  .ma-root .sites-bar > .sync-panel .sync-interval input[type='number'] { width: 44px; }\n  .ma-root .sites-bar > input[type='search'] { flex-basis: 96px; min-width: 68px; }\n}\n@media (max-width: 1040px) {\n  .ma-root .sites-title-block .hint { display: none; }\n  .ma-root .sites-bar { gap: 6px; }\n  .ma-root .sites-bar > .sync-panel { padding: 4px 6px; gap: 6px; }\n  .ma-root .sites-bar > .sync-panel input[type='number'] { width: 58px; }\n  .ma-root .sites-bar > .sync-panel .sync-interval input[type='number'] { width: 38px; }\n  .ma-root .sites-bar .site-pager { gap: 6px; }\n}\n@media (max-width: 980px) {\n  .ma-root .sites-bar > .sync-panel .sync-interval span:first-child { display: none; }\n  .ma-root .sites-bar > input[type='search'] { flex-basis: 64px; min-width: 52px; }\n}\n@media (max-width: 960px) {\n  .ma-root .sites-bar { flex-wrap: wrap; row-gap: 8px; }\n  .ma-root .sites-bar .grow { display: none; }\n  .ma-root .sites-bar > input[type='search'] { flex: 1 1 100%; min-width: 0; }\n}\n.ma-root .drop-zone { display: none; position: absolute; left: 0; right: 0; z-index: 6; align-items: center; justify-content: center; height: 34px; border: 1px dashed var(--border-strong, var(--border)); border-radius: 10px; background: var(--surface); font-size: 12px; color: var(--muted); transition: background .12s ease, color .12s ease; pointer-events: auto; }\n.ma-root .sites-section { position: relative; }\n.ma-root.prov-dragging .drop-zone { display: flex; }\n.ma-root .drop-zone[data-drop='prev'] { top: 40px; }\n.ma-root .drop-zone[data-drop='next'] { bottom: 0; }\n.ma-root .drop-zone[hidden] { display: none !important; }\n.ma-root .drop-zone.active { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); }\n.ma-root .prov-card.is-paused { opacity: .66; }\n.ma-root .prov-card.is-paused .prov-actions { opacity: .8; }\n.ma-root .prov-card.is-paused:hover { opacity: 1; }\n.ma-root .prov-open { width: 18px; height: 18px; margin-left: 2px; }\n.ma-root .prov-open svg { width: 12px; height: 12px; }\n.ma-root .prov-pause { color: var(--muted); }\n.ma-root .prov-card.is-paused .prov-pause { color: var(--warn-strong); }\n.ma-root .prov-pri { display: inline-flex; align-items: center; gap: 2px; padding: 2px 4px 2px 5px; border-radius: 6px; background: var(--hover); cursor: grab; }\n.ma-root .prov-pri:active { cursor: grabbing; }\n.ma-root .prov-pri-no { min-width: 12px; display: inline-grid; place-items: center; font-size: 11px; font-variant-numeric: tabular-nums; color: var(--muted); }\n.ma-root .prov-pri-grip { display: inline-flex; color: var(--faint); }\n.ma-root .prov-pri-grip svg { width: 12px; height: 12px; }\n.ma-root .prov-card.dragging { opacity: .45; }\n.ma-root .prov-card.drop-before { box-shadow: 0 -2px 0 0 var(--accent); }\n.ma-root .prov-card.drop-after { box-shadow: 0 2px 0 0 var(--accent); }\n.ma-root .monitor-sites { display: block; margin-top: 0; }\n.ma-root .site-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 12px; margin-top: 8px; }\n.ma-root .site-pager { display: inline-flex; align-items: center; gap: 8px; }\n.ma-root .site-pager .hint { margin: 0; }\n.ma-root .site-toolbar { display: flex; align-items: flex-end; gap: 8px; flex-wrap: wrap; padding-bottom: 0; }\n.ma-root .site-toolbar input[type='search'] { width: 220px; }\n.ma-root .site-toolbar .hint { margin: 0; }\n.ma-root .monitor-sites-head { padding: 0 2px 6px; }\n.ma-root .monitor-sites { margin-top: 4px; }\n.ma-root .monitor-site { border: 1px solid var(--border); border-radius: 12px; padding: 13px 15px 14px; background: var(--surface); display: flex; flex-direction: column; }\n.ma-root .monitor-site .prov-head { margin-bottom: 0; }\n.ma-root .monitor-site .prov-tiles { margin-top: 11px; }\n.ma-root .monitor-site-groups { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 10px; }\n.ma-root .monitor-site-groups .group-chip { font-size: 11px; padding: 1px 6px; max-width: 100%; background: var(--surface); border-color: var(--border); }\n.ma-root .monitor-site .prov-actions { margin-top: auto; padding-top: 12px; }\n.ma-root .monitor-site .link-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 6px 11px; font-size: 12px; border: 1px solid var(--border); border-radius: 8px; color: var(--muted); text-decoration: none; }\n.ma-root .monitor-site .link-btn:hover { background: var(--hover); color: var(--text); }\n.ma-root .monitor-site .link-btn svg { width: 14px; height: 14px; opacity: .75; }\n.ma-root .monitor-head-actions { display: flex; align-items: center; gap: 8px; }\n.ma-root .monitor-head-actions .hint { margin: 0; }\n.ma-root .monitor-feed-card { display: flex; flex-direction: column; min-height: 0; overflow: hidden; }\n.ma-root .monitor-feed-card .card-head { flex: none; }\n.ma-root .site-cards .monitor-notice-card { grid-column: -2; grid-row: 1; }\n.ma-root .site-cards .monitor-flow-card { grid-column: -2; grid-row: 2; }\n.ma-root .site-cards .monitor-flow-list { max-height: 200px; }\n.ma-root .site-cards .monitor-notice-card .monitor-feed-scroll { max-height: 180px; }\n.ma-root .monitor-flow-list { max-height: 340px; overflow-y: auto; overscroll-behavior: contain; }\n.ma-root .monitor-feed-scroll { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding-right: 4px; margin-right: -4px; }\n.ma-root .monitor-feed-row { display: flex; gap: 8px; padding: 10px 0; border-bottom: 1px dashed var(--divider); }\n.ma-root .monitor-feed-row:last-child { border-bottom: none; }\n.ma-root .monitor-feed-row .dot { margin-top: 5px; flex: none; }\n.ma-root .monitor-feed-row.read { opacity: 0.6; }\n.ma-root .monitor-feed-body { min-width: 0; flex: 1; }\n.ma-root .monitor-feed-title { font-size: 13px; line-height: 1.5; }\n.ma-root .monitor-feed-detail { margin-top: 2px; font-size: 12px; color: var(--muted); line-height: 1.55; word-break: break-word; white-space: pre-line; }\n.ma-root .monitor-feed-meta { margin-top: 3px; font-size: 11px; color: var(--faint); }\n.ma-root .monitor-feed-group { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0 5px; font-size: 11px; font-weight: 600; color: var(--muted); background: var(--surface); border-bottom: 1px solid var(--divider); }\n.ma-root .monitor-feed-group .hint { margin: 0; }\n.ma-root .monitor-notice-tabs { flex: none; display: flex; gap: 6px; padding-bottom: 8px; overflow-x: auto; scrollbar-width: thin; }\n.ma-root .monitor-notice-tab { flex: none; padding: 3px 10px; font-size: 12px; line-height: 1.6; color: var(--muted); background: var(--surface); border: 1px solid var(--border); border-radius: 999px; cursor: pointer; white-space: nowrap; }\n.ma-root .monitor-notice-tab:hover { border-color: var(--border-strong); color: var(--text); }\n.ma-root .monitor-notice-tab[aria-pressed=\"true\"] { color: var(--accent); background: var(--accent-soft); border-color: transparent; font-weight: 600; }\n.ma-root .monitor-settings { display: flex; align-items: flex-end; gap: 12px; flex-wrap: wrap; margin-top: 12px; }\n.ma-root .monitor-settings .field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }\n.ma-root .monitor-settings .field input { width: 150px; }\n.ma-root .monitor-toolbar { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: flex-end; gap: 10px 16px; margin: 0 0 14px auto; width: fit-content; padding: 8px 12px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; }\n.ma-root .monitor-toolbar .monitor-settings { margin-top: 0; flex-direction: row; align-items: flex-end; gap: 10px 14px; flex-wrap: wrap; }\n.ma-root .monitor-toolbar .monitor-settings .field { font-size: 11px; gap: 3px; }\n.ma-root .monitor-toolbar .monitor-settings .field input { width: 92px; }\n.ma-root .monitor-toolbar-hint { flex: 1 1 240px; min-width: 200px; font-size: 12px; line-height: 1.6; color: var(--faint); }\n.ma-root .empty.small { padding: 18px 0; }\n.ma-root .empty.small h3 { font-size: 13px; }\n.ma-root .drift-val { font-variant-numeric: tabular-nums; }\n.ma-root .drift-val.slower { color: var(--danger); }\n.ma-root .drift-val.faster { color: var(--accent); }\n.ma-root .drift-val.flat { color: var(--muted); }\n.ma-root .algo-card { padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }\n.ma-root .algo-body { display: flex; flex-direction: column; gap: 12px; }\n.ma-root .algo-steps { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 5px; font-size: 12px; line-height: 1.6; color: var(--muted); }\n.ma-root .algo-steps li::marker { color: var(--faint); font-variant-numeric: tabular-nums; }\n.ma-root .algo-steps b { color: var(--text); font-weight: 500; }\n.ma-root .algo-why { padding: 9px 12px; border-left: 2px solid var(--accent-mid); border-radius: 0 7px 7px 0; background: var(--surface-2); font-size: 12px; line-height: 1.6; }\n.ma-root .algo-why-title { color: var(--text); font-weight: 500; margin-bottom: 4px; }\n.ma-root .algo-why ul { margin: 0; padding-left: 18px; color: var(--muted); }\n.ma-root .algo-why li + li { margin-top: 2px; }\n.ma-root .algo-why b { color: var(--text); font-weight: 500; }\n.ma-root .algo-facts { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; }\n.ma-root .algo-facts > div { display: flex; gap: 10px; align-items: baseline; }\n.ma-root .algo-facts .k { color: var(--faint); flex: 0 0 140px; }\n.ma-root .algo-facts .v { color: var(--muted); flex: 1 1 auto; }\n.ma-root .dec-basis { max-width: 260px; }\n.ma-root .basis-cell { display: flex; flex-direction: column; gap: 2px; align-items: flex-start; }\n.ma-root .basis-speed { font-size: 11px; color: var(--muted); white-space: nowrap; }\n.ma-root .basis-cell .sub { font-size: 10.5px; color: var(--faint); line-height: 1.4; }\n.ma-root .affinity-card { padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }\n.ma-root .aff-body { display: flex; flex-direction: column; gap: 10px; }\n.ma-root .aff-body .hint { font-size: 11.5px; line-height: 1.6; }\n.ma-root .aff-modes { display: flex; flex-wrap: wrap; gap: 4px; }\n.ma-root .aff-seg { display: flex; flex-direction: column; align-items: flex-start; gap: 0; padding: 5px 11px 6px; border-radius: 7px; background: var(--hover); border: 1px solid var(--border); color: var(--muted); cursor: pointer; text-align: left; transition: background 0.12s, color 0.12s, border-color 0.12s; }\n.ma-root .aff-seg:hover { background: var(--surface-2); color: var(--text); }\n.ma-root .aff-seg.active { background: var(--accent-soft); border-color: var(--accent-mid); color: var(--text); }\n.ma-root .aff-seg-label { font-size: 12px; font-weight: 500; line-height: 1.3; }\n.ma-root .aff-seg-hint { font-size: 10.5px; color: var(--faint); line-height: 1.3; }\n.ma-root .aff-seg.active .aff-seg-hint { color: var(--muted); }\n.ma-root .aff-now { display: flex; gap: 10px; align-items: baseline; font-size: 11.5px; }\n.ma-root .aff-now .k { color: var(--faint); flex: 0 0 44px; }\n.ma-root .aff-now .v { color: var(--muted); }\n.ma-root .aff-recent { display: flex; flex-direction: column; gap: 3px; }\n.ma-root .aff-recent-title { font-size: 11px; color: var(--faint); margin-bottom: 2px; text-transform: uppercase; letter-spacing: 0.03em; }\n.ma-root .aff-recent-row { display: flex; gap: 10px; align-items: baseline; font-size: 11px; padding: 3px 8px; border-radius: 5px; background: var(--hover); }\n.ma-root .aff-recent-row > span:first-child { flex: 0 0 70px; }\n.ma-root .aff-recent-row > span:nth-child(2) { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .aff-recent-row .dim { color: var(--faint); font-variant-numeric: tabular-nums; }\n.ma-root .aff-actions { display: flex; gap: 6px; }\n.ma-root .route-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 20px; }\n.ma-root .route-head-left h2 { margin: 0 0 6px; font-size: 17px; letter-spacing: -0.01em; display: flex; align-items: center; gap: 10px; }\n.ma-root .route-head-left .sub { margin: 0; font-size: var(--fs-2); color: var(--muted); }\n.ma-root .route-head-right { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }\n.ma-root .route-conn { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fs-1); font-weight: 500; padding: 3px 9px; border-radius: 999px; background: var(--chip, rgba(0, 0, 0, 0.05)); color: var(--muted); }\n.ma-root .route-conn::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: 0.5; }\n.ma-root .route-conn-live { color: var(--success); background: var(--success-soft); }\n.ma-root .route-conn-live::before { opacity: 1; animation: ma-route-breathe 2.4s ease-in-out infinite; }\n.ma-root .route-conn-warn { color: var(--warn); background: var(--warn-soft); }\n.ma-root .route-conn-warn::before { opacity: 1; animation: ma-route-breathe 0.9s ease-in-out infinite; }\n@keyframes ma-route-breathe { 0%, 100% { box-shadow: 0 0 0 0 currentColor; opacity: 1; } 50% { box-shadow: 0 0 0 3px transparent; opacity: 0.45; } }\n.ma-root .route-stage { position: relative; padding: 22px 20px; margin-bottom: 18px; border: 1px solid var(--border, rgba(0, 0, 0, 0.1)); border-radius: var(--radius); background: radial-gradient(circle at 22% 50%, var(--accent-soft) 0%, transparent 42%), var(--panel, #fff); box-shadow: var(--shadow); overflow: hidden; }\n.ma-root .route-stage::before { content: ''; position: absolute; inset: 0; background-image: linear-gradient(to right, var(--border, rgba(0,0,0,0.05)) 1px, transparent 1px), linear-gradient(to bottom, var(--border, rgba(0,0,0,0.05)) 1px, transparent 1px); background-size: 40px 40px; opacity: 0.35; pointer-events: none; mask-image: radial-gradient(circle at 30% 50%, #000 20%, transparent 75%); -webkit-mask-image: radial-gradient(circle at 30% 50%, #000 20%, transparent 75%); }\n.ma-root .route-diagram { position: relative; display: flex; align-items: stretch; min-height: 120px; z-index: 1; }\n.ma-root .route-node { position: relative; z-index: 3; width: 148px; flex: none; margin: auto 0; padding: 12px 14px; border: 1px solid var(--border-strong, rgba(0, 0, 0, 0.16)); border-radius: 11px; background: var(--panel, #fff); box-shadow: 0 2px 8px rgba(16, 24, 40, 0.06); text-align: center; transition: box-shadow 0.25s ease, border-color 0.25s ease; }\n.ma-root .route-node-title { font-weight: 600; font-size: var(--fs-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .route-node-sub { font-size: var(--fs-1); color: var(--faint); margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .route-node-sub code { font-size: 10.5px; background: var(--chip, rgba(0, 0, 0, 0.05)); padding: 1px 5px; border-radius: 4px; }\n.ma-root .route-node-badge { margin-top: 8px; font-size: 10px; font-weight: 600; letter-spacing: 0.02em; padding: 2px 9px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); display: inline-block; }\n.ma-root .route-node-gateway { margin-left: 88px; margin-right: 36px; width: 132px; flex: none; }\n.ma-root .route-node-gateway.is-active { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft), 0 2px 10px rgba(15, 118, 110, 0.14); }\n.ma-root .route-node-gateway .route-node-ripple { position: absolute; inset: -6px; border-radius: 14px; border: 1.5px solid var(--accent); opacity: 0; pointer-events: none; }\n.ma-root .route-node-gateway.is-active .route-node-ripple { animation: ma-route-ripple 1.8s ease-out infinite; }\n@keyframes ma-route-ripple { 0% { opacity: 0.55; transform: scale(1); } 100% { opacity: 0; transform: scale(1.14); } }\n.ma-root .route-svg { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 2; overflow: visible; pointer-events: none; }\n.ma-root .route-line { fill: none; stroke-width: 2; stroke-linecap: round; transition: stroke 0.3s ease, stroke-width 0.3s ease; }\n.ma-root .route-line-in { stroke: var(--border-strong, rgba(0, 0, 0, 0.18)); stroke-width: 1.5; }\n.ma-root .route-line-pending { stroke: var(--border-strong, rgba(0, 0, 0, 0.22)); stroke-dasharray: 3 5; }\n.ma-root .route-line-running { stroke: var(--accent); stroke-width: 2.4; stroke-dasharray: 9 6; filter: drop-shadow(0 0 3px var(--accent-mid)); animation: ma-route-flow 0.9s linear infinite; }\n@keyframes ma-route-flow { to { stroke-dashoffset: -30; } }\n.ma-root .route-line-ok { stroke: var(--success); stroke-width: 2; }\n.ma-root .route-line-fail { stroke: var(--danger); stroke-width: 2; stroke-dasharray: 4 4; opacity: 0.85; }\n.ma-root .route-boxes { position: relative; flex: 1; min-width: 240px; }\n.ma-root .route-box { position: absolute; left: 0; right: 0; padding: 8px 12px; border: 1px solid var(--border, rgba(0, 0, 0, 0.12)); border-radius: 9px; background: var(--panel, #fff); box-shadow: 0 1px 3px rgba(16, 24, 40, 0.05); z-index: 3; overflow: hidden; transition: border-color 0.3s ease, box-shadow 0.3s ease, transform 0.25s ease; }\n.ma-root .route-box-name { font-weight: 600; font-size: var(--fs-2); display: flex; align-items: center; gap: 6px; overflow: hidden; white-space: nowrap; }\n.ma-root .route-box-name .route-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--faint); }\n.ma-root .route-box-state { font-size: var(--fs-1); color: var(--faint); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .route-box-err { font-size: 10.5px; color: var(--danger); margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.9; }\n.ma-root .route-box-pending { border-style: dashed; }\n.ma-root .route-box-pending .route-dot { background: var(--faint); }\n.ma-root .route-box-running { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft), 0 2px 10px rgba(15, 118, 110, 0.12); transform: translateX(2px); }\n.ma-root .route-box-running .route-dot { background: var(--accent); animation: ma-route-breathe 1.2s ease-in-out infinite; }\n.ma-root .route-box-running .route-box-state { color: var(--accent); font-weight: 500; }\n.ma-root .route-box-ok { border-color: var(--success); }\n.ma-root .route-box-ok .route-dot { background: var(--success); }\n.ma-root .route-box-ok .route-box-state { color: var(--success); }\n.ma-root .route-box-fail { border-color: var(--danger); background: var(--danger-soft); }\n.ma-root .route-box-fail .route-dot { background: var(--danger); }\n.ma-root .route-box-fail .route-box-state { color: var(--danger); }\n.ma-root .route-idle { position: relative; z-index: 1; padding: 56px 24px; text-align: center; color: var(--muted); }\n.ma-root .route-idle-icon { width: 44px; height: 44px; margin: 0 auto 14px; opacity: 0.35; }\n.ma-root .route-idle p { margin: 0 0 8px; font-size: var(--fs-2); }\n.ma-root .route-idle code { font-size: 11.5px; padding: 3px 8px; border-radius: 6px; background: var(--chip, rgba(0, 0, 0, 0.05)); color: var(--text); }\n.ma-root .route-explain { padding: 14px 16px; border-radius: var(--radius); background: var(--chip, rgba(0, 0, 0, 0.03)); border: 1px solid var(--border, rgba(0, 0, 0, 0.06)); margin-bottom: 18px; }\n.ma-root .route-explain h3 { margin: 0 0 10px; font-size: var(--fs-2); font-weight: 600; display: flex; align-items: center; gap: 7px; }\n.ma-root .route-explain-list { margin: 0; padding-left: 0; list-style: none; font-size: var(--fs-2); line-height: 1.95; color: var(--muted); }\n.ma-root .route-explain-list li { position: relative; padding-left: 16px; }\n.ma-root .route-explain-list li::before { content: ''; position: absolute; left: 2px; top: 0.78em; width: 4px; height: 4px; border-radius: 50%; background: var(--faint); opacity: 0.6; }\n.ma-root .route-explain-list code { font-size: 11.5px; padding: 1px 5px; border-radius: 4px; background: var(--panel, #fff); color: var(--text); }\n.ma-root .route-history h3 { margin: 0 0 10px; font-size: var(--fs-2); font-weight: 600; }\n.ma-root .route-history-rows { display: flex; flex-direction: column; gap: 1px; }\n.ma-root .route-history-row { display: grid; grid-template-columns: 16px 58px minmax(90px, 130px) 1fr 76px minmax(90px, 150px); align-items: center; gap: 10px; padding: 7px 10px; border-radius: 7px; font-size: var(--fs-2); transition: background 0.15s ease; }\n.ma-root .route-history-row:hover { background: var(--chip, rgba(0, 0, 0, 0.03)); }\n.ma-root .route-h-client { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .route-h-model { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .route-h-model code { font-size: 11.5px; color: var(--text); }\n.ma-root .route-h-tries, .ma-root .route-h-state { color: var(--faint); font-size: var(--fs-1); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .route-history-row .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); opacity: 0.5; }\n.ma-root .route-history-row .dot.ok { background: var(--success); opacity: 1; }\n.ma-root .route-history-row .dot.warn { background: var(--warn-strong); opacity: 1; animation: ma-route-breathe 1.4s ease-in-out infinite; }\n.ma-root .route-history-row .dot.bad { background: var(--danger); opacity: 1; }\n.ma-root[data-ma-theme='dark'] .route-stage::before { opacity: 0.18; }\n.ma-root[data-ma-theme='dark'] .route-node, .ma-root[data-ma-theme='dark'] .route-box { box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4); }\n.ma-root .decision-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: start; margin-bottom: 12px; }\n@media (max-width: 1180px) {\n  .ma-root .decision-grid { grid-template-columns: minmax(0, 1fr); }\n}\n.ma-root .decision-col { display: flex; flex-direction: column; gap: 12px; min-width: 0; }\n.ma-root .decision-col > .card { margin: 0; align-self: start; width: 100%; }\n.ma-root .algo-compact { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }\n.ma-root .algo-chip { font-size: var(--fs-1); padding: 3px 9px; border-radius: 999px; background: var(--chip, rgba(0, 0, 0, 0.05)); color: var(--muted); cursor: help; white-space: nowrap; }\n.ma-root .algo-chip:hover { background: var(--accent-soft); color: var(--accent); }\n.ma-root .algo-details, .ma-root .aff-details { margin-top: 8px; }\n.ma-root .algo-details > summary, .ma-root .aff-details > summary { cursor: pointer; font-size: var(--fs-1); color: var(--faint); padding: 3px 0; list-style: none; display: flex; align-items: center; gap: 5px; user-select: none; }\n.ma-root .algo-details > summary::-webkit-details-marker, .ma-root .aff-details > summary::-webkit-details-marker { display: none; }\n.ma-root .algo-details > summary::before, .ma-root .aff-details > summary::before { content: '▸'; font-size: 9px; transition: transform 0.15s ease; }\n.ma-root .algo-details[open] > summary::before, .ma-root .aff-details[open] > summary::before { transform: rotate(90deg); }\n.ma-root .algo-details > summary:hover, .ma-root .aff-details > summary:hover { color: var(--text); }\n.ma-root .algo-details[open] > summary, .ma-root .aff-details[open] > summary { margin-bottom: 8px; color: var(--muted); }\n.ma-root .aff-modes { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }\n.ma-root .aff-seg { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; padding: 4px 9px; border: 1px solid var(--border, rgba(0, 0, 0, 0.12)); border-radius: 8px; background: var(--panel, #fff); cursor: pointer; transition: border-color 0.15s ease, background 0.15s ease; text-align: left; }\n.ma-root .aff-seg:hover { border-color: var(--border-strong, rgba(0, 0, 0, 0.22)); }\n.ma-root .aff-seg.active { border-color: var(--accent); background: var(--accent-soft); }\n.ma-root .aff-seg-label { font-size: var(--fs-1); font-weight: 500; color: var(--text); white-space: nowrap; }\n.ma-root .aff-seg.active .aff-seg-label { color: var(--accent); }\n.ma-root .aff-seg-hint { font-size: 10px; color: var(--faint); white-space: nowrap; }\n.ma-root .aff-now { display: flex; align-items: baseline; gap: 6px; font-size: var(--fs-1); color: var(--faint); margin-bottom: 2px; }\n.ma-root .aff-now .k { flex: none; }\n.ma-root .aff-now .v { color: var(--muted); }\n.ma-root .aff-recent { margin-top: 8px; }\n.ma-root .aff-recent-title { font-size: var(--fs-1); color: var(--faint); margin-bottom: 4px; }\n.ma-root .aff-recent-row { display: grid; grid-template-columns: 70px 1fr 70px 64px; gap: 8px; font-size: var(--fs-1); padding: 2px 0; align-items: baseline; }\n.ma-root .aff-actions { margin-top: 8px; }\n.ma-root .algo-inline { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 7px 12px; margin-bottom: 12px; border-radius: 8px; background: var(--chip, rgba(0, 0, 0, 0.04)); font-size: var(--fs-1); color: var(--muted); }\n.ma-root .algo-flow { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }\n.ma-root .algo-flow i { font-style: normal; color: var(--faint); opacity: 0.7; }\n.ma-root .algo-cal { font-size: 10px; padding: 2px 7px; border-radius: 999px; background: var(--success-soft); color: var(--success); font-weight: 500; white-space: nowrap; }\n.ma-root .algo-cal.none { background: var(--chip, rgba(0, 0, 0, 0.06)); color: var(--faint); font-weight: 400; }\n.ma-root .algo-inline-details { margin-left: auto; }\n.ma-root .algo-inline-details > summary { cursor: pointer; font-size: var(--fs-1); color: var(--faint); list-style: none; display: inline-flex; align-items: center; gap: 4px; user-select: none; white-space: nowrap; }\n.ma-root .algo-inline-details > summary::-webkit-details-marker { display: none; }\n.ma-root .algo-inline-details > summary::before { content: '▸'; font-size: 9px; transition: transform 0.15s ease; }\n.ma-root .algo-inline-details[open] > summary::before { transform: rotate(90deg); }\n.ma-root .algo-inline-details > summary:hover { color: var(--text); }\n.ma-root .algo-inline-details[open] { flex-basis: 100%; margin-left: 0; }\n.ma-root .algo-details-body { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--border, rgba(0, 0, 0, 0.1)); }\n.ma-root .decision-grid { align-items: stretch; }\n.ma-root .decision-col { display: flex; flex-direction: column; gap: 12px; }\n.ma-root .decision-col > .card { margin: 0; flex: none; display: flex; flex-direction: column; }\n.ma-root .decision-col > .card > .aff-body, .ma-root .decision-col > .card > .gate-body { display: flex; flex-direction: column; }\n.ma-root .gate-title { font-size: var(--fs-2); font-weight: 600; color: var(--text); margin-bottom: 10px; }\n.ma-root .algo-inline-spacer { flex: 1 1 auto; }\n.ma-root .pill-label { font-size: 10.5px; font-weight: 600; letter-spacing: 0.02em; padding: 2px 8px; border-radius: 999px; background: var(--panel, #fff); color: var(--muted); border: 1px solid var(--border, rgba(0, 0, 0, 0.1)); white-space: nowrap; }\n.ma-root .aff-group { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }\n.ma-root .aff-inline { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }\n.ma-root .aff-inline-seg { font-size: 10.5px; padding: 2.5px 9px; border-radius: 999px; border: 1px solid var(--border-strong, rgba(0, 0, 0, 0.16)); background: var(--panel, #fff); color: var(--muted); cursor: pointer; white-space: nowrap; transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease; box-shadow: 0 1px 1px rgba(16, 24, 40, 0.04); }\n.ma-root .aff-inline-seg:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }\n.ma-root .aff-inline-seg.active { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 500; }\n.ma-root .aff-inline-seg.active:hover { background: var(--accent); color: #fff; }\n.ma-root .gate-card { width: 100%; }\n.ma-root .gate-switches { display: flex; align-items: flex-start; justify-content: space-between; gap: 32px; flex-wrap: wrap; margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--border, rgba(0, 0, 0, 0.1)); }\n.ma-root .gate-switch-left { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; flex: 1 1 auto; min-width: 0; }\n.ma-root .gate-switch-right { flex: 0 0 auto; max-width: 46%; }\n.ma-root .route-groups { margin-top: 24px; padding-top: 20px; border-top: 1px solid var(--border, rgba(0, 0, 0, 0.08)); }\n.ma-root .route-groups-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; }\n.ma-root .route-groups-head h3 { margin: 0; font-size: 13px; font-weight: 600; }\n.ma-root .route-groups-note { font-size: var(--fs-1); color: var(--faint); }\n.ma-root .route-groups-beta { font-size: 10px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: var(--chip, rgba(0, 0, 0, 0.05)); color: var(--muted); letter-spacing: 0.02em; }\n.ma-root .route-group-new { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; font-size: var(--fs-1); padding: 4px 11px; border-radius: 7px; border: 1px solid var(--accent); background: var(--accent-soft); color: var(--accent); cursor: pointer; font-weight: 500; }\n.ma-root .route-group-new:hover { background: var(--accent); color: #fff; }\n.ma-root .route-group-new svg { width: 12px; height: 12px; }\n.ma-root .route-groups-empty { padding: 22px; text-align: center; font-size: var(--fs-2); color: var(--faint); border: 1px dashed var(--border, rgba(0, 0, 0, 0.12)); border-radius: var(--radius); }\n.ma-root .route-group-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 12px; }\n.ma-root .route-group-card { border: 1px solid var(--border, rgba(0, 0, 0, 0.1)); border-radius: 10px; padding: 11px 13px; background: var(--panel, #fff); transition: border-color 0.15s ease, box-shadow 0.15s ease; }\n.ma-root .route-group-card.active { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }\n.ma-root .route-group-top { display: flex; align-items: center; gap: 7px; margin-bottom: 9px; }\n.ma-root .route-group-name { flex: 1; min-width: 0; font-size: var(--fs-2); font-weight: 600; color: var(--text); border: 1px solid transparent; background: transparent; padding: 3px 6px; border-radius: 6px; font-family: inherit; }\n.ma-root .route-group-name:hover { border-color: var(--border, rgba(0, 0, 0, 0.12)); }\n.ma-root .route-group-name:focus { outline: none; border-color: var(--accent); background: var(--panel, #fff); }\n.ma-root .route-group-badge.on { font-size: 10px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: var(--accent); color: #fff; white-space: nowrap; }\n.ma-root .route-group-use { font-size: 10.5px; padding: 2.5px 9px; border-radius: 999px; border: 1px solid var(--border-strong, rgba(0, 0, 0, 0.16)); background: var(--panel, #fff); color: var(--muted); cursor: pointer; white-space: nowrap; }\n.ma-root .route-group-use:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }\n.ma-root .route-group-del { border: none; background: transparent; color: var(--faint); cursor: pointer; padding: 2px; display: inline-flex; }\n.ma-root .route-group-del:hover { color: var(--danger); }\n.ma-root .route-group-del svg { width: 12px; height: 12px; }\n.ma-root .route-group-algos { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 9px; padding-bottom: 9px; border-bottom: 1px dashed var(--border, rgba(0, 0, 0, 0.08)); }\n.ma-root .route-algo { font-size: 10.5px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border, rgba(0, 0, 0, 0.12)); background: var(--panel, #fff); color: var(--muted); cursor: pointer; white-space: nowrap; }\n.ma-root .route-algo:hover { border-color: var(--accent); color: var(--accent); }\n.ma-root .route-algo.active { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 500; }\n.ma-root .route-group-members { display: flex; flex-wrap: wrap; gap: 4px; }\n.ma-root .route-member { font-size: 10.5px; padding: 2px 8px; border-radius: 6px; border: 1px solid var(--border, rgba(0, 0, 0, 0.1)); background: var(--chip, rgba(0, 0, 0, 0.03)); color: var(--faint); cursor: pointer; white-space: nowrap; }\n.ma-root .route-member:hover { border-color: var(--accent); color: var(--accent); }\n.ma-root .route-member.on { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); font-weight: 500; }\n.ma-root .route-group-hint { font-size: var(--fs-1); color: var(--faint); }\n.ma-root .gate-top-switch { margin-bottom: 12px; padding-bottom: 12px; border-bottom: 1px dashed var(--border, rgba(0, 0, 0, 0.08)); }\n.ma-root .gate-switches { justify-content: flex-start; }\n.ma-root .gate-switch-left { flex: 1 1 auto; }\n.ma-root .rg-id { font-size: 10px; font-family: var(--mono, ui-monospace, monospace); color: var(--faint); padding: 1px 6px; border-radius: 5px; background: var(--chip, rgba(0, 0, 0, 0.04)); }\n.ma-root .route-group-use.off { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }\n.ma-root .rg-row { display: grid; grid-template-columns: 88px minmax(0, 1fr); gap: 12px; align-items: start; padding: 9px 0; border-top: 1px dashed var(--border, rgba(0, 0, 0, 0.07)); }\n.ma-root .rg-row:first-of-type { border-top: none; }\n.ma-root .rg-row-label { font-size: var(--fs-1); color: var(--muted); padding-top: 3px; text-align: right; white-space: nowrap; }\n.ma-root .rg-row-body { min-width: 0; }\n.ma-root .rg-row-hint { font-size: 10.5px; color: var(--faint); line-height: 1.55; margin-top: 5px; }\n.ma-root .rg-seg { font-size: 10.5px; padding: 2.5px 9px; border-radius: 999px; border: 1px solid var(--border, rgba(0, 0, 0, 0.12)); background: var(--panel, #fff); color: var(--muted); cursor: pointer; white-space: nowrap; margin: 0 4px 4px 0; }\n.ma-root .rg-seg:hover { border-color: var(--accent); color: var(--accent); }\n.ma-root .rg-seg.active { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 500; }\n.ma-root .rg-row-body > .rg-seg:last-child { margin-right: 0; }\n.ma-root .rg-members { display: flex; flex-direction: column; gap: 3px; }\n.ma-root .rg-member { display: flex; align-items: center; gap: 6px; padding: 3px 8px; border-radius: 6px; background: var(--chip, rgba(0, 0, 0, 0.03)); font-size: 11px; }\n.ma-root .rg-member-idx { font-size: 10px; color: var(--faint); font-variant-numeric: tabular-nums; min-width: 12px; }\n.ma-root .rg-member-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--mono, ui-monospace, monospace); font-size: 10.5px; }\n.ma-root .rg-mini { border: none; background: transparent; color: var(--faint); cursor: pointer; font-size: 11px; line-height: 1; padding: 1px 4px; border-radius: 4px; }\n.ma-root .rg-mini:hover:not(:disabled) { background: var(--panel, #fff); color: var(--text); }\n.ma-root .rg-mini:disabled { opacity: 0.25; cursor: default; }\n.ma-root .rg-mini.danger:hover { color: var(--danger); }\n.ma-root .rg-add-model { margin-top: 6px; font-size: 10.5px; padding: 3px 7px; border-radius: 6px; border: 1px dashed var(--border-strong, rgba(0, 0, 0, 0.16)); background: transparent; color: var(--accent); cursor: pointer; font-family: inherit; max-width: 100%; }\n.ma-root .rg-patterns { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 5px; }\n.ma-root .rg-pattern { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; font-family: var(--mono, ui-monospace, monospace); padding: 2px 4px 2px 8px; border-radius: 5px; background: var(--info-soft, #eef1fd); color: var(--info, #3b5bdb); }\n.ma-root .rg-pattern-input { width: 100%; font-size: 10.5px; padding: 4px 8px; border-radius: 6px; border: 1px solid var(--border, rgba(0, 0, 0, 0.12)); background: var(--panel, #fff); color: var(--text); font-family: inherit; }\n.ma-root .rg-pattern-input:focus { outline: none; border-color: var(--accent); }\n.ma-root .route-group-list { grid-template-columns: minmax(0, 1fr); }\n.ma-root .route-group-card { padding: 9px 12px; }\n.ma-root .route-group-card.expanded { padding: 11px 13px; }\n.ma-root .rg-summary { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; min-width: 0; flex: 1; }\n.ma-root .rg-summary-name { font-size: var(--fs-2); font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .rg-summary-meta { font-size: var(--fs-1); color: var(--faint); white-space: nowrap; }\n.ma-root .rg-summary-algo { font-size: 10.5px; padding: 1.5px 8px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-weight: 500; white-space: nowrap; }\n.ma-root .rg-top-actions { display: flex; align-items: center; gap: 6px; flex: none; }\n.ma-root .rg-expand { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; padding: 2.5px 9px; border-radius: 999px; border: 1px solid var(--border, rgba(0, 0, 0, 0.12)); background: var(--panel, #fff); color: var(--muted); cursor: pointer; white-space: nowrap; }\n.ma-root .rg-expand:hover { border-color: var(--accent); color: var(--accent); }\n.ma-root .rg-caret { font-size: 8px; transition: transform 0.15s ease; display: inline-block; }\n.ma-root .rg-caret.open { transform: rotate(180deg); }\n.ma-root .rg-settings { margin-top: 10px; padding-top: 4px; }\n.ma-root .rg-name-full { width: 100%; }\n.ma-root .rg-save-row { display: flex; justify-content: flex-end; padding-top: 11px; margin-top: 4px; border-top: 1px dashed var(--border, rgba(0, 0, 0, 0.08)); }\n.ma-root .rg-save { font-size: var(--fs-1); font-weight: 500; padding: 5px 16px; border-radius: 7px; border: 1px solid var(--accent); background: var(--accent); color: #fff; cursor: pointer; }\n.ma-root .rg-save:hover { filter: brightness(1.08); }\n.ma-root .global-search-wrap { position: relative; margin-left: auto; margin-right: 10px; }\n.ma-root .global-search { width: 210px; font-size: var(--fs-1); padding: 5px 10px; border-radius: 8px; border: 1px solid var(--border, rgba(0, 0, 0, 0.12)); background: var(--panel, #fff); color: var(--text); font-family: inherit; transition: width 0.18s ease, border-color 0.15s ease; }\n.ma-root .global-search:focus { outline: none; border-color: var(--accent); width: 300px; }\n.ma-root .global-search-results { position: absolute; top: calc(100% + 6px); right: 0; width: 380px; max-height: 420px; overflow-y: auto; background: var(--panel, #fff); border: 1px solid var(--border-strong, rgba(0, 0, 0, 0.16)); border-radius: 10px; box-shadow: 0 8px 28px rgba(16, 24, 40, 0.16); z-index: 300; padding: 5px; }\n.ma-root .gs-hit { display: flex; align-items: baseline; gap: 7px; width: 100%; text-align: left; padding: 6px 9px; border: none; background: transparent; border-radius: 6px; cursor: pointer; font-family: inherit; }\n.ma-root .gs-hit:hover { background: var(--accent-soft); }\n.ma-root .gs-type { font-size: 9.5px; font-weight: 600; padding: 1px 6px; border-radius: 4px; background: var(--chip, rgba(0, 0, 0, 0.06)); color: var(--muted); flex: none; white-space: nowrap; }\n.ma-root .gs-title { font-size: var(--fs-1); color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .gs-sub { font-size: 10px; color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-left: auto; flex: none; max-width: 45%; }\n.ma-root .gs-empty { padding: 18px; text-align: center; font-size: var(--fs-1); color: var(--faint); }\n.ma-root .export-btn { cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }\n.ma-root .export-btn svg { width: 11px; height: 11px; }\n.ma-root .export-pop { position: absolute; top: calc(100% + 8px); right: 0; min-width: 260px; padding: 6px; background: var(--panel, #fff); border: 1px solid var(--border-strong, rgba(0, 0, 0, 0.16)); border-radius: 10px; box-shadow: 0 8px 28px rgba(16, 24, 40, 0.16); z-index: 300; }\n.ma-root #topbar-badges { position: relative; }\n.ma-root .export-row { display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-radius: 6px; font-size: var(--fs-1); }\n.ma-root .export-row:hover { background: var(--chip, rgba(0, 0, 0, 0.03)); }\n.ma-root .export-name { flex: 1; color: var(--text); }\n.ma-root .export-link { font-size: 10px; padding: 1.5px 7px; border-radius: 5px; border: 1px solid var(--border, rgba(0, 0, 0, 0.12)); color: var(--muted); text-decoration: none; white-space: nowrap; }\n.ma-root .export-link:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }\n@media (max-width: 720px) {\n  .ma-root .global-search { width: 140px; }\n  .ma-root .global-search:focus { width: 200px; }\n  .ma-root .global-search-results { width: min(88vw, 340px); }\n  .ma-root .route-diagram { flex-direction: column; align-items: stretch; gap: 10px; height: auto !important; }\n  .ma-root .route-node-client, .ma-root .route-node-gateway { width: 100% !important; margin: 0 !important; }\n  .ma-root .route-svg { display: none; }\n  .ma-root .route-boxes { position: static !important; width: 100% !important; height: auto !important; margin: 0 !important; display: flex; flex-direction: column; gap: 6px; }\n  .ma-root .route-box { position: static !important; height: auto !important; }\n  .ma-root .route-stage { padding: 14px 12px; }\n  .ma-root .rg-row { grid-template-columns: minmax(0, 1fr); gap: 4px; }\n  .ma-root .rg-row-label { text-align: left; padding-top: 0; }\n  .ma-root .route-group-top { flex-wrap: wrap; gap: 6px; }\n  .ma-root .rg-top-actions { width: 100%; justify-content: flex-end; }\n  .ma-root .algo-inline { gap: 6px; }\n  .ma-root .algo-inline-spacer { display: none; }\n  .ma-root .aff-group { flex-basis: 100%; }\n  .ma-root .table-wrap { overflow-x: auto; }\n  .ma-root .table-wrap table { min-width: 780px; }\n  .ma-root .export-pop { right: auto; left: 0; min-width: 220px; }\n}\n@media (max-width: 460px) {\n  .ma-root .global-search { width: 110px; }\n  .ma-root .route-head { gap: 8px; }\n  .ma-root .route-head-right { width: 100%; }\n  .ma-root .rg-summary { flex-basis: 100%; }\n}\n@media (max-width: 820px) {\n  .ma-root .topbar { flex-wrap: wrap; height: auto; padding: 10px 14px; gap: 8px; }\n  .ma-root .topbar-right { width: 100%; flex-shrink: 1; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }\n  .ma-root .global-search-wrap { margin-right: 0; }\n  .ma-root #topbar-badges { flex-wrap: wrap; }\n}\n@media (max-width: 720px) {\n  .ma-root .topbar-left h2 { font-size: 14px; }\n  .ma-root .topbar-left .sub { display: none; }\n}\n.ma-root .cell-main { font-weight: 500; }\n.ma-root .cell-subline { font-size: 11.5px; color: var(--muted); line-height: 1.45; margin-top: 2px; overflow-wrap: anywhere; }\n.ma-root .stack-cell { display: flex; flex-direction: column; gap: 3px; align-items: flex-start; }\n.ma-root .stack-line { display: flex; align-items: baseline; gap: 6px; line-height: 1.3; white-space: nowrap; }\n.ma-root .stack-line .k { font-size: 11px; color: var(--faint); flex: none; }\n.ma-root .stack-line .v { font-size: 12.5px; font-variant-numeric: tabular-nums; }\n.ma-root .colmenu { position: relative; display: inline-flex; }\n.ma-root .colmenu-pop { position: absolute; right: 0; top: calc(100% + 6px); z-index: 40; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14); padding: 8px 12px; min-width: 150px; display: flex; flex-direction: column; gap: 6px; }\n.ma-root .colmenu-pop label { display: flex; align-items: center; gap: 8px; font-size: 12.5px; cursor: pointer; white-space: nowrap; }\n.ma-root .colmenu-pop .colmenu-title { font-size: 11px; color: var(--faint); margin-bottom: 2px; }\n.ma-root .colmenu-pop[hidden] { display: none; }\n.ma-root .hide-col-group [data-col='group'] { display: none; }\n.ma-root .hide-col-price [data-col='price'] { display: none; }\n.ma-root .hide-col-quality [data-col='quality'] { display: none; }\n.ma-root .hide-col-effective [data-col='effective'] { display: none; }\n.ma-root .hide-col-latency [data-col='latency'] { display: none; }\n.ma-root .hide-col-score [data-col='score'] { display: none; }\n.ma-root .hide-col-status [data-col='status'] { display: none; }\n.ma-root .hide-col-key [data-col='key'] { display: none; }\n.ma-root .hide-col-model [data-col='model'] { display: none; }\n.ma-root .hide-col-site [data-col='site'] { display: none; }\n.ma-root .hide-col-tokens [data-col='tokens'] { display: none; }\n.ma-root .hide-col-cachehit [data-col='cachehit'] { display: none; }\n.ma-root .hide-col-outcome [data-col='outcome'] { display: none; }\n.ma-root .qbar { height: 4px; border-radius: 2px; background: var(--border); overflow: hidden; margin-top: 5px; width: 132px; }\n.ma-root .qbar > i { display: block; height: 100%; background: var(--accent); border-radius: 2px; }\n.ma-root .qbar.over > i { background: var(--danger); }\n.ma-root .gwlog-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }\n.ma-root .gwlog-toolbar .search { width: 200px; }\n.ma-root .gate-adv { margin-top: 10px; border-top: 1px solid var(--border); }\n.ma-root .gate-adv summary { display: flex; align-items: baseline; gap: 10px; padding: 10px 2px 6px; cursor: pointer; list-style: none; user-select: none; }\n.ma-root .gate-adv summary::-webkit-details-marker { display: none; }\n.ma-root .gate-adv summary::before { content: '▸'; color: var(--faint); font-size: 11px; transition: transform 0.15s ease; }\n.ma-root .gate-adv[open] summary::before { transform: rotate(90deg); }\n.ma-root .gate-adv-title { font-weight: 500; font-size: 13px; }\n.ma-root .gate-adv-state { font-size: 12px; color: var(--muted); }\n.ma-root .gate-adv-body { padding: 4px 2px 10px; display: flex; flex-direction: column; gap: 10px; }\n.ma-root .gate-adv .gate-title { margin-bottom: 6px; }\n.ma-root .probe-model { display: inline-flex; align-items: center; gap: 6px; max-width: 420px; min-width: 0; }\n.ma-root .probe-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }\n.ma-root .probe-table td:first-child { max-width: 380px; }\n.ma-root .pct-num { font-variant-numeric: tabular-nums; }\n.ma-root .pct-bar { display: block; height: 3px; width: 54px; margin: 3px 0 1px auto; background: var(--border); border-radius: 2px; overflow: hidden; }\n.ma-root .pct-bar > i { display: block; height: 100%; background: var(--accent); border-radius: 2px; }\n.ma-root .probe-intro-more { margin-top: 4px; }\n.ma-root .probe-intro-more summary { cursor: pointer; list-style: none; user-select: none; font-size: 12px; color: var(--muted); }\n.ma-root .probe-intro-more summary::-webkit-details-marker { display: none; }\n.ma-root .probe-intro-more summary::before { content: '▸ '; color: var(--faint); }\n.ma-root .probe-intro-more[open] summary::before { content: '▾ '; }\n.ma-root .probe-intro-more summary:hover { color: var(--text, inherit); }\n.ma-root .badge.muted { color: var(--faint); border-color: var(--border); background: transparent; }\n.ma-root .route-h-time { font-size: 11.5px; color: var(--faint); font-variant-numeric: tabular-nums; white-space: nowrap; }\n.ma-root .probe-model .badge { max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 0 1 auto; min-width: 0; }\n.ma-root .viewswitch { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 7px 10px; margin-bottom: 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); }\n.ma-root .viewswitch-label { font-size: 11.5px; color: var(--faint); padding-right: 2px; }\n.ma-root .viewswitch-seg { font-size: 12px; padding: 3px 14px; border-radius: 999px; border: 1px solid var(--border-strong); background: var(--surface); color: var(--muted); cursor: pointer; font-family: inherit; transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease; }\n.ma-root .viewswitch-seg:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }\n.ma-root .viewswitch-seg.active { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 500; }\n.ma-root .viewswitch-seg.active:hover { background: var(--accent); color: #fff; }\n.ma-root .viewswitch-note { font-size: 11.5px; color: var(--faint); margin-left: 4px; min-width: 0; }\n.ma-root .simple-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 14px; margin-bottom: 10px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }\n.ma-root .simple-modes { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }\n.ma-root .simple-toolbar { margin-bottom: 10px; }\n.ma-root .simple-modes .aff-inline-seg { background: var(--surface); border-color: var(--border-strong); color: var(--muted); }\n.ma-root .simple-modes .aff-inline-seg:hover { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); }\n.ma-root .simple-modes .aff-inline-seg.active, .ma-root .simple-modes .aff-inline-seg.active:hover { background: var(--accent); border-color: var(--accent); color: #fff; }\n.ma-root[data-ma-theme='dark'] .simple-more > summary:hover { color: var(--text); }\n.ma-root .simple-more { margin-bottom: 14px; }\n.ma-root .simple-more > summary { cursor: pointer; list-style: none; user-select: none; font-size: 12px; color: var(--muted); padding: 7px 10px; border: 1px dashed var(--border-strong); border-radius: 8px; }\n.ma-root .simple-more > summary::-webkit-details-marker { display: none; }\n.ma-root .simple-more > summary::before { content: '▸ '; color: var(--faint); }\n.ma-root .simple-more[open] > summary::before { content: '▾ '; }\n.ma-root .simple-more > summary:hover { color: var(--text); border-color: var(--accent); }\n.ma-root .simple-more-body { display: flex; flex-direction: column; gap: 10px; padding-top: 12px; }\n.ma-root .simple-wrap { margin-bottom: 8px; }\n.ma-root .simple-row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 14px; border: none; background: transparent; color: var(--text); font-family: inherit; font-size: 13px; text-align: left; cursor: pointer; border-radius: var(--radius); min-height: 38px; }\n.ma-root .simple-row:hover { background: var(--hover); }\n.ma-root .simple-row.open { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }\n.ma-root .simple-caret { font-size: 10px; color: var(--faint); flex: none; width: 10px; }\n.ma-root .simple-main { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1 1 auto; }\n.ma-root .simple-model { font-weight: 500; flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .simple-merged { font-size: 11px; color: var(--faint); border: 1px solid var(--border); border-radius: 999px; padding: 0 7px; white-space: nowrap; flex: none; }\n.ma-root .base-chip { font-size: 9.5px; line-height: 1; font-weight: 600; margin-left: 1px; padding: 0 2px; border: 1px solid currentColor; border-radius: 3px; vertical-align: super; white-space: nowrap; cursor: help; }\n.ma-root .base-chip.peak { color: var(--danger); }\n.ma-root .base-chip.offpeak { color: var(--success); }\n.ma-root .ver-chip { font-size: 10px; line-height: 1.3; margin-left: 5px; padding: 0 5px; border-radius: 4px; border: 1px solid currentColor; white-space: nowrap; flex: none; cursor: help; vertical-align: middle; }\n.ma-root .ver-chip.v1017 { color: var(--muted); }\n.ma-root .ver-chip.v0910 { color: var(--danger); }\n.ma-root .ver-chip.unknown { color: var(--faint); font-style: italic; }\n.ma-root .ver-chip.conflict { color: #fff; background: var(--danger); border-color: var(--danger); }\n.ma-root .simple-where { font-size: 12px; color: var(--muted); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .simple-where .dim { color: var(--faint); }\n.ma-root .simple-metric { display: inline-flex; align-items: baseline; gap: 4px; white-space: nowrap; flex: none; min-width: 92px; }\n.ma-root .simple-metric i { font-style: normal; font-size: 10.5px; color: var(--faint); }\n.ma-root .simple-metric b { font-weight: 500; font-variant-numeric: tabular-nums; }\n.ma-root .simple-metric .sub { display: inline; margin-left: 3px; font-size: 10px; color: var(--faint); }\n.ma-root .simple-status { display: inline-flex; gap: 4px; flex-wrap: nowrap; flex: none; }\n.ma-root .simple-count { font-size: 11px; color: var(--faint); white-space: nowrap; font-variant-numeric: tabular-nums; flex: none; min-width: 62px; text-align: right; }\n.ma-root .simple-canon { font-size: 12px; line-height: 1.7; color: var(--muted); padding: 2px 2px 8px; }\n.ma-root .simple-status { flex-direction: column; align-items: flex-start; gap: 2px; flex: 0 0 380px; max-width: 380px; }\n.ma-root .simple-badges { display: inline-flex; gap: 4px; flex-wrap: nowrap; }\n.ma-root .simple-reason { font-size: 11px; line-height: 1.35; color: var(--muted); max-width: 380px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .simple-delta { font-size: 10.5px; margin-left: 4px; white-space: nowrap; }\n.ma-root .simple-delta.ok { color: var(--ok, #2e9e5b); }\n.ma-root .simple-delta.warn { color: var(--danger, #d64545); }\n@media (max-width: 900px) {\n  .ma-root .simple-row { flex-wrap: wrap; row-gap: 4px; }\n  .ma-root .simple-main { flex-basis: 100%; }\n  .ma-root .simple-metric { min-width: 0; }\n  .ma-root .simple-count { text-align: left; }\n}\n.ma-root .ledger-model { margin: 16px 0 8px; font-size: 12.5px; font-weight: 600; color: var(--fg); font-variant-numeric: tabular-nums; }\n.ma-root .table-wrap tr.is-best > td:first-child { box-shadow: inset 3px 0 0 var(--ok, #2a7); font-weight: 600; }\n.ma-root .table-wrap tr.is-best { background: color-mix(in srgb, var(--ok, #2a7) 6%, transparent); }\n.ma-root .table-wrap tr.muted > td { color: var(--faint); }\n.ma-root .pb-scope { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }\n.ma-root .pb-scope-label { font-size: 12px; color: var(--faint); }\n.ma-root .pb-scope .viewswitch-seg { padding: 2px 11px; }\n.ma-root .pb-summary { font-size: 12px; color: var(--muted); margin-bottom: 10px; }\n.ma-root .pb-vendors { display: flex; flex-direction: column; gap: 8px; }\n.ma-root .pb-filter { display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; margin-bottom: 10px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); }\n.ma-root .pb-filter-chips { display: flex; flex-wrap: wrap; gap: 5px; flex: 1; min-width: 0; }\n.ma-root .pb-chip { display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface); font-family: inherit; font-size: 11.5px; color: var(--muted); cursor: pointer; white-space: nowrap; line-height: 1.7; transition: background .12s, border-color .12s, color .12s; }\n.ma-root .pb-chip:hover { border-color: var(--accent-mid); color: var(--text); }\n.ma-root .pb-chip.on { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 500; }\n.ma-root .pb-chip.on .pb-chip-count { color: rgba(255,255,255,.85); }\n.ma-root .pb-chip-count { font-size: 10px; color: var(--faint); font-variant-numeric: tabular-nums; }\n.ma-root .pb-filter-clear { flex: none; }\n.ma-root .pb-vendor { border: 1px solid var(--border); border-radius: 10px; background: var(--surface); overflow: hidden; }\n.ma-root .pb-vendor + .pb-vendor { margin-top: 8px; }\n.ma-root .pb-vendor-head { display: flex; align-items: center; gap: 8px; padding: 6px 12px; background: var(--surface-2); }\n.ma-root .pb-vendor-chip { font-size: 11px; }\n.ma-root .pb-vendor-count { font-size: 11px; color: var(--faint); font-variant-numeric: tabular-nums; }\n.ma-root .pb-vendor-body { display: flex; flex-direction: column; }\n.ma-root .pb-row { border-top: 1px solid var(--divider); }\n.ma-root .pb-row:first-child { border-top: none; }\n.ma-root .pb-row.open { background: var(--accent-soft); }\n.ma-root .pb-row-head { display: grid; grid-template-columns: minmax(140px, 1.5fr) minmax(130px, 1.3fr) 76px 62px 74px 54px 14px; gap: 10px; align-items: center; width: 100%; padding: 6px 12px; border: none; background: none; font-family: inherit; text-align: left; cursor: pointer; font-size: 12px; line-height: 1.5; }\n.ma-root .pb-row-head:hover { background: var(--hover); }\n.ma-root .pb-row.open .pb-row-head:hover { background: var(--accent-soft); }\n.ma-root .pb-name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .pb-where { display: flex; align-items: baseline; gap: 5px; min-width: 0; color: var(--muted); }\n.ma-root .pb-where-group { font-size: 10.5px; color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .pb-price { font-variant-numeric: tabular-nums; font-weight: 600; text-align: right; }\n.ma-root .pb-lead-cell { text-align: right; }\n.ma-root .pb-lead { font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }\n.ma-root .pb-lead b { font-weight: 600; }\n.ma-root .pb-lead.big { color: var(--success); }\n.ma-root .pb-lead.big b { color: var(--success); }\n.ma-root .pb-lead.small { color: var(--faint); }\n.ma-root .pb-lead.none { color: var(--faint); font-size: 11px; }\n.ma-root .pb-ev-cell { text-align: right; }\n.ma-root .pb-evidence { font-size: 10.5px; padding: 0 6px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); white-space: nowrap; }\n.ma-root .pb-evidence.none { color: var(--faint); border-style: dashed; }\n.ma-root .pb-evidence.has { color: var(--accent); border-color: var(--accent-mid); background: var(--accent-soft); }\n.ma-root .pb-linecount { font-size: 10.5px; color: var(--faint); text-align: right; font-variant-numeric: tabular-nums; }\n.ma-root .pb-caret { font-size: 10px; color: var(--faint); text-align: center; }\n.ma-root .pb-lines { padding: 0 12px 10px; }\n.ma-root .pb-lines-table { width: 100%; border-collapse: collapse; font-size: 11.5px; }\n.ma-root .pb-lines-table th { font-size: 10px; font-weight: 500; color: var(--faint); text-align: left; padding: 3px 6px; border-bottom: 1px solid var(--divider); }\n.ma-root .pb-lines-table td { padding: 3px 6px; border-bottom: 1px dashed var(--divider); vertical-align: middle; }\n.ma-root .pb-lines-table tr:last-child td { border-bottom: none; }\n.ma-root .pb-l-rank { width: 20px; color: var(--faint); font-variant-numeric: tabular-nums; text-align: right; }\n.ma-root .pb-l-site { width: 68px; }\n.ma-root .pb-l-group { color: var(--muted); max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ma-root .pb-l-price { width: 96px; text-align: right; font-variant-numeric: tabular-nums; font-weight: 500; }\n.ma-root .pb-l-delta { margin-left: 5px; font-size: 10px; font-weight: 400; color: var(--faint); }\n.ma-root .pb-l-io { width: 118px; text-align: right; font-variant-numeric: tabular-nums; color: var(--faint); font-size: 10.5px; }\n.ma-root .pb-l-ev { width: 74px; text-align: right; }\n.ma-root .pb-lines-table tr.pb-line-best td { color: var(--text); }\n.ma-root .pb-lines-table tr.pb-line-best .pb-l-price { font-weight: 600; color: var(--accent); }\n.ma-root .pb-foot { margin-top: 12px; font-size: 11px; line-height: 1.7; color: var(--faint); }\n@media (max-width: 980px) {\n  .ma-root .pb-row-head { grid-template-columns: minmax(0, 1.4fr) 76px 62px 14px; row-gap: 2px; }\n  .ma-root .pb-where { grid-column: 1 / -1; grid-row: 2; font-size: 11px; }\n  .ma-root .pb-ev-cell { grid-row: 2; grid-column: 2; }\n  .ma-root .pb-linecount { display: none; }\n  .ma-root .pb-lines-table th:nth-child(5), .ma-root .pb-lines-table td:nth-child(5) { display: none; }\n  .ma-root .pb-l-group { max-width: 120px; }\n}\n.ma-root .pb-l-cache { white-space: nowrap; font-variant-numeric: tabular-nums; }\n.ma-root .pb-l-cache .pb-l-delta { font-size: 11px; color: var(--ok, #2a7); margin-left: 4px; }\n.ma-root .pb-l-cache .cell-subline { margin-top: 2px; font-size: 11px; }\n.ma-root .pb-compare { margin-bottom: 12px; }\n.ma-root .pb-compare-toggle { display: flex; align-items: center; gap: 8px; background: none; border: 0; padding: 0; cursor: pointer; font-size: 13px; font-weight: 600; color: var(--fg); }\n.ma-root .pb-compare-body { margin-top: 10px; }\n.ma-root .pb-compare-base, .ma-root .pb-compare-add, .ma-root .pb-compare-chips { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }\n.ma-root .pb-compare-chips .badge { cursor: pointer; }\n.ma-root .pb-compare-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }\n.ma-root .pb-compare-table th, .ma-root .pb-compare-table td { padding: 6px 10px; border-bottom: 1px solid var(--border); text-align: left; }\n.ma-root .pb-compare-table th.num, .ma-root .pb-compare-table td.num { text-align: right; }\n.ma-root .pb-compare-table tr.pb-cmp-base { background: color-mix(in srgb, var(--ok, #2a7) 7%, transparent); font-weight: 600; }\n.ma-root .pb-cmp-delta { color: var(--muted); font-size: 12px; }"
    var THEME_STYLE_ID = 'dsh-manage-api-theme'
    // <<< theme:end

    // 本插件自己补的少量规则：把网页版的整页壳适配成「嵌在宿主里的一块面板」
    var EXTRA_CSS = [
      // 四档长期验证：后台静默=蓝（走 info token，和绿/黄/橙区分）
      '.ma-root .badge.background{background:var(--info-soft);color:var(--info)}',
      '.ma-root{font-size:var(--fs-3);line-height:1.55;color:var(--text);background:var(--bg)}',
      '.ma-root.ma-main{box-sizing:border-box;height:100%;overflow-y:auto;overflow-x:hidden;border-radius:0}',
      '.ma-root.ma-section{height:auto;overflow:visible}',
      '.ma-root .ma-page{width:100%;max-width:1120px;margin:0 auto;padding:0 0 8px}',
      '.ma-root.ma-main .ma-page{padding:0 0 20px}',
      // 开关行：文字列不能被压成「每行一个字」。.switch-text 是 flex 项，
      // 中文的 min-content 只有 1 个字符宽，一旦祖先给了很小的宽度就会竖向堆字，
      // 所以给它一个下限宽度兜底（容器更窄时宁可溢出，也不要竖排）。
      '.ma-root .switch{width:100%;align-items:flex-start}',
      '.ma-root .switch-text{flex:1 1 auto;min-width:12em;overflow-wrap:break-word}',
      '.ma-root .switch-text b,.ma-root .switch-text>span{display:block;white-space:normal;word-break:normal}',
      '.ma-root.ma-section .ma-page{max-width:none}',
      '.ma-root .ma-head{position:sticky;top:0;z-index:30;background:var(--bg);border-bottom:1px solid var(--divider)}',
      '.ma-root.ma-section .ma-head{position:static;border-bottom:0}',
      '.ma-root .topbar{position:static;backdrop-filter:none;background:transparent;border-bottom:0;padding:14px 20px 10px}',
      '.ma-root.ma-section .topbar{padding:0 0 10px}',
      '.ma-root .ma-tabs{display:flex;gap:2px;padding:0 20px 8px;overflow-x:auto;border:0;scrollbar-width:none}',
      '.ma-root .ma-tabs::-webkit-scrollbar{display:none}',
      '.ma-root.ma-section .ma-tabs{padding:0 0 8px}',
      '.ma-root .ma-tabs button{display:flex;flex:1 1 0;align-items:center;justify-content:flex-start;gap:8px;padding:7px 12px;border:0;border-radius:8px;background:transparent;color:var(--muted);cursor:pointer;text-align:left;white-space:nowrap}',
      '.ma-root .ma-tabs button:hover{background:var(--hover);color:var(--text)}',
      '.ma-root .ma-tabs button.active{background:var(--accent-soft);color:var(--accent)}',
      '.ma-root .ma-tabs button.active .nav-desc{color:var(--accent);opacity:.72}',
      '.ma-root .ma-tabs svg{flex-shrink:0}',
      '.ma-root .ma-tabs .nav-text{display:flex;flex-direction:column;line-height:1.3;min-width:0}',
      '.ma-root .ma-tabs .nav-title{font-size:13px}',
      '.ma-root .ma-tabs .nav-desc{font-size:11px;color:var(--faint);margin-top:1px}',
      '.ma-root .ma-body{padding:16px 20px 8px;min-width:0}',
      '.ma-root.ma-section .ma-body{padding:14px 0 0}',
      '.ma-root .ma-scroll{overflow:visible;max-height:none}',
      '.ma-root .table-wrap{max-width:100%}',
      // ── 站点页：一行一站点（details/summary，默认收起）──────────────
      '.ma-root .site-cards{display:flex;flex-direction:column;gap:8px}',
      '.ma-root .prov-row{border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);overflow:hidden}',
      '.ma-root .prov-row>*>.prov-head, .ma-root .prov-row>summary{padding:10px 14px}',
      '.ma-root .prov-row>summary{cursor:pointer;list-style:none;display:flex;align-items:center;gap:10px;min-height:44px}',
      '.ma-root .prov-row>summary::-webkit-details-marker{display:none}',
      '.ma-root .prov-row[open]>summary{border-bottom:1px solid var(--divider)}',
      '.ma-root .prov-row:not([open])>summary:hover{background:var(--hover)}',
      '.ma-root .prov-row-head .prov-id{min-width:0;flex:1 1 auto}',
      '.ma-root .prov-row-num{display:inline-flex;align-items:baseline;gap:4px;white-space:nowrap;font-size:12px;color:var(--muted)}',
      '.ma-root .prov-row-num i{font-style:normal;font-size:11px;color:var(--faint)}',
      '.ma-root .prov-row-num b{font-weight:500;font-variant-numeric:tabular-nums;color:var(--text)}',
      '.ma-root .prov-more{color:var(--faint);font-size:15px;line-height:1;padding:0 4px}',
      '.ma-root .prov-row-body{padding:0 14px 12px}',
      '.ma-root .ma-modal{position:fixed;inset:0;background:rgba(16,24,40,.34);display:flex;align-items:center;justify-content:center;z-index:60;padding:16px}',
      '.ma-root .ma-modal-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);box-shadow:0 18px 48px rgba(16,24,40,.2);width:min(560px,94vw);max-height:86vh;overflow-y:auto;padding:20px}',
      '.ma-root .ma-modal-card h3{font-size:var(--fs-4);font-weight:600;margin:0 0 4px}',
      '.ma-root .ma-modal-card .meta{color:var(--faint);font-size:var(--fs-2);margin-bottom:6px}',
      '.ma-root .ma-skeleton{display:flex;flex-direction:column;gap:12px;padding:4px 0}',
      '.ma-root .ma-skeleton .sk-card{border:1px solid var(--border);border-radius:var(--radius);padding:16px;background:var(--surface)}',
      '.ma-root .ma-skeleton .sk-row{height:14px;border-radius:6px;background:linear-gradient(90deg,var(--hover) 25%,var(--border) 37%,var(--hover) 63%);background-size:400% 100%;animation:ma-sk 1.4s ease infinite}',
      '.ma-root .ma-skeleton .sk-row.w40{width:40%}',
      '.ma-root .ma-skeleton .sk-row.w60{width:60%}',
      '.ma-root .ma-skeleton .sk-row.w80{width:80%}',
      '.ma-root .ma-skeleton .sk-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}',
      '@keyframes ma-sk{0%{background-position:100% 50%}100%{background-position:0 50%}}',
      '@media (prefers-reduced-motion:reduce){.ma-root .ma-skeleton .sk-row{animation:none}}',
      '.ma-root .ma-modal-foot{display:flex;gap:8px;justify-content:flex-end;margin-top:16px}',
      '.ma-root .field{margin-top:12px}',
      '.ma-root .field label{display:block;font-size:var(--fs-2);color:var(--muted);margin-bottom:4px}',
      '.ma-root .field input,.ma-root .field select{width:100%}',
      '.ma-root .ma-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.ma-root .ma-spacer{flex:1}',
      /* 模型接入（原名「自动 DSH」）：一行一个开关。规则要点：
         ① 行自己就是 flex（theme 的 .switch-row 只是「上间距 + 虚线」，不再复用）；
         ② 模型名曾用 flex:1 1 240px —— 那是给旧的横向 .ig-row 写的，搬到 .switch-text
            （纵向 flex）后 flex-basis 变成了「高 240px」，每行撑到 280px，卡片下面一大片空白。
            这里改成 flex:none + 允许换行断词，长模型名照样完整显示。 */
      '.ma-root .auto-dsh-row{display:flex;align-items:flex-start;gap:8px 10px;flex-wrap:wrap;padding:9px 6px;margin-top:0;border-top:0;border-radius:8px}',
      '.ma-root .auto-dsh-row + .auto-dsh-row{border-top:1px solid var(--divider)}',
      '.ma-root .auto-dsh-list{max-height:none;overflow:visible}',
      '.ma-root .auto-dsh-row.is-current{background:var(--accent-soft)}',
      '.ma-root .auto-dsh-row .switch{flex:1 1 auto;min-width:0}',
      '.ma-root .auto-dsh-name{flex:none;display:block;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;line-height:1.55;white-space:normal;word-break:break-word;overflow-wrap:anywhere;color:var(--text)}',
      '.ma-root .auto-dsh-row .hint{flex:none;margin:0;font-size:11px;line-height:1.55}',
      '.ma-root .auto-dsh-card .msg-line{margin:12px 0 0;font-size:12px;line-height:1.6;padding:8px 10px;border-radius:8px;border:1px solid transparent;word-break:break-word}',
      '.ma-root .auto-dsh-card .msg-line.is-err{background:var(--danger-soft,#fdecec);border-color:var(--danger-border,#f3c9c9);color:var(--danger-strong,#c0392b)}',
      '.ma-root .auto-dsh-card .msg-line.is-ok{background:var(--success-soft,#e8f6ef);border-color:var(--border);color:var(--success,#1a7f5a)}',
      '.ma-root .ma-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:var(--fs-2)}',
      '.ma-root .ma-kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px 18px;margin-top:2px}',
      '.ma-root .ma-kv .k{color:var(--faint);font-size:var(--fs-1);letter-spacing:.4px}',
      '.ma-root .ma-kv .v{font-size:var(--fs-3)}',
      '.ma-root .headline{margin-bottom:16px}',
      /* 圆角令牌：宿主 12px 是外层卡/块的圆角，内部小控件统一 8px，不再散落字面量 */
      '.ma-root{--radius-sm:8px}',
      '.ma-root .gw-ops-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}',
      /* Key 的「模型范围」：一行摘要 + 可展开的 站点→分组→模型 树 */
      '.ma-root .gw-key-scope{border-top:1px dashed var(--divider);padding-top:8px}',
      '.ma-root .gw-scope-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.ma-root .gw-scope-label{font-size:var(--fs-2);color:var(--faint);flex:none}',
      '.ma-root .gw-scope-summary{margin:0;font-size:var(--fs-2)}',
      '.ma-root .gw-scope-bulk{display:inline-flex;gap:8px}',
      '.ma-root .gw-scope-tree{margin-top:8px;display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:8px 16px}',
      '.ma-root .gw-scope-site{border:1px solid var(--border);border-radius:var(--radius-sm);padding:8px 10px;min-width:0}',
      '.ma-root .gw-scope-site-name{font-size:var(--fs-2);font-weight:600;color:var(--text);margin-bottom:4px}',
      '.ma-root .gw-scope-group{margin-top:4px}',
      '.ma-root .gw-scope-group-name{font-size:var(--fs-1);color:var(--faint);margin:4px 0 2px}',
      '.ma-root .gw-scope-items{display:flex;flex-wrap:wrap;gap:4px 8px}',
      '.ma-root .gw-scope-item{display:inline-flex;align-items:center;gap:4px;font-size:var(--fs-2);color:var(--muted);padding:1px 6px;border:1px solid var(--border);border-radius:var(--radius-sm);cursor:pointer;max-width:100%}',
      '.ma-root .gw-scope-item:hover{border-color:var(--accent-mid);background:var(--hover)}',
      '.ma-root .gw-scope-item.is-on{border-color:var(--accent-mid);background:var(--accent-soft);color:var(--accent)}',
      '.ma-root .gw-scope-item input{width:auto;margin:0}',
      '.ma-root .gw-scope-item-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:180px}',
      '.ma-root .gw-scope-warn{grid-column:1/-1;margin:0;font-size:var(--fs-2);color:var(--warn)}',
      '.ma-root .gw-scope-note{grid-column:1/-1;margin:4px 0 0}',
      /* 「对外输出」：站点→分组→模型→Key 四级勾选 */
      '.ma-root .gw-expose-body{margin-top:8px}',
      '.ma-root .gw-expose-tree{align-items:start}',
      '.ma-root .gw-expose-node{display:inline-flex;align-items:center;gap:4px;cursor:pointer;max-width:100%;color:var(--muted);border:1px solid transparent;border-radius:var(--radius-sm);padding:1px 6px}',
      '.ma-root .gw-expose-node:hover{background:var(--hover);border-color:var(--border)}',
      '.ma-root .gw-expose-node.is-on{background:var(--accent-soft);border-color:var(--accent-mid);color:var(--accent)}',
      '.ma-root .gw-expose-node input{width:auto;margin:0}',
      '.ma-root .gw-expose-node.is-site{font-size:var(--fs-3);font-weight:600;color:var(--text)}',
      '.ma-root .gw-expose-node.is-site.is-on{color:var(--accent)}',
      '.ma-root .gw-expose-node.is-group{font-size:var(--fs-2);color:var(--muted);margin:2px 0}',
      '.ma-root .gw-expose-node.is-model{font-size:var(--fs-2)}',
      '.ma-root .gw-expose-node-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:190px}',
      '.ma-root .gw-expose-group{margin:2px 0 4px 12px}',
      '.ma-root .gw-expose-keys{grid-column:1/-1;margin-top:8px;border-top:1px dashed var(--divider);padding-top:8px}',
      '.ma-root .gw-expose-keys-title{font-size:var(--fs-2);color:var(--faint);margin-bottom:4px}',
      '.ma-root .gw-expose-key-tail{color:var(--faint);font-size:var(--fs-1)}',
      '.ma-root .gw-expose-node.is-disabled{opacity:.55;cursor:not-allowed;border-style:dashed}',
      '.ma-root .gw-expose-node.is-disabled:hover{background:transparent;border-color:transparent}',
      '.ma-root .gw-expose-key-note{font-size:var(--fs-1);color:var(--warn);white-space:nowrap}',

      /* ── 结论优先单行（决策页 / 比价页共用）：一行一个模型 ─────────────
         2026-12-05 样式收口：.simple-* 这组类名此前只写在 JSX 里、主题里没有规则，
         决策页的「结论优先」其实是无样式裸按钮。这里补上，视觉只用宿主主题令牌。 */
      '.ma-root .simple-row{display:flex;align-items:center;gap:16px;width:100%;min-width:0;flex-wrap:nowrap;padding:8px 16px;border:0;border-radius:0;background:var(--surface);color:var(--text);text-align:left;cursor:pointer;font:inherit}',
      '.ma-root .simple-row:hover{background:var(--hover)}',
      '.ma-root .simple-row.open{background:var(--surface-2)}',
      '.ma-root .simple-caret{flex:none;width:12px;color:var(--faint);font-size:11px}',
      '.ma-root .simple-main{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:8px;flex-wrap:nowrap}',
      '.ma-root .simple-model{flex:0 1 auto;min-width:0;font-size:var(--fs-3);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:52%}',
      '.ma-root .simple-where{flex:1 1 auto;display:inline-flex;align-items:center;gap:8px;font-size:var(--fs-2);color:var(--muted);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ma-root .simple-metric{flex:none;display:inline-flex;flex-direction:column;align-items:flex-end;gap:2px;min-width:72px}',
      '.ma-root .simple-metric i{font-style:normal;font-size:var(--fs-1);color:var(--faint)}',
      '.ma-root .simple-metric b{font-size:var(--fs-3);font-weight:600;font-variant-numeric:tabular-nums}',
      '.ma-root .simple-status{flex:none;display:inline-flex;align-items:center;justify-content:flex-end;gap:8px;min-width:180px;white-space:nowrap}',
      '.ma-root .simple-status .badge,.ma-root .simple-where .badge{flex:none;white-space:nowrap}',
      '.ma-root .simple-reason{font-size:var(--fs-2);color:var(--faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:220px}',
      '.ma-root .simple-count{flex:none;font-size:var(--fs-1);color:var(--faint)}',
      '.ma-root .dec-price-edit{display:inline-flex;align-items:center;gap:4px}',
      '.ma-root .dec-price-edit input{width:74px;padding:2px 6px;font-size:var(--fs-2)}',
      '.ma-root .dec-price-btn{margin-left:4px}',
      /* 比价：一个模型一块（收起态就是那一行） */
      '.ma-root .base-chip{display:inline-block;margin-left:4px;padding:0 4px;border-radius:4px;font-size:10px;line-height:1.6;background:var(--hover);color:var(--muted);vertical-align:super}',
      '.ma-root .base-chip.peak{background:var(--accent-soft);color:var(--accent)}',
      '.ma-root .base-chip.offpeak{background:var(--info-soft);color:var(--info)}',
      /* 接入页：网关状态行 + Key 列表 */
      '.ma-root .gw-status{display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:16px;margin-bottom:16px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius)}',
      '.ma-root .gw-status.is-off{border-color:var(--danger-border)}',
      '.ma-root .gw-status-main{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}',
      '.ma-root .gw-status-dot{width:8px;height:8px;border-radius:50%;background:var(--success);flex:none}',
      '.ma-root .gw-status-dot.off{background:var(--danger-strong)}',
      '.ma-root .gw-status-meta{font-size:var(--fs-2);color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.ma-root .gw-status-actions{margin-left:auto;display:flex;gap:8px}',
      '.ma-root .gw-status-msg{flex:1 1 100%;margin:0;font-size:var(--fs-2)}',
      '.ma-root .gw-status-msg.is-err{color:var(--danger)}',
      '.ma-root .gw-status-msg.is-ok{color:var(--muted)}',
      '.ma-root .gw-key-list{display:flex;flex-direction:column;margin-top:8px;border:1px solid var(--border);border-radius:var(--radius);overflow:hidden}',
      '.ma-root .gw-key-row{display:flex;flex-direction:column;align-items:stretch;gap:8px;padding:8px 16px 12px;border-bottom:1px solid var(--divider);background:var(--surface);font-size:var(--fs-3)}',
      '.ma-root .gw-key-main{display:flex;align-items:center;gap:16px;flex-wrap:wrap;min-width:0}',
      '.ma-root .gw-key-row:last-child{border-bottom:0}',
      '.ma-root .gw-key-row.is-off{opacity:.7}',
      '.ma-root .gw-key-name{font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:220px}',
      '.ma-root .gw-key-edit{width:180px;padding:4px 8px}',
      '.ma-root .gw-key-tail{color:var(--faint);white-space:nowrap}',
      '.ma-root .gw-key-meta{color:var(--faint);font-size:var(--fs-2);white-space:nowrap}',
      '.ma-root .gw-key-actions{margin-left:auto;display:flex;align-items:center;gap:8px}',
      '.ma-root .gw-key-form{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}',
      '.ma-root .gw-key-form input{width:220px}',
      '.ma-root .gw-key-once{margin-top:8px;padding:16px;border:1px solid var(--warn-border);background:var(--warn-soft);border-radius:var(--radius)}',
      '.ma-root .gw-key-once-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}',
      '.ma-root .gw-key-once-head .hint{margin:0}',
      '.ma-root .gw-key-once-value{display:block;margin-top:8px;padding:8px 12px;background:var(--surface);border:1px solid var(--border);border-radius:8px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:var(--fs-2);word-break:break-all;user-select:all}',
      '.ma-root .gw-key-once-actions{display:flex;gap:8px;margin-top:8px}',
      /* 免费：池子状态 + 一行一个模型 */
      '.ma-root .free-stats{margin-bottom:16px}',
      '.ma-root .free-list{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);overflow:hidden}',
      '.ma-root .free-list-head{display:flex;align-items:center;gap:8px;padding:8px 16px;border-bottom:1px solid var(--divider);background:var(--surface-2);font-size:var(--fs-2);color:var(--muted)}',
      '.ma-root .free-list-head .hint{margin:0}',
      '.ma-root .free-row{display:flex;align-items:center;gap:16px;padding:8px 16px;border-bottom:1px solid var(--divider);font-size:var(--fs-3)}',
      '.ma-root .free-row:last-of-type{border-bottom:0}',
      '.ma-root .free-row.is-blocked{background:var(--warn-soft)}',
      '.ma-root .free-row-main{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:8px}',
      '.ma-root .free-row-main b{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ma-root .free-row-where{display:inline-flex;align-items:center;gap:8px;font-size:var(--fs-2);color:var(--muted);white-space:nowrap}',
      '.ma-root .free-row-quota{flex:none;display:inline-flex;align-items:center;gap:8px;min-width:200px}',
      '.ma-root .free-row-quota .quota-track{min-width:48px;width:72px;flex:none}',
      '.ma-root .free-row-probe{flex:none;font-size:var(--fs-2);color:var(--faint);white-space:nowrap}',
      '.ma-root .free-row-status{flex:none;display:inline-flex;align-items:center;justify-content:flex-end;gap:8px;min-width:220px}',
      '.ma-root .free-row-reason{font-size:var(--fs-2);color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:240px}',
      '.ma-root .free-platforms{margin-top:16px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface)}',
      '.ma-root .free-platforms>summary{cursor:pointer;padding:8px 16px;font-size:var(--fs-3);color:var(--muted);list-style:none}',
      '.ma-root .free-platforms>summary::-webkit-details-marker{display:none}',
      '.ma-root .free-platforms[open]>summary{border-bottom:1px solid var(--divider)}',
      '.ma-root .free-platforms>*:not(summary){padding:0 16px}',
      '@media (max-width:720px){.ma-root .gw-key-row,.ma-root .free-row{flex-wrap:wrap;gap:8px}.ma-root .gw-key-actions,.ma-root .free-row-status,.ma-root .simple-status{margin-left:0;width:100%;justify-content:flex-start;min-width:0}}',
      /* ── 基准价：一行一个模型 ─────────────────────────────────── */
      '.ma-root .bench-list{display:flex;flex-direction:column;gap:8px}',
      '.ma-root .bench-row{display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:8px 16px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius)}',
      '.ma-root .bench-row.is-editing{border-color:var(--accent-mid)}',
      '.ma-root .bench-row-main{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 240px}',
      '.ma-root .bench-row-main b{font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.ma-root .bench-row-alias{font-size:var(--fs-2);color:var(--faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px}',
      '.ma-root .bench-row-price{display:inline-flex;flex-direction:column;align-items:flex-end;font-size:var(--fs-3);font-variant-numeric:tabular-nums;min-width:120px}',
      '.ma-root .bench-row-unit{font-size:var(--fs-1);color:var(--faint)}',
      '.ma-root .bench-row-off{font-size:var(--fs-1);color:var(--muted)}',
      '.ma-root .bench-row-cur{font-size:var(--fs-1);color:var(--muted);min-width:44px;text-align:center;padding:0 4px;border-radius:4px;background:var(--hover)}',
      '.ma-root .bench-row-time{font-size:var(--fs-2);color:var(--faint);min-width:64px}',
      '.ma-root .bench-row-actions{display:flex;gap:8px}',
      '.ma-root .bench-editor{flex:1 1 100%;display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin-top:8px;padding-top:8px;border-top:1px dashed var(--divider)}',
      '.ma-root .bench-editor input{width:96px}',
      '.ma-root .bench-more{align-self:flex-start;margin-top:8px}',
      '.ma-root .bench-import{margin-top:16px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface)}',
      '.ma-root .bench-import>summary{cursor:pointer;padding:8px 16px;font-size:var(--fs-3);color:var(--muted);list-style:none}',
      '.ma-root .bench-import>summary::-webkit-details-marker{display:none}',
      '.ma-root .bench-import[open]>summary{border-bottom:1px solid var(--divider)}',
      '.ma-root .bench-import-body{padding:8px 16px 16px}',
      '.ma-root .bench-cal-controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin-top:8px}',
      '.ma-root .bench-cal-list{flex:1 1 100%;margin-top:8px;border:1px solid var(--border);border-radius:8px;overflow:hidden}',
      '.ma-root .bench-cal-head{display:flex;align-items:center;gap:8px;padding:8px 16px;background:var(--surface-2);border-bottom:1px solid var(--divider);font-size:var(--fs-2);color:var(--muted)}',
      '.ma-root .bench-cal-row{display:flex;align-items:center;gap:16px;padding:8px 16px;border-bottom:1px solid var(--divider);font-size:var(--fs-2)}',
      '.ma-root .bench-cal-row:last-child{border-bottom:0}',
      '.ma-root .bench-cal-model{display:inline-flex;align-items:center;gap:8px;flex:1 1 200px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ma-root .bench-cal-num{color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.ma-root .bench-cal-num.is-off{color:var(--warn-strong)}',
      /* ── 探针：只读列表 + 手动触发 ───────────────────────────── */
      '.ma-root .probe-list{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);overflow:hidden}',
      '.ma-root .probe-list-head{display:flex;gap:16px;padding:8px 16px;background:var(--surface-2);border-bottom:1px solid var(--divider);font-size:var(--fs-1);color:var(--faint)}',
      '.ma-root .probe-list-head span:first-child{flex:1 1 220px}',
      '.ma-root .probe-list-head span:nth-child(2){flex:0 0 88px}',
      '.ma-root .probe-list-head span:nth-child(3){flex:0 0 148px}',
      '.ma-root .probe-list-head span:nth-child(4){flex:0 0 96px}',
      '.ma-root .probe-list-head span:nth-child(5){flex:1 1 240px}',
      '.ma-root .probe-row{display:flex;align-items:center;gap:16px;padding:8px 16px;border-bottom:1px solid var(--divider);font-size:var(--fs-3)}',
      '.ma-root .probe-row:last-child{border-bottom:0}',
      '.ma-root .probe-row.is-clickable{cursor:pointer}',
      '.ma-root .probe-row:hover{background:var(--hover)}',
      '.ma-root .probe-row-main{display:flex;align-items:center;gap:8px;flex:1 1 220px;min-width:0}',
      '.ma-root .probe-row-main b{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ma-root .probe-row-site{flex:0 0 88px;color:var(--muted);font-size:var(--fs-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ma-root .probe-row-status{display:flex;align-items:center;gap:8px;flex:0 0 148px}',
      '.ma-root .probe-row-samples{font-size:var(--fs-1);color:var(--faint)}',
      '.ma-root .probe-row-time{flex:0 0 96px;color:var(--faint);font-size:var(--fs-2);white-space:nowrap}',
      '.ma-root .probe-row-summary{flex:1 1 240px;color:var(--muted);font-size:var(--fs-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ma-root .probe-detail{padding:0 16px;background:var(--surface-2);border-bottom:1px solid var(--divider)}',
      '.ma-root .probe-settings{margin-top:16px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface)}',
      '.ma-root .probe-settings>summary{cursor:pointer;padding:8px 16px;font-size:var(--fs-3);color:var(--muted);list-style:none}',
      '.ma-root .probe-settings>summary::-webkit-details-marker{display:none}',
      '.ma-root .probe-settings[open]>summary{border-bottom:1px solid var(--divider)}',
      '.ma-root .probe-settings-body{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;padding:8px 16px 16px}',
      /* ── 用量：趋势图 + 一张表 ───────────────────────────────── */
      '.ma-root .usage-chart .bars{height:120px}',
      /* 站点页：长期验证卡 */
      '.ma-root .token-summary{margin:0 0 8px}',
      '.ma-root .token-card{margin-top:8px;padding:8px 12px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--surface-2)}',
      '.ma-root .token-card.is-warn{border-color:var(--warn-border);background:var(--warn-soft)}',
      '.ma-root .token-card.is-expired{border-color:var(--danger-border)}',
      '.ma-root .token-card-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.ma-root .token-card-head b{font-size:var(--fs-3);font-weight:600}',
      '.ma-root .capture-box{margin:0 0 8px;padding:8px 12px;border:1px dashed var(--border-strong);border-radius:var(--radius-sm);background:var(--surface-2)}',
      '.ma-root .capture-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.ma-root .capture-row .is-highlight{border-color:var(--accent);color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}',
      '.ma-root .login-more-wrap{margin-top:8px;border-top:1px solid var(--divider);padding-top:4px}',
      '.ma-root .login-more{margin-top:4px}',
      '.ma-root .login-more>summary{cursor:pointer;font-size:var(--fs-2);color:var(--muted);list-style:none;padding:2px 0}',
      '.ma-root .login-more>summary::-webkit-details-marker{display:none}',
      '.ma-root .login-more[open]>summary{color:var(--text)}',
      '.ma-root .login-more-body{margin-top:6px}',
      '.ma-root .login-more-body .diagnose-text{min-height:0}',
      '.ma-root .token-card-line{display:flex;align-items:center;gap:8px;flex-wrap:nowrap;min-width:0;font-size:var(--fs-2)}',
      '.ma-root .token-card-label{flex:none;font-weight:600;color:var(--text)}',
      '.ma-root .token-card-when{flex:none;color:var(--muted);white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.ma-root .token-card-reason{flex:1 1 auto;min-width:0;color:var(--faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ma-root .token-card-line .badge{flex:none;white-space:nowrap}',
      '.ma-root .token-card-line button.ghost{flex:none;white-space:nowrap}',
      '.ma-root .token-card-meta{margin-top:4px;font-size:var(--fs-2);color:var(--muted)}',
      '.ma-root .token-card-err{margin:4px 0 0;font-size:var(--fs-2);color:var(--danger);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ma-root .token-card-warn{margin:4px 0 0;font-size:var(--fs-2);color:var(--danger);font-weight:600}',
      '.ma-root .token-card-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px}',
      '.ma-root .token-card-actions .hint{margin:0;font-size:var(--fs-1)}',
      '.ma-root .bar-item.is-today .bar{background:var(--accent)}',
      '.ma-root .usage-table-head{display:flex;align-items:center;gap:16px;margin-top:24px}',
      '.ma-root .usage-table-head .section-title{margin:0}',
      '@media (max-width:720px){.ma-root .bench-row,.ma-root .probe-row{align-items:flex-start;flex-wrap:wrap}.ma-root .probe-list-head{display:none}}',
    ].join('\n')

    function injectStyle(doc, id, css) {
      if (!doc || typeof doc.createElement !== 'function' || !css) return function noop() {}
      try {
        if (doc.getElementById && doc.getElementById(id)) return function noop() {}
        var el = doc.createElement('style')
        el.id = id
        el.textContent = css
        var head = doc.head || doc.documentElement
        if (head && typeof head.appendChild === 'function') head.appendChild(el)
        return function dispose() {
          try {
            if (el.remove) el.remove()
          } catch (err) {
            /* 忽略：宿主可能已经重建 DOM */
          }
        }
      } catch (err) {
        return function noop() {}
      }
    }

    function injectTheme(doc) {
      var disposeTheme = injectStyle(doc, THEME_STYLE_ID, THEME_CSS)
      var disposeExtra = injectStyle(doc, 'dsh-manage-api-extra', EXTRA_CSS)
      return function dispose() {
        disposeTheme()
        disposeExtra()
      }
    }

    // ── 平台小工具 ────────────────────────────────────────────────
    function currentDoc() {
      try {
        return typeof document !== 'undefined' ? document : null
      } catch (err) {
        return null
      }
    }

    function apiUrl(path) {
      var base = ''
      try {
        base = (currentDoc() && currentDoc().baseURI) || ''
      } catch (err) {
        base = ''
      }
      if (!base) base = 'http://127.0.0.1/'
      return new URL('api/' + API_PREFIX + '/' + path, base).toString()
    }

    /**
     * 统一取数：先把响应读成文本再尝试 JSON，避免「宿主路由返回了非 JSON 响应」这种哑谜。
     *
     * 额外能力（前端评审 L2/P0-2 的最小修复）：
     * - `init.timeoutMs`：单次请求超时（默认 20s），超时主动 abort，不再永久挂起；
     * - `init.signal`：可被上层取消（竞态作废在途请求）；
     * - 失败一律折成 `{ok:false, status, error}`，绝不抛异常（调用方不需要 try/catch）。
     */
    function fetchJson(path, init) {
      var url = apiUrl(path)
      var options = Object.assign({}, init || {})
      var timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : 20000
      var outer = options.signal
      delete options.timeoutMs
      options.headers = Object.assign({ accept: 'application/json' }, options.headers || {})
      options.credentials = 'same-origin'

      var controller = null
      var timer = null
      var timedOut = false
      if (typeof AbortController === 'function') {
        controller = new AbortController()
        options.signal = controller.signal
        if (outer && typeof outer.addEventListener === 'function') {
          if (outer.aborted) {
            try {
              controller.abort()
            } catch (err) {}
          } else {
            outer.addEventListener(
              'abort',
              function () {
                try {
                  controller.abort()
                } catch (err) {}
              },
              { once: true },
            )
          }
        }
        if (timeoutMs > 0 && typeof setTimeout === 'function') {
          timer = setTimeout(function () {
            timedOut = true
            try {
              controller.abort()
            } catch (err) {}
          }, timeoutMs)
        }
      }

      var clear = function () {
        if (timer !== null) {
          clearTimeout(timer)
          timer = null
        }
      }

      return fetch(url, options)
        .then(
          function (res) {
            return res.text().then(function (text) {
              var body = null
              try {
                body = text ? JSON.parse(text) : null
              } catch (err) {
                body = null
              }
              if (!res.ok || body === null) {
                var snippet = String(text || '').trim().slice(0, 120)
                return {
                  ok: false,
                  status: res.status,
                  body: body,
                  text: snippet,
                  error: body && body.error ? body.error : '宿主路由返回了非 JSON 响应（HTTP ' + res.status + '）：' + snippet,
                }
              }
              return { ok: true, status: res.status, body: body, text: '' }
            })
          },
          function (err) {
            var message = err && err.message ? err.message : String(err)
            var aborted = (err && err.name === 'AbortError') || /abort/i.test(message)
            return {
              ok: false,
              status: 0,
              body: null,
              text: '',
              error: timedOut ? '请求超时（' + Math.round(timeoutMs / 1000) + 's 未响应）' : aborted ? '请求已取消' : '请求宿主失败：' + message,
              aborted: aborted && !timedOut,
            }
          },
        )
        .then(function (result) {
          clear()
          return result
        })
    }

    /** 写操作统一入口：客户端永远不直连 4319，只走宿主的白名单写通道。 */
    function writeOp(method, path, payload) {
      return fetchJson('write', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: method, path: path, payload: payload || {} }),
      }).then(function (res) {
        if (!res.ok) return { ok: false, error: res.error, status: res.status }
        if (res.body && res.body.ok === false) return { ok: false, error: res.body.error || '写操作失败', status: res.status }
        return { ok: true, summary: (res.body && res.body.summary) || {}, body: res.body }
      })
    }

    // ── 数值格式（与网页版口径一致：¥、亿/万、正负号价差）────────────
    function fmtMoney(value, digits) {
      if (value === null || value === undefined || !isFinite(value)) return '—'
      var d = digits === undefined ? (Math.abs(value) >= 1 ? 2 : 3) : digits
      return '¥' + Number(value).toFixed(d)
    }

    function fmtCompact(value) {
      if (value === null || value === undefined || !isFinite(value)) return '—'
      var n = Number(value)
      if (Math.abs(n) >= 1e8) return (n / 1e8).toFixed(2) + '亿'
      if (Math.abs(n) >= 1e4) return (n / 1e4).toFixed(1) + '万'
      return String(Math.round(n))
    }

    function fmtInt(value) {
      if (value === null || value === undefined || !isFinite(value)) return '—'
      return String(Math.round(Number(value)))
    }

    function fmtRate(value) {
      if (value === null || value === undefined || !isFinite(value)) return '—'
      return Math.round(Number(value) * 100) + '%'
    }

    function fmtPct(value) {
      if (value === null || value === undefined || !isFinite(value)) return ''
      var n = Number(value)
      return (n > 0 ? '+' : '') + n.toFixed(1) + '%'
    }

    function fmtMs(value) {
      if (!value && value !== 0) return '—'
      var n = Number(value)
      if (!isFinite(n) || n <= 0) return '—'
      return n >= 1000 ? (n / 1000).toFixed(1) + 's' : Math.round(n) + 'ms'
    }

    function fmtTime(ts) {
      if (!ts) return '—'
      try {
        return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false })
      } catch (err) {
        return '—'
      }
    }

    // ── 明暗主题：跟随宿主（html[data-theme] / prefers-color-scheme）────
    function detectTheme() {
      try {
        var doc = currentDoc()
        var root = doc && doc.documentElement
        var attr = ''
        if (root && root.getAttribute) {
          attr = String(root.getAttribute('data-theme') || root.getAttribute('data-color-scheme') || '').toLowerCase()
        }
        if (!attr && doc && doc.body && doc.body.classList) {
          var cls = doc.body.classList
          if (cls.contains('dark') || cls.contains('theme-dark')) attr = 'dark'
          else if (cls.contains('light') || cls.contains('theme-light')) attr = 'light'
        }
        if (attr.indexOf('dark') >= 0) return 'dark'
        if (attr.indexOf('light') >= 0) return 'light'
        var win = typeof window !== 'undefined' ? window : null
        if (win && typeof win.matchMedia === 'function') {
          var mq = win.matchMedia('(prefers-color-scheme: dark)')
          if (mq && mq.matches) return 'dark'
        }
      } catch (err) {
        /* 忽略：主题探测失败就按浅色渲染 */
      }
      return 'light'
    }

    function useTheme() {
      var pair = React.useState(detectTheme())
      var theme = pair[0]
      var setTheme = pair[1]
      React.useEffect(function () {
        var win = typeof window !== 'undefined' ? window : null
        if (!win || typeof win.matchMedia !== 'function') return undefined
        var mq = win.matchMedia('(prefers-color-scheme: dark)')
        if (!mq || typeof mq.addEventListener !== 'function') return undefined
        function onChange() {
          setTheme(detectTheme())
        }
        mq.addEventListener('change', onChange)
        return function () {
          mq.removeEventListener('change', onChange)
        }
      }, [])
      return theme
    }

    // ── 图标（只抄网页版用到的那十几个形状，内联 SVG，不引依赖）──────
    var ICONS = {
      refresh: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      trash: '<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
      servers: '<rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/>',
      layers: '<path d="M12 3l9 5-9 5-9-5 9-5Z"/><path d="M3 13l9 5 9-5"/>',
      columns: '<rect x="3" y="5" width="5.5" height="14" rx="1.5"/><rect x="10" y="5" width="4" height="14" rx="1.5"/><rect x="16.5" y="5" width="4.5" height="14" rx="1.5"/>',
      trend: '<path d="M4 16l5-5 3 3 6-7"/><path d="M18 7h3v3"/>',
      table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>',
      alert: '<path d="M12 4l9 16H3L12 4Z"/><path d="M12 10v4M12 17h.01"/>',
      chart: '<path d="M4 19V5M4 19h16"/><path d="M8 15l3-4 3 2 4-6"/>',
      wallet: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/><circle cx="16.5" cy="14.5" r="1"/>',
      receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z"/><path d="M9 8h6M9 12h6"/>',
      swap: '<path d="M7 20V4M7 4L4 7M17 4v16M17 20l3-3"/>',
      key: '<circle cx="8" cy="12" r="4"/><path d="M12 12h9M18 12v3M15 12v2"/>',
      search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
      external: '<path d="M14 4h6v6"/><path d="M20 4l-8 8"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
      play: '<path d="M8 5.5v13l11-6.5z"/>',
      gift: '<rect x="3" y="8" width="18" height="13" rx="1.5"/><path d="M3 12h18M12 8v13"/>',
      eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.6"/>',
      'eye-off': '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><path d="M4 4l16 16"/>',
      dot: '<circle cx="12" cy="12" r="3"/>',
    }

    function Icon(iconName, props) {
      var p = props || {}
      var size = p.size || 15
      return h('svg', {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        className: p.className,
        'aria-hidden': 'true',
        dangerouslySetInnerHTML: { __html: ICONS[iconName] || '' },
      })
    }

    // ── 数据层 ───────────────────────────────────────────────────
    var TABS = [
      { id: 'overview', title: '概览', desc: '状态与排名' },
      { id: 'gateway', title: '接入', desc: '网关与 Key · 模型接入', selfRoot: true },
      { id: 'monitor', title: '站点', desc: '余额与分组', selfRoot: true },
      { id: 'free', title: '免费', desc: '额度与积分', selfRoot: true },
      { id: 'decision', title: '智能决策', desc: '选站与手动调整', wide: true, selfRoot: true },
      { id: 'probes', title: '探针', desc: '检测是否偷工', wide: true, selfRoot: true },
      { id: 'usage', title: '用量', desc: '消耗统计', selfRoot: true },
      { id: 'benchmark', title: '基准价', desc: '官方价参照', wide: true, selfRoot: true },
    ]

    function pickState(props) {
      var env = props && props.state
      if (!env) return {}
      return env.state || {}
    }

    /**
     * 数据层（前端评审 L2 / P0-2）：
     * - `epoch` 序号作废在途响应：快速切 tab / 轮询重叠时，旧响应不会覆盖新数据；
     * - 失败不抛异常、不清旧数据：保留上一次成功快照，页面顶部显示错误条 + 重试；
     * - `loading` 只在「首次还没有任何答复」时为 true，骨架屏据此判断，避免把加载中当空态。
     */
    function useApi(pollMs) {
      var healthPair = React.useState(null)
      var health = healthPair[0]
      var setHealth = healthPair[1]
      var dataPair = React.useState(null)
      var data = dataPair[0]
      var setData = dataPair[1]
      var busyPair = React.useState(false)
      var busy = busyPair[0]
      var setBusy = busyPair[1]
      var errorPair = React.useState(null)
      var error = errorPair[0]
      var setError = errorPair[1]
      var epochRef = React.useRef(0)
      var answeredRef = React.useRef(false)
      var lastGoodRef = React.useRef({ health: null, state: null })

      var reload = React.useCallback(function (opts) {
        var withState = !opts || opts.withState !== false
        var epoch = epochRef.current + 1
        epochRef.current = epoch
        setBusy(true)
        var jobs = [fetchJson('health', { timeoutMs: 15000 })]
        if (withState) jobs.push(fetchJson('state', { timeoutMs: 30000 }))
        return Promise.all(jobs)
          .then(function (results) {
            if (epoch !== epochRef.current) return
            var failure = null
            var healthRes = results[0]
            if (healthRes && healthRes.ok) {
              setHealth(healthRes.body)
              lastGoodRef.current.health = healthRes.body
            } else if (healthRes) {
              failure = healthRes.error || '读取 /health 失败'
              setHealth({ ok: false, error: failure })
            }
            if (withState) {
              var stateRes = results[1]
              if (stateRes && stateRes.ok) {
                setData(stateRes.body)
                lastGoodRef.current.state = stateRes.body
              } else if (stateRes) {
                failure = failure || stateRes.error || '读取 /state 失败'
                var keep = lastGoodRef.current.state
                setData({ ok: false, error: failure, state: keep && keep.state ? keep.state : null })
              }
            }
            answeredRef.current = true
            setError(failure)
          })
          .catch(function (err) {
            if (epoch !== epochRef.current) return
            setError('刷新失败：' + (err && err.message ? err.message : String(err)))
          })
          .then(function () {
            if (epoch === epochRef.current) setBusy(false)
          })
      }, [])

      React.useEffect(function () {
        var alive = true
        reload()
        var period = pollMs === undefined ? 15000 : pollMs
        if (!period) {
          return function () {
            alive = false
          }
        }
        var timer = setInterval(function () {
          if (alive) reload()
        }, period)
        return function () {
          alive = false
          clearInterval(timer)
          epochRef.current = epochRef.current + 1
        }
      }, [pollMs])

      var restart = React.useCallback(function (action) {
        setBusy(true)
        return writeOp('POST', '/api/manage-api/daemon/' + action, {})
          .catch(function (err) {
            return { ok: false, error: err && err.message ? err.message : String(err) }
          })
          .then(function (result) {
            setBusy(false)
            if (result && result.ok === false) {
              setError('重启 daemon 失败：' + (result.error || '未知错误'))
              return result
            }
            return reload().then(function () {
              return result
            })
          })
      }, [])

      var loading = !answeredRef.current && data === null
      return { health: health, state: data, busy: busy, error: error, loading: loading, reload: reload, restart: restart }
    }

    // ── 通用外观件（与网页版同名 class）────────────────────────────
    function SectionTitle(props) {
      return h(
        'h3',
        { className: 'section-title' },
        props.icon ? h('span', { className: 's-icon' }, Icon(props.icon, { size: 14 })) : null,
        props.children,
        props.extra || null,
      )
    }

    function Badge(props) {
      var cls = 'badge' + (props.tone ? ' ' + props.tone : '')
      return h('span', { className: cls, title: props.title }, props.children)
    }

    function StatCard(props) {
      return h(
        'div',
        { className: 'stat' + (props.tone ? ' ' + props.tone : '') },
        h('div', { className: 'k' }, props.k),
        h('div', { className: 'v' }, props.v, props.unit ? h('small', null, props.unit) : null),
      )
    }

    function Empty(props) {
      return h(
        'div',
        { className: 'empty' },
        h('h3', null, props.title),
        props.desc ? h('p', null, props.desc) : null,
        props.action || null,
      )
    }

    /** 首屏骨架：只在「还没有任何答复」时出现，避免把加载中渲染成空态（前端评审 D3/L2）。 */
    function Skeleton(props) {
      var cards = (props && props.cards) || 1
      var rows = (props && props.rows) || 3
      var block = function (key) {
        var lines = []
        for (var i = 0; i < rows; i += 1) {
          lines.push(
            h('div', {
              key: 'r' + i,
              className: 'sk-row ' + (i === 0 ? 'w60' : i === 1 ? 'w80' : 'w40'),
            }),
          )
        }
        return h('div', { key: 'c' + key, className: 'sk-card' }, lines)
      }
      var list = []
      for (var i = 0; i < cards; i += 1) list.push(block(i))
      return h(
        'div',
        { className: 'ma-skeleton', 'aria-busy': 'true', 'aria-live': 'polite' },
        h('div', { className: 'sk-stats' }, block('s0'), block('s1'), block('s2'), block('s3')),
        list,
      )
    }

    function Table(props) {
      return h(
        'div',
        { className: 'table-wrap' + (props.scroll ? ' ma-scroll' : '') + (props.className ? ' ' + props.className : '') },
        h(
          'table',
          null,
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              (props.heads || []).map(function (head, i) {
                var cell = typeof head === 'string' ? { label: head } : head
                return h('th', { key: 'h' + i, className: cell.num ? 'num' : undefined }, cell.label)
              }),
            ),
          ),
          h(
            'tbody',
            null,
            (props.rows || []).map(function (row, ri) {
              return h(
                'tr',
                { key: 'r' + ri },
                (row.cells || []).map(function (cell, ci) {
                  var isWrap = cell && typeof cell === 'object' && !React.isValidElement(cell)
                  return h(
                    'td',
                    {
                      key: 'c' + ci,
                      className: isWrap ? (cell.num ? 'num' : cell.cls) : undefined,
                    },
                    isWrap ? cell.node : cell,
                  )
                }),
              )
            }),
          ),
        ),
      )
    }

    // 视图片段尚未就绪时的占位（正常情况下不会出现）
    function MissingView(props) {
      return h('div', { className: 'empty' }, h('h3', null, '这个页面还没装好'), h('p', null, '缺少视图片段：' + props.id))
    }

    function statusPill(health) {
      var mode = health && health.daemon ? health.daemon.mode : 'down'
      var map = {
        owned: ['ok', '托管中', 'green'],
        attached: ['info', '已连接', 'green'],
        starting: ['warn', '启动中', 'yellow'],
        down: ['', '未运行', 'red'],
        failed: ['danger', '启动失败', 'red'],
      }
      var item = map[mode] || ['', mode, 'gray']
      return h(Badge, { tone: item[0] }, h('span', { className: 'dot ' + item[2] }), item[1])
    }

    // ── 站点（含凭据管理、添加向导）────────────────────────────────
    var KIND_LABEL = { 'new-api': 'NewAPI', 'one-api': 'OneAPI', sub2api: 'Sub2API', vendor: '厂商直连', unknown: '' }

    function SitesTab(props) {
      var state = pickState(props)
      var providers = state.providers || []
      var credentials = state.credentials || []
      var offers = state.offers || []
      var reload = props.onReload || function () {}
      var wizardPair = React.useState(false)
      var wizardOpen = wizardPair[0]
      var setWizardOpen = wizardPair[1]
      var msgPair = React.useState('')
      var message = msgPair[0]
      var setMessage = msgPair[1]
      var busyPair = React.useState('')
      var busyId = busyPair[0]
      var setBusyId = busyPair[1]

      function runBusy(id, job) {
        setBusyId(id)
        setMessage('')
        return job().then(function (result) {
          setBusyId('')
          if (result && result.ok === false) setMessage('失败：' + result.error)
          reload()
          return result
        })
      }

      function syncProvider(provider) {
        return runBusy('sync:' + provider.id, function () {
          return writeOp('POST', '/api/providers/' + provider.id + '/sync', {}).then(function (res) {
            if (res.ok) {
              var sync = res.summary && res.summary.sync
              setMessage(
                sync
                  ? provider.name + '：拉到 ' + sync.fetched + ' 个模型（新增 ' + sync.added + '，移除 ' + (sync.removed ? sync.removed.length : 0) + '）'
                  : provider.name + '：同步完成',
              )
            }
            return res
          })
        })
      }

      function removeProvider(provider) {
        var win = typeof window !== 'undefined' ? window : null
        if (win && win.confirm && !win.confirm('删除站点「' + provider.name + '」？它的 Key 与模型供给会一起移除。')) return Promise.resolve()
        return runBusy('del:' + provider.id, function () {
          return writeOp('DELETE', '/api/providers/' + provider.id).then(function (res) {
            if (res.ok) setMessage('已删除站点「' + provider.name + '」')
            return res
          })
        })
      }

      function submitWizard(payload) {
        setBusyId('wizard')
        setMessage('')
        return writeOp('POST', '/api/providers', {
          name: payload.name,
          baseUrl: payload.baseUrl,
          siteUrl: payload.siteUrl || undefined,
          note: payload.note || undefined,
        })
          .then(function (created) {
            if (!created.ok) return created
            var provider = (created.summary && created.summary.provider) || {}
            if (!provider.id) return { ok: false, error: '建站成功但没拿到站点 id' }
            if (!payload.secret) {
              setMessage('已建站「' + provider.name + '」，还没填 Key')
              return { ok: true }
            }
            return writeOp('POST', '/api/credentials', {
              providerId: provider.id,
              label: payload.label || '主 Key',
              secret: payload.secret,
            }).then(function (added) {
              if (!added.ok) return added
              return writeOp('POST', '/api/providers/' + provider.id + '/sync', {}).then(function (synced) {
                if (!synced.ok) return synced
                var sync = (synced.summary && synced.summary.sync) || {}
                setMessage(
                  '已建站「' +
                    provider.name +
                    '」' +
                    (provider.kind ? '（识别为 ' + (KIND_LABEL[provider.kind] || provider.kind) + '）' : '') +
                    '，同步到 ' +
                    (sync.fetched || 0) +
                    ' 个模型',
                )
                return { ok: true }
              })
            })
          })
          .then(function (result) {
            setBusyId('')
            if (result && result.ok === false) setMessage('失败：' + result.error)
            else setWizardOpen(false)
            reload()
            return result
          })
      }

      if (!providers.length) {
        return h(
          'div',
          null,
          message ? h('div', { className: 'alert' }, message) : null,
          h(Empty, {
            title: '还没有任何站点',
            desc: '添加第一个中转站：填站点名、API 端点和一把 Key，就能开始比价与选站。',
            action: h(
              'button',
              {
                type: 'button',
                className: 'primary',
                onClick: function () {
                  setWizardOpen(true)
                },
              },
              Icon('plus', { size: 14 }),
              '新增站点',
            ),
          }),
          wizardOpen
            ? h(SiteWizard, {
                busy: busyId === 'wizard',
                onSubmit: submitWizard,
                onCancel: function () {
                  setWizardOpen(false)
                },
              })
            : null,
        )
      }

      var cards = providers.map(function (provider) {
        var mine = offers.filter(function (offer) {
          return offer.providerId === provider.id
        })
        var keys = credentials.filter(function (cred) {
          return cred.providerId === provider.id
        })
        var kind = KIND_LABEL[provider.kind] || ''
        return h(
          'div',
          { key: provider.id, className: 'card' },
          h(
            'div',
            { className: 'card-head' },
            h(
              'div',
              null,
              h('h3', null, provider.name),
              h('div', { className: 'meta' }, provider.baseUrl || provider.siteUrl || '未填端点'),
            ),
            h(
              'div',
              { className: 'card-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'ghost tiny',
                  onClick: function () {
                    syncProvider(provider)
                  },
                  disabled: busyId === 'sync:' + provider.id,
                },
                Icon('refresh', { size: 13 }),
                busyId === 'sync:' + provider.id ? '同步中…' : '同步模型',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'ghost tiny danger',
                  onClick: function () {
                    removeProvider(provider)
                  },
                  disabled: busyId === 'del:' + provider.id,
                },
                Icon('trash', { size: 13 }),
                '删除',
              ),
            ),
          ),
          h(
            'div',
            { className: 'badges' },
            kind ? h(Badge, { tone: 'info' }, kind) : null,
            h(Badge, null, '模型 ' + mine.length),
            h(Badge, null, 'Key ' + keys.length),
            typeof provider.quotaRemaining === 'number' ? h(Badge, { tone: 'ok' }, '余额 ' + fmtMoney(provider.quotaRemaining)) : null,
            provider.hasAdminToken ? h(Badge, { tone: 'info' }, '有管理令牌') : null,
          ),
        )
      })

      return h(
        'div',
        null,
        message ? h('div', { className: 'alert' }, message) : null,
        h(
          'div',
          { className: 'toolbar ma-row', style: { marginBottom: '10px' } },
          h('div', { className: 'ma-spacer' }),
          h(
            'button',
            {
              type: 'button',
              className: 'primary',
              onClick: function () {
                setWizardOpen(true)
              },
            },
            Icon('plus', { size: 14 }),
            '新增站点',
          ),
        ),
        cards,
        h(SectionTitle, { icon: 'key' }, '凭据'),
        h(KeysTab, { state: props.state, onReload: reload, embedded: true }),
        wizardOpen
          ? h(SiteWizard, {
              busy: busyId === 'wizard',
              onSubmit: submitWizard,
              onCancel: function () {
                setWizardOpen(false)
              },
            })
          : null,
      )
    }

    function KeysTab(props) {
      var state = pickState(props)
      var credentials = state.credentials || []
      var providers = state.providers || []
      var reload = props.onReload || function () {}
      var nameMap = {}
      providers.forEach(function (provider) {
        nameMap[provider.id] = provider.name
      })
      var addPair = React.useState(false)
      var adding = addPair[0]
      var setAdding = addPair[1]
      var providerPair = React.useState(providers.length ? providers[0].id : '')
      var providerId = providerPair[0]
      var setProviderId = providerPair[1]
      var secretPair = React.useState('')
      var secret = secretPair[0]
      var setSecret = secretPair[1]
      var labelPair = React.useState('')
      var label = labelPair[0]
      var setLabel = labelPair[1]
      var msgPair = React.useState('')
      var message = msgPair[0]
      var setMessage = msgPair[1]
      var busyPair = React.useState(false)
      var busy = busyPair[0]
      var setBusy = busyPair[1]

      function submit() {
        if (!providerId) {
          setMessage('请先选择站点')
          return Promise.resolve()
        }
        if (!secret) {
          setMessage('请填写 Key')
          return Promise.resolve()
        }
        setBusy(true)
        return writeOp('POST', '/api/credentials', { providerId: providerId, label: label || '主 Key', secret: secret }).then(function (res) {
          setBusy(false)
          if (res.ok) {
            setMessage('已保存 Key')
            setSecret('')
            setLabel('')
            setAdding(false)
          } else {
            setMessage('失败：' + res.error)
          }
          reload()
        })
      }

      function remove(cred) {
        var win = typeof window !== 'undefined' ? window : null
        if (win && win.confirm && !win.confirm('删除这把 Key（尾号 ' + (cred.tail || '••••') + '）？')) return Promise.resolve()
        setBusy(true)
        return writeOp('DELETE', '/api/credentials/' + cred.id).then(function (res) {
          setBusy(false)
          if (res.ok) setMessage('已删除 Key')
          else setMessage('失败：' + res.error)
          reload()
        })
      }

      var rows = credentials.map(function (cred) {
        return {
          cells: [
            nameMap[cred.providerId] || cred.providerId,
            cred.label || '—',
            cred.group || '—',
            h('span', { className: 'ma-mono' }, '••••' + (cred.tail || '')),
            h(
              'button',
              {
                type: 'button',
                className: 'ghost tiny danger',
                onClick: function () {
                  remove(cred)
                },
                disabled: busy,
              },
              '删除',
            ),
          ],
        }
      })

      return h(
        'div',
        null,
        message ? h('div', { className: 'alert' }, message) : null,
        credentials.length
          ? h(Table, {
              heads: [{ label: '站点' }, { label: '标签' }, { label: '分组' }, { label: 'Key' }, { label: '' }],
              rows: rows,
            })
          : h(Empty, { title: '还没有 Key', desc: '每个站点至少一把 Key，才能同步模型、跑探针、走网关。' }),
        adding
          ? h(
              'div',
              { className: 'card' },
              h('div', { className: 'card-head' }, h('div', null, h('h3', null, '新增 Key'))),
              h(
                'div',
                { className: 'field' },
                h('label', null, '站点'),
                h(
                  'select',
                  {
                    value: providerId,
                    onChange: function (event) {
                      setProviderId(event.target.value)
                    },
                  },
                  providers.map(function (provider) {
                    return h('option', { key: provider.id, value: provider.id }, provider.name)
                  }),
                ),
              ),
              h(
                'div',
                { className: 'field' },
                h('label', null, '标签'),
                h('input', {
                  value: label,
                  placeholder: '主 Key',
                  onChange: function (event) {
                    setLabel(event.target.value)
                  },
                }),
              ),
              h(
                'div',
                { className: 'field' },
                h('label', null, 'Key（只存密文，列表只显示尾号四位）'),
                h('input', {
                  type: 'password',
                  value: secret,
                  placeholder: 'sk-…',
                  onChange: function (event) {
                    setSecret(event.target.value)
                  },
                }),
              ),
              h(
                'div',
                { className: 'ma-row', style: { marginTop: '12px' } },
                h('button', { type: 'button', className: 'primary', onClick: submit, disabled: busy }, busy ? '保存中…' : '保存'),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'ghost',
                    onClick: function () {
                      setAdding(false)
                    },
                  },
                  '取消',
                ),
              ),
            )
          : h(
              'button',
              {
                type: 'button',
                className: 'ghost',
                onClick: function () {
                  setAdding(true)
                },
                style: { marginTop: '10px' },
              },
              Icon('plus', { size: 13 }),
              '新增 Key',
            ),
      )
    }

    function SiteWizard(props) {
      var namePair = React.useState('')
      var wizardName = namePair[0]
      var setWizardName = namePair[1]
      var basePair = React.useState('')
      var baseUrl = basePair[0]
      var setBaseUrl = basePair[1]
      var secretPair = React.useState('')
      var secret = secretPair[0]
      var setSecret = secretPair[1]
      var labelPair = React.useState('')
      var label = labelPair[0]
      var setLabel = labelPair[1]

      function submit() {
        if (props.onSubmit) {
          props.onSubmit({
            name: String(wizardName || '').trim(),
            baseUrl: String(baseUrl || '').trim(),
            siteUrl: String(baseUrl || '').trim(),
            secret: String(secret || '').trim(),
            label: String(label || '').trim(),
          })
        }
      }

      return h(
        'div',
        { className: 'ma-modal' },
        h(
          'div',
          { className: 'ma-modal-card' },
          h('h3', null, '新增站点'),
          h('div', { className: 'meta' }, '两步：先填站点身份，再填一把 Key；保存后会自动识别系别并同步模型。'),
          h(
            'div',
            { className: 'field' },
            h('label', null, '站点名称'),
            h('input', {
              value: wizardName,
              placeholder: '例如：秋、北辰、凌风',
              onChange: function (event) {
                setWizardName(event.target.value)
              },
            }),
          ),
          h(
            'div',
            { className: 'field' },
            h('label', null, 'API 端点'),
            h('input', {
              value: baseUrl,
              placeholder: 'https://api.example.com/v1',
              onChange: function (event) {
                setBaseUrl(event.target.value)
              },
            }),
          ),
          h(
            'div',
            { className: 'field' },
            h('label', null, 'Key（可稍后再填）'),
            h('input', {
              type: 'password',
              value: secret,
              placeholder: 'sk-…',
              onChange: function (event) {
                setSecret(event.target.value)
              },
            }),
          ),
          h(
            'div',
            { className: 'field' },
            h('label', null, '标签'),
            h('input', {
              value: label,
              placeholder: '主 Key',
              onChange: function (event) {
                setLabel(event.target.value)
              },
            }),
          ),
          h(
            'div',
            { className: 'ma-modal-foot' },
            h('button', { type: 'button', className: 'ghost', onClick: props.onCancel }, '取消'),
            h(
              'button',
              { type: 'button', className: 'primary', onClick: submit, disabled: props.busy || !String(wizardName || '').trim() || !String(baseUrl || '').trim() },
              props.busy ? '保存中…' : '保存并同步',
            ),
          ),
        ),
      )
    }

    // ── 比价 ─────────────────────────────────────────────────────
    function PricesTab(props) {
      var state = pickState(props)
      var ranked = state.ranked || []
      var providers = state.providers || []
      var nameMap = {}
      providers.forEach(function (provider) {
        nameMap[provider.id] = provider.name
      })
      if (!ranked.length) return h(Empty, { title: '还没有可比价的模型', desc: '至少两个站点提供同一个模型，才会出现跨站价差。' })

      return h(
        'div',
        null,
        ranked.map(function (group) {
          var rows = (group.rows || []).map(function (row) {
            return {
              cells: [
                h(
                  'span',
                  null,
                  row.isCheapest ? h('span', { className: 'dot green' }) : null,
                  nameMap[row.providerId] || row.providerId || '—',
                ),
                row.upstreamName || '—',
                { num: true, node: row.group || '—' },
                { num: true, node: fmtMoney(row.blendedCnyPerMtok) },
                { num: true, node: row.deltaPct === null || row.deltaPct === undefined ? '—' : fmtPct(row.deltaPct) },
                { num: true, node: fmtMs(row.ttftMs) },
                { num: true, node: fmtRate(row.cacheHitRate) },
                { num: true, node: row.isCheapest ? h(Badge, { tone: 'ok' }, '最便宜') : '—' },
              ],
            }
          })
          var meta =
            group.providerCount + ' 个站点' + (group.spreadPct === null || group.spreadPct === undefined ? '' : ' · 价差 ' + group.spreadPct + '%')
          return h(
            'div',
            { key: group.modelKey },
            h(
              SectionTitle,
              { icon: 'columns' },
              group.modelKey,
              h('span', { style: { marginLeft: '8px', color: 'var(--faint)', fontSize: 'var(--fs-2)', fontWeight: 400 } }, meta),
            ),
            h(Table, {
              heads: [
                { label: '站点' },
                { label: '上游模型' },
                { label: '分组', num: true },
                { label: '¥/百万', num: true },
                { label: '价差', num: true },
                { label: 'TTFT', num: true },
                { label: '缓存', num: true },
                { label: '' },
              ],
              rows: rows,
            }),
          )
        }),
      )
    }

    // ── 智能决策 ─────────────────────────────────────────────────
    function DecisionsTab(props) {
      var state = pickState(props)
      var rows = (state.routing || []).slice().reverse()
      if (!rows.length) return h(Empty, { title: '还没有路由记录', desc: '发起一次对话后，这里会按请求列出选站过程。' })

      var okCount = 0
      rows.forEach(function (row) {
        if (row.outcome === 'ok') okCount += 1
      })
      var failures = rows.length - okCount
      var tableRows = rows.slice(0, 30).map(function (row) {
        var failText = ''
        if (row.failures && row.failures.length) {
          var first = row.failures[0]
          failText = (first.providerName || '') + '：' + String(first.error || '').slice(0, 40)
        }
        return {
          cells: [
            { num: true, node: fmtTime(row.ts) },
            row.model || '—',
            row.chosenProviderName || '—',
            { num: true, node: row.attempts || 1 },
            { num: true, node: row.outcome === 'ok' ? h(Badge, { tone: 'ok' }, '成功') : h(Badge, { tone: 'danger' }, '失败') },
            { num: true, node: fmtMs(row.ttftMs) },
            { num: true, node: fmtMs(row.latencyMs) },
            failText ? h('span', { className: 'hint', title: failText }, failText) : '—',
          ],
        }
      })

      return h(
        'div',
        null,
        h(
          'div',
          { className: 'badges', style: { marginBottom: '10px' } },
          h(Badge, { tone: 'ok' }, '成功 ' + okCount),
          h(Badge, { tone: failures ? 'danger' : '' }, '失败 ' + failures),
          h(Badge, null, '共 ' + rows.length + ' 条'),
          h(
            Badge,
            null,
            '换站次数 ' +
              rows.reduce(function (sum, row) {
                return sum + Math.max(0, (row.attempts || 1) - 1)
              }, 0),
          ),
        ),
        h(Table, {
          scroll: true,
          heads: [
            { label: '时间', num: true },
            { label: '模型' },
            { label: '选中站点' },
            { label: '尝试', num: true },
            { label: '结果', num: true },
            { label: 'TTFT', num: true },
            { label: '耗时', num: true },
            { label: '失败摘要' },
          ],
          rows: tableRows,
        }),
      )
    }

    // ── 探针 ─────────────────────────────────────────────────────
    function ProbesTab(props) {
      var state = pickState(props)
      var scores = state.scores || {}
      var offers = state.offers || []
      var providers = state.providers || []
      var nameMap = {}
      providers.forEach(function (provider) {
        nameMap[provider.id] = provider.name
      })
      var offerMap = {}
      offers.forEach(function (offer) {
        offerMap[offer.id] = offer
      })
      var ids = Object.keys(scores)
      if (!ids.length) return h(Empty, { title: '还没有探针数据', desc: '触发一次探针后，这里会有每个供给的证据表（可用率 / 质量 / 完整性 / 缓存命中）。' })

      ids.sort(function (a, b) {
        return (scores[b].quality || 0) - (scores[a].quality || 0)
      })
      var rows = ids.slice(0, 25).map(function (id) {
        var score = scores[id]
        var offer = offerMap[id] || {}
        return {
          cells: [
            h('span', null, h('span', { className: 'dot ' + (score.stale ? 'yellow' : 'green') }), nameMap[offer.providerId] || '—'),
            offer.upstreamName || '—',
            { num: true, node: fmtRate(score.availability) },
            { num: true, node: score.quality === null || score.quality === undefined ? '—' : String(score.quality) },
            { num: true, node: score.integrity === null || score.integrity === undefined ? '—' : String(score.integrity) },
            { num: true, node: fmtMs(score.ttftMs) },
            { num: true, node: fmtRate(score.cacheHitRate) },
            { num: true, node: String(score.samples || 0) },
            { num: true, node: score.confidence === null || score.confidence === undefined ? '—' : fmtRate(score.confidence) },
          ],
        }
      })

      return h(
        'div',
        null,
        h(
          'div',
          { className: 'badges', style: { marginBottom: '10px' } },
          h(Badge, null, '共 ' + ids.length + ' 个供给'),
          h(Badge, null, '历史探针总数 ' + (state.probeTotal || 0)),
        ),
        h(Table, {
          scroll: true,
          heads: [
            { label: '站点' },
            { label: '上游模型' },
            { label: '可用率', num: true },
            { label: '质量', num: true },
            { label: '完整性', num: true },
            { label: 'TTFT', num: true },
            { label: '缓存', num: true },
            { label: '样本', num: true },
            { label: '置信', num: true },
          ],
          rows: rows,
        }),
      )
    }

    // ── 用量 ─────────────────────────────────────────────────────
    function UsageTab(props) {
      var state = pickState(props)
      var usage = state.usage || {}
      var totals = usage.totals || {}
      var byProvider = usage.byProvider || {}
      var byModel = usage.byModel || {}
      var providers = state.providers || []
      var nameMap = {}
      providers.forEach(function (provider) {
        nameMap[provider.id] = provider.name
      })

      function asList(value, idKey) {
        if (Array.isArray(value)) return value
        return Object.keys(value || {}).map(function (key) {
          var row = Object.assign({}, value[key])
          if (!row[idKey]) row[idKey] = key
          return row
        })
      }

      var providerRows = asList(byProvider, 'providerId')
        .slice()
        .sort(function (a, b) {
          return (b.input || 0) + (b.output || 0) - ((a.input || 0) + (a.output || 0))
        })
        .map(function (row) {
          return {
            cells: [
              nameMap[row.providerId] || row.providerId || '—',
              { num: true, node: fmtInt(row.requests) },
              { num: true, node: fmtCompact(row.input) },
              { num: true, node: fmtCompact(row.output) },
              { num: true, node: fmtCompact(row.cached) },
            ],
          }
        })

      var modelRows = asList(byModel, 'model')
        .slice()
        .sort(function (a, b) {
          return (b.input || 0) + (b.output || 0) - ((a.input || 0) + (a.output || 0))
        })
        .slice(0, 30)
        .map(function (row) {
          return {
            cells: [
              row.model || row.key || '—',
              { num: true, node: fmtInt(row.requests) },
              { num: true, node: fmtCompact(row.input) },
              { num: true, node: fmtCompact(row.output) },
              { num: true, node: fmtMs(row.avgTtftMs) },
            ],
          }
        })

      return h(
        'div',
        null,
        h(
          'div',
          { className: 'stats' },
          StatCard({ k: '请求', v: fmtInt(totals.requests), tone: 'tint-muted' }),
          StatCard({ k: '输入 token', v: fmtCompact(totals.input), tone: 'tint-accent' }),
          StatCard({ k: '输出 token', v: fmtCompact(totals.output), tone: 'tint-muted' }),
          StatCard({ k: '错误', v: fmtInt(totals.errors), tone: 'tint-warn' }),
        ),
        h(SectionTitle, { icon: 'servers' }, '按站点'),
        h(Table, {
          heads: [{ label: '站点' }, { label: '请求', num: true }, { label: '输入', num: true }, { label: '输出', num: true }, { label: '缓存', num: true }],
          rows: providerRows,
        }),
        h(SectionTitle, { icon: 'layers' }, '按模型'),
        h(Table, {
          scroll: true,
          heads: [{ label: '模型' }, { label: '请求', num: true }, { label: '输入', num: true }, { label: '输出', num: true }, { label: 'TTFT', num: true }],
          rows: modelRows,
        }),
      )
    }

    // ── 会话成本 chip（挂在 assistant 消息下方）────────────────────
    // >>> parts:begin
    // ── part: 05-overview.js ──
// ── 概览（1:1 移植网页版 renderOverview：headline → stats → 需要关注 → 站点速览）──
// 说明：网页版还有「运行状态 / 今日用量」两块只在当前插件里出现过，为了和网页版一致已移除；
// 守护进程状态改由顶栏状态 pill 承载，用量详见「用量」页。

// ── 面板忽略名单的公共工具（其余 part 合并进同一作用域后可直接用）──────────────
// daemon ≥0.3.1 才有 settings.panelIgnoredModels（面板自己的忽略名单，不参与路由）；
// 老 daemon 没有这个字段，退回 settings.ignoredModels，保持「点忽略就能藏起来」的旧行为，
// 免得用户升级插件没升级 daemon 时遇到一个点了没反应的按钮。
function panelIgnoreList(settings) {
  var s = settings || {}
  if (Array.isArray(s.panelIgnoredModels)) return s.panelIgnoredModels
  return Array.isArray(s.ignoredModels) ? s.ignoredModels : []
}

/** 写面板忽略名单的补丁体：新 daemon 写 panelIgnoredModels，老 daemon 只能写 ignoredModels。 */
function panelIgnorePayload(settings, list) {
  var s = settings || {}
  if (Array.isArray(s.panelIgnoredModels)) return { panelIgnoredModels: list }
  return { ignoredModels: list }
}

function overviewIssueScore(score, entry) {
  entry.count += 1
  if (score.status === 'unstable') entry.severe = true
  if (score.stale) entry.reasons['评分过期'] = 1
  if (typeof score.availability === 'number' && score.availability < 0.8) entry.reasons['可用率低'] = 1
  if (typeof score.fingerprintRate === 'number' && score.fingerprintRate < 1) entry.reasons['指纹不符'] = 1
  if (typeof score.truncationRate === 'number' && score.truncationRate < 1) entry.reasons['输出截断'] = 1
  if (typeof score.billingRate === 'number' && score.billingRate < 1) entry.reasons['用量虚报'] = 1
  return entry
}

function OverviewHeadline(props) {
  var line = props.headline
  if (!line) return null
  return h(
    'div',
    { className: 'headline' },
    h(
      'div',
      { className: 'line' },
      '同样用 ',
      line.modelKey,
      '，现在选「',
      h('strong', null, line.providerName),
      '」最划算：',
      h('strong', null, fmtMoney(line.price) + '/百万 token'),
      '，比最贵的站省 ',
      h('strong', null, line.spreadPct),
      '%',
    ),
  )
}

/** 总金额：所有站点余额折成人民币求和（外币站按当前汇率），与站点页余额图同口径。 */
function overviewBalanceCny(providers, fx) {
  var total = 0
  var counted = 0
  for (var i = 0; i < providers.length; i++) {
    var p = providers[i] || {}
    if (typeof monitorNum !== 'function') break
    var q = monitorNum(p.quotaRemaining)
    if (q === null) continue
    var isUsd = String(p.currency || 'CNY').toUpperCase() === 'USD'
    total += isUsd ? q * fx : q
    counted += 1
  }
  return counted > 0 ? Math.round(total * 100) / 100 : null
}

/**
 * 真实花费卡（自站点页移入概览）：只认站点账单口径（siteSpend），
 * 时间段按钮只改本地状态、不重新拉数据。数据由 OverviewView 统一拉取后传入。
 */
function OverviewSpendCard(props) {
  var settings = props.settings || {}
  var data = props.data || null
  var rangePair = React.useState('today')
  var range = rangePair[0]
  var setRange = rangePair[1]
  if (data === null) {
    return monitorKpiCard('ov-spend', {
      k: [h('span', { key: 'k-em', className: 'k-em' }, '真实花费'), ' · 今天'],
      v: h('b', { key: 'amount', className: 'spend-actual spend-muted' }, '读取中…'),
      sub: '正在读站点账单',
      ic: 'receipt',
      tint: 'tint-warn',
      hint: '站点账单接口读到的真实扣费 | 按「默认充值汇率」换算成人民币 | 读不到账单时先检查站点令牌',
    })
  }
  return monitorKpiCard('ov-spend', monitorSpendKpi(data, settings, range, setRange))
}

function OverviewStats(props) {
  var s = props.summary || {}
  var usage = props.usage || {}
  var providers = Array.isArray(props.providers) ? props.providers : []
  var offers = Array.isArray(props.offers) ? props.offers : []
  var input = Number(usage.input) || 0
  var output = Number(usage.output) || 0
  var tokens = input + output
  // 今日花费：站点账单口径（spendSeries 最后一点），读不到就显示「—」而不是 0
  var spend = props.spendToday
  // 四个数字，全是「看」的，没有按钮——要动手请去对应页
  return h(
    'div',
    { className: 'stats' },
    monitorKpiCard('ov-sites', {
      k: '站点',
      v: providers.length,
      sub: '含只有免费模型的站',
      ic: 'servers',
      tint: 'tint-muted',
      hint: '站点总数（含只有免费模型的站）',
    }),
    monitorKpiCard('ov-offers', {
      k: '供给',
      v: s.offerCount === undefined ? offers.length : s.offerCount,
      sub: '在役模型供给',
      ic: 'layers',
      tint: 'tint-accent',
      hint: '在役模型供给条数（站点 × 模型）',
    }),
    monitorKpiCard('ov-tokens', {
      k: '今日 token',
      v: typeof compactNum === 'function' ? compactNum(tokens) : String(tokens),
      sub: '输入 ' + (typeof compactNum === 'function' ? compactNum(input) : input) + ' · 输出 ' + (typeof compactNum === 'function' ? compactNum(output) : output),
      ic: 'chart',
      tint: 'tint-accent',
      hint: '今天全渠道经网关的输入+输出 token（daemon 记账口径）',
    }),
    monitorKpiCard('ov-spend', {
      k: '今日花费',
      v: spend === null || spend === undefined ? '—' : '¥' + Number(spend).toFixed(2),
      sub: spend === null || spend === undefined ? '站点账单还没拉到' : '站点账单口径',
      ic: 'receipt',
      tint: 'tint-warn',
      hint: '站点自己的账单接口读到的今日扣费（不含免费池估算）',
    }),
  )
}

function OverviewIssues(props) {
  var issues = props.issues || []
  var openPair = React.useState(false)
  var open = openPair[0]
  var setOpen = openPair[1]
  var PREVIEW = 4
  var hidden = open ? 0 : Math.max(0, issues.length - PREVIEW)
  var list = open ? issues : issues.slice(0, PREVIEW)

  var head =
    issues.length === 0
      ? h('h3', { className: 'section-title' }, h('span', { className: 's-icon' }, Icon('alert', { size: 14 })), '需要关注')
      : h(
          'h3',
          { className: 'section-title' },
          h('span', { className: 's-icon' }, Icon('alert', { size: 14 })),
          '需要关注（' + issues.length + ' 个站点）',
        )

  var rows =
    issues.length === 0
      ? [
          h(
            'div',
            { key: 'calm', className: 'notice calm' },
            h('span', { className: 'name' }, '一切正常'),
            h('span', { className: 'grow' }),
            h('span', { className: 'desc' }, '所有探测过的供给都在正常范围'),
          ),
        ]
      : list.map(function (issue, i) {
          return h(
            'div',
            { key: 'iss' + i, className: 'notice' + (issue.severe ? ' danger' : '') },
            h('span', { className: 'name' }, issue.name),
            h('span', { className: 'desc' }, issue.count + ' 个模型'),
            h('span', { className: 'grow' }),
            h('span', { className: 'desc' }, issue.reasonText),
          )
        })

  if (hidden > 0 || (open && issues.length > PREVIEW)) {
    rows.push(
      h(
        'button',
        {
          key: 'more',
          type: 'button',
          className: 'notice-more',
          onClick: function () {
            setOpen(!open)
          },
        },
        hidden > 0 ? '还有 ' + hidden + ' 个站点，展开全部' : '收起',
      ),
    )
  }

  return h('div', null, head, h('div', { className: 'notice-list' }, rows))
}

function OverviewView(props) {
  var state = pickState(props)
  var providers = state.providers || []
  var offers = state.offers || []
  var scores = state.scores || {}
  var creds = state.credentials || []
  var ranking = state.siteRanking || []
  var routing = state.routing || []

  // 余额概览 / 真实花费的数据源：概览页自己拉一次 GET /api/monitor（与站点页同接口）。
  // 「刷新」后 state.settings 是新对象 → effect 依赖变化 → 自动重拉。
  var daysPair = React.useState(7)
  var chartDays = daysPair[0]
  var setChartDays = daysPair[1]
  var chartSitePair = React.useState('ALL')
  var chartSite = chartSitePair[0]
  var setChartSite = chartSitePair[1]
  var monitorPair = React.useState(null)
  var monitorData = monitorPair[0]
  var setMonitorData = monitorPair[1]
  React.useEffect(
    function () {
      var alive = true
      fetchJson('monitor?days=' + chartDays).then(function (res) {
        if (!alive) return
        var body = res && res.body
        if (res && res.ok && body && body.data) setMonitorData(body.data)
        else setMonitorData({})
      })
      return function () { alive = false }
    },
    [chartDays, state.settings],
  )

  // 探针判定有问题的供给——按站点聚合，避免同一个站刷屏
  var issueMap = {}
  Object.keys(scores).forEach(function (offerId) {
    var score = scores[offerId] || {}
    if (['degraded', 'unstable', 'stale'].indexOf(score.status) < 0) return
    var offer = null
    for (var i = 0; i < offers.length; i += 1) {
      if (offers[i].id === offerId) {
        offer = offers[i]
        break
      }
    }
    if (!offer) return
    var provider = null
    for (var j = 0; j < providers.length; j += 1) {
      if (providers[j].id === offer.providerId) {
        provider = providers[j]
        break
      }
    }
    if (!provider) return
    var entry = issueMap[provider.id] || { name: provider.name, count: 0, reasons: {}, severe: false }
    overviewIssueScore(score, entry)
    issueMap[provider.id] = entry
  })
  var issues = []
  Object.keys(issueMap).forEach(function (id) {
    var entry = issueMap[id]
    entry.reasonText = Object.keys(entry.reasons).join(' · ')
    issues.push(entry)
  })

  // 加载中 ≠ 没有站点：首答之前只给骨架，避免「从添加一个中转站开始」误导用户。
  var loading = (props && props.loading) || (props && props.api && props.api.loading)
  if (loading && providers.length === 0) {
    return h('div', null, h(Skeleton, { cards: 2, rows: 4 }))
  }

  if (providers.length === 0) {
    return h(
      'div',
      null,
      h(OverviewHeadline, { headline: state.headline }),
      h(Empty, {
        title: '从添加一个中转站开始',
        desc: '填上地址和一个 Key，同步模型列表，就能看到跨站价格对比。',
        action: h(
          'button',
          {
            type: 'button',
            className: 'primary',
            onClick: function () {
              if (props.onGoTab) props.onGoTab('monitor')
            },
          },
          Icon('plus', { size: 14 }),
          '新增站点',
        ),
      }),
    )
  }

  var rankingMap = {}
  ranking.forEach(function (row) {
    rankingMap[row.providerId] = row
  })

  var ordered = providers.slice().sort(function (a, b) {
    var ra = rankingMap[a.id] ? rankingMap[a.id].score : -1
    var rb = rankingMap[b.id] ? rankingMap[b.id].score : -1
    return (rb === null || rb === undefined ? -1 : rb) - (ra === null || ra === undefined ? -1 : ra)
  })

  var siteRows = ordered.map(function (provider) {
    var mine = offers.filter(function (offer) {
      return offer.providerId === provider.id
    })
    var healthy = mine.filter(function (offer) {
      return scores[offer.id] && scores[offer.id].routable
    }).length
    var hasQuota = typeof provider.quotaRemaining === 'number'
    var rank = rankingMap[provider.id]
    var issue = issueMap[provider.id]
    var dotClass = issue ? (issue.severe ? 'red' : 'yellow') : rank ? 'green' : 'gray'
    var sym = (provider.currency || 'CNY') === 'USD' ? '$' : '¥'

    var scoreCell = rank
      ? h(
          'div',
          null,
          h(
            'div',
            { className: 'score-wrap' },
            h('b', null, rank.score),
            h(
              'div',
              { className: 'score-bar' },
              h('i', {
                className: rank.score >= 80 ? 'good' : rank.score >= 60 ? 'mid' : 'bad',
                style: { width: Math.min(rank.score, 100) + '%' },
              }),
            ),
          ),
          h(
            'div',
            { className: 'sub' },
            '可用 ' +
              Math.round((rank.uptime || 0) * 100) +
              '%' +
              (rank.avgQuality === null || rank.avgQuality === undefined ? '' : ' · 质量 ' + Number(rank.avgQuality).toFixed(2)) +
              (rank.avgTtft ? ' · ' + rank.avgTtft + 'ms' : '') +
              (rank.probes ? ' · ' + rank.probes + ' 次' : ''),
          ),
        )
      : h('span', { style: { color: 'var(--faint)' } }, '未探测')

    return {
      cells: [
        h('span', null, h('span', { className: 'dot ' + dotClass }), provider.name),
        { num: true, node: scoreCell },
        { num: true, node: mine.length },
        { num: true, node: healthy ? h(Badge, { tone: 'ok' }, healthy) : h(Badge, null, 0) },
        {
          num: true,
          node: hasQuota
            ? h('span', null, sym + fmtMoney(provider.quotaRemaining))
            : h('span', { style: { color: 'var(--faint)' } }, '未录入'),
        },
        {
          num: true,
          node: creds.filter(function (cred) {
            return cred.providerId === provider.id
          }).length,
        },
      ],
    }
  })

  var summary = state.summary || {}

  // 今日花费：站点账单口径。取 spendSeries 里今天那一点的 cny；
  // 今天还没有点（采集没跑）就返回 null，界面显示「—」而不是假装 0。
  var spendToday = null
  var series = (monitorData && monitorData.spendSeries) || []
  var today = new Date()
  var todayKey =
    today.getFullYear() +
    '-' +
    String(today.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(today.getDate()).padStart(2, '0')
  for (var si = 0; si < series.length; si += 1) {
    if (series[si] && series[si].day === todayKey && typeof series[si].cny === 'number') spendToday = series[si].cny
  }

  // 概览＝四个数字 + 一个异常区，没有操作按钮、没有图、没有表：
  // 想动手去对应页，这一页只回答「现在整体怎么样」。
  return h(
    'div',
    null,
    h(OverviewHeadline, { headline: state.headline }),
    h(OverviewStats, {
      summary: summary,
      providerCount: providers.length,
      offerCount: offers.length,
      providers: providers,
      offers: offers,
      usage: state.usage || {},
      spendToday: spendToday,
    }),
    h(OverviewIssues, { issues: issues }),
  )
}

// 兼容旧名字（scripts/check.mjs 里仍按 OverviewTab 冒烟）

function OverviewTab(props) {
  return OverviewView(props)
}

    // ── part: 10-monitor.js ──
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

    // ── part: 20-free.js ──
    /**
     * 免费池视图。移植自网页版 renderFree()（web/app.js:1730-1748）与它的两个
     * 纯渲染模块 web/free-relay.js / web/free-platform.js。
     *
     * 两栏（中转站免费模型 / 平台积分）各自空态兜底；分段控件永远显示——
     * 它就是这一页的导航，藏起来会让人以为「没有免费模型就没有平台栏」。
     *
     * 写操作（2026-11-02 独立化第四批起全部接通）：配额上限直接在表格里改；
     * 平台的添加（内置预设 / 手动）、连接（含授权轮询）、签到、刷新、诊断、删除、
     * 账号删除都在白名单里；「账号」按钮在卡片内展开账号列表。
     */

    var FREE_UNIT = { request: '次', token: 'token', credit: '积分' }
    var FREE_DAY = 86400000
    var FREE_WIN = { day: FREE_DAY, month: 30 * FREE_DAY }
    var FREE_MIN = 0.8

    function freeEnv(props) {
      var p = props || {}
      var api = p.api || {}
      return { api: api, state: pickState({ state: p.state || api.state || null }), reload: p.onReload || api.reload || function () {} }
    }

    function freePad(n) { return String(n).length < 2 ? '0' + n : String(n) }

    /** 大数字压缩，避免配额列把表格撑变形（与 free-relay.js 同口径）。 */
    function freeQty(value) {
      var n = Number(value)
      if (!isFinite(n)) return '—'
      return n >= 1e6 ? Math.round(n / 1e5) / 10 + 'M' : n >= 1e3 ? Math.round(n / 100) / 10 + 'k' : String(Math.round(n))
    }

    /** 千分位：token 额度动辄七位数，8000000 没法一眼读。 */
    function freeInt(value) {
      if (!isFinite(Number(value))) return '—'
      return String(Math.round(Number(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }

    function freeReset(iso) {
      var d = new Date(iso)
      if (!isFinite(d.getTime())) return ''
      return freePad(d.getMonth() + 1) + '-' + freePad(d.getDate()) + ' ' + freePad(d.getHours()) + ':' + freePad(d.getMinutes())
    }

    /** 只认能算出上限的配额；「不限量」返回 null，与「额度为 0」是两件事。 */
    function freeReadQuota(raw) {
      if (!raw || typeof raw !== 'object') return null
      var limit = Number(raw.limit)
      if (!isFinite(limit)) return null
      var used = Number(raw.used)
      return {
        unit: FREE_UNIT[raw.unit] ? raw.unit : 'request',
        limit: limit,
        used: isFinite(used) ? used : 0,
        window: raw.window === 'month' ? 'month' : 'day',
        resetAt: raw.resetAt || null,
      }
    }

    /** 还能撑几天：剩余量 ÷ 近期消耗速率（窗口刚开始半天不足以估速率）。 */
    function freeDaysLeft(q, now) {
      if (!q) return null
      var win = FREE_WIN[q.window] || FREE_DAY
      var reset = q.resetAt ? new Date(q.resetAt).getTime() : NaN
      if (!isFinite(reset)) return null
      var elapsed = (win - (reset - now)) / FREE_DAY
      if (!(elapsed >= 0.5)) return null
      var perDay = q.used / Math.min(elapsed, win / FREE_DAY)
      return perDay > 0 ? Math.max(0, (q.limit - q.used) / perDay) : null
    }

    /** 闸门兜底：服务端（core/rank-free.js）已给出 offer.gate，这里只在老快照没带时按同一套阈值重算。 */
    function freeJudge(offer, score) {
      var q = freeReadQuota(offer && offer.freeQuota)
      function out(label, why) { return { quota: q, gate: { label: label, why: why } } }
      if (q && q.used > q.limit) return out('超出配额', '用量已经超过这个窗口的上限，等重置后再用')
      if (q && q.limit - q.used <= 0) return out('额度用尽', '这个窗口的免费额度已经用完')
      if (!score || !score.samples) return out('未探测', '还没有探测记录，免费站不能靠猜')
      if (score.stale === true) return out('评分过期', '上次探测太久远，先重新探测再放行')
      if (score.blocked) return out('冷却中', score.blockedLabel || '额度不足 / 限流中，稍后再试')
      if (score.availability === null || score.availability === undefined) return out('证据不足', '探针多次失败（额度/限流），还没有可靠性证据')
      if (typeof score.availability === 'number' && score.availability < FREE_MIN) return out('不稳定', '可用率 ' + Math.round(score.availability * 100) + '% · 低于门槛 80%')
      if (Array.isArray(score.integrityFaults) && score.integrityFaults.length) return out('结果可疑', String(score.integrityFaults.join('、')))
      if (typeof score.fingerprintRate === 'number' && score.fingerprintRate < FREE_MIN) return out('指纹不符', '指纹 ' + Math.round(score.fingerprintRate * 100) + '% · 低于门槛 80%')
      // truncationRate 是「未截断比例」：判据是 < 0.8
      if (typeof score.truncationRate === 'number' && score.truncationRate < FREE_MIN) return out('输出截断', '未截断 ' + Math.round(score.truncationRate * 100) + '% · 低于门槛 80%')
      return { quota: q, gate: null }
    }

    /** 首字母色块：正常态一律中性色（颜色只在异常时上色，所以这里不做哈希配色）。 */
    function freeAvatar(label) {
      var text = String(label || '?').trim() || '?'
      var style = {
        width: '34px',
        height: '34px',
        borderRadius: 'var(--radius-sm)',
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 'var(--fs-4)',
        fontWeight: 600,
        color: 'var(--muted)',
        background: 'var(--hover)',
      }
      return h('span', { style: style }, text.charAt(0).toUpperCase())
    }

    /** 「现在能用多少」：本周期剩余优先；只读得到剩余量时直接用剩余量。 */
    function freeRemaining(account) {
      var q = account && account.quota
      if (!q) return 0
      var cycle = Number(q.cycleRemaining)
      if (isFinite(cycle)) {
        if (q.remainingIncludesOneTime && isFinite(Number(q.remaining))) return Math.max(0, Number(q.remaining))
        return Math.max(0, cycle)
      }
      if (isFinite(Number(q.remaining))) return Math.max(0, Number(q.remaining))
      return isFinite(Number(q.limit)) ? Math.max(0, Number(q.limit) - (Number(q.used) || 0)) : 0
    }

    /** 同一租户的多张卡不能重复计入总额（WorkBuddy 国际版/国内版读回同一份余额）。 */
    function freeDedupe(accounts) {
      var seen = {}
      var out = []
      ;(accounts || []).forEach(function (a) {
        var key = a && a.quota && a.quota.tenantKey
        if (key) {
          if (seen[key]) return
          seen[key] = true
        }
        out.push(a)
      })
      return out
    }

    /** 一张卡下所有账号的额度汇总；不同单位不能相加，只按第一份额度的单位算。 */
    function freeAggregate(accounts) {
      var rows = (accounts || []).map(function (a) { return a && a.quota }).filter(function (q) {
        return q && (Number(q.limit) > 0 || isFinite(Number(q.remaining)))
      })
      if (!rows.length) return null
      var unit = rows[0].unit || 'credit'
      var same = rows.filter(function (q) { return (q.unit || 'credit') === unit })
      var now = Date.now()
      var resets = same.map(function (q) { return q.resetAt }).filter(function (at) { return at && new Date(at).getTime() > now }).sort()
      function sum(pick) {
        return same.reduce(function (t, q) { var n = Number(pick(q)); return t + (isFinite(n) ? n : 0) }, 0)
      }
      function nums(pick) { return same.map(pick).filter(function (n) { return isFinite(n) }) }
      var cycles = nums(function (q) { return Number(q.cycleRemaining) })
      var sizes = nums(function (q) { return Number(q.cycleSize) })
      var bonuses = nums(function (q) { return Number(q.bonusTokens) }).filter(function (n) { return n > 0 })
      return {
        unit: unit,
        window: same[0].window === 'month' ? 'month' : 'day',
        hasLimit: same.some(function (q) { return Number(q.limit) > 0 }),
        limit: sum(function (q) { return q.limit }),
        used: sum(function (q) { return q.used }),
        remaining: same.reduce(function (t, q) { return t + freeRemaining({ quota: q }) }, 0),
        capacity: sum(function (q) { return q.remaining }),
        cycleRemaining: cycles.length ? cycles.reduce(function (a, b) { return a + b }) : null,
        cycleSize: sizes.length ? sizes.reduce(function (a, b) { return a + b }) : null,
        bonusTokens: bonuses.length ? bonuses.reduce(function (a, b) { return a + b }) : null,
        resetAt: resets[0] || null,
      }
    }

    /** 有 resetAt 就用它；没有就按窗口推下一个重置点。 */
    function freeResetAt(q) {
      if (q && q.resetAt) return q.resetAt
      if (!q || !q.window) return null
      var now = new Date()
      if (q.window === 'month') return new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString()
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString()
    }

    function freeRelative(iso) {
      if (!iso) return '—'
      var diff = new Date(iso).getTime() - Date.now()
      if (!isFinite(diff)) return '—'
      if (diff <= 0) return '即将重置'
      return diff / 3600000 < 1 ? Math.max(1, Math.round(diff / 60000)) + ' 分钟后' : Math.round(diff / 3600000) + ' 小时后'
    }

    function freeDayKey(value) {
      var d = value instanceof Date ? value : new Date(value === undefined ? Date.now() : value)
      if (isNaN(d.getTime())) return ''
      return d.getFullYear() + '-' + freePad(d.getMonth() + 1) + '-' + freePad(d.getDate())
    }

    function freeStat(k, v, unit) {
      return h('div', { className: 'stat' }, h('div', { className: 'k' }, k), h('div', { className: 'v' }, v, unit ? h('small', null, unit) : null))
    }

    function freeStatIcon(k, v, unit, iconName, tint) {
      return h(
        'div',
        { className: 'stat' },
        h('div', { className: 'stat-main' }, h('div', { className: 'k' }, k), h('div', { className: 'v' }, v, unit ? h('small', null, unit) : null)),
        h('div', { className: 'stat-icon ' + (tint || 'tint-muted') }, Icon(iconName, { size: 15 })),
      )
    }


    /** 两栏共用的边界说明（.note-card 原文整段照抄）。 */
    function FreeNote() {
      return h(
        'div',
        { className: 'note-card' },
        h('b', null, '免费池独立于付费比价'),
        h('span', { className: 'desc', style: { display: 'block', marginTop: '2px' } },
          '这里的供给不参与「最便宜」判断和自动选站。只有你在客户端写 ',
          h('code', null, 'free/'),
          ' 前缀，或把地址换成 ',
          h('code', null, '/free/v1'),
          ' 时才会用到。'),
      )
    }
    // ── 中转站侧：一行一个免费模型，先说能不能用、为什么 ────────────
    function FreeRelayPane(props) {
      var relay = Array.isArray(props.relay) ? props.relay : []
      var providers = Array.isArray(props.providers) ? props.providers : []
      var notify = props.notify || function () {}
      var reload = props.reload || function () {}

      /** 配额上限失焦提交：清空 = 取消配额；否则沿用现有单位/窗口只改上限。 */
      function commitQuota(offer, event) {
        var raw = String(event.target.value == null ? '' : event.target.value).trim()
        var limit = raw === '' ? null : Number(raw)
        if (limit !== null && !isFinite(limit)) return
        var current = offer.freeQuota || {}
        var currentLimit = current.limit === undefined || current.limit === null ? null : Number(current.limit)
        if (limit === currentLimit) return
        var quota =
          limit === null
            ? null
            : { unit: current.unit || 'request', limit: limit, used: current.used || 0, window: current.window || 'day' }
        writeOp('POST', '/api/offers/' + encodeURIComponent(offer.id) + '/free-quota', { quota: quota }).then(function (res) {
          if (res && res.ok) {
            notify({ kind: 'ok', text: limit === null ? '已取消这个模型的配额' : '配额上限改为 ' + limit })
            reload()
          } else {
            var err = res && res.error
            notify({ kind: 'err', text: '失败：' + (err && typeof err === 'object' && err.message ? err.message : String(err || '未知错误')) })
          }
        })
      }

      var model = React.useMemo(
        function () {
          var names = {}
          providers.forEach(function (p) { names[p.id] = p.name })
          var now = Date.now()
          var rows = relay.map(function (offer) {
            var score = offer.score || null
            var judged = freeJudge(offer, score)
            // 服务端已经算过闸门与剩余天数，以它为准；本地 judge 只作兜底
            var gate = Object.prototype.hasOwnProperty.call(offer, 'gate') ? offer.gate : judged.gate
            var daysLeft = Object.prototype.hasOwnProperty.call(offer, 'daysLeft')
              ? offer.daysLeft
              : gate ? null : freeDaysLeft(judged.quota, now)
            var quota = freeReadQuota(offer && offer.freeQuota) || judged.quota
            return { offer: offer, score: score, quota: quota, gate: gate, daysLeft: daysLeft }
          })
          function ttft(row) { return row.score && typeof row.score.ttftMs === 'number' ? row.score.ttftMs : Infinity }
          function byTtft(a, b) { return ttft(a) - ttft(b) }
          function byDaysLeft(a, b) {
            if (a.daysLeft === null && b.daysLeft === null) return byTtft(a, b)
            if (a.daysLeft === null) return 1
            if (b.daysLeft === null) return -1
            return a.daysLeft !== b.daysLeft ? b.daysLeft - a.daysLeft : byTtft(a, b)
          }
          var usable = rows.filter(function (r) { return !r.gate })
          var blocked = rows.filter(function (r) { return r.gate })
          return {
            names: names,
            ordered: usable.sort(byDaysLeft).concat(blocked),
            usableCount: usable.length,
            blockedCount: blocked.length,
            longest: usable.reduce(function (best, r) {
              return r.daysLeft !== null && (best === null || r.daysLeft > best) ? r.daysLeft : best
            }, null),
          }
        },
        [relay, providers],
      )

      if (!relay.length) {
        return h(
          'div',
          { className: 'empty' },
          h('h3', null, '免费池现在是空的'),
          // 空状态只留一行：怎么让它有内容，按钮上已经写了
          h('p', { title: '只收「实际价为 0」的供给：分组名叫免费但价格没填的不算，空不等于 0。' }, '只收输入/输出价为 0 的模型。'),
          h('div', { style: { display: 'flex', gap: '8px', justifyContent: 'center' } },
            h('button', { type: 'button', className: 'primary', onClick: function () { if (props.onGoTab) props.onGoTab('monitor') } }, '去站点页填价'),
            h('button', { type: 'button', className: 'ghost', onClick: function () { if (props.onGoTab) props.onGoTab('monitor') } }, '去站点导入倍率')),
        )
      }

      // 只剩半天时整数会显示成「0 天」，保留一位小数才看得出「快没了」
      var longestText =
        model.longest === null ? '—' : model.longest >= 10 ? String(Math.round(model.longest)) : String(Math.round(model.longest * 10) / 10)

      var rows = model.ordered.map(function (row) {
        var offer = row.offer || {}
        var score = row.score || {}
        var fp = typeof score.fingerprintRate === 'number' ? Math.round(score.fingerprintRate * 100) + '%' : '—'
        var ttft = typeof score.ttftMs === 'number' ? Math.round(score.ttftMs) + 'ms' : '—'
        var group = offer.group
          ? h('span', { className: 'badge vchip-free', title: groupChipTitle(offer, '默认') }, groupLabelOf(offer, ''))
          : h('span', { style: { color: 'var(--faint)' } }, '默认')

        var quotaNode
        if (!row.quota) {
          quotaNode = h('span', { className: 'free-row-quota' },
            h('span', { className: 'quota-text', title: '未设置配额上限' }, '不限量'),
            h('input', {
              type: 'number', min: 0, defaultValue: '', key: offer.id + ':q:none',
              title: '设置配额上限（清空 = 不设限）', style: { width: '64px' },
              onBlur: function (event) { commitQuota(offer, event) },
            }))
        } else {
          var q = row.quota
          var ratio = q.limit > 0 ? Math.min(1, q.used / q.limit) : 1
          // 快用完是黄，用满是灰：进度条承担「还能不能继续用」的判断
          var fillCls = ratio >= 1 ? ' empty' : ratio >= 0.8 ? ' warn' : ''
          var qtitle = (q.window === 'month' ? '每月重置' : '每天重置') + (q.resetAt ? ' · ' + freeReset(q.resetAt) : '')
          quotaNode = h('span', { className: 'free-row-quota' },
            h('span', { className: 'quota-track' },
              h('span', { className: 'quota-fill' + fillCls, style: { width: Math.round(ratio * 100) + '%' } })),
            h('span', { className: 'quota-text', title: qtitle }, freeQty(q.used) + '/' + freeQty(q.limit) + ' ' + FREE_UNIT[q.unit]),
            h('input', {
              type: 'number', min: 0, defaultValue: String(q.limit), key: offer.id + ':q:' + q.limit,
              title: '改上限；清空 = 取消配额', style: { width: '64px' },
              onBlur: function (event) { commitQuota(offer, event) },
            }))
        }

        // 不可用的行必须有原因，且原因保持单行（靠 title 看全文）
        var reason = row.gate ? row.gate.why || row.gate.label : '探针正常，未记到限流/额度问题'
        return h(
          'div',
          { key: offer.id, className: 'free-row' + (row.gate ? ' is-blocked' : '') },
          h(
            'span',
            { className: 'free-row-main' },
            h('b', { className: 'mono', title: offer.upstreamName || '' }, offer.upstreamName || '—'),
            h('span', { className: 'free-row-where' }, model.names[offer.providerId] || '—', group),
          ),
          quotaNode,
          h('span', { className: 'free-row-probe', title: '探针实测：指纹一致率 / 首字' }, '指纹 ' + fp + ' · ' + ttft),
          h(
            'span',
            { className: 'free-row-status' },
            row.gate ? h(Badge, { tone: 'warn', title: reason }, row.gate.label) : h(Badge, { tone: 'ok' }, '可用'),
            h('span', { className: 'free-row-reason', title: reason }, reason),
          ),
        )
      })

      return h(
        'div',
        { className: 'free-list' },
        h(
          'div',
          { className: 'free-list-head' },
          h('span', null, model.usableCount + ' 个可用 / ' + model.blockedCount + ' 个不可用'),
          h('span', { className: 'grow' }),
          h('span', { className: 'hint' }, '预计最久还能撑 ' + longestText + (longestText === '—' ? '' : ' 天')),
        ),
        rows,
        h('p', { className: 'hint', style: { marginTop: '10px' } },
          '免费模型是探针最有价值的场景：没人会白送，最常见的偷工方式是拿小模型冒充大模型。指纹不到 100% 的那几行值得盯一眼。'),
      )
    }
    // ── 平台侧（free-platform.js）────────────────────────────────
    /** 手动建一个平台：字段与网页版一致，但「保存」要 POST /api/free/platforms（未开放）。 */
    /** 手动平台表单：Electron 没有 prompt，字段用受控组件（label 必填，额度可空）。 */
    function FreeManualForm(props) {
      var busy = Boolean(props.busy)
      var onCancel = props.onCancel || function () {}
      var onSave = props.onSave || function () {}
      var labelPair = React.useState('')
      var label = labelPair[0]
      var setLabel = labelPair[1]
      var limitPair = React.useState('')
      var limit = limitPair[0]
      var setLimit = limitPair[1]
      var unitPair = React.useState('credit')
      var unit = unitPair[0]
      var setUnit = unitPair[1]
      var windowPair = React.useState('day')
      var win = windowPair[0]
      var setWin = windowPair[1]

      function submit() {
        if (busy) return
        if (!label.trim()) { return }
        var limitNum = String(limit).trim() === '' ? null : Number(limit)
        onSave({ label: label.trim(), limit: limitNum, unit: unit, window: win })
        setLabel('')
        setLimit('')
      }

      return h('div', { className: 'form-card' },
        h('h3', { style: { margin: '0 0 4px' } }, '添加一个平台'),
        h('p', { className: 'hint', style: { margin: '0 0 16px' } },
          '只记额度也能用：能算「还能撑几天」、到期前提醒你。自动读取模型目录要等连接器。'),
        h('div', { className: 'inline-form', style: { flexWrap: 'wrap', gap: '8px' } },
          h('label', { className: 'field-inline' }, '名称',
            h('input', { type: 'text', placeholder: 'Trae', value: label, autoFocus: true, disabled: busy, style: { width: '130px' }, onChange: function (event) { setLabel(event.target.value) } })),
          h('label', { className: 'field-inline' }, '额度上限',
            h('input', { type: 'number', min: 0, step: 1, placeholder: '100', value: limit, disabled: busy, style: { width: '90px' }, onChange: function (event) { setLimit(event.target.value) } })),
          h('label', { className: 'field-inline' }, '单位',
            h('select', { value: unit, disabled: busy, style: { width: '88px' }, onChange: function (event) { setUnit(event.target.value) } },
              h('option', { value: 'credit' }, '积分'),
              h('option', { value: 'request' }, '次'),
              h('option', { value: 'token' }, 'token'))),
          h('label', { className: 'field-inline' }, '窗口',
            h('select', { value: win, disabled: busy, style: { width: '88px' }, onChange: function (event) { setWin(event.target.value) } },
              h('option', { value: 'day' }, '每天'),
              h('option', { value: 'month' }, '每月')))),
        h('div', { className: 'form-actions' },
          h('button', { type: 'button', className: 'primary', disabled: busy || !label.trim(), onClick: submit }, busy ? '保存中…' : '保存'),
          h('button', { type: 'button', className: 'ghost', onClick: onCancel }, '取消')))
    }

    var FREE_HELP = [
      '· 额度上限 —— 平台给的总量，写数字就行（20、100、500000）',
      '· 单位 —— 平台按「次」给就选次，按积分就选积分，按 token 就选 token；拿不准选积分',
      '· 窗口 —— 每天重置选「每天」，每月重置选「每月」',
      '· 平台名 —— 随便起，只用于你自己识别',
      '· 连接 —— 想让程序自动读额度就用「连接」（WorkBuddy / CodeBuddy 支持）；其余平台先手动记，用完了自己更新',
    ].join('\n')

    function FreePlatformPane(props) {
      var list = Array.isArray(props.platforms) ? props.platforms : []
      var allAccounts = Array.isArray(props.accounts) ? props.accounts : []
      var presets = Array.isArray(props.presets) ? props.presets : []
      var formOpen = Boolean(props.formOpen)
      var onToggleForm = props.onToggleForm || function () {}
      var notify = props.notify || function () {}
      var reload = props.reload || function () {}

      var busyPair = React.useState(false)
      var busy = busyPair[0]
      var setBusy = busyPair[1]
      // 连接等待状态：ref 供轮询循环读最新值，state 供渲染
      var pendingRef = React.useRef(null)
      var pendingPair = React.useState(null)
      var pending = pendingPair[0]
      var setPendingState = pendingPair[1]
      function setPending(next) { pendingRef.current = next; setPendingState(next) }
      var cancelRef = React.useRef(false)
      var accountsForPair = React.useState(null)
      var accountsFor = accountsForPair[0]
      var setAccountsFor = accountsForPair[1]

      function errText(err) {
        return err && typeof err === 'object' && err.message ? err.message : String(err || '未知错误')
      }

      function finishConnect(message, isError, ok) {
        setPending(null)
        cancelRef.current = false
        if (ok) {
          notify({ kind: 'ok', text: '已连接' })
          if (message) setTimeout(function () { notify({ kind: 'ok', text: message }) }, 1200)
          reload()
        } else if (message) {
          notify({ kind: isError ? 'err' : 'ok', text: message })
        }
      }

      /** 轮询授权结果：服务端说 ready 之前一直等，最长 5 分钟（与网页版 waitForConnect 同流程）。 */
      function waitForConnect(platformId, authState, accountId) {
        var deadline = Date.now() + 5 * 60 * 1000
        var ticks = 0
        function loop() {
          if (!pendingRef.current || cancelRef.current) return
          if (Date.now() > deadline) { finishConnect('授权超时，重新点一次「连接」', true); return }
          writeOp('POST', '/api/free/platforms/' + encodeURIComponent(platformId) + '/connect/poll', { state: authState, accountId: accountId }).then(function (res) {
            if (!pendingRef.current || cancelRef.current) return
            if (!res || !res.ok) { finishConnect(errText(res && res.error), true); return }
            var poll = (res.summary && res.summary.connectPoll) || {}
            if (poll.ready) { finishConnect(poll.warning || '', false, true); return }
            setPending(Object.assign({}, pendingRef.current, { elapsedMs: Date.now() - pendingRef.current.startedAt, reason: poll.reason || '' }))
            ticks += 1
            setTimeout(loop, ticks % 4 === 0 ? 1500 : 1500)
          })
        }
        setTimeout(loop, 1500)
      }

      /** 连接：POST connect 拿授权地址（local 平台没有 authUrl 是正常的），打开后轮询。 */
      function connectPlatform(platformId) {
        if (busy) return
        setBusy(true)
        writeOp('POST', '/api/free/platforms/' + encodeURIComponent(platformId) + '/connect', {}).then(function (res) {
          setBusy(false)
          if (!res || !res.ok) { notify({ kind: 'err', text: errText(res && res.error) }); return }
          var connect = (res.summary && res.summary.connect) || null
          if (!connect || (!connect.authUrl && !connect.local)) { notify({ kind: 'err', text: '平台没有返回授权地址' }); return }
          setPending({ platformId: platformId, authUrl: connect.authUrl || '', local: Boolean(connect.local), startedAt: Date.now(), elapsedMs: 0, reason: '' })
          if (connect.authUrl) {
            try { window.open(connect.authUrl, '_blank', 'noopener,noreferrer') } catch (err) {}
            notify({ kind: 'ok', text: '已打开授权页，完成后会自动回来' })
          } else {
            notify({ kind: 'ok', text: '正在读本机客户端里的登录态…' })
          }
          waitForConnect(platformId, connect.state, connect.accountId)
        })
      }

      function reopenAuth() {
        var p = pendingRef.current
        if (p && p.authUrl) {
          try { window.open(p.authUrl, '_blank', 'noopener,noreferrer') } catch (err) {}
        }
      }

      function cancelConnect() {
        cancelRef.current = true
        setPending(null)
        notify({ kind: 'ok', text: '已取消等待' })
      }

      /** 刷新：有连接器的平台去平台拉一次余额；返回体带 refreshResult（多账号可能部分失败）。 */
      function refreshPlatform(platformId) {
        if (busy) return
        setBusy(true)
        writeOp('POST', '/api/free/platforms/' + encodeURIComponent(platformId) + '/refresh', {}).then(function (res) {
          setBusy(false)
          if (res && res.ok) {
            var failed = (((res.summary || {}).refreshResult || {}).results || []).filter(function (row) { return !row.ok })
            if (failed.length) notify({ kind: 'err', text: '有 ' + failed.length + ' 个账号没刷到：' + errText(failed[0].error) })
            else notify({ kind: 'ok', text: '已刷新' })
            reload()
          } else {
            notify({ kind: 'err', text: errText(res && res.error) })
          }
        })
      }

      /** 诊断：把连接器诊断 JSON 复制到剪贴板（发给开发者定位），失败就截断放进提示。 */
      function diagnosePlatform(platformId) {
        if (busy) return
        setBusy(true)
        writeOp('POST', '/api/free/platforms/' + encodeURIComponent(platformId) + '/diagnose', {}).then(function (res) {
          setBusy(false)
          if (res && res.ok) {
            var text = JSON.stringify((res.summary || {}).diagnose, null, 2)
            var done = false
            try {
              if (navigator && navigator.clipboard) {
                navigator.clipboard.writeText(text)
                done = true
              }
            } catch (err) {}
            notify(done ? { kind: 'ok', text: '诊断信息已复制，发给开发者就能定位' } : { kind: 'ok', text: '诊断信息：' + text.slice(0, 220) })
          } else {
            notify({ kind: 'err', text: errText(res && res.error) })
          }
        })
      }

      /** 签到：用平台的活跃账号（没有就第一个账号）。 */
      function checkin(platform) {
        if (busy) return
        var accountId = platform.activeAccountId || (Array.isArray(platform.accounts) && platform.accounts[0] && platform.accounts[0].id) || null
        var mine = allAccounts.filter(function (a) { return a.platformId === platform.id })
        if (!accountId && mine.length) accountId = mine[0].id
        if (!accountId) { notify({ kind: 'err', text: '这个平台还没有账号' }); return }
        setBusy(true)
        writeOp('POST', '/api/free/accounts/' + encodeURIComponent(accountId) + '/checkin', {}).then(function (res) {
          setBusy(false)
          var r = res && res.ok ? ((res.summary || {}).checkinResult || {}) : null
          if (r && r.alreadyToday) notify({ kind: 'ok', text: '今天已经签过了' })
          else if (r && r.ok) notify({ kind: 'ok', text: r.reward ? '签到成功，+' + r.reward : '签到成功' })
          else notify({ kind: 'err', text: (r && r.message) || errText(res && res.error) })
          reload()
        })
      }

      function deletePlatform(platformId, pname) {
        if (busy) return
        if (!window.confirm('删除「' + pname + '」？它的账号和额度流水会一起删掉。')) return
        setBusy(true)
        writeOp('DELETE', '/api/free/platforms/' + encodeURIComponent(platformId), {}).then(function (res) {
          setBusy(false)
          if (res && res.ok) { notify({ kind: 'ok', text: '已删除' }); reload() }
          else notify({ kind: 'err', text: errText(res && res.error) })
        })
      }

      function deleteAccount(accountId) {
        if (busy) return
        writeOp('DELETE', '/api/free/accounts/' + encodeURIComponent(accountId), {}).then(function (res) {
          if (res && res.ok) { notify({ kind: 'ok', text: '账号已删除' }); reload() }
          else notify({ kind: 'err', text: errText(res && res.error) })
        })
      }

      function addPreset(preset, withConnect) {
        if (busy) return
        setBusy(true)
        writeOp('POST', '/api/free/platforms', { connectorId: preset.connectorId, label: preset.label, presetId: preset.id }).then(function (res) {
          setBusy(false)
          if (!res || !res.ok) { notify({ kind: 'err', text: errText(res && res.error) }); return }
          notify({ kind: 'ok', text: '已添加「' + preset.label + '」' })
          reload()
          var platformId = (res.summary || {}).platformResult && res.summary.platformResult.id
          if (withConnect && preset.connectorId !== 'manual' && platformId) connectPlatform(platformId)
        })
      }

      /** 手动平台保存：先建平台，manual + 填了上限就再挂一个「主账号」把额度记上。 */
      function saveManual(fields, onDone) {
        if (busy) return
        setBusy(true)
        writeOp('POST', '/api/free/platforms', { connectorId: 'manual', label: fields.label }).then(function (res) {
          if (!res || !res.ok) { setBusy(false); notify({ kind: 'err', text: errText(res && res.error) }); return }
          var platformId = (res.summary || {}).platformResult && res.summary.platformResult.id
          var finish = function (text) { setBusy(false); onDone(text) }
          if (platformId && fields.limit !== null && isFinite(fields.limit)) {
            writeOp('POST', '/api/free/accounts', {
              platformId: platformId,
              label: '主账号',
              quota: { unit: fields.unit, limit: fields.limit, used: 0, window: fields.window },
            }).then(function (res2) {
              if (res2 && !res2.ok) notify({ kind: 'err', text: '平台已添加，但账号没建出来：' + errText(res2 && res2.error) })
              finish('已添加「' + fields.label + '」')
            })
          } else {
            finish('已添加「' + fields.label + '」')
          }
        })
      }

      // 内置平台里「还没添加」的那些，作为卡片直接摆出来——用户不用先知道自己要加什么
      var addedPresets = {}
      var addedConnectors = {}
      list.forEach(function (p) {
        if (p.presetId) addedPresets[p.presetId] = true
        if (p.connectorId && p.connectorId !== 'manual') addedConnectors[p.connectorId] = true
      })
      var available = presets.filter(function (p) {
        if (addedPresets[p.id]) return false
        return !(p.connectorId !== 'manual' && addedConnectors[p.connectorId])
      })

      var presetBlock = available.length
        ? h('div', null,
            h('h3', { className: 'section-title', style: { marginTop: '20px' } }, '内置平台'),
            h('div', { className: 'grid preset-grid' }, available.map(function (p) {
              return h('div', { className: 'preset-card', key: p.id },
                h('div', { className: 'preset-main' }, freeAvatar(p.label),
                  h('div', { className: 'preset-text' }, h('h3', null, p.label), h('div', { className: 'meta' }, p.note || ''))),
                h('div', { className: 'preset-actions' },
                  h('button', { type: 'button', className: 'ghost tiny', disabled: busy, onClick: function () { addPreset(p, false) } }, '添加'),
                  p.connectorId !== 'manual' ? h('button', { type: 'button', className: 'tiny', disabled: busy, onClick: function () { addPreset(p, true) } }, '添加并连接') : null))
            })))
        : null

      var helpBlock = h('div', { className: 'alert calm', style: { marginTop: '18px', alignItems: 'flex-start' } },
        h('span', { className: 'grow', style: { lineHeight: 1.75 } },
          h('b', null, '参数怎么填'),
          h('span', { className: 'desc', style: { display: 'block', marginTop: '2px', whiteSpace: 'pre-line' } }, FREE_HELP)))

      if (!list.length) {
        return h('div', null, presetBlock, helpBlock,
          formOpen
            ? h(FreeManualForm, { busy: busy, onCancel: onToggleForm, onSave: saveManual })
            : h('div', { style: { marginTop: '14px' } },
                h('button', { type: 'button', onClick: onToggleForm },
                  '手动添加一个不在列表里的平台')))
      }

      function isConnected(p) { return Boolean(p && p.connected) }
      var connected = list.filter(isConnected)

      // 汇总只看「现在能用多少」，并按单位分开算：积分和 token 相加是无意义的数字
      var totals = {}
      freeDedupe(allAccounts).forEach(function (a) {
        var unit = (a && a.quota && a.quota.unit) || 'credit'
        var value = freeRemaining(a)
        if (!isFinite(value)) return
        totals[unit] = (totals[unit] || 0) + value
      })
      var units = Object.keys(totals)
      var totalLabel = units.length === 0
        ? '0'
        : units.length === 1
          ? freeInt(totals[units[0]])
          : units.map(function (u) { return freeInt(totals[u]) + ' ' + (FREE_UNIT[u] || '积分') }).join(' · ')

      var today = freeDayKey()
      var checkable = allAccounts.filter(function (a) {
        var owner = null
        list.forEach(function (p) { if (p.id === a.platformId) owner = p })
        return owner ? owner.canCheckin !== false : false
      })
      var checkedToday = checkable.filter(function (a) { return a.lastCheckinAt && freeDayKey(a.lastCheckinAt) === today }).length

      var cards = list.map(function (platform) {
        var isOn = isConnected(platform)
        var mine = allAccounts.filter(function (a) { return a.platformId === platform.id })
        var quota = freeAggregate(freeDedupe(mine))
        var name = platform.label || platform.connectorId || '—'
        var unitLabel = FREE_UNIT[(quota && quota.unit) || 'credit'] || '积分'
        var dot = h('span', { title: isOn ? '已连接' : '未连接', style: { display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', marginLeft: '7px', verticalAlign: 'middle', background: isOn ? 'var(--accent)' : 'var(--faint)' } })
        // 自动连接走的是平台未公开的接口，标出来免得用户以为是官方支持
        var beta = platform.connectorId && platform.connectorId !== 'manual'
          ? h('span', { className: 'badge', style: { marginLeft: '7px' }, title: '自动连接使用平台未公开接口，可能随平台升级失效' }, '实验性')
          : null
        var isPending = Boolean(pending) && pending.platformId === platform.id
        var meta = isOn
          ? mine.length + ' 个账号'
          : isPending
            ? pending.local ? '正在读本机客户端里的登录态…' : '等待授权… 已 ' + Math.round((pending.elapsedMs || 0) / 1000) + ' 秒'
            : '尚未连接'

        var body
        if (isOn) {
          var when = (quota && quota.window) === 'month' ? '本月' : '今日'
          var hasLimit = Boolean(quota && quota.hasLimit)
          var pct = hasLimit ? Math.min(100, Math.round((quota.used / quota.limit) * 100)) : 0
          var fillClass = pct >= 100 ? ' empty' : pct >= 80 ? ' warn' : ''
          var quotaText = !quota ? '—' : hasLimit
            ? when + '已用 ' + freeInt(quota.used) + '/' + freeInt(quota.limit) + ' ' + unitLabel
            : '剩余 ' + freeInt(quota.remaining) + ' ' + unitLabel
          var resetText = freeRelative(freeResetAt(quota))
          var cycle = Number(quota && quota.cycleRemaining)
          var capacity = Number(quota && quota.capacity)
          var hasCycle = isFinite(cycle)
          var cycleLine = !hasCycle ? null : cycle <= 0
            ? h('div', { className: 'hint', style: { color: 'var(--danger)' } }, '本周期已用满，' + resetText + '重置')
            : h('div', { className: 'hint' }, isFinite(capacity) && capacity > 0
                ? '本周期还剩 ' + freeInt(cycle) + '/' + freeInt(capacity) + ' ' + unitLabel
                : '本周期还剩 ' + freeInt(cycle) + ' ' + unitLabel)
          var capacityLine = hasCycle && isFinite(capacity) && capacity > 0 && capacity !== cycle
            ? h('div', { className: 'hint' }, '套餐容量 ' + freeInt(capacity) + ' ' + unitLabel)
            : null
          var bonus = Number(quota && quota.bonusTokens)
          var bonusLine = isFinite(bonus) && bonus > 0
            ? h('div', { className: 'hint' }, '另有赠量 ' + freeInt(bonus) + ' ' + unitLabel + '（按次消耗，不计入本周期）')
            : null
          body = h('div', null,
            h('div', { className: 'quota', style: { marginTop: '12px' } },
              hasLimit ? h('div', { className: 'quota-track' },
                h('div', { className: 'quota-fill' + fillClass, style: { width: pct + '%' } })) : null,
              h('span', { className: 'quota-text' }, quotaText)),
            cycleLine, capacityLine, bonusLine,
            hasCycle ? null : h('div', { className: 'hint' }, '下次重置：' + resetText))
        } else if (isPending) {
          body = h('div', null,
            h('div', { className: 'hint' }, pending.local
              ? 'ZCode 额度就在本机客户端里，正在读取…读到就会自动出现在卡片上。'
              : '已打开授权页。在浏览器里登录，如果弹出「打开 WorkBuddy」，先点取消、留在网页上，直到页面显示授权成功。'),
            pending.reason ? h('div', { className: 'hint', style: { color: 'var(--faint)' } }, '最近状态：' + pending.reason) : null)
        } else {
          body = h('div', { className: 'hint' }, '连接后自动读取模型目录、剩余积分与重置时间。')
        }

        var del = h('button', { type: 'button', className: 'ghost danger', disabled: busy, title: '删除平台（账号与额度流水一起删）', onClick: function () { deletePlatform(platform.id, name) } }, '删除')
        var accountsToggle = h('button', { type: 'button', className: accountsFor === platform.id ? 'primary' : 'ghost', disabled: busy, title: '查看这个平台的账号与额度', onClick: function () { setAccountsFor(accountsFor === platform.id ? null : platform.id) } }, '账号')
        var actions = isOn
          ? [platform.canCheckin !== false ? h('button', { type: 'button', className: 'ghost', disabled: busy, onClick: function () { checkin(platform) } }, '签到') : null,
             accountsToggle,
             h('button', { type: 'button', className: 'ghost', disabled: busy, title: '有连接器的平台去平台拉一次余额', onClick: function () { refreshPlatform(platform.id) } }, '刷新'),
             h('button', { type: 'button', className: 'ghost', disabled: busy, title: '诊断信息复制到剪贴板，发给开发者定位', onClick: function () { diagnosePlatform(platform.id) } }, '诊断'),
             del]
          : isPending
            ? [h('button', { type: 'button', className: 'ghost', disabled: busy, onClick: reopenAuth }, '重新打开授权页'),
               h('button', { type: 'button', className: 'ghost', disabled: busy, onClick: cancelConnect }, '取消'),
               del]
            : [h('span', { className: 'badge' }, '尚未连接'),
               h('button', { type: 'button', className: 'ghost', disabled: busy, onClick: function () { connectPlatform(platform.id) } }, '连接'),
               del]

        return h('div', { className: 'card', key: platform.id || platform.connectorId },
          h('div', { className: 'card-head' },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 } },
              freeAvatar(name),
              h('div', { style: { minWidth: 0 } },
                h('h3', { style: { display: 'flex', alignItems: 'center' } }, name, dot, beta),
                h('div', { className: 'meta' }, meta)))),
          body,
          accountsFor === platform.id
            ? h('div', { className: 'prov-detail', style: { marginTop: '10px' } },
                mine.length === 0
                  ? h('div', { className: 'hint' }, '这个平台还没有账号。')
                  : mine.map(function (a) {
                      var aq = a && a.quota
                      return h('div', { key: a.id, className: 'keyrow' },
                        h('span', null, (a && a.label) || '账号'),
                        h('span', { className: 'dim' }, aq
                          ? aq.hasLimit
                            ? freeInt(aq.used) + '/' + freeInt(aq.limit) + ' ' + (FREE_UNIT[aq.unit] || '积分')
                            : '剩余 ' + freeInt(freeRemaining(a))
                          : '—'),
                        h('span', { className: 'grow' }),
                        h('button', {
                          type: 'button', className: 'ghost danger tiny', disabled: busy,
                          title: '删除这个账号？它的额度流水会一起删掉。',
                          onClick: function () { if (window.confirm('删除这个账号？它的额度流水会一起删掉。')) deleteAccount(a.id) },
                        }, '删除'))
                    }))
            : null,
          h('div', { className: 'card-actions', style: { marginTop: '12px' } }, actions))
      })

      return h('div', null,
        h('div', { className: 'stats' },
          freeStatIcon('已连接平台', connected.length, '个', 'servers', 'tint-muted'),
          freeStatIcon('账号', allAccounts.length, '个', 'layers', 'tint-accent'),
          freeStatIcon('剩余额度', totalLabel, '', 'wallet', 'tint-muted'),
          freeStatIcon('今日已签', checkedToday + '/' + checkable.length, '', 'receipt', 'tint-warn')),
        h('div', { className: 'note-card', style: { marginBottom: '10px' } },
          h('b', null, '平台积分只能看，不能经网关消耗'),
          h('span', {
            className: 'desc',
            style: { display: 'block', marginTop: '2px' },
            title: '各平台对第三方调用检测严格（反代/客户端识别），为避免账号风控，「把平台额度接入网关代发对话」已暂停开发；要在客户端用，请去平台自己的入口。',
          }, '要看额度就点「连接」；要用就在平台自己的客户端用。')),
        h('div', { className: 'toolbar', style: { margin: '0 0 8px' } },
          h('span', { className: 'hint', style: { margin: 0 } }, '额度是平台给的总量，用完自己更新；想自动读就点「连接」。'),
          h('span', { className: 'grow' }),
          h('button', { type: 'button', className: 'ghost tiny', disabled: busy, onClick: onToggleForm }, '手动添加')),
        h('div', { className: 'grid', style: { gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))' } }, cards),
        formOpen ? h(FreeManualForm, { busy: busy, onCancel: onToggleForm, onSave: saveManual }) : null,
        presetBlock,
        helpBlock)
    }

    // ── 整页 ──────────────────────────────────────────────────────

    // 接入免费模型开关：写 settings.dshFreeModels，「接入」页的模型列表按它过滤
    // （daemon 侧 applyDshSettings 落库；裸名只路由付费池，所以免费模型以 free/ 前缀接入）。
    function FreeDshSwitch(props) {
      var env = props || {}
      var settings = (env.state && env.state.settings) || {}
      var on = settings.dshFreeModels === true
      var busyPair = React.useState(false)
      var busy = busyPair[0]
      var setBusy = busyPair[1]
      var errPair = React.useState('')
      var err = errPair[0]
      var setErr = errPair[1]

      function toggle(next) {
        if (busy) return
        setBusy(true)
        setErr('')
        writeOp('PATCH', '/api/settings', { dshFreeModels: next }).then(function (r) {
          setBusy(false)
          if (r && r.ok) {
            if (typeof env.reload === 'function') env.reload()
          } else {
            setErr('保存失败：' + String((r && r.error) || '未知错误'))
          }
        })
      }

      return h(
        'div',
        { className: 'card free-dsh-card' },
        h(
          'label',
          { className: 'switch', title: on ? '点击关闭：接入页不再列出免费池模型' : '点击打开：免费池模型以 free/ 前缀出现在接入页' },
          h('input', {
            type: 'checkbox',
            checked: on,
            disabled: busy,
            onChange: function () {
              toggle(!on)
            },
          }),
          h('span', { className: 'switch-track' }, h('span', { className: 'switch-knob' })),
          h(
            'span',
            { className: 'switch-text' },
            h('b', null, '接入免费模型'),
            h(
              'span',
              {
                title: '开：免费池模型以 free/模型名 出现在「接入」页，写进 DSH 后调用强制走免费通道；关：接入页只列付费模型。免费池与付费池在 daemon 侧分开路由。',
              },
              '开：接入页多出 free/模型名；关：只列付费模型。',
            ),
          ),
        ),
        err ? h('p', { className: 'msg-line is-err', role: 'alert' }, err) : null,
      )
    }

    /** 免费页：池子状态 + 一行一个模型；平台积分（账号/签到）收进折叠区，需要时才展开。 */
    function FreeView(props) {
      var env = freeEnv(props)
      var pool = env.state.freePool || {}
      var relay = Array.isArray(pool.relay) ? pool.relay : []
      var platforms = Array.isArray(pool.platforms) ? pool.platforms : []
      var accounts = Array.isArray(pool.accounts) ? pool.accounts : []
      var presets = (env.state.catalog && Array.isArray(env.state.catalog.platforms) && env.state.catalog.platforms) || []
      var msgPair = React.useState(null)
      var msg = msgPair[0]
      var setMsg = msgPair[1]
      var formPair = React.useState(false)
      var formOpen = formPair[0]
      var setFormOpen = formPair[1]

      // 与列表同口径：服务端给了 gate 就用它的，没给就在本地判一次
      var usable = 0
      var blocked = 0
      relay.forEach(function (offer) {
        var judged = freeJudge(offer, offer.score || null)
        var gate = Object.prototype.hasOwnProperty.call(offer, 'gate') ? offer.gate : judged.gate
        if (gate) blocked += 1
        else usable += 1
      })

      var poolText = relay.length
        ? '免费池 ' + relay.length + ' 个模型：' + usable + ' 个现在能用' + (blocked ? '，' + blocked + ' 个有原因不能用' : '') + '。'
        : '免费池独立于付费比价与自动选站；空表示还没有实际价为 0 的供给。'

      return h('section', { className: 'view' },
        h('div', { className: 'view-head' },
          h('div', null,
            h('h2', null, '免费'),
            h('p', { className: 'desc' }, poolText)),
          h('div', { className: 'view-actions' }, h('button', { className: 'ghost', onClick: env.reload }, '刷新'))),
        h('div', { className: 'stats free-stats' },
          h(StatCard, { k: '可用', v: usable, unit: '个' }),
          h(StatCard, { k: '不可用', v: blocked, unit: '个' }),
          h(StatCard, { k: '平台积分', v: platforms.length, unit: '平台' }),
          h(StatCard, { k: '账号', v: accounts.length, unit: '个' })),
        h(FreeDshSwitch, { state: env.state, api: env.api, reload: env.reload }),
        msg
          ? h('p', { className: 'msg-line ' + (msg.kind === 'err' ? 'is-err' : 'is-ok'), role: msg.kind === 'err' ? 'alert' : 'status' }, msg.text)
          : null,
        h('h3', { className: 'section-title' }, '免费模型'),
        h(FreeRelayPane, {
          relay: relay,
          providers: env.state.providers || [],
          notify: setMsg,
          reload: env.reload,
          onGoTab: props.onGoTab,
        }),
        platforms.length || accounts.length
          ? h('details', { className: 'free-platforms' },
              h('summary', null, '平台积分 · ' + platforms.length + ' 个平台 / ' + accounts.length + ' 个账号（点开管理）'),
              h(FreePlatformPane, {
                platforms: platforms,
                accounts: accounts,
                presets: presets,
                formOpen: formOpen,
                onToggleForm: function () { setFormOpen(!formOpen) },
                pending: null,
                notify: setMsg,
                reload: env.reload,
              }))
          : null,
      )
    }

    // ── part: 30-gateway.js ──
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

    // ── part: 40-benchmark.js ──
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

    // ── part: 50-pricing.js ──
// ── 价格小件（比价页已并入智能决策页，这里只留共用部分）───────────────
// 2026-12-06：用户去掉独立「比价」业务，跨站对比并入「智能决策」页。
// 本片段保留决策页/探针页/免费页仍在用的换算、分组胶囊与「忽略模型」弹窗；
// 页面级组件（PricesView / 12 列宽表 / 行内改价）随页面一起删除。

function pricingFx(settings) {
  var s = settings || {}
  var fromFx = Number(s.fx && s.fx.rates ? s.fx.rates.CNY : null)
  if (isFinite(fromFx) && fromFx > 0) return fromFx
  var legacy = Number(s.fxUsdCny)
  return isFinite(legacy) && legacy > 0 ? legacy : 7.2
}

function pricingShowUsd(settings) {
  return Boolean(settings && settings.displayCurrency === 'USD')
}

function pricingSym(settings) {
  return pricingShowUsd(settings) ? '$' : '¥'
}

/** 与网页版 money() 同口径：≥100 取整、≥1 两位、其余三位。 */
function pricingMoney(value) {
  if (value === null || value === undefined || !isFinite(value)) return '—'
  var n = Number(value)
  if (n >= 100) return n.toFixed(0)
  if (n >= 1) return n.toFixed(2)
  return n.toFixed(3)
}

function pricingPriceText(cny, settings) {
  if (cny === null || cny === undefined || !isFinite(cny)) return '—'
  var v = pricingShowUsd(settings) ? Number(cny) / pricingFx(settings) : Number(cny)
  return pricingSym(settings) + pricingMoney(v)
}

/** 「站点 × 分组」→ 胶囊色。网页版还叠了厂商色，插件没有 vendorChipClass，
 *  只保留能自证的「整组免费」判定，其余走中性 badge。 */
function pricingGroupFreeMap(offers) {
  var map = {}
  ;(offers || []).forEach(function (offer) {
    var key = String(offer.providerId) + '\u0000' + String(offer.group || '')
    var free =
      offer.pricingMode === 'manual'
        ? Number(offer.inPrice) === 0 && Number(offer.outPrice) === 0
        : Number(offer.ratio) === 0
    if (map[key] === undefined) map[key] = free
    else map[key] = map[key] && free
  })
  return map
}

function pricingGroupChipClass(freeMap, providerId, group) {
  var key = String(providerId) + '\u0000' + String(group || '')
  return freeMap[key] ? 'vchip-free' : ''
}


var PRICING_VENDOR_LABEL = {
  gpt: 'OpenAI', o1: 'OpenAI', o3: 'OpenAI', o4: 'OpenAI', codex: 'OpenAI',
  claude: 'Anthropic', gemini: 'Gemini', grok: 'Grok', llama: 'Llama', mistral: 'Mistral',
  deepseek: 'DeepSeek', glm: '智谱 GLM', chatglm: '智谱 GLM', qwen: '通义千问',
  kimi: 'Moonshot', moonshot: 'Moonshot', doubao: '豆包', hunyuan: '腾讯混元',
  ernie: '文心一言', minimax: 'MiniMax', abab: 'MiniMax', spark: '讯飞星火', yi: '零一万物',
}

function pricingVendorOf(name) {
  var prefix = String(name || '').toLowerCase().split(/[-_./:]/)[0]
  return prefix || '其它'
}

function pricingVendorLabel(prefix) {
  return PRICING_VENDOR_LABEL[prefix] || prefix
}

/** 出现过的模型名 + 覆盖站点数（含已被忽略的） */
function pricingKnownModels(state) {
  var counts = new Map()
  var index = Array.isArray(state.modelIndex) ? state.modelIndex : []
  index.forEach(function (row) {
    if (row && row.name) counts.set(String(row.name), Number(row.sites) || 0)
  })
  var unpriced = Array.isArray(state.unpriced) ? state.unpriced : []
  unpriced.forEach(function (offer) {
    var key = String((offer && (offer.modelKey || offer.upstreamName)) || '').trim()
    if (key && !counts.has(key)) counts.set(key, 1)
  })
  var ignored = panelIgnoreList(state.settings)
  ignored.forEach(function (key) {
    var name = String(key || '').trim()
    if (name && !counts.has(name)) counts.set(name, 0)
  })
  return Array.from(counts.entries()).sort(function (a, b) {
    return String(a[0]).localeCompare(String(b[0]))
  })
}

/** 按厂牌分组；组内按名字，组间按模型数降序 */
function pricingGroupModels(rows, ignoredNames) {
  var ignored = new Set(ignoredNames || [])
  var groups = new Map()
  rows.forEach(function (pair) {
    var key = pricingVendorOf(pair[0])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(pair)
  })
  return Array.from(groups.entries())
    .map(function (entry) {
      var items = entry[1]
      return {
        key: entry[0],
        label: pricingVendorLabel(entry[0]),
        items: items,
        ignoredCount: items.filter(function (pair) {
          return ignored.has(pair[0])
        }).length,
      }
    })
    .sort(function (a, b) {
      return b.items.length - a.items.length || String(a.label).localeCompare(String(b.label))
    })
}


function IgnoredModelsModal(props) {
  var raw = props.state || {}
  var state = raw && raw.state && typeof raw.state === 'object' ? raw.state : raw
  var api = props.api || {}
  var settings = state.settings || {}
  var ignored = panelIgnoreList(settings).filter(Boolean).map(String)

  var known = React.useMemo(
    function () {
      return pricingKnownModels(state)
    },
    [state],
  )

  var searchPair = React.useState('')
  var search = searchPair[0]
  var setSearch = searchPair[1]
  var foldedPair = React.useState({})
  var folded = foldedPair[0]
  var setFolded = foldedPair[1]
  var initialChecked = {}
  ignored.forEach(function (name) {
    initialChecked[name] = true
  })
  var checkedPair = React.useState(initialChecked)
  var checked = checkedPair[0]
  var setChecked = checkedPair[1]
  var savingPair = React.useState(false)
  var saving = savingPair[0]
  var setSaving = savingPair[1]
  var errorPair = React.useState('')
  var error = errorPair[0]
  var setError = errorPair[1]

  var groups = React.useMemo(
    function () {
      var query = String(search || '').trim().toLowerCase()
      var rows = query
        ? known.filter(function (pair) {
            return String(pair[0]).toLowerCase().indexOf(query) >= 0
          })
        : known
      return pricingGroupModels(rows, ignored)
    },
    [known, search, ignored.join('\u0000')],
  )

  var totalShown = groups.reduce(function (sum, group) {
    return sum + group.items.length
  }, 0)
  var checkedNames = Object.keys(checked).filter(function (name) {
    return !!checked[name]
  })

  function toggleOne(name) {
    var next = Object.assign({}, checked)
    next[name] = !checked[name]
    setChecked(next)
  }

  function toggleGroup(group) {
    var all = group.items.every(function (pair) {
      return !!checked[pair[0]]
    })
    var next = Object.assign({}, checked)
    group.items.forEach(function (pair) {
      next[pair[0]] = !all
    })
    setChecked(next)
  }

  function toggleFold(key) {
    var next = Object.assign({}, folded)
    if (next[key]) delete next[key]
    else next[key] = true
    setFolded(next)
  }

  function save() {
    setSaving(true)
    setError('')
    writeOp('PATCH', '/api/settings', panelIgnorePayload(settings, checkedNames.slice())).then(function (res) {
      setSaving(false)
      if (!res || !res.ok) {
        setError((res && res.error) || '保存失败')
        return
      }
      if (typeof api.reload === 'function') api.reload()
      if (typeof props.onClose === 'function') props.onClose()
    })
  }

  var groupNodes = groups.map(function (group) {
    var allChecked = group.items.every(function (pair) {
      return !!checked[pair[0]]
    })
    var isFolded = !!folded[group.key]
    return h(
      'div',
      { className: 'ig-group', key: group.key },
      h(
        'div',
        { className: 'ig-row ig-group-head' },
        h(
          'button',
          {
            type: 'button',
            className: 'ig-caret' + (isFolded ? ' is-collapsed' : ''),
            title: isFolded ? '展开' : '折叠',
            onClick: function () {
              toggleFold(group.key)
            },
          },
          isFolded ? '▸' : '▾',
        ),
        h('input', {
          type: 'checkbox',
          checked: allChecked,
          title: '整组勾选',
          onChange: function () {
            toggleGroup(group)
          },
        }),
        h('span', { className: 'ig-vendor' }, group.label),
        h(
          'span',
          { className: 'hint' },
          group.items.length + ' 个模型 · 已忽略 ' + group.ignoredCount,
        ),
      ),
      isFolded
        ? null
        : h(
            'div',
            { className: 'ig-children' },
            group.items.map(function (pair) {
              return h(
                'label',
                { className: 'ig-row ig-child', key: pair[0] },
                h('input', {
                  type: 'checkbox',
                  checked: !!checked[pair[0]],
                  onChange: function () {
                    toggleOne(pair[0])
                  },
                }),
                h('span', { className: 'mono' }, pair[0]),
                h(
                  'span',
                  { className: 'hint' },
                  pair[1] > 0 ? pair[1] + ' 个站' : '已不在榜单里',
                ),
              )
            }),
          ),
    )
  })

  return h(
    'div',
    { className: 'modal' },
    h('div', {
      className: 'modal-backdrop',
      onClick: function () {
        if (typeof props.onClose === 'function') props.onClose()
      },
    }),
    h(
      'div',
      { className: 'modal-panel', style: { width: 'min(760px, calc(100vw - 40px))' } },
      h(
        'div',
        { className: 'modal-head' },
        h('h3', null, '忽略模型（本面板）'),
        h(
          'button',
          {
            type: 'button',
            className: 'ghost',
            onClick: function () {
              if (typeof props.onClose === 'function') props.onClose()
            },
          },
          '关闭',
        ),
      ),
      h(
        'div',
        { className: 'modal-body' },
        h(
          'p',
          { className: 'hint' },
          '勾上的模型在本面板里不再显示（智能决策与自动 DSH 共用这份名单）；点厂牌可整组勾选，随时取消。',
        ),
        h(
          'p',
          { className: 'hint' },
          '这份名单只属于 DSH 面板：网关仍按网页版的忽略名单路由，网页端显示也不受影响。',
        ),
        h(
          'div',
          { className: 'toolbar' },
          h('input', {
            className: 'search',
            type: 'search',
            placeholder: '搜索模型名…',
            value: search,
            onChange: function (event) {
              setSearch(event.target.value)
            },
          }),
          h(
            'span',
            { className: 'hint', style: { margin: 0 } },
            totalShown + ' / ' + known.length + ' 个模型',
          ),
          h('span', { className: 'grow' }),
          h('span', { className: 'hint', style: { margin: 0 } }, '已忽略 ' + checkedNames.length + ' 个'),
        ),
        groups.length
          ? h('div', { className: 'ig-list' }, groupNodes)
          : h('p', { className: 'hint' }, '没有匹配的模型。'),
        error ? h('p', { className: 'alert danger' }, error) : null,
        h(
          'div',
          { className: 'toolbar', style: { marginTop: '12px' } },
          h('span', { className: 'grow' }),
          h(
            'button',
            {
              type: 'button',
              className: 'ghost',
              onClick: function () {
                if (typeof props.onClose === 'function') props.onClose()
              },
            },
            '取消',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'primary',
              disabled: !!saving,
              title: '保存忽略名单（PATCH /api/settings）',
              onClick: save,
            },
            saving ? '保存中…' : '保存',
          ),
        ),
      ),
    ),
  )
}

    // ── part: 60-decision.js ──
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

    // ── part: 70-probes.js ──
// ── 探针页（2026-12-05 改版）：只读列表 + 手动触发 ──────────────────
// 一行一个供给：模型 / 站 / 状态 / 最近探测 / 结果摘要；点开看判定依据。
// 两个动作都会真发上游请求（每模型 5 个），所以触发前要二次确认。
// 检测口径（自动间隔 / 评分有效期 / 首字上限）收进折叠区，走 PATCH /api/settings。

var PROBES_STATUS = {
  healthy: { label: '健康', cls: 'ok' },
  degraded: { label: '结果可疑', cls: 'warn' },
  unstable: { label: '不稳定', cls: 'danger' },
  inconclusive: { label: '证据不足', cls: '' },
  stale: { label: '评分过期', cls: 'warn' },
  unknown: { label: '未探测', cls: '' },
}

var PROBES_CONFIDENCE = {
  high: '置信度高',
  medium: '置信度中',
  low: '置信度低（样本少）',
}

var PROBES_INTERVALS = [
  [0, '关闭'],
  [30, '30 分钟'],
  [60, '1 小时'],
  [180, '3 小时'],
  [360, '6 小时'],
]

function probesStatus(status) {
  return PROBES_STATUS[status || 'unknown'] || PROBES_STATUS.unknown
}

function probesBlockedLabel(blocked) {
  if (typeof decisionBlockedLabel === 'function') return decisionBlockedLabel(blocked)
  var labels = { quota: '额度不足', budget: '单次预算超限', 'rate-limit': '限流中', 'model-missing': '模型不可用' }
  return ((blocked && labels[blocked.kind]) || '暂时不可用') + ' · 冷却中'
}

function probesChip(freeMap, providerId, group) {
  if (typeof pricingGroupChipClass === 'function') return pricingGroupChipClass(freeMap, providerId, group)
  return ''
}

function probesPct(value) {
  if (value === null || value === undefined || !isFinite(value)) return '—'
  return Math.round(Number(value) * 100) + '%'
}

function probesFixed(value) {
  if (value === null || value === undefined || !isFinite(value)) return '—'
  return Number(value).toFixed(2)
}

function probesRelTime(iso) {
  if (!iso) return '—'
  var stamp = new Date(iso).getTime()
  if (!isFinite(stamp)) return '—'
  var diff = Date.now() - stamp
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前'
  if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前'
  return Math.floor(diff / 86400000) + ' 天前'
}

function probesConfidence(level) {
  return PROBES_CONFIDENCE[level] || PROBES_CONFIDENCE.low
}

/** 展开行：把「质量怎么算的」和「为什么判它可疑」摊开给人看。 */
function probesDetail(score) {
  if (!score || !score.samples) {
    return h('div', { className: 'detail-grid' }, h('div', { className: 'detail-line dim' }, '还没探测过，点右侧「探测」跑一次。'))
  }
  var probe = score.lastProbe || {}
  var reasons = []
  if (probe.fingerprintOk === false) reasons.push('指纹不符：要求精确输出固定内容，返回的不是——模型可能被掉包')
  if (probe.truncated === true) reasons.push('输出被截断：要求数到 120 没数完，上游压低了 max_tokens')
  if (probe.billingInflated === true) reasons.push('用量虚报：返回的 prompt_tokens 远超实际请求规模')
  if (score.availability !== null && score.availability !== undefined && score.availability < 0.8) {
    reasons.push('可用率过低（' + probesPct(score.availability) + '）')
  }
  if (score.stale) reasons.push('评分已过期：超过有效期没重新探测')

  var evidenceLine =
    '（探针 ' +
    (score.samples || 0) +
    ' + 真实调用 ' +
    (score.trafficSamples || 0) +
    '）· 最近一次 ' +
    probesRelTime(score.evidenceAt) +
    ' · 置信度 ' +
    probesConfidence(score.confidence)

  return h(
    'div',
    { className: 'detail-grid' },
    h(
      'div',
      null,
      h('div', { className: 'detail-title' }, '质量怎么算出来的'),
      h(
        'div',
        { className: 'detail-line' },
        '可用率 ',
        h('b', null, probesPct(score.availability)),
        h('span', { className: 'dim' }, '= 探针 ' + (score.samples || 0) + ' 次 + 真实流量 ' + (score.trafficSamples || 0) + ' 次的成功率'),
      ),
      h(
        'div',
        { className: 'detail-line' },
        '完整性 ',
        h('b', null, probesFixed(score.integrity)),
        h(
          'span',
          { className: 'dim' },
          '= 指纹 ' +
            probesPct(score.fingerprintRate) +
            '×0.5 + 未截断 ' +
            probesPct(score.truncationRate) +
            '×0.3 + 计费正常 ' +
            probesPct(score.billingRate) +
            '×0.2',
        ),
      ),
      h(
        'div',
        { className: 'detail-line dim' },
        '通过率按 (通过+1)/(样本+1) 平滑：样本少时一次异常只轻微降权，判「结果可疑」另有更严的原始证据规则',
      ),
      score.realQualitySamples
        ? h(
            'div',
            { className: 'detail-line' },
            '真实响应抽样 ',
            h('b', null, score.realQualitySamples),
            ' 次',
            h(
              'span',
              { className: 'dim' },
              '异常 ' + (score.realBadRate === null || score.realBadRate === undefined ? '样本不足，暂不判定' : probesPct(score.realBadRate) + '（空回答 / 计费虚报）'),
            ),
          )
        : null,
      h(
        'div',
        { className: 'detail-line' },
        '质量 ',
        h('b', null, probesFixed(score.quality)),
        h('span', { className: 'dim' }, '= 可用率 × 完整性，低于 0.8 就不参与路由'),
      ),
      h(
        'div',
        { className: 'detail-line' },
        '证据 ',
        h('b', null, (score.samples || 0) + (score.trafficSamples || 0)),
        ' 个样本',
        h('span', { className: 'dim' }, evidenceLine),
      ),
    ),
    h(
      'div',
      null,
      h('div', { className: 'detail-title' }, '最近一次探测的证据'),
      reasons.length
        ? reasons.map(function (reason, index) {
            return h('div', { key: 'r' + index, className: 'detail-line danger' }, '· ' + reason)
          })
        : h('div', { className: 'detail-line dim' }, '各项正常'),
      probe.fingerprintRaw ? h('div', { className: 'detail-line mono dim' }, '实际返回：' + probe.fingerprintRaw) : null,
      probe.truncationDetail ? h('div', { className: 'detail-line mono dim' }, probe.truncationDetail) : null,
      probe.cacheDetail ? h('div', { className: 'detail-line mono dim' }, '缓存：' + probe.cacheDetail) : null,
      probe.identityClaim
        ? h(
            'div',
            { className: 'detail-line dim' },
            '模型自述：',
            h('b', null, probe.identityClaim),
            '（仅供参考——模型经常认错自己，不能当作掉包证据）',
          )
        : null,
      probe.error ? h('div', { className: 'detail-line danger' }, '错误：' + probe.error) : null,
    ),
  )
}

/** 列表排序：不健康 / 过期的先出来，健康的沉底；同组按名字。 */
function probesRank(score) {
  var status = (score && score.status) || 'unknown'
  if (status === 'unstable') return 0
  if (status === 'degraded') return 1
  if (status === 'stale') return 2
  if (status === 'inconclusive') return 3
  if (status === 'unknown') return 4
  return 5
}

/** 一行结果摘要：好话不重复说，只把「哪里不对」和关键数字摆出来。 */
function probesSummaryText(score) {
  if (!score || !score.samples) return '还没探测过'
  if (score.blocked) return probesBlockedLabel(score.blocked)
  var parts = []
  parts.push('可用 ' + probesPct(score.availability))
  parts.push('指纹 ' + probesPct(score.fingerprintRate))
  if (score.truncationRate !== null && score.truncationRate !== undefined && score.truncationRate < 1) parts.push('截断 ' + probesPct(score.truncationRate))
  if (score.billingRate !== null && score.billingRate !== undefined && score.billingRate < 1) parts.push('计费 ' + probesPct(score.billingRate))
  if (score.ttftMs) parts.push('首字 ' + score.ttftMs + 'ms')
  return parts.join(' · ')
}

/**
 * 一行一个供给：模型 / 站 / 状态 / 最近探测 / 结果摘要。
 * 只读列表，唯一的动作是「探测」——它是这一页唯一会花钱的操作，所以要确认。
 */
function probesListRows(offers, nameMap, freeMap, ctx) {
  var rows = []
  var ordered = offers.slice().sort(function (a, b) {
    var sa = ctx.scores[a.id] || null
    var sb = ctx.scores[b.id] || null
    var ra = probesRank(sa)
    var rb = probesRank(sb)
    if (ra !== rb) return ra - rb
    return String(a.upstreamName || '').localeCompare(String(b.upstreamName || ''))
  })
  ordered.forEach(function (offer) {
    var score = ctx.scores[offer.id] || null
    var status = probesStatus(score && score.status)
    var hasDetail = Boolean(score && score.samples > 0)
    var isOpen = Boolean(ctx.expanded[offer.id])
    var busy = ctx.busyOffer === offer.id
    var lastProbe = score && score.lastProbeAt ? probesRelTime(score.lastProbeAt) : '—'
    var lastEvidence = score && score.evidenceAt ? probesRelTime(score.evidenceAt) : '—'
    var summary = probesSummaryText(score)
    rows.push(
      h('div', {
        key: offer.id,
        className: 'probe-row' + (isOpen ? ' is-open' : '') + (hasDetail ? ' is-clickable' : ''),
        onClick: hasDetail ? function () { ctx.toggleDetail(offer.id) } : undefined,
        title: hasDetail ? '点一下看这个供给的判定依据' : '',
      },
        h('span', { className: 'probe-row-main' },
          h('b', { className: 'mono' }, offer.upstreamName || '—'),
          offer.group ? h('span', { className: 'badge ' + probesChip(freeMap, offer.providerId, offer.group), title: groupChipTitle(offer, '') }, groupLabelOf(offer, '')) : null),
        h('span', { className: 'probe-row-site' }, nameMap[offer.providerId] || '—'),
        h('span', { className: 'probe-row-status' },
          score && score.blocked ? h(Badge, { tone: 'warn' }, probesBlockedLabel(score.blocked)) : h(Badge, { tone: status.cls }, status.label),
          score && score.confidence && score.confidence !== 'high'
            ? h('span', { className: 'probe-row-samples' }, (score.samples || 0) + (score.trafficSamples || 0) + ' 样本')
            : null),
        h('span', { className: 'probe-row-time', title: '最近证据：' + lastEvidence }, lastProbe),
        h('span', { className: 'probe-row-summary', title: summary }, summary),
        h('span', { className: 'grow' }),
        h('button', {
          type: 'button',
          className: 'ghost tiny',
          disabled: ctx.probingAll || busy,
          title: '给这个供给发 5 个真实请求（会产生上游调用）',
          onClick: function (event) {
            event.stopPropagation()
            ctx.runProbe(offer)
          },
        }, busy ? '探测中…' : '探测'),
      ),
    )
    if (hasDetail) {
      rows.push(
        h('div', { key: offer.id + ':detail', className: 'probe-detail', hidden: !isOpen }, probesDetail(score)),
      )
    }
  })
  return rows
}

function ProbesView(props) {
  var api = props.api || {}
  var state = pickState({ state: api.state }) || {}
  var settings = state.settings || {}
  var providers = Array.isArray(state.providers) ? state.providers : []
  var offers = Array.isArray(state.offers) ? state.offers : []
  var scores = state.scores || {}

  var expandedPair = React.useState({})
  var expanded = expandedPair[0]
  var setExpanded = expandedPair[1]
  var busyPair = React.useState('')
  var busyOffer = busyPair[0]
  var setBusyOffer = busyPair[1]
  var allPair = React.useState(false)
  var probingAll = allPair[0]
  var setProbingAll = allPair[1]
  var noticePair = React.useState(null)
  var notice = noticePair[0]
  var setNotice = noticePair[1]
  var draftPair = React.useState({})
  var draft = draftPair[0]
  var setDraft = draftPair[1]
  var savingPair = React.useState(false)
  var savingSettings = savingPair[0]
  var setSavingSettings = savingPair[1]
  // 数值输入的编辑缓冲：打字时只改这里，失焦 / 回车才落库（网页版是 change 事件，等于失焦才写）
  var editsPair = React.useState({})
  var edits = editsPair[0]
  var setEdits = editsPair[1]

  var nameMap = React.useMemo(
    function () {
      var map = {}
      providers.forEach(function (p) { map[p.id] = p.name || p.id })
      return map
    },
    [providers],
  )

  var freeMap = React.useMemo(
    function () {
      return typeof pricingGroupFreeMap === 'function' ? pricingGroupFreeMap(offers) : {}
    },
    [offers],
  )

  var counts = React.useMemo(
    function () {
      var out = { total: offers.length, healthy: 0, attention: 0, unknown: 0 }
      offers.forEach(function (offer) {
        var score = scores[offer.id]
        if (!score || !score.samples) out.unknown += 1
        else if (score.status === 'healthy') out.healthy += 1
        else out.attention += 1
      })
      return out
    },
    [offers, scores],
  )

  var toggleDetail = React.useCallback(function (offerId) {
    setExpanded(function (prev) {
      var next = Object.assign({}, prev)
      if (next[offerId]) delete next[offerId]
      else next[offerId] = true
      return next
    })
  }, [])

  function reloadNow() {
    if (!api.reload) return Promise.resolve()
    return Promise.resolve(api.reload()).catch(function () {})
  }

  function dropDraft(patch) {
    setDraft(function (prev) {
      var next = Object.assign({}, prev || {})
      Object.keys(patch).forEach(function (key) {
        delete next[key]
      })
      return next
    })
  }

  function saveSetting(patch, okText) {
    setDraft(function (prev) {
      return Object.assign({}, prev || {}, patch)
    })
    setSavingSettings(true)
    setNotice(null)
    writeOp('PATCH', '/api/settings', patch).then(function (res) {
      setSavingSettings(false)
      if (!res || !res.ok) {
        dropDraft(patch)
        setNotice({ tone: 'danger', text: (res && (res.error || res.message)) || '保存设置失败' })
        return
      }
      setNotice({ tone: 'ok', text: okText })
      reloadNow().then(function () {
        dropDraft(patch)
      })
    })
  }

  /** 每个模型 5 个真实请求：探测前必须说清代价。 */
  function runProbe(offer) {
    if (busyOffer || probingAll) return
    var name = (offer && offer.upstreamName) || '这个供给'
    if (!window.confirm('探测「' + name + '」会向该站点发 5 个真实请求（消耗少量 token）。继续？')) return
    setBusyOffer(offer.id)
    setNotice(null)
    writeOp('POST', '/api/probes/run', { offerId: offer.id, limit: 1 }).then(function (res) {
      setBusyOffer('')
      if (!res || !res.ok) {
        setNotice({ tone: 'danger', text: (res && (res.error || res.message)) || '探测失败' })
        return
      }
      var summary = res.summary || {}
      var text =
        summary.probed === undefined
          ? '探测完成，评分已更新'
          : '探测完成：看了 ' + summary.probed + ' 个供给' + (summary.failed ? '，' + summary.failed + ' 个失败' : '')
      setNotice({ tone: 'ok', text: text })
      reloadNow()
    })
  }

  function runAll() {
    if (probingAll || busyOffer) return
    if (!window.confirm('这会挑 5 个最缺证据的供给，每个发 5 个真实请求（产生上游调用与少量 token）。继续？')) return
    setProbingAll(true)
    setNotice(null)
    writeOp('POST', '/api/probes/run', { limit: 5 }).then(function (res) {
      setProbingAll(false)
      if (!res || !res.ok) {
        setNotice({ tone: 'danger', text: (res && (res.error || res.message)) || '探测失败' })
        return
      }
      var summary = res.summary || {}
      setNotice({
        tone: 'ok',
        text: summary.probed === undefined ? '探测完成，最多取了 5 个最缺证据的供给' : '探测完成：' + summary.probed + ' 个供给' + (summary.failed ? '，' + summary.failed + ' 个失败' : ''),
      })
      reloadNow()
    })
  }

  var interval = draft.probeIntervalMinutes === undefined ? Number(settings.probeIntervalMinutes) || 0 : Number(draft.probeIntervalMinutes)
  var savedMaxAge = draft.scoreMaxAgeHours === undefined ? Number(settings.scoreMaxAgeHours) || 6 : Number(draft.scoreMaxAgeHours)
  var savedMaxTtft = draft.maxTtftMs === undefined ? Number(settings.maxTtftMs) || 0 : Number(draft.maxTtftMs)
  var maxAgeText = edits.age === undefined ? String(savedMaxAge) : edits.age
  var maxTtftText = edits.ttft === undefined ? String(savedMaxTtft) : edits.ttft

  function clearEdit(key) {
    setEdits(function (prev) {
      var next = Object.assign({}, prev || {})
      delete next[key]
      return next
    })
  }

  function commitMaxAge(event) {
    var hours = Number(edits.age === undefined ? event.target.value : edits.age)
    clearEdit('age')
    if (!isFinite(hours) || hours < 1 || hours > 72) return
    if (hours === savedMaxAge) return
    saveSetting({ scoreMaxAgeHours: hours }, '评分有效期改为 ' + hours + ' 小时')
  }

  function commitMaxTtft(event) {
    var ms = Number(edits.ttft === undefined ? event.target.value : edits.ttft)
    clearEdit('ttft')
    if (!isFinite(ms) || ms < 0 || ms > 60000) return
    if (ms === savedMaxTtft) return
    saveSetting({ maxTtftMs: ms }, ms > 0 ? '首字超过 ' + ms + 'ms 的供给将被跳过' : '已取消首字延迟限制')
  }

  function editsOnChange(key) {
    return function (event) {
      var value = event.target.value
      setEdits(function (prev) {
        var next = Object.assign({}, prev || {})
        next[key] = value
        return next
      })
    }
  }

  function commitOnEnter(commit) {
    return function (event) {
      if (event.key === 'Enter') {
        commit(event)
        event.target.blur()
      }
    }
  }

  var ctx = React.useMemo(
    function () {
      return {
        scores: scores,
        expanded: expanded,
        busyOffer: busyOffer,
        probingAll: probingAll,
        toggleDetail: toggleDetail,
        runProbe: runProbe,
      }
    },
    [scores, expanded, busyOffer, probingAll, toggleDetail],
  )

  var list = React.useMemo(
    function () {
      return probesListRows(offers, nameMap, freeMap, ctx)
    },
    [offers, nameMap, freeMap, ctx],
  )

  if (!offers.length) {
    return h('section', { className: 'view wide' },
      h('div', { className: 'empty' },
        h('h3', null, '还没有可探测的模型'),
        h('p', null, '先在「站点」里同步模型列表，并加一个 Key。同一份列表也可以从这里手动触发一次探测。')))
  }

  return h('section', { className: 'view wide' },
    h('div', { className: 'view-head' },
      h('div', null,
        h('h2', null, '探针'),
        h('p', { className: 'desc' }, '只读列表：' + counts.total + ' 个供给，' + counts.healthy + ' 个健康，' + counts.attention + ' 个需要关注。手动触发会给站点发真实请求。')),
      h('div', { className: 'view-actions' },
        h('button', { className: 'primary', type: 'button', disabled: probingAll || Boolean(busyOffer), title: '挑 5 个最缺证据的供给，每个发 5 个请求', onClick: runAll },
          Icon('play', { size: 14 }), probingAll ? '探测中…' : '探测最缺证据的 5 个'))),

    h('div', { className: 'probe-list' },
      h('div', { className: 'probe-list-head' },
        h('span', null, '模型'),
        h('span', null, '站'),
        h('span', null, '状态'),
        h('span', null, '最近探测'),
        h('span', null, '结果摘要'),
        h('span', null, '')),
      list),

    notice
      ? h('div', { className: 'alert' + (notice.tone === 'danger' ? ' danger' : ''), style: { marginTop: '12px' } },
          h('div', { className: 'grow' }, h('div', { className: 'name' }, notice.text)))
      : null,

    h('details', { className: 'probe-settings' },
      h('summary', null, '检测口径（自动探测间隔 / 评分有效期 / 首字上限）'),
      h('div', { className: 'probe-settings-body' },
        h('label', { className: 'field-inline' }, '自动探测',
          h('select', {
            value: String(interval),
            disabled: savingSettings,
            onChange: function (event) {
              var minutes = Number(event.target.value)
              saveSetting({ probeIntervalMinutes: minutes }, minutes ? '自动探测已开启：每 ' + (minutes >= 60 ? minutes / 60 + ' 小时' : minutes + ' 分钟') : '自动探测已关闭')
            },
          }, PROBES_INTERVALS.map(function (pair) {
            return h('option', { key: 'iv' + pair[0], value: String(pair[0]) }, pair[1])
          }))),
        h('label', { className: 'field-inline' }, '评分有效期',
          h('input', {
            type: 'number', min: '1', max: '72', value: maxAgeText, disabled: savingSettings, style: { width: '68px' },
            title: '1 ~ 72 小时；回车或移开焦点才保存',
            onChange: editsOnChange('age'), onBlur: commitMaxAge, onKeyDown: commitOnEnter(commitMaxAge),
          }), '小时'),
        h('label', { className: 'field-inline' }, '首字上限',
          h('input', {
            type: 'number', min: '0', max: '60000', step: '500', value: maxTtftText, disabled: savingSettings, style: { width: '82px' },
            title: '0 ~ 60000ms；回车或移开焦点才保存',
            onChange: editsOnChange('ttft'), onBlur: commitMaxTtft, onKeyDown: commitOnEnter(commitMaxTtft),
          }), 'ms'),
        h('span', { className: 'hint' }, '0 = 不限；有效期超过它就判过期，探测间隔不要超过有效期的一半。'))),

    h('p', { className: 'hint' }, '指纹 100% = 每次都精确返回了要求的内容；截断/计费只在低于 100% 时列出。'),
  )
}

    // ── part: 80-usage.js ──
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
    // <<< parts:end

    var chipCache = { at: 0, key: '', data: null }
    var chipPending = null

    function fetchChip(sessionId) {
      var now = Date.now()
      if (chipCache.key === sessionId && now - chipCache.at < 15000) return Promise.resolve(chipCache.data)
      if (chipPending) return chipPending
      chipPending = fetchJson('stream-stats?session=' + encodeURIComponent(sessionId)).then(
        function (res) {
          var data = res.ok && res.body ? res.body : null
          chipCache = { at: Date.now(), key: sessionId, data: data }
          chipPending = null
          return data
        },
        function () {
          chipPending = null
          return null
        },
      )
      return chipPending
    }

    function CostChip(props) {
      var sessionId = props && props.sessionId
      var pair = React.useState(chipCache.data)
      var data = pair[0]
      var setData = pair[1]
      React.useEffect(
        function () {
          if (!sessionId) return undefined
          var alive = true
          fetchChip(sessionId).then(function (next) {
            if (alive) setData(next)
          })
          return function () {
            alive = false
          }
        },
        [sessionId],
      )
      if (!sessionId || !data) return null
      var stats = data.stats || data.totals || null
      if (!stats || !stats.calls) return null
      return h(
        'span',
        {
          className: 'chip',
          title:
            '本会话经 ManageAPI 路由累计 ' +
            fmtInt(stats.tokens) +
            ' token / ' +
            stats.calls +
            ' 次调用' +
            (stats.model ? '，最近模型 ' + stats.model : ''),
          style: { display: 'inline-flex', alignItems: 'center', gap: '4px' },
        },
        Icon('swap', { size: 12 }),
        fmtCompact(stats.tokens) + ' tok / ' + stats.calls + ' 次',
      )
    }

    // ── 壳 ───────────────────────────────────────────────────────
    function ManageIcon(props) {
      var size = (props && props.size) || 18
      var active = !!(props && props.active)
      return h('svg', {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: active ? 1.9 : 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        dangerouslySetInnerHTML: {
          __html:
            '<rect x="3" y="4" width="18" height="16" rx="3"/>' +
            '<path d="M3 9h18"/>' +
            '<path d="M9 9v11"/>' +
            '<path d="M13 13h4"/><path d="M13 16.5h3"/>',
        },
      })
    }

    function ManageShell(props) {
      var theme = useTheme()
      var autoPair = React.useState(true)
      var auto = autoPair[0]
      var setAuto = autoPair[1]
      var api = useApi(auto ? 15000 : 0)
      var pair = React.useState((props && props.initialTab) || 'overview')
      var tab = pair[0]
      var setTab = pair[1]

      React.useEffect(function () {
        return injectTheme(currentDoc())
      }, [])

      var health = api.health || {}
      var daemon = health.daemon || {}
      var activeTab =
        TABS.filter(function (item) {
          return item.id === tab
        })[0] || TABS[0]

      var viewProps = {
        api: api,
        health: health,
        state: api.state,
        busy: api.busy,
        loading: api.loading,
        error: api.error,
        restart: api.restart,
        onReload: api.reload,
        onGoTab: setTab,
      }

      // 片段缺失时降级到概览，避免整个面板白屏（视图片段在 src/parts/ 下）
      var viewMap = {
        monitor: typeof MonitorView === 'function' ? MonitorView : null,
        free: typeof FreeView === 'function' ? FreeView : null,
        decision: typeof DecisionView === 'function' ? DecisionView : null,
        probes: typeof ProbesView === 'function' ? ProbesView : null,
        gateway: typeof GatewayView === 'function' ? GatewayView : null,
        usage: typeof UsageView === 'function' ? UsageView : null,
        benchmark: typeof BenchmarkView === 'function' ? BenchmarkView : null,
        overview: typeof OverviewView === 'function' ? OverviewView : null,
      }
      var body
      if (viewMap[tab] && activeTab.selfRoot) body = h(viewMap[tab], viewProps)
      else if (viewMap[tab]) body = h(viewMap[tab], viewProps)
      else body = h(MissingView, { id: tab })

      if (!activeTab.selfRoot) {
        body = h('section', { className: 'view' + (activeTab.wide ? ' wide' : '') }, body)
      }

      var sub = activeTab.desc
      var snap = api.state && api.state.state
      if (snap && snap.summary && tab === 'overview') {
        // 站点数用全量（与站点页一致）；供给数保持比价汇总口径（付费已定价供给）
        var siteCount = Array.isArray(snap.providers) ? snap.providers.length : snap.summary.providerCount
        sub = siteCount + ' 个站点 · ' + snap.summary.offerCount + ' 条模型供给 · ' + (snap.probeTotal || 0) + ' 次探测'
      } else if (snap && snap.providers && tab === 'monitor') {
        sub = snap.providers.length + ' 个站点'
      }

      var errorLine =
        api.state && api.state.ok === false
          ? h(
              'div',
              { className: 'alert danger', style: { marginBottom: '12px' } },
              h('span', { className: 'name' }, '读不到数据'),
              h('span', { className: 'grow' }),
              h('span', { className: 'desc' }, api.state.error || api.error || '未知错误'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'ghost',
                  onClick: function () {
                    if (typeof api.reload === 'function') api.reload()
                  },
                },
                '重试',
              ),
            )
          : null

      return h(
        'div',
        {
          className: 'ma-root' + ((props && props.variant) === 'section' ? ' ma-section' : ' ma-main'),
          'data-ma-theme': theme,
        },
        h(
          'div',
          { className: 'ma-page' },
          h(
            'div',
            { className: 'ma-head' },
          h(
            'header',
            { className: 'topbar' },
            h('div', { className: 'topbar-left' }, h('h2', null, activeTab.title), h('span', { className: 'topbar-sub' }, sub)),
            h(
              'div',
              { className: 'topbar-right' },
              statusPill(health),
              h(
                'button',
                {
                  type: 'button',
                  className: 'top-btn refresh-btn',
                  title: '刷新',
                  onClick: function () {
                    api.reload()
                  },
                },
                Icon('refresh', { size: 14 }),
                h('span', null, '刷新'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'top-btn autorefresh-btn',
                  title: '每 15 秒自动刷新一次',
                  onClick: function () {
                    setAuto(!auto)
                  },
                },
                h('span', { className: 'dot ' + (auto ? 'green' : '') }),
                h('span', null, '自动刷新'),
              ),
              h('span', { className: 'dot ' + (health.probe && health.probe.ok ? 'green' : 'yellow') }),
            ),
          ),
          h(
            'nav',
            { className: 'ma-tabs' },
            TABS.map(function (item) {
              return h(
                'button',
                {
                  key: item.id,
                  type: 'button',
                  className: tab === item.id ? 'active' : '',
                  onClick: function () {
                    setTab(item.id)
                  },
                },
                h(
                  'span',
                  { className: 'nav-text' },
                  h('span', { className: 'nav-title' }, item.title),
                  h('span', { className: 'nav-desc' }, item.desc),
                ),
              )
            }),
          ),
          ),
          h('div', { className: 'content' }, errorLine, body),
        ),
      )
    }

    function MainPanel() {
      return h(ManageShell, { initialTab: 'overview', variant: 'main' })
    }

    function PanelSection() {
      return h(ManageShell, { initialTab: 'overview', variant: 'section' })
    }

    // ── 注册 ─────────────────────────────────────────────────────
    function apply(ctx) {
      var disposers = []
      disposers.push(injectTheme(currentDoc()))

      // 记住客户端 ctx：模型选择器刷新（nudgeModelCatalog）要在面板里拿 ctx.modelDirectories。
      MANAGE_CLIENT_CTX = ctx

      var slots = ctx && typeof ctx.get === 'function' ? ctx.get('slots', false) : null
      if (!slots) {
        try {
          if (ctx && ctx.logger && typeof ctx.logger.warn === 'function') ctx.logger.warn('dsh-manage-api: slots 服务不可用，客户端面板未注册')
        } catch (err) {
          /* 忽略 */
        }
        return function () {}
      }

      function register(slotName, definition, component) {
        if (typeof slots.inject === 'function') {
          var injected = slots.inject(slotName, function () {
            return slots.register(Object.assign({ name: slotName }, definition), component)
          })
          if (typeof injected === 'function') disposers.push(injected)
        } else if (typeof slots.register === 'function') {
          var dispose = slots.register(Object.assign({ name: slotName }, definition), component)
          if (typeof dispose === 'function') disposers.push(dispose)
        }
      }

      register('main', { key: 'manage-api' }, MainPanel)
      register(
        'sidebar.panellist',
        {
          id: 'manage-api',
          order: 40,
          label: function () {
            return 'ManageAPI'
          },
        },
        ManageIcon,
      )
      register(
        'settings.section',
        {
          id: 'manage-api',
          order: 60,
          label: function () {
            return 'ManageAPI'
          },
        },
        PanelSection,
      )
      register('conversation.chat.assistant-actions', { id: 'manage-api-cost', order: 30 }, CostChip)

      return function dispose() {
        while (disposers.length) {
          var fn = disposers.pop()
          try {
            fn()
          } catch (err) {
            /* 忽略：宿主可能已经卸载 */
          }
        }
      }
    }

    return {
      name: name,
      apply: apply,
      inject: inject,
      __internals: {
        OverviewTab: OverviewTab,
        OverviewView: typeof OverviewView === 'function' ? OverviewView : null,
        AutoDshCard: typeof AutoDshCard === 'function' ? AutoDshCard : null,
        autoDshModelRows: typeof autoDshModelRows === 'function' ? autoDshModelRows : null,
        panelIgnoreList: typeof panelIgnoreList === 'function' ? panelIgnoreList : null,
        panelIgnorePayload: typeof panelIgnorePayload === 'function' ? panelIgnorePayload : null,
        MonitorView: typeof MonitorView === 'function' ? MonitorView : null,
        FreeView: typeof FreeView === 'function' ? FreeView : null,
        pricingGroupPanel: typeof pricingGroupPanel === 'function' ? pricingGroupPanel : null,
        groupAliasOf: typeof groupAliasOf === 'function' ? groupAliasOf : null,
        groupLabelOf: typeof groupLabelOf === 'function' ? groupLabelOf : null,
        groupChipTitle: typeof groupChipTitle === 'function' ? groupChipTitle : null,
        groupAliasIndex: typeof groupAliasIndex === 'function' ? groupAliasIndex : null,
        groupAliasAt: typeof groupAliasAt === 'function' ? groupAliasAt : null,
        groupAliasRequest: typeof groupAliasRequest === 'function' ? groupAliasRequest : null,
        GroupChip: typeof GroupChip === 'function' ? GroupChip : null,
        pricingBasis: typeof pricingBasis === 'function' ? pricingBasis : null,
        decisionReasonText: typeof decisionReasonText === 'function' ? decisionReasonText : null,
        gwScopeMode: typeof gwScopeMode === 'function' ? gwScopeMode : null,
        gwScopeOffers: typeof gwScopeOffers === 'function' ? gwScopeOffers : null,
        gwScopePayload: typeof gwScopePayload === 'function' ? gwScopePayload : null,
        gwScopeDedupe: typeof gwScopeDedupe === 'function' ? gwScopeDedupe : null,
        gwScopeFlatten: typeof gwScopeFlatten === 'function' ? gwScopeFlatten : null,
        GatewayKeyScope: typeof GatewayKeyScope === 'function' ? GatewayKeyScope : null,
        gwExposeMode: typeof gwExposeMode === 'function' ? gwExposeMode : null,
        gwExposeRawRules: typeof gwExposeRawRules === 'function' ? gwExposeRawRules : null,
        gwExposeDedupe: typeof gwExposeDedupe === 'function' ? gwExposeDedupe : null,
        gwExposePayload: typeof gwExposePayload === 'function' ? gwExposePayload : null,
        gwExposeSelection: typeof gwExposeSelection === 'function' ? gwExposeSelection : null,
        gwExposeRulesFrom: typeof gwExposeRulesFrom === 'function' ? gwExposeRulesFrom : null,
        gwExposeCount: typeof gwExposeCount === 'function' ? gwExposeCount : null,
        gwKeyScopeIsAll: typeof gwKeyScopeIsAll === 'function' ? gwKeyScopeIsAll : null,
        gwExposeSanitize: typeof gwExposeSanitize === 'function' ? gwExposeSanitize : null,
        gwExposeImpact: typeof gwExposeImpact === 'function' ? gwExposeImpact : null,
        gwExposeSummary: typeof gwExposeSummary === 'function' ? gwExposeSummary : null,
        GatewayExposeCard: typeof GatewayExposeCard === 'function' ? GatewayExposeCard : null,
        IgnoredModelsModal: typeof IgnoredModelsModal === 'function' ? IgnoredModelsModal : null,
        DecisionView: typeof DecisionView === 'function' ? DecisionView : null,
        decisionPanel: typeof decisionPanel === 'function' ? decisionPanel : null,
        decisionSpread: typeof decisionSpread === 'function' ? decisionSpread : null,
        decisionCheapest: typeof decisionCheapest === 'function' ? decisionCheapest : null,
        decisionBasisChip: typeof decisionBasisChip === 'function' ? decisionBasisChip : null,
        decisionPriceEditor: typeof decisionPriceEditor === 'function' ? decisionPriceEditor : null,
        monitorTokenRenewal: typeof monitorTokenRenewal === 'function' ? monitorTokenRenewal : null,
        monitorTokenExpiry: typeof monitorTokenExpiry === 'function' ? monitorTokenExpiry : null,
        monitorTokenAdvice: typeof monitorTokenAdvice === 'function' ? monitorTokenAdvice : null,
        monitorTokenSessionWarning: typeof monitorTokenSessionWarning === 'function' ? monitorTokenSessionWarning : null,
        monitorTokenSummary: typeof monitorTokenSummary === 'function' ? monitorTokenSummary : null,
        monitorLongTerm: typeof monitorLongTerm === 'function' ? monitorLongTerm : null,
        monitorRenewChainSummary: typeof monitorRenewChainSummary === 'function' ? monitorRenewChainSummary : null,
        MonitorTokenDetail: typeof MonitorTokenDetail === 'function' ? MonitorTokenDetail : null,
        monitorLongTermShortReason: typeof monitorLongTermShortReason === 'function' ? monitorLongTermShortReason : null,
        monitorRenewChainLines: typeof monitorRenewChainLines === 'function' ? monitorRenewChainLines : null,
        MonitorTokenCard: typeof MonitorTokenCard === 'function' ? MonitorTokenCard : null,
        MonitorLoginForm: typeof MonitorLoginForm === 'function' ? MonitorLoginForm : null,
        MonitorAlertsCard: typeof MonitorAlertsCard === 'function' ? MonitorAlertsCard : null,
        monitorCaptureLogin: typeof monitorCaptureLogin === 'function' ? monitorCaptureLogin : null,
        monitorCaptureText: typeof monitorCaptureText === 'function' ? monitorCaptureText : null,
        monitorBrowserLoginPayload: typeof monitorBrowserLoginPayload === 'function' ? monitorBrowserLoginPayload : null,
        monitorBLoginVerdict: typeof monitorBLoginVerdict === 'function' ? monitorBLoginVerdict : null,
        ProbesView: typeof ProbesView === 'function' ? ProbesView : null,
        GatewayView: typeof GatewayView === 'function' ? GatewayView : null,
        UsageView: typeof UsageView === 'function' ? UsageView : null,
        BenchmarkView: typeof BenchmarkView === 'function' ? BenchmarkView : null,
        TABS: TABS,
        SitesTab: SitesTab,
        KeysTab: KeysTab,
        PricesTab: PricesTab,
        DecisionsTab: DecisionsTab,
        ProbesTab: ProbesTab,
        UsageTab: UsageTab,
        SiteWizard: SiteWizard,
        ManageIcon: ManageIcon,
        MainPanel: MainPanel,
        PanelSection: PanelSection,
        CostChip: CostChip,
        writeOp: writeOp,
        fmtMoney: fmtMoney,
        fmtCompact: fmtCompact,
        fmtRate: fmtRate,
        THEME_CSS: THEME_CSS,
      },
    }
  },
})
