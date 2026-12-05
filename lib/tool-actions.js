/**
 * 工具的「语义动作」→ daemon (method, path) 映射。
 *
 * ## 为什么需要这一层
 *
 * 模型调用工具时说「把网关关掉」比说「对 /api/gateway 发 PATCH 带 {enabled:false}」
 * 更不容易错。ManageAPI 那条支线的 5 个管理工具用的就是 `gateway.toggle`
 * 这类动作名，保留它们能让工具描述与模型的理解都不变。
 *
 * ## 为什么这不是第二套白名单
 *
 * **白名单只有 lib/write-proxy.js 的 WRITE_RULES 一份**。本文件只是「动作别名 →
 * 已经存在的白名单条目」的索引：
 *   - 每条映射都必须命中 WRITE_RULES（`verifyActionMap()` 在 apply 时逐条校验，
 *     任何一条对不上就让插件启动失败，不静默降级）；
 *   - 白名单删掉某条，这里对应的动作立刻变成 startup 失败，逼你一起改；
 *   - 映射不出来的动作不写进表里，另在 ACTION_UNAVAILABLE 里显式说明原因。
 *     这类分两种：白名单**没有**该路径（真缺能力），和白名单**有**但工具层
 *     刻意不开放（网关 Key 增删轮换——凭据操作只由人做）。两种都要说清。
 *
 * ## 参数与路径
 *
 * path 里的 id 只接受 `[\w-]+`（与 daemon 路由的正则一致）：参数来自模型，
 * 绝不能让 `../` 之类的东西进到 path。
 */

import { WRITE_RULES } from './write-proxy.js'

const ID_RE = /^[\w-]+$/

/**
 * 语义动作 → 请求形状。
 * path(params) 在参数不合法时返回 null（调用方据此回 400，不发请求）。
 */
export const ACTION_MAP = Object.freeze({
  // 网关开关：低危，fork 已授权（PATCH /api/gateway）
  'gateway.toggle': {
    method: 'PATCH',
    path: () => '/api/gateway',
    describe: '网关总开关',
  },
  // 触发探针：会产生真实上游请求，工具侧要求 confirm:true
  'probes.run': {
    method: 'POST',
    path: () => '/api/probes/run',
    describe: '跑一轮探针',
  },
  // 改站点（手填单价等）
  'provider.update': {
    method: 'PATCH',
    path: (params = {}) => (ID_RE.test(String(params.id || '')) ? `/api/providers/${params.id}` : null),
    describe: '修改站点',
  },
  // 改设置（忽略名单等）
  'settings.patch': {
    method: 'PATCH',
    path: () => '/api/settings',
    describe: '修改设置',
  },
  // 基准价：价格数据、可逆、不涉密，白名单已开放（daemon 的 PUT 从 body 取 modelKey）
  'benchmark.upsert': {
    method: 'PUT',
    path: () => '/api/benchmarks',
    describe: '写基准价',
  },
  // 删除走路径参数，key 里可能有点号，编码后仍需匹配 [^/]+
  'benchmark.delete': {
    method: 'DELETE',
    path: (params = {}) => {
      const key = String(params.key || '')
      if (!key) return null
      return `/api/benchmarks/${encodeURIComponent(key)}`
    },
    describe: '删基准价',
  },
})

/**
 * 映射不出来、且**是刻意**不授权的动作。
 *
 * 这两类在 fork 的既有决策里就是不开的（白名单注释写明「Key 的增删轮换仍不开放」），
 * 所以工具回 unavailable，理由直接告诉模型该去哪做——而不是假装成功或静默降级。
 */
export const ACTION_UNAVAILABLE = Object.freeze({
  // 网关 Key：白名单里有（面板 UI 手点可以走），但**工具层刻意不开放**。
  // 凭据的增删轮换不该由模型代劳——这是策略，不是缺能力。
  'gatewayKey.create': '网关 Key 只能由人在插件面板或 ManageAPI 网页版操作；工具层刻意不开放（凭据操作不交给模型）',
  'gatewayKey.update': '网关 Key 只能由人在插件面板或 ManageAPI 网页版操作；工具层刻意不开放（凭据操作不交给模型）',
  'gatewayKey.delete': '网关 Key 只能由人在插件面板或 ManageAPI 网页版操作；工具层刻意不开放（凭据操作不交给模型）',
  'gatewayKey.rotate': '网关 Key 只能由人在插件面板或 ManageAPI 网页版操作；工具层刻意不开放（凭据操作不交给模型）',
})

/** 该动作是否被本插件支持（映射到白名单，或已在不可用清单里声明原因）。 */
export function knownAction(action) {
  return Object.prototype.hasOwnProperty.call(ACTION_MAP, action)
    || Object.prototype.hasOwnProperty.call(ACTION_UNAVAILABLE, action)
}

/**
 * 解析一个动作：返回 { ok:true, method, path, describe } 或 { ok:false, reason, status }。
 * 不在表里的动作一律拒绝（默认拒绝，与白名单同一条原则）。
 */
export function resolveAction(action, params = {}) {
  const key = String(action || '')
  if (Object.prototype.hasOwnProperty.call(ACTION_UNAVAILABLE, key)) {
    return { ok: false, status: 'unavailable', action: key, reason: ACTION_UNAVAILABLE[key] }
  }
  const entry = ACTION_MAP[key]
  if (!entry) {
    return {
      ok: false,
      status: 'unavailable',
      action: key,
      reason: `未知动作 "${key}"（默认拒绝，未发请求）`,
    }
  }
  const path = entry.path(params)
  if (!path) {
    return { ok: false, status: 400, action: key, reason: `动作 ${key} 的参数不合法（id 必须匹配 [\\w-]+）` }
  }
  return { ok: true, action: key, method: entry.method, path, describe: entry.describe }
}

/**
 * 加载时自检：映射表每一条都必须命中 WRITE_RULES。
 *
 * 返回 { ok, problems, checked }。problems 非空时调用方应当让 apply 直接失败
 * ——白名单与映射表漂移就是两套口径，那正是要避免的事。
 */
export function verifyActionEntries(entries) {
  const problems = []
  let checked = 0
  for (const [action, entry] of Object.entries(entries || {})) {
    checked += 1
    // 用占位 id 造一条样例 path，验证正则与 method 都在白名单里
    // 占位参数给齐 id 与 key：不同动作用不同的路径参数名
    const sample = typeof entry.path === 'function' ? entry.path({ id: 'x', key: 'x' }) : null
    if (!sample) {
      problems.push(`${action}: path() 对合法占位参数返回了 null`)
      continue
    }
    const rule = WRITE_RULES.find((r) => r.method === entry.method && r.pattern.test(sample))
    if (!rule) problems.push(`${action}: ${entry.method} ${sample} 不在 WRITE_RULES 白名单里`)
  }
  return { ok: problems.length === 0, problems, checked }
}

/** 对真实的映射表做同一条校验（apply 时调用，失败即启动失败）。 */
export function verifyActionMap() {
  return verifyActionEntries(ACTION_MAP)
}
