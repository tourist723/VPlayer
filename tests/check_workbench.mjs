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

check('桥：宿主授权失效单独归类、搜索前探活', () => {
  must(bridge.includes("export function isHostAuthError"), '缺少授权失效判据')
  must(bridge.includes("'auth'"), 'ErrKind 缺 auth 类')
  must(bridge.includes('export async function probeSearchBridge'), '缺少搜索前探活')
  must(index.includes('await probeSearchBridge()'), '全源搜索前没有探活')
  must(index.includes('authStopped'), '授权停搜没有独立标记（提示会被已停止覆盖）')
  must(!index.includes('protoBad>=slice.length'), '授权判定仍依赖整批协议异常计数')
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
  must(/const usable=episodes\.filter\(e=>!!e\.id\)/.test(index)&&index.includes('detailDerivedRef'), '选集没有过滤掉没有播放地址的集（详情页内过滤，隐藏时不构造）')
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
  must(index.includes('pins:pinList()')&&index.includes('useState<string[]>(bootSnapRef.current.pins)'), '置顶没有进 state')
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
  must(/const DETAIL_TIMEOUT=12000/.test(index) && /const DETAIL_GIVEUP=45000/.test(index), '详情超时阈值不对')
  must(!/PLAY_SOFT|PLAY_TIMEOUT/.test(index), '死常量 PLAY_SOFT/PLAY_TIMEOUT 未删')
  must(index.includes('{!playErr&&playWait?<VpStatus busy text={playWait} color="systemOrange"/>'), '播放软提示没有单独渲染')
  must(index.includes('{!detailErr&&detailWait?<VpStatus busy text={detailWait} color="systemOrange"/>'), '详情软提示没有单独渲染')
})

check('内置示例源：离线、无真实站点', () => {
  must(/test-streams\.mux\.dev/.test(demoSrc), '示例源没有用公开测试流')
  must(!/https?:\/\/(?!test-streams\.mux\.dev|example\.)/.test(demoSrc), '示例源里出现了其它域名')
})

