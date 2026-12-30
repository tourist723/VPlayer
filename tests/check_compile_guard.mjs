// 编译结构守卫：根目录文件数 / import 图与模块边界 / import 头 /
// 行长 / 禁用构造。物理拆分新文件前先过本守卫与 CI bundle 验证，
// 不拿真机导入当第一道编译检查（低打扰）。
// 背景：Scripting 导入曾偶发编译失败，根因未在真机坐实；本守卫把已确认
// 的保守口径钉死，防止回退——根目录 TS 文件不增、import 不成环不加深、
// import 只在文件头、单行不压缩成超长行、不用类型谓词/asserts 等
// 宿主转译器未验证的构造。纯静态检查，不联网。
// 用法：node tests/check_compile_guard.mjs
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const checks = []
const check = (name, fn) => {
  try { fn(); checks.push([name, true, '']) }
  catch (e) { checks.push([name, false, e.message]) }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg) }

// 根目录 TS/TSX 固定 9 个：新增根文件曾是编译失败嫌疑之一，新代码
// 并入既有模块文件，不再新增根目录文件。
const EXPECTED = [
  'bridge.ts', 'cms.ts', 'index.tsx', 'music.ts', 'music_view.tsx',
  'pikpak_cache.ts', 'pikpak_host.ts', 'pikpak_view.tsx', 'share.ts',
]
const files = readdirSync(root).filter(f => /\.tsx?$/.test(f)).sort()
const src = {}
for (const f of files) src[f] = readFileSync(join(root, f), 'utf8')

check('根目录 TS 文件固定 9 个', () => {
  must(JSON.stringify(files) === JSON.stringify(EXPECTED.slice().sort()),
    '根目录 TS 文件应为 9 个固定集合，实际：' + files.join(','))
})

