/**
 * 把主仓运行时打进插件包：`runtime/`。
 *
 * ## 为什么要内嵌
 *
 * 插件只是前端，功能全在 `manage-api` 后端。npm 上那份 `manage-api@0.3.0` 是旧版，
 * profile 里也常常解析不到——于是「只装插件」等于没有后端。把 `core/` + `daemon/` +
 * `web/` 一起打进 `runtime/`，插件就自带全功能后端：已有 daemon 就 attach，没有就拉起。
 *
 * ## 只拷代码
 *
 * 白名单式拷贝（core / daemon / web），**绝不**带上 `~/.manage-api` 数据、`node_modules`、
 * 测试目录或任何密钥。打完写 `runtime/VERSION`，记录主仓 commit 与版本，避免「插件新、后端旧」。
 *
 * 用法：
 *   node scripts/pack-runtime.mjs                 # 从 ../ManageAPI 拷
 *   RUNTIME_SRC=/path/to/ManageAPI node scripts/pack-runtime.mjs
 */

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = resolve(process.env.RUNTIME_SRC || join(pluginRoot, '..', 'ManageAPI'))
const target = join(pluginRoot, 'runtime')

const COPY_DIRS = ['core', 'daemon', 'web']
/** 这些永远不进包：数据、依赖、测试、备份。 */
const SKIP = new Set(['node_modules', '.git', 'test', 'tests', 'backups', 'reports', 'runs', 'manage-api-backups', '.cache'])

const sourceHasStore =
  existsSync(join(source, 'core', 'store', 'store.js')) || existsSync(join(source, 'core', 'store.js'))
if (!existsSync(join(source, 'daemon', 'index.js')) || !sourceHasStore) {
  console.error(`✗ 源目录不像 ManageAPI 运行时：${source}`)
  console.error('  需要同时存在 daemon/index.js 与 core/store/store.js；可用 RUNTIME_SRC 指定。')
  process.exit(1)
}

rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })

let files = 0
let bytes = 0
function copyTree(from, to) {
  for (const name of readdirSync(from).sort()) {
    if (SKIP.has(name)) continue
    const src = join(from, name)
    const dst = join(to, name)
    const stat = statSync(src)
    if (stat.isDirectory()) {
      mkdirSync(dst, { recursive: true })
      copyTree(src, dst)
    } else {
      cpSync(src, dst)
      files += 1
      bytes += stat.size
    }
  }
}

for (const dir of COPY_DIRS) {
  const src = join(source, dir)
  if (!existsSync(src)) {
    console.error(`✗ 源目录缺少 ${dir}/：${src}`)
    process.exit(1)
  }
  mkdirSync(join(target, dir), { recursive: true })
  copyTree(src, join(target, dir))
}

const git = (args) => {
  try {
    return execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}
let pluginVersion = '0.0.0'
try {
  pluginVersion = JSON.parse(readFileSync(join(pluginRoot, 'package.json'), 'utf8')).version || pluginVersion
} catch { /* 版本读不到不影响打包 */ }

// runtime 自己的 package.json：带上 type=module，别让 Node 把 .js 当 CommonJS
writeFileSync(join(target, 'package.json'), JSON.stringify({
  name: 'manage-api-runtime',
  private: true,
  version: pluginVersion,
  type: 'module',
}, null, 2) + '\n')

const manifest = {
  pluginVersion,
  commit: git(['rev-parse', '--short', 'HEAD']),
  branch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
  dirty: git(['status', '--porcelain']) !== '',
  packedAt: new Date().toISOString(),
  files,
}
writeFileSync(join(target, 'VERSION'), JSON.stringify(manifest, null, 2) + '\n')

const mb = (n) => `${(n / 1024 / 1024).toFixed(1)}MB`
console.log(`✓ 已打包 runtime → ${target}`)
console.log(`  ${files} 个文件，${mb(bytes)}（不含 VERSION/package.json）`)
console.log(`  来源 ${source} @ ${manifest.commit || '?'}（${manifest.branch || '?'}${manifest.dirty ? '，有未提交改动' : ''}），插件版本 ${pluginVersion}`)
