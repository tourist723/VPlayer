// 导航性能公共层离线校验：大列表窗口 / 封面降采样 / 封面失败负缓存。
// 纯函数不联网；夹具地址全为 example 占位或平台图片形态占位。
// 用法：node tests/check_perf.mjs
import { listWindow, coverThumbUrl, createCoverGate, LIST_WINDOW_FIRST, LIST_WINDOW_STEP } from '../share.ts'
import { readFileSync } from 'node:fs'

const checks = []
const check = (name, fn) => {
  try { fn(); checks.push([name, true, '']) }
  catch (e) { checks.push([name, false, e.message]) }
}
const eq = (actual, expected, label) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(`${label}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}
const must = (ok, msg) => { if (!ok) throw new Error(msg) }

check('列表窗口：首屏上限与增量补齐', () => {
  eq(listWindow(0, 0), { limit: 0, hasMore: false, remaining: 0, next: 0 }, '空列表')
  eq(listWindow(30, 0).limit, 30, '不足首屏全显')
  eq(listWindow(30, 0).hasMore, false, '不足首屏无更多')
  const w = listWindow(500, 0)
  eq(w.limit, LIST_WINDOW_FIRST, '首屏上限')
  eq(w.hasMore, true, '有更多')
  eq(w.remaining, 500 - LIST_WINDOW_FIRST, '剩余数')
  eq(w.next, LIST_WINDOW_FIRST + LIST_WINDOW_STEP, '下一档')
  eq(listWindow(500, w.next).limit, w.next, '补齐后窗口扩大')
  eq(listWindow(100, 999).limit, 100, '窗口不超总数')
  eq(listWindow(100, 999).hasMore, false, '全显无更多')
  eq(listWindow(-5, -1).limit, 0, '负数夹紧')
  eq(listWindow('x', null).limit, 0, '非数字夹紧')
  eq(listWindow(200, 0, 50, 25).next, 75, '自定义首屏/步长')
})

check('封面降采样：已知尺寸形态只降不升', () => {
  // QQ 专辑图 R800x800：小行封面降到 150 档，大唱片保留 800 档不升不降。
  const qq = 'https://img.example.com/photo_new/T002R800x800M000abc.jpg'
  eq(coverThumbUrl(qq, 108), 'https://img.example.com/photo_new/T002R150x150M000abc.jpg', 'QQ 小图降档')
  eq(coverThumbUrl(qq, 584), qq, 'QQ 大图不降')
  eq(coverThumbUrl('https://img.example.com/T002R90x90M000abc.jpg', 300),
    'https://img.example.com/T002R90x90M000abc.jpg', '原图更小不升档')
  // 网易云 param 形态保持分隔符。
  eq(coverThumbUrl('https://img.example.com/a.jpg?param=800y800', 108),
    'https://img.example.com/a.jpg?param=150y150', 'param y 分隔')
  eq(coverThumbUrl('https://img.example.com/a.jpg?param=800x800', 108),
    'https://img.example.com/a.jpg?param=150x150', 'param x 分隔')
  // {size} 占位补目标档。
  eq(coverThumbUrl('https://img.example.com/{size}/a.jpg', 108),
    'https://img.example.com/150/a.jpg', 'size 占位')
  // 已有 w 参数降到目标像素，其它参数不动。
  eq(coverThumbUrl('https://img.example.com/a.jpg?w=1200&h=1200', 224),
    'https://img.example.com/a.jpg?w=224&h=1200', 'w 参数降档')
  eq(coverThumbUrl('https://img.example.com/a.jpg?w=100', 224),
    'https://img.example.com/a.jpg?w=100', 'w 已够小不动')
})

check('封面降采样：未知形态原样返回，不擅自拼参数', () => {
  const signed = 'https://img.example.com/a.jpg?token=abc123'
  eq(coverThumbUrl(signed, 108), signed, '带签名地址不动')
  eq(coverThumbUrl('https://img.example.com/a.jpg', 108), 'https://img.example.com/a.jpg', '无尺寸形态不动')
  eq(coverThumbUrl('', 108), '', '空地址')
  eq(coverThumbUrl(null, 108), '', '空值')
  eq(coverThumbUrl('file:///tmp/a.jpg', 108), 'file:///tmp/a.jpg', '非 http 不动')
  // 同图同尺寸恒定同一字符串：宿主图片缓存才能命中。
  const u = 'https://img.example.com/T002R800x800M000abc.jpg'
  must(coverThumbUrl(u, 108) === coverThumbUrl(u, 108), '降采样结果恒定')
})

check('封面负缓存：失败后不反复重试，过期可重试', () => {
  let now = 1000000
  const gate = createCoverGate({ max: 3, ttlMs: 60000, now: () => now })
  const u = 'https://img.example.com/bad.jpg'
  must(gate.shouldLoad(u), '首次可加载')
  gate.markFailed(u)
  must(!gate.shouldLoad(u), '失败后负缓存挡住')
  now += 59999
  must(!gate.shouldLoad(u), '未过期仍挡住')
  now += 1
  must(gate.shouldLoad(u), '过期后可重试')
  gate.markFailed(u)
  gate.markOk(u)
  must(gate.shouldLoad(u), '成功后清除负缓存')
  must(!gate.shouldLoad(''), '空地址不加载')
  must(!gate.shouldLoad('not-a-url'), '非 http 不加载')
  must(gate.shouldLoad('data:image/png;base64,AAAA'), 'data 内嵌图可加载（无网络重试）')
  must(gate.shouldLoad('//img.example.com/a.jpg'), '协议相对地址可加载')
  eq(coverThumbUrl('//img.example.com/T002R800x800M000abc.jpg', 108),
    'https://img.example.com/T002R150x150M000abc.jpg', '协议相对补 https 并降档')
  must(!gate.shouldLoad('https://img.example.com/{size}/a.jpg'), '占位串不加载')
})

check('封面负缓存：条目上限淘汰最旧', () => {
  let now = 0
  const gate = createCoverGate({ max: 2, ttlMs: 100000, now: () => now })
  gate.markFailed('https://img.example.com/1.jpg')
  now += 1
  gate.markFailed('https://img.example.com/2.jpg')
  now += 1
  gate.markFailed('https://img.example.com/3.jpg')
  eq(gate.size(), 2, '上限夹紧')
  must(gate.shouldLoad('https://img.example.com/1.jpg'), '最旧被淘汰后可重试')
  must(!gate.shouldLoad('https://img.example.com/3.jpg'), '最新仍负缓存')
})

check('切 tab 不扫直播全表：分组/过滤按步门控并缓存派生', () => {
  const idx = readFileSync(new URL('../index.tsx', import.meta.url), 'utf8')
  must(idx.includes("liveStep==='group')?(liveDerived.groups"), '分组统计未按分类步门控/缓存')
  must(idx.includes("const liveNeedShown=needLive&&!!liveSel&&(liveSub==='fav'||liveStep==='channel')"), '频道过滤未按步门控，选源/分类步仍扫全表')
  must(idx.includes('liveDerived.shownKey!==liveShownKey'), '频道过滤结果未缓存，翻页/重渲染重算')
  must(idx.includes('const favSet=liveSub===\'fav\'?new Set(liveFavs):null'), '收藏过滤未用 Set')
  must(!idx.includes("isLiveFav(liveFavs,liveSel,ch)?'取消收藏此频道'"), '频道行仍逐行线性扫收藏表')
  must(idx.includes('for(const it of pending)'), '诊断待刷未一次合并上屏')
  const pik = readFileSync(new URL('../pikpak_view.tsx', import.meta.url), 'utf8')
  must(pik.includes('favMetaTriedRef'), '网盘收藏补查无防重，切子 tab 重复发请求')
})

check('流畅度审计：进度节流/派生缓存/分段门控/点星快路径', () => {
  const idx = readFileSync(new URL('../index.tsx', import.meta.url), 'utf8')
  must(idx.includes('progressTimerRef'), '任务进度无合并节流')
  must(idx.includes('detailDerivedRef'), '详情选集派生未缓存')
  must(idx.includes('libDerivedRef'), '源库过滤派生未缓存')
  must(idx.includes("setSub==='version'?"), '设置版本/说明未按子页门控构造')
  must(!idx.includes('diagAll'), '诊断死状态 diagAll 未删')
  const share = readFileSync(new URL('../share.ts', import.meta.url), 'utf8')
  must(share.includes('hasLegacyKey'), '直播点星无新键快路径')
  const mus = readFileSync(new URL('../music_view.tsx', import.meta.url), 'utf8')
  must(mus.includes('!showPlayer} />'), '播放器打开时迷你唱片仍双开旋转')
  must(idx.includes('同步停播放器') && !idx.includes('waitPipDidStop'), '关闭仍等待小窗收窗信号')
  must(idx.includes('if(liveSel&&liveDerived.pl!==liveSel)'), '直播派生离开抽屉被清空')
  must(idx.includes('needDetail&&(!epPairsRef.current'), '选集标签离开详情被空覆盖')
  must(idx.includes('const capsView=needLib?loadCapsReadonly():{}'), 'caps 渲染仍逐条拷贝')
  must(idx.includes('siteTimer=setTimeout'), '源站解析无防抖')
})

check('全量审计154：直播/封面/QQ/网盘/搜索热点缓存', () => {
  const share = readFileSync(new URL('../share.ts', import.meta.url), 'utf8')
  must(share.includes('liveIdentityCache') && share.includes('normGroupCache') && share.includes('attrReCache'), '直播身份/分组/属性正则未缓存')
  must(share.includes('coverThumbCache'), '封面降采样未缓存')
  const mt = readFileSync(new URL('../music.ts', import.meta.url), 'utf8')
  must(mt.includes('qqPlaylistSongs(p.id, true)') && mt.includes('stopped = true'), 'QQ 数量回填仍拉全量或截止不停 worker')
  const host = readFileSync(new URL('../pikpak_host.ts', import.meta.url), 'utf8')
  must(host.includes('nodeFsCache'), 'nodeFs 未 memoize')
  const idx = readFileSync(new URL('../index.tsx', import.meta.url), 'utf8')
  must(idx.includes('variantSeen') && idx.includes('scoreOf') && idx.includes('prevTail'), '搜索合并/流式读取未优化')
  must(idx.includes('liveDerived.favSet'), '直播收藏 Set 未缓存')
})

let failed = 0
for (const [name, ok, msg] of checks) {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : '：' + msg}`)
  if (!ok) failed++
}
console.log(`check_perf: ${checks.length - failed}/${checks.length} 通过`)
if (failed) process.exit(1)