// 相对 import 图：import/export ... from、副作用 import、
// 单双引号都认，任何一种写法都不能绕过成环/边界检查。
const graph = {}
for (const f of files) {
  graph[f] = []
  const patterns = [
    /^(?:import|export)\s[\s\S]*?from\s+['"]\.\/([A-Za-z0-9_]+)['"]/gm,
    /^import\s+['"]\.\/([A-Za-z0-9_]+)['"]/gm,
  ]
  for (const re of patterns)
    for (const m of src[f].matchAll(re)) {
      const target = EXPECTED.find(x => x.replace(/\.tsx?$/, '') === m[1])
      must(target, f + ' import 了未知根模块 ./' + m[1])
      if (!graph[f].includes(target)) graph[f].push(target)
    }
}

check('import 图无环且深度不超过 3', () => {
  const state = {} // 0 未访 / 1 在栈 / 2 完成
  const depth = {}
  const visit = (f, trail) => {
    if (state[f] === 1) throw new Error('import 成环：' + trail.concat(f).join(' -> '))
    if (state[f] === 2) return depth[f]
    state[f] = 1
    let d = 0
    for (const t of graph[f]) d = Math.max(d, visit(t, trail.concat(f)) + 1)
    state[f] = 2
    depth[f] = d
    return d
  }
  for (const f of files) {
    const d = visit(f, [])
    must(d <= 3, f + ' import 深度 ' + d + ' 超过 3（加深层级曾是编译嫌疑）')
  }
})

check('import 只在文件头（首个代码行之前）', () => {
  for (const f of files) {
    let seenCode = false
    let inImport = false
    const lines = src[f].split('\n')
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim()
      if (inImport) {
        if (/\bfrom\s+['\"][^'\"]+['\"];?$/.test(line)) inImport = false
        continue
      }
      if (!line || line.startsWith('//') || line.startsWith('/*') || line.startsWith('*')) continue
      if (/^import\s/.test(line)) {
        must(!seenCode, f + ':' + (i + 1) + ' import 出现在代码之后（中段 import 曾是编译嫌疑）')
        if (!/\bfrom\s+['\"][^'\"]+['\"];?$/.test(line) && !/^import\s+['\"]/.test(line)) inImport = true
        continue
      }
      seenCode = true
    }
    must(!inImport, f + ' import 语句未闭合')
  }
})

check('行长：import 行不超过 120、全文件无超长压缩行', () => {
  for (const f of files) {
    const lines = src[f].split('\n')
    for (let i = 0; i < lines.length; i++) {
      const len = lines[i].length
      // 超长单行（空白压缩产物）曾是编译嫌疑；正常 JSX/数据行远低于此。
      must(len <= 1000, f + ':' + (i + 1) + ' 单行 ' + len + ' 字符，疑似压缩行')
      if (/^import\s/.test(lines[i].trim()))
        must(len <= 120, f + ':' + (i + 1) + ' import 行 ' + len + ' 字符，应拆行')
    }
  }
})

check('禁用类型谓词与 asserts（改 boolean 返回）', () => {
  for (const f of files) {
    must(!/\)\s*:\s*[A-Za-z_$][\w$]*\s+is\s+[A-Za-z_$]/.test(src[f]),
      f + ' 含类型谓词（x is T），宿主转译未验证，改 boolean')
    must(!/\)\s*:\s*asserts\s/.test(src[f]),
      f + ' 含 asserts 签名，宿主转译未验证')
  }
})

check('模块边界：逻辑分区 import 白名单，纯层不碰宿主', () => {
  // 逻辑分区先于物理拆分：公共/纯层（share/cms/music/pikpak_cache）
  // 不 import 任何根模块、不碰 scripting；宿主层只向下依赖；
  // 视图层不互串（music_view 不碰网盘、pikpak_view 不碰音乐）；
  // index 是唯一组装层，但也不直达 pikpak_host（经 pikpak_view）。
  const ALLOWED = {
    'bridge.ts': [],
    'cms.ts': [],
    'music.ts': [],
    'pikpak_cache.ts': [],
    'share.ts': [],
    'pikpak_host.ts': ['bridge.ts', 'pikpak_cache.ts'],
    'music_view.tsx': ['music.ts', 'share.ts'],
    'pikpak_view.tsx': ['pikpak_cache.ts', 'pikpak_host.ts', 'share.ts'],
    'index.tsx': ['bridge.ts', 'cms.ts', 'music.ts', 'music_view.tsx',
      'pikpak_cache.ts', 'pikpak_view.tsx', 'share.ts'],
  }
  for (const f of files) {
    const allowed = ALLOWED[f] || []
    for (const t of graph[f])
      must(allowed.includes(t),
        f + ' 越界 import ' + t + '（先改逻辑分区再谈物理拆分）')
  }
  for (const f of ['cms.ts', 'music.ts', 'pikpak_cache.ts', 'share.ts'])
    must(!/from\s+['"]scripting['"]/.test(src[f]),
      f + ' 是纯层，不许 import scripting（宿主依赖只进宿主/视图层）')
})

check('无子目录 TS、无动态 import（物理拆分先验证再落地）', () => {
  // 子目录里藏 .ts 同样是新增物理文件，绕不过根目录 9 个的口径；
  // tests/ 下只有 .mjs/.py 离线测试，不在 shipped 代码里。
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      if (name.name === '.git' || name.name === '__pycache__') continue
      const childRel = rel ? rel + '/' + name.name : name.name
      if (name.isDirectory()) walk(join(dir, name.name), childRel)
      else if (rel && /\.tsx?$/.test(name.name))
        throw new Error('子目录出现 TS 文件：' + childRel +
          '（物理拆分须先过 bundle 验证并更新守卫）')
    }
  }
  walk(root, '')
  for (const f of files)
    must(!/\bimport\s*\(/.test(src[f]),
      f + ' 含动态 import()，宿主转译未验证且绕过 import 图')
})


check('公共层归位与无 require/带扩展名相对导入', () => {
  must(src['share.ts'].includes('export function createDiagTimingGate'),
    'createDiagTimingGate 应在公共层 share.ts')
  must(!src['pikpak_cache.ts'].includes('createDiagTimingGate'),
    'pikpak_cache 不应再持有公共诊断门')
  for (const f of files) {
    must(!/\bimport\s*\(/.test(src[f]), f + ' 含动态 import（宿主未验证）')
    must(!/\brequire\s*\(/.test(src[f]), f + ' 含 require（宿主无此全局）')
    must(!/from\s+'\.\/[A-Za-z0-9_]+\.tsx?'/.test(src[f]),
      f + ' 相对导入带扩展名（与既定无扩展名口径不一致）')
  }
})

check('JSX 子节点无裸 // 注释（会被当文本子节点致宿主构建失败）', () => {
  // 真机曾报 Failed to build component: t.__type__ undefined：
  // 删除 Picker 时在 Section 子节点间留了裸 // 注释，JSX 把它当
  // 文本子节点，宿主构建器读 undefined.__type__ 崩。JSX 内注释
  // 必须写 {/* */}。启发式：// 行夹在 JSX 行之间（上一非空行含
  // 标签且以 } 或 > 结尾、下一非空行以 < 或 { 开头）即判裸注释。
  for (const f of files.filter(x => x.endsWith('.tsx'))) {
    const lines = src[f].split('\n')
    for (let i = 0; i < lines.length; i++) {
      if (!/^\s*\/\//.test(lines[i])) continue
      let prev = ''
      for (let j = i - 1; j >= 0; j--)
        if (lines[j].trim()) { prev = lines[j].trim(); break }
      let next = ''
      for (let j = i + 1; j < lines.length; j++)
        if (lines[j].trim()) { next = lines[j].trim(); break }
      must(!(prev.includes('<') && (prev.endsWith('}') || prev.endsWith('>')) &&
        (next.startsWith('<') || next.startsWith('{'))),
        f + ':' + (i + 1) + ' JSX 子节点间裸 // 注释，改 {/* */}')
    }
  }
})

check('禁用未验证构造与同模块重复 import', () => {
  // 导入偶发编译失败后审计：新增代码不得引入宿主转译未验证构造；
  // 同模块重复 import 只保留 index 对 scripting 的既有命名空间导入
  // （基线已有），其余一律合并到一处。
  for (const f of files) {
    must(!/^\s*(export\s+)?interface\s/m.test(src[f]), f + ' 含 interface，统一 type 别名')
    must(!/\buseMemo\s*\(|\buseCallback\s*\(/.test(src[f]), f + ' 含未确认 hook')
    must(!/^import\s+type\s/m.test(src[f]), f + ' 含 import type')
    must(!/^\s*(export\s+)?(enum|namespace)\s/m.test(src[f]), f + ' 含 enum/namespace')
    must(!/\bsatisfies\s/.test(src[f]), f + ' 含 satisfies')
    must(!/\.matchAll\s*\(/.test(src[f]), f + ' 含 matchAll')
    const mods = {}
    for (const m of src[f].matchAll(/^import[\s\S]*?from\s+['"]([^'"]+)['"]/gm))
      mods[m[1]] = (mods[m[1]] || 0) + 1
    for (const k of Object.keys(mods))
      must(mods[k] === 1 || (f === 'index.tsx' && k === 'scripting' && mods[k] === 2),
        f + ' 重复 import ' + k + ' 共 ' + mods[k] + ' 次，应合并')
  }
})

check('无声明自引用 TDZ（const x = …x… 初始化期读自己）', () => {
  // 真机曾报 Cannot access 'favd' before initialization：行内
  // const favd = isVideo ? favd : false 初始化期读自己，构建即崩，
  // esbuild parse 查不出。启发式扫单行声明：取首个分号前 RHS，
  // 剥字符串/正则字面量/属性访问/对象键后仍出现裸同名即判自引用。
  // 全仓另以 tsc TS2448 审计过，仅此一处。
  for (const f of files) {
    const lines = src[f].split('\n')
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(
        /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=(.*)$/)
      if (!m) continue
      const name = m[1]
      let rhs = m[2]
        .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '')
        .split(';')[0]
        .replace(/(^|[=(:,!&|?+\-*/%<>])\s*\/(?:\\.|[^/\\\n])+\/[gimsuy]*/g, '$1 0')
        .replace(/\\./g, '')
      rhs = rhs.replace(new RegExp('\\.\\s*' + name + '\\b', 'g'), '')
      rhs = rhs.replace(new RegExp('([{,]\\s*)' + name + '\\s*:', 'g'), '$1')
      must(!new RegExp('\\b' + name + '\\b').test(rhs),
        f + ':' + (i + 1) + ' 声明 ' + name + ' 在初始化期自引用（TDZ）')
    }
  }
})

check('useEffect 依赖声明顺序（依赖数组渲染期即读，晚声明即 TDZ）', () => {
  // 真机曾报 Cannot access 'pikPlaying' before initialization：
  // 播放让行 useEffect 依赖数组在渲染期读 pikPlaying，但其
  // useState 声明在文件后段主导航区，构建即白屏。闭包内读晚
  // 声明安全，依赖数组不行。扫 },[deps]) 行：dep 若在本文件以
  // const [dep, 声明，声明行必须在依赖行之前。
  for (const f of files) {
    const lines = src[f].split('\n')
    const decl = {}
    lines.forEach((line, i) => {
      const m = line.match(/^const \[([A-Za-z_$][\w$]*),/)
      if (m && decl[m[1]] === undefined) decl[m[1]] = i
    })
    lines.forEach((line, i) => {
      const m = line.match(/^\},\[([^\]]*)\]\)/)
      if (!m) return
      for (const dep of m[1].split(',').map(x => x.trim()).filter(Boolean))
        must(decl[dep] === undefined || decl[dep] < i,
          f + ':' + (i + 1) + ' useEffect 依赖 ' + dep +
          ' 声明在 ' + (decl[dep] + 1) + ' 行（TDZ 白屏）')
    })
  }
})

let failed = 0
for (const [name, ok, msg] of checks) {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : '：' + msg}`)
  if (!ok) failed++
}
console.log(`check_compile_guard: ${checks.length - failed}/${checks.length} 通过`)
if (failed) process.exit(1)
