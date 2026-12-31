// 选集标签规范化的离线校验：直接跑 share.ts（原 labels）（Node 22 strip-types），不依赖 iOS。
// 用法：node tests/check_labels.mjs
import {epLabel, lineLabel, epLabels, epArrange, epGrid, EP_COLS, EP_W, EP_PAGE, EP_COLS_WIDE, EP_PAGE_WIDE} from '../share.ts'

const checks = []
const check = (name, fn) => {
  try {
    fn()
    checks.push([name, true, ''])
  } catch (e) {
    checks.push([name, false, e.message])
  }
}
const eq = (actual, expected, label) => {
  if (actual !== expected) throw new Error(`${label}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}

check('集号归一：第N集 / 纯数字 / EP 前缀', () => {
  eq(epLabel('第12集', 0), '第12集', '第12集')
  eq(epLabel('12', 0), '第12集', '纯数字')
  eq(epLabel('12集', 0), '第12集', '12集')
  eq(epLabel('EP03', 0), '第3集', 'EP03')
  eq(epLabel('第12话', 0), '第12集', '第12话')
  eq(epLabel(' 第 7 集 ', 0), '第7集', '带空格')
})

check('三位集号压缩成「N集」，控制在 4 字以内', () => {
  eq(epLabel('第120集', 0), '120集', '第120集')
  eq(epLabel('更新至120集', 0), '120集', '更新至120集')
  eq(epLabel('702', 0), '702集', '纯数字 702')
})

check('非集号标签按宽度截断，空名回落序号', () => {
  eq(epLabel('HD中文字', 0), 'HD中文字', '4 字不截断')
  eq(epLabel('示例影视PRO在线影院', 0), '示例影视…', '长站名按宽度截断（4 个全角宽）')
  eq(epLabel('', 5), '第6集', '空名用序号')
  eq(epLabel(null, 0), '第1集', 'null 用序号')
})

check('线路名：URL / 长串 / 特殊字符压成「线路N」', () => {
  eq(lineLabel('https://www.example.com/search?wd=', 0), '线路1', 'URL')
  eq(lineLabel('影视库', 0), '影视库', '短中文名保留')
  eq(lineLabel('这个线路名真的很长啊', 2), '线路3', '超长名')
  eq(lineLabel('hd/hls-line-1', 1), '线路2', '含分隔符')
  eq(lineLabel('', 3), '线路4', '空名')
})

check('同名剧集退回序号（某个站 700 集全叫站名）', () => {
  const names = new Array(700).fill('示例影视PRO在线影院')
  const labels = epLabels(names)
  eq(labels.length, 700, '全量产出')
  eq(labels[0], '第1集', '首集')
  eq(labels[47], '第48集', '第 48 集')
  eq(labels[699], '第700集', '跨页后序号仍连续')
})

check('短剧（≤8 集）不套序号，保留清晰度标签', () => {
  const labels = epLabels(['HD中文字', 'HD国语', 'HD中文字', 'HD国语'])
  eq(labels.join('|'), 'HD中文字|HD国语|HD中文字|HD国语', '清晰度标签保留')
})

check('正常剧集维持原有集号标签', () => {
  const labels = epLabels(Array.from({length: 24}, (_, i) => `第${i + 1}集`))
  eq(labels[0], '第1集', '首集')
  eq(labels[23], '第24集', '末集')
})

check('翻页切片后序号保持全局连续', () => {
  // index.tsx 用 epLabels(全量).slice(页起点, 页起点+EP_PAGE)，第 2 页第一集必须是第 49 集。
  const named = epLabels(Array.from({length: 1158}, (_, i) => `第${i + 1}集`))
  const page2 = named.slice(48, 96)
  eq(page2.length, 48, '第 2 页 48 条')
  eq(page2[0], '第49集', '第 2 页首条')
  eq(page2[47], '第96集', '第 2 页末条')
  // 同名退化（整站同名）翻页后同样按全局序号，不会每页从第 1 集重来。
  const dup = epLabels(new Array(700).fill('示例影视PRO在线影院'))
  eq(dup.slice(48, 96)[0], '第49集', '同名线路第 2 页首条')
  eq(dup.slice(672, 700)[0], '第673集', '最后一页首条')
})

check('网格宽度不超 iPhone List 内容区', () => {
  const width = EP_COLS * EP_W + (EP_COLS - 1) * 8
  if (width > 353) throw new Error(`4 列总宽 ${width}pt 超出内容区 ~353pt`)
  if (EP_PAGE < EP_COLS * 4) throw new Error('单页至少要铺 4 行，否则分页没意义')
})

check('剧集网格按设备：手机 4列/48集，iPad 8列/96集', () => {
  const phone = epGrid(390)
  eq(phone.cols, EP_COLS, '手机列数'); eq(phone.w, EP_W, '手机按钮宽'); eq(phone.page, 48, '手机每页')
  eq(epGrid(0).page, 48, '宽度读不到回退手机')
  eq(epGrid(699).page, 48, '窄分屏仍手机口径')
  const pad = epGrid(820)
  eq(pad.cols, EP_COLS_WIDE, 'iPad 列数'); eq(pad.page, 96, 'iPad 每页')
  if (pad.w < 64) throw new Error('iPad 按钮宽不应小于64')
  const narrow = epGrid(320)
  if (narrow.cols * narrow.w + (narrow.cols - 1) * 8 > 320 - 32) throw new Error('窄屏选集网格溢出')
  const pad700 = epGrid(700)
  if (pad700.cols * pad700.w + (pad700.cols - 1) * 8 > 700 - 32) throw new Error('700宽选集网格溢出')
  if (pad.cols * pad.w + (pad.cols - 1) * 8 > 820 - 32) throw new Error('iPad 网格超宽')
  eq(epGrid(1180).page, EP_PAGE_WIDE, '大 iPad 每页')
})

check('集数自动重排：去重、升序、番外靠后、电影标签不动', () => {
  const mk = (name, id) => ({name, id: id || name, flag: 'l1'})
  const arranged = epArrange([mk('第3集'), mk('番外篇'), mk('第1集'), mk('第2集'), mk('第2集'), mk('第10集')])
  eq(arranged.map(e => e.name).join('|'), '第1集|第2集|第3集|第10集|番外篇', '重排结果')
  const movie = epArrange([mk('HD国语'), mk('HD中文字')])
  eq(movie.map(e => e.name).join('|'), 'HD国语|HD中文字', '无集号保持原序')
  eq(epLabel('第12集 风起云涌完整标题', 0), '第12集', '长标题提取集号')
})

let passed = 0
for (const [name, ok, err] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
  if (!ok) console.log(`     ${err}`)
  if (ok) passed++
}
console.log(`\n${passed}/${checks.length} 通过`)
process.exit(passed === checks.length ? 0 : 1)
