// 源库去重的离线用例：node --experimental-strip-types tests/check_dedupe.mjs
// dedupe.ts 是纯函数模块，不 import scripting，可以直接在 Node 里跑。
import {normName, fingerprint, planBatch, tally, dedupeExisting, baseNameOf, planOrphanAdoption, pruneInflatedIndex, isGeneratedImportFile, sourceVersion, compareFreshness, classifySource, SHIM_MODULES} from '../share.ts'
import {readdirSync} from 'node:fs'

let pass = 0
let fail = 0
function eq(actual, expected, label) {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a === b) {
    pass++
    console.log('  ok   ' + label)
  } else {
    fail++
    console.log('  FAIL ' + label + '\n       期望 ' + b + '\n       实际 ' + a)
  }
}
async function check(name, fn) {
  console.log('\n' + name)
  try {
    await fn()
  } catch (e) {
    fail++
    console.log('  FAIL 抛错：' + (e && e.stack ? e.stack.split('\n')[0] : e))
  }
}

await check('名称归一：扩展名/副本后缀/空白/大小写', () => {
  eq(normName('示例影院'), '示例影院', '原名')
  eq(normName('示例影院.json'), '示例影院', '去 .json')
  eq(normName('示例影院 (1)'), '示例影院', '去副本后缀 (1)')
  eq(normName('示例影院（2）'), '示例影院', '去全角副本后缀（2）')
  eq(normName('  示例影院 副本 '), '示例影院', '去「副本」与空白')
  eq(normName('DM84.json'), 'dm84', '大小写')
  eq(normName(''), '', '空名')
})

await check('内容指纹：排版无关，内容有关', () => {
  const a = JSON.stringify({name: 'x', rule: {a: 1}}, null, 2)
  const b = JSON.stringify({name: 'x', rule: {a: 1}})
  const c = JSON.stringify({name: 'y', rule: {a: 1}})
  eq(fingerprint(a) === fingerprint(b), true, '缩进/换行不同 → 指纹相同')
  eq(fingerprint(a) === fingerprint(c), false, '内容不同 → 指纹不同')
  eq(fingerprint('') === fingerprint('  '), true, '空白也算空')
})

await check('planBatch：同批重复只写一次', async () => {
  const plans = await planBatch([], [
    {name: 'A影院', body: '{"a":1}'},
    {name: 'A影院 (1)', body: '{"a":1}'},
    {name: 'A影院', body: '{"a":2}'},
  ])
  eq(plans.map(p => p.action), ['skip', 'skip', 'add'], '同批同名取最后一份（修复版），前面记重复')
  eq(plans.map(p => p.reason), ['superseded', 'superseded', 'new'], '同批被后到版本取代有分类')
})

await check('planBatch：已有同内容 → skip；同名不同内容 → replace 复用旧 file', async () => {
  const fpOf = file => (file === 'old.json' ? '{"a":1}' : '')
  const same = await planBatch([{file: 'old.json', name: '示例影院'}], [{name: '示例影院', body: '{"a":1}'}], fpOf)
  eq(same[0].action, 'skip', '内容相同不重复写')
  const diff = await planBatch([{file: 'old.json', name: '示例影院'}], [{name: '示例影院', body: '{"a":9}'}], fpOf)
  eq(diff[0].action, 'replace', '内容变化按更新处理')
  eq(diff[0].file, 'old.json', 'replace 指向原有文件')
  const fresh = await planBatch([{file: 'old.json', name: '示例影院'}], [{name: '示例影视', body: '{"a":1}'}], fpOf)
  eq(fresh[0].action, 'add', '不同名视为新源（内容相同也不合并，避免误吞不同站）')
})

await check('planBatch：旧文件读不到时按 replace 处理，不再新增一条', async () => {
  const fpOf = () => ''
  const plans = await planBatch([{file: 'gone.json', name: '示例影院'}], [{name: '示例影院', body: '{"a":1}'}], fpOf)
  eq(plans[0].action, 'replace', '读不到旧文件也不重复新增')
})

await check('tally 统计', async () => {
  const plans = await planBatch([], [
    {name: 'A', body: '1'},
    {name: 'A', body: '1'},
    {name: 'B', body: '2'},
  ])
  eq(tally(plans), {added: 2, updated: 0, skipped: 1}, '2 新增 1 跳过')
})

