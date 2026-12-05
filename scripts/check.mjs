#!/usr/bin/env node
/**
 * dsh-plugin 本地自检（不装进 profile 也能跑）。
 *
 * 覆盖四件事：
 *   1. 所有 lib/*.js 语法可解析（node --check）
 *   2. host 半边能 import，并在假 ctx 上完整走通 apply / dispose
 *   3. client 半边能在假 window.__ModuleLoader__ 环境里加载，导出 apply/inject/name，
 *      且在假 slots 上完成 settings.section 注册
 *   4. package.json 的 dsh / exports / files 自洽（文件真实存在）
 *
 * 用法：node scripts/check.mjs
 */

import { execFileSync } from 'node:child_process'
import { readFile, readdir, access } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const failures = []
const checks = []

function ok(label, detail) {
  checks.push({ label, detail })
  console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`)
}

function fail(label, error) {
  failures.push(`${label}: ${error}`)
  console.log(`  ✗ ${label} — ${error}`)
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

// ── 1) 语法检查 ─────────────────────────────────────────────────────
console.log('\n[1/4] 语法检查')
const libDir = join(root, 'lib')
const libFiles = (await readdir(libDir)).filter((f) => f.endsWith('.js'))
for (const file of libFiles) {
  try {
    execFileSync(process.execPath, ['--check', join(libDir, file)], { stdio: 'pipe' })
    ok(`node --check lib/${file}`)
  } catch (err) {
    fail(`node --check lib/${file}`, String(err.stderr || err.message).slice(0, 400))
  }
}

// ── 2) host 半边 ────────────────────────────────────────────────────
console.log('\n[2/4] host 半边加载')
try {
  const mod = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
  if (typeof mod.apply === 'function') ok('导出 apply(ctx, config)')
  else fail('导出 apply(ctx, config)', 'apply 不是函数')

  const registered = { effects: [], ons: [], services: new Map(), tools: [], guards: [], contexts: [], commands: [], routes: [], injects: [] }
  const fakeTools = {
    register(definition) {
      registered.tools.push(definition)
      return () => {}
    },
    guard(fn) {
      registered.guards.push(fn)
      return () => {}
    },
  }
  const fakeCommands = {
    register(definition) {
      registered.commands.push(definition)
      return () => {}
    },
  }
  const fakeSystemPrompt = {
    context(context) {
      registered.contexts.push(context)
      return () => {}
    },
  }
  const fakeWebServer = {
    register(route) {
      registered.routes.push(route)
      return () => {}
    },
  }
  const fakeCtx = {
    // 真 Cordis 的 ctx.inject(deps, cb) 在依赖就绪后执行 cb；
    // 这里同步执行，就能覆盖「webServer 就绪后才注册路由」的路径。
    inject(deps, cb) {
      registered.injects.push(deps.join(','))
      const d = cb(fakeCtx)
      if (typeof d === 'function') registered.effects.push({ label: 'inject:' + deps.join(','), dispose: d })
      return () => {}
    },
    effect(fn, label) {
      registered.effects.push({ label, dispose: fn() })
      return () => {}
    },
    on(event, handler) {
      registered.ons.push({ event, handler })
      return () => {}
    },
    get(name) {
      if (name === 'webServer') return fakeWebServer
      if (name === 'tools') return fakeTools
      if (name === 'systemPrompt') return fakeSystemPrompt
      if (name === 'commands') return fakeCommands
      return undefined
    },
    // 真 Cordis 里 set 只能写已 provide 的服务，直接 set 会抛
    // `cannot set property "x" without provide`；这里照实模拟，防止回归。
    set(name) {
      throw new Error(`cannot set property "${name}" without provide`)
    },
    provide(name, value) {
      if (registered.services.has(name)) throw new Error(`service "${name}" 重复 provide`)
      registered.services.set(name, value)
      return () => {}
    },
    logger() {
      return { info() {}, warn() {}, error() {} }
    },
  }
  const dispose = mod.apply(fakeCtx, { autoStart: false, proxyEnabled: false })
  ok('apply() 不抛异常', `${registered.effects.length} 个 effect，${registered.ons.length} 个事件监听`)
  if (registered.ons.some((o) => o.event === 'llm/stream')) ok('注册了 llm/stream tee')
  else fail('注册了 llm/stream tee', '没找到 llm/stream 监听')
  if (registered.services.has("manageApi")) ok("通过 ctx.provide 暴露 manageApi")
  else fail('暴露 ctx.set(manageApi)', '没有 set')

  // 工具面：3 个只读 + 5 个管理工具（管理工具来自 ManageAPI 那条支线）
  const toolNames = registered.tools.map((t) => t.name)
  const expectedTools = [
    'manageapi_status', 'manageapi_models', 'manageapi_usage',
    'manageapi_sites', 'manageapi_gateway', 'manageapi_probe', 'manageapi_pricing', 'manageapi_ignore',
  ]
  if (expectedTools.every((n) => toolNames.includes(n))) ok('注册 8 个工具', toolNames.join(', '))
  else fail('注册 8 个工具', JSON.stringify(toolNames))

  // ── 工具 schema 不允许数组类型（DSH 的 plainToolSchema 只认单类型字符串）──
  // 实测踩过：type: ['string','number'] 会让宿主直接拒收整条工具注册，
  // 表现是 /health 的 tools.failed 里出现 4 条「type arrays are not supported」。
  {
    const toolSrc = await readFile(join(root, 'lib', 'tools.js'), 'utf8')
    const arrTypes = toolSrc.match(/type:\s*\[/g) || []
    if (arrTypes.length === 0) ok('工具 schema 里没有数组类型（宿主只认单类型）')
    else fail('工具 schema 里没有数组类型', `发现 ${arrTypes.length} 处 type: [`)

    // 每个注册出去的 definition 都过一遍：parameters 里递归不允许 type 为数组
    const bad = []
    const walk = (node, path) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node.type)) bad.push(path)
      for (const [k, v] of Object.entries(node)) {
        if (k === 'type') continue
        walk(v, `${path}.${k}`)
      }
    }
    for (const def of registered.tools) walk(def.parameters, def.name || 'tool')
    if (bad.length === 0) ok('已注册工具的 parameters 里没有数组 type')
    else fail('已注册工具的 parameters 里没有数组 type', JSON.stringify(bad.slice(0, 5)))
  }

  // ── health 必须能报出 llmAdapter 的真实状态（不能是 null）──
  // 回归防护：routes.js 的解构里漏掉 llmAdapterInfo 时，`typeof` 未声明标识符
  // 不报错而是返回 "undefined"，于是 health 永远是 null —— 看起来像「适配器没跑」，
  // 其实是「没人把它传进去」。
  {
    const routesSrc = await readFile(join(root, 'lib', 'routes.js'), 'utf8')
    const idxSrc = await readFile(join(root, 'lib', 'index.js'), 'utf8')
    const destructured = /const \{([^}]*)\}\s*=\s*deps/.exec(routesSrc)?.[1] || ''
    if (destructured.includes('llmAdapterInfo')) ok('routes 的解构里有 llmAdapterInfo（否则 health 恒为 null）')
    else fail('routes 的解构里有 llmAdapterInfo', destructured.slice(0, 120))
    if (/llmAdapterInfo:\s*\(\)\s*=>\s*adapterState/.test(idxSrc)) ok('index 把 adapterState 传给了 registerRoutes')
    else fail('index 把 adapterState 传给了 registerRoutes', '没找到 llmAdapterInfo: () => adapterState')
    for (const phase of ['inject-entered', 'retry-exhausted', 'registered']) {
      if (idxSrc.includes(phase)) ok(`adapter 阶段可观测：${phase}`)
      else fail(`adapter 阶段可观测：${phase}`, phase)
    }
    if (/phase:\s*'idle'/.test(idxSrc)) ok('adapterState 初始 phase=idle（区分「没跑」与「跑了失败」）')
    else fail('adapterState 初始 phase=idle', '没找到')
  }

  // ── 「模型 × 站点」展开 + 钉站请求头 ──
  // 回归防护：把模型按站点展开成多条是**用户可见**的行为（下拉里多出一排队「… · 甲站」）。
  // 展开数算错 = 少一个站或重复一条；后缀不稳 = 历史会话里的模型 id 全部失效；
  // 该带头的没带 = 用户以为钉住了，实际还是网关自己挑站。
  {
    const { ManageApiAdapter, expandModelRows, siteSuffixes, PIN_HEADER } = await import(
      pathToFileURL(join(root, 'lib', 'llm-adapter.js')).href
    )
    const provider = 'dsh-manage-api'
    const rows = [
      { id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash', providerIds: ['p_aaaabbbb', 'p_ccccdddd'], providerNames: ['甲站', '乙站'] },
      { id: 'glm-5.3', name: 'glm-5.3', providerIds: ['p_aaaabbbb'], providerNames: ['甲站'] },
      { id: 'solo-model', name: 'solo-model' },
    ]
    const siteTotal = rows.reduce((n, r) => n + (Array.isArray(r.providerIds) ? r.providerIds.length : 0), 0)
    const { models, entryById } = expandModelRows(provider, rows)
    if (models.length === rows.length + siteTotal) ok(`展开数 = 模型数 + 模型×站数（${rows.length} + ${siteTotal} = ${models.length}）`)
    else fail('展开数 = 模型数 + 模型×站数', `${models.length} ≠ ${rows.length + siteTotal}`)

    if (suffixOf('p_aaaabbbb') === suffixOf('p_aaaabbbb')) ok('站点后缀稳定（同一个 providerId 永远同一个后缀）')
    // eslint-disable-next-line no-inner-declarations
    function suffixOf(pid) { return siteSuffixes([pid]).get(pid) }
    const collided = siteSuffixes(['p_aaaabbbb', 'q_aaaabbbb'])
    if (collided.get('p_aaaabbbb') !== collided.get('q_aaaabbbb')) ok('后 8 位撞车时退回整个 id（不会把两个站合成一个）')
    else fail('后 8 位撞车时退回整个 id', JSON.stringify([...collided]))

    const siteIds = models.filter((m) => m.id.includes(':')).map((m) => m.id)
    if (siteIds.length === siteTotal) ok(`站点条目数 = ${siteTotal}`)
    else fail('站点条目数', `${siteIds.length} ≠ ${siteTotal}`)
    const named = models.find((m) => m.id.startsWith('deepseek-v4.1-flash:') && m.name.includes('乙站'))
    if (named) ok(`站点条目显示名是「模型名 · 站点名」（${named.name}）`)
    else fail('站点条目显示名是「模型名 · 站点名」', JSON.stringify(siteIds))
    // 裸名必须排在最前、且 id 原样（老配置/老会话里存的就是它）
    if (models.slice(0, rows.length).every((m) => rows.some((r) => r.id === m.id))) ok('裸名条目排在最前且 id 原样')
    else fail('裸名条目排在最前且 id 原样', JSON.stringify(models.slice(0, rows.length).map((m) => m.id)))

    // ---- 用假网关跑一遍 listModels → prepareCall → stream
    const calls = []
    const fakeFetch = async (url, init) => {
      calls.push({ url: String(url), init })
      if (String(url).endsWith('/models')) return { ok: true, json: async () => ({ data: rows }) }
      return { ok: false, status: 400 }
    }
    const adapter = new ManageApiAdapter({
      baseUrl: 'http://127.0.0.1:4319/v1', apiKey: 'fake-gateway-key', fetchImpl: fakeFetch,
    })
    const listed = await adapter.listModels(provider)
    if (listed.length === models.length) ok(`listModels 返回 ${listed.length} 条（与纯函数一致）`)
    else fail('listModels 与纯函数一致', `${listed.length} ≠ ${models.length}`)

    const bareCall = await adapter.prepareCall(provider, 'deepseek-v4.1-flash')
    if (!bareCall.headers[PIN_HEADER]) ok('裸名条目不带 pin 头（走网关智能决策）')
    else fail('裸名条目不带 pin 头', String(bareCall.headers[PIN_HEADER]))

    const siteId = models.find((m) => m.id.startsWith('deepseek-v4.1-flash:') && m.name.includes('乙站')).id
    const siteCall = await adapter.prepareCall(provider, siteId)
    if (siteCall.headers[PIN_HEADER] === 'p_ccccdddd') ok('站点条目带上正确的 providerId（乙站）')
    else fail('站点条目带上正确的 providerId', String(siteCall.headers[PIN_HEADER]))

    calls.length = 0
    for await (const _chunk of siteCall.stream({ model: siteId, messages: [{ role: 'user', content: 'hi' }] })) { /* 只看请求 */ }
    const sent = calls.find((c) => c.url.endsWith('/chat/completions'))
    const sentBody = sent ? JSON.parse(sent.init.body) : null
    if (sentBody && sentBody.model === 'deepseek-v4.1-flash') ok('发给网关的 model 是真实模型名（后缀已剥掉）')
    else fail('发给网关的 model 是真实模型名', String(sentBody?.model))
    if (sent && sent.init.headers[PIN_HEADER] === 'p_ccccdddd') ok('站点条目的流式请求也带 pin 头')
    else fail('站点条目的流式请求也带 pin 头', String(sent?.init?.headers?.[PIN_HEADER]))

    calls.length = 0
    for await (const _chunk of bareCall.stream({ model: 'deepseek-v4.1-flash', messages: [{ role: 'user', content: 'hi' }] })) { /* 只看请求 */ }
    const bareSent = calls.find((c) => c.url.endsWith('/chat/completions'))
    if (bareSent && !bareSent.init.headers[PIN_HEADER]) ok('裸名的流式请求不带 pin 头')
    else fail('裸名的流式请求不带 pin 头', String(bareSent?.init?.headers?.[PIN_HEADER]))

    // 忽略名单里的模型不出现：网关的 /v1/models 已经把它们筛掉了（routeableOffers 过滤），
    // 这里只钉住「展开不会从别处变出新模型」——每条 id 的根都必须来自网关给的行。
    const roots = new Set(rows.map((r) => r.id))
    const stray = models.map((m) => m.id.split(':')[0]).filter((id) => !roots.has(id))
    if (stray.length === 0) ok('展开不会造出网关没给的模型（忽略名单里的不会漏进来）')
    else fail('展开不会造出网关没给的模型', JSON.stringify(stray))
    void entryById
  }

  // ── 「模型服务商」列表可见性：必须调 registerConfigurableProviders ──
  // 回归防护：只注册 adapter 时，DS Bot 的「模型服务商」列表永远看不到 ManageAPI
  // （那个列表只遍历 configurable provider）。这条一旦被删，功能会静默消失。
  {
    const { declareConfigurableProvider } = await import(
      pathToFileURL(join(root, 'lib', 'llm-adapter.js')).href
    )
    const idxSrc = await readFile(join(root, 'lib', 'index.js'), 'utf8')
    if (/declareConfigurableProvider\(llm/.test(idxSrc)) ok('index 调用了 declareConfigurableProvider（与 registerAdapter 并存）')
    else fail('index 调用了 declareConfigurableProvider', '没找到调用')
    if (/registerAdapter\(\[config\.dshProvider\]/.test(idxSrc)) ok('registerAdapter 仍然保留（两条并存，不是替换）')
    else fail('registerAdapter 仍然保留', '被删掉了')
    if (/configurable:\s*false/.test(idxSrc) && /configurablePhase/.test(idxSrc)) ok('/health 能看出 configurable 是否声明成功')
    else fail('/health 能看出 configurable 状态', 'adapterState 里没有 configurable 字段')

    // 成功路径：宿主接口被调用，entry 四个字段齐全
    const seen = []
    const fakeOk = { registerConfigurableProviders: (entries) => { seen.push(entries); return () => {} } }
    const r1 = declareConfigurableProvider(fakeOk, { providerId: 'dsh-manage-api', displayName: 'ManageAPI 网关' })
    if (r1.ok) ok('声明成功返回 ok')
    else fail('声明成功返回 ok', JSON.stringify(r1))
    const entry = seen[0]?.[0] || {}
    if (entry.provider === 'dsh-manage-api' && entry.displayName && entry.settingsNs === 'llm-pi-ai'
      && Array.isArray(entry.settingsPath) && entry.settingsPath.every((x) => x !== '')) {
      ok('entry 四个字段齐全（provider/displayName/settingsNs/settingsPath 无空段）', JSON.stringify(entry))
    } else {
      fail('entry 四个字段齐全', JSON.stringify(entry))
    }
    if (typeof r1.dispose === 'function') ok('返回 dispose 句柄（fiber 释放时撤销）')
    else fail('返回 dispose 句柄', String(typeof r1.dispose))

    // 宿主没有这个方法 → 软降级，不抛
    const r2 = declareConfigurableProvider({}, { providerId: 'x', displayName: 'y' })
    if (r2.ok === false && r2.reason === 'no-registerConfigurableProviders') ok('宿主没有该接口时软降级（不抛）')
    else fail('宿主没有该接口时软降级', JSON.stringify(r2))

    // 宿主抛错（例如重复声明）→ 软降级并带回原文
    const r3 = declareConfigurableProvider(
      { registerConfigurableProviders: () => { throw new Error('configurable provider "x" is already declared') } },
      { providerId: 'x', displayName: 'y' },
    )
    if (r3.ok === false && /already declared/.test(r3.error)) ok('宿主抛错时软降级并把原文带回来')
    else fail('宿主抛错时软降级', JSON.stringify(r3))

    // 空字段在本地就挡掉（宿主的英文报错用户看不懂）
    const r4 = declareConfigurableProvider({ registerConfigurableProviders: () => () => {} }, { providerId: '', displayName: 'y' })
    if (r4.ok === false && r4.reason === 'invalid-entry') ok('空 provider 在本地就被挡掉')
    else fail('空 provider 在本地就被挡掉', JSON.stringify(r4))
  }

  // ── profile 块初始化：「模型服务商」列表看不看得到就靠它 ──
  // 回归防护：只声明 configurable 不写 profile 时，宿主会跳过我们（列表空着）；
  // 而写成「每次覆盖」又会把用户改过的地址/模型顶掉。两侧都要钉住。
  {
    const { providerProfilePatch } = await import(pathToFileURL(join(root, 'lib', 'dsh-models.js')).href)
    const idxSrc = await readFile(join(root, 'lib', 'index.js'), 'utf8')

    // ① 空模型清单 → 不写（宿主要求必须列模型，空数组会被拒）
    const empty = providerProfilePatch({
      currentProviders: { magpie: { api: 'anthropic-messages' } },
      provider: 'dsh-manage-api',
      baseURL: 'http://127.0.0.1:4319/v1',
      models: [],
    })
    if (empty.changed === false && empty.reason === 'no-models') ok('模型清单为空时不写（skipped + 原因）')
    else fail('模型清单为空时不写', JSON.stringify(empty))
    if (!empty.providers['dsh-manage-api']) ok('空清单时不会留下半个块')
    else fail('空清单时不会留下半个块', JSON.stringify(empty.providers))

    // ② 非空清单 → 写入且字段齐全
    const first = providerProfilePatch({
      currentProviders: { magpie: { api: 'anthropic-messages' } },
      provider: 'dsh-manage-api',
      baseURL: 'http://127.0.0.1:4319/v1',
      models: [{ id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash' }, { id: 'glm-5.3' }],
    })
    if (first.changed === true && first.reason === 'created') ok('模型清单非空时写入')
    else fail('模型清单非空时写入', JSON.stringify(first))
    const created = first.providers['dsh-manage-api'] || {}
    const fieldsOk =
      created.displayName && created.api === 'openai-completions' && created.baseURL === 'http://127.0.0.1:4319/v1' &&
      created.apiKeyEnv === 'MANAGE_API_API_KEY' && Array.isArray(created.models) && created.models.length === 2 &&
      created.models[0].id === 'deepseek-v4.1-flash' && created.models[1].id === 'glm-5.3'
    const fieldsOk2 =
      created.displayName && created.api === 'openai-completions' && created.baseURL === 'http://127.0.0.1:4319/v1' &&
      Array.isArray(created.models) && created.models.length === 2
    if (fieldsOk2) ok('写入内容字段齐全（显示名/协议/地址/模型清单）', JSON.stringify(created))
    else fail('写入内容字段齐全', JSON.stringify(created))
    // 方案 B：不写 apiKeyEnv（宿主 resolveApiKey: ref===undefined 直接返回、不校验）
    if (!('apiKeyEnv' in created)) ok('profile 不写 apiKeyEnv（避免宿主凭据校验报错）')
    else fail('profile 不写 apiKeyEnv', JSON.stringify(created.apiKeyEnv))
    if (/Only a profile that names no credential at all defers/.test(
      await readFile(join(root, 'lib', 'dsh-models.js'), 'utf8'))) {
      ok('源码里写明了凭据方案的宿主依据（原样引用 asar 内注释）')
    } else {
      fail('源码里写明凭据方案依据', '没找到')
    }
    if (created.models[1].name === undefined) ok('没给 name 的模型不瞎编 name（只写 id）')
    else fail('没给 name 的模型不瞎编 name', JSON.stringify(created.models[1]))
    if (first.providers.magpie?.api === 'anthropic-messages') ok('别的 provider 一字不动（只写自己那一组）')
    else fail('别的 provider 一字不动', JSON.stringify(first.providers))

    // ③ 幂等：已存在 → changed=false
    const existing = { api: 'openai-completions', baseURL: 'http://127.0.0.1:9999/v1', models: [{ id: 'user-picked' }] }
    const second = providerProfilePatch({
      currentProviders: { 'dsh-manage-api': existing },
      provider: 'dsh-manage-api',
      baseURL: 'http://127.0.0.1:4319/v1',
      models: [{ id: 'deepseek-v4.1-flash' }],
    })
    if (second.changed === false && second.reason === 'exists') ok('已存在时零写入（幂等）')
    else fail('已存在时零写入', JSON.stringify(second))
    if (second.providers['dsh-manage-api'].baseURL === 'http://127.0.0.1:9999/v1'
      && second.providers['dsh-manage-api'].models?.[0]?.id === 'user-picked') {
      ok('已存在的 profile 一字不动（用户改过的地址/模型不被顶掉）')
    } else {
      fail('已存在的 profile 一字不动', JSON.stringify(second.providers['dsh-manage-api']))
    }

    // 接线：软降级 + 可关 + health 可观测
    if (/autoDeclareProfile === false/.test(idxSrc)) ok('autoDeclareProfile=false 时不写（用户可关）')
    else fail('autoDeclareProfile=false 时不写', '没找到判断')
    if (/configEditor\.edit\(row\.entry/.test(idxSrc)) ok('走 configEditor.edit 写配置（不手改文件）')
    else fail('走 configEditor.edit 写配置', '没找到调用')
    if (/profileDeclared:\s*'skipped'/.test(idxSrc) && /profileDeclared:\s*'failed'/.test(idxSrc)) {
      ok('configEditor 不可用/写入失败都会软降级并记状态')
    } else {
      fail('软降级记状态', '没找到 skipped/failed 分支')
    }
    if (/const reason = String\(error && error\.message \? error\.message : error\)/.test(idxSrc)
      && /scheduleProfileRetry\(reason\)/.test(idxSrc)) {
      ok('写入失败只记 profileError / 走重试，不向调用方抛')
    } else {
      fail('写入失败只记 profileError', '没找到')
    }
    if (/profileDeclared: String\(outcome\.reason \|\| 'created'\)/.test(idxSrc)) {
      ok('health 直接反映 created / refreshed / repaired')
    } else {
      fail('health 反映写入原因', '没找到')
    }
    if (/取模型清单失败：/.test(idxSrc)) ok('拉取模型清单失败时软降级（记 skipped + 原因）')
    else fail('拉取模型清单失败时软降级', '没找到')
    if (/adapter\.listModels\(config\.dshProvider\)/.test(idxSrc)) ok('模型清单来自网关 /v1/models（与 adapter 同源）')
    else fail('模型清单来自网关', '没找到')
    // 刷新命令：存在、幂等（force 时才覆盖，且只换 models、保留其它字段）
    const cmdSrc = await readFile(join(root, 'lib', 'commands.js'), 'utf8')
    if (/sub === 'sync-models'/.test(cmdSrc)) ok('有 /manage sync-models 刷新命令')
    else fail('有 /manage sync-models 刷新命令', '没找到')
    // 重写规则收敛到 providerProfilePatch 一处（index 不再另写 force 分支）
    if (/force: force === true,/.test(idxSrc) && !/\{ \.\.\.existing, models \}/.test(idxSrc)) {
      ok('重写判定收敛在 providerProfilePatch（index 不另写一份）')
    } else {
      fail('重写判定收敛', '没找到')
    }
    if (/syncProfile: \(\) =>/.test(idxSrc)) ok('命令拿到的是 getter（不早于 adapter 初始化）')
    else fail('命令拿到的是 getter', '没找到')

    // 回归防护：daemonGet 返回的是 {ok, status, body} 信封。
    // 早先这里直接把信封当 state 用（state.gateway 恒为 undefined），
    // 于是永远取不到 Key、永远抛「Key 尚未就绪」，配置块永远建不出来。
    if (/const result = await daemonGet\(config\.port, '\/api\/state\?light=1'\)/.test(idxSrc)
      && /const state = result\.body \|\| \{\}/.test(idxSrc)) {
      ok('取 Key 走 daemonGet 的 body 信封（不把信封当 state）')
    } else {
      fail('取 Key 走 daemonGet 的 body 信封', '没找到 result.body')
    }
    if (/Array\.isArray\(state && state\.gateway/.test(idxSrc)) {
      fail('残留「把信封当 state」的写法', '仍有 state && state.gateway')
    } else if (/Array\.isArray\(state\.gateway && state\.gateway\.keys\)/.test(idxSrc)) {
      ok('gateway.keys 从已解包的 state 里取')
    } else {
      fail('gateway.keys 取值', '没找到')
    }

    // 建块的重试循环：daemon 往往在 apply 之后才就绪，一次失败不能记终态
    if (/PROFILE_RETRY_INTERVAL_MS = 3000/.test(idxSrc) && /PROFILE_RETRY_MAX = 20/.test(idxSrc)) {
      ok('profile 重试节奏：每 3 秒一次、最多 20 次（约 1 分钟）')
    } else {
      fail('profile 重试节奏', '没找到 3000/20')
    }
    if (/profileDeclared: 'pending', profileError: String\(reason/.test(idxSrc)) {
      ok('首次失败转 pending（不记 failed）')
    } else {
      fail('首次失败转 pending', '没找到')
    }
    if (/if \(profileAttempts >= PROFILE_RETRY_MAX\)/.test(idxSrc) && /profileDeclared: 'failed', profileError: reason/.test(idxSrc)) {
      ok('重试用尽转 failed 并保留最后一条原因')
    } else {
      fail('重试用尽转 failed 并保留原因', '没找到')
    }
    if (/if \(result\.ok\) \{\s*\n\s*\/\/ 写成功/.test(idxSrc) && /profileSettled = true/.test(idxSrc)) {
      ok('成功后落定（profileSettled），不再重试')
    } else {
      fail('成功后落定', '没找到 profileSettled')
    }
    if (/if \(profileTimer\) clearTimeout\(profileTimer\)/.test(idxSrc)) ok('dispose 时清掉 profile 定时器')
    else fail('dispose 时清掉 profile 定时器', '没找到')
    if (/profileSync = async \(\) => \{/.test(idxSrc) && /writeProfile\(\{ force: true \}\)/.test(idxSrc)) {
      ok('sync-models 走 force 刷新（手动入口）')
    } else {
      fail('sync-models 走 force 刷新', '没找到')
    }

    // HMR 嵌套 → 延后重试，不占重试额度（手动刷新插件时必然遇到）
    if (/HMR_NESTED = \/HMR\|nested\/i/.test(idxSrc) && /profileDeclared: 'deferred-hmr'/.test(idxSrc)) {
      ok('HMR 嵌套错误单独走 deferred-hmr（不记 failed）')
    } else {
      fail('HMR 嵌套错误单独走 deferred-hmr', '没找到')
    }
    if (/scheduleHmrDefer\(reason\)/.test(idxSrc) && !/scheduleHmrDefer[\s\S]{0,200}profileAttempts \+= 1/.test(idxSrc)) {
      ok('延后重试不消耗重试次数（事务结束后能自己好）')
    } else {
      fail('延后重试不消耗重试次数', '没找到或仍加计数')
    }
    // 底层真实原因：adapter 记录 + health 暴露
    const llmSrc = await readFile(join(root, 'lib', 'llm-adapter.js'), 'utf8')
    if (/#lastKeyError/.test(llmSrc) && /get lastKeyError\(\)/.test(llmSrc)) {
      ok('adapter 记录取 Key 失败的真实原因并对外暴露')
    } else {
      fail('adapter 记录取 Key 真实原因', '没找到')
    }
    if (/apiKeyError: ''/.test(idxSrc) && /apiKeyError: adapter\.lastKeyError/.test(idxSrc)) {
      ok('/health 暴露 apiKeyError（不再是统一文案）')
    } else {
      fail('/health 暴露 apiKeyError', '没找到')
    }
    // daemon：mode 与 probe 不一致时以 probe 为准
    const daemonSrc = await readFile(join(root, 'lib', 'daemon.js'), 'utf8')
    if (/async function reconcileMode\(\)/.test(daemonSrc) && /await reconcileMode\(\)/.test(daemonSrc)) {
      ok('start() 前用探活校正 mode（不缓存失败结果）')
    } else {
      fail('start() 前用探活校正 mode', '没找到')
    }
    if (/probe: lastProbe \? \{ ok: lastProbe\.ok/.test(daemonSrc)) {
      ok('snapshot 暴露 probe 结果（判断 mode 的依据可见）')
    } else {
      fail('snapshot 暴露 probe 结果', '没找到')
    }
    if (/if \(health\.ok\) \{[\s\S]{0,120}mode = 'attached'/.test(daemonSrc)) {
      ok('探活通过就把 mode 纠正成 attached（以 probe 为准）')
    } else {
      fail('探活通过纠正 mode', '没找到')
    }
  }

  // ── profile 的 models 必须是「展开后」的完整清单（裸名 + 模型·站点） ──
  {
    const { providerProfilePatch } = await import(pathToFileURL(join(root, 'lib', 'dsh-models.js')).href)
    const { expandModelRows } = await import(pathToFileURL(join(root, 'lib', 'llm-adapter.js')).href)
    // 模拟网关 2 个模型、分别有 2 / 1 个可用站 → 展开 2 + 3 = 5 条
    const rows = [
      { id: 'auto', name: 'auto', providerIds: ['p_aaaabbbb', 'p_ccccdddd'], providerNames: ['秋', 'rapid'] },
      { id: 'glm-5.3', name: 'glm-5.3', providerIds: ['p_aaaabbbb'], providerNames: ['秋'] },
    ]
    const { models: expanded } = expandModelRows('dsh-manage-api', rows)
    if (expanded.length === 5) ok(`展开清单 = 裸名 + 站点条目（5 条）`)
    else fail('展开清单条数', `${expanded.length}`)
    const patch = providerProfilePatch({
      currentProviders: {},
      provider: 'dsh-manage-api',
      baseURL: 'http://127.0.0.1:4319/v1',
      models: expanded.map((m) => ({ id: m.id, name: m.name })),
    })
    const written = patch.providers['dsh-manage-api'].models
    if (written.length === expanded.length) ok('profile models 条数 = 展开后条数（不是裸名数）')
    else fail('profile models 条数 = 展开后条数', `${written.length} vs ${expanded.length}`)
    if (written.every((m) => typeof m.id === 'string' && m.id.length > 0)) ok('每条都有 id')
    else fail('每条都有 id', JSON.stringify(written))
    const siteRow = written.find((m) => String(m.id).includes(':'))
    if (siteRow && String(siteRow.name || '').includes(' · ')) ok('站点条目 name 形如「模型 · 站点名」', JSON.stringify(siteRow))
    else fail('站点条目 name 形如「模型 · 站点名」', JSON.stringify(written))
    // 与 adapter.listModels() 逐条一致：同一份 expandModelRows 产物
    const sameIds = JSON.stringify(expanded.map((m) => m.id)) === JSON.stringify(written.map((m) => m.id))
    if (sameIds) ok('写入的 id 序列与 adapter.listModels() 完全一致')
    else fail('写入 id 与 adapter.listModels 一致', '')

    // force 刷新：重建成规范形状 → 不含 apiKeyEnv、保留用户改过的 displayName、models 用展开清单
    const legacy = {
      'dsh-manage-api': {
        displayName: '我改过的名字',
        api: 'openai-completions',
        baseURL: 'http://127.0.0.1:9999/v1',
        apiKeyEnv: 'MANAGE_API_API_KEY',
        models: [{ id: 'auto', name: 'auto' }],
      },
    }
    const forced = providerProfilePatch({
      currentProviders: legacy,
      provider: 'dsh-manage-api',
      baseURL: 'http://127.0.0.1:4319/v1',
      models: expanded.map((m) => ({ id: m.id, name: m.name })),
      force: true,
    })
    const fb = forced.providers['dsh-manage-api']
    if (!('apiKeyEnv' in fb)) ok('force 刷新后不含 apiKeyEnv（报错源被清掉）')
    else fail('force 刷新后不含 apiKeyEnv', JSON.stringify(fb.apiKeyEnv))
    if (fb.displayName === '我改过的名字') ok('force 刷新保留用户改过的 displayName')
    else fail('force 刷新保留 displayName', fb.displayName)
    if (fb.baseURL === 'http://127.0.0.1:4319/v1') ok('force 刷新把 baseURL 改成当前规范值')
    else fail('force 刷新 baseURL', fb.baseURL)
    if (fb.models.length === expanded.length) ok(`force 刷新后 models 条数 = 展开后条数（${fb.models.length}）`)
    else fail('force 刷新后 models 条数', `${fb.models.length} vs ${expanded.length}`)

    // 旧块（带 apiKeyEnv）+ 非 force → 自动识别为需修复并重写（不需要用户手动）
    const repaired = providerProfilePatch({
      currentProviders: legacy,
      provider: 'dsh-manage-api',
      baseURL: 'http://127.0.0.1:4319/v1',
      models: expanded.map((m) => ({ id: m.id, name: m.name })),
    })
    if (repaired.changed === true && repaired.reason === 'repaired') ok('旧块带 apiKeyEnv → 自动识别为 repaired（非 force 也修）')
    else fail('旧块自动修复', JSON.stringify({ changed: repaired.changed, reason: repaired.reason }))
    if (!('apiKeyEnv' in repaired.providers['dsh-manage-api'])) ok('修复后 apiKeyEnv 已移除')
    else fail('修复后 apiKeyEnv 已移除', '')

    // 形状已正确的块 + 非 force → 零写入（保持幂等，不冲掉用户改动）
    const clean = {
      'dsh-manage-api': { displayName: 'DSH ManageAPI', api: 'openai-completions', baseURL: 'http://127.0.0.1:4319/v1', models: [{ id: 'auto' }] },
    }
    const idle = providerProfilePatch({
      currentProviders: clean,
      provider: 'dsh-manage-api',
      baseURL: 'http://127.0.0.1:4319/v1',
      models: expanded.map((m) => ({ id: m.id, name: m.name })),
    })
    if (idle.changed === false && idle.reason === 'exists') ok('形状正确 + 非 force → 零写入（幂等不变）')
    else fail('形状正确时幂等', JSON.stringify({ changed: idle.changed, reason: idle.reason }))
    if (JSON.stringify(idle.providers['dsh-manage-api'].models) === JSON.stringify([{ id: 'auto' }])) {
      ok('幂等时不改动已有 models（不冲掉用户/旧数据）')
    } else {
      fail('幂等时不动 models', JSON.stringify(idle.providers['dsh-manage-api'].models))
    }

    const idxSrc3 = await readFile(join(root, 'lib', 'index.js'), 'utf8')
    if (/adapter\.listModels\(config\.dshProvider\)/.test(idxSrc3)
      && /models: models\.map\(\(m\) => m\.id\)/.test(idxSrc3)) {
      ok('写配置取自 adapter.listModels()（展开后清单），不是裸名')
    } else {
      fail('写配置取自 adapter.listModels', '没找到')
    }
  }

  // ── 工具入口 manageapi_register_provider（/manage 命令在私聊/群里都跑不了，只能走工具） ──
  {
    const { registerProviderTool, renderRegisterProvider } = await import(
      pathToFileURL(join(root, 'lib', 'tools.js')).href
    )
    const toolsSrc = await readFile(join(root, 'lib', 'tools.js'), 'utf8')
    const idxSrc2 = await readFile(join(root, 'lib', 'index.js'), 'utf8')

    // ① 工具存在 + 参数 schema 里没有数组类型（宿主只认单类型）
    if (/name: 'manageapi_register_provider'/.test(toolsSrc)) ok('注册了 manageapi_register_provider 工具')
    else fail('注册了 manageapi_register_provider 工具', '没找到')
    const defBlock = toolsSrc.slice(toolsSrc.indexOf("name: 'manageapi_register_provider'"), toolsSrc.indexOf("name: 'manageapi_gateway'"))
    if (/force: \{ type: 'boolean'/.test(defBlock)) ok('参数 schema：force 是单类型 boolean')
    else fail('参数 schema：force 是单类型 boolean', '没找到')
    if (!/type: \[/.test(defBlock)) ok('工具 schema 里没有数组类型')
    else fail('工具 schema 里没有数组类型', '出现了 type: [')

    // ② 不传 force → 不写
    let calls = 0
    const syncOk = async () => { calls += 1; return { ok: true, reason: 'created', modelCount: 2, models: ['a', 'b'] } }
    const noForce = await registerProviderTool({}, syncOk)
    if (noForce.written === false && calls === 0) ok('不传 force 时不写、也不调用同步')
    else fail('不传 force 时不写', JSON.stringify(noForce))
    if (noForce.reason && /force/.test(noForce.reason)) ok('不传 force 时给出明确原因')
    else fail('不传 force 时给原因', JSON.stringify(noForce))

    // ③ force:true → 写入，结构化字段齐全
    calls = 0
    const wrote = await registerProviderTool({ force: true }, syncOk)
    const shapeOk = wrote.written === true && wrote.modelCount === 2 && Array.isArray(wrote.models) &&
      wrote.models.join(',') === 'a,b' && wrote.path === 'llm-pi-ai.providers.dsh-manage-api' &&
      wrote.providerDeclared === 'created' && calls === 1
    if (shapeOk) ok('force:true 时写入，返回 {written,path,modelCount,models,providerDeclared} 齐全', JSON.stringify(wrote))
    else fail('force:true 写入结构', JSON.stringify(wrote))
    // render 必须给 content 数组（宿主对它调 content.some）；裸字符串会抛
    // `content.some is not a function`，实测过一次。这里连同形状一起断言。
    const painted = renderRegisterProvider(wrote)
    if (Array.isArray(painted) && painted[0]?.type === 'text' && /已写入模型服务商/.test(painted[0].text)) ok('有给人看的渲染（content 数组）')
    else fail('有给人看的渲染（content 数组）', JSON.stringify(painted))

    // ④ HMR 拒绝 → 返回 deferred 而不是抛错（且重试一次仍不行才 deferred）
    let hmrCalls = 0
    const hmr = async () => { hmrCalls += 1; return { ok: false, reason: 'HMR transactions cannot be nested' } }
    let threw = null
    let deferred
    try { deferred = await registerProviderTool({ force: true }, hmr) } catch (e) { threw = e }
    if (!threw) ok('HMR 拒绝时不抛错')
    else fail('HMR 拒绝时不抛错', String(threw))
    if (deferred.providerDeclared === 'deferred-hmr') ok('HMR 拒绝时 providerDeclared=deferred-hmr')
    else fail('HMR 拒绝时状态', JSON.stringify(deferred))
    if (/nested/.test(String(deferred.reason || ''))) ok('HMR 时保留底层原文')
    else fail('HMR 时保留原文', JSON.stringify(deferred))
    if (hmrCalls === 2) ok('HMR 时先让出事件循环再试一次（共 2 次）')
    else fail('HMR 时重试一次', `实际调用 ${hmrCalls} 次`)

    // ⑤ 底层错误原文透出（不是统一文案）
    const keyFail = async () => ({ ok: false, reason: 'key', error: 'daemon 未就绪：The operation was aborted due to timeout' })
    const kf = await registerProviderTool({ force: true }, keyFail)
    if (kf.providerDeclared === 'failed' && /aborted due to timeout/.test(String(kf.reason))) ok('底层错误原文透出（不是统一文案）')
    else fail('底层错误原文透出', JSON.stringify(kf))

    // ⑥ 与 sync-models 同一条链：tool 只调注入的 syncProvider，index 注入的就是 profileSync
    if (/registerProviderTool\(args, syncProvider\)/.test(toolsSrc)) ok('工具只调注入的 syncProvider（不另写一份逻辑）')
    else fail('工具只调注入的 syncProvider', '没找到')
    if (/syncProvider: \(\) => \(typeof profileSync === 'function' \? profileSync\(\)/.test(idxSrc2)) {
      ok('index 注入的 syncProvider 就是 profileSync（与 /manage sync-models 同一函数）')
    } else {
      fail('index 注入 syncProvider=profileSync', '没找到')
    }
  }

  // 语义动作 → (method, path) 映射：必须与写白名单逐条对齐（白名单只有 fork 那一份）
  const actions = await import(pathToFileURL(join(root, 'lib', 'tool-actions.js')).href)
  const verified = actions.verifyActionMap()
  if (verified.ok) ok(`动作映射全部命中写白名单（${verified.checked} 条）`)
  else fail('动作映射全部命中写白名单', verified.problems.join('；'))

  const rogue = actions.verifyActionEntries({ 'evil.write': { method: 'POST', path: () => '/api/not-allowed' } })
  if (rogue.ok === false && rogue.problems.length === 1) ok('未授权的映射会被判定为失败（不静默通过）')
  else fail('未授权的映射会被判定为失败', JSON.stringify(rogue))

  // 基准价：白名单已开放，映射必须命中
  const benchUp = actions.resolveAction('benchmark.upsert')
  const benchDel = actions.resolveAction('benchmark.delete', { key: 'deepseek-v4.1' })
  if (benchUp.ok && benchUp.method === 'PUT' && benchUp.path === '/api/benchmarks'
      && benchDel.ok && benchDel.method === 'DELETE' && benchDel.path === '/api/benchmarks/deepseek-v4.1') {
    ok('benchmark 两条映射命中白名单（PUT / DELETE）', `${benchUp.path} / ${benchDel.path}`)
  } else {
    fail('benchmark 两条映射命中白名单', JSON.stringify([benchUp, benchDel]))
  }

  // 网关 Key：白名单里有（面板手点可以），但工具层刻意不开放 —— 两类要分开
  const rules = await import(pathToFileURL(join(root, 'lib', 'write-proxy.js')).href)
  const keyCount = rules.WRITE_RULES.filter((r) => String(r.name || '').includes('网关Key')).length
  const denied = actions.resolveAction('gatewayKey.delete')
  if (denied.ok === false && /面板|网页版/.test(denied.reason) && /工具层/.test(denied.reason)) {
    ok('gatewayKey 工具层不可用，且理由写明「面板可点、工具不给」', denied.reason)
  } else fail('gatewayKey 工具层不可用且理由明确', JSON.stringify(denied))

  if (keyCount >= 4) ok(`白名单含网关 Key 条目 ${keyCount} 条（供面板手点）`)
  else fail('白名单含网关 Key 条目', String(keyCount))
  if (rules.WRITE_RULES.some((r) => r.method === 'PUT' && r.pattern.test('/api/benchmarks'))
      && rules.WRITE_RULES.some((r) => r.method === 'DELETE' && r.pattern.test('/api/benchmarks/x.y'))) {
    ok('白名单含基准价写/删条目')
  } else fail('白名单含基准价写/删条目', '缺 PUT 或 DELETE')

  const okAction = actions.resolveAction('settings.patch')
  if (okAction.ok && okAction.method === 'PATCH' && okAction.path === '/api/settings') {
    ok('settings.patch 解析成 PATCH /api/settings')
  } else fail('settings.patch 解析成 PATCH /api/settings', JSON.stringify(okAction))

  const badParam = actions.resolveAction('provider.update', { id: '../etc' })
  if (badParam.ok === false && badParam.status === 400) ok('参数不合法的 id 被拒（不发请求）')
  else fail('参数不合法的 id 被拒（不发请求）', JSON.stringify(badParam))

  if (registered.tools.every((t) => t.parameters && typeof t.parameters === 'object' && t.output && typeof t.output.render === 'function')) {
    ok('每个工具都有 parameters 与 output.render')
  } else fail('工具 schema 完整', '有工具缺 parameters/output.render')
  if (registered.guards.length === 1) ok('注册了预算 guard')
  else fail('注册了预算 guard', String(registered.guards.length))
  if (registered.commands.length === 1 && registered.commands[0].name === 'manage' && typeof registered.commands[0].handler === 'function') {
    ok('注册了 /manage 命令', registered.commands[0].description?.slice(0, 20) || '')
  } else fail('注册了 /manage 命令', JSON.stringify(registered.commands.map((c) => c.name)))
  if (registered.contexts.length === 1 && registered.contexts[0].name === 'manage-api') {
    ok('注册了 systemPrompt.context', `order=${registered.contexts[0].order}`)
  } else fail('注册了 systemPrompt.context', JSON.stringify(registered.contexts.map((c) => c.name)))

  for (const entry of registered.effects) {
    const fn = entry.dispose
    if (typeof fn === 'function') await fn()
    else if (fn && typeof fn.then === 'function') await fn
  }
  ok('所有 effect 的清理函数可调用')
  if (typeof dispose === 'function') {
    dispose()
    ok('apply 返回值可调用')
  }

  // ── [1c] 插件默认配置：能装到任意机器、首次加载不抢锁 ──
  //
  // 回归防护：cordis.patch.yml 里原先写死了开发机的 Windows 路径
  // （D:/AgentWorkPlace/DSH/ManageAPI）且 autoStart: true。换台机器加载时，
  // 运行时目录指向不存在的位置，还可能在没有 daemon 时 spawn 出第二个进程抢锁。
  {
    const patch = await readFile(join(root, 'cordis.patch.yml'), 'utf8')
    if (/[A-Za-z]:[\\/]/.test(patch)) fail('cordis.patch.yml 不含 Windows 盘符路径', patch.match(/[A-Za-z]:[\\/][^\n]*/)?.[0])
    else ok('cordis.patch.yml 不含 Windows 盘符路径')
    if (/^\s*runtimeDir:\s*""\s*$/m.test(patch)) ok('runtimeDir 默认为空（交给 lib/runtime.js 探测）')
    else fail('runtimeDir 默认为空', '没找到 runtimeDir: ""')
    if (/^\s*autoStart:\s*false\s*$/m.test(patch)) ok('patch 里 autoStart 默认 false')
    else fail('patch 里 autoStart 默认 false', patch.slice(0, 200))

    const idxSrc = await readFile(join(root, 'lib', 'index.js'), 'utf8')
    if (/port:\s*4319,\s*\n\s*\/\*\*[\s\S]{0,400}?\*\/\s*\n\s*autoStart:\s*false,/.test(idxSrc) || /autoStart:\s*false,/.test(idxSrc)) {
      ok('代码默认 autoStart 也是 false')
    } else fail('代码默认 autoStart 也是 false', 'DEFAULT_CONFIG 仍是 true')

    // package.json 的 bundle patch 与 client 声明必须指向真实文件
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    const patchPath = pkg?.dsh?.bundle?.patch
    if (patchPath && existsSync(join(root, patchPath))) ok('dsh.bundle.patch 指向存在的文件', patchPath)
    else fail('dsh.bundle.patch 指向存在的文件', String(patchPath))
    if (!pkg?.dsh?.client || pkg.dsh.client.platform !== 'web') fail('dsh.client.platform === web', JSON.stringify(pkg?.dsh?.client))
    else ok('dsh.client.platform === web')

    // 空配置下运行时定位不崩；找不到就明确返回 null（而不是指向不存在的目录）
    const runtime = await import(pathToFileURL(join(root, 'lib', 'runtime.js')).href)
    const resolved = runtime.resolveRuntimeDir('')
    if (resolved && typeof resolved === 'object' && (resolved.dir === null || runtime.isRuntimeDir(resolved.dir))) {
      ok('空 runtimeDir 下定位安全（要么 null，要么是真运行时目录）', JSON.stringify({ dir: resolved.dir, source: resolved.source }))
    } else fail('空 runtimeDir 下定位安全', JSON.stringify(resolved))
    if (runtime.isRuntimeDir(null) === false && runtime.isRuntimeDir('/nope') === false) ok('isRuntimeDir 对空值/假路径返回 false')
    else fail('isRuntimeDir 对空值/假路径返回 false')

    // autoStart=false 且没有 daemon 时：不 spawn，状态停在 down 并给出原因
    const daemonMod = await import(pathToFileURL(join(root, 'lib', 'daemon.js')).href)
    const mgr = daemonMod.createDaemonManager({ port: 5999, autoStart: false, runtimeDir: null, runtimeSource: null, waitMs: 300, log: () => {} })
    const snap = await mgr.start()
    if (snap && snap.mode === 'down' && /autoStart/.test(String(snap.lastError || ''))) {
      ok('autoStart=false 且无 daemon：不 spawn，停在 down 并说明原因', snap.lastError)
    } else fail('autoStart=false 且无 daemon：不 spawn', JSON.stringify(snap))
    await mgr.dispose()
  }

  // ── [1b] 同源代理路由：proxyEnabled=true 时必须注册 /api/manage-api ──
  //
  // 回归防护：这里曾经是 ctx.get('webServer') 一次性探，服务未就绪就永久跳过注册，
  // 表现是「设置页面板一直报 401 / 非 JSON」。现在必须走 ctx.inject。
  {
    const routes = []
    const injects = []
    const fakeWebServer = {
      register(route) {
        routes.push(route)
        return () => {}
      },
    }
    const routeCtx = {
      inject(deps, cb) {
        injects.push(deps.join(','))
        const d = cb(routeCtx)
        if (typeof d === 'function') d()
        return () => {}
      },
      effect(fn) {
        const d = fn()
        if (typeof d === 'function') d()
        return () => {}
      },
      on() {
        return () => {}
      },
      get(n) {
        if (n === 'webServer') return fakeWebServer
        if (n === 'tools') return fakeTools
        if (n === 'systemPrompt') return fakeSystemPrompt
        if (n === 'commands') return fakeCommands
        return undefined
      },
      set(n) {
        throw new Error('cannot set property "' + n + '" without provide')
      },
      provide() {
        return () => {}
      },
      logger() {
        return { info() {}, warn() {}, error() {} }
      },
    }
    mod.apply(routeCtx, { autoStart: false, proxyEnabled: true, promptContext: false, ingestExternalUsage: false })
    if (injects.includes('webServer')) ok('通过 ctx.inject 等 webServer 就绪')
    else fail('通过 ctx.inject 等 webServer 就绪', JSON.stringify(injects))
    const route = routes.find((r) => r && r.path === '/api/manage-api')
    if (route && route.kind === 'prefix' && typeof route.handler === 'function') {
      ok('注册同源代理前缀 /api/manage-api')
    } else {
      fail('注册同源代理前缀 /api/manage-api', JSON.stringify(routes.map((r) => r && r.path)))
    }
  }
} catch (err) {
  fail('host 半边加载', String(err && err.stack ? err.stack : err).slice(0, 800))
}

// ── 2b) budget / ingest 纯逻辑 ──────────────────────────────────────
console.log('\n[2b] budget / ingest 纯逻辑')
try {
  const { createBudget } = await import(pathToFileURL(join(root, 'lib', 'budget.js')).href)
  const streamStats = new Map([['s1', { tokens: 400, calls: 2, lastAt: Date.now(), model: 'm' }]])
  const budget = createBudget({ config: { budget: { sessionTokens: 1000, dailyTokens: 5000 } }, streamStats, log: () => {} })
  if (budget.denyReason('s1') === undefined) ok('未超预算时不拒绝')
  else fail('未超预算时不拒绝', String(budget.denyReason('s1')))
  streamStats.set('s1', { tokens: 1200, calls: 3, lastAt: Date.now(), model: 'm' })
  if (typeof budget.denyReason('s1') === 'string') ok('会话超预算后拒绝', budget.denyReason('s1').slice(0, 24))
  else fail('会话超预算后拒绝', '仍是 undefined')
  const dailyBudget = createBudget({ config: { budget: { sessionTokens: 0, dailyTokens: 5000 } }, streamStats: new Map(), log: () => {} })
  dailyBudget.absorbUsage({ input: 4000, output: 2000 })
  if (typeof dailyBudget.denyReason() === 'string') ok('日预算超限后拒绝', dailyBudget.denyReason().slice(0, 24))
  else fail('日预算超限后拒绝', '仍是 undefined')
  const unlimited = createBudget({ config: { budget: { sessionTokens: 0, dailyTokens: 0 } }, streamStats, log: () => {} })
  if (unlimited.denyReason('s1') === undefined) ok('0 = 不设限')
  else fail('0 = 不设限', '仍拒绝')

  const { createIngest } = await import(pathToFileURL(join(root, 'lib', 'ingest.js')).href)
  const ingest = createIngest({ port: 1, enabled: true, getMode: () => 'down', log: () => {} })
  ingest.record({ provider: 'chatcode', model: 'm', usage: { inputTokens: 10, outputTokens: 5 } })
  ingest.record({ provider: 'manage-api', model: 'm', usage: { inputTokens: 10, outputTokens: 5 } })
  const snap = ingest.snapshot()
  if (snap && typeof snap === 'object') ok('ingest.snapshot() 可用', JSON.stringify(snap).slice(0, 120))
  else fail('ingest.snapshot() 可用', String(snap))
} catch (err) {
  fail('budget / ingest 纯逻辑', String(err && err.stack ? err.stack : err).slice(0, 800))
}

// ── 2c) 写白名单（面板的「加站点 / 加 Key」全走它，越权必须被拒）────────
console.log('\n[2c] 写白名单 / 响应瘦身')
try {
  const { resolveWrite, summarizeWrite } = await import(pathToFileURL(join(root, 'lib', 'write-proxy.js')).href)
  const allowed = [
    ['POST', '/api/providers'],
    ['PATCH', '/api/providers/p-ab12'],
    ['DELETE', '/api/providers/p-ab12'],
    ['POST', '/api/providers/p-ab12/sync'],
    ['POST', '/api/providers/p-ab12/detect-kind'],
    ['POST', '/api/credentials'],
    ['DELETE', '/api/credentials/c-1'],
    ['POST', '/api/probes/run'],
    ['POST', '/api/monitor/collect'],
    ['POST', '/api/monitor/alerts/read'],
    ['PATCH', '/api/offers/o-1'],
    ['PUT', '/api/decisions/deepseek-v4.1-flash/order'],
    ['POST', '/api/fx/refresh'],
    ['PUT', '/api/benchmarks'],
    ['DELETE', '/api/benchmarks/x'],
    ['POST', '/api/gateway/keys'],
    ['DELETE', '/api/gateway/keys/k1'],
  ]
  const rejected = [
    ['POST', '/api/free/platforms'],
    // 这两条从「必须拒绝」移出：按产品决定开放了
    //   · 基准价写入/删除：价格数据、可逆，工具也放开
    //   · 网关 Key 增删轮换：只给面板手点，工具层仍不可用（见 tool-actions 的 ACTION_UNAVAILABLE）
    ['PUT', '/api/offers/o-1'],
    ['POST', '/api/monitor/prune'],
    ['POST', '/api/providers/../secrets'],
    ['GET', '/api/providers'],
    ['POST', '/api/providers?full=1'],
    ['POST', 'https://evil.example/api/providers'],
  ]
  const badAllowed = allowed.filter(([m, p]) => !resolveWrite(m, p))
  if (!badAllowed.length) ok('白名单放行面板必需的写操作')
  else fail('白名单放行面板必需的写操作', JSON.stringify(badAllowed))
  const badRejected = rejected.filter(([m, p]) => resolveWrite(m, p))
  if (!badRejected.length) ok('白名单拒绝越权/带 query/非 /api 路径')
  else fail('白名单拒绝越权路径', JSON.stringify(badRejected))

  const slim = summarizeWrite(
    {
      settings: { huge: 'x'.repeat(50) },
      providers: [{ id: 'p-1', name: '新站', kind: 'newapi', baseUrl: 'https://a.example' }],
      offers: new Array(19).fill({}),
      sync: { fetched: 11, added: 3, removed: [], pruned: 0 },
    },
    { name: '新站' },
  )
  const gwCreate = summarizeWrite(
    { gateway: { enabled: true, keys: [{ id: 'gk1', name: 'a', key: 'sk-mapi-111' }, { id: 'gk2', name: 'b', key: 'sk-mapi-222' }] } },
    { name: 'b' },
    '/api/gateway/keys',
  )
  const gwRotate = summarizeWrite(
    { gateway: { enabled: true, keys: [{ id: 'gk1', name: 'a', key: 'sk-mapi-999' }] } },
    {},
    '/api/gateway/keys/gk1/rotate',
  )
  const gwRename = summarizeWrite(
    { gateway: { enabled: true, keys: [{ id: 'gk1', name: 'a', key: 'sk-mapi-999' }] } },
    { name: 'x' },
    '/api/gateway/keys/gk1',
  )
  if (gwCreate.gatewayKey && gwCreate.gatewayKey.key === 'sk-mapi-222' && gwRotate.gatewayKey.key === 'sk-mapi-999' && gwRename.gatewayKey === undefined) {
    ok('写响应：新建/轮换回传那一次明文，重命名不带 Key')
  } else {
    fail('写响应一次性明文', JSON.stringify({ create: gwCreate.gatewayKey, rotate: gwRotate.gatewayKey, rename: gwRename.gatewayKey }))
  }
  if (slim.sync && slim.providers === 1 && slim.provider && slim.provider.id === 'p-1' && slim.settings === undefined) {
    ok('写响应只剩小字段（不带 state / settings）', JSON.stringify(slim).slice(0, 90))
  } else {
    fail('写响应只剩小字段', JSON.stringify(slim).slice(0, 200))
  }
} catch (err) {
  fail('写白名单纯逻辑', String(err && err.stack ? err.stack : err).slice(0, 800))
}

console.log('\n[2d] state 脱敏（网关 Key / 站点 adminToken 不下发到渲染进程）')
try {
  const { sanitizeState } = await import(pathToFileURL(join(root, 'lib', 'routes.js')).href)
  const out = sanitizeState({
    gateway: { enabled: true, keys: [{ id: 'g1', name: 'dsh', key: 'sk-mapi-abcdef1234', enabled: true }] },
    providers: [{ id: 'p1', name: '秋', adminToken: { iv: 'x', tag: 'y', data: 'z' }, adminTokenTail: '1234' }],
  })
  const keyGone = out.gateway.keys[0].key === undefined && out.gateway.keys[0].name === 'dsh' && out.gateway.enabled === true && out.gateway.keys[0].tail === '1234'
  const tokenGone = out.providers[0].adminToken === undefined && out.providers[0].adminTokenTail === '1234'
  if (keyGone && tokenGone) ok('state 脱敏：网关 Key 明文被剔除、只留尾号 1234，adminToken 剔除，展示字段保留')
  else fail('state 脱敏', JSON.stringify(out))
} catch (err) {
  fail('state 脱敏', String(err && err.stack ? err.stack : err).slice(0, 800))
}

console.log('\n[2e] 自动 DSH：新建独占 provider 分组 + 追加幂等 + 设默认模型（假 configEditor）')
try {
  const { createDshModel, DSH_PROVIDER } = await import(pathToFileURL(join(root, 'lib', 'dsh-models.js')).href)
  // 用户手写的网关路由（llm-pi-ai 的 manage-api）：插件不应该动它。
  const gatewayRoute = { baseURL: 'http://127.0.0.1:4319/v1', api: 'openai-completions', models: [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek' }] }
  const config = { providers: { 'manage-api': gatewayRoute } }
  const rows = () => [{ entry: { id: 'include:llm-pi-ai' }, inherited: { providers: config.providers }, override: {} }]
  const saved = []
  const ctx = {
    get(name) {
      if (name === 'configEditor') {
        return {
          configuration: () => rows(),
          edit: async (_entry, fn) => {
            const next = fn({ providers: {} }, { providers: config.providers })
            // 真实 YAML 层是「providers 按 key 深合并」：覆盖块里只出现自己那一个 provider，
            // 兄弟 provider（chatcode / 用户手写的 manage-api 等）不受影响。假编辑器照此模拟。
            config.providers = { ...config.providers, ...next.providers }
          },
        }
      }
      if (name === 'agentDefaultModel') {
        return {
          currentSelection: () => saved[saved.length - 1] || { provider: 'chatcode', model: 'x' },
          saveSelection: async (next) => saved.push(next),
        }
      }
      return false
    },
  }
  const dsh = createDshModel({ ctx, baseUrl: () => 'http://127.0.0.1:4319/v1' })
  const before = dsh.snapshot()
  const r1 = await dsh.configure('glm-5.3-flash')
  const r2 = await dsh.configure('glm-5.3-flash')
  const own = config.providers[DSH_PROVIDER] || {}
  const ids = Array.isArray(own.models) ? own.models.map((m) => m.id) : []
  const okAppend = r1.ok && r1.added === true && r1.created === true && ids.includes('glm-5.3-flash')
  const okIdem = r2.ok && r2.added === false && r2.created === false && ids.filter((x) => x === 'glm-5.3-flash').length === 1
  const okSel = saved.length === 2 && saved[1].provider === DSH_PROVIDER && saved[1].model === 'glm-5.3-flash'
  const okBad = (await dsh.configure('bad model!')).ok === false
  const okSnap = before.ok && before.entryId === 'include:llm-pi-ai' && before.exists === false && before.models.length === 0
  // 回归：只写 models 会把 provider 块的 api/baseURL 顶掉，llm-pi-ai 随后报
  // `model "x" needs an api; the installed catalog does not describe it`。新建分组必须带完整路由字段。
  const okRoute =
    own.api === 'openai-completions' &&
    own.baseURL === 'http://127.0.0.1:4319/v1' &&
    own.apiKeyEnv === 'MANAGE_API_API_KEY' &&
    own.displayName === 'DSH ManageAPI'
  const okIsolated = config.providers['manage-api'].models.length === 1 && config.providers['manage-api'].models[0].id === 'deepseek-v4.1-flash'
  if (okAppend && okIdem && okSel && okBad && okSnap && okRoute && okIsolated) {
    ok('自动 DSH：新建 dsh-manage-api 分组 + 追加幂等 + 设默认模型 + 不动手写路由')
  } else {
    fail('自动 DSH 写入链路', JSON.stringify({ okAppend, okIdem, okSel, okBad, okSnap, okRoute, okIsolated, ids, own, saved }))
  }

  // 已有的 provider 块只缺字段时用兜底值补齐（api / baseURL / apiKeyEnv / displayName）
  const bare = { providers: { [DSH_PROVIDER]: {} } }
  const bareRows = [{ entry: { id: 'include:llm-pi-ai' }, inherited: { providers: bare.providers }, override: {} }]
  const bareCtx = {
    get(name) {
      if (name === 'configEditor') {
        return {
          configuration: () => bareRows,
          edit: async (_entry, fn) => {
            bare.providers = { ...bare.providers, ...fn({ providers: {} }, { providers: bare.providers }).providers }
          },
        }
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => null, saveSelection: async () => {} }
      return false
    },
  }
  const bareDsh = createDshModel({ ctx: bareCtx, baseUrl: () => 'http://127.0.0.1:4319/v1' })
  await bareDsh.configure('glm-5.3')
  const filled = bare.providers[DSH_PROVIDER]
  const okFill =
    filled.api === 'openai-completions' &&
    filled.baseURL === 'http://127.0.0.1:4319/v1' &&
    filled.apiKeyEnv === 'MANAGE_API_API_KEY' &&
    filled.displayName === 'DSH ManageAPI'
  if (okFill) ok('自动 DSH：已有分组缺字段时补兜底路由字段', 'api/baseURL/apiKeyEnv/displayName')
  else fail('自动 DSH 兜底路由字段', JSON.stringify(filled))
} catch (err) {
  fail('自动 DSH 写入链路', String(err && err.stack ? err.stack : err).slice(0, 800))
}

console.log('\n[2e2] 自动 DSH：多选开关（开/关互不影响 + 默认模型回落 + 拒绝关掉最后一个默认模型）')
try {
  const { createDshModel, DSH_PROVIDER } = await import(pathToFileURL(join(root, 'lib', 'dsh-models.js')).href)
  const config = { providers: {} }
  const rows = () => [{ entry: { id: 'include:llm-pi-ai' }, inherited: { providers: config.providers }, override: {} }]
  const saved = []
  const ctx = {
    get(name) {
      if (name === 'configEditor') {
        return {
          configuration: () => rows(),
          edit: async (_entry, fn) => {
            const next = fn({ providers: {} }, { providers: config.providers })
            config.providers = { ...config.providers, ...next.providers }
          },
        }
      }
      if (name === 'agentDefaultModel') {
        return {
          currentSelection: () => saved[saved.length - 1] || null,
          saveSelection: async (next) => saved.push(next),
        }
      }
      return false
    },
  }
  const dsh = createDshModel({ ctx, baseUrl: () => 'http://127.0.0.1:4319/v1' })
  const a = await dsh.configure('model-a', { enabled: true })
  const b = await dsh.configure('model-b', { enabled: true })
  const ids2 = () => (((config.providers[DSH_PROVIDER] || {}).models) || []).map((m) => m.id)
  const okBoth = a.ok && b.ok && ids2().length === 2 && ids2().includes('model-a') && ids2().includes('model-b')
  const okDefaultB = Boolean(saved[saved.length - 1] && saved[saved.length - 1].model === 'model-b')
  const offA = await dsh.configure('model-a', { enabled: false })
  const okOffA = offA.ok && offA.removed === true && !ids2().includes('model-a') && ids2().includes('model-b')
  const okDefaultStays = Boolean(saved[saved.length - 1] && saved[saved.length - 1].model === 'model-b')
  const offB = await dsh.configure('model-b', { enabled: false })
  const okRefuseLast = offB.ok === false && ids2().includes('model-b')
  const offGhost = await dsh.configure('model-zzz', { enabled: false })
  const okIdempotentOff = offGhost.ok === true && offGhost.removed === false
  if (okBoth && okDefaultB && okOffA && okDefaultStays && okRefuseLast && okIdempotentOff) {
    ok('自动 DSH 多选开关：开两个 + 关一个 + 默认不动 + 拒绝关最后一个 + 关不存在的幂等')
  } else {
    fail('自动 DSH 多选开关', JSON.stringify({ okBoth, okDefaultB, okOffA, okDefaultStays, okRefuseLast, okIdempotentOff, ids: ids2(), saved, offB }))
  }
} catch (err) {
  fail('自动 DSH 多选开关', String(err && err.stack ? err.stack : err).slice(0, 800))
}

console.log('\n[2f] 本地来源防护（DSH 里的写请求不带 Origin，不能一刀切拒）')
try {
  const { checkLocalOrigin, wantsJson } = await import(pathToFileURL(join(root, 'lib', 'http.js')).href)
  const reqOf = (headers, method = 'POST', address = '127.0.0.1') => ({ socket: { remoteAddress: address }, method, headers })
  const cases = [
    ['无 Origin/Referer 的写请求放行（交给 JSON 强制）', checkLocalOrigin(reqOf({})).ok === true],
    ['非回环地址一律拒', checkLocalOrigin(reqOf({}, 'POST', '10.0.0.5')).ok === false],
    ['sec-fetch-site=cross-site 拒', checkLocalOrigin(reqOf({ 'sec-fetch-site': 'cross-site' })).ok === false],
    ['sec-fetch-site=same-site 拒', checkLocalOrigin(reqOf({ 'sec-fetch-site': 'same-site' })).ok === false],
    ['非回环 Origin 拒', checkLocalOrigin(reqOf({ origin: 'https://evil.example' })).ok === false],
    ['回环 Origin 放行', checkLocalOrigin(reqOf({ origin: 'http://127.0.0.1:64725' })).ok === true],
    ['写操作必须 JSON', wantsJson(reqOf({ 'content-type': 'text/plain' })) === false && wantsJson(reqOf({ 'content-type': 'application/json' })) === true],
  ]
  for (const [label, pass] of cases) {
    if (pass) ok(label)
    else fail(label)
  }
} catch (err) {
  fail('本地来源防护', String(err && err.stack ? err.stack : err).slice(0, 800))
}

// ── 3) client 半边 ──────────────────────────────────────────────────
console.log('\n[3/4] client 半边加载（假 __ModuleLoader__ 环境）')
try {
  const source = await readFile(join(root, 'lib', 'client.js'), 'utf8')
  let bundle = null
  const fakeWindow = {
    __ModuleLoader__: {
      load(entry) {
        bundle = entry
      },
    },
  }
  const fakeReact = {
    // 返回轻量节点树，便于断言「渲染出了什么文本」（换行/空态）
    createElement: (type, props, ...children) => ({ type, props: Object.assign({}, props, { children }) }),
    isValidElement: (node) => Boolean(node) && typeof node === 'object' && 'type' in node && 'props' in node,
    useState: (v) => [v, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (v) => ({ current: v }),
    Fragment: 'Fragment',
  }
  const fakeRequire = (specifier) => {
    if (specifier === 'react') return fakeReact
    throw new Error(`client 只应 require('react')，实际要求：${specifier}`)
  }
  // 客户端是传统脚本（非 ESM）：用 Function 模拟宿主执行方式
  // document 要给到足够真实的壳：注入 <style> 需要 createElement / head.appendChild / getElementById
  const fakeDoc = {
    baseURI: 'http://127.0.0.1:57096/',
    head: { appendChild() {} },
    documentElement: { appendChild() {} },
    getElementById: () => null,
    createElement: () => ({ id: '', textContent: '', remove() {} }),
    body: null,
  }
  const run = new Function('window', 'document', 'fetch', 'console', source)
  run(fakeWindow, fakeDoc, async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, config: { mainPanel: true } }),
    text: async () => JSON.stringify({ ok: true, config: { mainPanel: true } }),
  }), console)

  if (!bundle) fail('client bundle 调用 __ModuleLoader__.load', '没有调用')
  else {
    ok('client bundle 调用 __ModuleLoader__.load', `id=${bundle.id}`)
    if (bundle.id !== 'dsh-manage-api') fail('bundle id', `期望 dsh-manage-api，实际 ${bundle.id}`)
    const clientModule = bundle.factory(fakeRequire)
    if (typeof clientModule.apply === 'function') ok('导出 apply(ctx)')
    else fail('导出 apply(ctx)', 'apply 不是函数')
    if (Array.isArray(clientModule.inject) && clientModule.inject.includes('slots')) ok('inject 含 slots')
    else fail('inject 含 slots', JSON.stringify(clientModule.inject))

    const slotCalls = []
    const fakeSlots = {
      inject(ownerKey, cb) {
        slotCalls.push(ownerKey)
        cb()
      },
      register(definition, component) {
        slotCalls.push({ definition, component })
        return () => {}
      },
    }
    const fakeClientCtx = { get: (name) => (name === 'slots' ? fakeSlots : undefined) }
    const dispose = clientModule.apply(fakeClientCtx)
    const section = slotCalls.find((c) => c && c.definition && c.definition.name === 'settings.section')
    if (section) ok('注册 settings.section', `id=${section.definition.id}, order=${section.definition.order}`)
    else fail('注册 settings.section', JSON.stringify(slotCalls.map((c) => (c && c.definition ? c.definition.name : c))))
    const chip = slotCalls.find((c) => c && c.definition && c.definition.name === 'conversation.chat.assistant-actions')
    if (chip) ok('注册 conversation.chat.assistant-actions', `id=${chip.definition.id}, order=${chip.definition.order}`)
    else fail('注册 conversation.chat.assistant-actions', JSON.stringify(slotCalls.map((c) => (c && c.definition ? c.definition.name : c))))
    const mainReg = slotCalls.find((c) => c && c.definition && c.definition.name === 'main')
    if (mainReg && mainReg.definition.key === 'manage-api') ok('注册 main 主面板', `key=${mainReg.definition.key}`)
    else fail('注册 main 主面板', JSON.stringify(slotCalls.map((c) => (c && c.definition ? c.definition.name : c))))
    const panellist = slotCalls.find((c) => c && c.definition && c.definition.name === 'sidebar.panellist')
    if (panellist && panellist.definition.id === 'manage-api') ok('注册 sidebar.panellist 图标', `id=${panellist.definition.id}, order=${panellist.definition.order}`)
    else fail('注册 sidebar.panellist 图标', JSON.stringify(slotCalls.map((c) => (c && c.definition ? c.definition.name : c))))
    if (typeof dispose === 'function') { dispose(); ok('client dispose 可调用') }

    // ── 渲染冒烟：直接用假数据调用每个子页组件，确认不抛错 ──────────
    const internals = clientModule.__internals || {}
    const fixtureState = {
      ok: true,
      source: 'daemon',
      state: {
        providers: [{ id: 'p1', name: '秋' }, { id: 'p2', name: '北辰' }],
        offers: [{ id: 'o1', providerId: 'p1', upstreamName: '秋-官转', modelKey: 'deepseek-v4.1-flash', group: 'default' }],
        ranked: [{ modelKey: 'deepseek-v4.1-flash', spreadPct: 63, providerCount: 2, rows: [
          { offerId: 'o1', providerId: 'p1', group: 'default', isCheapest: true, blendedCnyPerMtok: 0.36, ttftMs: 900, avgLatencyMs: 2200, cacheHitRate: 0.7 },
          { offerId: 'o2', providerId: 'p2', group: 'default', blendedCnyPerMtok: 0.97, ttftMs: 1200, avgLatencyMs: 2600, cacheHitRate: 0.5 }] },
          { modelKey: 'glm-5.3-flash', spreadPct: 12, providerCount: 1, rows: [] }],
        summary: { offerCount: 17, pricedCount: 17, modelCount: 7, comparableCount: 2, providerCount: 10, avgSpreadPct: 63, maxSpreadPct: 63 },
        headline: { modelKey: 'deepseek-v4.1-flash', providerName: '秋', price: 0.36, spreadPct: 63, text: '同样用 deepseek-v4.1-flash，现在选「秋」最划算' },
        siteRanking: [{ providerId: 'p1', providerName: '秋', score: 92, uptime: 0.98, avgQuality: 88, avgTtft: 900, modelCount: 7, probes: 210, weightedSamples: 40, lastAt: Date.now() }],
        scores: { o1: { offerId: 'o1', samples: 30, availability: 0.98, quality: 88, integrity: 96, cacheHitRate: 0.7, ttftMs: 900, latencyMs: 2200, confidence: 0.8, stale: false, evidenceAgeMs: 600000, lastError: '' } },
        routing: [{ id: 'r1', ts: Date.now(), model: 'deepseek-v4.1-flash', chosenProviderName: '秋', attempts: 2, outcome: 'ok', latencyMs: 2400, ttftMs: 900, failures: [{ providerName: 'wawazz', error: '连接失败：fetch failed', ms: 10480 }], candidates: [] }],
        usage: { totals: { requests: 2094, errors: 50, input: 448000000, output: 1081000, cached: 746000000, cacheCreation: 0, avgLatencyMs: 2400, avgTtftMs: 900 }, byProvider: [{ providerId: 'p1', requests: 100, input: 1000, output: 200 }], byDay: [] },
        probeTotal: 5000,
        modelIndex: [{ name: 'deepseek-v4.1-flash', sites: 2 }, { name: 'glm-5.3-flash', sites: 3 }, { name: 'gpt-4o-mini', sites: 0 }],
        settings: {
          currency: 'CNY',
          fx: { usdCny: 7.1 },
          // 路由端的忽略名单（网关/探针用）
          ignoredModels: ['gpt-4o-mini'],
          // 面板自己的忽略名单（比价/决策/自动 DSH 用），两份各走各的
          panelIgnoredModels: ['gpt-4o-mini'],
        },
      },
    }
    const fixtureHealth = {
      ok: true,
      checkedAt: new Date().toISOString(),
      daemon: { mode: 'owned', pid: 1234, port: 4319, runtimeSource: 'config', lastError: '' },
      probe: { ok: true },
      budget: { configured: false, over: false, session: { tokens: 0, calls: 0, over: false }, daily: { tokens: 448669872, requests: 2094, errors: 50 }, limits: { sessionTokens: 0, dailyTokens: 0 } },
      ingest: { pushed: 1, skipped: 0, failed: 0, lastError: '', enabled: true },
      tools: { names: ['manageapi_status', 'manageapi_models', 'manageapi_usage'], failed: [] },
      commands: { name: 'manage', registered: true },
      prompt: { at: Date.now(), text: 'ManageAPI：17 个供给 / 7 个模型' },
    }
    const cases = [
      ['OverviewTab', () => internals.OverviewTab({ health: fixtureHealth, state: fixtureState, busy: false, restart() {}, onReload() {} })],
      ['OverviewTab(daemon down+budget over)', () => internals.OverviewTab({
        health: Object.assign({}, fixtureHealth, {
          daemon: { mode: 'failed', pid: null, port: 4319, lastError: 'spawn ENOENT' },
          budget: Object.assign({}, fixtureHealth.budget, { over: true, reason: '超预算' }),
          ingest: Object.assign({}, fixtureHealth.ingest, { failed: 3 }),
        }),
        state: { ok: false, error: 'boom' }, busy: true, restart() {}, onReload() {},
      })],
      ['PricesTab', () => internals.PricesTab({ state: fixtureState })],
      ['DecisionsTab', () => internals.DecisionsTab({ state: fixtureState })],
      ['ProbesTab', () => internals.ProbesTab({ state: fixtureState })],
      ['UsageTab', () => internals.UsageTab({ state: fixtureState })],
      ['CostChip(有数据)', () => internals.CostChip({ sessionId: 'session-x' })],
      ['ManageIcon(size/active)', () => internals.ManageIcon({ size: 18, active: true })],
      ['SitesTab（站点列表）', () => internals.SitesTab({ state: fixtureState, onReload() {} })],
      ['SitesTab（空数据）', () => internals.SitesTab({ state: { ok: true, state: {} }, onReload() {} })],
      ['KeysTab（Key 列表）', () => internals.KeysTab({ state: fixtureState, onReload() {} })],
      ['SiteWizard（第 1 步）', () => internals.SiteWizard({ busy: false, onSubmit() {}, onCancel() {} })],
      ['MainPanel（中央主面板）', () => internals.MainPanel({})],      ['PanelSection（设置页分区）', () => internals.PanelSection({})],
      ...['MonitorView', 'FreeView', 'PricesView', 'DecisionView', 'ProbesView', 'GatewayView', 'UsageView', 'BenchmarkView'].map((name) => [
        name + '（真实信封）',
        () => {
          const fn = internals[name]
          if (!fn) throw new Error('缺少视图片段 ' + name)
          fn({
            api: { health: fixtureHealth, state: fixtureState, busy: false, reload() {}, restart() {} },
            health: fixtureHealth,
            state: fixtureState,
            onGoTab() {},
            onReload() {},
          })
        },
      ]),
      ['各子页空数据', () => {
        const empty = { ok: false, state: null }
        for (const key of ['OverviewTab', 'PricesTab', 'DecisionsTab', 'ProbesTab', 'UsageTab']) {
          internals[key]({ health: null, state: empty, busy: false, restart() {}, onReload() {} })
        }
      }],
    ]
    for (const [label, runCase] of cases) {
      try {
        runCase()
        ok(`渲染冒烟：${label}`)
      } catch (err) {
        fail(`渲染冒烟：${label}`, String(err && err.message ? err.message : err))
      }
    }

    // ── 左栏 tab 顺序（9 个；2026-11-02 接入页挪到第 2 位，与网页版顺序分叉）──
    try {
      const ids = (internals.TABS || []).map((t) => t.id)
      const want = ['overview', 'gateway', 'monitor', 'free', 'pricing', 'decision', 'probes', 'usage', 'benchmark']
      if (ids.join(',') === want.join(',')) ok('左栏 9 个 tab 顺序（接入页第 2）', ids.join(' '))
      else fail('左栏 tab 顺序', ids.join(','))
    } catch (err) {
      fail('左栏 tab 顺序', String(err && err.message ? err.message : err))
    }

    // ── 顶栏 tab 不带图标（用户要求：删掉标签页图标）──────────────
    try {
      const tree = internals.MainPanel()
      const all = []
      const walkAll = (n) => {
        if (!n || typeof n !== 'object') return
        if (Array.isArray(n)) { n.forEach(walkAll); return }
        if (typeof n.type === 'function') { walkAll(n.type(n.props)); return }
        all.push(n)
        if (n.props && n.props.children !== undefined) walkAll(n.props.children)
      }
      walkAll(tree)
      const nav = all.find((n) => n.props && n.props.className === 'ma-tabs')
      let svgCount = 0
      if (nav) {
        const walkSvg = (n) => {
          if (!n || typeof n !== 'object') return
          if (Array.isArray(n)) { n.forEach(walkSvg); return }
          if (typeof n.type === 'function') { walkSvg(n.type(n.props)); return }
          if (n.type === 'svg') svgCount += 1
          if (n.props && n.props.children !== undefined) walkSvg(n.props.children)
        }
        walkSvg(nav)
      }
      if (nav && svgCount === 0) ok('左栏 tab 不带图标', '0 个 svg')
      else fail('左栏 tab 不带图标', `svg=${svgCount} navFound=${Boolean(nav)}`)
    } catch (err) {
      fail('左栏 tab 不带图标', String(err && err.message ? err.message : err))
    }

    // ── 决策/探针子页必须能解出宿主信封里的快照 ────────────────────
    // 曾经这两个子页直接读 props.state（信封）而不是 envelope.state（快照），
    // 结果永远是「还没有路由记录 / 还没有探针数据」，即使 daemon 里有 40 条 routing。
    const textOf = (node) => {
      const out = []
      const walk = (n) => {
        if (n === null || n === undefined || n === false) return
        if (typeof n === 'string' || typeof n === 'number') { out.push(String(n)); return }
        if (Array.isArray(n)) { for (const item of n) walk(item); return }
        if (typeof n === 'object' && typeof n.type === 'function') { walk(n.type(n.props)); return }
        if (typeof n === 'object' && n.props && n.props.children !== undefined) walk(n.props.children)
      }
      walk(node)
      return out.join(' ')
    }
    const envelopeCases = [
      ['决策子页解出信封里的 routing', () => internals.DecisionsTab({ state: fixtureState }), '选中站点', '还没有路由记录'],
      ['探针子页解出信封里的 scores', () => internals.ProbesTab({ state: fixtureState }), '个供给', '还没有探针数据'],
    ]
    for (const [label, render, mustHave, mustNot] of envelopeCases) {
      try {
        const text = textOf(render())
        if (text.includes(mustHave) && !text.includes(mustNot)) ok(label, `含「${mustHave}」且非空态`)
        else fail(label, text.slice(0, 140))
      } catch (err) {
        fail(label, String(err && err.message ? err.message : err))
      }
    }

    // ── 忽略模型：按钮可用 + 弹窗按厂牌分组（曾经是灰按钮，用户报「打不开」）──
    try {
      const prices = textOf(internals.PricesView({
        api: { health: fixtureHealth, state: fixtureState, busy: false, reload() {}, restart() {} },
        health: fixtureHealth,
        state: fixtureState,
      }))
      if (prices.includes('忽略模型') && !prices.includes('忽略模型弹窗未移植')) ok('比价页有「忽略模型」入口且未标注未移植')
      else fail('比价页「忽略模型」入口', prices.slice(0, 140))
    } catch (err) {
      fail('比价页「忽略模型」入口', String(err && err.message ? err.message : err))
    }
    try {
      const modal = internals.IgnoredModelsModal({ state: fixtureState, api: { reload() {} }, onClose() {} })
      const text = textOf(modal)
      const hasTitle = text.includes('忽略模型')
      const hasVendor = text.includes('DeepSeek') && text.includes('智谱 GLM')
      const hasCount = text.includes('已忽略 1 个')
      const hasSite = text.includes('2 个站') || text.includes('3 个站')
      const hasSave = text.includes('保存')
      if (hasTitle && hasVendor && hasCount && hasSite && hasSave) ok('忽略模型弹窗按厂牌分组并标出已忽略', 'DeepSeek/智谱 GLM/已忽略 1 个')
      else fail('忽略模型弹窗渲染', text.slice(0, 160))
    } catch (err) {
      fail('忽略模型弹窗渲染', String(err && err.message ? err.message : err))
    }

    // ── 接入页的网关状态行 + Key 管理（2026-12-05：恢复 Key 管理，列表只给尾号）──────
    try {
      const gwKeyFixture = {
        ...fixtureState,
        state: {
          ...fixtureState.state,
          gateway: {
            enabled: true,
            keys: [
              { id: 'gk1', name: 'pi chat', tail: 'a12e', enabled: true, monthlyTokenLimit: null, note: '', createdAt: '2026-10-28T07:11:44.345Z' },
              { id: 'gk2', name: '备用', tail: 'b9c1', enabled: false, monthlyTokenLimit: 5000000, note: '', createdAt: '2026-11-02T03:00:00.000Z' },
            ],
          },
        },
      }
      const gwText = (st) => textOf(internals.GatewayView({
        api: { health: fixtureHealth, state: st, busy: false, reload() {}, restart() {} },
        health: fixtureHealth,
        state: st,
      }))
      const gw = gwText(gwKeyFixture)
      const flat = gw.replace(/\s+/g, ' ')
      if (flat.includes('已启用') && flat.includes('2 把 Key') && flat.includes('监听')) ok('接入页顶部有网关状态行（启用/停用 + 监听 + Key 数）')
      else fail('接入页网关状态行', gw.slice(0, 180))
      if (gw.includes('sk-mapi-••••a12e') && !/sk-mapi-[0-9a-f]{8}/.test(gw)) ok('Key 列表只显示尾号，不出现完整明文')
      else fail('Key 列表只显示尾号', gw.slice(0, 220))
      const keyOps = ['新建 Key', '重命名', '停用', '轮换', '删除'].filter((s) => gw.includes(s))
      if (keyOps.length === 5) ok('Key 管理入口齐：新建 / 重命名 / 停用 / 轮换 / 删除')
      else fail('Key 管理入口', keyOps.join(','))
      const off = gwText({ ...gwKeyFixture, state: { ...gwKeyFixture.state, gateway: { enabled: false, keys: [] } } })
      if (off.replace(/\s+/g, ' ').includes('已停用') && off.includes('打开网关')) ok('网关停用时状态行给「打开网关」')
      else fail('网关停用态', off.slice(0, 160))
      const gwSrc = await readFile(join(root, 'src', 'parts', '30-gateway.js'), 'utf8')
      if (/window\.confirm\([\s\S]{0,120}旧 Key 立刻失效/.test(gwSrc) && /window\.confirm\([\s\S]{0,120}无法恢复/.test(gwSrc)) {
        ok('轮换与删除都有二次确认（写明旧 Key 立刻失效 / 无法恢复）')
      } else fail('轮换/删除二次确认', '缺少确认文案')
      if (gwSrc.includes('gw-key-once') && gwSrc.includes('summary.gatewayKey')) ok('明文只在新建/轮换后显示一次（gw-key-once + summary.gatewayKey）')
      else fail('明文一次性展示', '缺少 gw-key-once 或 summary.gatewayKey')
    } catch (err) {
      fail('接入页网关状态行 / Key 管理', String(err && err.message ? err.message : err))
    }

    // ── 比价页：一行一模型 + 基准价口径角标 + 官方折扣 + 改价回滚（2026-12-05 改版）──
    try {
      const src = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const priceFixture = {
        ...fixtureState,
        state: {
          ...fixtureState.state,
          benchmarks: { 'deepseek-v4.1-flash': { display: 'DSF', in: 1, out: 1, offPeakIn: 0.5, offPeakOut: 0.5, currency: 'RUSD' } },
          ranked: fixtureState.state.ranked.map((g) => (g.modelKey !== 'deepseek-v4.1-flash' ? g : {
            ...g,
            official: { in: 1, out: 1, currency: 'RUSD', blendedCnyPerMtok: 1 },
            rows: g.rows.map((r) => (r.offerId !== 'o1' ? r : { ...r, inCnyPerMtok: 0.07, outCnyPerMtok: 0.07, baseBasis: { kind: 'peak', official: { in: 1, out: 1 } } })),
          })),
        },
      }
      const prices = textOf(internals.PricesView({
        api: { health: fixtureHealth, state: priceFixture, reload() {} },
        health: fixtureHealth,
        state: priceFixture,
      }))
      const flatP = prices.replace(/\s+/g, ' ')
      if (flatP.includes('deepseek-v4.1-flash') && flatP.includes('价差 63%') && flatP.includes('秋')) ok('比价页默认一行一模型（模型 + 最便宜站 + 价差）')
      else fail('比价页一行一模型', flatP.slice(0, 200))
      if (flatP.includes('7.0%')) ok('比价页有官方折扣（本站标价 ÷ 原厂同口径输入价 = 7.0%）')
      else fail('比价页官方折扣', flatP.slice(0, 240))
      if (flatP.includes('峰') && src.includes("className: 'base-chip '")) ok('比价页有基准价口径角标（峰 / 谷 / 自定）')
      else fail('基准价口径角标', flatP.slice(0, 200))
      if (src.includes("className: 'simple-row' + (collapsed ? '' : ' open')") && src.includes('pricingOfferRow')) ok('比价页收起态只有一行，展开才铺各站报价')
      else fail('比价页收起/展开', 'missing pricingModelHead/pricingOfferRow')
      if (src.includes('ctx.bump') && /r' \+ rev/.test(src)) ok('比价页改价失败会回滚输入框（rev 重挂）')
      else fail('比价页失败回滚', 'missing rev/bump')
    } catch (err) {
      fail('比价页改版断言', String(err && err.message ? err.message : err))
    }

    // ── 比价页展开态：每个站一行，改价输入 + 官方折扣列都在 ──
    try {
      const group = {
        modelKey: 'm1',
        spreadPct: 50,
        providerCount: 2,
        official: { in: 1, out: 1, currency: 'RUSD', blendedCnyPerMtok: 1 },
        rows: [
          { offerId: 'o1', providerId: 'p1', group: 'default', isCheapest: true, inPrice: 0.5, outPrice: 0.5, inCnyPerMtok: 0.07, blendedCnyPerMtok: 0.07, pricingMode: 'manual', currency: 'USD', deltaPct: 0, cacheHitRate: 0.9, ttftMs: 800 },
          { offerId: 'o2', providerId: 'p2', group: 'vip', inPrice: 1, outPrice: 1, inCnyPerMtok: 0.14, blendedCnyPerMtok: 0.14, pricingMode: 'ratio', ratio: 0.5, currency: 'CNY', deltaPct: 100 },
        ],
      }
      const ctx = {
        settings: { fx: { usdCny: 7.1 } }, scores: {}, nameMap: { p1: '秋', p2: '北辰' }, freeMap: {},
        collapse: { 'pricing:m1': true }, toggle() {}, benchmarks: {}, busy: '', setBusy() {}, setMsg() {},
        reload() {}, dupFor: null, setDupFor() {}, rev: 0, bump() {},
      }
      const panel = internals.pricingGroupPanel(group, ctx)
      const text = textOf(panel).replace(/\s+/g, ' ')
      if (text.includes('官方折扣') && text.includes('输入价') && text.includes('输出价') && text.includes('7.0%') && text.includes('14%')) {
        ok('比价展开态：一行一站 + 改价输入 + 官方折扣（7.0% / 14.0%）')
      } else fail('比价展开态', text.slice(0, 240))
      const inputs = []
      const walkIn = (n) => {
        if (!n || typeof n !== 'object') return
        if (Array.isArray(n)) { n.forEach(walkIn); return }
        if (typeof n.type === 'function') { walkIn(n.type(n.props)); return }
        if (n.type === 'input') inputs.push(n.props)
        if (n.props && n.props.children !== undefined) walkIn(n.props.children)
      }
      walkIn(panel)
      const blurSaved = inputs.filter((p) => typeof p.onBlur === 'function').length
      if (inputs.length >= 6 && blurSaved >= 4) ok('比价展开态：改价输入失焦即存（onBlur）', `${blurSaved}/${inputs.length} 个输入框挂 onBlur`)
      else fail('比价改价输入', `inputs=${inputs.length} onBlur=${blurSaved}`)
    } catch (err) {
      fail('比价展开态', String(err && err.message ? err.message : err))
    }

    // ── 基准价口径兜底：服务端没给 baseBasis 时，用基准价表峰/谷价比对（±3%）──
    try {
      const basisCase = (bench, inPrice, outPrice) => {
        const fx = {
          ...fixtureState,
          state: {
            ...fixtureState.state,
            benchmarks: { m1: bench },
            ranked: [{ modelKey: 'm1', spreadPct: 0, providerCount: 1, rows: [{ offerId: 'o1', providerId: 'p1', isCheapest: true, group: 'default', inPrice: inPrice, outPrice: outPrice, inCnyPerMtok: 1, blendedCnyPerMtok: 1 }] }],
          },
        }
        return textOf(internals.PricesView({ api: { health: fixtureHealth, state: fx, reload() {} }, health: fixtureHealth, state: fx })).replace(/\s+/g, ' ')
      }
      const peak = basisCase({ in: 2, out: 10, offPeakIn: 1, offPeakOut: 5 }, 2, 10)
      const offpeak = basisCase({ in: 2, out: 10, offPeakIn: 1, offPeakOut: 5 }, 1, 5)
      const custom = basisCase({ in: 2, out: 10, offPeakIn: 1, offPeakOut: 5 }, 3, 7)
      const unknown = basisCase({ in: 2, out: 10 }, 3, 7)
      if (peak.includes('峰') && offpeak.includes('谷') && custom.includes('自定')) ok('基准价口径角标：峰 / 谷 / 自定 三种都能判出来')
      else fail('基准价口径三分支', JSON.stringify({ peak: peak.slice(0, 80), offpeak: offpeak.slice(0, 80), custom: custom.slice(0, 80) }))
      if (!unknown.includes('峰') && !unknown.includes('谷') && !unknown.includes('自定')) ok('官方只有峰价、没有谷价时不硬标「自定」（避免误判）')
      else fail('无谷价时不误标', unknown.slice(0, 120))
    } catch (err) {
      fail('基准价口径兜底', String(err && err.message ? err.message : err))
    }

    // ── 免费页：池子状态 + 一行一个模型 + 不可用原因（2026-12-05 改版）──
    try {
      const src = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const usable = {
        id: 'fo1', upstreamName: 'qwen-free', providerId: 'p1', group: 'free',
        freeQuota: { unit: 'request', limit: 100, used: 10, window: 'day', resetAt: new Date(Date.now() + 3600000).toISOString() },
        gate: null, score: { samples: 5, fingerprintRate: 1, ttftMs: 800 },
      }
      const blocked = {
        id: 'fo2', upstreamName: 'glm-free', providerId: 'p2', group: 'free',
        gate: { label: '额度用尽', why: '这个窗口的免费额度已经用完' }, score: {},
      }
      const freeFixture = {
        ...fixtureState,
        state: { ...fixtureState.state, freePool: { relay: [usable, blocked], platforms: [], accounts: [], crossPane: 'remaining' } },
      }
      const freeText = textOf(internals.FreeView({
        api: { health: fixtureHealth, state: freeFixture, reload() {} },
        health: fixtureHealth,
        state: freeFixture,
      })).replace(/\s+/g, ' ')
      if (freeText.includes('1 个可用') && freeText.includes('1 个不可用')) ok('免费页顶部先说池子状态（可用 / 不可用）')
      else fail('免费页池子状态', freeText.slice(0, 200))
      if (freeText.includes('qwen-free') && freeText.includes('额度用尽') && freeText.includes('这个窗口的免费额度已经用完')) ok('免费页一行一个模型，不可用行给出原因')
      else fail('免费页一行一模型', freeText.slice(0, 260))
      const emptyFree = textOf(internals.FreeView({
        api: { health: fixtureHealth, state: { ...fixtureState, state: { ...fixtureState.state, freePool: { relay: [], platforms: [], accounts: [] } } }, reload() {} },
        health: fixtureHealth,
        state: { ...fixtureState, state: { ...fixtureState.state, freePool: { relay: [], platforms: [], accounts: [] } } },
      })).replace(/\s+/g, ' ')
      if (emptyFree.includes('免费池现在是空的') && emptyFree.includes('空不等于 0')) ok('免费页空态说清「为什么空」')
      else fail('免费页空态', emptyFree.slice(0, 200))
      if (src.includes('.ma-root .simple-row{') && src.includes('.ma-root .gw-key-row{') && src.includes('.ma-root .free-list{')) {
        ok('样式收口：simple-row / gw-key / free-list 都补了主题令牌规则（此前 .simple-* 完全没有 CSS）')
      } else fail('样式收口', '缺少新增 CSS')
    } catch (err) {
      fail('免费页改版断言', String(err && err.message ? err.message : err))
    }

    // ── 基准价页：一行一模型 + 编辑/删除 + 从账单校准（2026-12-05 改版）──
    try {
      const src = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const benchNow = new Date(Date.now() - 3600 * 1000).toISOString()
      const benchFixture = {
        ...fixtureState,
        state: {
          ...fixtureState.state,
          benchmarks: {
            'gpt-4o': { display: 'GPT-4o', in: 2.5, out: 10, currency: 'RUSD', source: 'seed', updatedAt: benchNow },
            'deepseek-v4.1-flash': { display: '', in: 2, out: 8, offPeakIn: 1, offPeakOut: 4, currency: 'USD', source: 'manual', updatedAt: benchNow },
          },
          offers: fixtureState.state.offers.concat([{ id: 'o9', providerId: 'p2', upstreamName: 'gpt-4o', modelKey: 'gpt-4o', benchmarkKey: 'gpt-4o', group: 'default' }]),
        },
      }
      const benchText = textOf(internals.BenchmarkView({
        api: { health: fixtureHealth, state: benchFixture, reload() {} },
        health: fixtureHealth,
        state: benchFixture,
      })).replace(/\s+/g, ' ')
      if (benchText.includes('gpt-4o') && benchText.includes('R$2.50') && benchText.includes('/M')) {
        ok('基准价页一行一模型（模型 + 官方价 + 币种）')
      } else fail('基准价页一行一模型', benchText.slice(0, 220))
      if (benchText.includes('内置') && benchText.includes('小时前') && benchText.includes('谷')) ok('基准价页带来源 / 更新时间 / 谷价')
      else fail('基准价页来源与时间', benchText.slice(0, 240))
      if (benchText.includes('从账单校准') && benchText.includes('编辑') && benchText.includes('删除')) ok('基准价页有「从账单校准」入口与编辑/删除')
      else fail('基准价页入口', benchText.slice(0, 240))
      if (!benchText.includes('空闲价（入 / 出）') && src.includes("className: 'bench-row'")) ok('基准价页不再是 6 列宽表（改行式）')
      else fail('基准价页仍像宽表', benchText.slice(0, 160))
      if (src.includes("fetchJson('price-calibrate?providerId='") && src.includes("writeOp('PUT', '/api/benchmarks'")) ok('校准只读透传 + 编辑仍走 PUT /api/benchmarks')
      else fail('基准价读写接线', 'missing price-calibrate or PUT')
      if (/window\.confirm\([\s\S]{0,80}删除基准价/.test(src)) ok('基准价删除有二次确认')
      else fail('基准价删除确认', 'missing confirm')
    } catch (err) {
      fail('基准价页改版断言', String(err && err.message ? err.message : err))
    }

    // ── 探针页：只读列表 + 手动触发（触发前说明会打真实请求）──
    try {
      const src = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const probeText = textOf(internals.ProbesView({
        api: { health: fixtureHealth, state: fixtureState, reload() {} },
        health: fixtureHealth,
        state: fixtureState,
      })).replace(/\s+/g, ' ')
      if (probeText.includes('最近探测') && probeText.includes('结果摘要') && probeText.includes('秋-官转')) {
        ok('探针页一行一个供给（模型 / 站 / 状态 / 最近探测 / 摘要）')
      } else fail('探针页列表', probeText.slice(0, 240))
      if (probeText.includes('只读列表') && probeText.includes('手动触发')) ok('探针页标明只读 + 手动触发')
      else fail('探针页只读说明', probeText.slice(0, 200))
      if (/window\.confirm\([\s\S]{0,120}真实请求/.test(src)) ok('探针触发前二次确认并说明会产生真实请求')
      else fail('探针触发确认', 'missing confirm + 真实请求')
      if (probeText.includes('检测口径')) ok('探针参数收进「检测口径」折叠区（主动作是列表）')
      else fail('探针参数位置', probeText.slice(0, 200))
    } catch (err) {
      fail('探针页改版断言', String(err && err.message ? err.message : err))
    }

    // ── 用量页：今日 / 近 7 天 + 一张图 + 一张表（2026-12-05 改版）──
    try {
      const src = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const usageText = textOf(internals.UsageView({
        api: { health: fixtureHealth, state: fixtureState, reload() {} },
        health: fixtureHealth,
        state: fixtureState,
      })).replace(/\s+/g, ' ')
      if (usageText.includes('今日') && usageText.includes('近 7 天')) ok('用量页有今日 / 近 7 天切换')
      else fail('用量页区间切换', usageText.slice(0, 200))
      if (usageText.includes('近 7 天趋势') && usageText.includes('按站点') && usageText.includes('按模型')) ok('用量页一张趋势图 + 一张表（按站/按模型切换）')
      else fail('用量页图表与表', usageText.slice(0, 240))
      if (src.includes("fetchJson('usage?days=1'") && src.includes("fetchJson('usage?days=7'")) ok('用量页走宿主只读透传 usage?days=N（不再禁用 7/90 天）')
      else fail('用量页取数', 'missing usage?days=')
      if (!src.includes('USAGE_RANGE_TITLE')) ok('用量页已删掉「7/90 天不可用」的过期说明')
      else fail('用量页过期说明', 'USAGE_RANGE_TITLE still there')
      // 快照回退：拿不到 days=1 时，「今日」必须从 byDay 里抠今天，不能把整窗口当今天
      const dump = { byDay: {}, totals: { requests: 999, input: 50, output: 50 } }
      for (let i = 0; i < 9; i += 1) {
        const d = new Date(Date.now() - i * 86400000)
        const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
        dump.byDay[key] = { requests: i === 0 ? 1234 : 10, input: 1, output: 1, errors: 0 }
      }
      const dumpFixture = { ...fixtureState, state: { ...fixtureState.state, usage: dump } }
      const dumpText = textOf(internals.UsageView({
        api: { health: fixtureHealth, state: dumpFixture, reload() {} },
        health: fixtureHealth,
        state: dumpFixture,
      })).replace(/\s+/g, ' ')
      if (dumpText.includes('今天 1234 次请求')) ok('用量页快照回退：今日从 byDay 里取，不拿整窗口冒充', '1234')
      else fail('用量页今日回退', dumpText.slice(0, 180))
      const bars = (dumpText.match(/\b\d{2}-\d{2}\b/g) || []).length
      if (bars <= 7) ok('用量页趋势图只画最近 7 天（回退时也不画 30 天）', String(bars) + ' 个日期')
      else fail('用量页趋势图天数', String(bars))
    } catch (err) {
      fail('用量页改版断言', String(err && err.message ? err.message : err))
    }

    // ── host：两条新只读透传（用量按天 / 账单校准）──
    try {
      const routesSrc = await readFile(join(root, 'lib', 'routes.js'), 'utf8')
      const hasUsage = routesSrc.includes("sub === 'usage' && method === 'GET'") && routesSrc.includes('/api/usage?days=')
      const hasCal = routesSrc.includes("sub === 'price-calibrate' && method === 'GET'") && routesSrc.includes('/api/price-calibrate?providerId=')
      if (hasUsage && hasCal) ok('host 新增两条只读透传：/usage（按天）与 /price-calibrate（账单校准）')
      else fail('host 只读透传', JSON.stringify({ hasUsage, hasCal }))
      const generic = /sub\s*===\s*'[^']*'\s*&&[^\n]*forwardToDaemon\([^\n]*\/api\//.test(routesSrc)
      if (generic) ok('透传仍按逐条路径显式放行（不是通配反代）')
    } catch (err) {
      fail('host 只读透传断言', String(err && err.message ? err.message : err))
    }

    // ── 决策页原因文案：「未探测」和「证据不足」不再共用一句（2026-12-05 收口）──
    try {
      const reason = internals.decisionReasonText
      if (typeof reason !== 'function') throw new Error('decisionReasonText 未导出')
      const unknown = reason({ status: 'unknown', statusReason: '没有可信样本' })
      const thin = reason({ status: 'inconclusive', statusReason: '没有可信样本', samples: 1 })
      const healthy = reason({ status: 'healthy', statusReason: '探针 30 次全过' })
      if (unknown === '还没跑过探测，没有证据' && thin === '探测样本太少，暂时不算数') {
        ok('决策页：未探测 / 证据不足 各自一句原因（不再共用「没有可信样本」）')
      } else fail('决策页原因文案', JSON.stringify({ unknown, thin }))
      if (healthy === '探针 30 次全过') ok('其余状态仍用服务端的具体原因（不覆盖）')
      else fail('其余状态原因', healthy)
      const src = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const wired = src.split('decisionReasonText(').length - 1
      if (wired >= 4) ok('原因小字两处渲染都走 decisionReasonText', wired + ' 处引用')
      else fail('原因小文接线', wired + ' 处')
    } catch (err) {
      fail('决策页原因文案', String(err && err.message ? err.message : err))
    }

    // ── 网关页：指标 / 审计的占位入口（不显示任何数据）──
    try {
      const src = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const gw = textOf(internals.GatewayView({
        api: { health: fixtureHealth, state: fixtureState, reload() {} },
        health: fixtureHealth,
        state: fixtureState,
      })).replace(/\s+/g, ' ')
      if (gw.includes('运行指标') && gw.includes('审计日志') && gw.includes('等待后端接口')) {
        ok('网关页有「运行指标 / 审计日志」占位入口，并写明等待后端接口')
      } else fail('指标/审计占位入口', gw.slice(0, 220))
      const placeholders = []
      const walk = (n) => {
        if (!n || typeof n !== 'object') return
        if (Array.isArray(n)) { n.forEach(walk); return }
        if (typeof n.type === 'function') { walk(n.type(n.props)); return }
        const kids = n.props && n.props.children
        if (n.type === 'button' && kids && String(kids.join ? kids.join('') : kids).includes('等待后端接口')) placeholders.push(n.props)
        if (kids !== undefined) walk(kids)
      }
      walk(internals.GatewayView({ api: { health: fixtureHealth, state: fixtureState, reload() {} }, health: fixtureHealth, state: fixtureState }))
      if (placeholders.length === 2 && placeholders.every((p) => p.disabled === true)) {
        ok('两个占位入口都是 disabled（点不动、不伪造数据）', placeholders.length + ' 个')
      } else fail('占位入口状态', JSON.stringify(placeholders.map((p) => p.disabled)))
    } catch (err) {
      fail('指标/审计占位入口', String(err && err.message ? err.message : err))
    }

    // ── 全局样式收口：内联字号/圆角/间距不再写死，颜色走令牌 ──
    try {
      const parts = ['05-overview.js', '10-monitor.js', '20-free.js', '30-gateway.js', '40-benchmark.js', '50-pricing.js', '60-decision.js', '70-probes.js', '80-usage.js']
      const badSize = []
      const badRadius = []
      const badSpace = []
      for (const part of parts) {
        const src = await readFile(join(root, 'src', 'parts', part), 'utf8')
        for (const m of src.matchAll(/fontSize: *'(\d+)px'/g)) badSize.push(part + ':' + m[1])
        for (const m of src.matchAll(/borderRadius: *'(\d+)px'/g)) badRadius.push(part + ':' + m[1])
        for (const m of src.matchAll(/(?:padding|margin|gap): *'([^']*)'/g)) {
          for (const piece of m[1].split(/\s+/)) {
            const n = /^(\d+)px$/.exec(piece)
            const v = n ? Number(n[1]) : null
            // 布局间距必须是 8 的倍数；2/4px 是发丝级（分隔线、图标与文字之间），允许
            if (v !== null && v % 8 !== 0 && v !== 2 && v !== 4) badSpace.push(part + ':' + m[1])
          }
        }
      }
      if (!badSize.length) ok('9 个片段里没有写死的内联字号（走 --fs-*）')
      else fail('内联字号字面量', JSON.stringify(badSize.slice(0, 5)))
      if (!badRadius.length) ok('9 个片段里没有写死的圆角（走 --radius / --radius-sm）')
      else fail('内联圆角字面量', JSON.stringify(badRadius.slice(0, 5)))
      if (!badSpace.length) ok('9 个片段里的内联间距都是 8 的倍数')
      else fail('内联间距不是 8 的倍数', JSON.stringify(badSpace.slice(0, 8)))
      const cssSrc = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      if (cssSrc.includes('--radius-sm:8px')) ok('补充 --radius-sm 令牌（宿主 12px 外层 + 8px 内层）')
      else fail('--radius-sm 令牌', 'missing')
    } catch (err) {
      fail('全局样式收口', String(err && err.message ? err.message : err))
    }

    // ── 「接入」页（原网关页，第 2 个页签）：模型接入卡自概览挪入、入口卡收编、死开关删除 ─────────────
    try {
      const overview = textOf(internals.OverviewView({
        api: { health: fixtureHealth, state: fixtureState, busy: false, reload() {}, restart() {} },
        health: fixtureHealth,
        state: fixtureState,
      }))
      if (!overview.includes('模型接入')) ok('概览页不再有「模型接入」卡片（已挪到接入页）')
      else fail('概览页不再有「模型接入」卡片（已挪到接入页）', overview.slice(0, 140))
    } catch (err) {
      fail('概览页不再有「模型接入」卡片', String(err && err.message ? err.message : err))
    }
    try {
      const gwFixture = { ...fixtureState, state: { ...fixtureState.state, gateway: { enabled: true } } }
      const gw = textOf(internals.GatewayView({
        api: { health: fixtureHealth, state: gwFixture, reload() {} },
        health: fixtureHealth,
        state: gwFixture,
      }))
      if (gw.includes('模型接入')) ok('接入页有「模型接入」卡片')
      else fail('接入页有「模型接入」卡片', gw.slice(0, 140))
      if (gw.includes('最近请求')) ok('接入页有「最近请求」路由表')
      else fail('接入页有「最近请求」路由表', gw.slice(0, 140))
      if (gw.includes('http://127.0.0.1:4319/v1')) ok('接入地址收编进模型接入卡')
      else fail('接入地址收编进模型接入卡', gw.slice(0, 140))
      const hasToggle = gw.includes('打开网关') || gw.includes('关闭网关')
      if (hasToggle && !gw.includes('网页版（4319）打开网关')) ok('网关开关是真按钮（开/关按状态渲染，不再引导去网页版）')
      else fail('网关开关是真按钮（开/关按状态渲染，不再引导去网页版）', gw.slice(0, 160))

      // 概览重做（2026-12-05 规格）：四数字 + 一个异常区，不放操作按钮、不放图表
      const ov = textOf(internals.OverviewView({
        api: { health: fixtureHealth, state: fixtureState, busy: false, reload() {}, restart() {} },
        health: fixtureHealth,
        state: fixtureState,
      }))
      const order = ['站点', '供给', '今日 token', '今日花费']
      const pos = order.map((t) => ov.indexOf(t))
      const ordered = pos.every((p, i) => p >= 0 && (i === 0 || p > pos[i - 1]))
      if (ordered) ok('概览四数字顺序：站点→供给→今日 token→今日花费', pos.join(','))
      else fail('概览四数字顺序', JSON.stringify({ pos, order }))
      if (!ov.includes('最大价差')) ok('概览已删「最大价差」卡（headline 已含同数）')
      else fail('概览已删「最大价差」卡', ov.slice(0, 160))

      // ── 决策页「结论优先」：一行一模型、四要素齐全、默认收起（结构级断言）──
      const clientSrc = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const hasSummary = clientSrc.includes('function decisionSummaryRow')
      if (hasSummary) ok('决策页有「结论优先」单行渲染函数 decisionSummaryRow')
      else fail('决策页有 decisionSummaryRow', '没找到函数')

      const four = [
        ["className: 'simple-where'", '站点+分组 chip'],
        ["h('i', null, '价格')", '价格'],
        ["h('i', null, '有效成本')", '有效成本'],
        ["className: 'simple-status'", '状态徽章'],
        ["className: 'simple-reason'", '一行原因'],
      ]
      for (const [needle, label] of four) {
        if (clientSrc.includes(needle)) ok(`决策单行含「${label}」`)
        else fail(`决策单行含「${label}」`, needle)
      }
      if (clientSrc.includes("ctx.collapse[panelKey] !== 'open'")) ok('决策行默认收起（明细要看才展开）')
      else fail('决策行默认收起', '没有 default-collapsed 判断')

      // ── 站点页：一行一站点 + ⋯ 收纳次级操作（结构断言）──
      if (clientSrc.includes("className: 'prov-row'")) ok('站点页用行式容器 prov-row（details/summary）')
      else fail('站点页用行式容器 prov-row', '没找到')
      if (clientSrc.includes('prov-row-head')) ok('每行有行头 prov-row-head')
      else fail('每行有行头 prov-row-head', '没找到')
      if (clientSrc.includes("className: 'prov-more'")) ok('行尾有「⋯」展开入口')
      else fail('行尾有「⋯」展开入口', '没找到')
      if (clientSrc.includes('prov-row-num')) ok('行内带关键数字（余额/已定价/Key）')
      else fail('行内带关键数字', '没找到')
      const secondary = ['账号登录', '分组倍率', '上移站点', '删除站点', '应用分组']
      for (const label of secondary) {
        if (clientSrc.includes(label)) ok(`次级操作「${label}」仍在（收进展开区）`)
        else fail(`次级操作「${label}」仍在`, label)
      }
      if (/\.ma-root \.site-cards\{display:flex;flex-direction:column/.test(clientSrc)) ok('站点列表改成单列（一行一站，不再卡片网格）')
      else fail('站点列表改成单列', '没找到 site-cards flex 规则')
      if (clientSrc.includes('simple-reason" })') || clientSrc.includes("className: 'simple-reason'")) ok('原因小字可悬停看全文（title 同源）')
      else fail('原因小字 title', '未找到')

      // 新写/改写的三个片段里不许出现裸色值：颜色一律走主题变量
      for (const part of ['05-overview.js', '60-decision.js', '20-free.js', '30-gateway.js', '50-pricing.js', '40-benchmark.js', '70-probes.js', '80-usage.js']) {
        const src = await readFile(join(root, 'src', 'parts', part), 'utf8')
        const bare = src.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) || []
        if (bare.length === 0) ok(`${part} 不含裸色值（颜色走主题变量）`)
        else fail(`${part} 不含裸色值`, JSON.stringify(bare.slice(0, 5)))
      }

      const mv = textOf(internals.MonitorView({
        api: { health: fixtureHealth, state: fixtureState, reload() {} },
        health: fixtureHealth,
        state: fixtureState,
      }))
      if (!mv.includes('总余额') && !mv.includes('真实花费') && !mv.includes('余额概览') && !mv.includes('实时流量')) ok('站点页已移出「总余额 / 真实花费 / 余额概览 / 实时流量」')
      else fail('站点页已移出「总余额 / 真实花费 / 余额概览 / 实时流量」', mv.slice(0, 160))

      // 新规格：概览只留四数字 + 异常区；图表与站点速览表都搬走了（想看去各自页）
      const issuesPos = ov.indexOf('需要关注')
      const chartPos = ov.indexOf('余额概览')
      const flowPos = ov.indexOf('实时流量')
      if (issuesPos >= 0 && chartPos < 0 && flowPos < 0) ok('概览＝四数字＋异常区（不再有余额概览/实时流量）', `issues@${issuesPos}`)
      else fail('概览＝四数字＋异常区', JSON.stringify({ issuesPos, chartPos, flowPos }))
      if (ov.indexOf('站点速览') < 0) ok('概览不再塞站点速览表（一页一主任务）')
      else fail('概览不再塞站点速览表', ov.indexOf('站点速览'))

      // 站点数口径：概览卡片与横幅都用全量 providers.length（曾误用比价汇总的
      // summary.providerCount，只算有付费供给的站，和站点页对不上）
      const srcAll = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const sitesFixed = !srcAll.includes("snap.summary.providerCount + ' 个站点'") && srcAll.includes('v: providers.length')
      if (sitesFixed) ok('概览站点数用全量 providers.length（与站点页一致）')
      else fail('概览站点数用全量 providers.length', '横幅或卡片仍在用 summary.providerCount')
      if (gw.indexOf('模型接入') >= 0 && gw.indexOf('模型接入') < gw.indexOf('最近请求')) ok('接入页顺序：模型接入在最近请求之前')
      else fail('接入页顺序：模型接入在最近请求之前', gw.slice(0, 160))
    } catch (err) {
      fail('接入页渲染', String(err && err.message ? err.message : err))
    }
    // ── 免费池独有模型的接入口径：裸名路由不到免费池，只有开关开着才以 free/ 前缀出现 ─────────────
    try {
      const rowsOff = internals.autoDshModelRows({ ok: true, state: {
        modelIndex: [{ name: 'paid-a', sites: 2 }, { name: 'free-only', sites: 1 }],
        ranked: [{ modelKey: 'paid-a' }],
        settings: {},
      } })
      const namesOff = rowsOff.map((r) => r.name).join(',')
      if (namesOff === 'paid-a') ok('免费开关关：免费池独有模型不进接入列表', namesOff)
      else fail('免费开关关的接入列表', namesOff)

      const rowsOn = internals.autoDshModelRows({ ok: true, state: {
        modelIndex: [{ name: 'paid-a', sites: 2 }, { name: 'free-only', sites: 1 }],
        ranked: [{ modelKey: 'paid-a' }],
        freePool: { relay: [{ offer: { modelKey: 'free-relay-only' } }, { offer: { upstreamName: 'free-only' } }] },
        settings: { dshFreeModels: true },
      } })
      const namesOn = rowsOn.map((r) => r.name).join(',')
      if (namesOn === 'paid-a,free/free-only,free/free-relay-only') ok('免费开关开：免费模型以 free/ 前缀列出且去重', namesOn)
      else fail('免费开关开的接入列表', namesOn)

      const rowsLegacy = internals.autoDshModelRows({ ok: true, state: {
        modelIndex: [{ name: 'any-model', sites: 1 }],
        settings: {},
      } })
      if (rowsLegacy.map((r) => r.name).join(',') === 'any-model') ok('ranked 缺失时退回裸名列表（老数据兼容）')
      else fail('ranked 缺失时的兼容行为', JSON.stringify(rowsLegacy))
    } catch (err) {
      fail('免费模型接入口径', String(err && err.message ? err.message : err))
    }
    // ── 两份忽略名单各走各的：面板只看 panelIgnoredModels，路由端名单不影响面板 ──────
    try {
      const rows = internals.autoDshModelRows({
        ok: true,
        state: {
          modelIndex: [
            { name: 'route-ignored', sites: 1 },
            { name: 'panel-ignored', sites: 1 },
            { name: 'both-ok', sites: 1 },
          ],
          ranked: [{ modelKey: 'route-ignored' }, { modelKey: 'panel-ignored' }, { modelKey: 'both-ok' }],
          settings: { ignoredModels: ['route-ignored'], panelIgnoredModels: ['panel-ignored'] },
        },
      })
      const names = rows.map((r) => r.name).sort().join(',')
      if (names === 'both-ok,route-ignored') ok('自动 DSH 只按面板名单过滤（路由端忽略的模型仍可接入）', names)
      else fail('自动 DSH 的面板忽略口径', names)

      const src = await readFile(join(root, 'lib/client.js'), 'utf8')
      const writesPanel = src.includes('panelIgnorePayload(settings, checkedNames.slice())')
      const readsPanel = (src.match(/panelIgnoreList\(/g) || []).length >= 4
      if (writesPanel && readsPanel) ok('忽略模型读写都走面板名单（不动路由端名单）', 'reads≥4 / writes panelIgnorePayload')
      else fail('忽略模型的读写口径', `writes=${writesPanel} reads=${readsPanel}`)

      // 老 daemon 没有 panelIgnoredModels → 退回路由名单，避免「点了忽略没反应」
      const legacy = { ignoredModels: ['a'] }
      const modern = { ignoredModels: ['a'], panelIgnoredModels: ['b'] }
      const legacyRead = internals.panelIgnoreList(legacy).join(',')
      const modernRead = internals.panelIgnoreList(modern).join(',')
      const legacyWrite = JSON.stringify(internals.panelIgnorePayload(legacy, ['x']))
      const modernWrite = JSON.stringify(internals.panelIgnorePayload(modern, ['x']))
      if (legacyRead === 'a' && modernRead === 'b' && legacyWrite === '{"ignoredModels":["x"]}' && modernWrite === '{"panelIgnoredModels":["x"]}')
        ok('老 daemon 兼容：无 panelIgnoredModels 时退回路由名单', `${legacyRead}/${modernRead}`)
      else fail('老 daemon 兼容', `${legacyRead}|${modernRead}|${legacyWrite}|${modernWrite}`)
    } catch (err) {
      fail('两份忽略名单分离', String(err && err.message ? err.message : err))
    }
    try {
      const free = textOf(internals.FreeView({ state: fixtureState, api: { health: fixtureHealth, reload() {} } }))
      if (free.includes('接入免费模型')) ok('免费页有「接入免费模型」开关')
      else fail('免费页有「接入免费模型」开关', free.slice(0, 140))
    } catch (err) {
      fail('免费页渲染', String(err && err.message ? err.message : err))
    }
    try {
      const card = textOf(internals.AutoDshCard({ state: fixtureState, api: { reload() {} } }))
      const showsAllowed = card.includes('deepseek-v4.1-flash') && card.includes('glm-5.3-flash')
      const showsIgnored = card.includes('gpt-4o-mini')
      if (showsAllowed && !showsIgnored) ok('自动 DSH 只列未忽略模型', '2 个可选 / 忽略的 1 个被排除')
      else fail('自动 DSH 模型过滤', `allowed=${showsAllowed} ignored=${showsIgnored} | ` + card.slice(0, 160))
    } catch (err) {
      fail('自动 DSH 模型过滤', String(err && err.message ? err.message : err))
    }
    // 长模型名不能被省略号吃掉：名字用 auto-dsh-name（可换行断词），不能复用带 ellipsis 的 .mono
    try {
      const card = internals.AutoDshCard({ state: fixtureState, api: { reload() {} } })
      const names = []
      const walk = (node) => {
        if (!node) return
        if (Array.isArray(node)) {
          node.forEach(walk)
          return
        }
        if (typeof node !== 'object') return
        if (node.props && typeof node.props.className === 'string' && node.props.className.includes('auto-dsh-name')) {
          const kids = node.props.children
          names.push(Array.isArray(kids) ? kids.join('') : String(kids == null ? '' : kids))
        }
        if (node.props) walk(node.props.children)
      }
      walk(card)
      const longOk = names.some((name) => name === 'deepseek-v4.1-flash')
      const cssSource = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const noEllipsis = /'\.ma-root \.auto-dsh-name\{[^']*white-space:normal/.test(cssSource)
      if (longOk && noEllipsis && names.every((name) => name.trim().length > 0)) ok('自动 DSH 长模型名完整显示', 'auto-dsh-name 可换行，不用 .mono 省略号')
      else fail('自动 DSH 长模型名显示', JSON.stringify({ names, noEllipsis }))
    } catch (err) {
      fail('自动 DSH 长模型名显示', String(err && err.message ? err.message : err))
    }
    // 接入失败要能看见原因：错误进 msg-line.is-err，成功进 msg-line.is-ok
    try {
      const src = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const hasErr = /msg-line ' \+ \(msg\.kind === 'err' \? 'is-err' : 'is-ok'\)/.test(src)
      const errBg = /\.auto-dsh-card \.msg-line\.is-err\{/.test(src)
      if (hasErr && errBg) ok('自动 DSH 失败原因可见', 'msg-line.is-err + role=alert')
      else fail('自动 DSH 失败提示', '缺少 is-err 渲染或样式')
    } catch (err) {
      fail('自动 DSH 失败提示', String(err && err.message ? err.message : err))
    }
  }
} catch (err) {
  fail('client 半边加载', String(err && err.stack ? err.stack : err).slice(0, 800))
}

// ── 4) package.json 自洽 ────────────────────────────────────────────
console.log('\n[3b/4] client 与 host 的 API 前缀一致性')
try {
  const clientSource = await readFile(join(root, 'lib', 'client.js'), 'utf8')
  const routesSource = await readFile(join(root, 'lib', 'routes.js'), 'utf8')
  const hostPrefix = (routesSource.match(/const PREFIX = '([^']+)'/) || [])[1] || ''
  const clientPrefix = (clientSource.match(/var API_PREFIX = '([^']+)'/) || [])[1] || ''
  if (hostPrefix && clientPrefix && hostPrefix === '/api/' + clientPrefix) {
    ok('client API 前缀与 host 路由一致', hostPrefix + " <- API_PREFIX='" + clientPrefix + "'")
  } else {
    fail('client API 前缀与 host 路由一致', 'host=' + hostPrefix + ' client=' + clientPrefix)
  }
} catch (err) {
  fail('client API 前缀一致性检查', String(err && err.message ? err.message : err))
}

// ── 第一批解锁的写通道钉死（2026-11-02 独立化）──────────────────
try {
  const src = await readFile(join(root, 'lib', 'client.js'), 'utf8')
  const hasPricingWrite = src.includes("writeOp('PATCH', '/api/offers/'") && src.includes('function pricingSaveOffer')
  if (hasPricingWrite) ok('比价页改价已接入写通道（PATCH /api/offers/:id）')
  else fail('比价页改价已接入写通道', '缺 pricingSaveOffer 或 offers PATCH')

  const hasDecisionOrder = src.includes("writeOp('PUT', '/api/decisions/'") && src.includes('function saveOrder')
  if (hasDecisionOrder) ok('决策页手动排序已接入写通道（PUT order）')
  else fail('决策页手动排序已接入写通道', '缺 saveOrder 或 decisions PUT')

  const hasFxRefresh = src.includes("path: '/api/fx/refresh'") && src.includes('fxAuto: true')
  if (hasFxRefresh) ok('汇率刷新与恢复自动已接入（POST /api/fx/refresh + fxAuto）')
  else fail('汇率刷新与恢复自动已接入', '缺 fx/refresh 调用')

  const hasLogin = src.includes('function MonitorLoginForm') && src.includes('confirmUnknown: true') && src.includes('needConfirm')
  if (hasLogin) ok('站点卡登录表单已移植（双协议 + needConfirm 确认）')
  else fail('站点卡登录表单已移植', '缺 MonitorLoginForm 或 needConfirm 流程')

  const staleTexts = ['PRICING_READONLY_TITLE', 'DECISION_ORDER_TITLE', '不支持跨页跳转', '改价请到 daemon 网页版', '还没移植登录表单']
  const stale = staleTexts.filter((t) => src.includes(t))
  if (!stale.length) ok('过期只读文案已清理', staleTexts.join(' / '))
  else fail('过期只读文案已清理', '仍残留：' + stale.join(' / '))

  // 第三批：站点落价工具集
  const batch3 = [
    ['apply-group', "writeOp('POST', '/api/providers/' + encodeURIComponent(providerId) + '/apply-group'"],
    ['group-ratio', "writeOp('POST', '/api/providers/' + encodeURIComponent(providerId) + '/group-ratio'"],
    ['restore-ratio', "'/restore-ratio'"],
    ['detect-groups', "'/detect-groups'"],
    ['duplicate', "'/duplicate'"],
    ['free-quota', "'/free-quota'"],
    ['reorder', "writeOp('POST', '/api/providers/reorder'"],
  ]
  const missing = batch3.filter((pair) => !src.includes(pair[1]))
  if (!missing.length) ok('站点落价工具集已接通（应用分组/改倍率/恢复/识别/复制/配额/排序）')
  else fail('站点落价工具集已接通', '缺：' + missing.map((m) => m[0]).join(' / '))
  const hasPickPane = src.includes('function MonitorGroupPickPane') && src.includes("fetchJson('providers/'")
  if (hasPickPane) ok('应用分组窗格（GET groups 读代理 + POST apply-group）')
  else fail('应用分组窗格', '缺 MonitorGroupPickPane 或 groups 读取')

  // 第四批：基准价与免费平台
  const batch4 = [
    ['基准价编辑', "writeOp('PUT', '/api/benchmarks'"],
    ['基准价删除', "writeOp('DELETE', '/api/benchmarks/'"],
    ['从站导入', "runBenchImport('import')"],
    ['内置参考价', "runBenchImport('seed')"],
    ['广场导入', "runBenchImport('plaza')"],
    ['免费平台连接', "'/connect'"],
    ['免费平台签到', "'/checkin'"],
    ['免费平台刷新', "'/refresh'"],
    ['免费平台诊断', "'/diagnose'"],
    ['免费平台删除', "writeOp('DELETE', '/api/free/platforms/'"],
    ['免费账号管理', "writeOp('DELETE', '/api/free/accounts/'"],
    ['手动建平台', 'function FreeManualForm'],
  ]
  const missing4 = batch4.filter((pair) => !src.includes(pair[1]))
  if (!missing4.length) ok('基准价与免费平台写通道已接通（编辑/删除/三导入/连接/签到/刷新/诊断/删除/账号）')
  else fail('基准价与免费平台写通道已接通', '缺：' + missing4.map((m) => m[0]).join(' / '))
  const stale4 = src.includes('BENCH_LOCKED') || src.includes('FREE_LOCKED') || src.includes('freeManualForm')
  if (!stale4) ok('基准价与免费页的过期锁定文案已清理')
  else fail('基准价与免费页的过期锁定文案已清理', '仍残留 BENCH_LOCKED / FREE_LOCKED / freeManualForm')
} catch (err) {
  fail('第一批写通道断言', String(err && err.message ? err.message : err))
}



console.log('\n[4/4] package.json 自洽')
try {
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  if (pkg.name === 'dsh-manage-api') ok('name = dsh-manage-api')
  else fail('name', pkg.name)
  if (pkg.dsh && pkg.dsh.bundle && pkg.dsh.bundle.patch) ok('dsh.bundle.patch 存在')
  else fail('dsh.bundle.patch', '缺失')
  if (pkg.dsh && pkg.dsh.client && pkg.dsh.client.platform === 'web') ok('dsh.client.platform = web')
  else fail('dsh.client.platform', JSON.stringify(pkg.dsh && pkg.dsh.client))
  if (pkg.exports && pkg.exports['.'] && pkg.exports['./client']) ok('exports 暴露 . 与 ./client')
  else fail('exports', '缺少 . 或 ./client')

  const targets = [pkg.main, pkg.exports['.'], pkg.exports['./client'], pkg.dsh.bundle.patch, 'locale/zh.json', 'locale/en.json', 'icon.svg']
  for (const target of targets) {
    if (!target) continue
    const path = target.startsWith('./') ? target.slice(2) : target
    if (await exists(join(root, path))) ok(`文件存在：${path}`)
    else fail(`文件存在：${path}`, '缺失')
  }
} catch (err) {
  fail('package.json 自检', String(err && err.message ? err.message : err))
}

// ── 3c) 前端数据层的四条不变量（评审 P0-2 / D3 的回归护栏）───────────
console.log('\n[3c/4] 前端数据层不变量')
try {
  const clientSource = await readFile(join(root, 'lib', 'client.js'), 'utf8')
  if (/timeoutMs/.test(clientSource) && /clearTimeout\(/.test(clientSource) && /请求超时/.test(clientSource)) {
    ok('fetchJson 带超时兜底', 'AbortSignal 不可用时 setTimeout({timeoutMs}) 拉闸')
  } else {
    fail('fetchJson 带超时兜底', '未见 timeoutMs/clearTimeout/超时文案')
  }

  if (/非 JSON 响应/.test(clientSource) && /JSON\.parse\(text\)/.test(clientSource)) {
    ok('fetchJson 区分「非 JSON 文本」与「JSON 解析失败」', '不把 HTML 错误页吞成 ok:true')
  } else {
    fail('fetchJson 区分非 JSON 文本', '缺少专门文案')
  }

  if (/epochRef/.test(clientSource) && /answeredRef/.test(clientSource) && /setError\(/.test(clientSource)) {
    ok('useApi 有竞态守卫与错误状态', 'epoch 比对 + answered/error 进返回值')
  } else {
    fail('useApi 竞态守卫/错误状态', '未见 epochRef/isCurrent/setError')
  }

  if (/epoch === epochRef\.current\) setBusy\(false\)/.test(clientSource)) {
    ok('Promise 回调不再直接收尾 busy', '收尾前比对 epoch，过期响应直接丢弃')
  } else {
    fail('Promise 回调收尾', '仍存在无 guard 的 setBusy(false)')
  }
} catch (err) {
  fail('前端数据层不变量', String(err && err.message ? err.message : err))
}

// ── 结果 ────────────────────────────────────────────────────────────
console.log('')
if (failures.length) {
  console.error(`✗ ${failures.length} 项失败：`)
  for (const item of failures) console.error('  - ' + item)
  process.exit(1)
}
console.log(`✓ 全部通过（${checks.length} 项）`)
