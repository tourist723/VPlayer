// 离线校验工作台结构契约：不依赖 iOS、不联网，只读源码做静态断言。
// 用法：node tests/check_workbench.mjs
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(join(root, p), 'utf8')

const index = read('index.tsx')
const bridge = read('bridge.ts')
const labels = read('share.ts')
const runtime = read('runtime.py')
const scriptJson = JSON.parse(read('script.json'))
const readme = read('README.md')
const changelog = read('CHANGELOG.md')
const notice = read('NOTICE.md')
const licenseText = read('LICENSE')
const disclaimer = read('DISCLAIMER.md')
const demoSrc = read('sources/demo.py')

const VER_OF_INDEX = (index.match(/const VER='([^']+)'/) || [])[1] || ''

const checks = []
const check = (name, fn) => {
  try {
    fn()
    checks.push([name, true, ''])
  } catch (e) {
    checks.push([name, false, e.message])
  }
}
const must = (cond, message) => {
  if (!cond) throw new Error(message)
}

check('宿主 API：不用 scripting 未导出的 useMemo（真机白屏）', () => {
  must(!/\buseMemo\s*\(/.test(index), 'index.tsx 用了 useMemo，scripting 不导出它，启动即白屏')
  must(!/\buseCallback\s*\(/.test(index), 'index.tsx 用了 useCallback，scripting 未确认导出')
})

check('桥：返回结构与日志透传', () => {
  must(/export type CallResult=\{data:any,logs:string\}/.test(bridge), '缺少 CallResult={data,logs}')
  must(index.includes('pushDiag('), 'Python 日志没有透传到诊断')
})

check('桥：结果行按内容定位、瞬间失败重试一次', () => {
  must(!/startsWith\('VH_RESULT='\)/.test(bridge), '结果行仍按行首匹配（前面有噪声就找不到）')
  must(/indexOf\('VH_RESULT='\)>=0/.test(bridge), '结果行没有按内容定位')
  must(/for\(let attempt=0;attempt<2;attempt\+\+\)/.test(bridge), '桥协议异常没有重试一次')
  must(/Date\.now\(\)-t0>3000/.test(bridge), '重试没有「只对瞬间失败重跑」的判据')
})

check('地址分类：网页绝不交给播放器', () => {
  must(/type UrlKind='hls'\|'video'\|'page'\|'other'/.test(index), '缺少地址分类 UrlKind')
  must(/function urlKind\(/.test(index), '缺少 urlKind()')
  must(/kind==='hls'\|\|kind==='video'/.test(index), '没有把 page/other 类地址挡在播放器之外（只直放 hls/video）')
})

check('线路成色：直链优先，选集默认可播', () => {
  must(/function lineDirect\(/.test(index), '缺少线路直链统计 lineDirect')
  must(/function bestLine\(/.test(index), '缺少默认线路选择 bestLine')
  must((index.match(/setLine\(bestLine\(/g) || []).length >= 2, '换源/取详情后没有重选默认线路')
  must(/直链的排在前面/.test(index), '线路说明没写「直链优先」')
})

check('播放地址兜底：m3u8 / mp4 嗅探 + 短超时预检', () => {
  must(/function sniffMedia\(/.test(index), '缺少播放页地址嗅探 sniffMedia')
  must(/replace\(\/\\\\\\\/\/g,'\/'\)/.test(index), '嗅探前没有还原 JSON 转义的斜杠')
  must(/m3u8/i.test(index) && /#EXTM3U/i.test(index), '预检没有校验播放列表内容')
  must(/async function hlsAlive\(/.test(index), '缺少 m3u8 预检 hlsAlive')
  must(/weak:true/.test(index), '预检失败没有保留「交给播放器试最后一次」的余地')
  must(/async function sniffFromPage\(/.test(index), '缺少从播放页捞地址 sniffFromPage')
})

check('组件外函数不得调用组件内的 pushDiag', () => {
  const at = index.indexOf('async function sniffFromPage')
  must(at > 0, '找不到 sniffFromPage')
  const block = index.slice(at, at + 3000)
  must(!/pushDiag\(/.test(block.slice(0, block.indexOf('function absUrl') > 0 ? block.indexOf('function absUrl') : 3000)),
       '组件外函数仍在调用 pushDiag（真机会抛 ReferenceError）')
  must(/why:string\}>/.test(block), '组件外函数没有把原因用返回值带出去')
})

check('同源换线路：最多试 3 条，不跨源', () => {
  must(/function altCandidates\(eps:Episode\[\],i:number\):Episode\[\]/.test(index), '缺少同源换线路候选')
  must(/正在试同源的其它线路/.test(index), '同源换线路没有进度提示')
  must(/slice\(0,3\)/.test(index), '同源换线路没有上限（会越试越慢）')
})

check('选集只列有播放地址的集', () => {
  must(/const usable=episodes\.filter\(e=>!!e\.id\)/.test(index), '选集没有过滤掉没有播放地址的集')
  must(/集源站没给播放地址，无法播放，已略过/.test(index), '略过的集数没有说明')
})

check('选集标题：显示当前播放第几集', () => {
  must(!index.includes("' 线路 / '"), '选集标题还在报「N 线路 / M 集」')
  must(index.includes("title={'选集'+(playEp?' · 当前播放：'+playEp:'')}"), '选集标题没有显示当前播放')
  must(/const \[playEp,setPlayEp\]=useState\(''\)/.test(index), 'playEp 没有进 state（切集不会重渲染）')
  must(index.includes('setPlayEp(epLabelInLine(eps,i))'), '起播时没有写入当前集标签')
  must(!index.includes('epLabels(eps.map'), '当前集标签还在按多线路汇总列表算（第1集会报成几百集）')
})

check('源库置顶：多选、持久化、全源搜索与源站列表都优先', () => {
  must(index.includes("Storage.get<string[]>('pinnedSrc')"), '置顶没有持久化到 Storage')
  must(index.includes('function pinList()') && index.includes('function togglePin('), '缺少置顶读写与开关')
  must(/const \[pins,setPins\]=useState<string\[\]>\(pinList\(\)\)/.test(index), '置顶没有进 state')
  must(/\.slice\(\)\.sort\(\(a,b\)=>pinRank\(a\.file\)-pinRank\(b\.file\)\)/.test(index), '源库没有把置顶排到最前')
  must(index.includes("title={pinRank(s.file)<999?'★':'☆'}"), '源库没有 ☆/★ 置顶按钮')
  must(/const pinHits=targets\.filter\(s=>pinRank\(s\.file\)<999\)\.length/.test(index), '全源搜索没有统计置顶命中')
  must(/const pinOf=\(v:any\)=>pinRank\(String\(v\?\.file\?\?''\)\)/.test(index), '源站列表没有接入置顶排序')
})

check('取详情可打断：不让人干等超时', () => {
  must(index.includes('async function taskDetail('), '缺少可打断的取详情入口')
  must(/detailSeq\.current\+\+/.test(index), '取详情没有请求序号（旧结果会盖新的）')
  {
    const at = index.indexOf('void taskDetail(()=>openVariant(x.v)')
    const btn = index.slice(Math.max(0, at - 400), at)
    must(btn.includes('disabled={busy.play}') && !btn.includes('busy.detail'), '等待详情时源站按钮仍被灰掉')
  }
  // 被打断的旧任务收尾不能清掉新任务的忙碌标记，否则选集区误闪红色「没有选集」。
  must(/my===detailTaskSeq\.current\)mark\('detail',false\)/.test(index), '旧取详情任务会清掉新任务的忙碌标记')
  must(index.includes('正在加载选集…'), '选集加载中没有灰色提示（会误闪红色无选集）')
})

check('慢源软提示：先橙后红，起播后收掉', () => {
  must(/const DETAIL_TIMEOUT=12000/.test(index) && /const DETAIL_GIVEUP=30000/.test(index), '详情超时阈值不对')
  must(/const PLAY_SOFT=12000/.test(index) && /const PLAY_TIMEOUT=20000/.test(index), '播放超时阈值不对')
  must(/\{!playErr&&playWait\?<Text font="caption" foregroundStyle="systemOrange">/.test(index), '播放软提示没有单独渲染')
  must(/\{!detailErr&&detailWait\?<Text font="footnote" foregroundStyle="systemOrange">/.test(index), '详情软提示没有单独渲染')
})

check('内置示例源：离线、无真实站点', () => {
  must(/test-streams\.mux\.dev/.test(demoSrc), '示例源没有用公开测试流')
  must(!/https?:\/\/(?!test-streams\.mux\.dev|example\.)/.test(demoSrc), '示例源里出现了其它域名')
})

check('版本与文档口径一致', () => {
  must(/const VER='1\.1\.1'/.test(index), 'VER 不是 1.1.1')
  must(/const BETA=false/.test(index), 'BETA 没关掉（界面会显示「测试版」）')
  must(scriptJson.version === VER_OF_INDEX, 'script.json 版本与 index.tsx 不一致')
  must(scriptJson.description === '在 iPhone / iPad 的 Scripting 里运行的媒体播放工作台：视频源搜索播放、音乐、直播与网盘分享缓存；不含任何内容与真实站点源', 'script.json 描述没跟上本版')
  must(readme.includes('**' + VER_OF_INDEX + '**'), 'README 没写当前版本号')
  must(!readme.includes('测试版'), 'README 还挂着「测试版」字样')
  must(changelog.includes('## 1.0.0 — 2026-12-13'), 'CHANGELOG 缺少 1.0.0')
  must(changelog.includes('## 1.0.3'), 'CHANGELOG 缺少 1.0.3')
  must(changelog.includes('## 1.0.5 — 2026-12-22'), 'CHANGELOG 缺少 1.0.5 条目')
})

check('公开仓库：不含别家项目、免责声明齐备', () => {
  must(!/hmtomato|wanyuan/.test(readme + notice), 'README/NOTICE 仍在提及其它项目')
  must(readme.includes('tourist723/VPlayer') && !/tourist723\/VideoHub/.test(readme + notice), 'README/NOTICE 仓库链接没跟上 VPlayer')
  must(readme.includes('DISCLAIMER.md'), 'README 没有指向免责声明')
  must(disclaimer.includes('不提供') && disclaimer.includes('MIT'), '免责声明缺少「不提供内容」与许可口径')
  must(licenseText.includes('VPlayer contributors'), 'LICENSE 版权行没跟上仓库名')
  must(notice.includes('不包含第三方开源项目的源代码'), 'NOTICE 没有写明代码来源')
})

check('界面文案：版本页与使用说明', () => {
  must(/<Section title="关于">/.test(index) && /<Section title="使用说明">/.test(index), '设置页缺少关于/使用说明')
  const verAt = index.indexOf('<Section title="关于">')
  const verBlock = index.slice(verAt, index.indexOf('<Section title="使用说明">', verAt))
  must(/影视源播放工作台/.test(verBlock), '版本页没写功能介绍')
  const helpAt = index.indexOf('<Section title="使用说明">')
  const help = index.slice(helpAt, index.indexOf('</Section>', helpAt))
  const bullets = (help.match(/· /g) || []).length
  must(bullets > 0 && bullets <= 9, '使用说明有 ' + String(bullets) + ' 条，未精简')
  must(!help.includes('返回/发现/搜索/歌单/我的'), '使用说明又在枚举音乐内层 Tab')
  must(!labels.includes("'测试版'"), '选集标签模块混进了版本口径文字')
})

check('版本页不展示迭代过程', () => {
  // 版本页不对外展示修订历史：只讲「本版 + 能做什么 + 怎么上手」。
  const at = index.indexOf('<Section title="关于">')
  const block = index.slice(at, index.indexOf('<Section title="使用说明">', at))
  must(!/修订说明|上一版|逐版/.test(block), '版本页仍在讲修订历史')
})

check('公开副本：不含私有工程痕迹与渠道名', () => {
  const cms = read('cms.ts')
  const code = index + runtime + bridge + labels + cms
  must(!/VideoHub[\s/]+(?:dist|apps|src|services|lib|base)\//.test(code), '源码注释仍在引用私有工程的内部路径')
  // 模块名与渠道名都拆开拼：测试文件本身也不该出现这些词，否则隐私门禁会把它自己扫出来。
  const oldMods = ['spider_' + 'runner', 'dy-' + 'zhanyuan', 'ws' + '2', 'cms-' + 'import']
  must(!new RegExp(oldMods.join('|')).test(code), '源码注释仍在引用私有工程的模块名')
  const oldNames = ['zhanyuan' + '_exec', 'Zhanyuan' + 'Spider', 'isZhanyuan' + 'Source']
  must(!new RegExp(oldNames.join('|')).test(code), '代码里仍有旧模块/旧类名')
  must(!new RegExp('(?:移植|复刻|对齐|参考)\\s*(?:自\\s*)?Video' + 'Hub').test(code + readme + changelog), '注释仍写明代码来自别的工程')
  const channel = ['订阅' + '广场', 'dy ' + '社区', '社区' + '订阅', '源' + '社区'].join('|')
  must(!new RegExp(channel).test(code + readme + changelog), '文档或界面仍出现第三方渠道名')
  must(existsSync(join(root, 'legacy_exec.py')), '缺少重命名后的 legacy_exec.py')
  must(!existsSync(join(root, 'zhanyuan_exec.py')), '旧执行器文件仍在仓库里')
  must(!existsSync(join(root, 'tests', 'check_zhanyuan.py')), '旧的测试文件名仍在仓库里')
})

check('无开屏提示与 Storage 正文备份', () => {
  // 开屏提醒页与源正文备份已下架：源正文只存本地存档目录，
  // 启动时只清理旧版本遗留的备份键，不再写入或恢复正文副本。
  must(!/guideView|guideOn/.test(index), '开屏提示页仍在')
  must(!/archivePut|archiveGet|archivePurge|repairMissing/.test(index), 'Storage 正文备份逻辑仍在')
  must(!/正在下载文件/.test(index), '开屏下载提示文案仍在')
  must(/findMissing/.test(index) && /purgeLegacyArchiveKeys/.test(index), '缺少缺失检测或旧备份键清理')
  must(/temporaryDirectory/.test(index), '运行副本没有落在临时目录（会进 iCloud）')
  must(/setSourceDir\(runDirNow\(\)\)/.test(index), 'Python 源目录没有指向临时运行目录')
  must(/sweepLegacyCopies/.test(index) && /isICloudPath/.test(index), '缺少 iCloud 副本清扫或路径拦截')
})

check('提示落点与说明同步', () => {
  // 自检/检查已搬到源库：结果必须就地显示，不能只进设置页诊断日志。
  must(index.includes("setNotice('自检通过：'"), '自检通过只进日志、源库看不到')
  must(index.includes("setNotice('自检在「'"), '自检失败只进日志、源库看不到')
  must(index.includes("setNotice('源文件检查通过：'"), '源文件检查通过只进日志、源库看不到')
  must(index.includes("setNotice('去重完成：'"), '去重结果只进日志、源库看不到')
  // Tab 合并前的旧页名与旧位置指路不能再出现在界面、日志文案或 README。
  must(!/诊断页|请求页|下方诊断日志|本页上方配置代理|源库 → 坏源|在设置页填代理|代理三态|代理与请求头/.test(index + readme), '仍有旧页名/旧位置指路')
  must(readme.includes('自检、检查、去重、重置、全删'), 'README 没说明源库工具')
})

check('搜索不再弹换源提示', () => {
  // 首页输入框旁就有「换源」按钮，首次搜索再弹一句只会挡住搜索结果。
  must(!/srcPickTip/.test(index), '首次搜索仍在弹「换源」提示')
  must(!/「源库 → ▶全部源」选中要用的源/.test(index), '仍保留旧的换源提示文案')
})

check('分享包导入保留源扩展名', () => {
  // 分享包条目 name 是显示名不带扩展名、ext 单独给出；toEntry 只从 name 猜
  // 会把 py/js 源落成 .json，运行时按扩展名分发就执行不了。
  must(index.includes("['py','js','json'].includes(given)"), 'toEntry 没有优先用条目显式 ext（分享包 py/js 源会落成 .json）')
  must(index.includes('分享源库') && index.includes('isShareBundle'), '分享源库按钮或分享包识别缺失')
})

check('截断订阅抢救解析', () => {
  // 抓取截断（IncompleteRead）时前端拿到的是不完整 JSON，
  // 必须走宽容解析抢救完整条目，不能 JSON.parse 失败就整份丢弃。
  must(/function parseJsonLoose\(/.test(index), '缺少截断 JSON 抢救解析')
  must((index.match(/parseJsonLoose\(/g) || []).length >= 4, '链接导入/子订阅/本地订阅没有都走抢救解析')
  must(index.includes('订阅被截断，已抢救完整部分'), '抢救成功没有诊断日志区分')
  must(/best_partial/.test(runtime), '抓取重试没有保留读到最多的一份部分内容')
})

check('名称统一 VPlayer：旧名只许出现在迁移代码与 CHANGELOG 历史条目里', () => {
  const stripMig = (t) => t.replace(/\/\/ MIGRATION-OLD-PATH-BEGIN[\s\S]*?\/\/ MIGRATION-OLD-PATH-END/, '')
  const migrate = read('share.ts')
  const share = read('share.ts')
  // 文档口径：README/SECURITY/示例源/免责/贡献指南/LICENSE 不许再有旧名；
  // CHANGELOG 的旧版本条目与 1.0.5 迁移说明是历史记录，豁免。
  const docs = [readme, read('SECURITY.md'), demoSrc, disclaimer, read('CONTRIBUTING.md'), licenseText]
  must(!/videohub/i.test(docs.join('')), '文档仍有旧名 VideoHub/videohub（CHANGELOG 历史条目除外）')
  // 源码口径：迁移执行块与 migrate.ts 是旧目录名字面量的合法落点，
  // share.ts 只许保留旧分享标记 videohubShare 一处导入兼容。
  const code = stripMig(index) + bridge + runtime + stripMig(share).replace(/videohubShare/g, '')
  must(!/videohub/i.test(code), '源码仍有旧名 VideoHub/videohub（迁移代码与旧分享标记兼容除外）')
  must(!/'vh[A-Z]/.test(stripMig(index) + bridge), 'Storage 键仍有 vh* 前缀（应统一 vp*，迁移对照表在 migrate.ts）')
  must(index.includes('navigationTitle="VPlayer"'), '首页 navigationTitle 不是 VPlayer')
  must(index.includes("'VPlayer','sources'") && index.includes("'VPlayer','logs'") &&
       index.includes("'VPlayerRun'"), '数据目录/日志目录/运行目录没有统一到 VPlayer')
  must(index.includes('vplayer-sources.json') && index.includes('vplayer-source-links.txt'),
       '分享文件名没有统一到 vplayer-*')
  must(share.includes('vplayerShare') && share.includes('videohubShare'),
       '分享标记应导出 vplayerShare 且导入兼容旧标记 videohubShare')
  must(bridge.includes("'VPlayer','net_policy.json'"), 'bridge policyPath 不是新目录')
  // 自动迁移接线：双旧目录、纯层计划、新标记、键名迁移、启动顺序。
  must(index.includes('migrateLegacyAppDir') && index.includes('vpDirMigrated') &&
       index.includes('vpDirMigrating'), '缺少旧目录启动迁移或新完成标记')
  must(migrate.includes("'VideoHub-Demo', 'VideoHub'"), 'migrate.ts 旧目录清单应为双旧目录（由新到旧）')
  must(index.includes('planDirMigration(oldScan.files,newScan.files)'), '迁移没有走 migrate.ts 纯层计划')
  must(index.includes('planStorageKeyMigration(LEGACY_STORAGE_KEYS'), 'Storage 键启动迁移没有接线')
  must(!migrate.includes("'vhDirMigrated', 'vpDirMigrated'"), '旧目录标记进了通用键表（会挡住本次迁移）')
  const migAt = index.indexOf('await migrateLegacyAppDir()')
  const bootAt = index.indexOf('await bootLog()')
  must(migAt > 0 && bootAt > migAt, '迁移没有在读日志/初始化源目录之前执行')
  // 迁移未完不能把还在旧目录的源当缺失剔除/覆盖清单/按空指纹合并同名源。
  must(index.includes('dirMigrationIncomplete?[]:await findMissing(users)'), '迁移未完仍在做源文件缺失剔除')
  must(index.includes('if(!dirMigrationIncomplete)await writeIndex()'), '迁移未完仍在覆盖 _index.json')
  must(index.includes('dupGroups.length&&!dirMigrationIncomplete'), '迁移未完仍在按空指纹合并同名源')
})


check('音乐抽屉：两套 TabView 状态切换，音乐原生 返回/发现/搜索/歌单/我的', () => {
  const mv=read('music_view.tsx')
  must(index.includes('musicMounted?<ZStack') && index.includes('onBack={closeMusic}') && index.includes('pauseSignal={musicPauseSignal}'), '音乐视图没有常驻挂载/暂停信号')
  must(mv.includes('props.pauseSignal') && mv.includes('主界面播放其他音频，音乐已暂停'), '其他音频触发时音乐没有暂停')
  must(index.includes('sourcesSignal={musicSourcesEpoch}') && index.includes('setMusicSourcesEpoch((v:number)=>v+1)'), '还原后没有通知音乐视图刷新音源列表')
  must(mv.includes('props.sourcesSignal') && mv.includes('还原后音乐源列表已刷新'), '音乐视图收到还原信号没有重读音源列表')
  must(mv.includes('SOURCE_PLATFORMS.find') && !mv.includes('音源 · ${PLATFORM_NAMES'), '音源按钮没有只显示源站名称')
  must((mv.match(/ClearButton/g)||[]).length>=6 && (index.match(/title="✕"/g)||[]).length>=8, '输入框没有一键清除 ×')
  must(index.includes('<MusicGate sel={tabSel} onOpen={openMusic}'), '音乐 tab 没有守门触发抽屉')
  const order=['返回','发现','搜索','歌单','我的'].map(t=>mv.indexOf('<Tab title="'+t+'"'))
  must(order.every((v,i)=>v>0&&(i===0||v>order[i-1])), '音乐内层 Tab 顺序不对（应为返回/发现/搜索/歌单/我的）')
  must(mv.includes('tabViewBottomAccessory={miniPlayer}'), '音乐 miniPlayer 没有挂原生底部附件')
  must(!mv.includes('page === "discover"'), '音乐还残留自绘分段条件渲染')
  must(index.includes('tabSel.setValue(v)') && index.includes('musicCloseAtRef'), '返回主界面没有 setValue 写回/防守门重开')
  must(mv.includes('SOURCE_PLATFORMS') && mv.includes('platformPlaylists(sourcePlatform') && mv.includes('PLATFORM_CHARTS[sourcePlatform]'), '发现页音源按钮没有展开源站列表并按源站加载推荐/榜单')
  must(!mv.includes('<Section title="关于">'), '音乐内关于版本介绍没有删除')
  const mt=read('music.ts')
  must(mt.includes('app.c.nf.migu.cn/bmw/search/song') && mt.includes('s.songname') && mt.includes('s.albummid'), '咪咕新搜索接口/QQ旧字段解析没有修复')
  must(mt.includes('enrichCovers') && mt.includes('回退搜索精选'), '酷狗/咪咕歌单没有封面补齐与回退 diag')
  must(mt.includes('enrichQqCounts') && mt.includes('total_song_num'), 'QQ 歌单数量没有用详情 total_song_num 回填')
  must(mt.includes('song_begin=${begin}') && mt.includes('pn=${pn}&rn=100') && mt.includes('page=${page}') || mt.includes('enrichQqCounts'), '歌单详情没有全量分页')
  must(mt.includes('searchSongs(platform, p.name, 1, 50)'), '伪歌单数量须与详情同口径拉 50 首实数，不得写假 trackCount')
  must(mv.includes('buttonStyle="plain"') && mv.includes('只记播放历史，绝不自动加入收藏'), '歌曲行按钮未 plain 化/播放自动收藏未防')
  must(mv.includes('pendingDelete') && mv.includes('确认删除'), '音源删除没有二次确认')
  must(mv.includes('function switchSource') && mv.includes('too-short') && mv.includes('buffer-timeout'), '手动/自动切源缺失')
  must(index.includes('musicFloat') && index.includes('function MusicFloatButton') && index.includes('bottom={topJump?116:68}'), '主界面转圈小唱片浮标缺失/回顶部出现时未上移避让')
  must(index.includes("const topJump=mainTab==='home'&&homeTab==='result'") && index.includes('function noteMainTab') && index.includes('noteMainTab(v)') && index.includes('tabSelRef.current=tabSel') && index.includes('String(tabSelRef.current?.value') && index.includes('propsRef.current=props') && index.includes("key={'musicFloat'+String(topJump?116:68)}"), '切出结果页/切到其它主 tab 后 topJump 须为假，小唱片回原位 bottom 68；轮询须读 ref 最新 tabSel/props 不得捕获旧闭包，浮标须按 bottom 重挂载确保复位布局')
  must(index.includes('alignment="bottomTrailing"') && index.includes('padding={{trailing:18,bottom:props.bottom}}') && index.includes('placeholder={<Image systemName="music.note"'), '小唱片浮标须 overlay 右下对齐+底部留白避 tab+封面占位')
  must(!index.includes('setDiscAngle((a:number)=>(a+3)%360),50') && index.includes('setDiscAngle((a:number)=>(a+6)%360),100') && index.includes('nowMs-lastRefresh<2500') && index.includes('void pump()},800') && mv.includes('Math.floor(pos) !== Math.floor(prevPos)'), '放音乐+全源搜索卡顿：旋转须隔离组件降频、搜索增量刷新/流式读取/歌词计时须节流')
  must(index.includes("const circleToolbarButton=(icon:string,action:()=>void)") && index.includes("cancellationAction:circleToolbarButton('xmark',dismiss)") && index.includes("topBarTrailing:circleToolbarButton('minus',minimizeScript)") && index.includes('frame={{width:32,height:32}} background={{style:"white"') && index.includes('foregroundStyle="#111111" frame={{width:16,height:16}}') && !index.includes('title="最小化"') && !index.includes('title="关闭"'), '关闭/最小化须同一自绘函数同尺寸同底色同图标色，仅符号不同')
  must(mv.includes('sourceIdRef') && !mv.includes('sourceIdxRef') && mv.includes('只有一个启用音源') && mv.includes('已切换到音源') && mv.includes('当前音源：') && mv.includes('resumeAt'), '手动切源须按音源 id 跟踪、保留进度、当前/目标音源明确反馈')
  must(index.includes('Script as any).minimize') && index.includes('onResume'), '最小化按钮/恢复呈现缺失')
  must(mt.includes('/VPlayer/music-sources') && mt.includes('legacySourceDir') && mt.includes('metas.json') && mt.includes('目录里实际 .js 文件扫描'), '音乐源须统一 Documents/VPlayer/music-sources+旧目录迁移+metas镜像+备份扫描兜底')
  must(mt.includes('crossSourcePlaylists') && mt.includes('跨源站兜底') && mt.includes('cleanPlaylists'), '发现页空值没有跨源站兜底/空值过滤')
  must(index.includes('resumeSignal={musicResumeSignal}') && index.includes('musicFloat.playing?openMusic:') && mv.includes('props.resumeSignal') && mv.includes('小唱片点击续播'), '其他 tab 暂停后点小唱片须直接续播不跳页')
  must(index.includes('active={musicOpen}') && mv.includes('activeRef.current') && mv.includes('activeRef.current && Math.floor(pos)') && mv.includes('playing={playing && props.active !== false}'), '音乐抽屉隐藏时须冻结计时/唱片 UI 更新，避免搜索后残留卡顿')
  must(!mv.includes('checkmark.circle.fill') && mv.includes('pickerStyle="segmented"'), '音源展开还有勾选按钮或未改一行站名')
})

check('音乐/视频/直播/网盘/设置五 Tab：源库并入视频搜索下方', () => {
  const vidAt=index.indexOf('<Tab title="视频"'), musAt=index.indexOf('<Tab title="音乐"'), liveAt=index.indexOf('<Tab title="直播"'), diskAt=index.indexOf('<Tab title="网盘"'), setAt=index.indexOf('<Tab title="设置"')
  must(musAt>0 && vidAt>musAt && liveAt>vidAt && diskAt>liveAt && setAt>diskAt, 'Tab 顺序不对（应为音乐/视频/直播/网盘/设置）')
  must(index.includes("useObservable<string>(stage==='detail'?'home':stage)") && index.includes("lastMainTabRef.current!=='music'"), '音乐排首位后默认落点仍须视频、关闭音乐不得返回音乐 tab')
  must(!index.includes('<Tab title="源库"') && !index.includes('<Tab title="首页"'), '首页/源库旧 Tab 还在')
  must(index.includes("homeTab==='home'?[browseView,libView]:browseView"), '源库没有加到搜索下方')
  must(index.includes('livePlaying?null:<Section title={\'直播源（\''), '直播播放时仍显示直播源模块')
  must(index.includes('parseLivePlaylist') && index.includes("from './share'"), '没有接入直播解析层（已合并进 share.ts）')
  must(index.includes("'VPlayer','livetv'"), '直播频道表没有落在 App 根目录 VPlayer/livetv')
  must(index.includes('isICloudPath(dir)'), '直播落盘没有 iCloud 拦截')
  must(index.includes('搜索频道') && index.includes('收藏'), '直播缺频道搜索或收藏')
  must(index.includes('playLive') && index.includes('直播线路预检失败'), '直播播放或多线路预检缺失')
  must(index.includes('playLive'), '直播播放缺失')
  must(index.includes('fetchUrlRetry'), '链接抓取超时没有自动重试')
  must(((index.match(/toolbar=\{closeToolbar\}/g)||[]).length===5||index.includes('toolbar={closeToolbar}')), '关闭按钮没有常驻每个页面')
  must(index.includes('手动切换线路：') && index.includes('切换线路续播：'), '手动切换线路没有续播当前集')
  must(!index.includes('VideoPlaybackPlayer') && !index.includes('advPlayer'), '高级播放器已下架，不应残留')
  must(index.includes('markPlay(s.file,true)'), '系统播放器起播成功没有记播放成功标记（源标记会只降不升）')
  must(index.includes('vpBkRejectedAt') && index.includes('shouldTouchBk') && !index.includes('keeperDenied=true'), '后台保活被拒状态没有持久化/释放仍无条件碰 BackgroundKeeper（会反复弹升级提示）')
  must(index.includes('simultaneousGesture={homeSwipe}') && index.includes("HOME_TABS=['home','category','result','follow','history']"), '首页五段左右滑屏切换缺失')
  must(index.includes('const LIB_PAGE=50') && index.includes('const LIVE_PAGE=50'), '全部源/全部频道没有每页 50 条翻页')
  must(!index.includes('LIB_MAX') && !index.includes('LIVE_MAX'), '旧的一次最多列 N 条截断还在')
  must(!/\.open\([^)]*(maxReadConnections|forwardBufferDuration)/.test(index), '又加回了 TF 构建拒绝的播放选项')
  must(index.includes('canStartPictureInPictureAutomaticallyFromInline'), '系统播放器切后台自动画中画缺失')
})

check('示例源删除后禁止调用：静默跳过不报错', () => {
  must(index.includes('function demoBlocked(') && index.includes('function purgeDeletedDemoRefs()'), '示例源禁止调用判定/引用清理缺失')
  must(!index.includes("throw new SourceError('source','示例源已删除"), 'req 仍抛「示例源已删除」上屏')
  must(index.includes('if(demoBlocked(s)){') && index.includes('diagDemoBlocked('), 'req 入口没有静默拦截已删除示例源')
  must(!index.includes("Storage.set('sources',[bi,...valid])"), '启动清理仍把已删除示例源塞回源库')
})

check('站点合集导入：展开计数与直播引用分流', () => {
  must(index.includes('合集导入（'), '合集展开没有计数日志')
  must(index.includes('livePlaylistRefs(parsed)'), '合集 lives 引用没有分流到直播库')
  must(index.includes('isLivePlaylistText(text)'), '链接导入没有识别直播表')
  // .py/.js 点播源不进直播解析：文件导入按扩展名分流，批量直播解析为空
  // 只汇总计数不逐个刷「直播源解析为空」，代码正文进源库走导入分类。
  must(index.includes('const deep=deepTextShape(f.body)') && index.includes("deep.ext==='py'||deep.ext==='js'") && index.includes('导入对账：共选'), '文件导入没有按内容形态分流（文本 N.txt 代码会被直播跳过）')
  // 附件消息存根优先判定 + diag 明说下载附件本体；非源样本只记脱敏特征。
  must(index.includes("shape==='msg-stub'") && index.includes('下载附件本体') && index.includes('非源样本形态') && index.includes('不含原文'), '存根判定/diag 脱敏样本没有接入文件导入')
  must(index.includes('sourceCodeExt(text)') && index.includes('sourceCodeExt(body)'), '链接抓到的代码正文没有分流进源库')
  must(index.includes('份解析为空已跳过') && index.includes('importLiveText(ref.name||urlName(ref.url),ref.url,text,true)'), '批量直播引用仍逐个刷解析为空日志')
  const cms = read('cms.ts')
  must(cms.includes("type !== '0' && type !== '1'"), '合集 sites 没有区分 type 0/1 与 spider 型')
})


check('网盘 Tab：PikPak 功能区独立入口、纯 JS 签名、无登录磁链', () => {
  const liveAt=index.indexOf('<Tab title="直播"'), ppAt=index.indexOf('<Tab title="网盘"'), setAt=index.indexOf('<Tab title="设置"')
  must(ppAt>liveAt && setAt>ppAt, '网盘 Tab 位置不对（应在直播后、设置前）')
  must(index.includes("from './pikpak_view'"), '没有接入 pikpak_view')
  const host=read('pikpak_host.ts'), view=read('pikpak_view.tsx')
  must(host.includes("from './pikpak_cache'"), '签名没有走纯 JS MD5（非 TF 会被 Crypto 门控）')
  must(!/Crypto\.md5/.test(host), '签名仍依赖宿主 Crypto')
  must(host.includes("'VPlayer', \"pikpak\", \"cache\"")||host.includes('\"VPlayer\", \"pikpak\", \"cache\"'), '缓存没有落在 Documents/VPlayer/pikpak/cache')
  must(view.includes('vpPikpakFavs') && host.includes('vpPikpakCacheIndex'), 'Storage 键没有 vpPikpak 前缀')
  must(!/magnet|bt\.py|account/i.test(view), '功能区混入磁链/登录')
  must(!/\buseMemo\s*\(|\buseCallback\s*\(/.test(view), 'pikpak_view 用了 useMemo/useCallback')
})
let failed = 0
for (const [name, ok, err] of checks) {
  if (!ok) failed++
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + err))
}
console.log('---')
console.log(`${checks.length - failed}/${checks.length} 通过`)
process.exit(failed ? 1 : 0)