await check('dedupeExisting：同内容重复条目移除，同名不同内容保留', async () => {
  const files = {'a.json': '{"x":1}', 'b.json': '{"x":1}', 'c.json': '{"x":2}', 'd.json': '{"y":3}'}
  const fpOf = f => files[f] ?? ''
  const {keep, drop} = await dedupeExisting([
    {file: 'a.json', name: '示例影院'},
    {file: 'b.json', name: '示例影院 (1)'},
    {file: 'c.json', name: '示例影院'},
    {file: 'd.json', name: '示例影视'},
  ], fpOf)
  eq(drop.map(x => x.file), ['b.json'], '同内容副本被移除')
  eq(keep.map(x => x.file), ['a.json', 'c.json', 'd.json'], '同名不同内容保留')
})

await check('重复导入同一订阅：第二次全部跳过', async () => {
  const body = '{"name":"示例影院","rule":{"search":{}}}'
  const first = await planBatch([], [{name: '示例影院', body}])
  eq(first[0].action, 'add', '第一次新增')
  const existing = [{file: 'import_1.json', name: '示例影院'}]
  const fpOf = () => body
  const second = await planBatch(existing, [{name: '示例影院', body}], fpOf)
  eq(second[0].action, 'skip', '第二次识别为已存在，不重复添加')
})

await check('baseNameOf：整份源包被复制进不同目录，文件名相同', async () => {
  // 真机：几百个源排十几批，每批「首败」都在 #10 且是同一个文件名 ——
  // 同一个源包被复制了十几份，路径不同、文件名相同。路径去重看不见它。
  eq(baseNameOf('sources/import_1797066780042_10.py'), 'import_1797066780042_10.py', '取文件名')
  eq(baseNameOf('vault/2024-05/import_1797066780042_10.py'), 'import_1797066780042_10.py', '目录不同也同名')
  eq(baseNameOf('a\\b\\C.PY'), 'c.py', '反斜杠路径与大小写归一')
  eq(baseNameOf(''), '', '空值不炸')
})

await check('孤儿登记：import_* 旧文件不登记，手动文件登记', () => {
  const known=[{file:'import_1700000000000_1.json',name:'示例影院'},{file:'import_1700000000000_2.py',name:'示例影视'}]
  const plan=planOrphanAdoption(known,[
    'import_1700000000000_1.json',          // 清单内，跳过
    'import_1690000000000_9.json',          // 同名重导入留下的旧版本孤儿 → 清理
    '手动源.py',                             // 用户手动放进目录 → 登记
    '示例影院.json',                         // 与清单内源同名 → 旧副本，清理
    '无关.txt',
  ],{skip:new Set(['_index.json','demo.py'])})
  eq(plan.adopt.map(x=>x.file),['手动源.py'],'只登记手动新源')
  eq(plan.prune,['import_1690000000000_9.json','示例影院.json'],'孤儿与同名旧副本清理')
  eq(isGeneratedImportFile('import_1700000000000_1.json'),true,'import_* 判定')
  eq(isGeneratedImportFile('手动源.py'),false,'手动文件非生成名')
})

await check('孤儿登记：内容指纹与清单内源相同不登记；清单为空时全部登记救回', () => {
  const known=[{file:'import_1700000000000_1.json',name:'示例影院'}]
  const fp=fingerprint('{"a":1}')
  const plan=planOrphanAdoption(known,['副本源.json','新源.json'],{
    knownFingerprints:new Set([fp]),
    orphanFingerprints:new Map([['副本源.json',fp],['新源.json',fingerprint('{"b":2}')]]),
  })
  eq(plan.adopt.map(x=>x.file),['新源.json'],'指纹相同不登记，不同名新源登记')
  eq(plan.prune,['副本源.json'],'同内容副本清理')
  const recover=planOrphanAdoption([ ],['import_1700000000000_1.json','import_1700000000000_2.py'])
  eq(recover.adopt.length,2,'清单丢失恢复时 import_* 也登记，不清零源库')
  eq(recover.prune,[],'恢复场景不清理')
})

