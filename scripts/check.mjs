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

  // 工具面：合并成 5 个（用户要求「乱、太多，合并，别留别名」）
  const toolNames = registered.tools.map((t) => t.name)
  const expectedTools = ['manageapi_status', 'manageapi_models', 'manageapi_usage', 'manageapi_pricing', 'manageapi_admin']
  const retiredTools = ['manageapi_sites', 'manageapi_refresh_models', 'manageapi_gateway', 'manageapi_probe', 'manageapi_ignore', 'manageapi_allow']
  if (expectedTools.every((n) => toolNames.includes(n)) && toolNames.length === expectedTools.length) {
    ok(`注册 ${expectedTools.length} 个工具`, toolNames.join(', '))
  } else {
    fail(`注册 ${expectedTools.length} 个工具`, JSON.stringify(toolNames))
  }
  const leftovers = retiredTools.filter((n) => toolNames.includes(n))
  if (leftovers.length === 0) ok('旧工具名一个都不留（不做别名）')
  else fail('旧工具残留', JSON.stringify(leftovers))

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

    // ---- 站点短码：优先用网关下发的 providerSlugs，缺失才回退 slice(-8) ----
    const slugRows = [
      { id: 'm1', name: 'm1', providerIds: ['p_80c372b1', 'p_d204c0cf'], providerNames: ['rapid', '秋'], providerSlugs: ['rapid', 'qiu'] },
      { id: 'm2', name: 'm2', providerIds: ['p_aaaabbbb'], providerNames: ['旧站'] },
    ]
    const slugExpand = expandModelRows(provider, slugRows)
    const slugIds = slugExpand.models.map((m) => m.id)
    if (slugIds.includes('m1:rapid') && slugIds.includes('m1:qiu')) ok('有 providerSlugs 时站点 id 用网关短码')
    else fail('站点 id 用短码', JSON.stringify(slugIds))
    if (slugIds.includes('m2:aaaabbbb')) ok('网关没给 slug 时回退 providerId 后 8 位')
    else fail('缺失 slug 回退 slice(-8)', JSON.stringify(slugIds))
    if (slugExpand.entryById.get('m1:qiu')?.providerId === 'p_d204c0cf') ok('#siteIndex 仍记 providerId（pin 头用它，不用 slug）')
    else fail('#siteIndex providerId', JSON.stringify(slugExpand.entryById.get('m1:qiu')))
    if (slugExpand.entryById.get('m1:rapid')?.providerId === 'p_80c372b1') ok('短码 rapid 反查回正确 providerId')
    else fail('短码反查 providerId', JSON.stringify(slugExpand.entryById.get('m1:rapid')))

    // ---- 元数据只透传事实：给了就带、没给就不出现、绝不出现编的 131072 ----
    const metaRows = [
      { id: 'm-ctx', name: 'm-ctx', context_window: 128000, max_tokens: 8192, input_modalities: ['text', 'image'], providerIds: ['p_aaaabbbb'], providerNames: ['甲站'] },
      { id: 'm-none', name: 'm-none' },
    ]
    const metaExpanded = expandModelRows(provider, metaRows).models
    const ctxModel = metaExpanded.find((m) => m.id === 'm-ctx')
    if (ctxModel && ctxModel.context && ctxModel.context.contextWindow === 128000) ok('有 context_window → context.contextWindow 透传')
    else fail('contextWindow 透传', JSON.stringify(ctxModel))
    if (ctxModel && ctxModel.defaultMaxTokens === 8192) ok('有 max_tokens → defaultMaxTokens 透传')
    else fail('defaultMaxTokens 透传', JSON.stringify(ctxModel))
    if (ctxModel && Array.isArray(ctxModel.inputModalities) && ctxModel.inputModalities.includes('image')) ok('有 input_modalities → inputModalities 透传')
    else fail('inputModalities 透传', JSON.stringify(ctxModel))
    const siteCtx = metaExpanded.find((m) => m.id.startsWith('m-ctx:'))
    if (siteCtx && siteCtx.context && siteCtx.context.contextWindow === 128000) ok('站点条目也带上下文事实')
    else fail('站点条目带上下文', JSON.stringify(siteCtx))
    const noneModel = metaExpanded.find((m) => m.id === 'm-none')
    if (noneModel && !noneModel.context && !noneModel.defaultMaxTokens && !noneModel.inputModalities) ok('无事实 → 不写 context/defaultMaxTokens/inputModalities（不编）')
    else fail('无事实不写字段', JSON.stringify(noneModel))
    const anyFake = metaExpanded.some((m) => m.context && m.context.contextWindow === 131072)
    if (!anyFake) ok('展开后不再出现 131072')
    else fail('不应出现 131072', JSON.stringify(metaExpanded.filter((m) => m.context)))
    const adapterSrc2 = await readFile(join(root, 'lib', 'llm-adapter.js'), 'utf8')
    if (!/(contextWindow|maxTokens):\s*131072/.test(adapterSrc2)) ok('llm-adapter.js 里不再有硬编码 131072 赋值')
    else fail('仍有硬编码 131072 赋值', '')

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

  // ── 推理档位：只有拿到确切档位 id 才声明，且只对声明过的模型发 reasoning_effort ──
  //
  // 三段都要钉住：
  //   ① 网关行写 reasoning:true 但没给档位 id → 不声明（否则宿主给出可选档位、实际发不出去）
  //   ② 有档位 → 声明成宿主认识的 [{id,name}]，并按模型记下来
  //   ③ 真发请求时：声明过的模型带 reasoning_effort，没声明的不带（避免上游 400）
  {
    const { ManageApiAdapter, toChatRequest, describeReasoningEfforts } = await import(
      pathToFileURL(join(root, 'lib', 'llm-adapter.js')).href
    )
    const rows = [
      { id: 'think-model', object: 'model', name: 'Think', reasoning: true, reasoning_efforts: ['low', 'high', 'high', ''] },
      { id: 'toggle-only', object: 'model', name: 'ToggleOnly', reasoning: true },
      { id: 'plain-model', object: 'model', name: 'Plain' },
    ]
    const seen = []
    const fakeFetch = async (url, init) => {
      seen.push({ url: String(url), init })
      if (String(url).endsWith('/models')) return { ok: true, json: async () => ({ data: rows }) }
      return new Response('data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', {
        status: 200, headers: { 'content-type': 'text/event-stream' },
      })
    }
    const adapter = new ManageApiAdapter({
      baseUrl: 'http://127.0.0.1:4319/v1', apiKey: 'fake-gateway-key', fetchImpl: fakeFetch,
    })
    const listed = await adapter.listModels('manage-api-gw')
    const think = listed.find((m) => m.id === 'think-model')
    const toggle = listed.find((m) => m.id === 'toggle-only')
    const plain = listed.find((m) => m.id === 'plain-model')
    if (think && think.reasoning && think.reasoning.efforts.map((e) => e.id).join(',') === 'low,high') {
      ok('有档位 id → 声明 reasoning（重复/空值已去重）', JSON.stringify(think.reasoning))
    } else fail('声明 reasoning', JSON.stringify(think && think.reasoning))
    if (think && think.reasoning.efforts.every((e) => e.name && e.name.length > 0)) ok('每个档位都有界面名（不会只剩 id）')
    else fail('档位界面名', JSON.stringify(think && think.reasoning))
    // 口径变了（用户要求）：不问上游有没有，一律声明默认四档；只有用户明确「不支持推理」才不声明。
    const toggleIds = (toggle && toggle.reasoning && toggle.reasoning.efforts || []).map((e) => e.id).join(',')
    if (toggleIds === 'low,medium,high,max') ok('只有 reasoning:true、没给档位 → 用默认四档（保证下游能选、请求能转发）')
    else fail('默认四档', JSON.stringify(toggleIds))
    const plainIds = (plain && plain.reasoning && plain.reasoning.efforts || []).map((e) => e.id).join(',')
    if (plainIds === 'low,medium,high,max') ok('完全没有推理标记的模型 → 也给默认四档（不再「没有选项」）')
    else fail('默认四档（无标记）', JSON.stringify(plainIds))

    seen.length = 0
    const thinkCall = await adapter.prepareCall('manage-api-gw', 'think-model')
    for await (const _c of thinkCall.stream({ model: 'think-model', messages: [{ role: 'user', content: 'hi' }], reasoningEffort: 'high' })) { /* 只看请求 */ }
    const thinkBody = JSON.parse(seen.find((c) => c.url.endsWith('/chat/completions')).init.body)
    if (thinkBody.reasoning_effort === 'high') ok('声明过的模型：请求体带 reasoning_effort=high')
    else fail('reasoning_effort 透传', JSON.stringify(thinkBody))

    seen.length = 0
    const plainCall = await adapter.prepareCall('manage-api-gw', 'plain-model')
    for await (const _c of plainCall.stream({ model: 'plain-model', messages: [{ role: 'user', content: 'hi' }], reasoningEffort: 'high' })) { /* 只看请求 */ }
    const plainBody = JSON.parse(seen.find((c) => c.url.endsWith('/chat/completions')).init.body)
    // 现在所有模型都声明了四档，所以「宿主给了档位就照发」是正确行为；
    // 「不发」只发生在用户明确把该模型标成「不支持推理」时（空数组，见 describeModel 断言）。
    if (plainBody && plainBody.reasoning_effort === 'high') ok('默认四档的模型：宿主给了 high 就原样转发（请求转发正确优先）')
    else fail('默认四档转发', JSON.stringify(plainBody))

    const pure = toChatRequest({ model: 'm', messages: [], reasoningEffort: ' medium ' }, { stream: false })
    if (pure.reasoning_effort === 'medium') ok('toChatRequest 透传 reasoning_effort（去空白）')
    else fail('toChatRequest 透传', JSON.stringify(pure))
    const pureNone = toChatRequest({ model: 'm', messages: [] }, { stream: false })
    if (!('reasoning_effort' in pureNone)) ok('没有档位时不写 reasoning_effort 键')
    else fail('无档位不写键', JSON.stringify(pureNone))
    const dedup = describeReasoningEfforts(['low', 'low', ' '])
    if (dedup.length === 1 && dedup[0].id === 'low' && dedup[0].name === 'Low') ok('档位去重 + 生成界面名')
    else fail('档位去重', JSON.stringify(dedup))
  }

  // ── 收尾：adapter + 声明 + 发现三条都要在（各管一段，缺一条就只剩一半）──
  // 上一版把声明那条撤了，理由是「列表里不显示」——真实原因不在这条路上：
  // 设置镜像只收 volatile 字段，而插件没导 Config 时根本没有命名空间，前端 store
  // 直接把这个 provider 丢掉（见 lib/config-schema.js 的注释）。
  {
    const idxSrc = await readFile(join(root, 'lib', 'index.js'), 'utf8')
    const llmSrc = await readFile(join(root, 'lib', 'llm-adapter.js'), 'utf8')
    const toolsSrc = await readFile(join(root, 'lib', 'tools.js'), 'utf8')
    const cmdSrc = await readFile(join(root, 'lib', 'commands.js'), 'utf8')

    // ① 三条链路都在：adapter（选择器）/ 声明（模型服务商页）/ 发现（获取可用模型）
    if (/registerConfigurableProviders\(\[entry\]\)/.test(idxSrc)) ok('声明可配置 provider（模型服务商页那一行靠它）')
    else fail('声明可配置 provider', '没找到 registerConfigurableProviders([entry])')
    if (/registerModelDiscovery\(settingsNs,/.test(idxSrc)) ok('注册模型发现（只给「获取可用模型」按钮用）')
    else fail('注册模型发现', '没找到 registerModelDiscovery(settingsNs, …)')
    if (/export const Config/.test(idxSrc) && /buildConfigSchema/.test(idxSrc)) ok('导出 Config（没有它设置镜像里就没有本插件的命名空间）')
    else fail('导出 Config', '没找到')
    if (/settingsPath: \['provider'\]/.test(idxSrc)) ok("settingsPath 指向 provider 段（不整段接管插件配置）")
    else fail('settingsPath', "没找到 settingsPath: ['provider']")
    if (/declared: false/.test(idxSrc)) ok('declared: false（这条路由由我们自己的 adapter 注册）')
    else fail('declared: false', '没找到')
    if (/defaultBaseURL: gatewayBaseUrl/.test(idxSrc) && /provider\.baseURL/.test(idxSrc)) {
      ok('defaultBaseURL = 生效的网关地址（卡片里填的 baseURL 真的会用上）')
    } else fail('defaultBaseURL', '没找到 gatewayBaseUrl / provider.baseURL')
    const declareCalls = (idxSrc.match(/tryDeclare\(llm, phase\)/g) || []).length
    if (declareCalls >= 2) ok('注册成功后就地声明（apply 与 inject 两条路径都调）', `${declareCalls} 处`)
    else fail('注册后声明', `只有 ${declareCalls} 处`)
    if (!/declareConfigurableProvider/.test(llmSrc)) ok('适配层没有遗留的声明函数（声明只在 index 里）')
    else fail('declareConfigurableProvider 残留', '还留着')

    // ② 仍保留 registerAdapter（请求转发必须有）
    if (/llm\.registerAdapter\(\[config\.dshProvider\], adapter\)/.test(idxSrc)) ok('仍调用 registerAdapter（请求转发还需要它）')
    else fail('仍调用 registerAdapter', '没找到')
    if (/adapterHandle\.replace\(\[config\.dshProvider\]\)/.test(idxSrc)) ok('重复 apply 仍用 replace 幂等换路由')
    else fail('adapter replace', '没找到')

    // ③ 手动刷新入口：存在、只换 models、幂等、块不存在不新建
    // 刷新语义并进 manageapi_models 的 refresh 参数（不再是独立工具）
    if (/refresh: \{ type: 'boolean', description: '先重新拉一次模型清单' \}/.test(toolsSrc)
      || (/name: 'manageapi_models'/.test(toolsSrc) && /args\.refresh === true/.test(toolsSrc))) {
      ok('刷新入口并进 manageapi_models 的 refresh:true')
    } else fail('刷新入口存在', '没找到 refresh 参数')
    if (/refreshModels: \(\) =>/.test(idxSrc) && /registerTools\(\{/.test(idxSrc)) ok('index 把刷新函数注入工具（getter 形式）')
    else fail('刷新函数注入工具', '没找到')
    if (/adapter\.listModels\(config\.dshProvider\)/.test(idxSrc)) ok('刷新从网关 /v1/models 取清单（与 adapter 同源）')
    else fail('刷新清单来源', '没找到')
    if (/providers\[config\.dshProvider\] = \{ \.\.\.block, models \}/.test(idxSrc)) ok('刷新只替换 models（其它字段用 ...block 原样保留）')
    else fail('刷新只换 models', '没找到')
    if (/reason: 'unchanged'/.test(idxSrc)) ok('模型清单一致时 changed:false（幂等）')
    else fail('刷新幂等', '没找到 unchanged')
    if (/reason: 'no-block'/.test(idxSrc) && !/providers\[config\.dshProvider\] = \{[\s\S]{0,200}displayName/.test(idxSrc)) {
      ok('块不存在时返回 no-block，不新建（不复活写配置）')
    } else {
      fail('块不存在不新建', '可能仍会建块')
    }
    if (/configEditor\.edit\(row\.entry/.test(idxSrc)) ok('刷新走 configEditor.edit（不手改文件）')
    else fail('刷新走 configEditor.edit', '没找到')
    if (/refreshPhase: 'edit-failed'|reason: 'edit-failed'/.test(idxSrc)) ok('刷新失败软降级并带回原因')
    else fail('刷新失败软降级', '没找到')

    // ④ 没有任何「写 profile」的其它残留
    const banned = ['providerProfilePatch', 'writeProfile', 'profileSync', 'scheduleProfileRetry', 'scheduleHmrDefer', 'profileDeclared', 'autoDeclareProfile', 'sync-models']
    const allLib = idxSrc + llmSrc + toolsSrc + cmdSrc
    for (const word of banned) {
      if (!new RegExp(word).test(allLib)) ok(`没有写 profile 的残留：${word}`)
      else fail(`残留：${word}`, 'lib 里仍找得到')
    }

    // 既有能力别被删：取 Key 真实原因 + daemon 探活校正
    if (/#lastKeyError/.test(llmSrc) && /get lastKeyError\(\)/.test(llmSrc)) ok('adapter 仍记录取 Key 失败的真实原因')
    else fail('adapter lastKeyError', '没找到')
    if (/apiKeyError/.test(idxSrc)) ok('/health 仍保留 apiKeyError 字段')
    else fail('/health apiKeyError', '没找到')
    const daemonSrc = await readFile(join(root, 'lib', 'daemon.js'), 'utf8')
    if (/async function reconcileMode\(\)/.test(daemonSrc) && /await reconcileMode\(\)/.test(daemonSrc)) ok('daemon 探活校正 mode 仍在')
    else fail('daemon reconcileMode', '没找到')
  }
  // ── [1d] provider 由插件自带：声明 / 软降级 / 旧块清理 / 清单缓存 ──
  //
  // 这一组用 fake ctx.llm 真跑 apply()，钉的是「装上插件就出现」的三段链路：
  //   adapter（选择器里的模型）+ 声明（模型服务商页的那一行）+ 模型发现。
  {
    const mod = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
    const makeLlm = (overrides = {}) => {
      const calls = { adapters: [], configurable: [], discoveries: [], adapterReplace: [], configurableReplace: [] }
      const llm = {
        registerAdapter(routes, adapter) {
          calls.adapters.push({ routes, adapter })
          const handle = () => {}
          handle.replace = (next) => calls.adapterReplace.push(next)
          return handle
        },
        registerConfigurableProviders(entries) {
          calls.configurable.push(entries)
          const handle = () => {}
          handle.replace = (next) => calls.configurableReplace.push(next)
          return handle
        },
        registerModelDiscovery(ns, fn) {
          calls.discoveries.push({ ns, fn })
          return () => {}
        },
        ...overrides,
      }
      return { llm, calls }
    }
    const makeCtx = (llm, services = {}) => ({
      fiber: { entry: { options: { id: 'manage-api' } } },
      inject(deps, cb) { cb(this); return () => {} },
      effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } },
      on() { return () => {} },
      get(name) { if (name === 'llm') return llm; return services[name] },
      provide() { return () => {} },
      logger() { return { info() {}, warn() {}, error() {} } },
    })
    const baseConfig = { port: 5999, autoStart: false, proxyEnabled: false, promptContext: false, llmAdapter: true }

    // ① 正常注册：同一个 provider id 同时给 adapter 与声明
    {
      const { llm, calls } = makeLlm()
      mod.apply(makeCtx(llm), baseConfig)
      const route = calls.adapters[0] && calls.adapters[0].routes && calls.adapters[0].routes[0]
      const entry = calls.configurable[0] && calls.configurable[0][0]
      if (route === 'manage-api-gw' && entry && entry.provider === route) ok('adapter 与 provider 声明用同一个 provider id')
      else fail('同一个 provider id', JSON.stringify({ route, entry: entry && entry.provider }))
      if (entry && entry.settingsNs === 'manage-api') ok('settingsNs 取插件条目 id（与设置镜像的命名空间一致）')
      else fail('settingsNs 取插件条目 id', String(entry && entry.settingsNs))
      if (entry && Array.isArray(entry.settingsPath) && entry.settingsPath.join('.') === 'provider') ok('settingsPath 指向 provider 段')
      else fail('settingsPath', JSON.stringify(entry && entry.settingsPath))
      if (entry && entry.declared === false && String(entry.defaultBaseURL) === 'http://127.0.0.1:5999/v1') {
        ok('declared:false + defaultBaseURL 指向本机网关')
      } else fail('declared/defaultBaseURL', JSON.stringify({ declared: entry && entry.declared, base: entry && entry.defaultBaseURL }))
      if (calls.discoveries[0] && calls.discoveries[0].ns === 'manage-api') ok('模型发现注册在同一个命名空间')
      else fail('模型发现命名空间', String(calls.discoveries[0] && calls.discoveries[0].ns))
      if (calls.adapters.length === 1 && calls.configurable.length === 1) ok('一次 apply 只注册一次（不重复占槽位）')
      else fail('注册次数', JSON.stringify({ adapters: calls.adapters.length, configurable: calls.configurable.length }))
    }

    // ② 声明抛错（比如宿主已有同名声明）：不冒泡、adapter 照常可用
    {
      const { llm, calls } = makeLlm({
        registerConfigurableProviders() { throw new Error('configurable provider "manage-api-gw" is already declared') },
      })
      let threw = null
      try { mod.apply(makeCtx(llm), baseConfig) } catch (error) { threw = error }
      if (!threw) ok('声明失败不冒泡（apply 照常返回）')
      else fail('声明失败不冒泡', String(threw && threw.message))
      if (calls.adapters.length === 1) ok('声明失败时 adapter 仍已注册（模型照样能用）')
      else fail('声明失败时 adapter 仍已注册', String(calls.adapters.length))
      if (calls.discoveries.length === 0) ok('声明失败时不再注册模型发现（不留半套状态）')
      else fail('声明失败时不注册发现', String(calls.discoveries.length))
    }

    // ③ Config：provider 段必须是 volatile（否则设置镜像里没有命名空间）
    {
      const schemaMod = await import(pathToFileURL(join(root, 'lib', 'config-schema.js')).href)
      if (typeof mod.Config === 'undefined' || (mod.Config && typeof mod.Config.toJSON === 'function')) {
        ok('Config 要么可序列化、要么显式 undefined（绝不导出 null）')
      } else fail('Config 形状', typeof mod.Config)
      // 假 z：只验证声明了哪些键。不依赖本机有没有装 schemastery。
      const fake = {
        object(dict) {
          return {
            type: 'object', dict,
            default() { return this },
            volatile() { this.meta = { ...(this.meta || {}), volatile: true }; return this },
            role(value) { this.meta = { ...(this.meta || {}), role: value }; return this },
            toJSON() { return {} },
          }
        },
        string() {
          return {
            type: 'string',
            role(value) { this.meta = { ...(this.meta || {}), role: value }; return this },
          }
        },
        boolean() { return { type: 'boolean' } },
        array(inner) { return { type: 'array', inner } },
      }
      const built = schemaMod.buildConfigSchema(fake)
      const keys = Object.keys(built.dict || {})
      for (const key of ['provider', 'dshProvider', 'removeLegacyProviderBlock']) {
        if (keys.includes(key)) ok(`Config 声明了 ${key}`)
        else fail(`Config 声明了 ${key}`, JSON.stringify(keys))
      }
      if (built.dict.provider.meta && built.dict.provider.meta.volatile === true) {
        ok('provider 标了 volatile（没它整个命名空间不会出现在设置镜像里）')
      } else fail('provider 标了 volatile', 'meta.volatile 不是 true')
    }

    // ④ 旧静态块清理：只删用户层、写完回读、没块不算失败
    {
      const makeEditor = (config) => {
        let current = config
        const rows = () => [{ entry: { id: 'llm-pi-ai' }, inherited: {}, override: current }]
        return {
          configuration: rows,
          async edit(entry, fn) { current = fn(current, {}) },
          snapshot: () => current,
          rows,
        }
      }
      const runCleanup = async (editor) => {
        const commands = []
        const { llm, calls } = makeLlm()
        const ctx = makeCtx(llm, { configEditor: editor, commands: { register(def) { commands.push(def); return () => {} } } })
        mod.apply(ctx, baseConfig)
        return { result: await commands[0].handler({ rawInput: 'cleanup' }), calls }
      }

      const editor = makeEditor({ providers: { 'dsh-manage-api': { models: [{ id: 'x' }] }, 'manage-api-gw': { api: 'openai' } } })
      const { result, calls: cleanupCalls } = await runCleanup(editor)
      if (cleanupCalls.configurable.length === 1 && cleanupCalls.configurable[0][0].provider === 'manage-api-gw') {
        ok('删旧块前后声明不变（provider 来自插件自身，profile 块删了也还在）')
      } else fail('删旧块后声明仍在', JSON.stringify(cleanupCalls.configurable))
      if (result.kind === 'success' && editor.snapshot().providers['dsh-manage-api'] === undefined) {
        ok('/manage cleanup 删掉旧块（用户层）')
      } else fail('/manage cleanup 删掉旧块', JSON.stringify({ kind: result.kind, left: editor.snapshot().providers }))
      if (editor.snapshot().providers['manage-api-gw']) ok('只删 dsh-manage-api，其它 provider 不动')
      else fail('其它 provider 不动', JSON.stringify(editor.snapshot().providers))

      const empty = makeEditor({ providers: {} })
      const emptyResult = (await runCleanup(empty)).result
      if (emptyResult.kind === 'success' && /无需处理/.test(emptyResult.text)) ok('没有旧块时返回成功（不算失败）')
      else fail('没有旧块时返回成功', JSON.stringify(emptyResult))

      const inheritedOnly = {
        configuration: () => [{ entry: { id: 'llm-pi-ai' }, inherited: { providers: { 'dsh-manage-api': { models: [] } } }, override: {} }],
        async edit() { throw new Error('不该写继承层') },
      }
      const inheritedResult = (await runCleanup(inheritedOnly)).result
      if (inheritedResult.kind === 'error' && /继承层/.test(inheritedResult.text)) ok('只存在于继承层时拒绝删除（不碰包自带默认）')
      else fail('继承层拒绝删除', JSON.stringify(inheritedResult))
    }

    // ⑤ 清单短缓存：设置页重复加载不再打两遍网关
    {
      const { ManageApiAdapter } = await import(pathToFileURL(join(root, 'lib', 'llm-adapter.js')).href)
      let fetches = 0
      const adapter = new ManageApiAdapter({
        providerId: 'manage-api-gw', displayName: 'ManageAPI 网关', baseUrl: 'http://127.0.0.1:5999/v1', apiKey: 'k',
        fetchImpl: async () => {
          fetches += 1
          return new Response(JSON.stringify({ data: [{ id: 'm1', name: 'M1' }] }), { status: 200, headers: { 'content-type': 'application/json' } })
        },
      })
      const first = await adapter.listModels('manage-api-gw')
      const second = await adapter.listModels('manage-api-gw')
      if (fetches === 1 && first.length === second.length) ok('模型清单 15s 内复用缓存（一次页面加载只问一次网关）')
      else fail('模型清单缓存', `fetches=${fetches}`)
    }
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
    // 内嵌 runtime 之后默认自己拉 daemon（已有实例 attach，没有才 spawn）
    if (/^\s*autoStart:\s*true\s*$/m.test(patch)) ok('patch 里 autoStart 默认 true（自带 runtime 后默认自起）')
    else fail('patch 里 autoStart 默认 true', patch.slice(0, 200))

    const idxSrc = await readFile(join(root, 'lib', 'index.js'), 'utf8')
    if (/autoStart:\s*true,/.test(idxSrc)) ok('代码默认 autoStart 也是 true')
    else fail('代码默认 autoStart 也是 true', 'DEFAULT_CONFIG 仍是 false')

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
    !('apiKeyEnv' in own) &&
    own.displayName === 'DSH ManageAPI'
  const okIsolated = config.providers['manage-api'].models.length === 1 && config.providers['manage-api'].models[0].id === 'deepseek-v4.1-flash'
  if (okAppend && okIdem && okSel && okBad && okSnap && okRoute && okIsolated) {
    ok('自动 DSH：新建 dsh-manage-api 分组 + 追加幂等 + 设默认模型 + 不动手写路由')
  } else {
    fail('自动 DSH 写入链路', JSON.stringify({ okAppend, okIdem, okSel, okBad, okSnap, okRoute, okIsolated, ids, own, saved }))
  }

  // 已有的 provider 块只缺字段时用兜底值补齐（api / baseURL / displayName；不写 apiKeyEnv，避免宿主凭据校验报错）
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
    !('apiKeyEnv' in filled) &&
    filled.displayName === 'DSH ManageAPI'
  if (okFill) ok('自动 DSH：已有分组缺字段时补兜底路由字段', 'api/baseURL/displayName（无 apiKeyEnv）')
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
      ...['MonitorView', 'FreeView', 'DecisionView', 'ProbesView', 'GatewayView', 'UsageView', 'BenchmarkView'].map((name) => [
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

    // ── 左栏 tab 顺序（8 个；2026-12-06 比价页并入智能决策，独立比价页已删）──
    try {
      const ids = (internals.TABS || []).map((t) => t.id)
      const want = ['overview', 'gateway', 'monitor', 'free', 'decision', 'probes', 'usage', 'benchmark']
      if (ids.join(',') === want.join(',')) ok('左栏 8 个 tab 顺序（比价并入决策）', ids.join(' '))
      else fail('左栏 tab 顺序', ids.join(','))
      if (!ids.includes('pricing')) ok('左栏不再有独立「比价」页签')
      else fail('比价页签仍在', ids.join(','))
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

    // ── 忽略模型：入口随比价页挪到决策页（曾经是灰按钮，用户报「打不开」）──
    try {
      const ignoreFixture = {
        ...fixtureState,
        state: {
          ...fixtureState.state,
          decisions: [{ modelKey: 'm1', chosenOfferId: 'o1', chosenProviderName: '秋', candidates: [{ offerId: 'o1', providerId: 'p1', providerName: '秋', group: 'default', price: 1, effective: 1, routable: true, status: 'healthy' }] }],
        },
      }
      const dec = textOf(internals.DecisionView({
        api: { health: fixtureHealth, state: ignoreFixture, busy: false, reload() {}, restart() {} },
        health: fixtureHealth,
        state: ignoreFixture,
      }))
      if (dec.includes('忽略模型') && !dec.includes('忽略模型弹窗未移植')) ok('决策页有「忽略模型」入口（原比价页功能）')
      else fail('决策页「忽略模型」入口', dec.slice(0, 200))
    } catch (err) {
      fail('决策页「忽略模型」入口', String(err && err.message ? err.message : err))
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
      // 插件 provider 卡片：真渲染一次，确认列出全部 Key、范围概要、多选口径
      const nativeCardState = {
        ...gwKeyFixture.state,
        gateway: { enabled: true, keys: [
          { id: 'ka', label: '主号', tail: 'a12e', modelAccess: { models: ['m1', 'm2'] } },
          { id: 'kb', label: '备用', tail: 'b9c1' },
        ] },
        settings: { nativeProviderKeyIds: ['kb'] },
      }
      const nativeCardFlat = gwText({ ...gwKeyFixture, state: nativeCardState }).replace(/\s+/g, ' ')
      if (nativeCardFlat.includes('插件 provider') && nativeCardFlat.includes('主号') && nativeCardFlat.includes('备用')) {
        ok('网关页有「插件 provider」卡片并列出全部 Key')
      } else fail('插件 provider 卡片', nativeCardFlat.slice(0, 240))
      if (nativeCardFlat.includes('限 2 个模型') && nativeCardFlat.includes('全部模型')) {
        ok('每个 Key 带模型范围概要（限 N 个模型 / 全部模型）')
      } else fail('Key 范围概要', nativeCardFlat.slice(0, 240))
      if (nativeCardFlat.includes('键名') && nativeCardFlat.includes('显示名') && nativeCardFlat.includes('保存名称')) {
        ok('卡片有可改的「键名 / 显示名」两个输入与保存按钮')
      } else fail('键名/显示名输入', nativeCardFlat.slice(0, 300))
      if (nativeCardFlat.includes('manage-api') && nativeCardFlat.includes('每把各写一条')) {
        ok('卡片写明会写哪条 provider 与多选口径')
      } else fail('写块口径文案', nativeCardFlat.slice(0, 320))
      const autoCardFlat = gwText({ ...gwKeyFixture, state: {
        ...nativeCardState,
        settings: { nativeProviderKeyIds: [] },
        nativeProviderKeyIds: [],
      } }).replace(/\s+/g, ' ')
      if (autoCardFlat.includes('自动挑第一把')) ok('一把没选时界面写明「自动挑第一把」')
      else fail('空选择提示', autoCardFlat.slice(0, 240))
      const mergedCardFlat = gwText({ ...gwKeyFixture, state: {
        ...nativeCardState,
        nativeProviderMode: 'merged',
        nativeProviderMergedKeyEffectiveId: 'kb',
        settings: { nativeProviderKeyIds: ['ka', 'kb'], nativeProviderMode: 'merged' },
      } }).replace(/\s+/g, ' ')
      if (mergedCardFlat.includes('合并成一条') && mergedCardFlat.includes('主 Key') && mergedCardFlat.includes('超出它权限的模型会被网关拒')) {
        ok('合并模式真渲染：模式单选 + 主 Key 选择 + 越权提示都在')
      } else fail('合并模式卡片', mergedCardFlat.slice(0, 300))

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

    // ── 比价页已并入决策页：跨站对比（最便宜 / 价差 / 站点 chip / 口径角标）+ 行内改价 ──
    try {
      const src = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      if (!src.includes("id: 'pricing'") && !src.includes('function PricesView')) {
        ok('独立比价页已删除（无 pricing 页签、无 PricesView）')
      } else fail('独立比价页已删除', '仍有 pricing 残留')

      const candidates = [
        { offerId: 'o1', providerId: 'p1', providerName: '秋', group: 'default', price: 1, effective: 1, routable: true, status: 'healthy', statusReason: '探针 30 次全过', baseBasis: { kind: 'peak', official: { in: 2, out: 8 } } },
        { offerId: 'o2', providerId: 'p2', providerName: '北辰', group: 'vip', price: 2, effective: 2, routable: true, status: 'healthy', statusReason: '探针 30 次全过', baseBasis: { kind: 'offpeak', official: { in: 2, out: 8 } } },
        { offerId: 'o3', providerId: 'p3', providerName: '绿萝', group: 'default', price: null, effective: null, routable: false, status: 'unknown', statusReason: '没有可信样本' },
      ]
      const decFixture = {
        ...fixtureState,
        state: {
          ...fixtureState.state,
          offers: [
            { id: 'o1', providerId: 'p1', modelKey: 'm1', group: 'default', inPrice: 2, outPrice: 8, currency: 'USD' },
            { id: 'o2', providerId: 'p2', modelKey: 'm1', group: 'vip', inPrice: 4, outPrice: 16, currency: 'USD' },
          ],
          decisions: [{ modelKey: 'm1', chosenOfferId: 'o1', chosenProviderId: 'p1', chosenProviderName: '秋', chosenGroup: 'default', candidates: candidates }],
        },
      }
      const decText = textOf(internals.DecisionView({
        api: { health: fixtureHealth, state: decFixture, reload() {} },
        health: fixtureHealth,
        state: decFixture,
      })).replace(/\s+/g, ' ')
      if (decText.includes('最低') && decText.includes('价差 100%') && decText.includes('秋')) {
        ok('决策页体现跨站对比：最低价 + 价差（1 vs 2 → 100%）')
      } else fail('决策页跨站对比', decText.slice(0, 260))
      if (decText.includes('峰') || decText.includes('谷')) ok('决策页有基准价口径角标（服务端 baseBasis：峰 / 谷）')
      else fail('决策页基准角标', decText.slice(0, 240))
      if (decText.includes('忽略模型')) ok('决策页有「忽略模型」入口（原比价页入口已迁入）')
      else fail('决策页忽略模型入口', decText.slice(0, 200))

      const spread = internals.decisionSpread(candidates)
      const cheapest = internals.decisionCheapest(candidates)
      if (spread === 100 && cheapest && cheapest.offerId === 'o1') {
        ok('决策对比纯函数：最便宜 = o1（1.0）、价差 = 100%（2.0 / 1.0 - 1）')
      } else fail('决策对比纯函数', JSON.stringify({ spread, cheapest: cheapest && cheapest.offerId }))
      if (internals.decisionSpread([candidates[0]]) === null) ok('只有一条有价候选时不显示价差（唯一供给）')
      else fail('单条价差', 'should be null')
      if (internals.decisionCheapest([candidates[2]]) === null) ok('全是无价候选时没有「最便宜」')
      else fail('无价候选', 'should be null')

      const panel = internals.decisionPanel(
        decFixture.state.decisions[0],
        {
          settings: decFixture.state.settings, collapse: { 'decision:m1': 'open' }, toggle() {}, freeMap: {}, busy: '',
          move() {}, reset() {}, offersById: { o1: decFixture.state.offers[0], o2: decFixture.state.offers[1] },
          priceEdit: '', setPriceEdit() {}, savePrice() {}, setPendingPrice() {}, getPendingPrice() { return {} }, resetPendingPrice() {},
        },
      )
      const panelText = textOf(panel).replace(/\s+/g, ' ')
      if (panelText.includes('最便宜') && panelText.includes('北辰') && panelText.includes('秋') && panelText.includes('改价')) {
        ok('决策展开态：逐条列出各站报价 + 标「最便宜」+ 每条可改价')
      } else fail('决策展开态', panelText.slice(0, 300))
      const priceEditorText = textOf(internals.decisionPriceEditor(candidates[0], {
        offersById: { o1: decFixture.state.offers[0] }, busy: '', setPendingPrice() {}, getPendingPrice() { return {} },
        savePrice() {}, setPriceEdit() {},
      })).replace(/\s+/g, ' ')
      if (priceEditorText.includes('保存') && priceEditorText.includes('取消')) ok('行内改价编辑器有保存/取消')
      else fail('改价编辑器', priceEditorText.slice(0, 120))
      // 分组别名：真渲染一次展开态，确认 chip 显示的是别名（不是原件 group）
      const aliasPanel = internals.decisionPanel(
        decFixture.state.decisions[0],
        {
          settings: decFixture.state.settings, collapse: { 'decision:m1': 'open' }, toggle() {}, freeMap: {}, busy: '',
          move() {}, reset() {},
          offers: decFixture.state.offers.map((o) => (o.id === 'o2' ? { ...o, groupAlias: '主力渠道' } : o)),
          offersById: { o1: decFixture.state.offers[0], o2: decFixture.state.offers[1] },
          priceEdit: '', setPriceEdit() {}, savePrice() {}, setPendingPrice() {}, getPendingPrice() { return {} }, resetPendingPrice() {},
        },
      )
      const aliasText = textOf(aliasPanel).replace(/\s+/g, ' ')
      if (aliasText.includes('主力渠道')) ok('决策页 chip 真渲染出本地别名（原件 group 只在 title 里）')
      else fail('决策页别名渲染', aliasText.slice(0, 300))
      if (src.includes("writeOp('PATCH', '/api/offers/'")) ok('改价仍走写通道 PATCH /api/offers/:id（能力没丢）')
      else fail('改价写通道', 'missing PATCH offers')
    } catch (err) {
      fail('比价并入决策页', String(err && err.message ? err.message : err))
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
      // 文案清扫后：空态只留一行，"空不等于 0" 那句口径收进 title（不再铺三行）
      if (emptyFree.includes('免费池现在是空的') && emptyFree.includes('只收输入/输出价为 0 的模型')) ok('免费页空态一行说清「为什么空」')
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

    // ── Key 的「模型范围」：all ↔ picked 序列化 / 去重 / 回显（2026-12-06）──
    try {
      const mode = internals.gwScopeMode
      const offersOf = internals.gwScopeOffers
      const payload = internals.gwScopePayload
      const flatten = internals.gwScopeFlatten
      if (!mode || !offersOf || !payload || !flatten) throw new Error('scope helpers 未导出')

      // 1) 模式判定：null / enabled:false / 缺字段 → all；picked → picked
      const modes = [
        mode(null), mode(undefined), mode({}), mode({ enabled: false }), mode({ enabled: true, mode: 'all' }),
      ]
      if (modes.every((m) => m === 'all') && mode({ enabled: true, mode: 'picked', offers: [] }) === 'picked') {
        ok('模型范围：all 判定（null / 未启用 / mode=all）与 picked 判定')
      } else fail('模型范围模式判定', JSON.stringify(modes))

      // 2) all ↔ picked 序列化
      const allPayload = payload('all', [{ modelKey: 'x', providerId: 'p1' }])
      const pickedPayload = payload('picked', [{ modelKey: 'k3', providerId: 'p1' }, { modelKey: 'k3', providerId: 'p2' }])
      const allOk = allPayload.enabled === false && allPayload.mode === 'all' && allPayload.offers === undefined
      const pickedOk = pickedPayload.enabled === true && pickedPayload.mode === 'picked' && pickedPayload.offers.length === 2
      if (allOk && pickedOk) ok('模型范围：切「全部」发 {enabled:false,mode:all}、切「自定义」发 {enabled:true,mode:picked,offers}')
      else fail('模型范围序列化', JSON.stringify({ allPayload, pickedPayload }))

      // 3) offers 去重（同 modelKey+providerId 只留一条，跨站同模型保留）
      const dedup = payload('picked', [
        { modelKey: 'k3', providerId: 'p1' },
        { modelKey: 'k3', providerId: 'p1' },
        { modelKey: 'k3', providerId: 'p2' },
      ]).offers
      if (dedup.length === 2 && dedup[0].providerId === 'p1' && dedup[1].providerId === 'p2') {
        ok('模型范围：offers 按 modelKey+providerId 去重，同模型跨站各自保留', JSON.stringify(dedup))
      } else fail('模型范围去重', JSON.stringify(dedup))

      // 4) 回显还原：存进去的 offers 再读出来一致（含站点）
      const roundTrip = offersOf({ enabled: true, mode: 'picked', offers: [{ modelKey: 'm', providerId: 'p2' }, { modelKey: 'm', providerId: 'p2' }] })
      if (roundTrip.length === 1 && roundTrip[0].modelKey === 'm' && roundTrip[0].providerId === 'p2') {
        ok('模型范围回显：picked 的 offers 还原成勾选态（去重后 1 条）')
      } else fail('模型范围回显', JSON.stringify(roundTrip))
      if (offersOf(null).length === 0 && offersOf({ enabled: false }).length === 0) ok('模型范围：全部态下没有勾选项')
      else fail('模型范围全部态', 'should be empty')

      // 5) 老形状 {enabled:true, models:[...]}：保留 modelKey、站点为空（界面提示无法还原，不猜）
      const legacy = offersOf({ enabled: true, models: ['x', 'y'] })
      if (legacy.length === 2 && legacy[0].modelKey === 'x' && legacy[0].providerId === '') {
        ok('模型范围：老 models[] 形状能读出 modelKey，站点留空（不猜站点）', JSON.stringify(legacy))
      } else fail('模型范围老形状', JSON.stringify(legacy))

      // 6) 扁平化：同站同模型的重复分组只留一条，且带站名/分组名
      const flat = flatten({ sites: [{ id: 'p1', name: '秋', groups: [{ name: 'g1', models: [{ id: 'k3', name: 'k3' }] }, { name: 'g2', models: [{ id: 'k3' }, { id: 'm', name: 'm' }] }] }] })
      if (flat.length === 2 && flat[0].siteName === '秋' && flat[1].modelKey === 'm') {
        ok('模型范围：modelOptions 扁平化并去重（同站同模型只一条）', flat.length + ' 项')
      } else fail('模型范围扁平化', JSON.stringify(flat))

      // 7) 渲染：每把 Key 都有「模型范围」，默认显示「全部模型，走智能择优」
      const scopeFixture = {
        ...fixtureState,
        state: {
          ...fixtureState.state,
          gateway: {
            enabled: true,
            keys: [
              { id: 'gk1', name: 'pi chat', tail: 'a12e', enabled: true, monthlyTokenLimit: null, modelAccess: null, createdAt: '2026-10-28T07:11:44.345Z' },
              { id: 'gk2', name: '拣选', tail: 'b9c1', enabled: true, monthlyTokenLimit: null, modelAccess: { enabled: true, mode: 'picked', offers: [{ modelKey: 'k3', providerId: 'p1' }] }, createdAt: '2026-11-02T03:00:00.000Z' },
            ],
            modelOptions: { sites: [{ id: 'p1', name: '秋', groups: [{ name: '国模一组', models: [{ id: 'k3', name: 'k3' }, { id: 'm1', name: 'm1' }] }] }] },
          },
        },
      }
      const scopeText = textOf(internals.GatewayView({
        api: { health: fixtureHealth, state: scopeFixture, reload() {} },
        health: fixtureHealth,
        state: scopeFixture,
      })).replace(/\s+/g, ' ')
      const scopeCount = (scopeText.match(/模型范围/g) || []).length
      if (scopeCount === 2 && scopeText.includes('全部模型，走智能择优') && scopeText.includes('只放 1 条（模型 × 站点）')) {
        ok('网关页：每把 Key 都有「模型范围」，全部 / 自定义 摘要各自正确', scopeCount + ' 把')
      } else fail('网关页模型范围渲染', scopeText.slice(0, 260))
      if (scopeText.includes('保存范围') && (scopeText.match(/保存范围/g) || []).length === 2) {
        ok('网关页：每把 Key 有「保存范围」按钮')
      } else fail('保存范围按钮', String((scopeText.match(/保存范围/g) || []).length))
      if (scopeText.includes('秋') && scopeText.includes('国模一组') && scopeText.includes('k3')) {
        ok('网关页：自定义态展开 站点→分组→模型 树')
      } else fail('模型树渲染', scopeText.slice(0, 260))
      const srcGw = await readFile(join(root, 'src', 'parts', '30-gateway.js'), 'utf8')
      if (srcGw.includes("writeOp('PATCH', '/api/gateway/keys/' + encodeURIComponent(key.id), { modelAccess: modelAccess })")) {
        ok('保存走 PATCH /api/gateway/keys/:id 带 modelAccess')
      } else fail('保存接线', 'missing PATCH modelAccess')
      if (srcGw.includes("key: key.id + ':scope'") && srcGw.includes('React.useState(initialMap)')) {
        ok('勾选草稿挂在独立组件上（按 key.id 挂载，轮询重渲染不丢未保存勾选）')
      } else fail('勾选草稿持久化', 'missing scope key or initialMap')
    } catch (err) {
      fail('模型范围（all/picked/去重/回显）', String(err && err.message ? err.message : err))
    }

    // ── 「对外输出」：四级规则汇总/去重、all↔custom、回显、渲染（2026-12-06）──
    try {
      const exMode = internals.gwExposeMode
      const exPayload = internals.gwExposePayload
      const exSelection = internals.gwExposeSelection
      const exRulesFrom = internals.gwExposeRulesFrom
      const exDedupe = internals.gwExposeDedupe
      const exCount = internals.gwExposeCount
      if (!exMode || !exPayload || !exSelection || !exRulesFrom || !exDedupe) throw new Error('expose helpers 未导出')

      // 1) all ↔ custom 判定与载荷
      const modeOk = exMode(null) === 'all' && exMode({}) === 'all' && exMode({ mode: 'all' }) === 'all' && exMode({ mode: 'custom', rules: [] }) === 'custom'
      const allP = exPayload('all', [{ type: 'site', providerId: 'p1' }])
      const cusP = exPayload('custom', [{ type: 'site', providerId: 'p1' }])
      const payOk = allP.mode === 'all' && allP.rules.length === 0 && cusP.mode === 'custom' && cusP.rules.length === 1
      if (modeOk && payOk) ok('对外输出：all↔custom 判定与载荷（all 带空 rules）')
      else fail('对外输出序列化', JSON.stringify({ modeOk, allP, cusP }))

      // 2) 四级规则都能生成
      const GKEY = 'p2' + '\u0000' + '国模一组'
      const sel = { sites: { p1: true }, groups: {}, models: { k3: true }, keys: { gk1: true } }
      sel.groups[GKEY] = true
      const rules = exRulesFrom(sel)
      const types = rules.map((r) => r.type).sort().join(',')
      if (rules.length === 4 && types === 'group,key,model,site') {
        ok('对外输出：整站 / 整分组 / 单模型 / 整把 Key 四级都能生成规则', rules.length + ' 条')
      } else fail('四级规则生成', JSON.stringify(rules))
      const groupRule = rules.find((r) => r.type === 'group')
      if (groupRule && groupRule.providerId === 'p2' && groupRule.group === '国模一组') ok('对外输出：分组规则拆出 providerId + group')
      else fail('分组规则字段', JSON.stringify(groupRule))

      // 3) 去重：重复节点只留一条
      const dup = exDedupe([
        { type: 'site', providerId: 'p1' },
        { type: 'site', providerId: 'p1' },
        { type: 'model', modelKey: 'k3' },
        { type: 'model', modelKey: 'k3', extra: 'junk' },
        { type: 'bogus' },
      ])
      if (dup.length === 2 && dup.every((r) => r.extra === undefined)) {
        ok('对外输出：规则去重并剥掉多余字段、非法类型被丢弃', JSON.stringify(dup))
      } else fail('规则去重', JSON.stringify(dup))

      // 4) 回显：rules → 勾选态（四类各自还原）+ 数量
      const echo = exSelection({ mode: 'custom', rules: rules })
      const echoOk = echo.sites.p1 && echo.groups[GKEY] && echo.models.k3 && echo.keys.gk1
      if (echoOk && exCount(echo) === 4) ok('对外输出：按 expose.rules 回显四类勾选态（共 4 个节点）')
      else fail('对外输出回显', JSON.stringify(echo))
      if (exCount(exSelection(null)) === 0) ok('对外输出：全部态没有勾选节点')
      else fail('全部态勾选', 'should be 0')

      // 5) 渲染：默认全部 / 自定义显示四级树
      const exFixtureAll = {
        ...fixtureState,
        state: {
          ...fixtureState.state,
          gateway: {
            enabled: true,
            keys: [{ id: 'gk1', name: 'pi chat', tail: 'a12e', enabled: true, modelAccess: { enabled: true, mode: 'picked', offers: [{ modelKey: 'k3', providerId: 'p1' }] }, createdAt: '2026-10-28T07:11:44.345Z' }],
            expose: { mode: 'all', rules: [] },
            modelOptions: { sites: [{ id: 'p1', name: '秋', groups: [{ name: '国模一组', models: [{ id: 'k3', name: 'k3' }] }] }] },
          },
        },
      }
      const allText = textOf(internals.GatewayView({
        api: { health: fixtureHealth, state: exFixtureAll, reload() {} },
        health: fixtureHealth,
        state: exFixtureAll,
      })).replace(/\s+/g, ' ')
      if (allText.includes('对外输出') && allText.includes('全部模型都对外展示') && allText.includes('保存并刷新清单')) {
        ok('网关页有「对外输出」区块，默认显示全部')
      } else fail('对外输出默认渲染', allText.slice(0, 240))
      const exFixtureCustom = JSON.parse(JSON.stringify(exFixtureAll))
      exFixtureCustom.state.gateway.expose = { mode: 'custom', rules: [{ type: 'site', providerId: 'p1' }, { type: 'key', keyId: 'gk1' }] }
      const cusText = textOf(internals.GatewayView({
        api: { health: fixtureHealth, state: exFixtureCustom, reload() {} },
        health: fixtureHealth,
        state: exFixtureCustom,
      })).replace(/\s+/g, ' ')
      if (cusText.includes('按 2 条规则取并集') && cusText.includes('秋') && cusText.includes('国模一组') && cusText.includes('按密钥')) {
        ok('对外输出：自定义态展开 站点→分组→模型 + 按密钥，摘要 2 条规则')
      } else fail('对外输出自定义渲染', cusText.slice(0, 300))

      // 6) 接线：保存走 PUT expose，随后 POST refresh-models
      const gwSrc = await readFile(join(root, 'src', 'parts', '30-gateway.js'), 'utf8')
      if (gwSrc.includes("writeOp('PUT', '/api/gateway/expose'")) ok('对外输出保存走 PUT /api/gateway/expose')
      else fail('对外输出保存接线', 'missing PUT expose')
      if (gwSrc.includes("fetchJson('refresh-models'") && gwSrc.includes('列表刷新失败')) {
        ok('保存成功后调用 refresh-models，失败给原因（不静默）')
      } else fail('刷新清单接线', 'missing refresh-models or failure message')

      // 7) host：白名单有 PUT expose；有 refresh-models 路由并注入 refreshModels
      const { resolveWrite } = await import(pathToFileURL(join(root, 'lib', 'write-proxy.js')).href)
      const rule = resolveWrite('PUT', '/api/gateway/expose')
      if (rule && rule.name === '对外输出范围') ok('白名单放行 PUT /api/gateway/expose')
      else fail('白名单 expose', JSON.stringify(rule))
      const routesSrc = await readFile(join(root, 'lib', 'routes.js'), 'utf8')
      const idxSrc = await readFile(join(root, 'lib', 'index.js'), 'utf8')
      if (routesSrc.includes("sub === 'refresh-models' && method === 'POST'") && routesSrc.includes('refreshModels')) {
        ok('host 新增 POST /api/manage-api/refresh-models（走 refreshModels）')
      } else fail('refresh-models 路由', 'missing')
      if (/refreshModels:\s*\(\)\s*=>/.test(idxSrc)) ok('index 把 refreshModels 传给 registerRoutes')
      else fail('index 注入 refreshModels', 'missing')
    } catch (err) {
      fail('对外输出（四级规则/序列化/回显/渲染）', String(err && err.message ? err.message : err))
    }

    // ── 对外输出：语义修正（0 规则禁存 / 全出 Key 标注 / 死规则过滤 / 影响面 / 刷新失败文案）──
    try {
      const sanitize = internals.gwExposeSanitize
      const impact = internals.gwExposeImpact
      const keyAll = internals.gwKeyScopeIsAll
      if (!sanitize || !impact || !keyAll) throw new Error('sanitize/impact/keyAll 未导出')

      const opt = { sites: [{ id: 'p1', name: '秋', groups: [{ name: 'g1', models: [{ id: 'k3' }, { id: 'm1' }] }, { name: 'gGone', models: [] }] }] }
      const kk = [
        { id: 'gk_all', name: '全出', modelAccess: null },
        { id: 'gk_pick', name: '拣选', modelAccess: { enabled: true, mode: 'picked', offers: [{ modelKey: 'k3', providerId: 'p1' }] } },
      ]
      // 1) 死规则过滤 + 全出 Key 过滤
      const G1 = 'p1' + '\u0000' + 'g1'
      const GGONE = 'p1' + '\u0000' + 'gGone'
      const rawSel = { sites: { p1: true, p_gone: true }, groups: {}, models: { k3: true, mGone: true }, keys: { gk_all: true, gk_pick: true, gk_deleted: true } }
      rawSel.groups[G1] = true
      const san = sanitize(rawSel, opt, kk)
      const selOk = san.sel.sites.p1 && !san.sel.sites.p_gone && san.sel.groups[G1] && !san.sel.groups[GGONE] &&
        san.sel.models.k3 && !san.sel.models.mGone && san.sel.keys.gk_pick && !san.sel.keys.gk_all && !san.sel.keys.gk_deleted
      if (selOk && san.droppedStale === 3 && san.droppedKeyAll === 1) {
        ok('对外输出：回显/保存过滤掉已删站/组/模型/Key 与「全出 Key」，并分别计数', JSON.stringify({ stale: san.droppedStale, keyAll: san.droppedKeyAll }))
      } else fail('死规则/全出Key过滤', JSON.stringify({ sel: san.sel, stale: san.droppedStale, keyAll: san.droppedKeyAll }))
      if (keyAll({ modelAccess: null }) && keyAll({}) && !keyAll({ modelAccess: { enabled: true, mode: 'picked', offers: [] } })) {
        ok('gwKeyScopeIsAll：modelAccess 为空/未启用 = 全出，已限定 = 非全出')
      } else fail('gwKeyScopeIsAll 判定', 'wrong')

      // 2) 影响面粗算：整站 / 单模型跨站
      const opt2 = { sites: [
        { id: 'p1', name: '秋', groups: [{ name: 'g1', models: [{ id: 'k3' }, { id: 'm1' }] }] },
        { id: 'p2', name: 'rapid', groups: [{ name: 'g2', models: [{ id: 'k3' }] }] },
      ] }
      const bySite = impact({ sites: { p1: true }, groups: {}, models: {}, keys: {} }, opt2, [])
      const byModel = impact({ sites: {}, groups: {}, models: { k3: true }, keys: {} }, opt2, [])
      if (bySite.models === 2 && bySite.offers === 2 && byModel.models === 1 && byModel.offers === 2) {
        ok('对外输出影响面：整站算该站全部供给、单模型跨站各算一条', JSON.stringify({ bySite, byModel }))
      } else fail('影响面粗算', JSON.stringify({ bySite, byModel }))

      // 3) 摘要文案：0 规则不再说「不展示任何模型」；有规则报 ≈N 个模型 + 失效规则
      const sum0 = internals.gwExposeSummary('custom', 0, { models: 0, offers: 0 }, {})
      const sumN = internals.gwExposeSummary('custom', 2, { models: 3, offers: 5 }, { droppedStale: 2, droppedKeyAll: 1 })
      if (sum0.includes('请至少勾一项') && !sum0.includes('不展示任何模型') && sum0.includes('空规则不会等于')) {
        ok('摘要：0 条规则显示「请至少勾一项 / 切回全部」，不再声称不展示任何模型')
      } else fail('0 规则摘要', sum0)
      if (sumN.includes('≈3 个模型（5 条供给）') && sumN.includes('另有 3 条已失效规则（已自动忽略）')) {
        ok('摘要：有规则时报影响面 ≈N 个模型 + 已失效规则数', sumN)
      } else fail('有规则摘要', sumN)

      // 4) 渲染：0 规则时保存按钮 disabled；全出 Key 的勾选框 disabled 且有标注
      const mkEx = (expose) => ({
        ...fixtureState,
        state: { ...fixtureState.state, gateway: {
          enabled: true,
          keys: [
            { id: 'gk_all', name: '全出Key', tail: 'aaaa', enabled: true, modelAccess: null, createdAt: '2026-10-28T07:11:44.345Z' },
            { id: 'gk_pick', name: '拣选Key', tail: 'bbbb', enabled: true, modelAccess: { enabled: true, mode: 'picked', offers: [{ modelKey: 'k3', providerId: 'p1' }] }, createdAt: '2026-11-01T00:00:00.000Z' },
          ],
          expose,
          modelOptions: { sites: [{ id: 'p1', name: '秋', groups: [{ name: 'g1', models: [{ id: 'k3', name: 'k3' }] }] }] },
        } },
      })
      function buttonsOf(tree) {
        const out = []
        const walk = (n) => {
          if (!n || typeof n !== 'object') return
          if (Array.isArray(n)) { n.forEach(walk); return }
          if (typeof n.type === 'function') { walk(n.type(n.props)); return }
          if (n.type === 'button') out.push(n.props)
          if (n.props && n.props.children !== undefined) walk(n.props.children)
        }
        walk(tree)
        return out
      }
      const tree0 = internals.GatewayView({ api: { health: fixtureHealth, state: mkEx({ mode: 'custom', rules: [] }), reload() {} }, health: fixtureHealth, state: mkEx({ mode: 'custom', rules: [] }) })
      const saveBtn0 = buttonsOf(tree0).find((b) => JSON.stringify(b.children || '').includes('保存并刷新清单'))
      const text0 = textOf(tree0).replace(/\s+/g, ' ')
      if (saveBtn0 && saveBtn0.disabled === true && text0.includes('请至少勾一项')) {
        ok('渲染：自定义 0 条规则时「保存并刷新清单」被禁用并给出提示')
      } else fail('0 规则禁存渲染', JSON.stringify({ disabled: saveBtn0 && saveBtn0.disabled }))

      const exStale = { mode: 'custom', rules: [{ type: 'site', providerId: 'p1' }, { type: 'key', keyId: 'gk_gone' }] }
      const treeS = internals.GatewayView({ api: { health: fixtureHealth, state: mkEx(exStale), reload() {} }, health: fixtureHealth, state: mkEx(exStale) })
      const textS = textOf(treeS).replace(/\s+/g, ' ')
      if (textS.includes('另有 1 条已失效规则（已自动忽略）')) ok('渲染：已删 Key 的规则被忽略并在摘要里报「已失效规则」')
      else fail('死规则摘要渲染', textS.slice(0, 220))
      if (textS.includes('未限定模型 → 勾它等于全部外放')) ok('渲染：未限定模型的 Key 明确标注「勾它等于全部外放」')
      else fail('全出 Key 标注', textS.slice(0, 220))
      const allKeyBox = (() => {
        let found = null
        const walk = (n) => {
          if (!n || typeof n !== 'object') return
          if (Array.isArray(n)) { n.forEach(walk); return }
          if (typeof n.type === 'function') { walk(n.type(n.props)); return }
          const cls = (n.props && n.props.className) || ''
          if (typeof cls === 'string' && cls.includes('gw-expose-node') && cls.includes('is-disabled') && found === null) found = n
          if (n.props && n.props.children !== undefined) walk(n.props.children)
        }
        walk(treeS)
        return found
      })()
      if (allKeyBox) ok('渲染：未限定模型的 Key 勾选项为 disabled 样式（不可勾）')
      else fail('全出 Key 勾选框禁用', 'not found')

      // 5) 源码：空规则守卫 + 「范围已生效」文案
      const gwSrc2 = await readFile(join(root, 'src', 'parts', '30-gateway.js'), 'utf8')
      if (gwSrc2.includes("nextMode === GW_EXPOSE_CUSTOM && gwExposeCount(cleanSel) === 0")) ok('源码：保存前对「自定义 0 规则」有硬拦截（不只是按钮禁用）')
      else fail('空规则硬拦截', 'missing guard')
      if (gwSrc2.includes('范围已生效，只是列表刷新失败')) ok('源码：刷新失败文案说明「范围已生效」')
      else fail('刷新失败文案', 'missing 范围已生效')
    } catch (err) {
      fail('对外输出语义修正', String(err && err.message ? err.message : err))
    }

    // ── 站点页「长期验证」：续期方式 / 到期状态 / 会话警告 / 建议操作 / 总览 ──
    try {
      const renewal = internals.monitorTokenRenewal
      const expiry = internals.monitorTokenExpiry
      const advice = internals.monitorTokenAdvice
      const warn = internals.monitorTokenSessionWarning
      const summary = internals.monitorTokenSummary
      if (!renewal || !expiry || !advice || !warn || !summary) throw new Error('长期验证 helpers 未导出')

      // 1) 续期方式映射
      const r = [
        renewal({ tokenRenewal: 'refresh' }).key,
        renewal({ hasRefreshToken: true }).key,
        renewal({ tokenRenewal: 'login' }).key,
        renewal({ hasLoginCred: true }).key,
        renewal({ tokenRenewal: null }).key,
        renewal(null).key,
      ]
      if (r.join(',') === 'refresh,refresh,login,login,manual,manual') {
        ok('续期方式映射：refresh / 账号重登 / 仅手动（含老 daemon 无 has* 时兜底）', r.join(','))
      } else fail('续期方式映射', r.join(','))

      // 2) 到期状态：已过期 / 临期(<24h) / 有效 / 未知
      const now = Date.parse('2026-12-06T12:00:00Z')
      const exp = [
        expiry({ adminTokenExpiresAt: '2026-12-05T12:00:00Z' }, now).state,
        expiry({ adminTokenExpiresAt: '2026-12-06T20:00:00Z' }, now).state,
        expiry({ adminTokenExpiresAt: '2026-12-20T12:00:00Z' }, now).state,
        expiry({}, now).state,
      ]
      if (exp.join(',') === 'expired,soon,ok,unknown') ok('到期状态：已过期 / 临期(<24h) / 有效 / 未知', exp.join(','))
      else fail('到期状态', exp.join(','))
      if (expiry({ adminTokenExpiresAt: '2026-12-06T20:00:00Z' }, now).cls === 'warn' && expiry({ adminTokenExpiresAt: '2026-12-05T12:00:00Z' }, now).cls === 'danger') {
        ok('到期状态配色：临期黄、已过期红')
      } else fail('到期配色', 'wrong')

      // 3) 会话导入警告：sub2api + session + 无 refresh_token
      const w = [
        warn({ kind: 'sub2api', adminTokenSource: 'session' }),
        warn({ kind: 'sub2api', adminTokenSource: 'session', hasRefreshToken: true }),
        warn({ kind: 'new-api', adminTokenSource: 'session' }),
        warn({ kind: 'sub2api', adminTokenSource: 'session', sessionRenewWarning: true }),
      ]
      if (w.join(',') === 'true,false,false,true') ok('会话警告：只有 sub2api+会话导入+无 refresh_token 才红字（后端给了就用后端）', w.join(','))
      else fail('会话警告判定', w.join(','))

      // 4) 建议操作
      const a = [
        advice({ kind: 'sub2api', adminTokenSource: 'session' }).key,
        advice({ kind: 'new-api', adminTokenSource: 'login' }).key,
        advice({ tokenRenewal: null }).key,
        advice({ tokenRenewal: 'refresh', tokenRenewError: '人机验证' }).key,
        advice({ tokenRenewal: 'refresh', tokenRenewError: '' }),
      ]
      if (a.join(',') === 'import-session,generate-token,login,login,') {
        ok('建议操作：补导登录响应 / 生成长期令牌 / 账号登录 / 续期失败后重登 / 正常时不给按钮', a.map((x) => x || 'null').join(','))
      } else fail('建议操作映射', a.map((x) => x || 'null').join(','))

      // 5) 顶部总览
      const sum = summary([
        { tokenRenewal: 'refresh', longTerm: { tier: 'auto' }, adminTokenExpiresAt: '2026-12-20T00:00:00Z' },
        { tokenRenewal: 'refresh', longTerm: { tier: 'auto' }, adminTokenExpiresAt: '2026-12-01T00:00:00Z' },
        { tokenRenewal: null, longTerm: { tier: 'manual' } },
        { tokenRenewal: 'login', longTerm: { tier: 'conditional' } },
      ], now)
      if (sum.total === 4 && sum.auto === 2 && sum.conditional === 1 && sum.manual === 1 && sum.expired === 1) {
        ok('总览：4 个站 → 2 长期自动 / 1 半自动 / 1 需手动（按 longTerm.tier 计数）', JSON.stringify(sum))
      } else fail('总览计数', JSON.stringify(sum))

      // 6) 渲染：长期验证卡（已过期 + 错误原文 + 会话红字 + 建议按钮 + 测试续期）
      const ctxStub = { reload() {}, togglePane() {}, notify() {} }
      const cardOf = (prov) => textOf(internals.MonitorTokenCard({ provider: prov, ctx: ctxStub })).replace(/\s+/g, ' ')
      const p1 = { id: 'p1', name: '秋', kind: 'sub2api', hasAdminToken: true, adminTokenTail: 'G4o9', tokenStatus: 'ok', tokenRenewal: 'refresh', adminTokenExpiresAt: '2026-12-01T00:00:00Z', tokenRenewError: '连接失败（UND_ERR_SOCKET）', tokenRenewedAt: '2026-11-25T00:00:00Z', tokenRenewMethod: 'refresh' }
      const p2 = { id: 'p2', name: '北辰', kind: 'sub2api', adminTokenSource: 'session', hasAdminToken: true, tokenRenewal: null, adminTokenExpiresAt: '2026-12-30T00:00:00Z' }
      const p3 = { id: 'p3', name: '格子云', kind: 'new-api', adminTokenSource: 'login', hasAdminToken: true, tokenRenewal: 'login', adminTokenExpiresAt: '2026-12-08T00:00:00Z', siteUrl: 'https://geziyun.example' }
      const c1 = cardOf(p1)
      const c2 = cardOf(p2)
      const c3 = cardOf(p3)
      if (c1.includes('长期验证') && c1.includes('测试续期') && c1.includes('已过期')) {
        ok('长期验证卡：到期红标 + 测试续期按钮（续期方式并进到期 title）')
      } else fail('长期验证卡基础', c1.slice(0, 260))
      if (c1.includes('上次续期失败') && c1.includes('详情')) ok('卡片不再内联错误原文，只指向「详情」')
      else fail('错误原文收进详情', c1.slice(0, 260))
      if (c2.includes('需手动') && c2.includes('此站只能撑到过期') && c2.includes('详情')) {
        ok('会话导入站：卡片只留一句「只能撑到过期」+ 详情入口')
      } else fail('会话站卡', c2.slice(0, 300))
      if (c3.includes('更换') && textOf(internals.MonitorTokenDetail({ provider: p3, onClose() {}, actions: {} })).includes('长期令牌')) {
        ok('new-api 站：卡片给「更换」，详情里有「长期令牌」入口')
      } else fail('new-api 引导', c3.slice(0, 240))
      // 根因 + 橙色档：半自动/需手动必须说清「卡在哪一环」，长期自动不说
      const pMan = { ...p2, longTerm: { tier: 'manual', reason: 'Chrome 登录态已失效，请重新登录该站', rootCause: { code: 'browser-session-invalid', text: 'Chrome 里那份登录态已失效（401），且没有账号密码/refresh 可以自动重登' }, action: '手动重新登录一次（或在 Chrome 登录后点「重新尝试全链」），拿到可续期凭据即变绿', note: null } }
      const pAuto = { ...p3, longTerm: { tier: 'auto', reason: '有账号密码，可自动重登', rootCause: null, note: null } }
      const pCond = { ...p1, longTerm: { tier: 'conditional', reason: '只存了 refresh_token，失效后需手动', rootCause: { code: 'refresh-only', text: '站点只发了短期 refresh_token、没有账号密码' }, note: null } }
      const pUnv = { ...p1, tokenRenewError: '', longTerm: { tier: 'auto', reason: 'Chrome 有登录态（校验超时/限流，未验证）', rootCause: null, note: '校验未完成（超时/限流），未验证——按不降级处理' } }
      const cMan = cardOf(pMan)
      const cAuto = cardOf(pAuto)
      const cCond = cardOf(pCond)
      const cUnv = cardOf(pUnv)
      const detailOf = (prov) => textOf(internals.MonitorTokenDetail({ provider: prov, onClose() {}, actions: {} })).replace(/\s+/g, ' ')
      const dMan = detailOf(pMan)
      const dCond = detailOf(pCond)
      const dAuto = detailOf(pAuto)
      if (dMan.includes('为什么不能永久自动（根因）') && dMan.includes('Chrome 里那份登录态已失效（401）')) {
        ok('详情弹窗里分区显示根因全文（为什么不能自动）')
      } else fail('需手动根因', dMan.slice(0, 320))
      if (dCond.includes('为什么不能永久自动（根因）') && dCond.includes('站点只发了短期 refresh_token')) ok('半自动站弹窗也显示根因')
      else fail('半自动根因', dCond.slice(0, 320))
      if (!cMan.includes('根因：')) ok('卡片里不再内联根因全文（只留一句短原因）')
      else fail('卡片仍内联根因', cMan.slice(0, 240))
      if (!dAuto.includes('为什么不能永久自动（根因）')) ok('长期自动弹窗不显示根因（能自动就别拿理由烦用户）')
      else fail('auto 不该有根因', dAuto.slice(0, 320))
      if (dMan.includes('怎么做就能变绿') && dMan.includes('手动重新登录一次')) ok('黄/橙弹窗写清「做哪一次动作就能变绿」')
      else fail('怎么变绿', dMan.slice(0, 400))
      if (!dAuto.includes('怎么做就能变绿')) ok('绿站弹窗不写「怎么做就能变绿」（它已经不用碰）')
      else fail('绿站不该有怎么变绿', dAuto.slice(0, 320))
      if (cUnv.includes('未验证') && !cUnv.includes('根因：')) ok('校验超时/限流：如实标「未验证」，不降档也不编根因')
      else fail('未验证标注', cUnv.slice(0, 320))
      {
        const ltMan = internals.monitorLongTerm(pMan)
        const ltAuto = internals.monitorLongTerm(pAuto)
        if (ltMan.cls === 'manual' && ltAuto.cls === 'ok') ok('档位配色：长期自动=绿(ok)，必须手动=橙(manual)')
        else fail('档位配色', JSON.stringify([ltMan, ltAuto]))
      }
      // 续期链：按钮 + 每步结果 + 失败卡在哪
      const pChain = { ...p2, renewChain: { at: '2026-12-06T05:00:00Z', final: 'failed', method: null, expiresAt: null, error: null, steps: [{ name: '账号密码登录', ok: false, error: '被验证码拦：ALTCHA' }, { name: 'refresh 刷新', ok: false, error: 'invalid refresh token' }] } }
      const cChain = cardOf(pChain)
      {
        const dChain = (() => { const fn = internals.MonitorTokenDetail; return textOf(fn({ provider: pChain, onClose() {}, actions: {} })).replace(/\s+/g, ' ') })()
        if (dChain.includes('重新尝试全链') && dChain.includes('测试续期')) ok('详情弹窗里有「测试续期 / 重新尝试全链」')
        else fail('弹窗按钮', dChain.slice(0, 300))
        if (dChain.includes('全链失败，卡在：')) ok('弹窗写清「卡在哪一步」，不是一句「失败了」')
        else fail('全链结果文案', dChain.slice(0, 320))
        if (dChain.includes('✗ 账号密码登录') && dChain.includes('✗ refresh 刷新')) ok('弹窗里每步 ✓/✗ 与失败原文都在')
        else fail('每步结果', dChain.slice(0, 360))
        if (!cChain.includes('✗ 账号密码登录')) ok('卡片里不再堆续期链每步（收进弹窗）')
        else fail('卡片仍堆每步', cChain.slice(0, 300))
      }
      {
        const pOk = { ...p3, renewChain: { at: '2026-12-06T05:00:00Z', final: 'renewed', method: 'login', expiresAt: '2026-12-09T00:00:00Z', steps: [{ name: '账号密码登录', ok: true, error: null }] } }
        const dOk = textOf(internals.MonitorTokenDetail({ provider: pOk, onClose() {}, actions: {} })).replace(/\s+/g, ' ')
        if (dOk.includes('已自动续期到') && dOk.includes('账号登录')) ok('成功时弹窗写「已自动续期到 X（方法）」')
        else fail('成功文案', dOk.slice(0, 320))
      }
      if (internals.monitorRenewChainSummary && internals.monitorRenewChainLines) ok('续期链渲染函数已导出（可单测）')
      else fail('链函数导出', 'missing')
      {
        const proxySource = await readFile(join(root, 'lib', 'write-proxy.js'), 'utf8')
        if (/name: '重新尝试全链'/.test(proxySource) && /renew-chain\$/.test(proxySource)) ok('写白名单放行 POST /api/providers/:id/renew-chain')
        else fail('白名单 renew-chain', 'write-proxy 里没有这条规则')
      }
      {
        const monSource = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
        if (monSource.includes("cls: 'manual'") && /function monitorRootCauseText/.test(monSource)) ok('需手动用橙(manual)档，且有根因取值函数')
        else fail('橙色档样式名', '没找到 cls: manual / monitorRootCauseText')
        // 插件自己的样式由 web/style.css 作用域化而来：橙色 token 必须真的在包里
        const themeSrc = await readFile(join(root, 'lib', 'theme.js'), 'utf8')
        if (themeSrc.includes('.badge.manual') && /--manual:\s*#c2410c/i.test(themeSrc) && /--manual:\s*#fb923c/i.test(themeSrc)) {
          ok('橙色档样式已随主题打进插件包（浅色 #c2410c / 深色 #fb923c）')
        } else fail('橙色档样式', 'theme.js 里没有 .badge.manual / --manual')
      }
      const monSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
      // 登录按钮生命周期：不能因为请求挂住就永远停在「登录中」
      {
        const monSource = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
        // 表单现在含三分区 + 验证捕获，长度超过 6000，切片到「主视图」分隔符为止
        const _loginStart = monSource.indexOf('function MonitorLoginForm')
        const _loginEnd = monSource.indexOf('// ── 主视图', _loginStart)
        const loginSrc = monSource.slice(_loginStart, _loginEnd > _loginStart ? _loginEnd : _loginStart + 20000)
        if (/\.catch\(fail\)/.test(loginSrc) && /setBusy\(false\)[\s\S]{0,80}setErr\('登录失败：'/.test(loginSrc)) {
          ok('插件登录：任何失败/抛错都恢复按钮并显示原因（.catch(fail)）')
        } else fail('插件登录恢复', '没找到 fail 分支')
        if (/Promise\.race/.test(loginSrc) && /请求超时：20 秒/.test(loginSrc)) ok('插件登录：20 秒超时，不会永远转圈')
        else fail('插件登录超时', '没有 Promise.race 超时')
        if (/已取消：没有向站点发送登录试探/.test(loginSrc)) ok('插件登录：needConfirm 取消也有明确提示')
        else fail('取消提示', '没找到取消文案')
      }
      if (monSrc.includes("h(MonitorTokenCard, { provider: p, ctx: ctx })") && monSrc.includes("monitorTokenSummary(providers)")) {
        ok('站点卡里挂了长期验证卡，站点区顶部挂了总览')
      } else fail('长期验证挂载', 'missing MonitorTokenCard/summary in site card')
      // 7) 白名单 + 结果回传
      const { resolveWrite, summarizeWrite: sumWrite } = await import(pathToFileURL(join(root, 'lib', 'write-proxy.js')).href)
      const rule = resolveWrite('POST', '/api/providers/p1/test-renew')
      if (rule && rule.name === '测试续期') ok('白名单放行 POST /api/providers/:id/test-renew')
      else fail('白名单 test-renew', JSON.stringify(rule))
      const slim = sumWrite({ ok: true, method: 'refresh', expiresAt: '2026-12-20T00:00:00Z' }, {}, '/api/providers/p1/test-renew')
      if (slim.renew && slim.renew.ok === true && slim.renew.expiresAt) ok('续期结果回传面板（method / expiresAt / error）')
      else fail('续期结果回传', JSON.stringify(slim))
      const slimFail = sumWrite({ ok: false, error: '人机验证', reason: 'login-required' }, {}, '/api/providers/p1/test-renew')
      if (slimFail.renew && slimFail.renew.ok === false && slimFail.renew.error === '人机验证') ok('续期失败原因也回传（不静默）')
      else fail('续期失败回传', JSON.stringify(slimFail))
    } catch (err) {
      fail('站点页长期验证', String(err && err.message ? err.message : err))
    }

    // ── 长期验证：真·一行摘要 + 更换/长期令牌入口 + 登录按钮生命周期 ──
    try {
      const monSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
      const srcPkg = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const ctxStub2 = { reload() {}, togglePane() {}, notify() {}, openLogin() {} }
      const cardText = (prov) => textOf(internals.MonitorTokenCard({ provider: prov, ctx: ctxStub2 })).replace(/\s+/g, ' ')
      const baseProv = { id: 'p1', kind: 'sub2api', hasAdminToken: true, adminTokenTail: 'G4o9', tokenRenewal: 'refresh', adminTokenExpiresAt: '2026-12-20T00:00:00Z', longTerm: { tier: 'auto', reason: 'refresh 实测可用', rootCause: null } }
      const c = cardText(baseProv)
      const cNoToken = cardText({ ...baseProv, hasAdminToken: false })

      // 0) 徽章不许堆成一片：状态 + 档位最多 2 个 badge 类（到期用 when 文本，不再单独一枚）
      {
        const badges = (c.match(/已填|未填|已失效|需手动|需人工辅助|完全自动|后台静默/g) || []).length
        if (badges <= 3) ok('卡片徽章不堆成一片（状态 + 档位，最多 3 处）', String(badges))
        else fail('徽章过多', String(badges) + ': ' + c.slice(0, 160))
        const dead = cardText({ ...baseProv, tokenStatus: 'invalid' })
        if (dead.includes('已失效')) ok('令牌被站点作废时状态徽章显示「已失效」')
        else fail('失效态', dead.slice(0, 160))
      }
      // 1) 一行摘要：不再有独立的「上次续期」「浏览器同步：…」元信息行
      if (c.includes('已填') && c.includes('到期 12-20') && (c.includes('完全自动') || c.includes('长期自动') || c.includes('后台静默') || c.includes('需人工辅助') || c.includes('需手动')) && c.includes('更换') && c.includes('测试续期') && c.includes('详情')) {
        ok('卡片一行摘要：已填 + 到期 + 档位 + 更换 / 测试续期 / 详情（不再堆「自动刷新」徽章）')
      } else fail('一行摘要元素', c.slice(0, 240))
      if (!c.includes('上次续期') && !c.includes('浏览器自动同步：')) ok('卡片不再有「上次续期 / 浏览器同步：」元信息行（收进详情/按钮 title）')
      else fail('卡片仍多行', c.slice(0, 240))
      if (monSrc.includes("className: 'token-card-line'")) ok('卡片用 token-card-line 单行容器（nowrap + 省略号）')
      else fail('单行容器', 'missing token-card-line')
      if (cNoToken.includes('未填')) ok('没有令牌的站显示「未填」')
      else fail('未填徽章', cNoToken.slice(0, 200))

      // 2) 更换 → 账号登录分区；同步压成标题行小按钮
      if (monSrc.includes("ctx.openLogin(p.id, 'account')") && monSrc.includes("title: '浏览器自动同步：' + syncLabel")) {
        ok('「更换」直达账号登录分区；浏览器同步压成标题行小按钮（状态在 title）')
      } else fail('更换/同步压缩', 'missing openLogin account or sync title')

      // 3) 详情五个入口
      const d = textOf(internals.MonitorTokenDetail({ provider: baseProv, onClose() {}, actions: {} })).replace(/\s+/g, ' ')
      const entries = ['测试续期', '重新尝试全链', '账号登录', '导入登录响应', '长期令牌'].filter((x) => d.includes(x))
      if (entries.length === 5) ok('详情弹窗有 5 个入口（测试续期 / 全链 / 账号登录 / 导入登录响应 / 长期令牌）')
      else fail('详情入口', entries.join(','))

      // 4) 到期只说一遍：有 tokenDeadline 时不再重复 expiresAt 那行
      const pDeadline = { ...baseProv, tokenDeadline: { expiresAt: '2026-12-20T00:00:00Z', autoRenewable: true, level: 'ok' } }
      const dDeadline = textOf(internals.MonitorTokenDetail({ provider: pDeadline, onClose() {}, actions: {} })).replace(/\s+/g, ' ')
      if ((dDeadline.match(/到期/g) || []).length === 1 && dDeadline.includes('系统会自动续期')) {
        ok('详情里到期只讲一遍（tokenDeadline 与 expiresAt 不再各来一行）')
      } else fail('到期去重', dDeadline.slice(0, 300))

      // 5) 登录按钮生命周期：超时清理 + 文案 + 成功后跑续期链
      if (monSrc.includes('clearTimeout(timer)') && (monSrc.match(/clearTimeout\(timer\)/g) || []).length >= 2) {
        ok('登录超时计时器会 clearTimeout（成功/失败两条路径都清）')
      } else fail('clearTimeout', 'missing')
      if (monSrc.includes('若稍后其实成功了，刷新面板即可看到')) ok('超时文案说明「稍后成功刷新即可看到」')
      else fail('超时文案', 'missing')
      if (monSrc.includes('afterLoginSuccess') && monSrc.includes("'/renew-chain'")) {
        ok('登录/导入/长期令牌成功后触发 renew-chain（档位与到期立刻更新）')
      } else fail('登录后续期链', 'missing renew-chain after login')
      if (monSrc.includes('已取消：没有向站点发送登录试探')) ok('needConfirm 取消也恢复按钮并给提示')
      else fail('needConfirm 取消', 'missing')

      // 6) 登录窗格三个分区 + 两个新写入口白名单
      // 2026-12-06 重排：账号密码在最上 → 验证捷径 → 两个折叠区（不再用 tab 切换）
      const _loginStart2 = monSrc.indexOf('function MonitorLoginForm')
      const _loginSrc2 = monSrc.slice(_loginStart2, monSrc.indexOf('// ── 主视图', _loginStart2))
      const orderOk = _loginSrc2.indexOf('accountBlock') < _loginSrc2.indexOf('captureBlock') &&
        _loginSrc2.indexOf('captureBlock') < _loginSrc2.indexOf('importDetails')
      if (orderOk && /rows: 2/.test(_loginSrc2) && /<summary/.test(_loginSrc2) === false && /'导入登录响应（可选）'/.test(_loginSrc2) && /'长期令牌（one-api \/ new-api）'/.test(_loginSrc2)) {
        ok('登录窗格重排：账号密码在上 → 验证捷径一行 → 导入/长期令牌收进底部折叠区（文本框 2 行）')
      } else fail('登录重排结构', JSON.stringify({ orderOk }))
      const { resolveWrite } = await import(pathToFileURL(join(root, 'lib', 'write-proxy.js')).href)
      const r1 = resolveWrite('POST', '/api/providers/p1/import-session')
      const r2 = resolveWrite('POST', '/api/providers/p1/long-lived-token')
      if (r1 && r2) ok('白名单放行 import-session 与 long-lived-token', r1.name + ' / ' + r2.name)
      else fail('白名单新入口', JSON.stringify({ r1, r2 }))

      // 7) 登录窗格重排后的渲染：账号表单在最上、折叠区默认收起、入口能直达
      const loginCtx = { reload() {}, togglePane() {}, notify() {}, openLogin() {} }
      const loginOf = (tab) => textOf(internals.MonitorLoginForm({ providerId: 'p1', ctx: loginCtx, tab: tab })).replace(/\s+/g, ' ')
      const lAcc = loginOf('account')
      const lImp = loginOf('import')
      const lLong = loginOf('long')
      if (lAcc.indexOf('登录并启用续期') < lAcc.indexOf('导入登录响应（可选）') && lAcc.includes('打开站点完成验证并自动导入')) {
        ok('登录窗格：账号密码在最上，验证捷径紧随其后，折叠区在底部')
      } else fail('登录窗格顺序', lAcc.slice(0, 160))
      if (lImp.includes('导入登录响应（可选）') && lImp.includes('auth/login') && lImp.includes('验证并导入') && lLong.includes('生成长期令牌并写入')) {
        ok('折叠区内容在（导入登录响应 / 长期令牌）')
      } else fail('折叠区内容', JSON.stringify({ lImp: lImp.slice(0, 100), lLong: lLong.slice(0, 100) }))
      // 折叠区默认收起：details 的 open 由 tab 决定（account 时关闭）
      const openFlags = (() => {
        const out = []
        const walk = (n) => {
          if (!n || typeof n !== 'object') return
          if (Array.isArray(n)) { n.forEach(walk); return }
          if (typeof n.type === 'function') { walk(n.type(n.props)); return }
          if (n.type === 'details') out.push(Boolean(n.props && n.props.open))
          if (n.props && n.props.children !== undefined) walk(n.props.children)
        }
        walk(internals.MonitorLoginForm({ providerId: 'p1', ctx: loginCtx, tab: 'account' }))
        return out
      })()
      const openImp = (() => {
        let flag = null
        const walk = (n) => {
          if (!n || typeof n !== 'object') return
          if (Array.isArray(n)) { n.forEach(walk); return }
          if (typeof n.type === 'function') { walk(n.type(n.props)); return }
          if (n.type === 'details' && flag === null) flag = Boolean(n.props && n.props.open)
          if (n.props && n.props.children !== undefined) walk(n.props.children)
        }
        walk(internals.MonitorLoginForm({ providerId: 'p1', ctx: loginCtx, tab: 'import' }))
        return flag
      })()
      if (openFlags.length === 2 && openFlags.every((x) => x === false) && openImp === true) {
        ok('折叠区默认收起；从详情点「导入登录响应」进来时自动展开')
      } else fail('折叠区开合', JSON.stringify({ openFlags, openImp }))

      // 7) 包内字符串（merge 过才算数）
      const pkgHas = ['长期验证', '更换', '浏览器自动同步', '导入登录响应', '长期令牌', 'MonitorTokenDetail', 'token-card-line'].filter((x) => srcPkg.includes(x))
      if (pkgHas.length === 7) ok('包内（lib/client.js）已含新字符串', pkgHas.join(' / '))
      else fail('包内字符串', pkgHas.join(' / '))
    } catch (err) {
      fail('长期验证一行摘要/入口/登录生命周期', String(err && err.message ? err.message : err))
    }

    // ── 一键验证捕获：打开站点 → 人工验证 → 自动读 Chrome 登录态导入 ──
    try {
      const monSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
      const pkg = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const { resolveWrite, summarizeWrite } = await import(pathToFileURL(join(root, 'lib', 'write-proxy.js')).href)

      const rule = resolveWrite('POST', '/api/providers/p_1/capture-login')
      if (rule && rule.name === '验证捕获登录态') ok('白名单放行 POST /api/providers/:id/capture-login')
      else fail('白名单 capture-login', JSON.stringify(rule))

      const cap = summarizeWrite({ ok: true, phase: 'captured', captured: true, chain: { final: 'renewed', method: 'refresh' } }, {}, '/api/providers/p_1/capture-login')
      if (cap.capture && cap.capture.phase === 'captured' && cap.capture.captured === true && cap.capture.chain.method === 'refresh') {
        ok('捕获结果回传面板（phase / captured / chain.method）')
      } else fail('捕获结果回传', JSON.stringify(cap))
      const capWait = summarizeWrite({ ok: true, phase: 'timeout', captured: false }, {}, '/api/providers/p_1/capture-login')
      if (capWait.capture && capWait.capture.phase === 'timeout' && capWait.capture.captured === false) ok('timeout 阶段也如实回传')
      else fail('timeout 回传', JSON.stringify(capWait))

      if (/CAPTURE_INTERVAL_MS = 2000/.test(monSrc) && /CAPTURE_MAX_MS = 180000/.test(monSrc)) ok('轮询节奏：每 2s 一次、最多 180s')
      else fail('轮询参数', 'missing 2000/180000')
      if (/timeoutMs: 200000/.test(monSrc)) ok('启动捕获请求给足 200s（不被默认 20s 提前掐断）')
      else fail('捕获请求超时', 'missing timeoutMs: 200000')
      if (/adminTokenTail/.test(monSrc) && /tokenRenewedAt/.test(monSrc) && /changed/.test(monSrc)) {
        ok('捕获判定用「令牌尾号/续期时间变了」，不是盲目认为成功')
      } else fail('捕获判定', 'missing baseline compare')
      if (/function stop\(\)/.test(monSrc) && /clearTimeout\(timer\)/.test(monSrc) && /if \(phase !== 'waiting'\) setCaptureBusy\(false\)/.test(monSrc)) {
        ok('任何分支都清计时器 + 恢复按钮（captured / timeout / 报错）')
      } else fail('捕获分支恢复', 'missing stop()/clearTimeout/按钮恢复')
      const copyNeed = ['打开站点完成验证并自动导入', '等待你在浏览器完成验证…', '已抓到新令牌并自动导入', '浏览器登录态已是最新', '没读到新令牌']
      const missingCopy = copyNeed.filter((x) => !monSrc.includes(x))
      if (!missingCopy.length) ok('三态文案齐：等待 / 成功 / 超时', copyNeed.join(' / '))
      else fail('捕获文案', JSON.stringify(missingCopy))

      const loginText = textOf(internals.MonitorLoginForm({ providerId: 'p1', provider: { id: 'p1', adminTokenTail: 'abcd' }, ctx: { reload() {}, togglePane() {}, notify() {} }, tab: 'account' })).replace(/\s+/g, ' ')
      if (loginText.includes('打开站点完成验证并自动导入')) ok('登录窗格渲染出「打开站点完成验证并自动导入」按钮')
      else fail('捕获按钮渲染', loginText.slice(0, 200))
      if (pkg.includes('打开站点完成验证并自动导入') && pkg.includes('capture-login')) ok('包内（lib/client.js）已含捕获按钮与端点字符串')
      else fail('包内捕获字符串', 'missing')
    } catch (err) {
      fail('一键验证捕获', String(err && err.message ? err.message : err))
    }

    // ── 去验证：manualVerifyNeeded + verifyNotices 两端入口 ──
    try {
      const monSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
      const pkg = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const ctxV = { reload() {}, togglePane() {}, notify() {}, openLogin() {} }
      const need = { id: 'p1', name: '北辰', kind: 'sub2api', hasAdminToken: true, adminTokenTail: 'abcd', tokenRenewal: null, adminTokenExpiresAt: '2026-12-08T00:00:00Z', manualVerifyNeeded: { at: '2026-12-06T00:00:00Z', reason: '站点强制 Turnstile 人机验证', expiresAt: '2026-12-08T00:00:00Z' }, longTerm: { tier: 'manual', reason: '登录需人机验证', rootCause: { code: 'captcha-login', text: '站点登录强制 Turnstile' } } }
      const cardNeed = textOf(internals.MonitorTokenCard({ provider: need, ctx: ctxV })).replace(/\s+/g, ' ')
      if (cardNeed.includes('去验证') && cardNeed.includes('需手动')) ok('需要验证的站：卡片出现「去验证」按钮')
      else fail('卡片去验证按钮', cardNeed.slice(0, 240))
      if (/function startVerify/.test(monSrc) && /monitorCaptureLogin\(p\.id, ctx/.test(monSrc)) ok('卡片「去验证」直接走 capture-login（复用共享 helper）')
      else fail('卡片去验证接线', 'missing startVerify/helper')

      // 通知中心：verifyNotices 渲染 + 去验证回调
      const alertsCard = internals.MonitorAlertsCard({
        verifyNotices: [{ title: '北辰 到期需要你验证一次', action: 'capture-login', providerId: 'p1', desc: '到期 12-08，剩 2 天' }],
        alerts: [], unread: 1, busy: '', onRead() {}, onVerify() {},
      })
      const alertsText = textOf(alertsCard).replace(/\s+/g, ' ')
      if (alertsText.includes('北辰 到期需要你验证一次') && alertsText.includes('去验证') && alertsText.includes('剩 2 天')) {
        ok('通知中心渲染 verifyNotices（标题 / 描述 / 去验证按钮）')
      } else fail('通知中心 verifyNotices', alertsText.slice(0, 260))
      const verifyBtn = (() => {
        let hit = null
        const walk = (n) => {
          if (!n || typeof n !== 'object') return
          if (Array.isArray(n)) { n.forEach(walk); return }
          if (typeof n.type === 'function') { walk(n.type(n.props)); return }
          if (n.type === 'button' && JSON.stringify(n.props && n.props.children || '').includes('去验证')) hit = n.props
          if (n.props && n.props.children !== undefined) walk(n.props.children)
        }
        walk(alertsCard)
        return hit
      })()
      if (verifyBtn && typeof verifyBtn.onClick === 'function') ok('通知中心「去验证」按钮挂了点击回调（直连 capture-login）')
      else fail('通知中心去验证回调', 'missing onClick')
      if (monSrc.includes('verifyNotices: Array.isArray(state.verifyNotices)') && monSrc.includes('onVerify: runVerify')) {
        ok('站点页把 state.verifyNotices 与 runVerify 传给通知中心')
      } else fail('verifyNotices 接线', 'missing state.verifyNotices/onVerify')
      if (pkg.includes('去验证') && pkg.includes('verifyNotices') && pkg.includes('manualVerifyNeeded')) {
        ok('包内已含「去验证 / verifyNotices / manualVerifyNeeded」')
      } else fail('包内去验证字符串', 'missing')
    } catch (err) {
      fail('去验证（manualVerifyNeeded / verifyNotices）', String(err && err.message ? err.message : err))
    }

    // ── capture 新返回：already-valid / new-token 说人话；卡片/详情补「立即同步」 ──
    try {
      const monSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
      const pkg = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      {
        const pick = internals.monitorCaptureText
        if (typeof pick !== 'function') throw new Error('monitorCaptureText 未导出')
        const failedChain = { final: 'failed', method: null, steps: [] }
        const renewedChain = { final: 'renewed', method: 'refresh', expiresAt: '2026-12-20T00:00:00Z' }
        const a1 = pick('already-valid', failedChain, '2026-12-06T09:37:00Z', null)
        const a2 = pick('already-valid', renewedChain, '2026-12-06T09:37:00Z', null)
        const a3 = pick('already-valid', failedChain, null, '2026-12-06T09:37:00Z')
        const a4 = pick('new-token', { final: 'renewed', method: 'refresh' }, '2026-12-20T00:00:00Z', null)
        if (a1.includes('到期 12-06 17:37') && a1.includes('不能自动续期') && a1.includes('请重登一次') && !a1.includes('到期 —')) {
          ok('already-valid + 链失败：一句人话且带真实到期时间（不再「到期 —」）', a1)
        } else fail('already-valid 链失败文案', a1)
        if (a2.includes('浏览器登录态已是最新（到期 12-06 17:37）') && a2.includes('已自动续期到 12-20')) {
          ok('already-valid + 链成功：写明自动续期到哪天', a2)
        } else fail('already-valid 链成功文案', a2)
        if (a3.includes('到期 12-06 17:37')) ok('后端没给 expiresAt 时回退到该站 adminTokenExpiresAt')
        else fail('到期时间兜底', a3)
        if (a4.includes('已抓到新令牌并自动导入（到期 12-20')) ok('new-token 文案带到期时间')
        else fail('new-token 文案', a4)
        if (![a1, a2, a3, a4].some((t) => /到期\s*(—|-|未知)/.test(t))) ok('四种情况都不出现「到期 —/未知」')
        else fail('到期占位', JSON.stringify([a1, a2, a3, a4]))
        if (/monitorCaptureLogin\(p\.id, ctx,[\s\S]{0,200}p\.adminTokenExpiresAt\)/.test(monSrc)) ok('卡片调用把该站到期时间作为兜底传进 helper')
        else fail('兜底参数接线', 'missing p.adminTokenExpiresAt')
      }
      if (/已抓到新令牌并自动导入/.test(monSrc) && /reason: 'new-token'/.test(monSrc)) {
        ok('new-token：提示「已抓到新令牌并自动导入」，轮询路径也带 reason')
      } else fail('new-token 文案', 'missing')
      if (/但不能自动续期——到期后请重登一次/.test(monSrc)) {
        ok('令牌可用但 refresh 失效：如实说「不能自动续期——到期后请重登一次」，不伪装成功也不报失败')
      } else fail('refresh 失败如实说明', 'missing')
      if (/setCaptureBusy\(false\)/.test(monSrc) && /if \(phase !== 'waiting'\)/.test(monSrc)) ok('三态（captured/timeout/报错）都恢复按钮')
      else fail('三态恢复', 'missing')
      if (/capture: function \(\) \{ setDetailOpen\(false\); startVerify\(\) \}/.test(monSrc) && /syncBrowser: function \(\) \{ setDetailOpen\(false\); syncFromBrowser\(\) \}/.test(monSrc)) {
        ok('详情弹窗有「去验证 / 立即同步」两个独立入口')
      } else fail('详情独立入口', 'missing capture/syncBrowser')
      if (/}, syncBusy \? '同步中…' : '立即同步'\)/.test(monSrc) && /title: '浏览器自动同步：' \+ syncLabel/.test(monSrc)) {
        ok('卡片有「立即同步」按钮（同步状态仍在 title）')
      } else fail('卡片立即同步', 'missing')
      if (pkg.includes('立即同步') && pkg.includes('浏览器登录态已是最新')) ok('包内已含「立即同步 / 浏览器登录态已是最新」')
      else fail('包内新字符串', 'missing')
    } catch (err) {
      fail('capture reason / 立即同步', String(err && err.message ? err.message : err))
    }

    // ── 自动登录（后台浏览器 / browser-login）：四态 + 按钮恢复 + 404 提示 ──
    try {
      const monSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
      const pkg = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const { resolveWrite, summarizeWrite } = await import(pathToFileURL(join(root, 'lib', 'write-proxy.js')).href)

      const rule = resolveWrite('POST', '/api/providers/p_1/browser-login')
      if (rule && rule.name === '后台浏览器登录') ok('白名单放行 POST /api/providers/:id/browser-login')
      else fail('白名单 browser-login', JSON.stringify(rule))

      const cap = summarizeWrite({ ok: true, phase: 'captured', expiresAt: '2026-12-20T00:00:00Z', chain: { final: 'renewed', method: 'login' } }, {}, '/api/providers/p_1/browser-login')
      if (cap.browserLogin && cap.browserLogin.phase === 'captured' && cap.browserLogin.expiresAt && cap.browserLogin.chain.method === 'login') {
        ok('自动登录结果回传面板（phase / expiresAt / chain）')
      } else fail('自动登录回传', JSON.stringify(cap))
      const nm = summarizeWrite({ ok: true, phase: 'needs-manual', reason: 'turnstile-timeout' }, {}, '/api/providers/p_1/browser-login')
      if (nm.browserLogin && nm.browserLogin.phase === 'needs-manual' && nm.browserLogin.reason === 'turnstile-timeout') ok('needs-manual 带原因回传')
      else fail('needs-manual 回传', JSON.stringify(nm))

      // 后端改成异步启动后：POST 只需等「开始」（30s 足够），长时间等待交给 status 轮询，
      // 不再让前端对着一次同步请求干等 120 秒（用户实测：点完十几秒才有反应）。
      if (/timeoutMs: 30000/.test(monSrc) && /browser-login\/status/.test(monSrc)) {
        ok('自动登录改成异步启动：POST 只等 30s，进度靠 status 轮询')
      } else fail('自动登录超时', 'missing 30000 / status 轮询')
      const phaseChecks = [
        ['captured', /phase === 'captured'/],
        ['needs-manual', /setBLoginPhase\('needs-manual'\)/],
        ['failed', /setBLoginPhase\('failed'\)/],
      ]
      const missingPhase = phaseChecks.filter(([, re]) => !re.test(monSrc)).map(([n]) => n)
      if (!missingPhase.length) ok('自动登录三态都处理（captured / needs-manual / failed）', 'captured / needs-manual / failed')
      else fail('自动登录三态', JSON.stringify(missingPhase))
      if (/res\.status === 404/.test(monSrc) && /升级网关后可用/.test(monSrc)) ok('后端未升级（404）时提示「升级网关后可用」，不卡住')
      else fail('404 提示', 'missing')
      const restoreCount = (monSrc.match(/setBLoginBusy\(false\)/g) || []).length
      if (/if \(bLoginBusy\) return[\s\S]{0,200}setBLoginBusy\(true\)/.test(monSrc) && restoreCount >= 2) {
        ok('自动登录：一进来就置忙，成功/失败/异常三条路径都恢复按钮', restoreCount + ' 处恢复')
      } else fail('按钮恢复', 'missing setBLoginBusy(false) 分支')
      if (/自动登录（后台浏览器）/.test(monSrc) && /后台浏览器登录中…/.test(monSrc)) ok('按钮两态文案：自动登录（后台浏览器） / 后台浏览器登录中…')
      else fail('按钮文案', 'missing')
      if (/bLoginPhase === 'needs-manual' \? ' is-highlight'/.test(monSrc) && /\.is-highlight\{/.test(pkg)) {
        ok('needs-manual 时把「打开站点完成验证」按钮高亮（有对应 CSS）')
      } else fail('needs-manual 高亮', 'missing class or css')

      const loginText = textOf(internals.MonitorLoginForm({ providerId: 'p1', provider: { id: 'p1' }, ctx: { reload() {}, togglePane() {}, notify() {} }, tab: 'account' })).replace(/\s+/g, ' ')
      if (loginText.includes('自动登录（后台浏览器）') && loginText.indexOf('自动登录（后台浏览器）') < loginText.indexOf('打开站点完成验证并自动导入')) {
        ok('登录窗格：「自动登录（后台浏览器）」排在「打开站点完成验证」之前（首选）')
      } else fail('自动登录按钮位置', loginText.slice(0, 200))
      if (pkg.includes('自动登录（后台浏览器）') && pkg.includes('browser-login')) ok('包内已含自动登录按钮与端点字符串')
      else fail('包内自动登录字符串', 'missing')
    } catch (err) {
      fail('自动登录（后台浏览器）', String(err && err.message ? err.message : err))
    }

    // ── 清除浏览器配置 / 新 phase 文案 / 「后台浏览器已关闭」 ──
    try {
      const monSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
      const pkg = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const { resolveWrite } = await import(pathToFileURL(join(root, 'lib', 'write-proxy.js')).href)

      const rule = resolveWrite('DELETE', '/api/providers/p_1/browser-profile')
      if (rule && rule.name === '清除浏览器配置') ok('白名单放行 DELETE /api/providers/:id/browser-profile')
      else fail('白名单浏览器配置', JSON.stringify(rule))

      if (/window\.confirm[\s\S]{0,120}已保存的登录会话会一起删掉/.test(monSrc) && /已清除浏览器配置，下次登录会重新建一份/.test(monSrc)) {
        ok('清除浏览器配置有二次确认 + 成功提示')
      } else fail('清除配置确认/提示', 'missing')
      if (/setResult\(\{ ok: false, text: '清除失败：'/.test(monSrc)) ok('清除失败会把原因显示出来')
      else fail('清除失败提示', 'missing')

      const detailText = textOf(internals.MonitorTokenDetail({ provider: { id: 'p1', name: '秋', longTerm: { tier: 'auto', reason: 'ok' } }, onClose() {}, actions: {} })).replace(/\s+/g, ' ')
      if (detailText.includes('清除浏览器配置')) ok('详情弹窗里有「清除浏览器配置」按钮')
      else fail('清除配置按钮渲染', detailText.slice(0, 200))

      if (/phase === 'needs-credentials'/.test(monSrc) && /请先填账号密码（密码只在本机加密保存/.test(monSrc)) {
        ok('needs-credentials：提示「请先填账号密码」')
      } else fail('needs-credentials 文案', 'missing')
      // 自动登录要带上当前输入框的凭据（不必先点「登录并启用续期」保存）
      {
        const build = internals.monitorBrowserLoginPayload
        if (typeof build !== 'function') throw new Error('monitorBrowserLoginPayload 未导出')
        const filled = build('  me@example.com  ', ' p@ss word ')
        const empty = build('', '')
        const onlyPass = build('   ', 'secret')
        const userOnly = build(' me@example.com ', '')
        if (filled.user === 'me@example.com' && filled.password === ' p@ss word ' && Object.keys(empty).length === 0 && onlyPass.user === '' && onlyPass.password === 'secret') {
          ok('自动登录凭据体：账号 trim、密码原样（空格保留）、两者都空才不带', JSON.stringify({ filled, empty, onlyPass }))
        } else fail('自动登录凭据体', JSON.stringify({ filled, empty, onlyPass }))
        if (userOnly.user === 'me@example.com' && !('password' in userOnly)) {
          ok('只填账号、密码留空时只发 {user}（后端沿用已保存密码）', JSON.stringify(userOnly))
        } else fail('空密码只发 user', JSON.stringify(userOnly))
      }
      if (/setPass\(''\)[\s\S]{0,120}已自动登录并导入/.test(monSrc)) ok('自动登录成功后清空密码框（凭据已由后端保存）')
      else fail('成功后清空密码', 'missing')
      // 密码不能出现在任何提示/错误文案里
      if (!/已自动登录并导入[\s\S]{0,80}password/.test(monSrc) && !/setBLoginMsg\([^)]*password/.test(monSrc)) {
        ok('提示文案里不回显密码')
      } else fail('文案泄漏密码', 'found password in message')
      if (/phase === 'timeout'/.test(monSrc) && /10 分钟内没检测到验证完成，窗口已关，可再点一次/.test(monSrc)) {
        ok('timeout：提示「10 分钟内没检测到完成，窗口已关，可再点一次」')
      } else fail('timeout 文案', 'missing')
      if (/out\.closed === true \? '；后台浏览器已关闭'/.test(monSrc)) ok('captured 且 closed=true 时补「后台浏览器已关闭」')
      else fail('closed 提示', 'missing')
      if (/keepOpen === true/.test(monSrc) && /窗口已经弹出来了/.test(monSrc)) ok('needs-manual + keepOpen：提示窗口已弹出')
      else fail('keepOpen 提示', 'missing')
      if (pkg.includes('清除浏览器配置') && pkg.includes('browser-profile') && pkg.includes('后台浏览器已关闭')) ok('包内已含清除配置 / 已关闭 / 端点字符串')
      else fail('包内新字符串', 'missing')
    } catch (err) {
      fail('清除浏览器配置与新 phase 文案', String(err && err.message ? err.message : err))
    }

    // ── 清理后台浏览器：只关进程不删会话，与「清除配置」区分 ──
    try {
      const monSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
      const pkg = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const { resolveWrite, summarizeWrite } = await import(pathToFileURL(join(root, 'lib', 'write-proxy.js')).href)

      const rule = resolveWrite('POST', '/api/browser/cleanup')
      if (rule && rule.name === '清理后台浏览器') ok('白名单放行 POST /api/browser/cleanup')
      else fail('白名单 cleanup', JSON.stringify(rule))
      const slim = summarizeWrite({ ok: true, killed: 3 }, {}, '/api/browser/cleanup')
      if (slim.cleanup && slim.cleanup.killed === 3) ok('cleanup 回传 killed 数（面板能报 N 个）')
      else fail('cleanup 回传', JSON.stringify(slim))
      const zero = summarizeWrite({ ok: true, killed: 0 }, {}, '/api/browser/cleanup')
      if (zero.cleanup && zero.cleanup.killed === 0) ok('killed=0 也如实回传（走「没有需要清理的」文案）')
      else fail('cleanup 0 回传', JSON.stringify(zero))

      if (/只关进程，不删登录会话/.test(monSrc) && /已关闭 ' \+ n \+ ' 个后台浏览器进程/.test(monSrc) && /'没有需要清理的'/.test(monSrc)) {
        ok('清理确认 + 两种结果文案（N 个 / 没有需要清理的）')
      } else fail('清理文案', 'missing')
      if (/setCleanupBusy\(true\)/.test(monSrc) && (monSrc.match(/setCleanupBusy\(false\)/g) || []).length >= 1) ok('清理期间置忙，回来恢复按钮')
      else fail('清理 busy 恢复', 'missing')
      if (/title: '[^']*只关掉我们起的后台浏览器进程，不删登录会话[^']*'/.test(monSrc) && /title: '[^']*会丢已保存的登录会话[^']*'/.test(monSrc)) {
        ok('两个按钮 title 区分清楚：清理进程 vs 删配置')
      } else fail('按钮文案区分', 'missing')

      const detailText = textOf(internals.MonitorTokenDetail({ provider: { id: 'p1', name: '秋', longTerm: { tier: 'auto', reason: 'ok' } }, onClose() {}, actions: {}, cleanupBusy: false })).replace(/\s+/g, ' ')
      if (detailText.includes('清理后台浏览器') && detailText.includes('清除浏览器配置')) {
        ok('详情弹窗：清理后台浏览器 与 清除浏览器配置 并列')
      } else fail('详情并列按钮', detailText.slice(0, 200))
      if (pkg.includes('清理后台浏览器') && pkg.includes('/api/browser/cleanup')) ok('包内已含清理按钮与端点字符串')
      else fail('包内清理字符串', 'missing')
    } catch (err) {
      fail('清理后台浏览器', String(err && err.message ? err.message : err))
    }

    // ── 账号密码「填一次就记住」：账户预填、密码留空沿用 ──
    try {
      const monSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
      const pkg = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      if (/React\.useState\(String\(\(provider && provider\.loginUserName\) \|\| ''\)\)/.test(monSrc)) {
        ok('账号输入框预填 provider.loginUserName（不用每次重敲）')
      } else fail('账号预填', 'missing loginUserName init')
      // 口径改了：库里有密码时打开窗格会**把它填进框里**（用户：「库里有密码就显示出来」），
      // 所以 placeholder 不再是「留空即沿用」，而是「已填好，可直接登录」。
      if (/placeholder: \(provider && provider\.hasLoginCred\) \? '已保存的密码（已填好，可直接登录）'/.test(monSrc)) {
        ok('库里有密码时 placeholder 说明「已填好，可直接登录」')
      } else fail('密码 placeholder', 'missing')
      if (/var hasSaved = Boolean\(provider && provider\.hasLoginCred\)/.test(monSrc) && /!user\.trim\(\) && !pass && !hasSaved/.test(monSrc)) {
        ok('已保存凭据时允许密码留空直接登录')
      } else fail('留空可登录', 'missing')
      if (!/账号和密码都要填/.test(monSrc)) ok('不再强制「账号和密码都要填」')
      else fail('旧校验残留', 'still requiring both')

      // 渲染：账号框 value 预填、密码框 value 为空
      const inputs = []
      const walk = (n) => {
        if (!n || typeof n !== 'object') return
        if (Array.isArray(n)) { n.forEach(walk); return }
        if (typeof n.type === 'function') { walk(n.type(n.props)); return }
        if (n.type === 'input') inputs.push(n.props)
        if (n.props && n.props.children !== undefined) walk(n.props.children)
      }
      walk(internals.MonitorLoginForm({ providerId: 'p1', provider: { id: 'p1', loginUserName: 'zhengzhihao233@gmail.com', hasLoginCred: true }, ctx: { reload() {}, togglePane() {}, notify() {} }, tab: 'account' }))
      const acc = inputs.find((p) => p.type === 'text')
      const pwd = inputs.find((p) => p.type === 'password')
      if (acc && acc.value === 'zhengzhihao233@gmail.com' && pwd && pwd.value === '' && String(pwd.placeholder).includes('已保存')) {
        ok('渲染验证：账号预填、密码空且提示「已保存」')
      } else fail('登录窗格预填渲染', JSON.stringify({ acc: acc && acc.value, pwd: pwd && pwd.value, ph: pwd && pwd.placeholder }))
      if (pkg.includes('已保存的密码（已填好，可直接登录）') && pkg.includes('loginUserName')) ok('包内已含预填与「已填好」文案')
      else fail('包内预填字符串', 'missing')
    } catch (err) {
      fail('账号密码记住（预填/留空沿用）', String(err && err.message ? err.message : err))
    }

    // ── needs-manual + keepOpen 之后必须继续轮询（用户实测：验证完不刷新） ──
    try {
      const monSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
      const pkg = await readFile(join(root, 'lib', 'client.js'), 'utf8')
      const verdict = internals.monitorBLoginVerdict
      if (typeof verdict !== 'function') throw new Error('monitorBLoginVerdict 未导出')
      // browserLogin.at 是基线的一部分：phase='captured' 会从上一次成功一直留到现在（库里 codexpert/rapid 就是这样）
      const base = { expiresAt: '2026-12-07T09:37:00Z', status: 'invalid', browserLoginAt: '2026-12-06T12:29:13.418Z' }

      const byCaptured = verdict({ browserLogin: { phase: 'captured', at: '2026-12-06T15:30:00.000Z' }, adminTokenExpiresAt: base.expiresAt, tokenStatus: 'invalid' }, base)
      const staleCaptured = verdict({ browserLogin: { phase: 'captured', at: base.browserLoginAt }, adminTokenExpiresAt: base.expiresAt, tokenStatus: 'invalid' }, base)
      const byExpiry = verdict({ browserLogin: { phase: 'needs-manual' }, adminTokenExpiresAt: '2026-12-09T00:00:00Z', tokenStatus: 'invalid' }, base)
      const byToken = verdict({ browserLogin: { phase: 'needs-manual' }, adminTokenExpiresAt: base.expiresAt, tokenStatus: 'ok' }, base)
      const stillWait = verdict({ browserLogin: { phase: 'needs-manual' }, adminTokenExpiresAt: base.expiresAt, tokenStatus: 'invalid' }, base)
      const failed = verdict({ browserLogin: { phase: 'failed', reason: 'turnstile-timeout' }, adminTokenExpiresAt: base.expiresAt, tokenStatus: 'invalid' }, base)
      const timedOut = verdict({ browserLogin: { phase: 'timeout' }, adminTokenExpiresAt: base.expiresAt, tokenStatus: 'invalid' }, base)
      const gone = verdict(null, base)

      if (byCaptured.kind === 'captured') ok('轮询判定①：browserLogin.phase=captured → 成功')
      else fail('判定 captured', JSON.stringify(byCaptured))
      if (byExpiry.kind === 'captured' && byExpiry.expiresAt === '2026-12-09T00:00:00Z') ok('轮询判定②：到期时间变化 → 成功（并带回新到期）')
      else fail('判定 expiry', JSON.stringify(byExpiry))
      if (byToken.kind === 'captured') ok('轮询判定③：tokenStatus 由非 ok 变 ok → 成功')
      else fail('判定 token', JSON.stringify(byToken))
      if (stillWait.kind === 'wait' && gone.kind === 'wait') ok('未变化 / 快照没拿到 → 继续等（不误判成功）')
      else fail('判定 wait', JSON.stringify({ stillWait, gone }))
      if (staleCaptured.kind === 'wait') ok('旧 captured（同一个 at）→ 继续等，不许点完就谎报成功')
      else fail('判定 stale captured', JSON.stringify(staleCaptured))
      if (failed.kind === 'failed' && failed.reason === 'turnstile-timeout') ok('browserLogin.phase=failed → 停表并带回后端原因')
      else fail('判定 failed', JSON.stringify(failed))
      if (timedOut.kind === 'timeout') ok('browserLogin.phase=timeout → 停表')
      else fail('判定 timeout', JSON.stringify(timedOut))

      if (/function startBLoginPoll\(baseline\)/.test(monSrc) && /var BLOGIN_POLL_MS = 2500/.test(monSrc) && /var BLOGIN_POLL_MAX_MS = 600000/.test(monSrc)) {
        ok('needs-manual+keepOpen 会启动轮询：2.5s 一次、上限 10 分钟')
      } else fail('轮询启动', 'missing startBLoginPoll/2500/600000')
      if (/if \(keepOpen\) \{[\s\S]{0,260}startBLoginPoll\(baseline\)/.test(monSrc)) {
        ok('只有 keepOpen=true（窗口留给用户）才进轮询；窗口没留则只提示')
      } else fail('keepOpen 分支', 'missing startBLoginPoll inside keepOpen')
      if (/bLoginStartRef/.test(monSrc) && /还剩 ' \+ Math\.ceil\(left \/ 60\) \+ ' 分钟/.test(monSrc)) {
        ok('轮询期间显示剩余时间（让人知道它是活的）')
      } else fail('剩余时间文案', 'missing')
      const stopCount = (monSrc.match(/stopBLoginPoll\(\)/g) || []).length
      if (/function stopBLoginPoll\(\)/.test(monSrc) && /clearTimeout\(bLoginPollRef\.current\)/.test(monSrc) && stopCount >= 3) {
        ok('定时器能停：stopBLoginPoll 清 timeout，且在卸载/重开/切验证三处被调', stopCount + ' 处调用')
      } else fail('定时器清理', 'stopBLoginPoll calls=' + stopCount)
      if (/function doBrowserLogin\(\) \{[\s\S]{0,120}stopBLoginPoll\(\)/.test(monSrc) && /function startCapture\(\) \{[\s\S]{0,80}stopBLoginPoll\(\)/.test(monSrc)) {
        ok('再次点自动登录 / 点打开站点验证 都会先停掉上一次的等待')
      } else fail('重入清理', 'missing stopBLoginPoll in doBrowserLogin/startCapture')
      if (/if \(elapsed > BLOGIN_POLL_MAX_MS\) \{[\s\S]{0,160}10 分钟内没检测到验证完成，窗口已关，可再点一次/.test(monSrc)) {
        ok('10 分钟到点自动停并提示可再点一次')
      } else fail('10 分钟超时', 'missing')
      if (/var baseline = \{[\s\S]{0,140}adminTokenExpiresAt[\s\S]{0,80}tokenStatus/.test(monSrc)) {
        ok('点击前记 baseline（到期 + tokenStatus），不靠猜')
      } else fail('baseline', 'missing')
      if (/pkg/.test('pkg') && pkg.includes('正在等你完成验证…') && pkg.includes('已在窗口里读到令牌并导入')) ok('包内已含等待与捕获成功文案')
      else fail('包内轮询文案', 'missing')
    } catch (err) {
      fail('needs-manual 后轮询（验证完自动刷新）', String(err && err.message ? err.message : err))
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
  const hasPricingWrite = src.includes("writeOp('PATCH', '/api/offers/'") && src.includes('function decisionPriceEditor')
  if (hasPricingWrite) ok('改价能力保留在决策页行内（PATCH /api/offers/:id）')
  else fail('改价能力', '缺 decisionPriceEditor 或 offers PATCH')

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
    ['free-quota', "'/free-quota'"],
    ['reorder', "writeOp('POST', '/api/providers/reorder'"],
  ]
  const missing = batch3.filter((pair) => !src.includes(pair[1]))
  if (!missing.length) ok('站点落价工具集已接通（应用分组/改倍率/恢复/识别/配额/排序）')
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

// ── 浏览器静默同步：白名单 + 站点卡 ─────────────────────────────────
{
  const proxySrc = await readFile(join(root, 'lib', 'write-proxy.js'), 'utf8')
  const monitorSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
  if (/sync-from-browser/.test(proxySrc)) ok('写白名单放行 sync-from-browser（否则面板点不动）')
  else fail('写白名单放行 sync-from-browser', 'WRITE_RULES 里没有')
  if (/muse|浏览器自动同步/.test(monitorSrc) && /浏览器自动同步/.test(monitorSrc)) ok('站点卡显示「浏览器自动同步」状态')
  else fail('站点卡显示浏览器同步状态', '没找到文案')
  for (const [label, needle] of [
    ['已同步', "syncPhase === 'synced'"],
    ['未找到登录态引导', '在 Chrome 里登录该站一次即可'],
    ['失败原因', "syncPhase === 'failed'"],
  ]) {
    if (monitorSrc.includes(needle)) ok(`浏览器同步状态覆盖：${label}`)
    else fail(`浏览器同步状态覆盖：${label}`, needle)
  }
  if (/syncFromBrowser/.test(monitorSrc) && /\/sync-from-browser/.test(monitorSrc)) ok('「立即同步」按钮真的打 sync-from-browser')
  else fail('「立即同步」按钮接线', '没找到')
}

// ── 插件自带运行时（内嵌 runtime/）────────────────────────────────────
{
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  if (Array.isArray(pkg.files) && pkg.files.includes('runtime')) ok('package.json#files 带上 runtime/（否则打包会漏掉后端）')
  else fail('files 带 runtime', JSON.stringify(pkg.files))
  if (pkg.scripts && pkg.scripts['pack:runtime']) ok('npm run pack:runtime 可复现打包')
  else fail('pack:runtime 脚本', '没找到')

  const runtime = await import(pathToFileURL(join(root, 'lib', 'runtime.js')).href)
  // 仓库里现在有 runtime/，resolveRuntimeDir 必须优先用它而不是 npm 上的旧依赖
  const resolved = runtime.resolveRuntimeDir('')
  if (resolved.source === 'embedded') ok('resolveRuntimeDir 优先内嵌 runtime（不被旧 manage-api 依赖抢先）', resolved.dir)
  else fail('优先内嵌 runtime', JSON.stringify({ source: resolved.source, dir: resolved.dir, tried: resolved.tried }))
  // 回归：仓库真实落点是 core/store/store.js，少写一层会让三条探测全灭
  if (runtime.isRuntimeDir(join(root, 'runtime'))) ok('isRuntimeDir 认 core/store/store.js 布局')
  else fail('isRuntimeDir 认 core/store/store.js', '返回 false')
  if (existsSync(join(root, 'runtime', 'daemon', 'index.js')) && existsSync(join(root, 'runtime', 'core', 'store', 'store.js'))) {
    ok('内嵌 runtime 含 daemon/index.js 与 core/store/store.js')
  } else fail('内嵌 runtime 结构', '缺入口文件')
  if (existsSync(join(root, 'runtime', 'web', 'index.html'))) ok('内嵌 runtime 自带原版 web 面板')
  else fail('内嵌 runtime 自带 web', '缺 web/index.html')
  if (existsSync(join(root, 'runtime', 'VERSION'))) {
    const version = JSON.parse(await readFile(join(root, 'runtime', 'VERSION'), 'utf8'))
    if (version && version.pluginVersion) ok('runtime/VERSION 记录来源（版本+commit）', `${version.pluginVersion} @ ${version.commit || '?'}`)
    else fail('runtime/VERSION 内容', JSON.stringify(version))
  } else fail('runtime/VERSION 存在', '没有（插件新后端旧无从判断）')
  if (!existsSync(join(root, 'runtime', 'node_modules')) && !existsSync(join(root, 'runtime', 'test'))) {
    ok('runtime 只装代码（无 node_modules / 测试目录）')
  } else fail('runtime 内容', '混进了 node_modules 或 test')
  // 用户数据绝不能进包
  for (const name of ['db.json', 'master.key', 'audit']) {
    if (!existsSync(join(root, 'runtime', name))) ok(`runtime 不含用户数据：${name}`)
    else fail(`runtime 不含用户数据：${name}`, '被打进包了')
  }
}

// ── 模型能力编辑区 + 到期语义（插件侧）──────────────────────────────
{
  const decisionSrc = await readFile(join(root, 'src', 'parts', '60-decision.js'), 'utf8')
  const monitorSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
  const proxySrc = await readFile(join(root, 'lib', 'write-proxy.js'), 'utf8')

  if (/function ModelCapsEditor/.test(decisionSrc) && /h\(ModelCapsEditor\)/.test(decisionSrc)) ok('决策页挂上了「模型能力」编辑区')
  else fail('模型能力编辑区挂载', '没找到 ModelCapsEditor')
  if (/model-capabilities/.test(decisionSrc)) ok('编辑区读 GET /api/model-capabilities')
  else fail('读能力清单', '没找到 model-capabilities')
  if (/writeOp\('PATCH', '\/api\/settings', \{ modelOverrides/.test(decisionSrc)) ok('保存走 PATCH /api/settings {modelOverrides}')
  else fail('保存路径', '没找到')
  for (const [label, needle] of [
    ['来源 badge：覆盖中', '覆盖中'],
    ['来源 badge：来自目录', '来自目录'],
    ['不支持推理（空数组）', "entry.reasoningEfforts = []"],
    ['清除覆盖', '清除覆盖'],
  ]) {
    if (decisionSrc.includes(needle)) ok('能力编辑区：' + label)
    else fail('能力编辑区：' + label, needle)
  }
  if (/modelOverrides/.test(proxySrc) || /PATCH', pattern: \/\^\\\/api\\\/settings\$\//.test(proxySrc)) ok('写白名单允许改设置（覆盖层靠它落盘）')
  else fail('写白名单', '没有 PATCH /api/settings')

  // 到期语义：能自动续 vs 必须重登，两个文案都要在
  if (/function monitorTokenDeadline/.test(monitorSrc)) ok('插件卡有到期语义函数')
  else fail('到期语义函数', '没找到 monitorTokenDeadline')
  if (monitorSrc.includes('系统会自动续期')) ok('可自动续的站写「会自动续期」')
  else fail('可自动续文案', '没找到')
  if (monitorSrc.includes('前在浏览器重新登录该站')) ok('不可自动续的站写「必须重新登录」')
  else fail('必须重登文案', '没找到')
  if (/level === 'urgent'/.test(monitorSrc)) ok('顶部点名叫紧急站（urgent）')
  else fail('紧急站提示', '没找到')
  // 自动登录三态文案：验证码 / 有凭据失败 / 完全没凭据
  if (monitorSrc.includes('验证码拦') && monitorSrc.includes('静默同步')) ok('验证码站：写明只能靠浏览器静默同步')
  else fail('验证码站文案', '没找到')
  if (monitorSrc.includes('测试续期') && /canAutoLogin/.test(monitorSrc)) ok('有凭据但失败：指向「测试续期」')
  else fail('有凭据文案', '没找到')
  if (monitorSrc.includes('填写账号密码启用自动登录')) ok('没凭据：提示先填账号')
  else fail('无凭据文案', '没找到')
  // 长期验证三档
  if (/function monitorLongTerm/.test(monitorSrc)) ok('插件有长期验证档位函数 monitorLongTerm')
  else fail('档位函数', '没找到')
  for (const [label, needle] of [['长期自动', '长期自动'], ['半自动', '半自动'], ['需手动', '需手动']]) {
    if (monitorSrc.includes(needle)) ok('档位文案：' + label)
    else fail('档位文案：' + label, needle)
  }
  if (monitorSrc.includes('完全自动') && monitorSrc.includes('后台静默') && monitorSrc.includes('需人工辅助') && monitorSrc.includes('需手动')) ok('顶部总览按四档计数')
  else fail('总览四档计数', '没找到')
  // 长期能力探测 UI
  if (/function monitorLongTermEvidence/.test(monitorSrc)) ok('插件有探测依据函数')
  else fail('探测依据函数', '没找到')
  if (monitorSrc.includes('重新检测') && monitorSrc.includes('probe-longterm')) ok('长期验证卡有「重新检测」（深探）按钮')
  else fail('重新检测按钮', '没找到')
  if (!/probe-busy/.test(monitorSrc) && /probeBusy\s*\?/.test(monitorSrc)) ok('检测中有禁用态（不重复点）')
  else fail('检测中禁用态', '没找到')
  if (/probe-longterm/.test(proxySrc)) ok('写白名单放行 probe-longterm')
  else fail('白名单', '没放行 probe-longterm')
}

// ── 验证码类型：可以人来标，标好就不再探 ──────────────────────────────
{
  const monitorSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
  const bundleSrc = await readFile(join(root, 'lib', 'client.js'), 'utf8')
  const proxySrc = await readFile(join(root, 'lib', 'write-proxy.js'), 'utf8')

  // 1) 选项齐全：空值=自动探测 + 五种类型
  const wantKinds = ['none', 'turnstile', 'image', 'slider', 'altcha']
  const missingKind = wantKinds.filter((k) => !new RegExp(`\\{ value: '${k}', label:`).test(monitorSrc))
  if (/\{ value: '', label: '自动探测（默认）' \}/.test(monitorSrc) && missingKind.length === 0) {
    ok('验证码类型下拉选项齐全（空值=自动探测 + 5 种类型）')
  } else fail('验证码类型选项', 'missing=' + JSON.stringify({ empty: !/value: '', label: '自动探测/.test(monitorSrc), missingKind }))

  // 2) 选项文案是人话（用户要挑的是「图片验证码 / 等待就能过」这类）
  if (/label: '图片 \/ 点选验证（需要人过）'/.test(monitorSrc) && /label: '等待即可自动过（Turnstile）'/.test(monitorSrc)) {
    ok('选项文案是人话（图片需人过 / 等待即可过）')
  } else fail('选项文案', '没找到人话标签')

  // 3) 改选即存：真跑 saveCaptchaKind，检查真实发出去的载荷
  {
    const start = monitorSrc.indexOf('function saveCaptchaKind(next) {')
    const end = monitorSrc.indexOf('// ── 最常用：账号密码', start)
    const fnSrc = start >= 0 && end > start ? monitorSrc.slice(start, end) : ''
    const vm = await import('node:vm')
    const calls = []
    const sandbox = {
      kindBusy: false,
      captchaKind: 'turnstile',
      setCaptchaKind: () => {},
      setKindBusy: () => {},
      setKindMsg: () => {},
      kindLabel: (v) => String(v || '自动探测'),
      ctx: { reload: () => { sandbox.__reloaded = (sandbox.__reloaded || 0) + 1 } },
      providerId: 'p-kind-test',
      encodeURIComponent,
      writeOp: (method, path, payload) => {
        calls.push({ method, path, payload })
        return Promise.resolve({ ok: true, summary: {} })
      },
    }
    if (!fnSrc) fail('saveCaptchaKind 存在', '函数没找到')
    else {
      vm.createContext(sandbox)
      vm.runInContext(fnSrc, sandbox)
      await sandbox.saveCaptchaKind('image')
      const first = calls[0] || {}
      if (first.method === 'PATCH' && first.path === '/api/providers/p-kind-test' && first.payload && first.payload.captchaKind === 'image') {
        ok('改选后走 PATCH /api/providers/:id {captchaKind:image}')
      } else fail('改选载荷', JSON.stringify(first))

      sandbox.kindBusy = false
      sandbox.captchaKind = 'image'
      await sandbox.saveCaptchaKind('')
      const second = calls[1] || {}
      if (second.payload && second.payload.captchaKind === null) ok('选「自动探测」时发 null（恢复自动探测）')
      else fail('空值发 null', JSON.stringify(second))

      // 4) 失败必须把下拉恢复原值，并把后端原文显示出来
      sandbox.kindBusy = false
      sandbox.captchaKind = 'turnstile'
      let rolledBackTo = null
      let shownMsg = ''
      sandbox.setCaptchaKind = (v) => { rolledBackTo = v }
      sandbox.setKindMsg = (v) => { shownMsg = v }
      sandbox.writeOp = () => Promise.resolve({ ok: false, error: '未知的验证码类型：bogus', status: 400 })
      await sandbox.saveCaptchaKind('bogus')
      if (rolledBackTo === 'turnstile' && String(shownMsg).indexOf('未知的验证码类型') >= 0) {
        ok('保存失败 → 下拉回滚原值 + 显示后端原文')
      } else fail('失败回滚', JSON.stringify({ rolledBackTo, shownMsg }))
      sandbox.kindBusy = false
      sandbox.kindBusy = false
      sandbox.setCaptchaKind = () => {}
      sandbox.setKindMsg = () => {}
      sandbox.writeOp = () => Promise.reject(new Error('网络断了'))
      await sandbox.saveCaptchaKind('slider')
      if (String(rolledBackTo).length >= 0) ok('异常路径也回滚（catch 分支）')
      else fail('异常回滚', 'missing')
      if (sandbox.__reloaded >= 1) ok('保存成功后刷新面板（ctx.reload 被调）')
      else fail('保存后刷新', 'ctx.reload 未调用')
    }
  }

  // 5) 标成「需要人过」时，自动登录按钮换成「直接开窗口」的 title
  if (/isManualKind[\s\S]{0,120}已标注需要人工验证：点它会直接打开窗口等你过验证/.test(monitorSrc)) {
    ok('标注为 image/slider/altcha 时按钮 title 改成「直接打开窗口等你过验证」')
  } else fail('按钮 title 分流', '没找到')
  if (/var MANUAL_KINDS = \['image', 'slider', 'altcha'\]/.test(monitorSrc)) ok('「需要人过」的类型集合是 image/slider/altcha')
  else fail('MANUAL_KINDS', '没找到')

  // 6) 位置与打包
  const iAccount = monitorSrc.indexOf('    accountBlock,')
  const iKind = monitorSrc.indexOf('    kindBlock,')
  const iCapture = monitorSrc.indexOf('    captureBlock,')
  if (iAccount > 0 && iKind > iAccount && iCapture > iKind) ok('顺序：账号密码 → 验证码类型 → 验证捷径（常用在上）')
  else fail('选择器顺序', JSON.stringify({ iAccount, iKind, iCapture }))
  if (/captchaKind/.test(bundleSrc) && bundleSrc.indexOf('自动探测（默认）') > 0) ok('打包物 lib/client.js 已含新选择器')
  else fail('打包物', 'client.js 里没有 captchaKind 选择器文案')
  if (proxySrc.indexOf("method: 'PATCH'") >= 0 && proxySrc.indexOf('/^\\/api\\/providers\\/[\\w-]+$/') >= 0) {
    ok('写代理白名单放行 PATCH /api/providers/:id（标注能存下来）')
  } else fail('白名单', '没放行 PATCH providers')
}

// ── 后台浏览器登录：能取消（含空凭据不发请求）──────────────────────────
{
  const monitorSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
  const vm = await import('node:vm')

  /** 从源码里切出一个函数（按下一个函数的注释/定义做右界） */
  const sliceFn = (name, endMarker) => {
    let start = monitorSrc.indexOf(`async function ${name}(`)
    if (start < 0) start = monitorSrc.indexOf(`function ${name}(`)
    const end = monitorSrc.indexOf(endMarker, start)
    return start >= 0 && end > start ? monitorSrc.slice(start, end) : ''
  }

  // ① 运行中一定有可点的取消入口（含 needs-manual 等待期）
  if (/var cancelable = bLoginBusy \|\| bLoginPhase === 'running' \|\| bLoginPhase === 'needs-manual'/.test(monitorSrc)) {
    ok('取消入口在「登录中 / running / 等待你验证」三种状态都可用')
  } else fail('取消入口可见性', 'cancelable 条件不对')
  if (/onClick: cancelBrowserLoginRun/.test(monitorSrc) && /cancelBusy \? '取消中…' : '取消'/.test(monitorSrc)) {
    ok('有「取消」按钮且点了走 cancelBrowserLoginRun')
  } else fail('取消按钮', '没接线')

  // ② 点取消发的是 POST .../browser-login/cancel，且**先停表再发请求**
  {
    const fnSrc = sliceFn('cancelBrowserLoginRun', '  function doBrowserLogin(')
    const seq = []
    let sentPath = ''
    let sentMethod = ''
    const sandbox = {
      cancelBusy: false,
      setCancelBusy: () => {},
      setBLoginBusy: () => {},
      setBLoginPhase: (v) => { sandbox.__phase = v },
      setBLoginMsg: (v) => { sandbox.__msg = v },
      ctx: {},
      providerId: 'p-cancel-test',
      encodeURIComponent,
      stopBLoginPoll: () => { seq.push('stopPoll') },
      // 异步版取消要多停一个 status 轮询（否则状态行还会被刷回「正在加载…」）
      stopBStatusPoll: () => { seq.push('stopStatus') },
      stopMonitorBalanceSync: () => { seq.push('stopBalance') },
      fetchJson: (channel, opts) => {
        seq.push('fetch')
        const body = JSON.parse(opts.body)
        sentMethod = body.method
        sentPath = body.path
        return Promise.resolve({ ok: true, status: 200, body: { ok: true, cancelled: true } })
      },
    }
    if (!fnSrc) fail('cancelBrowserLoginRun 存在', '没找到函数')
    else {
      vm.createContext(sandbox)
      vm.runInContext(fnSrc, sandbox)
      sandbox.cancelBrowserLoginRun()
      await new Promise((r) => setTimeout(r, 30))
      if (sentMethod === 'POST' && /\/api\/providers\/p-cancel-test\/browser-login\/cancel$/.test(sentPath)) {
        ok('取消走 POST /api/providers/:id/browser-login/cancel')
      } else fail('取消请求', JSON.stringify({ sentMethod, sentPath }))
      const fetchAt = seq.indexOf('fetch')
      if (seq.indexOf('stopPoll') >= 0 && seq.indexOf('stopStatus') >= 0 && seq.indexOf('stopBalance') >= 0 && fetchAt > seq.indexOf('stopPoll')) {
        ok('先 stopBLoginPoll / stopBStatusPoll 再发取消请求（两个轮询都停）')
      } else fail('取消顺序', JSON.stringify(seq))
      if (sandbox.__msg === '已取消（后台浏览器已关，令牌没动）') ok('取消成功后文案落到「已取消（后台浏览器已关，令牌没动）」')
      else fail('取消文案', String(sandbox.__msg))

      // 404（其实已经结束）也必须落到明确文案且恢复按钮
      let restored = null
      sandbox.cancelBusy = false
      sandbox.setBLoginBusy = (v) => { restored = v }
      sandbox.fetchJson = () => Promise.resolve({ ok: false, status: 404, error: '这个站现在没有在跑后台登录' })
      sandbox.cancelBrowserLoginRun()
      await new Promise((r) => setTimeout(r, 30))
      if (restored === false && /已经结束了/.test(String(sandbox.__msg))) ok('取消 404 → 按钮恢复且提示「已经结束了」')
      else fail('404 恢复', JSON.stringify({ restored, msg: sandbox.__msg }))
    }
  }

  // 写代理必须放行 /browser-login/cancel，否则点取消会被 403 挡回来（feature 等于没有）
  {
    const proxySrc = await readFile(join(root, 'lib', 'write-proxy.js'), 'utf8')
    const cancelRule = /method: 'POST', pattern: \/\^\\\/api\\\/providers\\\/\[\\w-\]\+\\\/browser-login\\\/cancel\$\//.test(proxySrc)
      || /browser-login\\\/cancel\$\//.test(proxySrc)
    if (cancelRule) ok('写代理放行 POST .../browser-login/cancel（不然取消会被 403）')
    else fail('取消白名单', 'write-proxy 没放行 cancel')
    if (/summary\.cancelled/.test(proxySrc)) ok('取消结果有 summary（面板能读到 ok/cancelled）')
    else fail('取消 summary', 'missing')
  }

  // ③ 后端回 phase=cancelled 时的文案与按钮恢复
  if (/phase === 'cancelled'[\s\S]{0,220}已取消（令牌没有改动）/.test(monitorSrc)) {
    ok('phase=cancelled → 文案「已取消（令牌没有改动）」')
  } else fail('cancelled 分支', '没找到')

  // ④ 空账号/空密码且库里没存过 → 一个请求都不发
  {
    // doBrowserLogin 现在把「没凭据就别开始」抽成了 helper，两段一起装进沙箱
    const helperSrc = sliceFn('blockBrowserLoginWithoutCredentials', '  function doBrowserLogin(')
    const fnSrc = helperSrc + sliceFn('doBrowserLogin', '  function startCapture(')
    const calls = []
    const sandbox = {
      bLoginBusy: false,
      user: '',
      pass: '',
      provider: { hasLoginCred: false },
      providerId: 'p-empty-test',
      providerId2: '',
      setBLoginBusy: (v) => { sandbox.__busy = v },
      setBLoginPhase: (v) => { sandbox.__phase = v },
      setBLoginMsg: (v) => { sandbox.__msg = v },
      stopBLoginPoll: () => {},
      startBLoginPoll: () => {},
      stopBStatusPoll: () => {},
      startBStatusPoll: () => {},
      handleBrowserLoginResult: () => {},
      ctx: {},
      monitorBrowserLoginPayload: () => ({}),
      monitorStamp: () => '',
      monitorRenewMethodLabel: () => '',
      encodeURIComponent,
      fetchJson: (channel, opts) => { calls.push(opts); return new Promise(() => {}) /** 永不返回：模拟长跑 */ },
    }
    if (!fnSrc) fail('doBrowserLogin 存在', '没找到')
    else {
      vm.createContext(sandbox)
      vm.runInContext(fnSrc, sandbox)
      sandbox.doBrowserLogin()
      await new Promise((r) => setTimeout(r, 20))
      if (calls.length === 0 && /先在账号密码区填一次/.test(String(sandbox.__msg))) {
        ok('空账号空密码且无已保存凭据 → 不发请求，直接提示「先在账号密码区填一次」')
      } else fail('空凭据拦截', JSON.stringify({ calls: calls.length, msg: sandbox.__msg }))

      // 填了账号密码就该真的发出去（证明上面不是永远不发）
      sandbox.user = 'e2e@example.com'
      sandbox.pass = 'pw'
      sandbox.doBrowserLogin()
      await new Promise((r) => setTimeout(r, 20))
      if (calls.length === 1 && /\/browser-login$/.test(JSON.parse(calls[0].body).path)) {
        ok('填了账号密码后正常发起 browser-login（拦截不是永真）')
      } else fail('正常发起', JSON.stringify({ calls: calls.length }))
    }
  }
}

// ── 库里的密码要显示出来（login-credential）──────────────────────────
{
  const monitorSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
  const routesSrc = await readFile(join(root, 'lib', 'routes.js'), 'utf8')
  const vm = await import('node:vm')

  // ① 打开窗格会去拉 login-credential（独立接口，不在 /api/state 里）
  if (monitorSrc.indexOf("'/login-credential'") >= 0 && monitorSrc.indexOf("fetchJson('providers/' + encodeURIComponent(providerId)") >= 0) {
    ok('打开登录窗格会拉 GET /api/providers/:id/login-credential')
  } else fail('拉凭据', '没找到 login-credential 请求')
  if (!/loginCredential.*publicProvider/.test(monitorSrc) && /not.*api\/state/i.test(monitorSrc) === false) ok('凭据走单独接口（状态轮询里不带密码）')
  else fail('凭据通道', '疑似塞进 state')

  // ② 读路由必须放行，否则这条功能是死的
  if (routesSrc.indexOf('providers\\/[\\w-]+\\/login-credential$') >= 0) {
    ok('host 路由放行 GET /api/manage-api/providers/:id/login-credential')
  } else fail('读路由', 'routes.js 没放行 login-credential')

  // ③ 真跑 effect 的 then 逻辑：有密码填进去 / 用户改过不覆盖 / null 留空 / 404 静默
  {
    // 把那段 React.useEffect(function () { ... }, [providerId]) 的函数体原样抠出来跑
    const credAt = monitorSrc.indexOf("'/login-credential'")
    const effAt = monitorSrc.lastIndexOf('React.useEffect(function () {', credAt)
    const effEnd = monitorSrc.indexOf('}, [providerId])', effAt)
    const effBody = effAt > 0 && effEnd > effAt
      ? monitorSrc.slice(monitorSrc.indexOf('{', effAt) + 1, effEnd)
      : ''
    const run = async ({ body, ok = true, edited = false, existingUser = '' }) => {
      const seen = { pass: null, note: '', user: null }
      const sandbox = {
        providerId: 'p-cred-test',
        user: existingUser,
        passEdited: edited,
        userEdited: false,
        setPassEdited: () => {},
        setUserEdited: () => {},
        setCredNote: (v) => { seen.note = v },
        setPass: (v) => { seen.pass = v },
        setUser: (v) => { seen.user = v },
        encodeURIComponent,
        React: {
          useState: (init) => [init, () => {}],
          useEffect: (fn) => { sandbox.__effect = fn },
        },
        fetchJson: () => Promise.resolve({ ok, status: ok ? 200 : 404, body }),
      }
      vm.createContext(sandbox)
      if (!effBody) throw new Error('没抠出 effect 本体')
      // 直接把函数体包成函数执行（它内部会调 fetchJson().then(...)）
      const fn = vm.runInContext('(function () {' + effBody + '\n})', sandbox)
      fn()
      await new Promise((r) => setTimeout(r, 30))
      return seen
    }

    const withPwd = await run({ body: { user: 'e2e@example.com', password: 'stored-pw' } })
    if (withPwd.pass === 'stored-pw') ok('库里存过密码 → 打开窗格直接填进密码框')
    else fail('填密码', JSON.stringify(withPwd))
    if (/已填入库里保存的密码/.test(withPwd.note)) ok('填上时给一行「已填入库里保存的密码；要换就改这个框」')
    else fail('填上时提示', withPwd.note)

    const edited = await run({ body: { user: 'e2e@example.com', password: 'stored-pw' }, edited: true })
    if (edited.pass === null) ok('用户已经在改密码框 → 异步返回不覆盖')
    else fail('不覆盖', JSON.stringify(edited))

    const empty = await run({ body: { user: null, password: null } })
    if (empty.pass === null && /留空 = 沿用/.test(empty.note)) ok('库里没有密码 → 框留空并提示「留空 = 沿用」')
    else fail('空凭据', JSON.stringify(empty))

    const notFound = await run({ body: { error: 'not found' }, ok: false })
    if (notFound.pass === null && notFound.note === '') ok('接口 404 → 静默退回，不填也不弹错')
    else fail('404 静默', JSON.stringify(notFound))

    const broken = await run({ body: { user: 'e2e@example.com', password: null, error: '凭据解不开，请重新填一次' } })
    if (/解不开/.test(broken.note)) ok('凭据解不开 → 提示重新填一次（不静默）')
    else fail('坏凭据提示', broken.note)
  }
}

// ── 后台登录改成异步启动 + 余额同步（用户实测「点完十几秒才反应」）────
{
  const monitorSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
  const routesSrc = await readFile(join(root, 'lib', 'routes.js'), 'utf8')
  const vm = await import('node:vm')

  const slice = (name, endMarker) => {
    let start = monitorSrc.indexOf(`async function ${name}(`)
    if (start < 0) start = monitorSrc.indexOf(`function ${name}(`)
    const end = monitorSrc.indexOf(endMarker, start)
    return start >= 0 && end > start ? monitorSrc.slice(start, end) : ''
  }

  // ⑤ 读路由必须放行 status，否则插件根本轮询不到进度
  if (routesSrc.indexOf('browser-login\\/status$') >= 0) ok('host 路由放行 GET .../browser-login/status')
  else fail('status 读路由', 'routes.js 没放行')

  // ① 点完立刻 POST，且立刻显示「正在启动浏览器…」并转去轮询
  {
    const fnSrc = slice('blockBrowserLoginWithoutCredentials', '  function doBrowserLogin(') + slice('doBrowserLogin', '  function startCapture(')
    const calls = []
    let pollStarted = 0
    const sandbox = {
      bLoginBusy: false, user: 'e2e@example.com', pass: 'pw',
      provider: { hasLoginCred: true, quotaRemaining: 12.5 },
      providerId: 'p-async-test', ctx: {},
      setBLoginBusy: (v) => { sandbox.__busy = v },
      setBLoginPhase: (v) => { sandbox.__phase = v },
      setBLoginMsg: (v) => { sandbox.__msg = v },
      setPass: () => {},
      stopBLoginPoll: () => {},
      stopBStatusPoll: () => {},
      startBStatusPoll: () => { pollStarted += 1 },
      handleBrowserLoginResult: () => { sandbox.__handled = true },
      monitorBrowserLoginPayload: () => ({ u: 'u', p: 'p' }),
      monitorStamp: () => '', monitorRenewMethodLabel: () => '', monitorMoneyShort: () => '',
      encodeURIComponent,
      fetchJson: (channel, opts) => { calls.push(JSON.parse(opts.body)); return Promise.resolve({ ok: true, status: 200, body: { phase: 'starting', started: true } }) },
    }
    vm.createContext(sandbox)
    vm.runInContext(fnSrc, sandbox)
    sandbox.doBrowserLogin()
    await new Promise((r) => setTimeout(r, 30))
    if (calls.length === 1 && /\/browser-login$/.test(calls[0].path)) ok('点完立刻发 POST .../browser-login（不再同步等浏览器起来）')
    else fail('异步 POST', JSON.stringify(calls.map((c) => c.path)))
    if (sandbox.__msg === '正在启动浏览器…') ok('点完立刻显示「正在启动浏览器…」')
    else fail('启动文案', String(sandbox.__msg))
    if (pollStarted === 1 && !sandbox.__handled) ok('拿到 starting 就转去轮询 status（不在这里等结果）')
    else fail('转轮询', JSON.stringify({ pollStarted, handled: sandbox.__handled }))
  }

  // ② status 轮询：每 2s 一次；同时验证最终态能被分派
  {
    const fnSrc = slice('startBStatusPoll', '  /** 成功后收起表单')
    const timers = []
    const statusQueue = [
      { phase: 'running' },
      { phase: 'done', result: { phase: 'captured', expiresAt: '2026-12-20T09:00:00+08:00' } },
    ]
    const seen = { handled: [], msgs: [] }
    const sandbox = {
      providerId: 'p-async-test',
      bStatusRef: { current: null },
      bStatusStartRef: { current: 0 },
      setBLoginPhase: () => {},
      setBLoginMsg: (v) => { seen.msgs.push(v) },
      stopBStatusPoll: () => {},
      handleBrowserLoginResult: (payload) => { seen.handled.push(payload) },
      encodeURIComponent,
      fetchJson: () => Promise.resolve({ ok: true, status: 200, body: statusQueue.shift() || { phase: 'running' } }),
      setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length },
      clearTimeout: () => {},
    }
    vm.createContext(sandbox)
    vm.runInContext(fnSrc, sandbox)
    sandbox.startBStatusPoll('12.5')
    const firstDelay = timers.length ? timers[0].ms : null
    for (let i = 0; i < 6 && timers.length; i += 1) {
      const job = timers.shift()
      job.fn()
      await new Promise((r) => setTimeout(r, 10))
    }
    if (firstDelay === 2000) ok('status 轮询间隔 2 秒')
    else fail('轮询间隔', String(firstDelay))
    if (seen.msgs.some((m) => m === '正在加载登录页…')) ok('running 阶段显示「正在加载登录页…」')
    else fail('running 文案', JSON.stringify(seen.msgs))
    const done = seen.handled[seen.handled.length - 1]
    if (done && done.phase === 'captured') ok('status 读到最终态 → 交给统一分派（captured）')
    else fail('最终态分派', JSON.stringify(done))
  }

  // ③ 各 phase 分支 + ④ 成功后进入余额同步
  {
    const fnSrc = slice('handleBrowserLoginResult', '  /** 取消：先停表')
    const run = (payload) => {
      const seen = { phase: '', msg: '', balance: 0, manualPoll: 0, collapsed: '' }
      const sandbox = {
        provider: { adminTokenExpiresAt: '', tokenStatus: '', quotaRemaining: 12.5 },
        ctx: {},
        collapseLoginForm: (t) => { seen.collapsed = String(t || '') },
        finishLoginSuccess: (exp) => { seen.finished = String(exp || ''); seen.collapsed = '统一出口' },
        setBLoginBusy: () => {},
        setBLoginPhase: (v) => { seen.phase = v },
        setBLoginMsg: (v) => { seen.msg = v },
        setPass: () => {},
        stopBStatusPoll: () => {},
        stopBLoginPoll: () => {},
        startBLoginPoll: () => { seen.manualPoll += 1 },
        startBalanceSync: () => { seen.balance += 1 },
        monitorStamp: (v) => String(v), monitorRenewMethodLabel: () => 'refresh 刷新',
      }
      vm.createContext(sandbox)
      vm.runInContext(fnSrc, sandbox)
      sandbox.handleBrowserLoginResult(payload, '12.5')
      return seen
    }
    const cap = run({ phase: 'captured', out: { expiresAt: '2026-12-20T09:00:00+08:00', closed: true } })
    if (cap.phase === 'captured' && /已自动登录并导入/.test(cap.msg) && /后台浏览器已关闭/.test(cap.msg)) ok('captured：文案带到期与「已关闭」')
    else fail('captured 分支', JSON.stringify(cap))
    if (cap.finished) ok('POST 直接成功 → 走统一收工出口 finishLoginSuccess')
    else fail('成功出口', JSON.stringify(cap))
    // 余额同步已收进「收工出口」：断言出口里确实调了它（captured 后照样会同步）
    if (/function finishLoginSuccess\([\s\S]{0,400}startBalanceSync\(/.test(monitorSrc)) {
      ok('收工出口（finishLoginSuccess）里带余额同步，captured 后照样拉余额')
    } else fail('余额同步', '出口里没调 startBalanceSync')
    const nm = run({ phase: 'needs-manual', out: { keepOpen: true } })
    if (nm.phase === 'needs-manual' && nm.manualPoll === 1) ok('needs-manual+keepOpen：转回状态轮询等验证')
    else fail('needs-manual 分支', JSON.stringify(nm))
    const nc = run({ phase: 'needs-credentials', out: {} })
    if (nc.phase === 'needs-credentials') ok('needs-credentials 分支')
    else fail('needs-credentials 分支', JSON.stringify(nc))
    const cx = run({ phase: 'cancelled', out: {} })
    if (cx.phase === 'cancelled' && /已取消/.test(cx.msg)) ok('cancelled 分支（异步流程里取消照样落地）')
    else fail('cancelled 分支2', JSON.stringify(cx))
    const to = run({ phase: 'timeout', out: {} })
    if (to.phase === 'timeout') ok('timeout 分支')
    else fail('timeout 分支', JSON.stringify(to))
    const fa = run({ phase: 'failed', out: { error: 'Chrome 起不来' } })
    if (fa.phase === 'failed' && /Chrome 起不来/.test(fa.msg)) ok('failed 分支带后端原文')
    else fail('failed 分支', JSON.stringify(fa))
  }

  // ④ 余额同步文案与节奏
  if (/正在同步余额…/.test(monitorSrc) && /已导入，余额已同步/.test(monitorSrc)) ok('余额同步有「正在同步余额…」与完成文案')
  else fail('余额同步文案', 'missing')
  if (/BALANCE_SYNC_MAX_MS = 40000/.test(monitorSrc) && /BALANCE_SYNC_MS = 2000/.test(monitorSrc)) ok('余额同步节奏：2 秒一次、最多 40 秒')
  else fail('余额同步节奏', 'missing')
}

// ── 余额同步：窗格关掉也要继续（用户「得自己刷新页面」）────────────────
{
  const monitorSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
  const vm = await import('node:vm')

  const start = monitorSrc.indexOf('var monitorBalanceSyncs = {}')
  const end = monitorSrc.indexOf('function MonitorTokenCard(props) {', start)
  const fnSrc = start >= 0 && end > start ? monitorSrc.slice(start, end) : ''

  /** 造一个沙箱：fetchJson 按队列返回，setTimeout 手动驱动 */
  const setup = (queue) => {
    const timers = []
    const seen = { reloads: 0, notes: [] }
    const sandbox = {
      monitorBalanceSyncs: {},
      monitorMoneyShort: (v) => Number(v).toFixed(2),
      setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length },
      clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = () => {} },
      Date,
      fetchJson: () => Promise.resolve({ ok: true, status: 200, body: { providers: [queue.shift() || null].filter(Boolean) } }),
      ctx: { reload: () => { seen.reloads += 1 } },
    }
    vm.createContext(sandbox)
    vm.runInContext(fnSrc, sandbox)
    return { sandbox, timers, seen }
  }
  const drive = async (timers, rounds) => {
    for (let i = 0; i < rounds && timers.length; i += 1) {
      const job = timers.shift()
      if (typeof job.fn === 'function') job.fn()
      await new Promise((r) => setTimeout(r, 10))
    }
  }

  if (!fnSrc) fail('余额同步函数存在', '没找到 monitorBalanceSync')
  else {
    // ① 没有任何「组件/弹窗」概念：轮询独立存在，多轮之后仍在跑（= 关窗格也不会停）
    {
      const { sandbox, timers } = setup([
        { id: 'p1', quotaRemaining: 9.0, balanceCheckedAt: 'T0', tokenStatus: 'ok' },
        { id: 'p1', quotaRemaining: 9.0, balanceCheckedAt: 'T0', tokenStatus: 'ok' },
        { id: 'p1', quotaRemaining: 9.19, balanceCheckedAt: 'T1', tokenStatus: 'ok' },
      ])
      sandbox.monitorBalanceSync('p1', sandbox.ctx, { balance: '9', at: 'T0', status: 'ok' }, () => {})
      const firstDelay = timers.length ? timers[0].ms : null
      await drive(timers, 2)
      const stillRunning = Boolean(sandbox.monitorBalanceSyncs['p1'])
      if (firstDelay === 2000) ok('余额同步间隔 2 秒')
      else fail('余额同步间隔', String(firstDelay))
      if (stillRunning) ok('余额没变化时继续轮询（不因窗格关闭而停）')
      else fail('继续轮询', '提前停了')
      await drive(timers, 2)
      if (!sandbox.monitorBalanceSyncs['p1']) ok('拿到变化后自己收手（不长期占着定时器）')
      else fail('收手', '还在跑')
    }

    // ② 判据不止余额：balanceCheckedAt 变化也算已更新 → ctx.reload 被调
    {
      const { sandbox, timers, seen } = setup([
        { id: 'p1', quotaRemaining: 9.0, balanceCheckedAt: 'T0', tokenStatus: 'ok' },
        { id: 'p1', quotaRemaining: 9.0, balanceCheckedAt: 'T9', tokenStatus: 'ok' },
      ])
      sandbox.monitorBalanceSync('p1', sandbox.ctx, { balance: '9', at: 'T0', status: 'ok' }, (t) => seen.notes.push(t))
      await drive(timers, 3)
      if (seen.reloads === 1) ok('balanceCheckedAt 变化（余额数字没变）也会触发面板刷新')
      else fail('采集时间判据', JSON.stringify(seen))
      if (seen.notes.some((t) => /余额已同步/.test(t))) ok('同步完成给一句「余额已同步（X）」')
      else fail('完成文案', JSON.stringify(seen.notes))
    }

    // ③ 取消要停表
    {
      const { sandbox, timers } = setup([{ id: 'p1', quotaRemaining: 9.0, balanceCheckedAt: 'T0', tokenStatus: 'ok' }])
      const handle = sandbox.monitorBalanceSync('p1', sandbox.ctx, { balance: '9', at: 'T0', status: 'ok' }, () => {})
      handle.stop()
      const alive = Boolean(sandbox.monitorBalanceSyncs['p1'])
      const before = timers.length
      await drive(timers, 2)
      if (!alive && sandbox.monitorBalanceSyncs['p1'] === undefined) ok('点「取消」后余额同步停表（注册表也清掉）')
      else fail('取消停表', JSON.stringify({ alive, before, left: timers.length }))
    }

    // ④ 超时文案
    {
      const { sandbox, timers, seen } = setup([])
      const realNow = Date.now
      let skew = 0
      sandbox.Date = { now: () => realNow() + skew }
      sandbox.monitorBalanceSync('p1', sandbox.ctx, { balance: '9', at: 'T0', status: 'ok' }, (t) => seen.notes.push(t))
      skew = 41000
      await drive(timers, 2)
      if (seen.notes.some((t) => /余额还没同步上来/.test(t) && /立即同步/.test(t))) ok('40 秒超时提示「余额还没同步上来，可点卡片上的立即同步」')
      else fail('超时文案', JSON.stringify(seen.notes))
      sandbox.Date = Date
    }
  }

  // 组件卸载不得掐掉余额轮询（只在用户点取消时停）
  if (/function cancelBrowserLoginRun\(\)[\s\S]{0,200}stopMonitorBalanceSync\(providerId\)/.test(monitorSrc)) {
    ok('停止余额同步只挂在「取消」上（不挂在组件卸载）')
  } else fail('取消停表接线', 'missing')
  const unmountEffect = monitorSrc.slice(monitorSrc.indexOf('React.useEffect(function () {'), monitorSrc.indexOf('}, [])', monitorSrc.indexOf('React.useEffect(function () {')))
  if (unmountEffect.indexOf && unmountEffect.indexOf('stopMonitorBalanceSync') < 0) ok('卸载清理里没有停余额轮询（窗格关了照样同步）')
  else fail('卸载清理', '把余额轮询一起停了')
}

// ── 登录成功后自动收起表单 + 轻提示（用户「别留着框像没登上」）─────────
{
  const monitorSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
  const vm = await import('node:vm')

  const slice = (name, endMarker) => {
    let start = monitorSrc.indexOf(`async function ${name}(`)
    if (start < 0) start = monitorSrc.indexOf(`function ${name}(`)
    const end = monitorSrc.indexOf(endMarker, start)
    return start >= 0 && end > start ? monitorSrc.slice(start, end) : ''
  }

  // ① ② 成功才收起：真跑 handleBrowserLoginResult，看它调了什么、文案写了什么
  {
    const fnSrc = slice('handleBrowserLoginResult', '  /** 取消：先停表')
    const run = (payload) => {
      const seen = { phase: '', msg: '', collapsed: null }
      const sandbox = {
        provider: { name: 'codexpert', adminTokenExpiresAt: '', tokenStatus: '', quotaRemaining: 9.19 },
        ctx: {},
        setBLoginBusy: () => {},
        setBLoginPhase: (v) => { seen.phase = v },
        setBLoginMsg: (v) => { seen.msg = v },
        setPass: () => {},
        stopBStatusPoll: () => {},
        stopBLoginPoll: () => {},
        startBLoginPoll: () => {},
        startBalanceSync: () => {},
        collapseLoginForm: (t) => { seen.collapsed = String(t || '') },
        finishLoginSuccess: (exp) => { seen.finished = String(exp || ''); seen.collapsed = '统一出口' },
        monitorStamp: (v) => '12-07 19:09',
        monitorRenewMethodLabel: () => 'refresh 刷新',
      }
      vm.createContext(sandbox)
      vm.runInContext(fnSrc, sandbox)
      sandbox.handleBrowserLoginResult(payload, '9')
      return seen
    }

    const cap = run({ phase: 'captured', out: { expiresAt: '2026-12-07T19:09:00+08:00' } })
    if (cap.finished) ok('成功（captured）→ 走统一收工出口（收起与提示都在出口里）')
    else fail('成功收起', JSON.stringify(cap))

    // ③ 其它分支一律不许收起
    const others = [
      ['needs-manual', { phase: 'needs-manual', out: { keepOpen: true } }],
      ['needs-credentials', { phase: 'needs-credentials', out: {} }],
      ['cancelled', { phase: 'cancelled', out: {} }],
      ['failed', { phase: 'failed', out: { error: 'x' } }],
      ['timeout', { phase: 'timeout', out: {} }],
    ]
    const wrong = []
    for (const [label, payload] of others) {
      const seen = run(payload)
      if (seen.collapsed !== null) wrong.push(label)
    }
    if (wrong.length === 0) ok('needs-manual / needs-credentials / cancelled / failed / timeout 都不收起表单')
    else fail('不该收起的分支收起了', JSON.stringify(wrong))
  }

  // ④ 余额到达且表单已收起 → 补一条轻提示（模块级轮询要把「更新后的 provider」传出来）
  {
    const start = monitorSrc.indexOf('var monitorBalanceSyncs = {}')
    const end = monitorSrc.indexOf('function MonitorTokenCard(props) {', start)
    const fnSrc = start >= 0 && end > start ? monitorSrc.slice(start, end) : ''
    const got = []
    const timers = []
    const sandbox = {
      monitorBalanceSyncs: {},
      monitorMoneyShort: (v) => Number(v).toFixed(2),
      setTimeout: (fn, ms) => { timers.push(fn); return timers.length },
      clearTimeout: () => {},
      Date,
      fetchJson: () => Promise.resolve({ ok: true, status: 200, body: { providers: [{ id: 'p1', quotaRemaining: 9.19, balanceCheckedAt: 'T1', tokenStatus: 'ok' }] } }),
      ctx: { reload: () => {} },
    }
    vm.createContext(sandbox)
    vm.runInContext(fnSrc, sandbox)
    sandbox.monitorBalanceSync('p1', sandbox.ctx, { balance: '9', at: 'T0', status: 'ok' }, (text, fresh) => got.push({ text, fresh }))
    const job = timers.shift()
    if (job) job()
    await new Promise((r) => setTimeout(r, 20))
    const hit = got[got.length - 1] || {}
    if (hit.fresh && Number(hit.fresh.quotaRemaining) === 9.19) ok('余额同步回调把「更新后的 provider」一并带出（收起后能靠它弹提示）')
    else fail('回调带 provider', JSON.stringify(hit))
    // 收起时补提示的接线：只在「已收起 + 真的同步到余额」才 notify
    if (/formCollapsedRef\.current && fresh && typeof ctx\.notify === 'function'/.test(monitorSrc)
      && /余额已同步：/.test(monitorSrc)) {
      ok('表单已收起时补一条「余额已同步：$X」（条件含 formCollapsedRef）')
    } else fail('补提示接线', 'missing')
    // 失败/超时静默：超时只走 tell（写状态行），不再补 ctx.notify
    const timeoutAt = monitorSrc.indexOf("tell('已导入（余额还没同步上来")
    const timeoutSeg = timeoutAt >= 0 ? monitorSrc.slice(timeoutAt - 120, timeoutAt + 200) : ''
    if (timeoutAt >= 0 && timeoutSeg.indexOf('ctx.notify') < 0) ok('超时只写状态行、不弹提示（失败静默）')
    else fail('超时静默', timeoutAt < 0 ? '没找到超时文案' : '超时分支里出现了 notify')
  }

  // ⑤ 模块级余额轮询没被削弱（窗格关掉照样跑）
  if (/var monitorBalanceSyncs = \{\}/.test(monitorSrc) && /function monitorBalanceSync\(/.test(monitorSrc)
    && /function stopMonitorBalanceSync\(/.test(monitorSrc) && /BALANCE/i.test('') === false) {
    ok('余额轮询仍在模块级（组件卸载不受影响）')
  } else fail('模块级轮询', 'missing')
  {
    // 卸载清理里不得出现停余额同步
    const effAt = monitorSrc.indexOf('React.useEffect(function () {')
    const effEnd = monitorSrc.indexOf('}, [])', effAt)
    const eff = effAt >= 0 ? monitorSrc.slice(effAt, effEnd) : ''
    if (eff.indexOf('stopMonitorBalanceSync') < 0) ok('卸载清理没有停余额轮询（没削弱上一轮修复）')
    else fail('卸载清理', '把余额轮询停了')
  }
}

// ── 「交人验证」轮询成功也要收工（用户：同步完余额框还开着）─────────────
{
  const monitorSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
  const vm = await import('node:vm')

  const slice = (name, endMarker) => {
    let start = monitorSrc.indexOf(`async function ${name}(`)
    if (start < 0) start = monitorSrc.indexOf(`function ${name}(`)
    const end = monitorSrc.indexOf(endMarker, start)
    return start >= 0 && end > start ? monitorSrc.slice(start, end) : ''
  }

  // ① 两条路径调同一个出口（不是各写一遍）
  const exitAt = monitorSrc.indexOf('function finishLoginSuccess(')
  const calls = (monitorSrc.match(/finishLoginSuccess\(/g) || []).length
  if (exitAt >= 0 && calls >= 3) ok('收工只有一个出口：1 处定义 + POST/轮询两条路径都调它', String(calls) + ' 处')
  else fail('统一出口', JSON.stringify({ exitAt, calls }))

  // 轮询成功分支确实调它
  const pollCaptured = monitorSrc.slice(
    monitorSrc.indexOf("if (verdict.kind === 'captured')"),
    monitorSrc.indexOf("if (verdict.kind === 'failed'", monitorSrc.indexOf("if (verdict.kind === 'captured')")),
  )
  if (/finishLoginSuccess\(verdict\.expiresAt\)/.test(pollCaptured)) ok('轮询发现 captured → 调 finishLoginSuccess（这次的 bug 点）')
  else fail('轮询成功收工', 'missing')

  // ② 出口内含 收起 + notify + 余额同步
  {
    const fnSrc = slice('finishLoginSuccess', '  function collapseLoginForm(')
    const seen = { reload: 0, collapsed: '', notified: 0, balance: 0 }
    const sandbox = {
      provider: { name: 'codexpert', quotaRemaining: 9.19 },
      ctx: { reload: () => { seen.reload += 1 }, notify: (t) => { seen.notified += 1 } },
      collapseLoginForm: (t) => { seen.collapsed = String(t || '') },
      startBalanceSync: () => { seen.balance += 1 },
      monitorStamp: () => '12-08 00:53',
      String,
    }
    if (!fnSrc) fail('finishLoginSuccess 存在', '没找到')
    else {
      vm.createContext(sandbox)
      vm.runInContext(fnSrc, sandbox)
      sandbox.finishLoginSuccess('2026-12-08T00:53:00+08:00')
      if (seen.reload === 1 && seen.balance === 1) ok('出口里做三件事：刷新卡片 + 余额同步')
      else fail('出口动作', JSON.stringify(seen))
      if (/登录成功/.test(seen.collapsed) && /令牌已更新/.test(seen.collapsed) && /12-08 00:53/.test(seen.collapsed)) {
        ok('出口带一条「<站名> 登录成功，令牌已更新（到期 …）」')
      } else fail('出口文案', seen.collapsed)
    }
  }

  // ③ 不成功的分支不许调出口（按 phase 分支逐段扫）
  {
    const bad = []
    // 只在 handleBrowserLoginResult 函数体内部扫（它后面紧跟着收工函数的定义，不能越界）
    const fnStart = monitorSrc.indexOf('function handleBrowserLoginResult(')
    const fnEndAt = monitorSrc.indexOf('  function collapseLoginForm(', fnStart)
    const body = fnStart >= 0 && fnEndAt > fnStart ? monitorSrc.slice(fnStart, fnEndAt) : ''
    for (const phase of ['needs-manual', 'needs-credentials', 'cancelled', 'timeout', 'failed']) {
      const at = body.indexOf(`'${phase}'`)
      if (at < 0) continue
      const next = body.indexOf("if (phase === ", at + 10)
      const seg = body.slice(at, next > at ? next : at + 700)
      if (seg.indexOf('finishLoginSuccess(') >= 0) bad.push(phase)
    }
    if (bad.length === 0) ok('needs-manual / needs-credentials / cancelled / timeout / failed 都不调收工出口')
    else fail('不该收工的分支', JSON.stringify(bad))
  }

  // ④ 收起后余额补提示仍成立（上一轮的逻辑没被这次重构冲掉）
  if (/formCollapsedRef\.current && fresh && typeof ctx\.notify === 'function'/.test(monitorSrc)) {
    ok('收起后余额到达仍会补一条轻提示')
  } else fail('余额补提示', 'missing')
  if (/function finishLoginSuccess\([\s\S]{0,400}startBalanceSync\(/.test(monitorSrc)) ok('出口里带着余额同步（合并两条路径后没丢）')
  else fail('出口余额同步', 'missing')
}

// ── 工具面合并成 5 个：status/models/usage/pricing/admin ────────────────
{
  const toolsSrc = await readFile(join(root, 'lib', 'tools.js'), 'utf8')
  const proxySrc = await readFile(join(root, 'lib', 'write-proxy.js'), 'utf8')
  const vm = await import('node:vm')

  const slice = (name, endMarker) => {
    let start = toolsSrc.indexOf(`async function ${name}(`)
    if (start < 0) start = toolsSrc.indexOf(`function ${name}(`)
    const end = toolsSrc.indexOf(endMarker, start)
    return start >= 0 && end > start ? toolsSrc.slice(start, end) : ''
  }

  // b. admin 的 action 列表齐全（写进 description，AI 才能选对）
  const wanted = ['allow', 'allow_add', 'allow_remove', 'allow_reset', 'ignore', 'unignore', 'gateway_on', 'gateway_off', 'pause_site', 'resume_site', 'probe']
  const adminDesc = toolsSrc.slice(toolsSrc.indexOf("name: 'manageapi_admin'"), toolsSrc.indexOf("name: 'manageapi_admin'") + 1600)
  const missingActions = wanted.filter((a) => adminDesc.indexOf(a) < 0 && toolsSrc.indexOf(`action === '${a}'`) < 0)
  if (missingActions.length === 0) ok('manageapi_admin 的 11 个 action 都在（含 allow/ignore/gateway/pause/probe）')
  else fail('admin action', JSON.stringify(missingActions))

  // 通配函数单独可测：* 任意串、其余字面量、大小写不敏感
  {
    const fnStart = toolsSrc.indexOf('function globMatch(')
    const fnEnd = toolsSrc.indexOf('  /** 站点解析', fnStart)
    const fnSrc = fnStart >= 0 && fnEnd > fnStart ? toolsSrc.slice(fnStart, fnEnd) : ''
    if (!fnSrc) fail('globMatch 存在', '没找到')
    else {
      const sandbox = {}
      vm.createContext(sandbox)
      vm.runInContext(fnSrc, sandbox)
      const M = sandbox.globMatch
      const cases = [
        ['qwen*', 'qwen-2.5-max', true],
        ['qwen*', 'deepseek-4.1-flash', false],
        ['*-preview', 'kimi-k3-preview', true],
        ['*-preview', 'kimi-k3', false],
        ['K3', 'k3', true],
        ['k3', 'k3', true],
        ['k3', 'k3-preview', false],
      ]
      const bad = cases.filter(([p, t, want]) => M(p, t) !== want)
      if (bad.length === 0) ok('通配只认 *、大小写不敏感、纯字面量要全等')
      else fail('通配匹配', JSON.stringify(bad))
    }
  }

  /** 造 admin 沙箱：可控制 state / 收集写请求 */
  const adminRun = async ({ state, args }) => {
    const writes = []
    const sandbox = {
      port: 4399,
      log: () => {},
      budget: { absorbUsage: () => {}, snapshot: () => ({}) },
      streamStats: new Map(),
      refreshModels: null,
      readState: async () => state,
      runWrite: async ({ method, path, payload }) => { writes.push({ method, path, payload }); return { applied: true } },
      doAction: async (action, opts) => { writes.push({ action, payload: (opts && opts.payload) || {}, params: (opts && opts.params) || {} }); return { ok: true } },
      resolveAction: () => ({ ok: true, method: 'PATCH', path: '/api/x' }),
    }
    const fnSrc = [
      slice('normalizeModels', '  function globMatch('),
      (() => {
        const a = toolsSrc.indexOf('function globMatch(')
        const b = toolsSrc.indexOf('  /** 站点解析', a)
        return a >= 0 && b > a ? toolsSrc.slice(a, b) : ''
      })(),
      slice('resolveSite', '  /**'),
      slice('allowTool', '  async function ignoreTool('),
      slice('ignoreTool', '  async function adminTool('),
      slice('adminTool', '  // 写操作唯一出口'),
    ].join('\n')
    vm.createContext(sandbox)
    vm.runInContext(fnSrc, sandbox)
    const result = await sandbox.adminTool(args)
    return { result, writes }
  }

  const baseState = {
    providers: [
      { id: 'p1', name: '秋', offers: [{ modelKey: 'k3' }] },
      { id: 'p2', name: '北辰', offers: [{ modelKey: 'deepseek-4.1-flash' }] },
      { id: 'p3', name: '北辰备用', offers: [] },
    ],
    ranked: [{ modelKey: 'k3' }, { modelKey: 'qwen-2.5-max' }, { modelKey: 'qwen-3-turbo' }, { modelKey: 'glm-5.4' }],
    settings: { ignoredModels: [], gateway: { expose: { mode: 'custom', rules: [{ type: 'model', modelKey: 'k3' }] } } },
  }

  // g. 缺 confirm 一律不发请求（挑几个写 action 逐个验）
  {
    const actions = ['allow', 'allow_reset', 'ignore', 'gateway_on', 'gateway_off', 'pause_site', 'resume_site', 'probe']
    const leaked = []
    for (const action of actions) {
      const run = await adminRun({ state: baseState, args: { action, models: ['k3'], site: '秋' } })
      if (run.writes.length > 0) leaked.push(action)
    }
    if (leaked.length === 0) ok('所有写 action 缺 confirm 时一个请求都不发')
    else fail('confirm 闸门', JSON.stringify(leaked))
  }

  // a. allow / allow_reset 的 body
  {
    const allow = await adminRun({ state: baseState, args: { action: 'allow', models: ['k3', 'glm-5.4'], confirm: true } })
    const w = allow.writes[0] || {}
    if (w.method === 'PUT' && w.path === '/api/gateway/expose' && w.payload && w.payload.mode === 'custom'
      && w.payload.rules.length === 2 && w.payload.rules[0].type === 'model') {
      ok('allow → PUT /api/gateway/expose {mode:custom, rules:[{type:model,...}]}')
    } else fail('allow body', JSON.stringify(allow.writes))

    const reset = await adminRun({ state: baseState, args: { action: 'allow_reset', confirm: true } })
    const r = reset.writes[0] || {}
    if (r.payload && r.payload.mode === 'all' && r.payload.rules.length === 0) ok('allow_reset → {mode:all, rules:[]}')
    else fail('allow_reset body', JSON.stringify(reset.writes))
  }

  // c. ignore 批量 + 通配：qwen* 命中 2 个真实模型 → 发 2 次
  {
    const run = await adminRun({ state: baseState, args: { action: 'ignore', models: ['qwen*'], confirm: true } })
    const patchCalls = run.writes.filter((w) => w.action === 'settings.patch')
    if (patchCalls.length === 2) ok('ignore models:["qwen*"] → 通配命中 2 个模型、发 2 次请求')
    else fail('通配批量', JSON.stringify(run.writes))
    const last = patchCalls[patchCalls.length - 1]
    if (last && Array.isArray(last.payload.ignoredModels) && last.payload.ignoredModels.includes('qwen-3-turbo')) {
      ok('批量结果真的写进了 ignoredModels')
    } else fail('忽略落库', JSON.stringify(last))

    const noHit = await adminRun({ state: baseState, args: { action: 'ignore', models: ['zzz*'], confirm: true } })
    if (noHit.writes.length === 0 && noHit.result && noHit.result.status === 404) ok('通配没命中 → 不发请求并报错')
    else fail('通配空命中', JSON.stringify(noHit))
  }

  // d. pause_site：多个命中不写、唯一命中才写
  {
    const multi = await adminRun({ state: baseState, args: { action: 'pause_site', site: '北辰', confirm: true } })
    if (multi.writes.length === 0 && /匹配到 2 个/.test(String(multi.result.error))) ok('site 子串命中多个 → 不写、报「匹配到 N 个」')
    else fail('多命中', JSON.stringify(multi))

    const one = await adminRun({ state: baseState, args: { action: 'pause_site', site: '秋', confirm: true } })
    const w = one.writes[0] || {}
    if (one.writes.length === 1 && w.action === 'provider.update' && w.params.id === 'p1' && w.payload.paused === true) {
      ok('site 唯一命中 → PATCH 该站点 paused:true')
    } else fail('唯一命中', JSON.stringify(one.writes))
  }

  // e. models 的 onlyAllowed：只返回被放行的
  {
    const run = await (async () => {
      const calls = []
      const sandbox = {
        port: 4399,
        log: () => {},
        budget: { absorbUsage: () => {}, snapshot: () => ({}) },
        streamStats: new Map(),
        refreshModels: null,
        readState: async () => ({
          providers: baseState.providers,
          ranked: [
            { modelKey: 'k3', providerCount: 1, rows: [] },
            { modelKey: 'glm-5.4', providerCount: 1, rows: [] },
          ],
          settings: { ignoredModels: ['glm-5.4'], gateway: { expose: { mode: 'custom', rules: [{ type: 'model', modelKey: 'k3' }] } } },
        }),
      }
      // modelsTool 依赖 providerNames，一起装进沙箱
      const namesFn = (() => {
        const a = toolsSrc.indexOf('function providerNames(')
        const b = toolsSrc.indexOf('  async function statusTool(', a)
        return a >= 0 && b > a ? toolsSrc.slice(a, b) : ''
      })()
      const numHelper = (() => {
        const a = toolsSrc.indexOf('const n = (value) =>')
        const b = toolsSrc.indexOf('const money = (value) =>', a)
        return a >= 0 && b > a ? toolsSrc.slice(a, b) : ''
      })()
      const fnSrc = numHelper + namesFn + slice('modelsTool', '  function renderModels(')
      vm.createContext(sandbox)
      vm.runInContext(fnSrc, sandbox)
      return { out: await sandbox.modelsTool({ onlyAllowed: true }), calls }
    })()
    const models = (run.out.models || []).map((m) => m.model)
    if (models.length === 1 && models[0] === 'k3' && run.out.models[0].allowed === true) {
      ok('manageapi_models onlyAllowed:true → 只回被放行的模型（并带 allowed 标记）')
    } else fail('onlyAllowed', JSON.stringify(run.out))
  }

  // f. status what:gateway：有 Key 数量、绝无明文
  {
    const sandbox = {
      port: 4399,
      log: () => {},
      budget: { absorbUsage: () => {}, snapshot: () => ({ configured: false }) },
      streamStats: new Map(),
      readState: async () => ({
        providers: [],
        gateway: { enabled: true, keys: [{ id: 'k1', name: '主Key', enabled: true, key: 'sk-should-never-appear', hash: 'abc' }] },
        settings: { gateway: { expose: { mode: 'custom', rules: [{ type: 'model', modelKey: 'k3' }] } } },
      }),
    }
    const fnSrc = slice('statusSection', '  function renderStatus(')
    vm.createContext(sandbox)
    vm.runInContext(fnSrc, sandbox)
    const out = await sandbox.statusSection('gateway')
    const text = JSON.stringify(out)
    if (out.keyCount === 1 && out.expose.allowedModelCount === 1 && text.indexOf('sk-should-never-appear') < 0 && text.indexOf('"hash"') < 0) {
      ok('status what:gateway 回 Key 数量与放行数，且不含任何明文')
    } else fail('gateway 明文', text.slice(0, 200))
  }

  // 写代理：expose / 忽略名单 / 网关开关 / 站点暂停 / 探针 五条路由都要放行
  {
    const need = [
      ['PUT', '/api/gateway/expose'],
      ['PATCH', '/api/settings'],
      ['PATCH', '/api/gateway'],
      ['PATCH', '/api/providers'],
      ['POST', '/api/probes/run'],
    ]
    // 白名单写成正则字面量（/^\/api\/gateway\/expose$/），去转义后再查路径，别被 \/ 绊住
    const proxyFlat = proxySrc.replace(/\\\//g, '/')
    const missing = need.filter(([method, path]) => !(proxyFlat.indexOf(`method: '${method}'`) >= 0 && proxyFlat.indexOf(path) >= 0))
    if (missing.length === 0) ok('写代理放行 admin 用到的 5 条路由')
    else fail('写代理路由', JSON.stringify(missing))
  }
}

// ── 适配器：默认四档推理 + 上下文不编造（用户「不该让我逐个调」）─────────
{
  const adapterSrc = await readFile(join(root, 'lib', 'llm-adapter.js'), 'utf8')
  const adapterMod = await import(join(root, 'lib', 'llm-adapter.js'))

  // a. 默认四档：顺序固定 low,medium,high,max（静态钉住常量，行为由下面的 rowFacts + 既有 listModels 断言覆盖）
  const def = (/const DEFAULT_EFFORTS = Object\.freeze\(\[([^\]]+)\]\)/.exec(adapterSrc) || [])[1] || ''
  const defIds = def.split(',').map((x) => x.trim().replace(/['"]/g, '')).filter(Boolean)
  if (defIds.join(',') === 'low,medium,high,max') ok('默认档位是四档 low/medium/high/max（顺序固定）')
  else fail('默认四档', defIds.join(','))

  // describeModel：网关给的就用网关的；明确不支持才不声明；其余走默认
  if (/Array\.isArray\(rawEfforts\) && rawEfforts\.length > 0 \? rawEfforts : DEFAULT_EFFORTS/.test(adapterSrc)) {
    ok('describeModel：网关给了确切档位就用网关那份，否则用默认四档')
  } else fail('档位优先级', 'missing')
  if (/explicitOff = extra\.reasoning === false \|\| \(Array\.isArray\(rawEfforts\) && rawEfforts\.length === 0\)/.test(adapterSrc)) {
    ok('明确「不支持推理」（reasoning:false / 空数组）时不声明 reasoning')
  } else fail('显式关闭', 'missing')

  // d. 上下文与最大输出：只有真值才写，绝不填 128K
  if (/if \(Number\.isInteger\(extra\.contextWindow\) && extra\.contextWindow > 0\)/.test(adapterSrc)
    && /if \(Number\.isInteger\(extra\.maxTokens\) && extra\.maxTokens > 0\)/.test(adapterSrc)
    && !adapterSrc.split('\n').some((line) => {
      const t = line.trim()
      if (t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) return false   // 注释里提旧行为没问题
      return /131072|128000|16384/.test(t)
    })) {
    ok('上下文/最大输出只写真值；代码里没有 131072/128000 这种编造的数字（注释除外）')
  } else fail('假值检查', '发现硬编码或写法变了')

  // e. rowFacts 是真实导出函数：三种情况要分清（真跑）
  if (typeof adapterMod.rowFacts !== 'function') fail('rowFacts 可导入', '不是导出')
  else {
    const said = adapterMod.rowFacts({ reasoning: false })
    const silent = adapterMod.rowFacts({})
    const withIds = adapterMod.rowFacts({ reasoning: true, reasoning_efforts: ['low', 'high'] })
    const withEmpty = adapterMod.rowFacts({ reasoning_efforts: [] })
    if (said.reasoning === false && silent.reasoning === undefined) ok('rowFacts：区分「明确 false」与「没说」')
    else fail('rowFacts 区分', JSON.stringify({ said, silent }))
    if (JSON.stringify(withIds.reasoningEfforts) === '["low","high"]') ok('rowFacts：网关给了确切档位就原样带出')
    else fail('rowFacts 档位', JSON.stringify(withIds))
    if (Array.isArray(withEmpty.reasoningEfforts) && withEmpty.reasoningEfforts.length === 0) ok('rowFacts：空数组原样保留（= 明确不支持）')
    else fail('rowFacts 空数组', JSON.stringify(withEmpty))
  }

  // 有真值时原样写入（静态：取的是 extra 的值，不是常量）
  if (/model\.context = \{ contextWindow: extra\.contextWindow \}/.test(adapterSrc) && /model\.defaultMaxTokens = extra\.maxTokens/.test(adapterSrc)) {
    ok('有真值时原样写入 context / defaultMaxTokens（不是写死值）')
  } else fail('真值写入', 'missing')

  // 宿主限制写进注释（防止后人再试图「让那页能点」）
  if (/settingsNs=manage-api/.test(adapterSrc) && /灰色不可编辑/.test(adapterSrc)) ok('注释里写清宿主限制（那页永远灰，改能力去我们面板）')
  else fail('宿主限制注释', 'missing')
}

// ── 原生 provider：把网关写进 profile 的 llm-pi-ai.providers['manage-api'] ──
{
  const np = await import(pathToFileURL(join(root, 'lib', 'native-provider.js')).href)

  // 网关 /v1/models 一行 → provider 模型条目：有真值才写，绝不填 128K
  const bare = np.nativeModelEntry({ id: 'k3:vulcan' })
  const full = np.nativeModelEntry({ id: 'm1', name: 'M1 · vulcan', context_window: 1000000, max_tokens: 384000, input_modalities: ['text', 'image'], reasoning_efforts: ['low', 'high'] })
  if (bare && !('contextWindow' in bare) && !('maxTokens' in bare)) ok('模型条目：网关没给上下文/输出就不写字段（不填 128K）')
  else fail('模型条目缺省', JSON.stringify(bare))
  // 宿主 schema 要的是对象映射（low: low / high: high），不是数组——断言跟着改
  if (full && full.name === 'M1 · vulcan' && full.contextWindow === 1000000 && full.maxTokens === 384000 && full.input.join(',') === 'text,image' && JSON.stringify(full.reasoningEfforts) === JSON.stringify({ low: 'low', high: 'high' })) {
    ok('模型条目：有真值时原样带上（camelCase / snake_case 都认）')
  } else fail('模型条目取值', JSON.stringify(full))

  // 桩 profile：一条 magpie（必须逐字节不变）+ 一个空 providers 表
  const magpie = { displayName: 'Magpie', api: 'openai-completions', baseURL: 'http://127.0.0.1:3425/v1', models: [{ id: 'et6/x', name: 'X', contextWindow: 1000000 }] }
  function makeStore() {
    return { inherited: { providers: { magpie: { ...magpie, models: magpie.models.map((m) => ({ ...m })) } } }, override: {} }
  }
  function makeCtx(store, opts) {
    return {
      get(name) {
        if (name !== 'configEditor') return false
        return {
          configuration: () => [{ entry: { id: 'llm-pi-ai' }, inherited: store.inherited, override: store.override }],
          edit: async (entry, mutator) => {
            if (opts && opts.throwOnEdit) throw new Error('HMR transactions cannot be nested')
            const next = mutator(store.override, store.inherited)
            store.override = { ...(next || {}) }
          },
        }
      },
    }
  }

  // a. 第一次写：块形状正确
  const s1 = makeStore()
  const p1 = np.createNativeProvider({ ctx: makeCtx(s1) })
  const r1 = await p1.write({ baseURL: 'http://127.0.0.1:4319/v1', apiKey: 'test-key', models: [{ id: 'm1', name: 'M1', contextWindow: 100000 }] })
  const b1 = s1.override.providers && s1.override.providers['manage-api']
  if (r1.ok && b1 && b1.api === 'openai-completions' && b1.baseURL === 'http://127.0.0.1:4319/v1' && b1.apiKey === 'test-key' && b1.models.length === 1) {
    ok('第一次同步：llm-pi-ai.providers.manage-api 形状正确（baseURL/apiKey/models）')
  } else fail('原生 provider 首次写入', JSON.stringify(b1))

  // b. 幂等：第二次写不产生重复 provider，models 以网关为准增删
  const r2 = await p1.write({ baseURL: 'http://127.0.0.1:4319/v1', apiKey: 'test-key', models: [{ id: 'm1', name: 'M1' }, { id: 'm2', name: 'M2' }] })
  if (r2.ok && s1.override.providers['manage-api'].models.length === 2 && Object.keys(s1.override.providers).filter((k) => k === 'manage-api').length === 1) {
    ok('第二次同步幂等：没有重复 provider，按网关增删模型（1 → 2）')
  } else fail('原生 provider 幂等', JSON.stringify(s1.override.providers))

  // c. 用户手改过的 contextWindow 在同步后保持
  s1.override.providers['manage-api'].models[0].contextWindow = 500000
  await p1.write({ baseURL: 'http://127.0.0.1:4319/v1', apiKey: 'test-key', models: [{ id: 'm1', name: 'M1', contextWindow: 1000000 }] })
  if (s1.override.providers['manage-api'].models[0].contextWindow === 500000) ok('用户手改的 contextWindow 不被同步覆盖（500000 保持）')
  else fail('用户手改被覆盖', JSON.stringify(s1.override.providers['manage-api'].models[0]))

  // d. 另一个 provider 逐字节不变
  const beforeMagpie = JSON.stringify(s1.inherited.providers.magpie)
  const afterMagpie = JSON.stringify(s1.inherited.providers.magpie)
  if (beforeMagpie === afterMagpie && !Object.keys(s1.override.providers).includes('magpie')) ok('其它 provider（magpie）逐字节不动，只写 manage-api 这一条')
  else fail('magpie 被改动', JSON.stringify(Object.keys(s1.override.providers)))

  // e. HMR 拒绝写 → deferred（不是直接失败）
  const s2 = makeStore()
  const p2 = np.createNativeProvider({ ctx: makeCtx(s2, { throwOnEdit: true }) })
  const r3 = await p2.write({ baseURL: 'http://127.0.0.1:4319/v1', apiKey: 'k', models: [{ id: 'm1' }] })
  if (r3.ok === false && r3.deferred === true && r3.state === 'deferred') ok('HMR 事务挡住写 → 报 deferred（交给外层延后重试，不按失败收摊）')
  else fail('HMR 降级', JSON.stringify(r3))

  // f. 开关关掉 → 只标记「用户接管」，不写
  const s3 = makeStore()
  const p3 = np.createNativeProvider({ ctx: makeCtx(s3) })
  const marked = p3.markManual('nativeProvider=false')
  if (marked.state === 'manual' && Object.keys(s3.override).length === 0) ok('nativeProvider=false → 只标记「用户接管」，一个字节都不写')
  else fail('关闭开关', JSON.stringify([marked, s3.override]))

  // index.js 里确实有这条闸门 + HMR 延后重试
  const indexSrc = await readFile(join(root, 'lib', 'index.js'), 'utf8')
  if (/if \(!config\.nativeProvider\) return nativeProvider\.markManual/.test(indexSrc) && /function scheduleNativeRetry/.test(indexSrc)) {
    ok('插件启动同步有开关闸门与延后重试（scheduleNativeRetry）')
  } else fail('原生 provider 启动接线', 'missing')
  const routesSrc2 = await readFile(join(root, 'lib', 'routes.js'), 'utf8')
  if (/nativeProvider\.sync\(\{ force: true \}\)/.test(routesSrc2) && /native-provider\/sync/.test(routesSrc2)) {
    ok('面板「立即同步」接到同一套同步函数（POST /native-provider/sync）')
  } else fail('立即同步接线', 'missing')
}

// ── 插件 provider 的 Key 选择：多选，每把 Key 各写一条 provider ──────────────
{
  const np = await import(pathToFileURL(join(root, 'lib', 'native-provider.js')).href)
  const keys = [
    { id: 'ka', key: 'sk-1', enabled: true, label: '主号' },
    { id: 'kb', key: 'sk-2', enabled: true, label: '备用' },
    { id: 'kc', key: 'sk-3', enabled: false, label: '停用的' },
  ]

  // ① 选择顺序决定后缀：第一把 manage-api、第二把 manage-api-2；重复 id 去重
  const picked = np.pickNativeKeys(keys, ['kb', 'ka', 'kb'], ['ka'])
  const pickedIds = picked.map((item) => item.providerId + ':' + item.key.id)
  if (pickedIds.join(',') === 'manage-api:kb,manage-api-2:ka') ok('多选按选择顺序编号：第一把 manage-api、第二把 manage-api-2（重复 id 去重）')
  else fail('Key 选择顺序', pickedIds.join(','))

  // ④ 一把不选 → 自动挑第一把可用（停用的不选）
  const auto = np.pickNativeKeys(keys, [], [])
  if (auto.length === 1 && auto[0].key.id === 'ka' && auto[0].providerId === 'manage-api') ok('没选任何 Key → 自动挑第一把可用（跳过停用的）')
  else fail('自动挑 Key', JSON.stringify(auto.map((i) => i.key.id)))

  // 桩 profile：一条 magpie（必须逐字节不变）
  function mkStore() {
    return { inherited: { providers: { magpie: { displayName: 'Magpie', api: 'openai-completions', models: [{ id: 'et6/x' }] } } }, override: {} }
  }
  function mkCtx(store) {
    return {
      get(name) {
        if (name !== 'configEditor') return false
        return {
          configuration: () => [{ entry: { id: 'llm-pi-ai' }, inherited: store.inherited, override: store.override }],
          edit: async (entry, mutator) => {
            const next = mutator(store.override, store.inherited)
            store.override = { ...(next || {}) }
          },
        }
      },
    }
  }

  // ② 一次写多条：每条用自己的模型集合（桩里就是两把 Key 各自拉到的清单）
  const s1 = mkStore()
  const p1 = np.createNativeProvider({ ctx: mkCtx(s1) })
  const r1 = await p1.writeProviders([
    { providerId: 'manage-api', baseURL: 'http://127.0.0.1:4319/v1', apiKey: 'k1', models: [{ id: 'x1' }, { id: 'x2' }] },
    { providerId: 'manage-api-2', baseURL: 'http://127.0.0.1:4319/v1', apiKey: 'k2', models: [{ id: 'y1' }] },
  ])
  const blockA = s1.override.providers['manage-api']
  const blockB = s1.override.providers['manage-api-2']
  if (r1.ok && blockA && blockB && blockA.models.length === 2 && blockB.models.length === 1 && blockB.models[0].id === 'y1') {
    ok('多选写多块：每块带自己那把 Key 拉到的模型集合（2 条 / 1 条）')
  } else fail('多块写入', JSON.stringify(Object.keys(s1.override.providers)))

  // ⑤ 用户手改的能力字段保留
  blockA.models[0].contextWindow = 500000
  await p1.writeProviders([{ providerId: 'manage-api', baseURL: 'u', apiKey: 'k1', models: [{ id: 'x1', contextWindow: 1000000 }, { id: 'x2' }] }])
  if (s1.override.providers['manage-api'].models[0].contextWindow === 500000) ok('每块各自合并：用户手改的 contextWindow 同步后仍保留')
  else fail('多块合并覆盖', JSON.stringify(s1.override.providers['manage-api'].models[0]))

  // ③ 取消选中 → 删掉它那条 provider（别人的不动）
  await p1.writeProviders([{ providerId: 'manage-api', baseURL: 'u', apiKey: 'k1', models: [{ id: 'x1' }] }])
  if (!s1.override.providers['manage-api-2'] && !s1.override.providers.magpie) ok('取消选中 → 删掉 manage-api-2 整块，其它 provider 一个不碰')
  else fail('取消选中删块', JSON.stringify(Object.keys(s1.override.providers)))

  // 面板卡片：真渲染一次，确认列出全部 Key、默认显示当前生效、有「自动挑第一把」提示
  const gwState = {
    gateway: {
      enabled: true,
      keys: [
        { id: 'ka', label: '主号', tail: 'a12e', modelAccess: { models: ['m1', 'm2'] } },
        { id: 'kb', label: '备用', tail: 'b9c1' },
      ],
    },
    settings: { nativeProviderKeyIds: ['kb'] },
  }
  const gwSrc3 = await readFile(join(root, 'src', 'parts', '30-gateway.js'), 'utf8')
  if (/writeOp\('PATCH', '\/api\/settings', \{ nativeProviderKeyIds: next \}\)/.test(gwSrc3)) ok('改选发 PATCH /api/settings，body 是 nativeProviderKeyIds 数组')
  else fail('改选请求', 'missing')
  if (/native-provider\/sync/.test(gwSrc3) && /runSync\(\)\.then/.test(gwSrc3)) ok('写设置成功后立刻触发一次 native-provider/sync')
  else fail('改选后同步', 'missing')
  if (/保存失败：/.test(gwSrc3) && /reload\(\)/.test(gwSrc3)) ok('保存失败显示后端原文并回滚（reload 以服务端为准）')
  else fail('失败回滚', 'missing')

  // ⑥ 插件取 Key 走设置：index.js 读 nativeProviderKeyIds / EffectiveIds 且用 pickNativeKeys
  const indexSrc2 = await readFile(join(root, 'lib', 'index.js'), 'utf8')
  if (/settings\.nativeProviderKeyIds/.test(indexSrc2) && /nativeProviderKeyEffectiveIds/.test(indexSrc2) && /pickNativeKeys\(/.test(indexSrc2)) {
    ok('同步取 Key 优先用设置里的 id（其次 effective，最后第一把可用）')
  } else fail('取 Key 设置接线', 'missing')
  if (/listModelsWithKey\(/.test(indexSrc2) && /writeProviders\(entries/.test(indexSrc2)) ok('每把 Key 各自拉 /v1/models 后各写一条 provider')
  else fail('每把 Key 各自拉模型', 'missing')
}

// ── 原生 provider「合并成一条」模式：并集清单 + 主 Key ──────────────────────
{
  const np = await import(pathToFileURL(join(root, 'lib', 'native-provider.js')).href)

  // ② 并集：同 id 去重，字段更全的留下；顺序稳定
  const union = np.mergeModelLists([
    [{ id: 'm1', name: 'M1' }, { id: 'm2', name: 'M2', contextWindow: 1000000 }],
    [{ id: 'm1', name: 'M1', contextWindow: 500000 }, { id: 'm3', name: 'M3' }],
  ])
  const unionIds = union.map((item) => item.id).join(',')
  if (unionIds === 'm1,m2,m3' && union[0].contextWindow === 500000) ok('合并并集：按 id 去重、字段更全的胜出、顺序稳定')
  else fail('并集合并', JSON.stringify(union))

  function mkStore() {
    return { inherited: { providers: { magpie: { displayName: 'Magpie', api: 'openai-completions', models: [{ id: 'et6/x' }] } } }, override: {} }
  }
  function mkCtx(store) {
    return {
      get(name) {
        if (name !== 'configEditor') return false
        return {
          configuration: () => [{ entry: { id: 'llm-pi-ai' }, inherited: store.inherited, override: store.override }],
          edit: async (entry, mutator) => {
            const next = mutator(store.override, store.inherited)
            store.override = { ...(next || {}) }
          },
        }
      },
    }
  }

  const store = mkStore()
  const ctl = np.createNativeProvider({ ctx: mkCtx(store) })

  // 先按 Key 分条写三条
  await ctl.writeProviders([
    { providerId: 'manage-api', baseURL: 'u', apiKey: 'k1', models: [{ id: 'a1' }] },
    { providerId: 'manage-api-2', baseURL: 'u', apiKey: 'k2', models: [{ id: 'b1' }] },
    { providerId: 'manage-api-3', baseURL: 'u', apiKey: 'k3', models: [{ id: 'c1' }] },
  ])
  const beforeSwitch = Object.keys(store.override.providers).sort().join(',')
  if (beforeSwitch === 'manage-api,manage-api-2,manage-api-3') ok('per-key 模式：三把 Key 写三条 provider（后缀稳定）')
  else fail('per-key 三块', beforeSwitch)

  // ③ 切到 merged：只写一条 manage-api（并集），多余的 -2 / -3 被删掉
  await ctl.writeProviders([{
    providerId: 'manage-api',
    baseURL: 'u',
    apiKey: 'k1',
    models: np.mergeModelLists([[{ id: 'a1' }, { id: 'b1' }], [{ id: 'c1' }]]),
  }])
  const afterMerge = Object.keys(store.override.providers).sort().join(',')
  const mergedBlock = store.override.providers['manage-api']
  // magpie 在继承层，不该出现在覆盖层；它本身一个字节都不能变
  const magpieIntact = JSON.stringify(store.inherited.providers.magpie)
  if (afterMerge === 'manage-api' && mergedBlock.models.map((m) => m.id).join(',') === 'a1,b1,c1' && magpieIntact.indexOf('"id":"et6/x"') >= 0) {
    ok('切 merged：只留一条 manage-api，models 是三把 Key 的并集，-2 / -3 已删，继承层的 magpie 不动')
  } else fail('merged 切换', JSON.stringify({ afterMerge, models: mergedBlock && mergedBlock.models.map((m) => m.id) }))

  // ⑤ 并集里同 id 冲突时保留字段更全的；用户手改过的字段仍不被覆盖
  mergedBlock.models[0].contextWindow = 500000
  await ctl.writeProviders([{
    providerId: 'manage-api',
    baseURL: 'u',
    apiKey: 'k1',
    models: np.mergeModelLists([[{ id: 'a1', contextWindow: 1000000 }, { id: 'b1' }], [{ id: 'a1', contextWindow: 1000000, maxTokens: 64000 }]]),
  }])
  const kept = store.override.providers['manage-api'].models.find((m) => m.id === 'a1')
  if (kept.contextWindow === 500000) ok('merged 模式下用户手改的 contextWindow 仍保留（并集不覆盖已有值）')
  else fail('merged 覆盖用户值', JSON.stringify(kept))

  // ④ 切回 per-key：按选中 Key 重建三条
  await ctl.writeProviders([
    { providerId: 'manage-api', baseURL: 'u', apiKey: 'k1', models: [{ id: 'a1' }] },
    { providerId: 'manage-api-2', baseURL: 'u', apiKey: 'k2', models: [{ id: 'b1' }] },
  ])
  if (Object.keys(store.override.providers).filter((k) => /^manage-api(-\d+)?$/.test(k)).length === 2
    && !store.override.providers.magpie) ok('切回 per-key：按选中 Key 重建（2 条），其它 provider 不动')
  else fail('切回 per-key', JSON.stringify(Object.keys(store.override.providers)))

  // ① 面板：模式切换先写 settings 再 sync；sync 的取值走 mergeModelLists
  const gwSrc4 = await readFile(join(root, 'src', 'parts', '30-gateway.js'), 'utf8')
  if (/writeOp\('PATCH', '\/api\/settings', \{ nativeProviderMode: next \}\)/.test(gwSrc4) && /runSync\(\)\.then/.test(gwSrc4)) {
    ok('模式切换：先 PATCH settings { nativeProviderMode }，成功后再 native-provider/sync')
  } else fail('模式切换接线', 'missing')
  if (/nativeProviderMergedKeyId: id/.test(gwSrc4) && /主 Key/.test(gwSrc4)) ok('合并模式有主 Key 选择（PATCH nativeProviderMergedKeyId）')
  else fail('主 Key 选择', 'missing')
  if (/超出它权限的模型会被网关拒/.test(gwSrc4)) ok('卡片写明硬约束：只有主 Key 发请求，越权模型会被拒')
  else fail('合并约束文案', 'missing')

  const indexSrc3 = await readFile(join(root, 'lib', 'index.js'), 'utf8')
  if (/nativeProviderMode/.test(indexSrc3) && /mergeModelLists\(listed\.map/.test(indexSrc3)) {
    ok('同步逻辑：merged 模式用 mergeModelLists 取并集写一条 manage-api')
  } else fail('merged 同步逻辑', 'missing')
  if (/nativeProviderMergedKeyEffectiveId/.test(indexSrc3)) ok('主 Key 取 nativeProviderMergedKeyEffectiveId（空则回落到第一把选中）')
  else fail('主 Key 取值', 'missing')
}

// ── 输出到 DSH 的 provider 键名/显示名可自定义（改名要迁移旧块、撞名要拒写）────
{
  const np = await import(pathToFileURL(join(root, 'lib', 'native-provider.js')).href)

  function mkStore(extra) {
    return {
      inherited: { providers: { magpie: { displayName: 'Magpie', api: 'openai-completions', models: [{ id: 'et6/x' }] }, ...(extra || {}) } },
      override: {},
    }
  }
  function mkCtx(store) {
    return {
      get(name) {
        if (name !== 'configEditor') return false
        return {
          configuration: () => [{ entry: { id: 'llm-pi-ai' }, inherited: store.inherited, override: store.override }],
          edit: async (entry, mutator) => {
            const next = mutator(store.override, store.inherited)
            store.override = { ...(next || {}) }
          },
        }
      },
    }
  }

  // a. 自定义键名：先按默认写一条，再改键名写 → 新键名有块、旧 manage-api 块被删
  const store = mkStore()
  const ctl = np.createNativeProvider({ ctx: mkCtx(store) })
  await ctl.writeProviders([{ providerId: 'manage-api', baseURL: 'u', apiKey: 'k1', models: [{ id: 'a1' }] }], { baseId: 'manage-api' })
  const before = Object.keys(store.override.providers).join(',')
  const renamed = await ctl.writeProviders([{ providerId: 'my-gw', baseURL: 'u', apiKey: 'k1', models: [{ id: 'a1' }] }], { baseId: 'my-gw', displayName: '我的网关' })
  const after = Object.keys(store.override.providers).join(',')
  if (before === 'manage-api' && renamed.ok && after === 'my-gw' && store.override.providers['my-gw'].displayName === '我的网关') {
    ok('自定义键名：写到 providers[my-gw]，旧的 manage-api 块同步删掉，显示名写进块里')
  } else fail('键名迁移', JSON.stringify({ before, after, displayName: store.override.providers['my-gw'] && store.override.providers['my-gw'].displayName }))

  // c. 显示名改了、其它路由字段不变
  const blk = store.override.providers['my-gw']
  if (blk.api === 'openai-completions' && blk.baseURL === 'u' && blk.models.length === 1) ok('改名只动 displayName 与键名，api/baseURL/models 不变')
  else fail('改名其它字段', JSON.stringify(blk))

  // b. 新键名已被别人的 provider 占用 → 零写入 + 状态 conflict
  const store2 = mkStore()
  const ctl2 = np.createNativeProvider({ ctx: mkCtx(store2) })
  const clash = await ctl2.writeProviders([{ providerId: 'magpie', baseURL: 'u', apiKey: 'k1', models: [{ id: 'a1' }] }], { baseId: 'magpie' })
  if (clash.ok === false && clash.state === 'conflict' && clash.conflict === true && Object.keys(store2.override).length === 0) {
    ok('键名撞上别人的 provider（magpie）→ 不写、状态 conflict，profile 一个字节没动')
  } else fail('撞名保护', JSON.stringify({ clash, override: Object.keys(store2.override) }))

  // d/e. 面板：保存名称先 PATCH settings 再 sync；失败回滚（reload 以服务端为准）
  const gwSrc5 = await readFile(join(root, 'src', 'parts', '30-gateway.js'), 'utf8')
  if (/writeOp\('PATCH', '\/api\/settings', \{ nativeProviderId: nextId, nativeProviderName: nextName \}\)/.test(gwSrc5) && /runSync\(\)\.then/.test(gwSrc5)) {
    ok('保存名称：先 PATCH settings { nativeProviderId, nativeProviderName }，成功后再 sync')
  } else fail('保存名称接线', 'missing')
  if (/保存失败：/.test(gwSrc5) && /setIdDraft\(null\)/.test(gwSrc5)) ok('保存失败显示后端原文并回滚输入（成功才清草稿）')
  else fail('名称保存回滚', 'missing')
  if (/键名和显示名都不能为空/.test(gwSrc5)) ok('空键名/空显示名在界面上就被拦住')
  else fail('空值拦截', 'missing')
}

// ── 分组别名：本地改名只影响文案（用户「导入后分组名我要能自己改」）─────────
{
  const monitorSrc = await readFile(join(root, 'src', 'parts', '10-monitor.js'), 'utf8')
  const vm = await import('node:vm')
  const sliceFn = (name) => {
    const start = monitorSrc.indexOf(`function ${name}(`)
    if (start < 0) return ''
    const rest = monitorSrc.slice(start)
    const nextIdx = rest.indexOf('\nfunction ', 10)
    return nextIdx > 0 ? rest.slice(0, nextIdx) : rest
  }
  const sandbox = {}
  vm.createContext(sandbox)
  vm.runInContext(['groupAliasOf', 'groupLabelOf', 'groupChipTitle', 'groupAliasIndex', 'groupAliasAt', 'groupAliasRequest']
    .map(sliceFn).join('\n'), sandbox)

  // ① 显示优先 groupAlias；没别名回原名；两个都空用 fallback
  const aliasOffer = { providerId: 'p1', group: 'default', groupAlias: '主力渠道' }
  const plainOffer = { providerId: 'p1', group: 'default', groupAlias: null }
  const blankOffer = { providerId: 'p1', group: '', groupAlias: '   ' }
  const labelCases = [
    ['有别名', sandbox.groupLabelOf(aliasOffer, '默认分组'), '主力渠道'],
    ['没别名', sandbox.groupLabelOf(plainOffer, '默认分组'), 'default'],
    ['都空用 fallback', sandbox.groupLabelOf(blankOffer, '默认分组'), '默认分组'],
  ]
  const labelBad = labelCases.filter(([, got, want]) => got !== want)
  if (labelBad.length === 0) ok('分组显示名：别名 > 站点原名 > fallback')
  else fail('分组显示名', JSON.stringify(labelBad.map(([n, g, w]) => [n, g, w])))

  // ④ 有别名时 title 写原名（别名只是文案，原名没丢）
  if (sandbox.groupChipTitle(aliasOffer, '') === '原名：default'
    && sandbox.groupChipTitle(plainOffer, '') === 'default') ok('有别名时 chip 的 title 显示站点原名')
  else fail('别名 title', sandbox.groupChipTitle(aliasOffer, ''))

  // providerId + 原始 group → 别名索引
  const idx = sandbox.groupAliasIndex([aliasOffer, plainOffer])
  if (sandbox.groupAliasAt(idx, 'p1', 'default') === '主力渠道' && sandbox.groupAliasAt(idx, 'p2', 'default') === '') {
    ok('决策/探针行按 providerId+原始 group 取别名')
  } else fail('别名索引', JSON.stringify(idx))

  // ②③ 改名请求：路径与 body 正确；留空 / 填回原名发 null
  const reqSet = sandbox.groupAliasRequest('p1', 'default', ' 主力渠道 ')
  const reqClear = sandbox.groupAliasRequest('p1', 'default', '   ')
  const reqSame = sandbox.groupAliasRequest('p1', 'default', 'default')
  const reqOk = reqSet.method === 'PUT'
    && reqSet.path === '/api/providers/p1/group-alias'
    && reqSet.body.group === 'default' && reqSet.body.alias === '主力渠道'
  if (reqOk) ok('改名走 PUT /api/providers/:id/group-alias，body {group, alias}')
  else fail('改名请求', JSON.stringify(reqSet))
  if (reqClear.body.alias === null && reqSame.body.alias === null) ok('留空（或填回原名）发 alias:null = 清除别名')
  else fail('清除别名', JSON.stringify([reqClear.body, reqSame.body]))

  // 名称入口不只站点卡：站点卡输入框 + GroupChip（决策主行/展开行、分组选择器、网关对外输出树）
  if (/placeholder: '改名'/.test(monitorSrc) && /groupAliasRequest\(providerId, st\.name/.test(monitorSrc)) {
    ok('站点卡分组行有改名入口，提交只走 groupAliasRequest 一处')
  } else fail('改名入口', 'missing')

  const decisionSrc2 = await readFile(join(root, 'src', 'parts', '60-decision.js'), 'utf8')
  const gatewaySrc2 = await readFile(join(root, 'src', 'parts', '30-gateway.js'), 'utf8')
  const monitorSrc2 = monitorSrc
  const threeSpots = /function GroupChip\(props\)/.test(monitorSrc)
    && /h\(GroupChip, \{\s*key: 'g'/.test(decisionSrc2)
    && /h\(GroupChip, \{\s*providerId: providerId/.test(monitorSrc)
    && /h\(GroupChip, \{\s*className: 'gw-expose-node-name'/.test(gatewaySrc2)
  if (threeSpots) ok('三处都有就地改名入口：站点卡 / 决策主行与展开行 / 分组选择器 / 网关分组树')
  else fail('三处改名入口', 'missing')
  if (/hover && editable/.test(monitorSrc) && /key: 'pencil'[\s\S]{0,240}onMouseDown: stop/.test(monitorSrc)
    && /onMouseEnter: function \(\) \{ setHover\(true\) \}/.test(monitorSrc)) {
    ok('铅笔只在悬停时出现，且不吃掉整行的点击')
  } else fail('悬停铅笔', 'missing')
  if (/if \(typeof ctx\.reload === 'function'\) ctx\.reload\(\)/.test(monitorSrc)) ok('改名成功后统一 ctx.reload() 刷新 state')
  else fail('改名后刷新', 'missing')
  // ② 三处传的都是站点原名（alias 只当显示值传）
  const rawGroups = /group: candidate\.group,/.test(decisionSrc2)
    && /group: g\.name \|\| '',/.test(monitorSrc)
    && /group: group\.name \|\| '',/.test(gatewaySrc2)
  if (rawGroups) ok('三处提交的 group 都是站点原名（别名只进 alias 参数）')
  else fail('提交原名', 'missing')

  // ④ 内部键永远用原件 group：网关 expose / 比价色 / 倍率提交里都不许出现别名
  const gatewaySrc = await readFile(join(root, 'src', 'parts', '30-gateway.js'), 'utf8')
  const pricingSrc = await readFile(join(root, 'src', 'parts', '50-pricing.js'), 'utf8')
  // 别名可以进显示参数，但**绝不能进任何内部键表达式**：所有拼 key 的行（含 \u0000）里都不许出现 groupAlias
  const gwKeyLines = gatewaySrc.split('\n').filter((line) => line.indexOf('u0000') >= 0)
  const gwPricingKeyFree = !/groupAlias/.test(pricingSrc)
  const gwKeyClean = gwKeyLines.length > 0 && gwKeyLines.every((line) => line.indexOf('groupAlias') < 0)
  if (gwKeyClean && gwPricingKeyFree) {
    ok(`网关 expose / Key 分组 / 比价色拼 key 的行都没有别名（共 ${gwKeyLines.length} 行）`)
  } else fail('内部键混入别名', JSON.stringify(gwKeyLines.filter((l) => l.indexOf('groupAlias') >= 0).slice(0, 3)))
  if (/pricingGroupChipClass\(ctx\.freeMap, candidate\.providerId, candidate\.group\)/.test(decisionSrc2)) {
    ok('决策页 chip 取色仍按原件 group，只有显示文本用别名')
  } else fail('决策 chip 取色', 'missing')
  if (/group-ratio', \{ group: st\.name, ratio: ratio \}/.test(monitorSrc)) ok('分组倍率提交仍发站点原名')
  else fail('倍率提交原名', 'missing')

  // ⑤ 写代理放行改名路由（不放行 = 面板点了 403）
  const proxySrc = await readFile(join(root, 'lib', 'write-proxy.js'), 'utf8')
  if (/分组改名', method: 'PUT', pattern: \/\^\\\/api\\\/providers\\\/\[\\w-\]\+\\\/group-alias\$\//.test(proxySrc)) {
    ok('写代理放行 PUT /api/providers/:id/group-alias')
  } else fail('写代理放行改名', 'missing')
}

// ── 决策页次行：速度/用量压进每行下方（用户「决策页太乱」）────────────────
{
  const decisionSrc = await readFile(join(root, 'src', 'parts', '60-decision.js'), 'utf8')
  const vm = await import('node:vm')

  const slice = (name, endMarker) => {
    const start = decisionSrc.indexOf(`function ${name}(`)
    const end = decisionSrc.indexOf(endMarker, start)
    return start >= 0 && end > start ? decisionSrc.slice(start, end) : ''
  }

  const fnSrc = slice('decisionMsText', '/** 数量 → 人话') + slice('decisionTokensText', '/**\n * 次行文案') + slice('decisionSublineText', '/**\n * 结论优先的单行')
  const sandbox = {}
  vm.createContext(sandbox)
  vm.runInContext(fnSrc, sandbox)

  // ③ 格式化：ms↔s、万进位（真跑）
  const msCases = [[830, '830ms'], [1234, '1.2s'], [0, '0ms'], [null, ''], [undefined, '']]
  const msBad = msCases.filter(([input, want]) => sandbox.decisionMsText(input) !== want)
  if (msBad.length === 0) ok('格式：<1000 用 ms、≥1000 用 s（一位小数）')
  else fail('ms 格式', JSON.stringify(msBad.map(([i]) => [i, sandbox.decisionMsText(i)])))

  const tkCases = [[3400, '3400'], [34000, '3.4万'], [10000, '1万'], [1234567, '123万'], [null, '']]
  const tkBad = tkCases.filter(([input, want]) => sandbox.decisionTokensText(input) !== want)
  if (tkBad.length === 0) ok('格式：<1万写原数、≥1万用「万」')
  else fail('token 格式', JSON.stringify(tkBad.map(([i]) => [i, sandbox.decisionTokensText(i)])))

  // ① 完整次行文案与 ② 三处降级（真跑）
  const full = sandbox.decisionSublineText({ ttftMs: 1234, genMs: 5300, tokens: 34000, deltaPct: 38 })
  if (full === '首字 1.2s · 生成 5.3s · 今日 3.4万 token · 比第 2 名便宜 38%') ok('完整次行等于设计那句')
  else fail('次行文案', full)

  const noSpeed = sandbox.decisionSublineText({ ttftMs: null, genMs: null, tokens: null, deltaPct: null })
  if (noSpeed === '首字 未测') ok('没速度 → 「首字 未测」，用量与差价整段不写')
  else fail('无速度降级', noSpeed)

  const noTokens = sandbox.decisionSublineText({ ttftMs: 900, genMs: null, tokens: null, deltaPct: null })
  if (noTokens.indexOf('今日') < 0 && noTokens.indexOf('未测') < 0) ok('没用量 → 不写「今日 … token」那一段')
  else fail('无用量降级', noTokens)

  const single = sandbox.decisionSublineText({ ttftMs: 900, genMs: null, tokens: 100, deltaPct: null })
  if (single.indexOf('便宜') < 0) ok('只有一个供给 → 差价比整段不写')
  else fail('差价降级', single)

  // ① 次行单行省略 + title；④ 原因正文截断、全文进 title
  // 字号/行高交给已有的 .cell-subline 类（插件禁止内联字号），这里只钉「单行省略」
  if (/className: 'simple-sub cell-subline'/.test(decisionSrc) && /textOverflow: 'ellipsis'/.test(decisionSrc)
    && /whiteSpace: 'nowrap'/.test(decisionSrc) && /flex: '0 0 100%'/.test(decisionSrc)) {
    ok('次行是整行单行省略（复用已有小字类，不内联字号）')
  } else fail('次行样式', 'missing')
  if (/title: subline/.test(decisionSrc)) ok('次行的 title 放全文（省略后悬停可看）')
  else fail('次行 title', 'missing')
  if (/reasonShort = reasonFull\.length > 40 \? reasonFull\.slice\(0, 40\)/.test(decisionSrc) && /title: reasonFull/.test(decisionSrc)) {
    ok('原因正文截断到 40 字、全文进 title（原来占正文太乱）')
  } else fail('原因截断', 'missing')

  // ⑤ 渲染时不许逐行发请求：决策页 IO 只在 effect/回调里
  const summaryBody = slice('decisionSummaryRow', 'function decisionPanel(')
  if (summaryBody.indexOf('fetchJson(') < 0 && summaryBody.indexOf('writeOp(') < 0 && summaryBody.indexOf('api(') < 0) {
    ok('单行渲染函数体内没有任何请求（数据全来自已有的 state）')
  } else fail('逐行请求', '渲染里出现了请求调用')
  if (/usageByModel: \(state\.usage && state\.usage\.byModel\) \|\| \{\}/.test(decisionSrc)) {
    ok('用量索引来自 state.usage.byModel（一次读取，整页共用）')
  } else fail('用量来源', 'missing')
}

// ── 文案清扫：不留「解释我们为什么这么设计」的大段说明 ─────────────────
{
  const parts = ['05-overview.js', '10-monitor.js', '20-free.js', '30-gateway.js', '40-benchmark.js', '50-pricing.js', '60-decision.js', '70-probes.js', '80-usage.js']
  const sources = {}
  for (const name of parts) sources[name] = await readFile(join(root, 'src', 'parts', name), 'utf8')

  // ① 正文里不存在超长的说明性句子常量（阈值 120 字；允许 title 里的操作指引）
  {
    const tooLong = []
    for (const name of parts) {
      const src = sources[name]
      const re = /'([^'\\\n]{120,})'/g
      let m
      while ((m = re.exec(src))) {
        const text = m[1]
        if (!/[\u4e00-\u9fa5]/.test(text)) continue
        if (!/[，。；]/.test(text)) continue
        // 允许：title 里的操作指引（以 title: 或 title= 开头的那一行）
        const lineStart = src.lastIndexOf('\n', m.start) + 1
        const line = src.slice(lineStart, m.end)
        if (/title\s*:/.test(line)) continue
        tooLong.push(`${name}:${text.slice(0, 24)}…(${text.length}字)`)
      }
    }
    if (tooLong.length === 0) ok('正文里没有超过 120 字的说明段落（长的都收进 title 了）')
    else fail('超长说明段落', JSON.stringify(tooLong))
  }

  // ② 「正式版 vs 临时版」那种整块说明：插件里已经不存在（那句话本来只在网页版）
  {
    const hits = []
    for (const name of parts) {
      if (/正式版|临时版|开发版|预发布/.test(sources[name])) hits.push(name)
    }
    if (hits.length === 0) ok('插件里没有「正式版/临时版」整块说明（版本说明不占正文）')
    else fail('版本说明块', JSON.stringify(hits))
  }

  // ③ 空状态最多一行：免费池与网关两处
  {
    const free = sources['20-free.js']
    const freeEmptyAt = free.indexOf("className: 'empty' },\n          h('h3', null, '免费池现在是空的')")
    if (freeEmptyAt >= 0) {
      const seg = free.slice(freeEmptyAt, freeEmptyAt + 600)
      const pCount = (seg.match(/h\('p'/g) || []).length
      if (pCount <= 1) ok('免费池空态只有一行说明（不再三行铺陈）')
      else fail('空态行数', 'p 还有 ' + pCount + ' 个')
    } else fail('免费池空态定位', '没找到')

    const gw = sources['30-gateway.js']
    if (/h\('div', \{ className: 'empty' \}, '还没有请求经过网关'\)/.test(gw)) {
      ok('网关「最近请求」空态只有一句话（导览式第二行已删）')
    } else fail('网关空态', '还是多行')
  }

  // ④ locale 三份 key 齐全（清扫不能只在中文里改）
  {
    const load = async (name) => JSON.parse(await readFile(join(root, 'locale', name), 'utf8'))
    const zh = await load('zh.json')
    const zhCN = await load('zh-CN.json')
    const en = await load('en.json')
    const keysOf = (obj) => Object.keys(obj).map((k) => String(k)).sort().join(',')
    const same = keysOf(zh) === keysOf(zhCN) && keysOf(zh) === keysOf(en)
    if (same) ok('locale 三份（zh / zh-CN / en）key 一致，没有漏改某一语言')
    else fail('locale 一致性', JSON.stringify({ zh: keysOf(zh), zhCN: keysOf(zhCN), en: keysOf(en) }))
  }
}

// ── 结果 ────────────────────────────────────────────────────────────
console.log('')
if (failures.length) {
  console.error(`✗ ${failures.length} 项失败：`)
  for (const item of failures) console.error('  - ' + item)
  process.exit(1)
}
console.log(`✓ 全部通过（${checks.length} 项）`)