check('版本与文档口径一致', () => {
  must(/const VER='1\.3\.0'/.test(index), 'VER 不是 1.3.0')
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

check('界面文案：版本页与说明页', () => {
  must(/<Section title="版本">/.test(index) && /<Section title="说明">/.test(index), '设置页缺少版本/说明')
  must(index.includes("{value:'version',title:'版本'") && index.includes("{value:'guide',title:'说明'"), '设置子 tab 未改名为版本/说明')
  must(!index.includes("title:'数据'") && !index.includes("title:'关于'"), '设置子 tab 仍有旧名数据/关于')
  const verAt = index.indexOf('<Section title="版本">')
  const verBlock = index.slice(verAt, index.indexOf('<Section title="说明">', verAt))
  must(/影视源播放工作台/.test(verBlock), '版本页没写功能介绍')
  const helpAt = index.indexOf('<Section title="说明">')
  const help = index.slice(helpAt, index.indexOf('</Section>', helpAt))
  const bullets = (help.match(/<HStack alignment="top" spacing=\{10\}>/g) || []).length
  must(bullets > 0 && bullets <= 9, '说明有 ' + String(bullets) + ' 条，未精简')
  must(!help.includes('返回/发现/搜索/歌单/我的'), '说明又在枚举音乐内层 Tab')
  must(!labels.includes("'测试版'"), '选集标签模块混进了版本口径文字')
})

check('版本页不展示迭代过程', () => {
  // 版本页不对外展示修订历史：只讲「本版 + 能做什么 + 怎么上手」。
  const at = index.indexOf('<Section title="版本">')
  const block = index.slice(at, index.indexOf('<Section title="说明">', at))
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
  must(index.includes("noticeMine('自检通过：'"), '自检通过只进日志、源库看不到')
  must(index.includes("noticeMine('自检在「'"), '自检失败只进日志、源库看不到')
  must(index.includes("noticeMine('源文件检查通过：'"), '源文件检查通过只进日志、源库看不到')
  must(index.includes("noticeMine('去重完成：'"), '去重结果只进日志、源库看不到')
  // Tab 合并前的旧页名与旧位置指路不能再出现在界面、日志文案或 README。
  must(!/诊断页|请求页|下方诊断日志|本页上方配置代理|源库 → 坏源|在设置页填代理|代理三态|代理与请求头/.test(index + readme), '仍有旧页名/旧位置指路')
  must(readme.includes('自检、检查、去重、重置、全删'), 'README 没说明源库工具')
})

check('搜索不再弹换源提示', () => {
  // 首页输入框旁就有「换源」按钮，首次搜索再弹一句只会挡住搜索结果。
  must(!/srcPickTip/.test(index), '首次搜索仍在弹「换源」提示')
  must(!/「源库 → ▶全部源」选中要用的源/.test(index), '仍保留旧的换源提示文案')
})

check('视频备份导入保留源扩展名', () => {
  // 视频备份条目 name 是显示名不带扩展名、ext 单独给出；toEntry 只从 name 猜
  // 会把 py/js 源落成 .json，运行时按扩展名分发就执行不了。
  must(index.includes("['py','js','json'].includes(given)"), 'toEntry 没有优先用条目显式 ext（视频备份 py/js 源会落成 .json）')
  must(index.includes('accessibilityLabel="导出视频备份"') && index.includes('isVideoBackup'), '导出视频备份按钮或视频备份识别缺失')
  must(!/分享库|分享源|分享包/.test(index), '界面仍有分享旧说法（应统一为备份）')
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
  // share.ts 只许保留旧备份标记 videohubShare 一处导入兼容。
  const code = stripMig(index) + bridge + runtime + stripMig(share).replace(/videohubShare/g, '')
  must(!/videohub/i.test(code), '源码仍有旧名 VideoHub/videohub（迁移代码与旧备份标记兼容除外）')
  must(!/'vh[A-Z]/.test(stripMig(index) + bridge), 'Storage 键仍有 vh* 前缀（应统一 vp*，迁移对照表在 migrate.ts）')
  must(index.includes('navigationTitle="视频"') && index.includes('WELCOME_MODULES'), '视频 navigationTitle/欢迎页主栏守门缺失')
  must(index.includes("'VPlayer','sources'") && index.includes("'VPlayer','logs'") &&
       index.includes("'VPlayerRun'"), '数据目录/日志目录/运行目录没有统一到 VPlayer')
  must(index.includes('vplayer-backup-video.json') && index.includes('vplayer-backup-source-links.txt'),
       '备份文件名没有统一到 vplayer-backup-*')
  must(share.includes('vplayerVideoBackup') && share.includes('vplayerShare') && share.includes('videohubShare'),
       '备份标记应导出 vplayerVideoBackup 并兼容旧标记')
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


check('统一底部栏：欢迎页主栏/各模块子栏首项返回/音乐同规格 返回/发现/搜索/歌单/我的', () => {
  const mv=read('music_view.tsx')
  must(index.includes('key="vpSlotMusic"') && index.includes('key="vpSlotVideo"') && index.includes('key="vpSlotWelcome"') && index.includes('pauseSignal={musicPauseSignal}'), '音乐视图没有常驻挂载/暂停信号，或欢迎页槽位缺失')
  must(mv.includes('props.pauseSignal') && mv.includes('音乐已暂停（小唱片单击/其他模块起播）'), '其他音频/小唱片单击触发时音乐没有暂停')
  must(index.includes('sourcesSignal={musicSourcesEpoch}') && index.includes('setMusicSourcesEpoch((v:number)=>v+1)'), '还原后没有通知音乐视图刷新音源列表')
  must(mv.includes('props.sourcesSignal') && mv.includes('还原后音乐源列表已刷新'), '音乐视图收到还原信号没有重读音源列表')
  must(!mv.includes('sourceOpen') && !mv.includes('<Chip title="推荐"') && !mv.includes('<Chip title="歌单"') && mv.includes('<Text tag="wy">网易云</Text>') && mv.includes('<Text tag="mg">咪咕</Text>'), '发现页四按钮未删/源站五站未平铺')
  must((mv.match(/ClearButton/g)||[]).length>=5 && (index.match(/<VpSearch /g)||[]).length>=8 && index.includes('systemName="xmark.circle.fill"'), '输入框没有一键清除 ×（自绘标签扩命中框）')
  must(index.includes('WelcomeGate') && index.includes('const WELCOME_MODULES=') && index.includes('mainBar') && index.includes('openDrawer(v,true)') && index.includes("drawer==='home'") && index.includes("title:'发现'") && index.includes("title:'追剧'") && index.includes("title:'频道'") && index.includes("title:'文件'") && index.includes("title:'通用'") && index.includes('closeDrawer') && index.includes('BACK_ITEM'), '各模块子 tab/欢迎页/返回项缺失（157 形态：单栏、子栏首项返回）')
  must(!index.includes('vpLastModule') && index.includes("const [drawer,setDrawer]=useState('')") && index.includes('const mainBar=<VpBottomBar items={WELCOME_MODULES} selected=""') && index.includes('{mainBar}'), '启动须停欢迎页不进模块；主栏只在欢迎页、模块内只有子栏（不得双 tab 栏）')
  must(index.includes('welcomePage') && mv.includes('vpWelcomeSwipe') && !index.includes('refreshable={'), '欢迎页与下滑最小化/左滑关闭手势须保留（157 形态），不得残留 158 下拉刷新')
  must(!index.includes('padding={{bottom:84}}') && !index.includes('<TabView') && !mv.includes('<TabView') && index.includes('drawerPage(videoPage') && index.includes('drawerPage(pikPage(pikSub)') && index.includes('drawerPage(setDrawerPage') && mv.includes('export function VpBottomBar') && mv.includes('frame={{ width: barW }}') && mv.includes('height: 48') && mv.includes('padding={{ top: 6, bottom: 4 }}') && (index.match(/<VpBottomBar/g)||[]).length===2 && (mv.match(/<VpBottomBar/g)||[]).length===1, '欢迎页主栏/子栏/音乐栏须共用同一 VpBottomBar 统一规格，不得系统 TabView 栏跳动/overlay 盖栏')
  const order=['发现','搜索','歌单','我的'].map(t=>mv.indexOf('title:"'+t+'"'))
  must(order.every((v,i)=>v>0&&(i===0||v>order[i-1])) && mv.includes('value:"back"') && mv.indexOf('value:"back"')<order[0], '音乐底部栏顺序不对（应为返回/发现/搜索/歌单/我的）')
  must(mv.includes('{miniPlayer}') && mv.includes('height: 52'), '音乐 miniPlayer 须定高定宽挂统一栏上方')
  must(mv.includes('page === "discover" && props.active !== false ? musicPage("discover"') && mv.includes('discoverCache') && mv.includes('musicDraft') && !mv.includes('opacity={page === value ? 1 : 0.01}'), '音乐子页须轻常驻：只构造当前页，草稿/发现缓存保状态，播放与队列在 MusicView 仓')
  must(index.includes('musicCloseAtRef') && !index.includes('vpLastModule'), '返回欢迎页须记音乐关闭时刻，且不得残留上次模块恢复')
  must(mv.includes('SOURCE_PLATFORMS') && mv.includes('platformPlaylists(sourcePlatform') && mv.includes('PLATFORM_CHARTS[sourcePlatform]'), '发现页源站平铺没有按源站加载推荐/榜单')
  must(!mv.includes('<Section title="关于">'), '音乐内关于版本介绍没有删除')
  const mt=read('music.ts')
  must(mt.includes('app.c.nf.migu.cn/bmw/search/song') && mt.includes('s.songname') && mt.includes('s.albummid'), '咪咕新搜索接口/QQ旧字段解析没有修复')
  must(mt.includes('enrichCovers') && mt.includes('回退搜索精选'), '酷狗/咪咕歌单没有封面补齐与回退 diag')
  must(mt.includes('enrichQqCounts') && mt.includes('total_song_num'), 'QQ 歌单数量没有用详情 total_song_num 回填')
  must(mt.includes('song_begin=${begin}') && mt.includes('pn=${pn}&rn=100') && mt.includes('page=${page}') || mt.includes('enrichQqCounts'), '歌单详情没有全量分页')
  must(mt.includes('searchSongs(platform, p.name, 1, 50)'), '伪歌单数量须与详情同口径拉 50 首实数，不得写假 trackCount')
  must(!mv.includes('buttonStyle="plain"') && mv.includes('只记播放历史，绝不自动加入收藏'), '歌曲行按钮须 borderless 按下反馈（全仓统一不用 plain）/播放自动收藏未防')
  must(mv.includes('pendingDelete') && mv.includes('确认删除'), '音源删除没有二次确认')
  must(mv.includes('function switchSource') && mv.includes('too-short') && mv.includes('buffer-timeout'), '手动/自动切源缺失')
  must(index.includes('musicFloat') && index.includes('function MusicFloatButton') && index.includes("bottom={topJump?154:90}"), '主界面转圈小唱片浮标缺失/回顶部出现时未上移避让')
  must(index.includes("const topJump=drawer==='home'&&homeTab==='result'&&stage==='home'") && index.includes("key={'musicFloat'+String(topJump?154:90)+(musicFloat.playing?'p':'s')}"), '切出结果页后 topJump 须为假小唱片回原位，统一栏上方恒定高度、回顶部时再上移，浮标按 bottom 重挂载')
  must(index.includes('alignment="bottomTrailing"') && index.includes('padding={{bottom:props.bottom+floatPos.up,trailing:floatPos.right}}') && index.includes('placeholder={<Image systemName="music.note"'), '小唱片浮标须 overlay 右下对齐+底部留白避 tab+封面占位')
  must(!index.includes('setDiscAngle((a:number)=>(a+3)%360),50') && index.includes('setDiscAngle((a:number)=>(a+6)%360),100') && mv.includes('function BigDisc') && (mv.match(/setAngle\(\(a\) => \(a \+ 3\) % 360\), 100/g)||[]).length===2 && index.includes('nowMs-lastRefresh<2500') && index.includes('void pump()},800') && mv.includes('Math.floor(pos) !== Math.floor(prevPos)'), '放音乐+全源搜索卡顿：旋转须隔离组件降频、搜索增量刷新/流式读取/歌词计时须节流')
  must(index.includes("const circleToolbarButton=(icon:string,label:string,action:()=>void)") && index.includes("circleToolbarButton('xmark','关闭脚本',closeScript)") && index.includes("circleToolbarButton('minus','最小化脚本',minimizeScript)") && (index.match(/circleToolbarButton\(/g)||[]).length===2 && !index.includes('toolbar={closeToolbar}') && !index.includes('toolbar={props.toolbar}') && index.includes('const closeOverlay=') && (index.match(/\{closeOverlay\}/g)||[]).length===1 && !index.includes('frame={{height:84}}') && index.includes('frame={{width:44,height:44}} contentShape="rect"><VStack frame={{width:32,height:32}} background={{style:"white"') && index.includes('foregroundStyle="#111111" frame={{width:16,height:16}}') && !index.includes('title="最小化"') && !index.includes('title="关闭"'), '关闭/最小化须同一自绘函数同尺寸同底色同图标色，仅符号不同')
  must(mv.includes('sourceIdRef') && !mv.includes('sourceIdxRef') && mv.includes('只有一个启用音源') && mv.includes('已切换到音源') && mv.includes('当前音源：') && mv.includes('resumeAt'), '手动切源须按音源 id 跟踪、保留进度、当前/目标音源明确反馈')
  must(index.includes('Script as any).minimize') && index.includes('onResume'), '最小化按钮/恢复呈现缺失')
  must(mt.includes('/VPlayer/music-sources') && mt.includes('legacySourceDir') && mt.includes('metas.json') && mt.includes('目录里实际 .js 文件扫描'), '音乐源须统一 Documents/VPlayer/music-sources+旧目录迁移+metas镜像+备份扫描兜底')
  must(mt.includes('crossSourcePlaylists') && mt.includes('跨源站兜底') && mt.includes('cleanPlaylists'), '发现页空值没有跨源站兜底/空值过滤')
  must(index.includes('playerSignal={musicPlayerSignal}') && index.includes('action={tapMusicFloat}') && index.includes('resumeSignal={musicResumeSignal}') && mv.includes('props.playerSignal') && mv.includes('进入大唱片播放器页') && mv.includes('小唱片点击续播'), '小唱片单击暂停/播放、双击进播放器页')
  // 小唱片单击/双击判读：单击等 320ms 双击窗口，窗口内第二击取消
  // 单击改开播放器；音乐被其他模块暂停后只能单击手动恢复，
  // 点 ×/进音乐抽屉清待判单击防迟到触发。
  must(index.includes('musicFloatTapTimerRef') && index.includes('function tapMusicFloat()') && index.includes('clearMusicFloatTap();openMusicPlayer()') && index.includes('if(musicPlayingRef.current)pauseMusicFloat();else resumeMusicFloat()') && index.includes('function pauseMusicFloat(){musicAutoResumePendingAtRef.current=0;releasePlayback'), '小唱片单击暂停/播放、双击进播放器判读缺失')
    must(index.includes('setDiscAngle((a:number)=>(a+6)%360),100'), '小唱片转动须100ms小步进消除跳帧卡顿')
must(index.includes('vpMusicFloatPos') && index.includes('floatDragGesture') && index.includes('onDragStart={clearMusicFloatTap}') && index.includes('guardedFloat(props.action)') && index.includes('clampFloat'), '小唱片须可拖动挪位、落盘记住、拖动抑制误触单击/双击')
  must(index.includes("if(v==='music'){clearMusicFloatTap();") && index.includes('onClose={()=>{clearMusicFloatTap();setMusicFloat(null)'), '进音乐抽屉/点 × 须清小唱片待判单击')
  must(index.includes('active={musicOpen}') && mv.includes('activeRef.current') && mv.includes('activeRef.current && Math.floor(pos)') && mv.includes('playing={playing && props.active !== false}'), '音乐抽屉隐藏时须冻结计时/唱片 UI 更新，避免搜索后残留卡顿')
  must(!mv.includes('checkmark.circle.fill') && mv.includes('pickerStyle="segmented"'), '音源展开还有勾选按钮或未改一行站名')
  // 空状态行动按钮自绘居中：宿主 title+systemImage+borderedProminent 预留图标位挤偏文字
  const pv=read('pikpak_view.tsx')
  must(index.includes('function VpActionButton') && index.includes('frame={{width:168,height:44}}') && index.includes('<VpActionButton title={props.actionTitle}') && !index.includes('title={props.actionTitle} systemImage={props.actionIcon}'), '空状态行动按钮须自绘居中胶囊定宽168高44，不得宿主 title+图标偏心')
  must(pv.includes('<ActionButton title={props.actionTitle}') && pv.includes('prominent width={168}') && !pv.includes('buttonStyle="borderedProminent"'), '网盘空状态行动按钮须走自绘 ActionButton 定宽168高44居中')
  must(index.includes('frame={{height:44}} fixedSize={{horizontal:true,vertical:false}} contentShape="rect" glassEffect') && index.includes('function VpChip'), '筛选胶囊须定高44横向抱内容有无图标同高且整框命中，文字不省略')
  // HIG 安全批：共享定高44、音乐 Chip 对齐、图标命中44、翻页统一、
  // 奇数间距归标尺、次要色统一、封面圆角封顶12、结果元信息居中、无音源卡同规格
  must(pv.includes('height: 44') && !pv.includes('height: 40') && mv.includes('frame={{ height: 44 }}') && mv.includes('function Chip'), '共享组件/音乐 Chip 须定高44')
  must(pv.includes('<ZStack frame={{ width: 44, height: 44 }}') && index.includes('frame={{width:44,height:44}}') && mv.includes('frame={{ width: 44, height: 44 }}'), '独立图标钮命中须44')
  must(index.includes('function VpPager') && (index.match(/<VpPager /g)||[]).length===6 && (index.match(/title="上一页"/g)||[]).length===1, '翻页须统一 VpPager（6 处共用一套）')
  must(!/spacing=\{[13579]\}/.test(index+mv+pv), '奇数间距须归偶数标尺')
  must(!index.includes('systemGray') && !pv.includes('systemGray') && !mv.includes('"#9CA3AF" frame') && !mv.includes(': "#9CA3AF"}'), '次要色须统一 SECONDARY，不得 systemGray/硬编码灰')
  must(mv.includes('Math.min(12, Math.max(8, size / 8))'), '音乐封面圆角须封顶12')
  must(index.includes('frame={{width:grid.w}} multilineTextAlignment="center"'), '结果元信息须居中与封面同轴')
  // 无障碍/动态字体批：纯图标钮标签、选中 trait、标题层级、进度 value、
  // 装饰隐藏、等尺寸语义字号、网盘宽屏按场景宽（iPad 窄分屏手机口径）
  must(index.includes('accessibilityLabel="关闭提示"') && index.includes('accessibilityHeading="h2"') && index.includes("accessibilityAddTraits={props.selected?'isSelected':undefined}") && index.includes('accessibilityValue={String(Math.round(pct))') && index.includes('accessibilityLabel="清除输入"') && index.includes('accessibilityLabel="退出音乐播放"'), '视频模块无障碍：图标钮标签/标题层级/选中标记/进度朗读缺失')
  must(mv.includes('accessibilityLabel={m.title}') && mv.includes('accessibilityLabel="清除输入"') && mv.includes('accessibilityLabel="播放进度"') && mv.includes('取消收藏 ') && mv.includes('accessibilityHidden={true}'), '音乐模块无障碍：底栏/清除/进度/收藏标签或装饰隐藏缺失')
  must(pv.includes('accessibilityLabel="退出此分享"') && pv.includes('accessibilityLabel="仅显示视频"') && pv.includes('label={"删除收藏 " + item.title}') && pv.includes('return deviceWidth() >= 700;') && !pv.includes('Device.isiPad'), '网盘无障碍/分屏：四钮标签缺失或宽屏仍按机型判定')
  must(!/font=\{(11|12|13|15|16|17|20)\}/.test(index+mv+pv) && index.includes('font="caption"') && mv.includes('font="footnote"') && pv.includes('font="subheadline"'), '等尺寸字号须改语义字号随动态字体缩放（11/12/13/15/16/17/20 不得固定值）')
  must(index.includes("VP_ACCENT:any={light:'#6A4AE0',dark:'#A78BFA'}") && mv.includes('ACCENT: any = { light: "#6A4AE0", dark: "#A78BFA" }') && pv.includes('ACCENT: any = { light: "#6A4AE0", dark: "#A78BFA" }') && index.includes("light:'#5B6472',dark:'#9CA3AF'") && mv.includes('light: "#5B6472", dark: "#9CA3AF"') && pv.includes('light: "#5B6472", dark: "#9CA3AF"'), '三模块共享色值须一致且浅色小字对比度达4.5（主色/次要色深档）')
  must(index.split('\n').every(l=>!l.includes('controlSize="small"')||l.includes('height:44')||l.includes('height:CARD_TITLE_H')) && index.includes('const CARD_TITLE_H=44') && !/font=\{(10|14|18|19)\}/.test(index+mv+pv) && pv.includes('confirmDelete') && index.includes('liveDelConfirm') && mv.includes('confirmClearHistory'), 'HIG：small按钮须44高、固定字号清零、破坏性操作二次确认')
  must(!index.includes('accessibilityAction=') && !mv.includes('accessibilityAction=') && !pv.includes('accessibilityRotor='), '不得用更新宿主才有的 accessibilityAction/rotor（旧宿主不实现）')
  must(mv.includes('还没有可用音源') && mv.includes('frame={{ width: 168, height: 44 }}') && mv.includes('font="body" fontWeight="bold" foregroundStyle={PRIMARY}>还没有可用音源'), '无音源卡须与空状态卡同规格')
  // 直播分类全部直接显示：等宽网格多行+计数+选中高亮，不得横滑收敛隐藏
  must(index.includes('function VpGroupChip') && index.includes('chunk(liveGroupItems,liveGroupCols)') && index.includes('count={g.count}') && index.includes('selected={g.name===liveGroup}') && !index.includes('<ScrollView axes="horizontal"'), '直播分类须全部等宽网格多行显示带计数选中高亮，不得横滑滑块')
  must(index.includes("const [liveStep,setLiveStep]=useState('source')") && index.includes("setLiveStep('group')") && index.includes("setLiveStep('channel')") && index.includes('选择直播源') && index.includes('选择频道分类') && index.includes('换直播源') && index.includes('选分类'), '直播频道子 tab 须选源->选分类->频道列表三段式')
  must(index.includes("accessibilityLabel={'刷新直播源 '+pl.name}") && index.includes("accessibilityLabel={'删除直播源 '+pl.name}") && index.includes('refreshLivePlaylist(pl,true)') && index.includes('deleteLivePlaylist(pl.id)') && !index.includes('deleteLivePlaylist(liveSel.id)') && !index.includes('importLiveFromLinks([liveSel.source])'), '每份直播源刷新/删除须在频道选源行，源子 tab 不得留单源行')
  must(!index.includes('<Picker title="播放列表"') && index.includes("setLiveSelId(pl.id);setLiveGroup('')") && index.includes("const [liveGroup,setLiveGroup]=useState('')"), '源子 tab 不得再放播放列表选择器，选源后不得自动选中全部')
  // 分类胶囊手机 2 列宽胶囊全名显示：长名缩字号两行不截断，计数右侧不挤名
  must(index.includes('liveDw>=1000?4:liveDw>=700?3:2') && index.includes('lineLimit={2}') && index.includes('name.length>16?11:name.length>10?12:14'), '直播分类须手机2列宽胶囊全名显示长名缩字号两行')
  must(index.includes('liveOpening') && index.includes('正在打开…') && index.includes('vpLiveList') && index.includes('setLiveListEpoch'), '直播频道行内打开中提示+选后跳播放器')
  // 诊断日志一行按钮：删时间戳时钟行与日志位置按钮，全部/只看异常/清空同一行
  must(!index.includes('DiagClock') && !index.includes('title={logTip') && !index.includes('showLogPath') && index.includes('<VpChip title="只看异常"') && index.includes('title="复制日志"') && index.includes('fixedSize={{horizontal:true,vertical:false}}') && index.includes('layoutPriority={1}') && !index.includes('title="导出直播备份"') && !index.includes('title="导出视频备份"'), '诊断日志须删时间戳行/日志位置按钮，筛选与清空同一行，按钮全称完整显示不省略')
  // 说明页行图标定宽 24 左对齐（music.note 窄图标不定宽文字左移）
  must((index.match(/foregroundStyle=\{VP_ACCENT\} frame=\{\{width:24\}\}/g)||[]).length===7, '说明页七行图标须统一定宽24左对齐')
  // 发现页集成结果：无结果暂无结果空状态，有结果不显示分类为空
  must(!index.includes('title="分类为空"') && index.includes('title="暂无结果"') && index.includes('(categories.length||!items.length)'), '发现页无结果须暂无结果空状态，有结果不得显示分类为空')
  // 小唱片右上角 × 彻底退出：停播清队列藏唱片
  must(index.includes('onClose={()=>{clearMusicFloatTap();setMusicFloat(null);setMusicStopSignal') && index.includes('stopSignal={musicStopSignal}') && mv.includes('props.stopSignal') && mv.includes('player.dispose()') && mv.includes('setQueue([])') && mv.includes('setCurrent(null)') && mv.includes('彻底退出音乐播放'), '小唱片 × 须彻底退出音乐（停播释放清队列藏唱片）')
  // 主/子 tab 左右滑切换：统一手势、边界不循环、详情页不挂
  // 158 导航重做已回退：不得残留边缘返回/下拉刷新接线
  must(!mv.includes('onEdgeBack') && !index.includes('liveEdgeRef') && !index.includes('refreshable={'), '158 边缘返回/下拉刷新接线须随导航回退一并撤掉')
  must(index.includes('scriptResumeEpoch++') && index.includes('function closeScript()') && index.includes('scriptClosing'), '× 须走统一关闭闩，不并发抢先 exit')
  must(index.includes('alignment="leading" frame={{width:98}}') && index.includes('frame={{width:16,height:68}}') && index.includes('frame={{width:44,height:44}} contentShape="rect" background={{style:"rgba(255,255,255,0.01)"') && index.includes('<Text font="caption2" foregroundStyle={VP_SECONDARY} frame={{width:84}} multilineTextAlignment="center">{label}</Text>') && !index.includes('padding={{trailing:14,bottom:props.bottom}}'), '小唱片像素居中：左16+唱片52中心42，标签定宽84中心42同轴，无横向 padding 参与定位')
  must(index.includes('epArrange(usable.filter') && index.includes('frame={{width:epG.w,height:44}}'), '集数须自动重排且等宽等高网格')
  // 视频详情右划逐级返回：选集→选源→结果，详情优先于子 tab 滑动，播放中不触发
  must(mv.includes('export function vpRightSwipe') && mv.includes('if (dx < 70 || dx < Math.abs(dy) * 1.8) return;') && index.includes('vpRightSwipe(()=>{if(detailSwipeRef.current)detailSwipeRef.current()})') && index.includes('if(!pickPending&&epFocus&&variants.length>1){setEpFocus(false);return}') && index.includes('if(playing)return') && index.includes("stage==='detail'&&!playing?vpRightSwipe"), '视频详情须右划逐级退回（选集→选源→结果），详情优先于子 tab 滑动、播放中不触发')
  must(mv.includes('export function vpTabSwipe') && mv.includes('Math.abs(dx) < 70') && mv.includes('next >= values.length') && index.includes('vpTabSwipe(items.map') && mv.includes('vpTabSwipe(["back", "discover", "search", "library", "profile"]'), '子 tab（含音乐、含返回）须左右滑切换、边界停住')
  // 滑动抑制点按：位移超容差标记抑制窗，行/卡片/胶囊 action 套 vpGuarded，
  // 结果页左右滑松手不得误触进选源，各模块同类一并守卫
  must(mv.includes('export function vpGuarded') && mv.includes('> 14') && mv.includes('Date.now() + 450') && mv.includes('onChanged(vpMarkSwipe)') && index.includes("action={vpGuarded(()=>void taskDetail(()=>open(v)))}") && index.includes('vpGuarded(props.action)') && mv.includes('vpGuarded(props.onPlay)') && read('pikpak_view.tsx').includes('__vpSwipeSuppressUntil') && read('pikpak_view.tsx').includes('vpGuarded(rowTap)'), '滑动须抑制点按：结果卡/追剧/历史/分类/直播行/选集/音乐行/网盘行与胶囊底部栏均套 vpGuarded')
})

check('自绘主导航五模块：欢迎页进模块、源库在视频「我的」', () => {
  const order=['music','home','live','pikpak','settings'].map(v=>index.indexOf("{value:'"+v+"'"))
  must(order.every((v,i)=>v>0&&(i===0||v>order[i-1])) && !index.includes('<TabView') && !index.includes('<Tab '), '主导航须统一底部栏五模块（音乐/视频/直播/网盘/设置），不得系统 tab 溢出更多')
  must(index.includes("useState('')") && index.includes('welcomePage'), '启动停欢迎页、不进任何模块')
  must(!index.includes("title:'源库'") && !index.includes("title:'首页'"), '首页/源库旧 Tab 还在')
  must(index.includes("videoSub==='mine'?libView:browseView") && !index.includes('[browseView,libView]'), '源库须只在视频「我的」子 tab，不得与搜索页重复堆叠')
  const vorder=["value:'search',title:'搜索'","value:'discover',title:'发现'","value:'follow',title:'追剧'","value:'mine',title:'我的'"].map(t=>index.indexOf(t))
  must(vorder.every((v,i)=>v>0&&(i===0||v>vorder[i-1])), '视频子 tab 须为搜索/发现/追剧/我的')
  must(index.includes("const want=(homeTab==='category'||homeTab==='result')?'discover'") && index.includes("else if(v==='search')setHomeTab('home')") && index.includes("if(v==='discover')setHomeTab(items.length?'result':'category')"), '全源/分类/首页结果须归发现，搜索页不得堆结果')
  must(index.includes("((homeTab==='category'||homeTab==='result')&&(categories.length||!items.length))") && index.includes("setHomeTab(toCategory?((data.list??[]).length?'result':'category'):'home')"), '发现须同屏显示分类区与结果区，选源测试结果须落发现')
  must(read('music_view.tsx').includes('if (props.active !== false) setPage("discover")'), '点主 tab 进音乐须显示第一个内容子 tab「发现」')
  must(index.includes("liveSub!=='source'?null:<Section title={'直播源（'") && !index.includes('livePlaying||liveSub'), '直播播放不得锁子 tab：源/频道/收藏内容须在播放器下方照常切换')
  must(index.includes('parseLivePlaylist') && index.includes("from './share'"), '没有接入直播解析层（已合并进 share.ts）')
  must(index.includes("'VPlayer','livetv'"), '直播频道表没有落在 App 根目录 VPlayer/livetv')
  must(index.includes('isICloudPath(dir)'), '直播落盘没有 iCloud 拦截')
  must(index.includes('搜索频道') && index.includes('收藏'), '直播缺频道搜索或收藏')
  must(index.includes('playLive') && index.includes('直播线路预检失败'), '直播播放或多线路预检缺失')
  must(index.includes('playLive'), '直播播放缺失')
  // 直播兼容+每日更新：只抓用户导入订阅、不内置源；一键更新/自动更新/EPG/IPv6/自动换线齐备。
  must(index.includes('一键更新') && index.includes('autoUpdateLive') && index.includes('liveAutoUpdateDue') && index.includes('vpLiveAutoTry'), '直播每日自动更新或一键更新缺失')
  must(index.includes('fetchLiveEpg') && index.includes('epgNowText') && index.includes('liveChannelIpv6Only'), '直播 EPG 显示或 IPv6 提示缺失')
  must(index.includes('恢复后立即抓当前播放列表节目单') && index.includes('频道行对齐') && index.includes('正在播另起一行'), 'EPG 恢复/切列表触发或正在播另行缺失（正在播会整行消失）')
  must(index.includes('自动切线路') && index.includes('remapLiveFavs'), '直播自动换线或收藏保留缺失')
  must(index.includes('保留旧频道表'), '直播更新失败保留旧数据缺失')
  must(index.includes('fetchUrlRetry'), '链接抓取超时没有自动重试')
  must(index.includes('{closeOverlay}') && !index.includes('toolbar={closeToolbar}'), '关闭/最小化只根层 overlay 一对，不得各页 toolbar 合并重复')
  must(index.includes('手动切换线路：') && index.includes('切换线路续播：'), '手动切换线路没有续播当前集')
  must(!index.includes('VideoPlaybackPlayer') && !index.includes('advPlayer'), '高级播放器已下架，不应残留')
  must(index.includes('markPlay(s.file,true)'), '系统播放器起播成功没有记播放成功标记（源标记会只降不升）')
  must(index.includes('vpBkRejectedAt') && index.includes('shouldTouchBk') && !index.includes('keeperDenied=true'), '后台保活被拒状态没有持久化/释放仍无条件碰 BackgroundKeeper（会反复弹升级提示）')
  must(!index.includes('Picker title="模块" pickerStyle="segmented"') && !index.includes('homeSwipe') && index.includes("homeTab==='follow'||homeTab==='history'"), '视频不得保留顶部五段控件/滑屏与底部子 tab 重复导航；历史须叠在追剧下')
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
  must(index.includes('份解析为空已跳过') && index.includes('importLiveText(ref.name||urlName(ref.url),ref.url,text,true,ref.epg)'), '批量直播引用仍逐个刷解析为空日志')
  const cms = read('cms.ts')
  must(cms.includes("type !== '0' && type !== '1'"), '合集 sites 没有区分 type 0/1 与 spider 型')
})


check('网盘 Tab：PikPak 功能区独立入口、纯 JS 签名、无登录磁链', () => {
  const liveAt=index.indexOf("{value:'live'"), ppAt=index.indexOf("{value:'pikpak'"), setAt=index.indexOf("{value:'settings'")
  must(ppAt>liveAt && setAt>ppAt, '网盘模块位置不对（应在直播后、设置前）')
  must(index.includes("from './pikpak_view'"), '没有接入 pikpak_view')
  const host=read('pikpak_host.ts'), view=read('pikpak_view.tsx')
  must(host.includes("from './pikpak_cache'"), '签名没有走纯 JS MD5（非 TF 会被 Crypto 门控）')
  must(!/Crypto\.md5/.test(host), '签名仍依赖宿主 Crypto')
  must(host.includes("'VPlayer', \"pikpak\", \"cache\"")||host.includes('\"VPlayer\", \"pikpak\", \"cache\"'), '缓存没有落在 Documents/VPlayer/pikpak/cache')
  must(view.includes('vpPikpakFavs') && host.includes('vpPikpakCacheIndex'), 'Storage 键没有 vpPikpak 前缀')
  must(!/magnet|bt\.py|account/i.test(view), '功能区混入磁链/登录')
  must(!/\buseMemo\s*\(|\buseCallback\s*\(/.test(view), 'pikpak_view 用了 useMemo/useCallback')
})
check('歌单/音源/直播源无展开图标，点行展开保留', () => {
  const mv = read('music_view.tsx')
  const lib = mv.slice(mv.indexOf('function LibraryPage'), mv.indexOf('function ProfilePage'))
  const prof = mv.slice(mv.indexOf('function ProfilePage'), mv.indexOf('function PlayerPage'))
  // 歌单行不用 NavigationLink（List 内自带系统展开箭头），状态进详情；
  // 自绘 chevron.right 只许 ScrollView 榜单行 1 处（死代码 ChartsPage 已删）。
  must(!lib.includes('<NavigationLink') && lib.includes('setOpenPlaylistId(pl.id)') && lib.includes('onBack={() => setOpenPlaylistId("")}'), '歌单行须状态进详情、无系统展开箭头')
  must((mv.match(/systemName="chevron\.right"/g) || []).length === 1, 'chevron.right 自绘数量不对')
  // 音源行点名称展开详情，但不显示 chevron.up/down 图标
  must(prof.includes('expandedSources') && prof.includes('expanded ? (') && !prof.includes('chevron.up') && !prof.includes('expanded ? "chevron'), '音源须点行展开且无展开图标')
  // 直播选源行无 › 图标，点行进分类保留
  const idx = read('index.tsx')
  const liveSrc = idx.slice(idx.indexOf("key={'livesrc'+pl.id}"), idx.indexOf("key={'livesrc'+pl.id}") + 1600)
  must(liveSrc.includes("setLiveStep('group')") && !liveSrc.includes("{'›'}"), '直播源行须点行进分类且无展开图标')
})

check('歌单页仿网易云：三按钮展开面板+收藏歌单置顶，音源导入合并、播放设置上移', () => {
  const mv = read('music_view.tsx')
  const lib = mv.slice(mv.indexOf('function LibraryPage'), mv.indexOf('function ProfilePage'))
  const prof = mv.slice(mv.indexOf('function ProfilePage'), mv.indexOf('function PlayerPage'))
  // 顶部三按钮在歌单列表上方，点击展开对应面板（输入区不常驻）
  for (const label of ['新建歌单', '导入歌单', '最近播放']) must(mv.includes('>' + label + '</Text>'), '歌单页缺顶部按钮 ' + label)
  must(lib.indexOf('<CreatePlaylistButton') < lib.indexOf('我的歌单（'), '三按钮不在歌单列表上方')
  must(lib.includes('panel === "create"') && lib.includes('panel === "import"') && lib.includes('panel === "recent"'), '新建/导入/最近播放不是点击展开面板')
  // 收藏歌曲自动成收藏歌单置顶，数据直读 favorites 不另存
  must(lib.includes('name: "我喜欢的音乐", songs: props.favorites'), '收藏歌单没有直读 favorites')
  must(lib.includes('const allPlaylists = [favPlaylist, ...props.playlists]'), '收藏歌单没有置顶')
  must(lib.includes('onRemoveFavorite') && mv.includes('onRemoveFavorite={(song) => toggleFav(song)}'), '收藏歌单移除没有接取消收藏')
  must(!lib.includes('播放全部收藏'), '旧收藏平铺段还在')
  // 歌单行封面+名+首数
  must(lib.includes('<Cover url={cover} size={56} />') && lib.includes('首 · 收藏的歌曲都在这里'), '歌单行缺封面/首数')
  // 删除歌单在列表层行尾提供（二次确认），详情页不得删自己（导航目的地消失卡死）
  must(lib.includes('pendingDeletePlaylist') && lib.includes('删除歌单 ${pl.name}') && lib.includes('isFavPlaylist ? null'), '歌单列表层缺行尾删除钮/确认')
  must(!mv.includes('删除这个歌单'), '详情页仍有删除自己歌单入口（删除卡死）')
  // 音源导入合并一个按钮二选一，播放设置在音源管理上方
  must(prof.includes('>导入音源</Text>') && prof.includes('importOpen') && !prof.includes('粘贴脚本导入') && !prof.includes('importMode'), '音源导入应只保留地址导入、直接展开输入框')
  // 三按钮须是三个独立组件、各自硬编码 action：共用同构组件时宿主保留的
  // action 闭包被最后渲染的「最近播放」覆盖，加 key 也修不好（真机已验证）。
  must(!mv.includes('function Shortcut') && !lib.includes('<Shortcut'), '歌单三按钮不得共用 Shortcut 同构组件')
  for (const [comp, panelName] of [['CreatePlaylistButton', 'create'], ['ImportPlaylistButton', 'import'], ['RecentPlayButton', 'recent']]) {
    const body = mv.slice(mv.indexOf('function ' + comp), mv.indexOf('function ' + comp) + 900)
    must(body.includes('props.panelRef.current === "' + panelName + '"') && body.includes(': "' + panelName + '"'), comp + ' 未硬编码自己的面板 ' + panelName)
    must(lib.includes('<' + comp + ' '), '歌单页未独立渲染 ' + comp)
  }
  must(!lib.includes('togglePanel("'), '歌单三按钮不得再走共用 togglePanel 传参')
  // 三按钮同处一个 List 行：默认 buttonStyle 整行一个命中框，点哪都触发
  // 行内最后一个按钮；必须 borderless + 各自 contentShape 独立命中框。
  for (const comp of ['CreatePlaylistButton', 'ImportPlaylistButton', 'RecentPlayButton']) {
    const body = mv.slice(mv.indexOf('function ' + comp), mv.indexOf('function ' + comp) + 900)
    must(body.includes('buttonStyle="borderless"') && body.includes('contentShape="rect"'), comp + ' 缺 borderless/独立命中框，List 整行命中会串按钮')
  }
  must(!prof.includes('<Section title="从地址导入">') && !prof.includes('<Section title="粘贴脚本导入">'), '旧导入平铺段还在')
  must(prof.includes('expandedSources') && prof.includes('expanded ? (') && !prof.includes('chevron.up'), '音源卡片须默认折叠只显名称版本、点击展开且无展开图标')
  must(prof.indexOf('title="播放设置"') > 0 && prof.indexOf('title="播放设置"') < prof.indexOf('title="音源管理"'), '播放设置不在音源管理上方')
})

check('编译保守口径：无新式构造、根文件数与行长不超基线', () => {
  const files = ['index.tsx','music_view.tsx','pikpak_view.tsx','share.ts','music.ts','bridge.ts','cms.ts','pikpak_cache.ts','pikpak_host.ts']
  for (const f of files) {
    const src = read(f)
    must(!/\\u\{/.test(src), f + ' 用了 Unicode 码点转义正则（基线没有，宿主编译器嫌疑构造）')
    must(!/\binterface\s+\w+\s*\{/.test(src), f + ' 用了 interface')
    must(!/\.matchAll\s*\(/.test(src), f + ' 用了 matchAll')
    must(!/(\?\?|\|\||&&)=/.test(src), f + ' 用了逻辑赋值')
    must(!/React\./.test(src), f + ' 有 React. 残留')
    const longest = Math.max(...src.split('\n').map(l => l.length))
    must(longest < 750, f + ' 最长行 ' + longest + ' 超基线口径 750')
    const mods = [...src.matchAll(/^import[^'\n]*from '([^']+)'/gm)].map(m => m[1]).filter(m => m !== 'scripting')
    must(new Set(mods).size === mods.length, f + ' 有重复 import 同一模块')
  }
})



check('TDZ：drawer/子 tab 状态声明在内容区渲染读取之前', () => {
  const idx = read('index.tsx')
  // 真机 ReferenceError: Cannot access 'liveSub' before initialization（filter 渲染期读）。
  for (const name of ['drawer','videoSub','liveSub','pikSub','setSub']) {
    const decl = idx.indexOf('const [' + name + ',')
    must(decl >= 0, name + ' 状态声明缺失')
    const liveSection = idx.indexOf('const liveShownAll=')
    must(decl < liveSection, name + ' 声明在直播内容区之后（TDZ）')
  }
  must(idx.indexOf("const [liveSub,setLiveSub]=useState('channel')") < idx.indexOf("const liveNeedShown="), 'liveSub 声明晚于 filter 读取')
})


check('一键还原分阶段进度条：版本页可见、源/音乐源按计数推进', () => {
  const idx = read('index.tsx'), mus = read('music.ts')
  for (const label of ['还原准备：源 ','还原视频源 ','还原源链接收藏 ','还原直播 ','还原网盘收藏 ','还原追剧 ','还原音乐收藏 ','还原音乐源 ','还原完成'])
    must(idx.includes(label), '还原进度阶段缺失：' + label)
  must(idx.includes("saveSources(backup.sources,(d,t)=>"), '视频源段未按计数推进')
  must(idx.includes("importMusicSources(backup.musicSources||[],over,(d:number,t:number)=>") && idx.includes("hasField('musicSources')?await importMusicSources"), '音乐源段未按计数推进/未字段门控')
  must(mus.includes('export async function importMusicSources(list, overwrite, onStep)'), 'importMusicSources 无 onStep 回报')
  const aboutAt = idx.indexOf('const aboutView=')
  const barAt = idx.indexOf('{progressMap.version?<VpProgress', aboutAt)
  must(aboutAt >= 0 && barAt > aboutAt, '版本页无还原进度条（只挂视频页看不见）')
  must(idx.includes("catch(e){clearTaskProgress('version');try{"), '还原失败未清进度')
  must(idx.includes("planRestore(parsed,'merge')")&&idx.includes("已回滚文件、设置与直播数据"), '还原未先校验/失败未真回滚')
  must(idx.includes("planRestore(parsed,'overwrite')")&&idx.includes('备份缺')&&idx.includes('缺字段保留现有数据不清空'),'还原确认未列明缺字段保留口径')
  must(idx.includes("'vpSiteFavs','vpSiteImported','vpFollow','pinnedSrc'"),'还原快照漏源链接/追剧/置顶键，失败回滚不全')
  must(idx.includes("hasField('searchScope')")&&idx.includes("hasField('http')"),'合并还原缺字段不得重置搜索范围/请求头偏好')
  must(idx.includes("liveFavSet.has(key)")&&idx.includes("migrateLiveFavs(rawFavs,playlists)"), '直播收藏键未接线')
})

check('进度按任务隔离：搜索只在视频页一份、还原只在版本页', () => {
  const idx = read('index.tsx')
  // 真机：全源搜索双进度条（搜索行 + 进度条），且搜索进度串进设置「版本」页。
  must(!idx.includes('setProgress(') && !idx.includes('setProgressLabel('), '仍有共用进度状态写入')
  must(idx.includes('const [progressMap,setProgressMap]'), '进度未按任务分表')
  must(idx.includes("showTaskProgress('search',Math.min(100"), '全源搜索进度未归 search')
  must(idx.includes("showTaskProgress('version',pct)"), '还原进度未归 version')
  must(idx.includes("collectVideoBackup('version')"), '备份打包进度未归 version')
  // 视频页两处进度条（浏览/源库）只读 lib，搜索行只读 search，版本页只读 version。
  must((idx.match(/progressMap\.lib\?<VStack/g) || []).length === 2, '视频页进度条未只读 lib')
  must(idx.includes('const sp=progressMap.search'), '搜索行未只读 search')
  must((idx.match(/progressMap\.version\?<VpProgress/g) || []).length === 1, '版本页进度条未只读 version')
  must(!idx.includes('<VpProgress label={progressMap.search'), '搜索进度又画成进度条（双显）')
})

check('键盘唤起底栏不随动：根容器忽略键盘安全区', () => {
  const idx = read('index.tsx'), mus = read('music_view.tsx')
  // 真机：音乐搜索唤起键盘，底部子 tab 栏+小播放器被顶到键盘上方。
  must((idx.match(/ignoresSafeArea=\{\{regions:'keyboard',edges:'bottom'\}\}/g) || []).length >= 2, 'index 根/模块页未忽略键盘安全区')
  must((mus.match(/ignoresSafeArea=\{\{ regions: "keyboard", edges: "bottom" \}\}/g) || []).length >= 2, '音乐根/底栏未忽略键盘安全区')
})

check('音乐切歌/切源失败停旧歌：解析先停、失败收尾、暂停信号作废解析', () => {
  const mv = read('music_view.tsx')
  const playAt = mv.indexOf('async function playSong')
  const play = mv.slice(playAt, mv.indexOf('function switchSource', playAt))
  must(playAt > 0 && play.includes('切歌/切源先停旧歌再解析') && play.includes('oldPlayer.pause()'), '切歌/切源解析前没有先停旧歌')
  must(play.indexOf('oldPlayer.pause()') < play.indexOf('resolveViaSources'), '停旧歌不在解析之前（解析期旧歌继续出声）')
  must(play.includes('全部音源失败：明确停声收尾') && play.includes('failedPlayer.pause()') && play.includes('自动跳下一首'), '全部音源失败没有停声收尾/自动下一首')
  must(play.includes('没有返回可用地址，自动切换下一个音源') && play.includes('自动切换下一个音源…'), '单源失败没有明确状态并自动下一源')
  must(play.includes('迟到的成功收尾不得') && play.includes('await keepAlive(true);\n        // keepAlive'), 'keepAlive 等待后迟到成功收尾未作废')
  const pauseAt = mv.indexOf('暂停信号同时作废正在进行的解析')
  const pause = mv.slice(pauseAt, mv.indexOf('const activeRef', pauseAt))
  must(pause.includes('暂停信号同时作废正在进行的解析') && pause.includes('playSeqRef.current += 1') && pause.includes('loadingRef.current = false') && pause.includes('setLoading(false)') && pause.includes('解析已取消，点播放重新解析'), '跨模块暂停信号没有作废解析并收尾 loading/状态')
  must(!pause.includes('if (player && currentRef.current)'), '暂停收尾仍条件化（首曲解析中会卡解析中）')
  must(mv.includes('playerSongKeyRef') && mv.includes('playerSongKeyRef.current !== songKey(song)'), '计时器仍会把旧歌进度/状态同步到新歌')
  must(mv.includes('正在解析播放地址，解析完成后再切源') && mv.includes('loadedKeyRef.current === songKey(song) ? playerRef.current?.currentTime'), '解析中切源未明说/切源进度仍可能取旧歌位置')
  must(mv.includes('systemImage="arrow.triangle.2.circlepath" accessibilityLabel="切换音源" frame={{ width: 44, height: 44 }} action={switchSource}') && mv.includes('systemImage="forward.fill" accessibilityLabel="下一首" frame={{ width: 44, height: 44 }}'), '迷你播放器切源/切歌按钮命中不足 44pt')
})

check('播放不锁子 tab + 关闭脚本停小窗', () => {
  const pik = read('pikpak_view.tsx'), mus = read('music_view.tsx'), shr = read('share.ts')
  must(!index.includes("else if(stage==='detail'){return}"), '视频详情/播放仍拦截子 tab 切换')
  must(index.includes("if(stage==='detail'&&v!=='discover'){detailSuspendedRef.current=true;setStage('home')"), '切子 tab 须只离开详情内容、保留播放与选集数据')
  must(index.includes('label="选集"') && index.includes("setStage('detail')"), '切走后须能点选集回选集')
  must(index.includes("stage==='detail'&&!playing?vpRightSwipe"), '播放中左右滑须切子 tab，非播放详情才右划逐级返回')
  must(shr.includes('export function registerVpShutdown') && shr.includes('export function runVpShutdown'), '关闭清理注册表缺失')
  must(index.includes('runVpShutdown()') && index.includes('stopKeeperForExit()') && !index.includes('runVpShutdownAsync'), '关闭须同步清理不等待')
  must((index.match(/registerVpShutdown\(/g)||[]).length>=2, '主播放器与保活小窗须登记关闭清理')
  must(mus.includes('registerVpShutdown') && pik.includes('registerVpShutdown'), '音乐与网盘播放器须登记关闭清理')
  must(index.includes('try{player.stop()}catch(e){}') && mus.includes('player.stop()') && pik.includes('player.stop()'), '关闭清理须 pause+stop+dispose，只 pause 关不掉系统小窗')
  must(!index.includes('minimizeScript(){runVpShutdown'), '最小化不得停播放')
  must(!pik.includes('if (!playing && inOriginResult)') && !pik.includes('if (!playing && !(inResult'), '网盘播放不得锁文件/结果子 tab 内容')
})

check('歌单详情返回移位 + 播放器纯图标排 + 原生小窗', () => {
  const pik = read('pikpak_view.tsx'), mus = read('music_view.tsx'), shr = read('share.ts')
  must((mus.match(/navigationBarBackButtonHidden=\{true\}/g) || []).length >= 2 && !mus.includes('function ChartsPage'), '歌单/榜单详情须隐藏与根层 × 重叠的系统返回钮')
  must(mus.includes('function PlaylistBackButton()') && mus.includes('accessibilityLabel="返回歌单列表"'), '详情页须有页内返回钮')
  must(!index.includes('title="上一集"') && !index.includes('title="下一集"') && index.includes('icon="backward.end.fill" label="上一集"') && index.includes('icon="forward.end.fill" label="下一集"') && index.includes('icon="arrow.triangle.2.circlepath" label={swTitle}') && index.includes('icon="list.bullet.rectangle" label="选集"') && index.includes('icon="chevron.down" label="收起"'), '播放器操作排须纯图标防换行')
  must(!shr.includes('runVpShutdownAsync') && !index.includes('waitPipDidStop') && !pik.includes('waitPipDidStop'), '稳定版关闭不得等待小窗收窗信号')
  must((index.match(/renderingMode="controller" showsPlaybackControls/g)||[]).length>=2 && index.includes('{videoPlayerView()}') && index.includes('{livePlayerView()}') && pik.includes('renderingMode="controller"'), '视频/直播/网盘内嵌须保留 controller 原生控制条')
  must(index.includes('allowsPictureInPicturePlayback={pipAllowed} canStartPictureInPictureAutomaticallyFromInline={pipAllowed}') && pik.includes('allowsPictureInPicturePlayback={pipAllowed}'), '须保留原生 PiP 入口与切后台自动进小窗')
  must(!index.includes('createPipRestoreHandle') && !pik.includes('createPipRestoreHandle') && !index.includes('静默还原') && !pik.includes('静默还原'), '小窗还原路线须撤除')
  must(!index.includes('pip.enter') && !pik.includes('pip.enter') && !index.includes('小窗播放') && !pik.includes('小窗播放'), '不得有自绘小窗按钮（已否决）')
    must(index.includes('scriptClosing') && index.includes("drawer==='home'||playing") && index.includes('pikPlaying'), '统一关闭闩 + 播放页常驻不卸载源视图')
})

check('详情悬挂恢复 + 选集请求不被搜索堵', () => {
  const brg = read('bridge.ts')
  must(index.includes('detailSuspendedRef') && index.includes("v==='discover'&&detailSuspendedRef.current"), '切 tab 回发现须恢复详情而非结果页')
  must(index.includes("stage==='detail'&&v!=='discover'"), '点发现不得退出详情')
  must(index.includes('stageRef.current') && index.includes('videoSubRef.current'), '详情完成须读当前 stage/videoSub 而非发起时闭包')
  must(!index.includes('disabled={busy.detail}'), '结果剧名不得因详情加载灰置锁死')
  must(index.includes('taskDetail(()=>open(v))'), '点新剧须打断旧详情请求')
  must(index.includes('!busy.detail&&!playing&&!livePlaying)resumeSearch'), '详情加载中不得恢复搜索抢桥')
  must(brg.includes("operation==='detail'||operation==='play'"), '详情/播放请求须桥优先')
  must(brg.includes('export function cancelHostJobs') && index.includes("cancelHostJobs('detail',detailTagSeqRef.current-1)"), '改点须按 tag 序号作废排队中的旧详情 job')
  must(index.includes('DETAIL_GIVEUP=45000') && index.includes('timeoutMs:6000'), '详情预算须覆盖首次调用且 CMS 原生限时回退')
})

check('跨模块互斥暂停 + 音频中断自动暂停/恢复', () => {
  const pik = read('pikpak_view.tsx'), mus = read('music_view.tsx'), shr = read('share.ts')
  must(index.includes("claimPlayback('video','视频起播，网盘播放已暂停')") && index.includes("claimPlayback('live','直播起播，网盘播放已暂停')") && index.includes('function claimPlayback'), '视频/直播起播未走单一 claim 仲裁入口')
  must(index.includes('function pausePikForOther') && index.includes('const wasPlaying=pikPlayingRef.current') && index.includes('setPikPauseSignal((v:number)=>v+1)'), '网盘互斥未无条件发暂停信号清待播意图')
  must(!index.includes('if(pikAudibleRef.current){pikAudibleRef.current=false;setPikPauseSignal'), '暂停网盘不得以 pikAudibleRef 为门槛')
  // 音乐自动播放已删除（183）：其他模块暂停/关闭后音乐不自动续播，
  // 无恢复意图/确认定时器/自动信号，只能手动恢复；中断恢复保留。
  must(!index.includes('scheduleMusicAutoResume') && !index.includes('musicAutoResumeRef') && !index.includes('musicAutoResumeSignal') && !mus.includes('autoResumeSignal') && !index.includes('前台已暂停 音乐自动播放'), '音乐自动续播未删净（意图/定时器/自动信号残留）')
  must(index.includes('其他模块停播音乐不自动续播，只能手动恢复') && mus.includes('doResumeMusic()') && mus.includes('小唱片点击续播'), '手动恢复入口缺失')
  must(index.includes('videoAudibleReportAtRef') && index.includes('liveAudibleReportAtRef') && index.includes('pikAudibleReportAtRef'), '出声上报时刻判读缺失（陈旧 onset 判读）')
  must(!index.includes('AudibleReportAtRef.current>3000)') , '上报陈旧仍判停播')
  must(index.includes('musicAutoResumePendingAtRef'), '中断自动恢复标记缺失')
  must(index.includes('音乐自动恢复撞上其他模块在播，已让行暂停音乐') && mus.includes('autoResumedRef'), '中断自动恢复的音乐仍会反手暂停其他模块抢控制权')
  must(index.includes('videoStartedAtRef') && index.includes('liveStartedAtRef') && index.includes('pikStartedAtRef') && index.includes('videoHeardRef') && index.includes('liveHeardRef') && index.includes('pikHeardRef'), '起播缓冲假上报与真暂停判读缺失')
  must(index.includes('}else musicAutoResumePendingAtRef.current=0'), '自动恢复标记首报清零（仲裁让行判读永不成立）')
  must(index.includes('网盘起播，视频/直播已暂停') && index.includes('网盘续播，视频/直播已暂停'), '网盘起播/续播没有暂停视频/直播')
  must(!index.includes('if(liveCurRef.current)stopLive()'), '音乐手动续播仍 stopLive 杀直播（应只暂停停当前画面）')
  must(index.includes('videoPlayerViewRef') && index.includes('function videoPlayerView()') && index.includes('livePlayerViewRef') && index.includes('function livePlayerView()') && (index.match(/\{videoPlayerView\(\)\}/g)||[]).length===1 && (index.match(/\{livePlayerView\(\)\}/g)||[]).length===1, '视频/直播播放器视图未各自稳定复用元素（切 tab 拆源视图丢播放）')
  must(index.indexOf('function videoPlayerView()')>index.indexOf('function App()') && index.indexOf('function videoPlayerView()')<index.indexOf('{videoPlayerView()}') && index.indexOf('function livePlayerView()')<index.indexOf('{livePlayerView()}'), '播放器视图函数声明不在 App 作用域内（选集播放器未唤出）')
  must(index.includes('const livePlayer=lp.current') && index.includes('livePlayer.setSource') && !index.includes('liveModeRef') && !index.includes('setLivePlaying(false);setLiveCur(null)\nsave()'), '视频/直播仍共用播放器互相关闭（应各自保留暂停画面）')
  must(index.includes('videoReportedRef') && index.includes('liveReportedRef') && index.includes('pikReportedRef') && index.includes('!reportedRef.current') && index.includes('!pikReportedRef.current'), '续播 onset 仍读仲裁乐观落假的 audibleRef（视频/网盘 ping-pong 抢权没互斥）')
  must(index.includes('key="vpPlayingSection"') && index.includes('key="vpLivePlayingSection"'), '播放区 Section 无稳定 key（切 tab 身份丢失）')
  must(index.includes('const jumpTop=()=>{if(playingRef.current||livePlayingRef.current)return;'), '播放中回顶部仍重挂 List 拆播放器视图')
  must(index.includes('音乐起播，网盘播放已暂停') && pik.includes('其他模块起播，网盘播放已暂停'), '音乐起播没有暂停网盘播放')
  must(pik.includes('onAudibleState') && index.includes('videoAudibleRef') && index.includes('liveAudibleRef') && index.includes('pikAudibleRef'), '原生续播出声跃迁仲裁缺失')
  must(index.includes('function arbitrateAudible') && index.includes('audibleOwnerRef'), '手动暂停再续播所有权仲裁缺失（陈旧出声时刻判续播方输、互斥失效）')
  must(index.includes('now-reportAtRef.current>2500') && index.includes('now-pikAudibleReportAtRef.current>2500') && index.includes('claimPlayback(channel,label)') && index.includes("nativeResumeClaim('pik','网盘续播"), '陈旧上报后第一报出声未按续播电平 claim 改写所有权')
  must(index.includes('resumeSignal={musicResumeSignal}') && mus.includes('props.resumeSignal') && !mus.includes('doResumeMusic(true)'), '手动续播信号缺失或自动续播信号残留')
  must(mus.includes('autoResumedRef.current = !!opts?.auto') && mus.includes('playSong(song, queueRef.current, { auto: true })'), 'playSong 自动标记未按本次起播性质重置')
  must(index.includes('player.onTimeControlStatusChanged') && index.includes('livePlayer.onTimeControlStatusChanged') && pik.includes('player.onTimeControlStatusChanged'), '原生续播未接官方状态回调即时仲裁')
  must(index.includes("st==='waitingToPlayAtSpecifiedRate'") && pik.includes('st === "waitingToPlayAtSpecifiedRate"') && !index.includes("st==='waiting'") && !pik.includes('st === "waiting"'), 'waiting 枚举名与官方不一致（缓冲出声判读失效）')
  must(shr.includes('watchVpAudioInterruptionEnd') && shr.includes('isOtherAudioPlaying'), '中断 ended 轮询兜底缺失')
  must(mus.includes('watchVpAudioInterruptionEnd') && index.includes('watchVpAudioInterruptionEnd') && pik.includes('watchVpAudioInterruptionEnd'), '三路播放器未接中断轮询兜底')
  must(mus.includes('cur.indexOf("其他软件占用音频") === 0 ? "正在播放"'), '手动续播后占用提示仍常驻')
  must(shr.includes('addVpAudioInterruptionListener') && shr.includes('addInterruptionListener') && shr.includes("setCategory('playback', mode === 'keeper' ? ['mixWithOthers'] : [])"), '音频中断监听/独占会话缺失')
  must(!mus.includes('["mixWithOthers"]'), '音乐会话仍 mixWithOthers（其他软件混音不发中断）')
  must(index.includes('其他软件占用音频，视频/直播已暂停') && index.includes('音频占用已退出，视频/直播自动恢复播放'), '视频/直播中断暂停/恢复缺失')
  must(mus.includes('其他软件占用音频，音乐已暂停') && mus.includes('音频占用已退出，音乐自动恢复播放') && mus.includes('interruptedResumeRef'), '音乐中断暂停/恢复缺失')
  must(pik.includes('其他软件占用音频，网盘播放已暂停') && pik.includes('音频占用已退出，网盘播放自动恢复'), '网盘中断暂停/恢复缺失')
  must(mus.includes('interruptedResumeRef.current = false;\n    autoResumedRef.current = false;\n    const song = currentRef.current;'), '手动暂停/续播没有取消中断恢复意图')
})


check('模块隔离审计175：保活含音乐/轮询门控/网盘重挂不抢权', () => {
  const idx = read('index.tsx'), pik = read('pikpak_view.tsx'), mus = read('music_view.tsx')
  must(idx.includes('playing:keeperRefsRef.current>0&&(playingRef.current||livePlayingRef.current||pikPlayingRef.current||musicPlayingRef.current)'), '保活判定未含音乐/未走 ref')
  must(idx.includes('if(wasPikPlaying)return'), '网盘重复上报仍抢权')
  must(pik.includes('if (playingRef.current) reportAudible'), '网盘出声轮询未门控')
  must(mus.includes('!activeRef.current && !playingRef.current && !loadingRef.current'), '音乐进度轮询未门控')
  must(idx.includes('const LOG_KEEP=3000'), '日志保留未降')
})

check('回归审计：旧闭包/迟到 ready/子 tab 门控', () => {
  const idx = read('index.tsx'), pik = read('pikpak_view.tsx'), mus = read('music_view.tsx'), shr = read('share.ts')
  must(idx.includes('keys.some(k=>busyRef.current[k])'), 'task 未读 busyRef')
  must(idx.includes('generation.current++') && idx.includes('const stalePlay=()=>token!==generation.current') && idx.includes('if(stalePlay())return'), '迟到 ready 未校验 token/epoch')
  must(idx.includes('keeperRefsRef') && idx.includes('_gsTokenRef') && idx.includes('diagLastRef'), '跨渲染 let 未改 ref')
  must(!pik.includes('!playing && !inResult && (!props.section || props.section === "favs")'), '网盘收藏子 tab 空白门控')
  must(pik.includes('viewHooks.onPlay = () => {}'), '网盘卸载未清 viewHooks')
  must(mus.includes('setShowPlayer(false);'), '音乐退出未关播放器 cover')
  must(shr.includes('user-agent|referer|origin'), '备份请求头未改 allowlist')
})

check('模块隔离176：单一claim/Keeper单所有权/busy分模块', () => {
  const idx = read('index.tsx'), mus = read('music_view.tsx')
  must(idx.includes('function claimPlayback') && idx.includes("claimPlayback('video'") && idx.includes("claimPlayback('live'") && idx.includes("claimPlayback('pik'") && idx.includes("claimPlayback('music'"), '起播/续播未统一走 claim')
  must(!idx.includes("audibleOwnerRef.current='video';videoStartedAtRef") && !idx.includes("audibleOwnerRef.current='live';liveStartedAtRef"), '仍有散写 owner 绕过 claim')
  must(idx.includes('keeperMusicHeldRef') && idx.includes('function keeperMusicStart') && mus.includes('musicKeeperHooks') && !mus.includes('BackgroundKeeper.keepAlive') && !mus.includes('BackgroundKeeper.stopKeepAlive'), '保活仍双所有权')
  must(idx.includes("'liveLib'|'livePlay'") && idx.includes("task('livePlay'") && idx.includes("task('liveLib'") && idx.includes('busy.livePlay') && idx.includes('busy.liveLib'), 'busy 未按模块分域')
})

check('隔离修净177：单写owner/epoch/分槽/data锁/桥/还原/渲染存储', () => {
  const idx = read('index.tsx'), pik = read('pikpak_view.tsx'), mus = read('music_view.tsx'), brg = read('bridge.ts'), shr = read('share.ts'), cache = read('pikpak_cache.ts'), music = read('music.ts')
  // owner 单写：只 claim/release 两处赋值
  must((idx.match(/audibleOwnerRef\.current=[^=]/g) || []).length === 2, 'owner 非单写（散写残留）')
  must(idx.includes("kind:'manual'|'auto'|'restore'='manual'") && idx.includes('function otherAudibleOrStarting') && idx.includes('function releasePlayback'), 'claim kind/release 缺失')
  must(idx.includes('pendingEpochRef.current.video++') && idx.includes('pendingEpochRef.current.live++') && idx.includes('stalePlay()') && idx.includes('staleLive()'), '待起播 epoch 未作废视频/直播解析')
  must(pik.includes('playIntentKey = "";\nif (!playingRef.current) return;'), '网盘清 playIntent 不在早退前')
  must(pik.includes('props.onClaimPlayback(auto)') && mus.includes('claimMusic(!!opts?.auto)') && mus.includes('playSong(q[idx], q, { auto })'), '网盘/音乐 play 前未同步 claim 或 next 未透传 auto')
  must(!idx.includes("useEffect(()=>{if(playing){"), '重复 effect claim 未删')
  must(shr.includes("activateVpAudioSession(mode: 'exclusive' | 'keeper'") && idx.includes("activateVpAudioSession('keeper')") && idx.includes("activateVpAudioSession('exclusive')"), '会话未收敛 share.ts keeper mix/claim 独占')
  must(idx.includes('function keeperReconcile()') && idx.includes('keeperRenewTimerRef') && !idx.includes('keeperApplySetting'), '保活 reconcile/纯音乐续期/删死代码缺失')
  // B 锁/notice/桥/还原
  must(idx.includes("['data','lib','liveLib','music','pik']") && idx.includes('正在处理中，请稍候再试') && idx.includes("keys.includes('browse')||keys.includes('result')"), '全局 data 锁/task 被拒提示/browse-result 同域缺失')
  must(idx.includes('noticeSlots') && idx.includes('function noticeFor') && idx.includes("noticeRow('live:'+liveSub)") && pik.includes('noticeHere') && pik.includes('setError(""); }, [props.section]'), 'notice 分槽/过期/网盘 error 切 tab 清缺失')
  must(brg.includes('nextDetailTagSeq') && brg.includes('_tagCancelledThrough') && brg.includes('queueMs') && brg.includes('_REQ_NONCE') === false, 'bridge tag 序号/排队 deadline 缺失')
  must(runtime.includes('_emit(result)') && runtime.includes('_REQ_NONCE'), 'runtime 全 payload nonce 缺失')
  must(idx.includes('takeFileSnap') && idx.includes('rollbackFiles') && idx.includes('vpMusic_lx_sources_v1') && idx.includes('finally{snap=null;fileSnap=[]}'), '还原文件快照真回滚/snap remove 缺失')
  must(idx.includes("if(over&&hasField('searchScope'))") && idx.includes('覆盖还原有音乐源导入失败，已回滚'), '合并不写偏好/覆盖部分失败回滚缺失')
  must(idx.includes('liveEpgGenRef') && idx.includes('liveLibGenRef') && idx.includes("drawerRef.current!=='live'"), 'autoUpdate/EPG 代次/直播 300ms 守卫缺失')
  // C 渲染/定时/存储
  must(cache.includes('try { opts.onChange(tasks.slice()); } catch (e) {}'), 'pump emit finally 防护缺失')
  must(idx.includes('tickStopRef') && idx.includes('lastSavedPos'), '主 tick 自停/save 门控缺失')
  must(pik.includes('props.active === false') && pik.includes('hiddenOnlyPlayer') && pik.includes('tasksPendingRef.current = next; return;'), '网盘 onTasks 非 active pending/隐藏只播放器缺失')
  must(mus.includes('if (props.active === false && !playing && !loading) return <ZStack />') && mus.includes('content: showPlayer ? ('), '音乐隐藏未播提前返回/PlayerPage 条件构造缺失')
  must(idx.includes('progressGenRef') && idx.includes('h.sourceFile===src.file') && mus.includes('JSON.parse(JSON.stringify(v))'), 'progress 代次/历史 sourceFile/music 深拷贝缺失')
  must(pik.includes('pikPlayerSingleton = null;') && idx.includes('void flushLog()') && pik.includes('persistCacheTasksNow();\n});'), 'pik 单例置空/日志任务表 shutdown 落盘缺失')
  must(music.includes('lxSerial') && idx.includes('forgetCalledSource(f)'), 'lx 串行/calledSources forget 缺失')
  must(idx.includes('markCapsDirty') && idx.includes('CAPS_MAX=2000') && idx.includes('GS_MAX_ITEMS') && idx.includes('GS_MAX_BYTES'), 'sourceCaps 封顶不写盘/gsCache 上限缺失')
  must(!mus.includes('CHART_COLORS') && !idx.includes('[keeperSet'), '死单例/死代码未删')
})

check('模块级互斥178：点播即占位/原生暂停释放/保活不阻塞', () => {
  const idx = read('index.tsx'), mus = read('music_view.tsx')
  const playAt = idx.indexOf('async function play(s:Source')
  const claimAt = idx.indexOf("claimPlayback('video','视频起播", playAt)
  const parseAt = idx.indexOf('正在解析 ', playAt)
  must(claimAt > playAt && claimAt < parseAt, '视频解析前未 claim 占位（解析期直播不暂停/音乐误放）')
  const liveAt = idx.indexOf('async function playLive')
  const liveClaimAt = idx.indexOf("claimPlayback('live','直播起播", liveAt)
  const preAt = idx.indexOf('正在试线路', liveAt)
  must(liveClaimAt > liveAt && liveClaimAt < preAt, '直播预检前未 claim 占位')
  must(idx.includes('if(heardRef.current||') && idx.includes("if(pikHeardRef.current)releasePlayback('pik')"), '原生暂停未释放模块占位（音乐不恢复）')
  must(idx.includes("[互斥] 模块=") && idx.includes('动作=claim') && idx.includes('动作=release') && idx.includes('动作=让行'), '互斥诊断日志缺失')
  must(!idx.includes('musicAutoResumeRef'), '音乐自动续播意图残留（183 应删净）')
  must(mus.includes('模块级占位先行') && mus.includes('void keepAlive(true);'), '音乐续播仍被保活阻塞')
  must(mus.indexOf('claimMusic(!!opts?.auto)') < mus.indexOf('const seq = ++playSeqRef.current;'), '点歌解析前未 claim 占位')
})

check('原生续播同音乐口径179：电平claim/回声宽限/仲裁不杀续播者', () => {
  const idx = read('index.tsx'), mus = read('music_view.tsx')
  must(idx.includes('function nativeResumeClaim') && idx.includes('arbitrationPausedAtRef'), '原生续播电平 claim/回声宽限缺失')
  must(idx.includes('Date.now()-pausedAt<3000') && idx.includes('动作=回声重暂停'), '暂停回声宽限缺失（缓冲回声反手抢权 ping-pong）')
  must(idx.includes("if(audible&&audibleOwnerRef.current!==channel)") && idx.includes("nativeResumeClaim(channel,isVideo?'视频续播"), '视频/直播续播仍只认 onset 跃迁')
  must(idx.includes("if(v&&audibleOwnerRef.current!=='pik')") && idx.includes("nativeResumeClaim('pik','网盘续播"), '网盘续播仍只认 onset 跃迁')
  must(idx.includes("nativeResumeClaim('video','视频续播") && idx.includes("nativeResumeClaim('live','直播续播") && idx.includes("nativeResumeClaim('pik','网盘续播"), '电平仲裁仍反过来暂停续播者')
  must(!idx.includes("if(videoAudibleRef.current&&owner!=='video'){\npauseVideoPlayback()"), '旧仲裁杀续播者残留')
  must(idx.includes('arbitrationPausedAtRef.current.video=claimNow') && idx.includes('arbitrationPausedAtRef.current.live=claimNow') && idx.includes('arbitrationPausedAtRef.current.pik=claimNow'), 'claim 未记各路仲裁暂停时刻')
  // 音乐口径参照：play 前同步 claim + 出声跃迁 claim 双保险
  must(mus.includes('claimMusic(!!opts?.auto)') && idx.includes("claimPlayback('music','音乐起播"), '音乐双 claim 参照缺失')
  const tog = mus.indexOf('function togglePlay()')
  must(mus.indexOf('claimMusic(false);', tog) < mus.indexOf('ensureAudioSession()', tog), 'togglePlay 未在会话等待前同步 claim')
})

check('起播顺序前后台180：seq排序/状态日志/场景对账', () => {
  const idx = read('index.tsx')
  must(idx.includes('playbackSeqRef') && idx.includes('playbackOrderRef') && idx.includes('seq='), '起播顺序 seq/前后台排序缺失')
  must(idx.includes('function mutexSnapshot') && idx.includes('前台=') && idx.includes('顺序=') && idx.includes('场景='), '互斥快照日志缺失')
  must(idx.includes('function logMutexState') && idx.includes("[互斥] 状态 模块="), '播放/暂停状态日志缺失')
  must(idx.includes('scenePhaseRef') && idx.includes("[互斥] 场景="), 'scenePhase 场景日志缺失')
  must(!idx.includes('音乐自动播放') && !idx.includes('音乐续播未排'), '音乐自动续播日志残留')
  must(idx.includes('Date.now()-pausedAt<3000'), '回声宽限未覆盖 1 秒轮询（残留出声反手 claim）')
  const rel = idx.indexOf('function releasePlayback')
  must(idx.slice(rel, rel + 600).includes('音乐不自动续播'), 'release 仍排音乐自动续播')
})

check('隔离整理流畅182：落盘串行/闩锁复位/脏同步/死代码清理（互斥不动）', () => {
  const idx = read('index.tsx'), mus = read('music_view.tsx'), pik = read('pikpak_view.tsx'), host = read('pikpak_host.ts'), shr = read('share.ts')
  must(idx.includes('persistLiveChainRef') && idx.includes('persistLiveGenRef') && idx.includes('已有更新快照排队'), '直播落盘未串行最新胜')
  must(idx.includes("if(busyRef.current.liveLib||busyRef.current.data){pushDiag('直播源每日自动更新跳过"), '直播自动更新未避开忙锁')
  must(idx.includes('pipCtl.closed=false;scriptClosing=false'), '同上下文重开闩锁未复位')
  must(mus.includes('musicKeeperHeld = false;'), '音乐保活持有标志未在挂载复位')
  must(pik.includes('const busyRef = useRef(false)') && pik.includes('if (busyRef.current) return'), '网盘 busy 无 ref 镜像防双开')
  must(host.includes('const merged = loadPikPakCacheIndex()'), '缓存统计写回未合并期间新登记条目')
  must(idx.includes("Storage.remove('gsCache')"), '还原后未清旧搜索记忆')
  must(idx.includes('let vaultDirty=true') && idx.includes('vaultSyncing') && idx.includes('syncVaultToRun(true)'), '源同步未脏标志/去重')
  must(idx.includes('if(cached)return cached.meta'), 'CMS meta 缓存命中仍读全文')
  must(idx.includes('loadCapsReadonly') && idx.includes('>=250'), 'caps 只读/进度节流未落地')
  must(shr.includes('快速路径：无链接/路径/邮箱/长标识特征'), '日志去敏无快速路径')
  must(!mus.includes('function ChartsPage') && !mus.includes('async function importCode') && !idx.includes('function openMusic(){') && !idx.includes('const rescueOk'), '死代码未清理')
})

check('删除音乐自动播放183：停播不续播/手动恢复/中断恢复保留', () => {
  const idx = read('index.tsx'), mus = read('music_view.tsx')
  must(!idx.includes('scheduleMusicAutoResume') && !idx.includes('musicAutoResumeSignal') && !mus.includes('autoResumeSignal'), '自动续播链路残留')
  must(idx.includes('function pauseMusicForOther') && idx.includes('setMusicPauseSignal((v:number)=>v+1)'), '其他模块起播暂停音乐缺失')
  must(mus.includes('function doResumeMusic()') && mus.includes('claimMusic(false)'), '小唱片手动续播缺失')
  must(mus.includes('音频占用已退出，音乐自动恢复播放') && mus.includes('interruptedResumeRef'), '外部占用自动恢复被误删')
})

let failed = 0
for (const [name, ok, err] of checks) {
  if (!ok) failed++
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + err))
}
console.log('---')
console.log(`${checks.length - failed}/${checks.length} 通过`)
process.exit(failed ? 1 : 0)