await check('清单已被孤儿撑大：误登记条目移出，同名组保留最新', () => {
  const {keep,drop}=pruneInflatedIndex([
    {file:'import_1700000000000_1.json',name:'示例影院'},
    {file:'import_1700000000000_2.py',name:'示例影视'},
    {file:'import_1690000000000_9.json',name:'import_1690000000000_9'}, // 孤儿误登记
    {file:'import_1680000000000_3.json',name:'示例影院'},                  // 同名旧版
    {file:'手动源.py',name:'手动源'},
  ])
  eq(keep.map(x=>x.file),['import_1700000000000_1.json','import_1700000000000_2.py','手动源.py'],'回到真实数量，独立源不误删')
  eq(drop.map(x=>x.file).sort(),['import_1680000000000_3.json','import_1690000000000_9.json'],'孤儿与同名旧版移出')
  const allOrphan=pruneInflatedIndex([
    {file:'import_1700000000000_1.json',name:'import_1700000000000_1'},
    {file:'import_1700000000000_2.py',name:'import_1700000000000_2'},
  ])
  eq(allOrphan.keep.length,2,'全是恢复登记时不清零')
})


await check('导入诊断：版本/日期判据，旧版不覆盖新版', async () => {
  eq(sourceVersion('# v'+[1,2,3].join('.')+' 修复\nclass Spider: pass').ver, [1,2,3], '文件头版本号')
  eq(sourceVersion("__version__='2.0'").ver, [2,0], '__version__')
  eq(compareFreshness('# v2.0\nx', '# v1.9\ny').kind, 'newer', '版本高者新')
  eq(compareFreshness('# v1.0\nx', '# v2.0\ny').kind, 'older', '导入旧版不覆盖')
  eq(compareFreshness('# v2.0\nx改', '# v2.0\ny').kind, 'older', '同版本不同内容不覆盖')
  eq(compareFreshness('# 2026-12-27\nx', '# 2026-01-01\ny').kind, 'newer', '日期新者胜')
  eq(compareFreshness('x', 'y').kind, 'unknown', '无标记不可比')
  const fpOf = () => '# v2.0\n{"a":1}'
  const older = await planBatch([{file:'o.json',name:'示例影院'}], [{name:'示例影院',body:'# v1.0\n{"a":2}'}], fpOf)
  eq([older[0].action, older[0].reason], ['skip','older'], '旧版导入被拦下')
  const newer = await planBatch([{file:'o.json',name:'示例影院'}], [{name:'示例影院',body:'# v3.0\n{"a":2}'}], fpOf)
  eq([newer[0].action, newer[0].reason], ['replace','newer'], '新版更新')
  const unk = await planBatch([{file:'o.json',name:'示例影院'}], [{name:'示例影院',body:'{"a":2}'}], () => '{"a":1}')
  eq([unk[0].action, unk[0].detail], ['replace','无版本号，按导入顺序取后到'], '不可比按后到并注明')
})

await check('导入诊断：损坏/缺少支持分类与 shims 清单对账', () => {
  eq(classifySource('a','json','{bad').kind, 'broken', 'JSON 语法损坏')
  eq(classifySource('a','py','x=1').kind, 'broken', 'py 无 Spider 类')
  eq(classifySource('a','py','import requests,json\nclass Spider: pass').kind, 'ok', 'shim+标准库齐全')
  const miss = classifySource('a','py','import nonexistent_mod_xyz\nclass Spider: pass')
  eq([miss.kind, miss.missing], ['unsupported',['nonexistent_mod_xyz']], '缺模块报出名字')
  eq(classifySource('a','py','x="a.jar"\nclass Spider: pass').kind, 'unsupported', 'jar 形态缺支持')
  const onDisk = readdirSync(new URL('../shims', import.meta.url)).filter(n => !n.startsWith('.') && n !== '__pycache__').map(n => n.replace(/\.py$/, '')).concat(['base']).sort()
  eq([...SHIM_MODULES].sort(), onDisk, 'SHIM_MODULES 与 shims/ 目录逐项一致')
})


console.log('\n' + pass + ' 通过 / ' + fail + ' 失败')
process.exit(fail ? 1 : 0)
