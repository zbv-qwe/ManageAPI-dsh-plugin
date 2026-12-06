/**
 * 新用户模拟：只有插件包（含 runtime/），没有主仓、没有已在跑的 daemon。
 * 1) resolveRuntimeDir 必须指到内嵌 runtime
 * 2) daemon 自动拉起 → /api/health 200
 * 3) 再起一次 → attach，不重复 spawn
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const plugin = fileURLToPath(new URL('..', import.meta.url))
const user = mkdtempSync(join(tmpdir(), 'mm-newuser-'))
const pkg = join(user, 'dsh-manage-api')
mkdirSync(pkg, { recursive: true })
for (const part of ['lib', 'runtime', 'locale', 'cordis.patch.yml', 'package.json', 'icon.svg']) {
  const src = join(plugin, part)
  if (existsSync(src)) cpSync(src, join(pkg, part), { recursive: true })
}
console.log('新用户目录:', pkg)

const runtime = await import(join(pkg, 'lib', 'runtime.js'))
const resolved = runtime.resolveRuntimeDir('')
console.log('resolveRuntimeDir →', resolved.source, '|', resolved.dir)
if (resolved.source !== 'embedded') { console.error('✗ 没有优先用内嵌 runtime'); process.exit(1) }

process.env.MANAGE_API_HOME = join(user, 'data')
const { createDaemonManager } = await import(join(pkg, 'lib', 'daemon.js'))
const manager = createDaemonManager({
  port: 4488,
  autoStart: true,
  runtimeDir: resolved.dir,
  runtimeSource: resolved.source,
  waitMs: 10000,
  log: () => {},
})
const first = await manager.start()
console.log('第一次 start →', JSON.stringify({ mode: first.mode, error: first.lastError || '' }))

const res = await fetch('http://127.0.0.1:4488/api/health')
console.log('/api/health →', res.status)
const health = await res.json().catch(() => ({}))
console.log('health.version:', health.version || health.buildVersion || '(none)')

const models = await fetch('http://127.0.0.1:4488/api/state').then((r) => r.json()).catch(() => ({}))
console.log('/api/state providers:', (models.providers || []).length)

// 第二次：daemon 已经在跑，必须 attach 而不是再 spawn 一个
const manager2 = createDaemonManager({
  port: 4488, autoStart: true, runtimeDir: resolved.dir, runtimeSource: resolved.source, waitMs: 5000, log: () => {},
})
const second = await manager2.start()
console.log('第二次 start →', JSON.stringify({ mode: second.mode, error: second.lastError || '' }))

const web = await fetch('http://127.0.0.1:4488/')
console.log('面板 / →', web.status)

await manager2.dispose().catch(() => {})
await manager.dispose().catch(() => {})
console.log('DONE')
rmSync(user, { recursive: true, force: true })
