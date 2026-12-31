import {
Navigation,
NavigationStack,
List,
Section,
Text,
Button,
TextField,
Picker,
VStack,
HStack,
ZStack,
Image,
Spacer,
ScrollView,
AVPlayerView,
PIPStatus,
ProgressView,
DragGesture,
Script,
Path,
useState,
useRef,
useEffect,
useObservable
} from 'scripting'
import * as ScriptingNS from 'scripting'
import {PikPakView} from './pikpak_view'
import {
MusicView,
VpBottomBar,
vpTabSwipe,
vpRightSwipe,
vpWelcomeSwipe,
vpGuarded
} from './music_view'
import {exportMusicSources,importMusicSources} from './music'
import {
call,
importSource,
importSources,
fetchUrl,
fetchMany,
nativeFetchRaw,
nativeFetchAvailable,
httpHeaders,
searchMany,
probeSearchBridge,
isHostAuthError,
threadStats,
lastSearchChannel,
lastBatchStats,
builtIn,
Source,
SourceError,
setSourceDir,
sourcePath,
checkSources,
runHostPython,
cancelHostJobs,
forgetCalledSource,
nextDetailTagSeq
} from './bridge'
import {
expandCmsSources,
directoryItems,
extractDirectoryTargets,
subscriptionChildren,
SUB_FILE_RE,
cmsMetaFromBody,
cmsRequest,
isCmsFallback,
CmsMeta
} from './cms'
import {
epGrid,
lineLabel,
epLabels,
epArrange,
normName,
fingerprint,
planBatch,
classifySource,
dedupeExisting,
baseNameOf,
planOrphanAdoption,
pruneInflatedIndex,
isGeneratedImportFile,
buildVideoBackup,
isVideoBackup,
videoBackupEntries,
planVideoBackupFiles,
buildBackup,
parseBackup,
backupCounts,buildModuleBackup,
remapBackupSourceRefs,
BACKUP_VERSION,
mergeSiteList,
mergeLivePlaylists,
mergePikpakFavs,
mergeByKey,
mergeMusicData,
extractSourceSite,
cleanSiteUrl,
SourceSite,
NEW_APP_DIR,
LEGACY_APP_DIRS,
LEGACY_STORAGE_KEYS,
planDirMigration,
summarizeMigration,
planStorageKeyMigration,
coverThumbUrl,
createCoverGate,
createDiagTimingGate,
sanitizeDiagText,
parseLivePlaylist,
parseLiveJson,
isLivePlaylistText,
sourceCodeExt,
deepTextShape,
livePlaylistRefs,
liveGroups,
normLiveGroup,
liveChannelKey,
liveFavKey,
isLiveFav,
migrateLiveFavs,
mergeLiveFavs,
toggleLiveFav as toggleLiveFavKey,
planRestore,
LiveChannel,
livePlaylistEpgUrls,
parseEpgXml,
isEpgXmlText,
epgNowText,
isIpv6Url,
liveChannelIpv6Only,
liveAutoUpdateDue,
remapLiveFavs,
normKeeperSetting,
planKeeper,
fallbackKeeper,
isBkDenied,
shouldTouchBk,
pipRestartDelayMs,
keeperStatusText,
nextInlineLevel,
inlineFrame,
isUserClose,
KeeperSetting,
KeeperUiState,
InlineLevel,
KEEPALIVE_MP4_B64,
KEEPALIVE_MP4_SIZE,
registerVpShutdown,
runVpShutdown,
addVpAudioInterruptionListener,
activateVpAudioSession,
watchVpAudioInterruptionEnd,
} from './share'
import {sanitizePikPakFavList} from './pikpak_cache'
// controller 模式（官方 3.2.2 文档默认推荐写法）：
// 按钮同一行：上一集 / 下一集 / 换源 / 收藏追剧 / 收起。
// 播放超时/失败就地显示在播放器下方：黑屏上方没有任何提示时，最容易被当成「点了没反应」。
// 提示与进度挂在视频页顶部：全源搜索会把内容切到结果（底部子 tab 同步到「发现」，结果区归发现），
// 按下后的即时反馈：详情/播放要等 Python 子进程回包（几百毫秒起），
// 搜索进度 + 停止：放在这个「工作台」段里，四段（首页/分类/结果/历史）都能看见。
// 保活状态只在搜索进行中露一行：让用户知道现在能不能放心切后台；
// 搜索进行中：刷新 / 搜索 / 全源搜索 / 换源 四个键整体消失（进度与停止在顶部「工作台」段，
// 详情超时/失败直接写在选集区顶上：这里正是用户等着出选集的地方。
// 导入/清理的进度贴在按钮下面：原先只挂在列表末尾，源一多就得滑到底才看得见，
// 整理：去重 / 重置标记 / 全删。全是低频且不可逆的操作，
// 链接导入：只在点了「导入源 → 导入链接」后才出现输入框，填完点确认导入，
// 置顶是「多选」：点一次置顶、再点取消，置顶的排到列表最前并带 ★。
// 界面只留「最近几条关键记录」当个进度感；批次明细、耗时构成、Python 调用这些细节
// 只给「主界面怎么点进去」：沙盒绝对路径用户根本走不到，
 // stage 变化时同步 TabView 选中。detail 不是独立 tab（详情/播放在 home tab 内渲染），
 // 映射回 home，否则 tabSel='detail' 找不到 Tab，AVPlayerView 被卸载、PiP 失效。
type Episode={name:string,id:string,flag:string}
// 历史条目：同一部剧只留最新一条，按 vodId 去重，最多保留 20 条。
// sourceFile 用于续播时切回原源（全源结果可能来自任意源）；旧数据没有则退回当前源。
type HistoryEntry={vodId:string,title:string,sourceName:string,sourceFile?:string,epIndex:number,epName:string,seconds:number,updatedAt:number}
// 追剧收藏：按「源文件+vodId」唯一；flag/lineIndex/epName/seconds 记最近播放的线路与集，点开定位到该集。
type FollowEntry={vodId:string,title:string,sourceName:string,sourceFile:string,pic:string,addedAt:number,epIndex?:number,epName?:string,flag?:string,lineIndex?:number,seconds?:number,updatedAt?:number}
// 工作台一屏只呈现一个阶段：home=搜索段（底部 Tab 才是「首页」），lib=源库，detail=详情，req=请求头，diag=诊断。
// 底部横向导航条固定切换，不再全部堆在纵向滚动里。
type Stage='home'|'lib'|'live'|'pikpak'|'detail'|'req'|'diag'
type LivePlaylist={id:string,name:string,source:string,epgUrl?:string,updatedAt:number,channels:LiveChannel[]}
// busy 分域：lib/browse/result/detail/play 视频域、liveLib/livePlay 直播域、
// music/pik 音乐/网盘数据域、data 全局数据锁（备份/还原/导出跨模块读写
// 全部数据，必须与各模块数据操作互斥）。browse 与 result 同域（都写
// 结果列表/内容态），task 入口自动互相带锁，见 task()。
type BusyKey='lib'|'browse'|'result'|'detail'|'play'|'liveLib'|'livePlay'|'music'|'pik'|'data'
type PageMode={kind:'search',key:string}|{kind:'cross',key:string}|{kind:'category',tid:string,name:string}|null
// 全源搜索结果：每条都带来源名（界面标注）和源文件（点开详情时切到该源）。
// 不带 __sourceFile 会导致用「当前源」去请求别人的 vod_id，报「目录不可用」。
type CrossItem=any&{__sourceName?:string,__sourceFile?:string,__sourceMs?:number}
// 全源搜索的短时记忆：同一个关键词短时间内再搜一次直接复用上次的结果，
// 不必把几百个源再跑一遍（一次全源搜索要一两分钟）。只保留最近几条、只存轻字段。
type GsHit={key:string,at:number,title:string,items:any[]}
const GS_TTL=10*60*1000
const GS_KEEP=3
// gsCache 总量上限：条数不截断（复用必须是全部结果），但总条目/体积封顶，
// 超限先丢最旧关键词，单份本身超限就不存（宁可重搜，不把 Storage 撑爆）。
const GS_MAX_ITEMS=4000
const GS_MAX_BYTES=3000000
// 源能力标记：懒探测 search 接口可用性，结果持久化到 Storage。
// searchable: undefined=未探测, true=已确认可搜, false=已确认不可搜（连续2次失败才标记）。
// failCount: 累计失败次数，偶发网络抖动不立即标记，避免误杀正常源。
// 版本标记：关于页显示、能力标记迁移都以它为准（每次发版只改这一处）。
const VER='1.3.1'
// 发布开关：true 时界面与日志会在版本号前加「测试版」前缀（留给后续候选版）；
// 正式版为 false，界面只显示干净版本号，别处一行都不用改。
// 注意 VER 本身不要带中文：它还当源能力缓存的版本号用（capsVer），带前缀会让所有源重算一遍。
const BETA=false
const VER_TAG=(BETA?'测试版 ':'')+VER
// why 记录「为什么被判死」：syntax=源本身编译不过（与版本无关，升级也要留着），
// detail=站点明确不支持搜索（早期实现同口径），net=网络反复失败（可能是外部原因）。
// 没有这个字段，升级时只能一刀切，早期那批误判就是这么留下来的。
type SourceCaps={[file:string]:{searchable?:boolean,checkedAt?:number,failCount?:number,why?:'syntax'|'detail'|'net',ms?:number,playOk?:number,playBad?:number}}
// 能力标记的进程内缓存：结果页每次渲染都要按文件查一遍（几百个源），
// 每次都 Storage 读取 + JSON.parse 会把按键响应拖慢；写入口统一到 saveCaps 时失效。
let pushDiagRef:((text:string)=>void)|null=null
// 轻量耗时诊断（第 0 期冻结基线）：切 tab/详情/列表耗时节流记
// 诊断日志（同标签 5 秒一条、慢于 800ms 不节流），只记标签与
// 计数，不记剧名/链接；不进关键日志上屏，不拖渲染性能。
const diagTiming=createDiagTimingGate({emit:(t:string)=>{try{pushDiagRef?.(t)}catch(e){}},minIntervalMs:5000,slowMs:800})
// 封面地址过滤（视频仓一份）：非 http/占位地址不加载；宿主无图片失败回调，
// 坏图暂无负缓存（markFailed 未接），见 share.createCoverGate。
const vpCoverGate=createCoverGate({})
let tabSwitchStartedAt=0
let tabSwitchLabel=''
let capsMemo:SourceCaps|null=null
let capsMemoRoute=''
let egressRoute=''
function chunk<T>(list:T[],size:number):T[][]{
const rows:T[][]=[]
for(let i=0;i<list.length;i+=size)rows.push(list.slice(i,i+size))
return rows
    // 播放器就绪/视图布局完成后 isPossible 才变 true：之前拉不起的这时补拉一次。
    // 终局失败后不再补拉，等用户点「重新开启小窗」。
    // 待命模式下 isPossible 变化不呼出小窗，等系统切后台自动进。
}
// 结果卡尺寸：封面/剧名/源数三块都用同一组宽度，两列永远对齐。
// CARD_TITLE_H 取两行剧名的高度：单行剧名不再把整排顶得比旁边矮。
const CARD_W=140
const CARD_H=186
// iPad 宽屏多列：按场景宽算列数，卡片宽均分；iPhone 保持双列 140 不变。
function deviceWidth():number{
// Storage 键名迁移（vh* → vp*）：模块加载时同步执行，赶在任何 vp* 读取之前。
// 旧键有值、新键无值才搬值；两边都有以新键为准。两种情况都删旧键，不留双份。
// 目录迁移标记不在此列（见 migrate.ts 说明），由 migrateLegacyAppDir 单独处理。
try{
const d=(globalThis as any).Device
const w=Number(d?.sceneBounds?.width??d?.screen?.width??0)
if(w>0)return w
}catch(e){}
return 390
  // 播放器 5 秒还没报 ready：多半是这条直链卡住/源站限速。就地报错，
  // 不要让人盯着黑屏猜（播放器上方什么都没有，最容易被当成「点了没反应」）。
  // 旧的 12s 提示 / 20s 超时已下架：统一由上方 10 秒自动换源处理。
}
function resultGrid():{cols:number,w:number,h:number}{
const width=deviceWidth()
const cols=width>=1000?5:width>=700?4:width>=500?3:2
if(cols===2)return {cols,w:CARD_W,h:CARD_H}
const w=Math.floor((width-32-(cols-1)*16)/cols)
return {cols,w,h:Math.round(w*CARD_H/CARD_W)}
 // List 没有 ScrollViewReader，换 key 让列表从顶部重建 —— 顶部现在正好是选集。
 // 必须等 epFocus 的新布局先挂上再重建，同 tick 重建会落在旧布局的位置。
 /* 不重建列表：靠 epFocus 收起上方布局让选集进第一屏 */
}
const CARD_TITLE_H=44
// —— 统一视觉语言（仿音乐模块的成熟体验）——
// 主色/次要色/圆角与 music_view 对齐：紫主色、玻璃卡片圆角 20、胶囊 999、
// 区块标题 19 粗体 + 12 灰副标题。只用音乐模块已验证的宿主 props
// （glassEffect 形状对象、ProgressView circular、background 形状对象），
// 不引入未确认的 API；新组件 props 一律 any（保守写法，防宿主编译差异）。
const VP_ACCENT:any={light:'#6A4AE0',dark:'#A78BFA'}
const VP_ACCENT_BG='#6A4AE0'
const VP_PRIMARY:any={light:'#111111',dark:'#FFFFFF'}
const VP_SECONDARY:any={light:'#5B6472',dark:'#9CA3AF'}
const VP_TRACK:any={light:'#E9E9EE',dark:'#2C2C30'}
// 状态文字色：systemOrange/Green/Red 浅色小字对比度仅 2.2–3.6:1 不达 HIG 4.5，
// 文字改深档 light 值、dark 保留系统色等效值；图标与文字同色走此映射。
const VP_STATUS:any={systemOrange:{light:'#C93400',dark:'#FF9F0A'},systemGreen:{light:'#1F7A33',dark:'#30D158'},systemRed:{light:'#D70015',dark:'#FF453A'}}
// 触控反馈口径（全仓统一）：自绘按钮不用 plain——plain 按下无任何高亮，
// 异步动作（详情/播放/缓存）回包前像没点中；改 borderless 借系统按下变暗
// 即时反馈，版式/配色不变（行按钮原已 borderless，真机无恙）。标签栈加
// contentShape="rect"：透明区/Spacer/字形间隙在宿主上默认不命中（小唱片
// × 真机失效同因），补上后整框可点；独立小图标钮给 44 定框扩命中（HIG），字形不变。
// 无障碍口径（HIG/VoiceOver）：纯图标/符号钮必须给 accessibilityLabel，
// 选中态除颜色外给 isSelected trait，区块标题给 heading 层级，进度给
// label+value，装饰图标/封面 accessibilityHidden 免得朗读文件名/符号名。
// 只用宿主 3.2.1 已文档化的 label/hint/value/hidden/traits/heading，
// 不用更新宿主才有的 accessibilityAction/rotor（旧宿主不实现）。
// 字号口径：能等尺寸映射的固定字号已改语义字号（11 caption2/12 caption/
// 13 footnote/15 subheadline/16 callout/17 body/20 title3，默认档尺寸不变、
// 随系统动态字体缩放）；19 标题/14 行内/10 小唱片标签无等尺寸语义档，
// 改档会动已确认版式，暂保留固定值（见审计报告）。
// 区块标题层级：标题 + 可选副标题 + 右侧计数，与音乐 SectionHeader 同规格。
function VpHead(props:any){
return <HStack spacing={8}>
<VStack alignment="leading" spacing={2}>
<Text font="title3" fontWeight="bold" foregroundStyle={VP_PRIMARY} accessibilityHeading="h2">{props.title}</Text>
{props.subtitle?<Text font="caption" foregroundStyle={VP_SECONDARY}>{props.subtitle}</Text>:null}
</VStack>
<Spacer/>
{props.right?<Text font="caption" foregroundStyle={VP_SECONDARY}>{props.right}</Text>:null}
</HStack>
}
// 空状态行动按钮自绘居中胶囊：宿主 Button 的 title+systemImage+borderedProminent
// 会预留图标位把文字挤偏（真机「去搜索」文字不居中），改 plain + HStack 双 Spacer
// 让图标+文字整体居中；定宽 168、高 44（HIG 最小触控高）与网盘 ActionButton 同规格。
function VpActionButton(props:any){
return <Button buttonStyle="borderless" accessibilityLabel={props.title} action={vpGuarded(props.action)}>
<HStack alignment="center" spacing={6} frame={{width:168,height:44}} contentShape="rect" background={{style:VP_ACCENT_BG,shape:{type:'rect',cornerRadius:999}} as any}>
<Spacer/>
{props.icon?<Image systemName={props.icon} foregroundStyle="#FFFFFF"/>:null}
<Text font="subheadline" fontWeight="semibold" foregroundStyle="#FFFFFF" lineLimit={1}>{props.title}</Text>
<Spacer/>
</HStack>
</Button>
}
// 空状态卡片：图标 + 标题 + 说明 + 可选行动按钮（仿音乐「还没有可用音源」卡）。
// 空列表不再只剩一行灰字：说清为什么空、下一步点哪里。
function VpEmpty(props:any){
return <VStack alignment="leading" spacing={10} padding={16} glassEffect={{type:'rect',cornerRadius:20} as any}>
<HStack spacing={8}>
<Image systemName={props.icon} foregroundStyle={VP_ACCENT} accessibilityHidden={true}/>
<Text font="body" fontWeight="bold" foregroundStyle={VP_PRIMARY} accessibilityHeading="h3">{props.title}</Text>
</HStack>
{props.desc?<Text font="footnote" foregroundStyle={VP_SECONDARY}>{props.desc}</Text>:null}
{props.actionTitle?<VpActionButton title={props.actionTitle} icon={props.actionIcon} action={props.action}/>:null}
</VStack>
}
// 状态行：图标/转圈 + 文案，颜色表意（橙=等待、红=失败、绿=完成、灰=说明）。
// 给了 onClose 就带清除钮：提示可手动收起，不长期占屏（瞬时提示）。
function VpStatus(props:any){
if(!props.text)return null
const color=(props.color&&VP_STATUS[props.color])||props.color||VP_SECONDARY
return <HStack alignment="top" spacing={8}>
{props.busy?<ProgressView progressViewStyle="circular"/>:<Image systemName={props.icon??'info.circle'} foregroundStyle={color}/>}
<Text font="footnote" foregroundStyle={color}>{props.text}</Text>
<Spacer/>
{props.onClose?<Button buttonStyle="borderless" accessibilityLabel="关闭提示" action={props.onClose}><Image systemName="xmark.circle.fill" foregroundStyle={VP_SECONDARY} frame={{width:44,height:44}} contentShape="rect" accessibilityHidden={true}/></Button>:null}
</HStack>
}
// 胶囊搜索框：放大镜 + 输入 + 一键清除，与音乐搜索页同款。
function VpSearch(props:any){
return <HStack spacing={8} padding={{horizontal:16,vertical:0}} frame={{height:44}} glassEffect={{type:'rect',cornerRadius:999} as any}>
<Image systemName="magnifyingglass" foregroundStyle={VP_SECONDARY} accessibilityHidden={true}/>
<TextField title={props.title} value={props.value} onChanged={props.onChanged}/>
{props.value?<Button buttonStyle="borderless" accessibilityLabel="清除搜索内容" action={props.onClear}><Image systemName="xmark.circle.fill" foregroundStyle={VP_SECONDARY} frame={{width:44,height:44}} contentShape="rect" accessibilityHidden={true}/></Button>:null}
</HStack>
}
// 提示语气：完成类（已…/通过/完成）绿勾，其余橙色提醒；失败类已走红色错误行。
function vpNoticeTone(t:string):string{
return /^(已|自检通过|源文件检查通过|去重完成|导入完成|备份)/.test(String(t??''))?'systemGreen':'systemOrange'
}
// 筛选胶囊：选中态主色加粗 + 勾，未选中灰字（仿音乐 Chip）。
// 自绘图标+文字（不用宿主 title+systemImage，防文字偏心），定高 44
// 有无图标同高，与行动按钮/音乐 Chip 同高（见 VpActionButton）；整框命中。
// 胶囊与文字横向 fixedSize 按理想宽抱内容：同行 Spacer/按钮抢宽时
// 先缩 Spacer，文字不被压成省略号（真机「异常」只剩图标+…，明明放得下）。
function VpChip(props:any){
return <Button buttonStyle="borderless" accessibilityLabel={props.accessibilityLabel||props.title} accessibilityAddTraits={props.selected?'isSelected':undefined} layoutPriority={1} action={vpGuarded(props.action)}>
<HStack alignment="center" spacing={6} padding={{horizontal:12,vertical:0}} frame={{height:44}} fixedSize={{horizontal:true,vertical:false}} contentShape="rect" glassEffect={{type:'rect',cornerRadius:999} as any}>
{props.icon?<Image systemName={props.icon} foregroundStyle={props.selected?VP_ACCENT:VP_SECONDARY} frame={{width:16,height:16}} accessibilityHidden={true}/>:null}
<Text font="footnote" lineLimit={1} fixedSize={{horizontal:true,vertical:false}} layoutPriority={1} fontWeight={props.selected?'bold':'regular'} foregroundStyle={props.selected?VP_ACCENT:VP_PRIMARY}>{(props.selected?'✓ ':'')+props.title}</Text>
</HStack>
</Button>
}
// 播放器下方操作排纯图标钮：文字钮在窄屏换行成竖排（上一集/换源 24），
// 改等宽 44 圆钮只留图标，含义走 accessibilityLabel；选中态主色填充。
function VpIconButton(props:any){
const bg=props.selected?VP_ACCENT_BG:VP_TRACK
const fg=props.disabled?VP_SECONDARY:(props.selected?'#FFFFFF':VP_ACCENT)
return <Button buttonStyle="borderless" accessibilityLabel={props.label} accessibilityAddTraits={props.selected?'isSelected':undefined} disabled={props.disabled} action={vpGuarded(props.action)}>
<VStack frame={{width:44,height:44}} contentShape="rect" background={{style:bg,shape:{type:'rect',cornerRadius:999}} as any}>
<Image systemName={props.icon} foregroundStyle={fg} frame={{width:20,height:20}} accessibilityHidden={true}/>
</VStack>
</Button>
}
// 直播分类网格胶囊：分类全部直接显示（不横滑收敛），手机 2 列宽胶囊，
// 分类名全名显示（长名缩小字号、最多两行，绝不截断成首字母），
// 计数固定在右侧小字，不与分类名抢宽度；选中主色填充白字高亮。
function VpGroupChip(props:any){
const name=String(props.title)
const fs=name.length>16?11:name.length>10?12:14
return <Button buttonStyle="borderless" accessibilityLabel={name+'，'+String(props.count)+'个频道'} accessibilityAddTraits={props.selected?'isSelected':undefined} action={vpGuarded(props.action)}>
<HStack alignment="center" spacing={6} padding={{horizontal:16,vertical:0}} frame={{width:props.width,height:48}} contentShape="rect" background={{style:props.selected?VP_ACCENT_BG:VP_TRACK,shape:{type:'rect',cornerRadius:999}} as any}>
<Text font={fs} fontWeight={props.selected?'bold':'regular'} foregroundStyle={props.selected?'#FFFFFF':VP_PRIMARY} lineLimit={2}>{name}</Text>
<Spacer/>
<Text font="caption2" foregroundStyle={props.selected?'#FFFFFF':VP_SECONDARY} lineLimit={1}>{String(props.count)}</Text>
</HStack>
</Button>
}
// 翻页条全仓统一：上一页靠左、下一页靠右、页码居中，间距 8、页码次要色、
// 两钮定高 44（HIG 最小触控高，与共享按钮/胶囊同口径）；
// 各列表（源库/选源/结果/选集/直播/源站）只传标签与禁用态，不再各写一套。
function VpPager(props:any){
return <HStack spacing={8}>
<Button title="上一页" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={props.prevDisabled} action={props.onPrev}/>
<Spacer/>
<Text font="caption" foregroundStyle={VP_SECONDARY}>{props.label}</Text>
<Spacer/>
<Button title="下一页" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={props.nextDisabled} action={props.onNext}/>
</HStack>
}
// 确定进度：转圈 + 标签 + 百分比 + 主色填充条。宿主 ProgressView 只验证过
// circular，百分比条自绘（定宽轨道 + 填充），宽度按设备宽封顶防 iPad 拉过头。
function VpProgress(props:any){
const pct=Math.max(0,Math.min(100,Number(props.pct??0)))
const w=Math.max(160,Math.min(deviceWidth(),760)-72)
const fill=pct>0?Math.max(8,Math.round(w*pct/100)):0
return <VStack alignment="leading" spacing={6} accessibilityElement="combine" accessibilityLabel={props.label} accessibilityValue={String(Math.round(pct))+'%'}>
<HStack spacing={8}>
<ProgressView progressViewStyle="circular"/>
<Text font="footnote" foregroundStyle={VP_PRIMARY}>{props.label}</Text>
<Spacer/>
<Text font="footnote" fontWeight="bold" foregroundStyle={VP_ACCENT}>{String(Math.round(pct))+'%'}</Text>
</HStack>
<ZStack alignment="leading">
<VStack frame={{width:w,height:6}} background={{style:VP_TRACK,shape:{type:'rect',cornerRadius:999}} as any}><Text font={1} opacity={0} accessibilityHidden={true}>.</Text></VStack>
{fill>0?<VStack frame={{width:fill,height:6}} background={{style:VP_ACCENT,shape:{type:'rect',cornerRadius:999}} as any}><Text font={1} opacity={0} accessibilityHidden={true}>.</Text></VStack>:null}
</ZStack>
</VStack>
}
// 详情/播放的等待分两段，不再 5 秒就判死：
// 第一段先给一行「仍在等待」（软提示），第二段才真的报错。
// 慢源第一次加载 .py 本身就要 2~4 秒，5 秒往往连详情页都没打开；
// 真报错时把「当前用的是哪个源」写清楚，比让用户干等有用。
const DETAIL_TIMEOUT=12000   // 详情：12 秒还没回 → 先提示仍在等待
const DETAIL_GIVEUP=45000    // 详情：45 秒还没回 → 才算失败（须覆盖 bridge 首次调用 40s 预算+排队）
// 给 Promise 加超时。超时抛的错误带 raw（原始文案），界面直接显示 raw，
// 不带 SourceError 的「来源错误：」前缀。
function withTimeout<T>(p:Promise<T>,ms:number,raw:string,kind:'source'|'timeout'='timeout'):Promise<T>{
return new Promise<T>((resolve,reject)=>{
  // 先软后硬：12 秒还没回只写一行「仍在等待」，30 秒才真报错。
  // 慢源有时只是第一次加载源文件慢，一上来就判失败等于把能播的源放弃了。
let done=false
const t=setTimeout(()=>{
if(done)return
done=true
const e:any=new SourceError(kind,raw);e.raw=raw;reject(e)
},ms)
p.then(v=>{if(done)return;done=true;clearTimeout(t);resolve(v)})
.catch(e=>{if(done)return;done=true;clearTimeout(t);reject(e)})
})
}
// 结果列表每页多少张卡（15 行）。全源结果一次性都在内存里，所以翻页是本地切片，
// 不再用「显示更多」把 440 部拼成一长条 —— 提到最底下再往回找太费劲，也容易和源侧翻页撞在一起。
const RES_PAGE=32
// 列表里的剧名截到 16 个字：140pt 宽、两行高正好放下，再长只会溢出到隔壁列。
function shortName(s:string,max=16):string{
const t=String(s??'').trim()
return t.length>max?t.slice(0,max)+'…':t
}
// 时间只显示时分：结果页那句「缓存于 10:42」用，不必带日期。
function hhmm(t:number):string{
const d=new Date(Number(t)||Date.now())
return ('0'+d.getHours()).slice(-2)+':'+('0'+d.getMinutes()).slice(-2)
}
      // 日志撞名：旧历史拼在新日志前面（已拼过的不重复拼），再删旧文件。
try{
const oldPresent:string[]=[],newPresent:string[]=[]
for(const [from,to] of LEGACY_STORAGE_KEYS){
if(Storage.get(from)!=null)oldPresent.push(from)
if(Storage.get(to)!=null)newPresent.push(to)
}
for(const step of planStorageKeyMigration(LEGACY_STORAGE_KEYS,oldPresent,newPresent)){
if(step.kind==='move')Storage.set(step.to,Storage.get(step.from))
if(step.kind!=='none')Storage.remove(step.from)
}
}catch(e){}
// 详情归一：健壮处理 list/str、HTML 实体、& 分隔兜底。
function _unescape(s:any):string{
const t=String(s??'')
return t.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'")
}
function _splitLines(v:any):string[]{
if(v==null)return[]
if(Array.isArray(v))return v.filter(Boolean).map(String)
const s=String(v||'')
return s?s.split('$$$'):[]
}
// 宽容 JSON 解析：订阅抓取被截断时（IncompleteRead 只读到一部分），
// 完整 JSON.parse 必失败、整份订阅被丢弃。抢救办法是扫描时在每个
// 「完整片段结束处」（闭括号 / 字符串结束 / 逗号前）记快照（位置+括号栈），
// 从最后的快照往前试：截到该处再按栈补齐闭括号，能解析就用它，
// 订阅里已完整到达的条目照常展开，截断处之后的不完整条目丢弃。
function parseJsonLoose(text:string):{value:any,salvaged:boolean}|null{
try{return {value:JSON.parse(text),salvaged:false}}catch(e){}
const snaps:Array<{end:number,stack:string[]}>=[]
const stack:string[]=[]
let inStr=false,esc=false
for(let i=0;i<text.length;i++){
const c=text[i]
if(inStr){
if(esc)esc=false
else if(c==='\\')esc=true
else if(c==='"'){inStr=false;snaps.push({end:i+1,stack:[...stack]})}
continue
}
if(c==='"')inStr=true
else if(c==='{'||c==='[')stack.push(c)
else if(c==='}'||c===']'){
const open=c==='}'?'{':'['
if(stack[stack.length-1]===open){stack.pop();snaps.push({end:i+1,stack:[...stack]})}
}
else if(c===',')snaps.push({end:i,stack:[...stack]})
}
for(let k=snaps.length-1;k>=0&&k>=snaps.length-200;k--){
const s=snaps[k]
if(!s.stack.length)continue
const closers=s.stack.slice().reverse().map(o=>o==='{'?'}':']').join('')
try{return {value:JSON.parse(text.slice(0,s.end)+closers),salvaged:true}}catch(e){}
}
return null
}
function parseEpisodes(v:any):Episode[]{
const flags=_splitLines(v.vod_play_from)
const linesRaw=_splitLines(v.vod_play_url)
const eps:Episode[]=[]
for(let li=0;li<linesRaw.length;li++){
const flag=flags[li]??('线路'+String(li+1))
let raw=_unescape(linesRaw[li]||'')
  // '&' 分隔兜底——只在整条线路没有 '#'、且至少两个 '名称$地址' 时才按 '&' 切。
  // 有 '#' 或只有一个 '$' 时 '&' 更可能是标题里的普通字符（如 "A & B"）。
const parts=(raw.indexOf('#')>=0||raw.split('$').length<3)?raw.split('#'):raw.split(/&(?=[^&?=#]*\$)/)
for(const seg of parts){
const s=seg.trim()
if(!s)continue
const at=s.indexOf('$')
if(at>=0)eps.push({name:_unescape(s.slice(0,at)),id:_unescape(s.slice(at+1)),flag})
else eps.push({name:_unescape(s),id:'',flag})
}
}
return eps
}
// 播放地址分类：源站返回的「地址」有时是网页（播放页）、有时是脚本/统计像素。
// 这两种丢给 AVPlayer 只会黑屏到 20 秒超时，先在本地判掉，直接说明原因。
type UrlKind='hls'|'video'|'page'|'other'
function urlKind(u:string):UrlKind{
const s=String(u??'').trim()
if(!/^https?:\/\//i.test(s))return 'other'
const low=s.toLowerCase()
if(/\.m3u8(\?|#|$)/.test(low)||/[?&]type=m3u8/.test(low))return 'hls'
if(/\.(mp4|m4v|mov|flv|ts|mkv|webm|mp3|m4a|aac)(\?|#|$)/.test(low))return 'video'
if(/\.(html?|php|aspx?|jsp|do)(\?|#|$)/.test(low))return 'page'
if(/\/(play|vodplay|v_play|player)(\/|\?|$)/i.test(low))return 'page'
return 'other'
}
// 线路成色：这条线路里有多少集本身就是 http 直链。直链线路不用再让 Python 去解析
// 播放页，播放成功率明显更高；「需解析」线路才是「点开没反应」的主要来源。
function lineDirect(eps:Episode[],flag:string):{ok:number,total:number}{
let ok=0,total=0
for(const e of eps){
if(e.flag!==flag)continue
total++
const k=urlKind(e.id)
if(k==='hls'||k==='video')ok++
}
return {ok,total}
}
// 默认线路：直链比例最高的那条（同比例保留源站原本的顺序）。
function bestLine(eps:Episode[]):string{
let best='',bestRate=-1
const seen:string[]=[]
for(const e of eps){
if(seen.indexOf(e.flag)>=0)continue
seen.push(e.flag)
const d=lineDirect(eps,e.flag)
const rate=d.total?d.ok/d.total:0
if(rate>bestRate){bestRate=rate;best=e.flag}
}
return best||String(eps[0]?.flag??'默认')
}
// 同一集在其它线路里的对照条目：先按集名找同名，找不到就按原序号 ——
// 各线路的集数不一定一一对应。用于「这条线路不通就就地试下一条」，不必换源重来。
function altCandidates(eps:Episode[],i:number):Episode[]{
const cur=eps[i];if(!cur)return []
const byFlag:Record<string,Episode[]>={}
for(const e of eps)(byFlag[e.flag]=byFlag[e.flag]||[]).push(e)
const pos=(byFlag[cur.flag]??[]).indexOf(cur)
const out:Episode[]=[]
for(const f of Object.keys(byFlag)){
if(f===cur.flag)continue
const list=byFlag[f]
const hit=list.find(e=>e.name===cur.name)??list[pos>=0?pos:0]
if(hit&&hit.id)out.push(hit)
}
return out
}
// m3u8 预检：播放列表本来就小（几 KB），取回来看到 #EXTM3U 才算活的。
// 死链在这里 6 秒判掉，不用让播放器黑屏 20 秒。预检走全局 HTTP 设置，
// 与源站自定义 Referer 可能不一致，所以只用来「先试下一条」，不作为最终结论。
async function hlsAlive(u:string):Promise<boolean>{
try{const t=await fetchUrl(u,2500);return /#EXTM3U/i.test(t)}catch(e:any){try{pushDiagRef?.('m3u8 预检请求失败：'+String(e?.raw??e?.message??e).slice(0,120))}catch(_){}return false}
}
// 相对地址补全（Scripting 里没有 Web 的 URL 对象，手写几行够用）。
function absUrl(u:string,base:string):string{
const s=String(u??'').trim()
if(/^https?:\/\//i.test(s))return s
if(s.startsWith('//'))return 'https:'+s
const m=/^(https?:\/\/[^/]+)/i.exec(base)
const root=m?m[1]:''
if(!root)return s
if(s.startsWith('/'))return root+s
const dir=base.replace(/[?#].*$/,'').replace(/\/[^/]*$/,'/')
return dir+s
}
// 播放页捞地址：源站的解析规则跟不上改版时，地址往往还明明白白写在页面里
// （内嵌 JSON、<video src>、或某段 script 拼出来的 m3u8）。这里只认明确后缀，
// 优先 m3u8（体积小、起播快），捞不到就返回空串，如实报「页里也没有」。
function sniffMedia(text:string,base:string):string{
 // 页面里的地址常被 JSON 转义（斜杠前多一个反斜杠），先把这种写法还原成普通斜杠。
const body=String(text??'').replace(/\\\//g,'/')
const re=/(?:https?:)?\/\/[^\s"'<>()\\]+?\.(?:m3u8|mp4)(?:\?[^\s"'<>()\\]*)?/ig
const hit=body.match(re)
if(!hit||!hit.length)return ''
const hls=hit.find(x=>/\.m3u8/i.test(x))
return absUrl(String(hls??hit[0]),base)
}
// 注意：这个函数在组件外，**不能**调 pushDiag（那是组件内的函数，真机上会抛
// ReferenceError: Can't find variable: pushDiag），原因用返回值带给调用方去记日志。
async function sniffFromPage(page:string):Promise<{url:string,why:string}>{
  // 重新导入了同名文件：把墓碑清掉，否则以后这个文件名再缺也不会被孤儿登记接回来。
try{
const txt=await fetchUrl(page,4000)
const got=sniffMedia(txt,page)
return {url:got,why:got?'':'播放页里没找到 m3u8/mp4：'+page.slice(0,120)}
}catch(e){
return {url:'',why:'播放页抓取失败：'+String(e).slice(0,100)}
}
}
// —— 日志导出用到的文件（只做这一件事）——
// 屏幕上的日志只留 30 条，出 App 就没了；导出的目的是「从安装开始的全量」，
// 所以每一行都追加到 Documents/VPlayer/logs/diag.log，导出按钮把它复制成带日期的文件。
// 注意：这些状态**必须写在组件外**。放 App() 里会随每次重渲染被重置成空串，
// 导出读到的就是 0 行，而且每次落盘都用空串覆盖历史。
const LOG_KEEP=3000
// 屏幕上只显示「关键信息」：导入、清理、搜索结论、失败原因、协议异常、报错。
// 批次明细（每批多少源/通几个）、耗时构成这类细节不上屏 —— 它们照常写进文件，
// 导出就能完整看到。判据收在这一处，改这里即可，不必去几十个调用点加参数。
const KEY_LOG=/^(\[缓存\]|直播|合集导入|上次运行|Documents 目录|源目录里|已恢复|已把 |源文件缺失|启动清理|升级迁移|已自动重置|导入完成|链接导入|视频备份|已彻底删除|已清空源库|清理重复源|清理坏源|全源搜索|内容判重|不可搜 |失败原因 TOP|仍有 |自检|源文件自检|已重置|播放失败|同步未完成|日志已导出|运行日志视图已清空|错误)/
let LOG_TEXT=''
let logBuf:string[]=[]
let logTimer:any=null
let logFlushing=false
function logDirNow():string{
   // 上一次是不是崩的：面包屑停在非 idle 就说明那个阶段没走完。
try{
const docs=String((FileManager as any).documentsDirectory??'')
return docs?Path.join(docs,'VPlayer','logs'):Path.join(Script.directory,'logs')
}catch(e){return Path.join(Script.directory,'logs')}
// MIGRATION-OLD-PATH-BEGIN
}
function logFilePath():string{return Path.join(logDirNow(),'diag.log')}
// MIGRATION-OLD-PATH-BEGIN
// 1.0.5 起数据目录统一 Documents/VPlayer。旧目录有两个（由新到旧）：
// Documents/VideoHub-Demo（1.0.4 及以前）、Documents/VideoHub（更早）。
// 启动时（读日志/初始化源目录之前）把两个旧目录逐文件并入新目录：
// sources/livetv/live/share（备份）/logs/net_policy.json/保活素材全部在内。
// 决策在 migrate.ts 纯层：新目录不存在/为空则整体搬；两边都有以新目录
// 为准、旧的只补缺不覆盖，logs/diag.log 撞名则旧历史拼前面；补完清理
// 旧目录。标记用 vpDirMigrated/vpDirMigrating；旧标记 vhDirMigrated 只
// 证明 VideoHub 已迁到 VideoHub-Demo，不能挡住本次迁移，迁完一并删除。
// 有文件失败不阻断启动：dirMigrationIncomplete 置真、旧目录保留、下次
// 重试，源清单据此不做缺失清理（源还在旧目录，不能当缺失剔除）。
let dirMigrationPromise:Promise<string>|null=null
let dirMigrationIncomplete=false
function migrateLegacyAppDir():Promise<string>{
if(dirMigrationPromise)return dirMigrationPromise
dirMigrationPromise=(async():Promise<string>=>{
    // 「不可搜」标记的迁移：升级后第一件事就是把误判的标记清掉。
    // 早期桥实现曾把 payload 串掉，一批源被记成「批量搜索无结果」；这些标记如果
    // 原样留着（旧标记没记 why，分不清哪条是真坏的），用户一搜就报「不可搜」，
    // 只能自己去点「重置」—— 升级等于把旧版本的锅丢给用户背。现在按 why 分：
    // syntax（源编译不过，与版本无关）和 detail（站点不支持搜索）留着，net 与
    // 没有 why 的旧标记一律清掉重探。只跑一次（capsVer 记住当前版本）。
try{
if(Storage.get<boolean>('vpDirMigrated'))return ''
const docs=String((FileManager as any).documentsDirectory??'')
if(!docs)return ''
const fm:any=FileManager as any
const newRoot=Path.join(docs,NEW_APP_DIR)
const listNames=async(dir:string):Promise<string[]|null>=>{
   // 示例源随包在脚本 sources/ 里，存档/运行目录里可能没有副本（启动拷贝失败时
   // 同步也补不上）。调用前直接从随包位置补进运行目录，别让 Python 抛
   // FileNotFoundError 把容器路径甩到界面上；用户删过示例源就明确说已删除。
   // 已删除的情况已在 req 入口静默拦截，这里只处理示例源还在、补副本。
try{
const raw:any=await fm.readDirectory(dir)
if(!Array.isArray(raw))return null
return raw.map((n:any)=>String(typeof n==='string'?n:(n&&n.name)||'')).filter(Boolean)
}catch(e){return null}
}
   // 递归收集相对文件清单 + 子目录清单；任一目录读不出来记 unreadable，
   // 调用方据此放弃本轮（看不清两边有什么就搬，可能覆盖新数据）。
const collect=async(root:string):Promise<{files:string[],dirs:string[],unreadable:boolean}>=>{
const files:string[]=[],dirs:string[]=[]
let unreadable=false
const walk=async(rel:string):Promise<void>=>{
const names=await listNames(rel?Path.join(root,rel):root)
if(!names){unreadable=true;return}
for(const name of names){
const childRel=rel?rel+'/'+name:name
const src=Path.join(root,childRel)
let isDir=false
try{isDir=typeof fm.isDirectory==='function'?!!(await fm.isDirectory(src)):!!(await listNames(src))}catch(e){}
if(isDir){dirs.push(childRel);await walk(childRel)}
else files.push(childRel)
}
}
await walk('')
return {files,dirs,unreadable}
}
const legacyRoots:{name:string,root:string}[]=[]
for(const name of LEGACY_APP_DIRS){
const root=Path.join(docs,name)
if(await fm.exists(root))legacyRoots.push({name,root})
}
if(!legacyRoots.length){
    // 旧目录已不在（全新安装或上次已迁完只差打标记）：收尾标记即可。
Storage.set('vpDirMigrated',true);Storage.set('vpDirMigrating',false)
try{Storage.remove('vhDirMigrated');Storage.remove('vhDirMigrating')}catch(e){}
return ''
}
Storage.set('vpDirMigrating',true)
const moveFile=async(src:string,dst:string):Promise<boolean>=>{
 // 墓碑：文件没删掉（被占用 / 权限）时，至少别在下次启动被孤儿登记又加回来。
try{
const parent=dst.slice(0,dst.lastIndexOf('/'))
if(parent)try{await fm.createDirectory(parent,true)}catch(e){}
for(const m of ['rename','moveItem','move','renameItem']){
if(typeof fm[m]==='function'){await fm[m](src,dst);return await fm.exists(dst)}
}
if(typeof fm.copyFile==='function'){
await fm.copyFile(src,dst)
if(!(await fm.exists(dst)))return false
await fm.remove(src)
return true
}
const body=await fm.readAsString(src)
await fm.writeAsString(dst,body)
if(!(await fm.exists(dst)))return false
await fm.remove(src)
return true
}catch(e){return false}
}
let moved=0,failed=0
const doneNames:string[]=[]
for(const legacy of legacyRoots){
const oldScan=await collect(legacy.root)
const newScan=(await fm.exists(newRoot))?await collect(newRoot):{files:[] as string[],dirs:[] as string[],unreadable:false}
if(oldScan.unreadable||newScan.unreadable){failed++;continue}
const plan=planDirMigration(oldScan.files,newScan.files)
let legacyFailed=0
for(const action of plan.actions){
const src=Path.join(legacy.root,action.rel)
const dst=Path.join(newRoot,action.rel)
   // 完整性标记：上次落盘成功且大小对得上才复用，避免半截文件被当成好素材反复失败。
let ok=false
if(action.kind==='move'){
ok=await moveFile(src,dst)
if(ok)moved++
}else if(action.kind==='merge-log'){
 // 墓碑：文件没删掉（被占用 / 权限）时，至少别让自愈逻辑把清单又补回来。
try{
const oldText=String((await fm.readAsString(src))??'')
const newText=String((await fm.readAsString(dst))??'')
if(oldText&&newText.indexOf(oldText.slice(0,80))<0)await fm.writeAsString(dst,oldText+newText)
await fm.remove(src);ok=true;moved++
}catch(e){ok=false}
}else{ // skip-existing：以新目录为准，旧副本随旧目录清理
try{await fm.remove(src);ok=true}catch(e){ok=false}
}
if(!ok)legacyFailed++
}
    // 子目录自深到浅、迁空才删：remove 是递归删除，里面还有没迁成的文件时绝不能删。
const dirsDeepFirst=oldScan.dirs.slice().sort((a,b)=>b.split('/').length-a.split('/').length)
for(const rel of dirsDeepFirst){
 // 墓碑：文件没删掉（被占用）时，别在下次启动被孤儿登记又加回来。
try{
const left=await listNames(Path.join(legacy.root,rel))
if(left&&!left.length)await fm.remove(Path.join(legacy.root,rel))
}catch(e){}
}
   // 耗时构成：真机上一批固定 10s、并发翻倍也不变 —— 只看总时长没法判断
   // 是「起线程卡住」「源加载吃满 GIL」还是「网络尾延迟」。前几批各记一行明细，
   // 后面用一行汇总，别把诊断日志刷满。
try{
const left=await listNames(legacy.root)
if(left&&!left.length)await fm.remove(legacy.root)
}catch(e){}
failed+=legacyFailed
if(!legacyFailed)doneNames.push('Documents/'+legacy.name)
}
const outcome=summarizeMigration(failed)
if(outcome.incomplete){
dirMigrationIncomplete=true
return '升级迁移：旧目录有 '+String(failed)+' 个文件没迁成（已迁 '+String(moved)+' 个），旧目录保留原样，下次启动重试；源清单未做缺失清理，源文件仍可从旧目录找回'
}
Storage.set('vpDirMigrated',true)
Storage.set('vpDirMigrating',false)
try{Storage.remove('vhDirMigrated');Storage.remove('vhDirMigrating')}catch(e){}
return '升级迁移：已把旧目录 '+doneNames.join('、')+' 并入 Documents/'+NEW_APP_DIR+'（搬移/合并 '+String(moved)+' 个文件），源库/日志/备份文件都在新目录'
}catch(e){
dirMigrationIncomplete=true
return '升级迁移失败：'+String(e).slice(0,120)+'；旧目录保留原样，下次启动重试'
}
})()
return dirMigrationPromise
// MIGRATION-OLD-PATH-END
}
async function bootLog():Promise<void>{
  // 同一个内容哈希在多批里反复失败：把「几份副本、几个路径」直接写出来。
  // 12 批每批首败同一份源、×N 一直是 1（旧口径），就是这条线索缺位的后果。
try{
await FileManager.createDirectory(logDirNow(),true)
if(await FileManager.exists(logFilePath())){
LOG_TEXT=String((await FileManager.readAsString(logFilePath()))??'')
}
}catch(e){LOG_TEXT=''}
}
let logFlushPromise:Promise<void>|null=null
let logDirReady=false // 日志目录只建一次，每次落盘不再重复 createDirectory
function flushLog():Promise<void>{
if(logFlushPromise)return logFlushPromise
if(!logBuf.length)return Promise.resolve()
logFlushPromise=flushLogOnce().finally(()=>{logFlushPromise=null})
return logFlushPromise
}
async function flushLogOnce():Promise<void>{
logFlushing=true
try{
if(!logDirReady){await FileManager.createDirectory(logDirNow(),true);logDirReady=true}
  // 落盘期间新进来的行也要一起写完：以前只写第一批，后续关键行（预检/open）
  // 滞留在缓冲区里，崩溃时整段丢失，日志永远停在「解析已返回」。
while(logBuf.length){
const batch=logBuf
logBuf=[]
LOG_TEXT=(LOG_TEXT?LOG_TEXT+'\n':'')+batch.join('\n')
if(LOG_TEXT.length>LOG_KEEP*40){
const arr=LOG_TEXT.split('\n')
if(arr.length>LOG_KEEP)LOG_TEXT=arr.slice(arr.length-LOG_KEEP).join('\n')
}
await FileManager.writeAsString(logFilePath(),LOG_TEXT)
}
}catch(e){}
logFlushing=false
}
function scheduleFlush(){
if(logTimer!==null)return
logTimer=setTimeout(()=>{logTimer=null;void flushLog()},5000)
}
// 关脚本时日志立刻落盘：5 秒防抖窗口里的关键行不能随进程一起丢。
registerVpShutdown(()=>{
if(logTimer!==null){clearTimeout(logTimer);logTimer=null}
void flushLog()
})
// 后台保活状态必须放模块级：放组件里每次渲染都重置，「已拒绝不再重试」记不住，
// 每次全源搜索都会重新申请，宿主就每次弹升级提示。
// 两条路（决策在 keepalive.ts）：audio=BackgroundKeeper（TF/PRO 无感，正式版非 PRO 被拒）；
// pip=静音循环视频进系统画中画小窗（正式版非 PRO 也能用，SideInstaller 非 TF 版同款原理）。
let keeperOn=false
let keeperMode:'none'|'audio'|'pip'='none'
// BackgroundKeeper 被拒时间戳：30 天内完全不再调用它（申请/查状态/停止都算，
// 宿主对任何 BackgroundKeeper API 都可能弹 TF 提示），直接走小窗待命；
// 期满才重试一次，申请成功清掉记录。更早版本的 7 天冷却键（到期时刻，
// 已由启动键名迁移统一到 vp*）迁移过来：被拒时刻 = 到期时刻 - 7 天。
let keeperBkRejectedAt=0
try{
keeperBkRejectedAt=Number(Storage.get('vpBkRejectedAt')??0)||0
if(!keeperBkRejectedAt){
const until=Number(Storage.get('vpKeeperDeniedUntil')??0)||0
if(until>Date.now()){
keeperBkRejectedAt=until-7*24*3600*1000
Storage.set('vpBkRejectedAt',keeperBkRejectedAt)
}
}
}catch(e){}
// 申请超时可能迟到成功：只有这种情况（或音频保活真的开着）释放时才需要
// stopKeepAlive 收尾；明确被拒的轮次一次都别碰 BackgroundKeeper。
let keeperBkMaybeOn=false
function keeperDeny(){
keeperBkRejectedAt=Date.now()
try{Storage.set('vpBkRejectedAt',keeperBkRejectedAt)}catch(e){}
}
function keeperClearDeny(){
keeperBkRejectedAt=0
try{Storage.set('vpBkRejectedAt',0)}catch(e){}
}
function keeperSetting():KeeperSetting{
 // 保活固定自动：优先无感音频，不可用自动小窗；不再提供设置面板。
return 'auto'
}
// 小窗保活的跨组件控制面：App 决定「要不要保活」，KeepAlivePipView 负责小窗本身。
// 用订阅而不是 props，是因为小窗视图必须只挂载一次（重建源视图会把活着的小窗打掉），
// 而 App 每次搜索进度都会重渲染。ui 状态回流给 App 显示在搜索进度行下方。
const pipCtl={
want:false,
closed:false,
ui:'none' as KeeperUiState,
reopenAt:0,
listeners:new Set<()=>void>(),
setWant(v:boolean){if(this.want!==v){this.want=v;this.emit()}},
setUi(v:KeeperUiState){if(this.ui!==v){this.ui=v;this.emit()}},
 // 用户在状态行点「重新开启小窗」：want 没变，靠时间戳把这次意图传给小窗视图。
reopen(){this.reopenAt=Date.now();this.emit()},
emit(){this.listeners.forEach(f=>{try{f()}catch(e){}})},
}
// 关闭脚本时释放保活：小窗走 pipCtl 停，音频保活只在真的开着/可能迟到
// 成功时才碰 BackgroundKeeper（被拒冷却期一次都别碰，免得关脚本弹升级提示）。
function stopKeeperForExit(){
const wasMode=keeperMode
keeperOn=false;keeperMode='none'
// 只落 closed 闩阻止保活再拉起；want 快照留给 shutdown handler 判读是否待命。
pipCtl.closed=true
if(shouldTouchBk({audioActive:wasMode==='audio',bkMaybeOn:keeperBkMaybeOn})){
keeperBkMaybeOn=false
try{void (globalThis as any).BackgroundKeeper?.stopKeepAlive?.()}catch(e){}
}
}
// 当前播放集标签按所在线路内计算：eps 是多线路汇总列表，
// 直接对全量算标签会把第 1 集报成几百集。
function epLabelInLine(eps:any[],i:number):string{
const cur=eps[i];if(!cur)return ''
const inLine=eps.filter(e=>e.flag===cur.flag)
const ord=inLine.indexOf(cur)
return epLabels(inLine.map(e=>String(e.name??'')))[ord]??String(cur.name??'')
}
// 诊断日志不再挂实时时钟时间戳行（用户要求删除）：日志行本身带时刻，时钟只占一行。
// 源链接抽屉的解析计数提示只露 5 秒：它是一次性信息，长期挂在选集/首页顶部像报错。
// 主界面小唱片浮标：旋转角度状态关在自己组件里。以前角度 state 在 App 根部、
// 50ms 一次 setState，等于全源搜索时整棵树（结果列表+音乐视图）20 次/秒重渲染，
// 这是「放音乐+全源搜索明显卡顿」的主因。隔离后旋转只重渲染这个小按钮；帧间隔 200ms、步长同步加倍，转速不变，
// 旋转步进 100ms×6°（转速 60°/s 不变）：500ms×30° 跳帧明显卡顿，
// 角度状态已隔离在本组件，100ms 只重渲染这个小浮标，不拖整树。
function MusicFloatButton(props:any){
const [discAngle,setDiscAngle]=useState(0)
// 手动拖动位置：相对默认右下角的左移/上移量，落盘记住（vpMusicFloatPos），
// 下次启动/重挂恢复；钳制在屏内防拖丢。拖动超容差后抑制窗吞掉松手
// 误触的按钮 action，单击/双击判读不受拖动污染；拖动开始清待判单击。
const floatPosRef=useRef<any>(null)
if(!floatPosRef.current){
let right=0,up=0
try{const raw:any=Storage.get('vpMusicFloatPos');const v=typeof raw==='string'?JSON.parse(raw):raw;right=Math.max(0,Number(v?.right)||0);up=Number(v?.up)||0}catch(e){}
floatPosRef.current={right,up,baseRight:right,baseUp:up,suppressUntil:0}
}
const [floatPos,setFloatPos]=useState(()=>({right:floatPosRef.current.right,up:floatPosRef.current.up}))
function clampFloat(right:number,up:number){
const w=deviceWidth();let h=844
try{const d=(globalThis as any).Device;const hh=Number(d?.sceneBounds?.height??d?.screen?.height??0);if(hh>0)h=hh}catch(e){}
return {right:Math.min(Math.max(0,right),Math.max(0,w-110)),up:Math.min(Math.max(-40,up),Math.max(0,h-220))}
}
function floatDragGesture(){
if(typeof DragGesture!=='function')return undefined
return DragGesture({minDistance:12}).onChanged((d:any)=>{
const dx=Number(d?.translation?.width??d?.translation?.x??0)
const dy=Number(d?.translation?.height??d?.translation?.y??0)
if(Math.max(Math.abs(dx),Math.abs(dy))>14){floatPosRef.current.suppressUntil=Date.now()+600;try{props.onDragStart&&props.onDragStart()}catch(e){}}
const next=clampFloat(floatPosRef.current.baseRight-dx,floatPosRef.current.baseUp-dy)
floatPosRef.current.right=next.right;floatPosRef.current.up=next.up;setFloatPos(next)
}).onEnded((d:any)=>{
const dx=Number(d?.translation?.width??d?.translation?.x??0)
const dy=Number(d?.translation?.height??d?.translation?.y??0)
const next=clampFloat(floatPosRef.current.baseRight-dx,floatPosRef.current.baseUp-dy)
floatPosRef.current.right=next.right;floatPosRef.current.up=next.up
floatPosRef.current.baseRight=next.right;floatPosRef.current.baseUp=next.up
if(Math.max(Math.abs(dx),Math.abs(dy))>14)floatPosRef.current.suppressUntil=Date.now()+600
setFloatPos(next)
try{Storage.set('vpMusicFloatPos',next)}catch(e){}
})
}
function guardedFloat(fn:any){return ()=>{if(Date.now()<floatPosRef.current.suppressUntil)return;fn&&fn()}}
useEffect(()=>{
if(!props.playing)return
const t=setInterval(()=>setDiscAngle((a:number)=>(a+6)%360),100)
return ()=>clearInterval(t)
},[props.playing])
const label=props.playing?'播放中':'已暂停'
// 右上角 × 彻底退出音乐（停播清队列藏唱片），与唱片本体分开两个按钮、互不触发。
// 像素级居中（不用 padding 参与横向定位，宿主 frame+padding 叠加口径真机偏位）：
// 容器宽 98 左对齐；唱片 52（46+3*2）左侧定宽 16，唱片中心 x=16+26=42；
// 标签 Text 定宽 84 左对齐贴容器左缘、居中排版，中心同为 x=42，严格同轴。
// 右侧 14 为屏幕边距留白（98-84），× 贴容器右上角（中心 x=82），与唱片拉开；
// × 透明背景须带近乎透明的底（alpha 0.01）撑满 32 见方命中区，
// 纯透明 VStack 在宿主上只有字形像素可点，真机 × 曾失效。
return (
<VStack spacing={2} alignment="leading" frame={{width:98}} padding={{bottom:props.bottom+floatPos.up,trailing:floatPos.right}} simultaneousGesture={floatDragGesture()}>
<ZStack alignment="topTrailing" frame={{width:98,height:68}}>
<Button buttonStyle="borderless" accessibilityLabel={props.playing?'暂停播放，播放中；连点两次打开播放器':'继续播放，已暂停；连点两次打开播放器'} action={guardedFloat(props.action)}>
<HStack alignment="center" spacing={0} frame={{width:98,height:68}} contentShape="rect"><VStack frame={{width:16,height:68}}/>
<VStack padding={3} background={{style:"#17171A",shape:{type:"rect",cornerRadius:999}} as any} rotationEffect={discAngle}>
{props.img&&vpCoverGate.shouldLoad(props.img)?<Image imageUrl={coverThumbUrl(props.img,92)} resizable scaleToFill frame={{width:46,height:46}} clipShape="circle" placeholder={<Image systemName="music.note" foregroundStyle="white" frame={{width:46,height:46}}/>}/>:<Image systemName="music.note" foregroundStyle="white" frame={{width:46,height:46}}/>}
</VStack>
<Spacer/></HStack>
</Button>
<Button buttonStyle="borderless" accessibilityLabel="退出音乐播放" action={guardedFloat(props.onClose)}>
<VStack frame={{width:44,height:44}} contentShape="rect" background={{style:"rgba(255,255,255,0.01)",shape:{type:"rect",cornerRadius:999}} as any}>
<Image systemName="xmark" foregroundStyle="#111111" frame={{width:14,height:14}}/>
</VStack>
</Button>
</ZStack>
<Text font="caption2" foregroundStyle={VP_SECONDARY} frame={{width:84}} multilineTextAlignment="center">{label}</Text>
</VStack>
)
}
// ===== 小窗保活视图（只挂载一次，App 根部叠加）=====
// 一段静音循环视频进系统画中画：进程因为「正在播视频」被系统保住，切后台/熄屏
// 搜索都继续。相对 SideInstaller 非 TF 版的粗糙实现，这里收敛了四点：
//  ① 内嵌源视图先用 2×2 近乎不可见，不在界面上占一块蓝盒子；拉不起才自愈放大
//     到 64×36 小卡片重试（keepalive.ts 的 nextInlineLevel），成功后保持；
//  ② 小窗内容是品牌化的「后台运行中」画面，用户一看就知道它是什么、可拖到边缘收起；
//  ③ 用户手动关掉小窗就尊重，本轮不再自动重开（状态行会说明，可点按钮重开）；
//  ④ 系统异常停掉时最多自动重启 3 次、间隔 10 秒，不反复闪烁。
// 素材落盘：mp4 以 base64 随仓库分发，首次启用时经 runtime.py 解码到 App 根目录复用。
function KeepAlivePipView(){
const p=useRef<AVPlayer|null>(null);if(!p.current)p.current=new AVPlayer();const player=p.current
const pipStatus=useObservable<PIPStatus>()
const [level,setLevel]=useState<InlineLevel>(0)
 // scripting 不导出 useMemo（真机白屏实测），单例一律走 useRef 懒初始化。
const pipRef=useRef<any>(undefined)
if(pipRef.current===undefined){
try{
const ctor=(globalThis as any).VideoPictureInPictureController
pipRef.current=(typeof ctor==='function'&&(typeof ctor.isSupported!=='function'||ctor.isSupported()))?new ctor():null
}catch(e){pipRef.current=null}
}
const pip=pipRef.current
const st=useRef({ready:false,starting:false,running:false,userClosed:false,failed:false,restarts:0,lastStartAt:0,startedAt:0,assetPath:'',level:0 as InlineLevel,restartTimer:null as any,gen:0}).current
function diag(t:string){try{pushDiagRef?.(t)}catch(e){}}
 // 终局失败标记：pipCtl.setUi 会 emit 回 onCtl，没有这个标记，
 // 「开启失败」的状态回流会立刻把小窗又拉起来，重启节制全部失效。
function markFailed(){st.failed=true;pipCtl.setUi('pip-failed')}
function clearRestartTimer(){if(st.restartTimer!==null){clearTimeout(st.restartTimer);st.restartTimer=null}}
async function ensureAsset():Promise<string>{
if(st.assetPath)return st.assetPath
const docs=String((FileManager as any).documentsDirectory??'')
if(!docs)return ''
const dir=Path.join(docs,'VPlayer')
const mp4=Path.join(dir,'keepalive.mp4')
try{
await FileManager.createDirectory(dir,true)
let ok=false
try{ok=(await FileManager.exists(mp4))&&Number(Storage.get('vpKeepaliveAssetSize')??0)===KEEPALIVE_MP4_SIZE}catch(e){}
if(!ok){
const b64=Path.join(dir,'keepalive.b64')
await FileManager.writeAsString(b64,KEEPALIVE_MP4_B64)
const payload=JSON.stringify({allowDirs:[dir],sourcePath:'',operation:'materializeKeepalive',args:[b64,mp4]})
const output=await runHostPython(payload,30000,'保活素材')
const line=output.split('\n').find((l:string)=>l.indexOf('VH_RESULT=')>=0)
const out=line?JSON.parse(line.slice(line.indexOf('VH_RESULT=')+10)):null
if(!out||out.ok!==true||Number(out.data?.size)!==KEEPALIVE_MP4_SIZE)throw new Error('素材落盘失败')
try{Storage.set('vpKeepaliveAssetSize',KEEPALIVE_MP4_SIZE)}catch(e){}
try{await FileManager.remove(b64)}catch(e){}
}
st.assetPath=mp4
return mp4
}catch(e){
diag('小窗保活素材准备失败：'+String(e).slice(0,80))
return ''
}
}
function escalate(outcome:'refused'|'failed'):boolean{
const next=nextInlineLevel(st.level,outcome)
if(next===st.level)return false
st.level=next;setLevel(next)
diag('小窗保活：小尺寸内嵌视图拉不起，放大重试')
  // 等一帧让新尺寸的视图完成布局再拉小窗。
setTimeout(()=>{if(pipCtl.want&&!pipCtl.closed&&!st.running&&!st.userClosed&&!st.failed)startPip(true)},600)
return true
}
function startPip(manual:boolean){
if(pipCtl.closed||!pipCtl.want)return
if(st.starting||st.running)return
if(manual)st.failed=false
clearRestartTimer()
st.starting=true
   // 音频会话必须先配置（官方示例：await setCategory + await setActive），否则 PiP/后台播放静默失败。
void (async()=>{
try{
const path=await ensureAsset()
if(!path){markFailed();return}
if(!pipCtl.want||pipCtl.closed)return
if(!st.ready){
      // keeper mix：保活静音不抢会话、不打断用户正在听的其他软件；
      // 主媒体 claim 时切回独占（share.activateVpAudioSession）。
await activateVpAudioSession('keeper')
if(!pipCtl.want||pipCtl.closed)return
player.numberOfLoops=-1
player.volume=0.01
let loadError=false
const ready=new Promise<void>(resolve=>{
let done=false
const finish=()=>{if(!done){done=true;resolve()}}
player.onReadyToPlay=finish
      // 出错不能算「就绪」：否则 ready 永久为真，之后每次重开都不再重新加载素材，
      // 点「重新开启小窗」也救不回来。出错就清掉 ready，下次从加载素材重来。
player.onError=(message:string)=>{loadError=true;st.ready=false;diag('小窗保活视频错误：'+String(message).slice(0,80));finish()}
setTimeout(finish,3000)
})
if(!player.setSource(path)){markFailed();diag('小窗保活视频加载被拒');return}
player.play()
     // 等播放器真正就绪再拉小窗：没就绪就 start 是 SideInstaller 早期反复失败的主因之一。
await ready
if(loadError){markFailed();return}
st.ready=true
}
if(!pipCtl.want||pipCtl.closed)return
player.play()
st.lastStartAt=Date.now()
if(pip&&!manual){
     // 前台只待命不呼出：内嵌视频已在播，靠 canStartPictureInPictureAutomaticallyFromInline
     // 在切后台/熄屏时由系统自动进小窗。手动「重新开启」才立即呼出。
if(st.level===0){st.level=1;setLevel(1)}
pipCtl.setUi('pip-armed')
diag('小窗保活已待命：切后台时显式启动小窗（layer 无自动 PiP）')
}else if(pip){
const ok=pip.start()
if(!ok&&!escalate('refused')){
markFailed()
diag('小窗保活开启被拒：'+String(pip.lastError??'未知原因')+'（切后台后搜索可能被暂停）')
}
      // 已排放大重试，escalate 内部的定时器会拉起。
}else{
     // 无 controller 的旧宿主：靠 canStartPictureInPictureAutomaticallyFromInline
     // 在切后台时自动进小窗，这里先把视频播起来待命，并把状态告诉用户，
     // 不能让状态行一直空白、用户以为没保活。
pipCtl.setUi('pip')
diag('小窗保活待命：切后台时自动进小窗（宿主无画中画控制器）')
}
}catch(e){
markFailed()
diag('小窗保活开启失败：'+String(e).slice(0,80))
}finally{st.starting=false}
})()
}
function stopPip(){
st.gen++
try{pip?.stop()}catch(e){}
try{player.pause()}catch(e){}
try{player.stop()}catch(e){}
st.running=false;st.startedAt=0
}
 // 启动自检（顺序很重要）：
 //   1. 把源目录指到 App 级 Documents（容器之外，覆盖安装不动）；
 //   2. 源列表为空时按持久目录的 _index.json 重建（Storage 被清也能救回来）；
 //   3. 逐个确认文件在，缺失的条目剔出源库（正文只存本地存档，不再有 Storage 备份）。
useEffect(()=>{
if(pip){
pip.onPossibleChanged=()=>{
}
pip.onStateChanged=(s:string)=>{
if(s==='didStart'){
if(!pipCtl.want||pipCtl.closed){try{pip.stop()}catch(e){}return}
st.running=true;st.startedAt=Date.now();st.failed=false
clearRestartTimer()
pipCtl.setUi('pip')
diag('小窗保活已开启：切到其他 App 或熄屏，搜索都会继续')
}else if(s==='didStop'||s==='failedToStart'){
const wasRunning=st.running
const startedAt=st.startedAt
st.running=false;st.startedAt=0
if(!pipCtl.want){pipCtl.setUi('none');return}
if(s==='failedToStart'){
if(escalate('failed'))return
markFailed()
diag('小窗保活开启失败：'+String(pip.lastError??'未知原因'))
return
}
     // 运行满 3 秒后停掉 = 用户手动关的。尊重它，本轮不再自动重开；
     // 刚启动就被系统停掉才按异常处理（keepalive.ts isUserClose）：
     // 先放大内嵌视图（2×2 拉不起是最常见原因），已放大则按冷却延时有限次重启，
     // 冷却期内被停不能直接认输——那正是重启逻辑最该生效的时刻。
if(wasRunning&&isUserClose(startedAt,Date.now())){
st.userClosed=true
clearRestartTimer()
// 用户关小窗 = 明确不要保活：内嵌静音视频一并暂停，不留后台空转/叠音。
try{player.pause()}catch(e){}
pipCtl.setUi('pip-closed')
diag('小窗保活已被关闭：本轮不再自动重开，切后台后可能被系统暂停')
}else if(escalate('failed')){
}else{
const delay=pipRestartDelayMs({wanted:pipCtl.want,userClosed:st.userClosed,restarts:st.restarts,lastStartAt:st.lastStartAt,now:Date.now()})
if(delay===null){
markFailed()
diag('小窗保活多次被系统停掉，已停止自动重启（切后台后搜索可能被暂停，可点「重新开启小窗」）')
}else{
st.restarts+=1
clearRestartTimer()
st.restartTimer=setTimeout(()=>{st.restartTimer=null;if(pipCtl.want&&!pipCtl.closed&&!st.running&&!st.userClosed&&!st.failed)startPip(true)},delay)
}
}
}
}
}
let seenReopenAt=0
const onCtl=()=>{
if(pipCtl.reopenAt!==seenReopenAt){
seenReopenAt=pipCtl.reopenAt
if(pipCtl.want&&!st.running){st.userClosed=false;st.restarts=0;st.failed=false;startPip(true);return}
}
if(pipCtl.want){
    // failed 是终局：状态回流（setUi 的 emit）不能把失败的小窗又拉起来。
if(!st.running&&!st.userClosed&&!st.failed)startPip(false)
}else{
st.userClosed=false;st.restarts=0;st.failed=false
clearRestartTimer()
stopPip()
pipCtl.setUi('none')
}
}
pipCtl.listeners.add(onCtl)
 // layer 模式忽略 canStart...AutomaticallyFromInline（官方文档），待命不会
 // 自动进小窗；切 inactive/background 时显式 start，这才是确定路径。
let sceneListener:any=null
try{
const ae=(globalThis as any).AppEvents
if(ae&&ae.scenePhase&&typeof ae.scenePhase.addListener==='function'){
sceneListener=(phase:string)=>{if((phase==='inactive'||phase==='background')&&pipCtl.want&&!pipCtl.closed&&!st.running&&!st.userClosed&&!st.failed)startPip(true)}
ae.scenePhase.addListener(sceneListener)
}
}catch(e){}
// 关闭脚本时同步停保活小窗：卸载清理在 Script.exit 时不保证执行。
// 稳定流畅版：小窗关闭不再等待收窗信号，同步停播释放，退出不卡顿。
// 原生小窗窗口残留为已知宿主限制，不再以等待换取不确定的收窗。
const unregisterShutdown=registerVpShutdown(()=>{
clearRestartTimer()
pipCtl.closed=true;pipCtl.want=false
stopPip()
try{pip?.dispose()}catch(e){}
try{player.dispose()}catch(e){}
})
  // 慢速看门狗：保活期间每 5 秒确认视频还在播（被系统暂停就续上），
  // 不做 SideInstaller 那种 500ms 轮询。用户关掉小窗后不再打扰。
const timer=setInterval(()=>{
if(pipCtl.want&&!pipCtl.closed&&!st.userClosed){try{player.play()}catch(e){}}
},5000)
return ()=>{
unregisterShutdown()
pipCtl.listeners.delete(onCtl)
try{const ae=(globalThis as any).AppEvents;if(sceneListener&&ae&&ae.scenePhase&&typeof ae.scenePhase.removeListener==='function')ae.scenePhase.removeListener(sceneListener)}catch(e){}
clearInterval(timer)
clearRestartTimer()
try{pip?.dispose()}catch(e){}
try{player.stop()}catch(e){}
try{player.dispose()}catch(e){}
}
},[])
const frame=inlineFrame(level)
return pip?(
<AVPlayerView player={player} pipStatus={pipStatus} renderingMode="layer"
pictureInPictureController={pip} frame={frame} opacity={0.01} allowsPictureInPicturePlayback canStartPictureInPictureAutomaticallyFromInline/>
):(
<AVPlayerView player={player} pipStatus={pipStatus} renderingMode="controller"
showsPlaybackControls={false} allowsPictureInPicturePlayback
canStartPictureInPictureAutomaticallyFromInline updatesNowPlayingInfoCenter={false}
frame={frame} opacity={0.01}/>
)
}

// 主界面欢迎页：启动不进任何模块/子 tab，页面提示选择模块进入。
// 主导航不用系统 TabView：欢迎+五模块共 6 个 tab 会溢出合并成「更多」
// （网盘/设置被收进去，真机截图），且多页 toolbar 会被宿主合并出两对关闭/最小化。
// 改自绘底部栏：只有五个模块按钮、无选中态（启动不选中任何模块），
// 欢迎页单页单 toolbar，关闭/最小化只一对；入口行与底部栏都可直达模块。
const WELCOME_MODULES=[
{value:'music',title:'音乐',icon:'music.note',desc:'发现、搜索、歌单与我的音源'},
{value:'home',title:'视频',icon:'play.rectangle',desc:'搜索、发现、追剧与源库'},
{value:'live',title:'直播',icon:'tv',desc:'频道、收藏与直播源'},
{value:'pikpak',title:'网盘',icon:'externaldrive',desc:'分享文件、收藏与缓存'},
{value:'settings',title:'设置',icon:'gearshape',desc:'通用、版本与说明'},
]
function WelcomeGate(props:any){
return <List navigationTitle="VPlayer" navigationBarTitleDisplayMode="inline">
<Section>
<VpHead title="欢迎使用 VPlayer" subtitle="选择一个模块进入，也可以点下方模块栏直接进入"/>
</Section>
<Section>
{WELCOME_MODULES.map(m=><Button key={m.value} buttonStyle="borderless" accessibilityLabel={m.title+'，'+m.desc} action={vpGuarded(()=>props.onOpenModule(m.value))}>
<HStack spacing={12} contentShape="rect">
<Image systemName={m.icon} foregroundStyle={VP_ACCENT} frame={{width:28,height:28}} accessibilityHidden={true}/>
<VStack alignment="leading" spacing={2}>
<Text font="body" fontWeight="semibold" foregroundStyle={VP_PRIMARY}>{m.title}</Text>
<Text font="caption" foregroundStyle={VP_SECONDARY}>{m.desc}</Text>
</VStack>
<Spacer/>
<Text font="caption" foregroundStyle={VP_SECONDARY} accessibilityHidden={true}>{'›'}</Text>
</HStack>
</Button>)}
</Section>
</List>
}
// 最小化：Script.minimize() 返回 Scripting 但不关闭脚本，状态/播放保留；
// 再次点开脚本走 Script.onResume 重新呈现（见文件末尾 run）。
let scriptMinimized=false
let scriptPresenting=false
let scriptClosing=false
// 还原代次：最小化还原后递增并通知 App。真机出现还原后左滑关闭延迟/不关闭——
// 旧呈现的手势/dismiss 可能还挂在已最小化的那一层上，App 靠代次变化重挂欢迎页
// 手势（key 变化）并换新 dismiss 闭包，关闭走 closeScript 带重试兜底。
let scriptResumeEpoch=0
const scriptResumeListeners=new Set<()=>void>()
function minimizeScript(){if(scriptClosing)return;scriptMinimized=true;try{(Script as any).minimize()}catch(e){scriptMinimized=false}}
function App(){
const dismiss=Navigation.useDismiss()
const [resumeEpoch,setResumeEpoch]=useState(scriptResumeEpoch)
useEffect(()=>{
const onResume=()=>setResumeEpoch(scriptResumeEpoch)
scriptResumeListeners.add(onResume)
return ()=>{scriptResumeListeners.delete(onResume)}
},[])
// 关闭脚本统一入口（左上 × 与欢迎页左滑共用）：先 dismiss 关呈现层；
// 最小化还原后真机出现 dismiss 延迟/不关闭（旧呈现层时序），故 500ms 后
// 呈现层若还在且未最小化，直接 Script.exit() 退出脚本兜底（宿主退出 API，
// 官方生命周期文档：页面关闭后调用 Script.exit）。全程记诊断日志，
// 下次真机可从日志判读手势是否触发、dismiss 是否生效、是否走 exit 兜底。
function closeScript(){
if(scriptClosing){try{pushDiagRef?.('关闭脚本：已在关闭中，忽略重复触发')}catch(e){}return}
scriptClosing=true
// 同步停全部播放器再关呈现层，不等待小窗收窗信号，退出不卡顿。
// 原生小窗窗口残留为已知宿主限制。最小化不走这里，播放保留。
try{pushDiagRef?.('关闭脚本：同步停播放器（清理 '+String(runVpShutdown())+' 处）')}catch(e){}
stopKeeperForExit()
try{pushDiagRef?.('关闭脚本：触发 dismiss（presenting='+String(scriptPresenting)+' minimized='+String(scriptMinimized)+' resumeEpoch='+String(scriptResumeEpoch)+'）')}catch(e){}
try{dismiss()}catch(e){try{pushDiagRef?.('关闭脚本：dismiss 抛错 '+String((e as any)?.message??e))}catch(_){}}
setTimeout(()=>{if(scriptPresenting&&!scriptMinimized){
try{pushDiagRef?.('关闭脚本：dismiss 后呈现层仍在，Script.exit() 兜底退出')}catch(e){}
try{Script.exit()}catch(e){try{pushDiagRef?.('关闭脚本：Script.exit 抛错 '+String((e as any)?.message??e))}catch(_){}}
}},500)
}
// 欢迎页手势回调：触发即记诊断，区分「手势没触发」与「触发了关不掉」。
function welcomeSwipeDown(){try{pushDiagRef?.('欢迎页手势：下滑触发，最小化脚本')}catch(e){}minimizeScript()}
// 左滑关闭走确定性路径：直接 Script.exit() 同步退出，不经 dismiss、
// 不等定时器、不看 presenting/minimized 标志。旧路径 dismiss 后 500ms
// 才在 presenting&&!minimized 时 exit，还原后标志与呈现层时序对不上
// 就延迟/不关闭（真机两轮未修复）。exit 抛错才退回 closeScript。
function welcomeSwipeLeft(){
try{pushDiagRef?.('欢迎页手势：左滑触发，走统一关闭路径')}catch(e){}
closeScript()
}
 // Scripting 的 Storage.get() 返回的对象会被运行时冻结（readonly），
 // 直接对它做 push/delete/赋值会抛「Attempted to assign to readonly property」。
 // 统一深拷贝成普通 JS 对象。
function thaw<T>(v:T):T{try{return v==null?v:JSON.parse(JSON.stringify(v))}catch(e){return v}}
// 启动快照只读一次：此前每渲染重读 Storage 并 thaw 深拷贝（含全源结果），切 tab 也付费。
const bootSnapRef=useRef<any>(null)
if(!bootSnapRef.current)bootSnapRef.current={http:thaw(Storage.get('http')??{}),demo:demoGone(),sources:thaw(Storage.get('sources')??[]),boot:gsLatest(),pins:pinList(),history:thaw(Storage.get('history')??[]),searchHist:thaw(Storage.get('vpSearchHistory')??[]),follow:thaw(Storage.get('vpFollow')??[]),scope:String(Storage.get('vpScope')??'quality')}
const storedHttp=bootSnapRef.current.http
 // builtIn 是 bridge 模块级对象，Scripting 会把它标成只读；
 // 放进 state / Storage 前先拷一份普通对象，避免后续写入触发 readonly。
const bi:Source={file:builtIn.file,name:builtIn.name}
 // 示例源一旦被用户删除就禁止被任何路径调用（demoGone 标记，见下方定义）：
 // 初始状态就不能再把它塞回源库或当当前源，否则启动自检完成前点搜索/测试
 // 就会调到已删的 demo.py 并把报错甩到界面上。
const demoDeletedAtBoot=bootSnapRef.current.demo
const storedSourcesAtBoot=(bootSnapRef.current.sources as Source[]).filter(x=>x&&x.file&&x.file!==bi.file)
const firstUsableAtBoot=storedSourcesAtBoot[0]??bi
 // Scripting 被系统回收后重跑脚本时，10 分钟内的全源结果直接摆回来：
 // 「结果不要因为重启就被关掉」，这也正是短时记忆存在的意义。
const boot=bootSnapRef.current.boot
const bootKey=boot?String(boot.title??'').replace(/^全源搜索：/,''):''
 // 输入框保持空白、启动仍停「首页」：恢复的是结果，不是「替用户又搜了一次」。
 // 想看就点「结果」段；想复用就在输入框敲同一个关键词再点全源搜索（秒回，不跑源）。
 // 置顶源（多选，顺序即优先级）：一次读进 state，渲染排序直接用它，避免每次渲染读 Storage。
// —— 状态分仓（逻辑分区，不拆文件）：源库仓（pins/sources/siteMap）只服务视频模块，
// 搜索仓（query/items/结果翻页）在其后，导航仓（drawer/子 tab）决定构造哪个模块，
// 诊断仓（diagLog）只在设置页上屏，直播仓在下方直播段；跨仓只经函数/信号，
// 不在渲染期互相读对方的派生列表（隐藏仓不做过滤/排序/视图构造，见下方视图区）。 ——
const [pins,setPins]=useState<string[]>(bootSnapRef.current.pins)
const [sources,setSources]=useState<Source[]>(demoDeletedAtBoot?storedSourcesAtBoot:[bi,...storedSourcesAtBoot])
const [source,setSource]=useState<Source>(demoDeletedAtBoot?firstUsableAtBoot:bi)
 // 源站链接：导入落库后自动从源正文解析（extract.ts），源库列表标域名、过滤可按域名搜。
 // 缓存按「文件 + 正文指纹」存 Storage，正文没变的源不重复读盘解析；几百个源分批读。
const [siteMap,setSiteMap]=useState<Record<string,SourceSite>>({})
const siteSigRef=useRef('')
useEffect(()=>{
const files=sources.filter(s=>s.file!==bi.file).map(s=>s.file)
const sig=files.join('|')
if(sig===siteSigRef.current)return
let cancelled=false
// 防抖：导入每批 setSources 都触发全量读正文算指纹，延后到源表稳定再跑。
const siteTimer=setTimeout(()=>{void (async()=>{
let cache:Record<string,any>={}
try{cache=thaw(Storage.get('vpSourceSites2')??{})}catch(e){}
const out:Record<string,SourceSite>={}
let dirty=false
for(let i=0;i<files.length;i+=24){
const batch=files.slice(i,i+24)
const bodies=await Promise.all(batch.map(async f=>{
try{return String((await FileManager.readAsString(Path.join(srcDirNow(),f)))??'')}catch(e){return ''}
}))
if(cancelled)return
batch.forEach((f,j)=>{
const body=bodies[j]
if(!body)return
const fp=fingerprint(body)
const hit=cache[f]
if(hit&&hit.fp===fp&&hit.site){out[f]={site:hit.site,host:hit.host,kind:hit.kind};return}
const parsed=extractSourceSite(body,f)
if(parsed){out[f]=parsed;cache[f]={fp,...parsed};dirty=true}
else if(cache[f]){delete cache[f];dirty=true}
})
}
   // 源库里已删掉的文件，缓存一并清掉，不越攒越大。
Object.keys(cache).forEach(f=>{if(files.indexOf(f)<0){delete cache[f];dirty=true}})
if(dirty){try{Storage.set('vpSourceSites2',cache)}catch(e){}}
if(!cancelled){
siteSigRef.current=sig
setSiteMap(out)
if(files.length){
pushDiag('源站链接：已解析 '+String(Object.keys(out).length)+'/'+String(files.length)+' 个源')
const missing=sources.filter(x=>x.file!==bi.file&&!out[x.file])
if(missing.length)pushDiag('源站链接未解析：'+missing.slice(0,10).map(x=>x.name+'（'+x.file.split('.').pop()+'）').join('、')+(missing.length>10?' 等 '+String(missing.length)+' 个':''))
}
}
})()},800)
return ()=>{cancelled=true;clearTimeout(siteTimer)}
},[sources])
 // 详情/播放所使用的源：与「当前源」分开。全源结果可能来自任意源，
 // 点开时详情切到该源，但返回浏览仍用用户原本选的源，上下文不打乱。
const [detailSource,setDetailSource]=useState<Source>(demoDeletedAtBoot?firstUsableAtBoot:bi)
const [stage,setStage]=useState<Stage>('home')
const [history,setHistory]=useState<Stage[]>([])
const [query,setQuery]=useState('')
const [title,setTitle]=useState(boot?String(boot.title??''):'首页推荐')
const [items,setItems]=useState<any[]>(boot?boot.items:[])
 // 结果第几页（只在全源结果用，本地切片；单源结果走源侧翻页）。
 // 一次只渲染一页，几百部全渲染时每次按键重建整棵树，卡顿就出在这。
const [resPage,setResPage]=useState(1)
 // 结果页就地筛选（按剧名包含）：只过滤已到手的结果，不重新请求源站。
const [resFilter,setResFilter]=useState('')
 // 换一批列表就回到第 1 页：翻页/搜索后不该还停在上次看到的页码。
 // keepPage=true：全源搜索途中每来一批都刷新列表，但不能把正在翻页的人从第 3 页踢回第 1 页。
function putItems(list:any[],keepPage=false){const startedAt=Date.now();setItems(list);if(!keepPage){setResPage(1);setResFilter('')}diagTiming('列表·结果更新',startedAt,String(list.length)+' 条')}
const [categories,setCategories]=useState<any[]>([])
const [detail,setDetail]=useState<any>(null)
const [episodes,setEpisodes]=useState<Episode[]>([])
const [line,setLine]=useState('默认')
 // 全源结果合并后同一部剧有多个源站：详情页据此列出「按源站换源」。
const [variants,setVariants]=useState<Array<{name?:string,file?:string,item:any}>>([])
// 换源默认只露 8 个站：一部片名可能命中几十个源站，全量平铺会把选集挤到看不见的地方。
const [vsOpen,setVsOpen]=useState(false)
 // 同名合并进来时先不碰任何源：true = 详情页只显示源站列表，等用户点一个再取选集。
const [pickPending,setPickPending]=useState(false)
 // 选完源之后把注意力交给选集：详情标题与简介先让位，选集直接顶上来
 // （否则详情里那段简介有十几行，用户还得自己往下滑才看到选集）。
const [epFocus,setEpFocus]=useState(false)
 // 详情/播放的超时或错误，就地显示在选集区/播放器下方，不只写进诊断日志。
 // detailWait/playWait 是「还没失败，只是慢」的软提示（橙色），和红色的报错分开。
const [detailErr,setDetailErr]=useState('')
const [detailWait,setDetailWait]=useState('')
const [playErr,setPlayErr]=useState('')
const [playWait,setPlayWait]=useState('')
 // 正在播的这一集的显示标签（第145集 / 145集 / HD中文字）：
 // 选集区标题用它报「当前播放：145集」，比报「N 线路 / M 集」有用得多 ——
 // 集数多到要翻页时，用户真正想知道的是「现在放到第几集」。
const [playEp,setPlayEp]=useState('')
 // 本次结果是不是「全源搜索」给的、什么时候给的：结果页据此显示「复用/重搜」，
 // 也让「收起播放器」知道该回到结果列表而不是把结果清掉。
const [gsKey,setGsKey]=useState(boot?String(boot.key??''):'')
const [gsAt,setGsAt]=useState(boot?Number(boot.at||0):0)
 // 播放中的「换源」面板：正在放的这个源卡住了，就地换一个源，不用退出播放器再一层层点回去。
const [swOpen,setSwOpen]=useState(false)
 // 选集翻页：单线路动辄上千集（实测 1158 集），全量渲染等于一次生成近 300 行 HStack，
 // List 会明显卡顿。按设备每页集数翻（手机 48 / iPad 96），页码从 1 开始；换剧 / 切线路回到第 1 页。
const [epPage,setEpPage]=useState(1)
 // 选集筛选（按集名/标签包含）：上千集时直接定位，不用逐页翻。
const [epFilter,setEpFilter]=useState('')
const [page,setPage]=useState(1)
const [pageCount,setPageCount]=useState(1)
const [mode,setMode]=useState<PageMode>(null)
 // 视频内容态：home=搜索（只放搜索框/选源/历史，不堆结果）、category=分类、
 // result=结果（全源搜索/单源搜索/分类/首页推荐都在「发现」显示，分类区叠在结果上方）、
 // follow=追剧（观看历史叠在其下）、history=历史。导航只用底部子 tab，
 // homeTab 是内容态，子 tab 选中与之同步（见抽屉子 tab 同步 effect）。
type HomeTab='home'|'history'|'category'|'result'|'follow'
const [homeTab,setHomeTab]=useState<HomeTab>('home')
// 模块抽屉与各子 tab 状态：必须在直播/视频等内容区之前声明，内容区渲染期
// filter/JSX 直接读 liveSub 等，声明在后会 TDZ（真机 Cannot access before initialization）。
const [drawer,setDrawer]=useState('')
const drawerRef=useRef('')
const [videoSub,setVideoSub]=useState('search')
// stage/videoSub 的 ref 镜像：详情请求是异步的，完成时闭包里的 stage/videoSub
// 是发起时的旧值（切 tab 后已变），恢复详情必须读当前值，否则选集到了却停在结果页。
const stageRef=useRef(stage);stageRef.current=stage
const videoSubRef=useRef(videoSub);videoSubRef.current=videoSub
const [liveSub,setLiveSub]=useState('channel')
const liveSubRef=useRef(liveSub);liveSubRef.current=liveSub
// 频道子 tab 三段式：选直播源 -> 选频道分类 -> 频道列表（收藏子 tab 不走此流程）。
const [liveStep,setLiveStep]=useState('source')
const [pikSub,setPikSub]=useState('files')
const pikSubRef=useRef(pikSub);pikSubRef.current=pikSub
const [setSub,setSetSub]=useState('general')
const setSubRef=useRef(setSub);setSubRef.current=setSub
const [ua,setUa]=useState(storedHttp.ua??'')
const [referer,setReferer]=useState(storedHttp.referer??'')
const proxyUrl=''
const proxyMode='direct'
const [searchScope,setSearchScope]=useState(bootSnapRef.current.scope)
 // 操作被前置条件挡住时的可见提示（关键词为空 / 没有源）。之前只写诊断日志，
 // 用户点「全源搜索」看不出任何变化，以为按钮坏了。
 // 结果页「回顶部」：Scripting 没有 ScrollViewReader，改 List 的 key 强制重建，
 // 新 List 的滚动位置从最上方开始——等价于「回到了列表顶部」。
const [listEpoch,setListEpoch]=useState(0)
const epochRef=useRef(0)
const bumpList=()=>{epochRef.current++;setListEpoch(epochRef.current)}
 // 跳转要等新内容（选集/播放器）真正挂上后再重建列表，否则重建的是旧布局，
 // 滚动位置落在详情头上而不是目标处。立即 + 350ms 后各 bump 一次兜底。
const jumpTop=()=>{if(playingRef.current||livePlayingRef.current)return;bumpList()}
// 提醒不跨 tab：notice 按显式起源 scope 分槽（抽屉:子 tab，如
// home:mine / live:source / settings:version），每个抽屉子 tab 只渲染
// 自己那槽。异步任务完成时必须显式带起源 scope——不带则按当前所在
// 子 tab 落槽，用户已切走时提醒会串到别的页面。15 秒过期自动收起
// （源站链接解析提示 5 秒），过期槽由定时器清掉不残留。
const [noticeSlots,setNoticeSlots]=useState<Record<string,{text:string,at:number}>>({})
const noticeSlotsRef=useRef<Record<string,{text:string,at:number}>>({})
function currentNoticeScope():string{
const d=drawerRef.current
if(d==='home')return 'home:'+videoSubRef.current
if(d==='live')return 'live:'+liveSubRef.current
if(d==='pikpak')return 'pikpak:'+pikSubRef.current
if(d==='settings')return 'settings:'+setSubRef.current
return d||'welcome'
}
function setNotice(v:string,scope?:string){
const sc=scope||currentNoticeScope()
const next={...noticeSlotsRef.current}
if(v)next[sc]={text:v,at:Date.now()}
else delete next[sc]
noticeSlotsRef.current=next;setNoticeSlots(next)
}
// 显式起源快捷口：异步任务完成/失败按起源子 tab 落槽，不看当前所在页。
const noticeMine=(v:string)=>setNotice(v,'home:mine')
const noticeSearch=(v:string)=>setNotice(v,'home:search')
const noticeDiscover=(v:string)=>setNotice(v,'home:discover')
const noticeFollow=(v:string)=>setNotice(v,'home:follow')
const noticeVersion=(v:string)=>setNotice(v,'settings:version')
const noticeGeneral=(v:string)=>setNotice(v,'settings:general')
function noticeTtl(text:string):number{return text.startsWith('源站链接：已解析')?5000:15000}
function noticeFor(scope:string):string{
const n=noticeSlots[scope]
if(!n)return ''
return Date.now()-n.at<noticeTtl(n.text)?n.text:''
}
// 各抽屉子 tab 的提醒渲染点统一走这里：只读自己 scope 那槽。
function noticeRow(scope:string){
const text=noticeFor(scope)
if(!text)return null
return <VpStatus icon={vpNoticeTone(text)==='systemGreen'?'checkmark.circle.fill':'info.circle.fill'} text={text} color={vpNoticeTone(text)} onClose={()=>setNotice('',scope)}/>
}
useEffect(()=>{
const keys=Object.keys(noticeSlots)
if(!keys.length)return
let wait=Number.MAX_SAFE_INTEGER
for(const k of keys){const n=noticeSlots[k];wait=Math.min(wait,n.at+noticeTtl(n.text)-Date.now())}
const t=setTimeout(()=>{
const now=Date.now();const next={...noticeSlotsRef.current};let changed=false
for(const k of Object.keys(next))if(now-next[k].at>=noticeTtl(next[k].text)){delete next[k];changed=true}
if(changed){noticeSlotsRef.current=next;setNoticeSlots(next)}
},Math.max(50,wait))
return()=>clearTimeout(t)
},[noticeSlots])
 // 自检等诊断记录只写进设置「通用」页诊断日志，不再挤在首页顶部。
 // 两层：diagLog 只收关键条目（屏幕上看到的），全量在日志文件。
 // 跨启动的全量在文件里，导出用的是文件。
const [diagLog,setDiagLog]=useState<string[]>([])
 // 设置「通用」页诊断筛选：全部 / 只看异常（错误/失败/超时），排查时不用逐行扫。
const [diagFilter,setDiagFilter]=useState('all')
 // 运行日志的精简只做减法、不丢信息：同一条连续重复只留一行并记次数、上限 30 条。
 // 收起时每条按 90 字截短（手机窄栏里一行字要占三四行），点「展开全部」看原文全文。
const diagLastRef=useRef('')
const diagLastNRef=useRef(0)
// 诊断仓缓冲：关键日志只在设置抽屉打开时上屏触发重渲染；其它模块期间
// 先排队（文件日志照常实时写），进设置页时一次性合并——搜索/播放时
// 日志不再刷当前列表。缓冲上限封顶 120，超了丢最旧。
const diagPendingRef=useRef<Array<{line:string,body:string}>>([])
function applyDiagUi(line:string,body:string){
if(body===diagLastRef.current){
diagLastNRef.current++
setDiagLog(prev=>[line+'（×'+String(diagLastNRef.current)+'）',...prev.slice(1)].slice(0,30))
return
}
diagLastRef.current=body
diagLastNRef.current=1
setDiagLog(prev=>[line,...prev].slice(0,30))
}
function flushDiagUi(){
const pending=diagPendingRef.current
if(!pending.length)return
diagPendingRef.current=[]
// 一次合并上屏：此前逐条 applyDiagUi，进设置页时几十条待刷日志
// 就是几十次整树重渲染，切 tab 肉眼可见地卡。合并口径与逐条一致
// （diagLog 连续重复合并计数封顶 30）。
setDiagLog(prev=>{
let log=prev
for(const it of pending){
if(it.body===diagLastRef.current){diagLastNRef.current++;log=[it.line+'（×'+String(diagLastNRef.current)+'）',...log.slice(1)].slice(0,30)}
else{diagLastRef.current=it.body;diagLastNRef.current=1;log=[it.line,...log].slice(0,30)}
}
return log
})
}
function pushDiag(text:string){
pushDiagRef=pushDiag
const d=new Date()
const t=('0'+d.getHours()).slice(-2)+':'+('0'+d.getMinutes()).slice(-2)+':'+('0'+d.getSeconds()).slice(-2)
const clean=sanitizeDiagText(text)
const body=clean.length>400?clean.slice(0,400)+'…':clean
  // 文件里每行都记（重复也记，分析要看真实频次），带日期才能跨天看；
  // 导出拿到的是这里的全量，屏幕只是它的摘要。
logBuf.push(d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2)+' '+t+' '+body)
// 立即落盘只留崩溃级：解析/播放等高频词此前每行整文件重写，与起播抢主线程；其余走 1.5s 合并。
if(logBuf.length>=200||/崩溃/.test(body))void flushLog()
scheduleFlush()
  // 只有关键信息才上屏并触发重渲染：每行都 setState 会让整个列表跟着日志刷，
  // 搜索/播放时是明显卡顿源。非关键行只进文件，导出里能看全。
if(!KEY_LOG.test(body))return
if(drawerRef.current!=='settings'){
diagPendingRef.current.push({line:t+' '+body,body})
if(diagPendingRef.current.length>120)diagPendingRef.current.splice(0,diagPendingRef.current.length-120)
return
}
applyDiagUi(t+' '+body,body)
}
// 复制诊断日志：最近 200 行去敏后进剪贴板，用户直接粘贴发送，
// 不用再截图。完整文件日志同样已在 pushDiag 入口统一去敏。
async function copyDiagLog(){
try{await flushLog()}catch(e){}
const lines=(LOG_TEXT?LOG_TEXT.split('\n'):[]).slice(-200)
const text=sanitizeDiagText(lines.join('\n'))||'暂无诊断日志'
try{
const PB=(globalThis as any).Pasteboard??(ScriptingNS as any).Pasteboard
if(PB&&typeof PB.setString==='function'){PB.setString(text);noticeGeneral('诊断日志已复制（最近 '+String(lines.length)+' 行，已去敏），可直接粘贴发送');return}
}catch(e){}
noticeGeneral('复制失败：剪贴板不可用')
}
function clearDiag(){
diagPendingRef.current=[]
diagLastRef.current=''
diagLastNRef.current=0
setDiagLog([])
}
// 日志文件本来就在自动写（每条操作都追加）；「日志位置」按钮已按用户要求删除，
// 诊断区只留筛选与清空一行，不再展开路径提示。
// 闪退面包屑：Scripting 崩掉时什么都不留，下次启动只能靠这一行知道「上次死在哪」。
 // 每步只写一次 Storage（几十字节），崩了之后启动时第一行就把它报出来。
function crumb(stage:string){
try{Storage.set('lastStage',{s:stage,t:Date.now()})}catch(e){}
}
function crumbDone(){
try{Storage.set('lastStage',{s:'idle',t:Date.now()})}catch(e){}
}
// 边导入边进源列表：每批写完立刻落 Storage 并刷新列表，不等全部结束。
 // 文件名用自增序号，避免同一毫秒内多次写入相互覆盖。
const importSeqRef=useRef(0)
 // 把一个待写入的源归一成 {name,body,ext}：订阅展开出来的带 rule/cms/raw，
 // 文件选择器来的直接是 body（.py/.js/.json 原样落盘）。
const toEntry=(s:any)=>{
const name=String(s?.name??'').trim()
if(typeof s?.body==='string'&&s.body.trim()){
   // 视频备份条目的 name 是源显示名（不带扩展名），ext 单独给出；只从 name 猜
   // 会把 py/js 源落成 .json，运行时按扩展名分发就执行不了。显式 ext 优先。
const given=String(s?.ext??'').toLowerCase()
const ext=['py','js','json'].includes(given)?given:(name.match(/\.(py|js|json)$/i)?.[1]??'json').toLowerCase()
return {name,body:s.body,ext}
}
  // 老站源条目按既有映射落盘为 website_v2 规则，交给 v2 引擎执行。
  // 更早版本落盘的 {zhanyuan:...} 仍由 runtime.py 兼容，不再新写。
  // CMS 条目有两种形态：{cms:…}（旧）和扁平的 {name,type:'cms',url,…}
  // （cms.ts expandCmsSources 的产物）。之前只认 s.cms，扁平条目 body 变成空串，
  // 被 saveSources 当「空内容」过滤掉 —— 抓取 CMS 订阅看着跑完却一个源都没进库。
const cmsEntry=s?.cms??((String(s?.type??'')==='cms'&&s?.url)?s:null)
const body=s?.rule?JSON.stringify(s.rule,null,2):cmsEntry?JSON.stringify({sources:[cmsEntry]},null,2):String(s?.raw||'')
return {name,body,ext:'json'}
}
 // 导入结果的统一文案：分类计数对上总账——成功（新增+更新）/重复（同名同内容+
 // 同批重复）/重复新版已更新/旧版不覆盖/损坏/缺少支持，用户能判断 200 进 100
 // 是重复多、还是源坏了、还是缺 shim。
function importSummary(st:any):string{
let out='新增 '+String(st.added)+' 个源'
if(st.updated)out+='、重复新版已更新 '+String(st.updated)+' 个'
const dup=(st.dupSame||0)+(st.dupBatch||0)
if(dup)out+='、重复跳过 '+String(dup)+' 个'
if(st.dupOlder)out+='、旧版不覆盖 '+String(st.dupOlder)+' 个'
if(!dup&&!st.dupOlder&&st.skipped)out+='、跳过 '+String(st.skipped)+' 个'
if(st.broken&&st.broken.length)out+='、损坏 '+String(st.broken.length)+' 个'
if(st.unsupported&&st.unsupported.length)out+='、缺少支持 '+String(st.unsupported.length)+' 个'
return out
}
// 损坏/缺少支持的明细进诊断日志（名称+原因，封顶 20 条防刷屏；缺的模块汇总计数）。
function importDiagDetail(st:any){
const cap=(list:any[])=>list.slice(0,20).map((x:any)=>x.name+'（'+x.reason+'）').join('；')+(list.length>20?'；等 '+String(list.length)+' 个':'')
if(st.broken&&st.broken.length)pushDiag('导入完成：损坏源 '+String(st.broken.length)+' 个：'+cap(st.broken))
if(st.unsupported&&st.unsupported.length){
const cnt:any={}
for(const x of st.unsupported)for(const m of (x.missing||[]))cnt[m]=(cnt[m]||0)+1
const mods=Object.keys(cnt).sort((a,b)=>cnt[b]-cnt[a]).map(m=>m+'×'+String(cnt[m])).join('、')
pushDiag('导入完成：缺少支持源 '+String(st.unsupported.length)+' 个，缺 '+mods+'：'+cap(st.unsupported))
}
if(st.olderNames&&st.olderNames.length)pushDiag('导入完成：旧版不覆盖 '+String(st.olderNames.length)+' 个（库里版本更新）：'+st.olderNames.slice(0,20).join('；'))
}
 // 链接抓取超时自动重试一次并放宽到 30 秒：真机上同一链接 15 秒超时、
 // 手动重试就成功（出口到托管站慢），不该让用户自己再点一遍。
async function fetchUrlRetry(u:string,ms=15000):Promise<string>{
try{return await fetchUrl(u,ms)}catch(e:any){
if(!/超时|timeout/i.test(String(e?.raw??e?.message??e)))throw e
pushDiag('抓取超时，自动重试一次（放宽到 30 秒）：'+u)
return fetchUrl(u,30000)
}
}
 // 本地 .json 订阅导入：一份文件按 sites / apiyuan / sources / zhanyuan 等字段展开成多个源（字段名是订阅的既有写法）。
 // 之前 .json 被原样当成「一个源」落盘，而 runtime.py 的 _expand_metas 只取第一条，
 // 一份几百站的订阅最后只多出 1 个源 —— 等于没导入。
 // 认不出来的 JSON（单份 v2 规则、老格式 {zhanyuan:…}、陌生结构）仍原样落盘，
 // 交给对应引擎或 runtime 自己再尝试解析，不丢用户的文件。
const jsonEntries=async(name:string,body:string):Promise<any[]>=>{
const loose=parseJsonLoose(body)
if(!loose){
pushDiag('JSON 解析失败（'+name+'）')
return [{name,body}]
}
if(loose.salvaged)pushDiag('JSON 被截断，已抢救完整部分（'+name+'，'+String(body.length)+' 字符）')
const parsed:any=loose.value
if(isVideoBackup(parsed)){const es=videoBackupEntries(parsed)??[];pushDiag('视频备份（'+name+'）：'+String(es.length)+' 个源');return es}
if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)){
const kind=String(parsed.type??'')
if(parsed.schema==='any.website-source/v2'||kind==='website_v2'||kind==='generic_web')return [{name,body}]
if(parsed.zhanyuan&&!Array.isArray(parsed.zhanyuan))return [{name,body}]
}
const srcs=expandCmsSources(parsed,name.replace(/\.json$/i,'')||'订阅源')
  // 站点合集常同时带 lives 直播引用：站点进源库、直播进直播库，计数分开报。
const liveRefs=livePlaylistRefs(parsed)
if(srcs.length||liveRefs.length){
const liveTotal=liveRefs.length?await importLiveRefs(liveRefs):0
pushDiag('合集导入（'+name+'）：展开 '+String(srcs.length)+' 个站点'+(liveRefs.length?'，直播引用 '+String(liveRefs.length)+' 份 → '+String(liveTotal)+' 个频道':''))
return srcs.map((s:any)=>toEntry(s)).filter(e=>String(e.body).trim())
}
  // 纯 JSON 频道表（地址带 m3u8 后缀才认，避免把 CMS 站点误当频道）。
const liveCh=parseLiveJson(parsed).filter(ch=>ch.lines.some(l=>/\.m3u8?(\?|#|$)/i.test(l.url)))
if(liveCh.length){await importLiveChannels(name.replace(/\.json$/i,'')||'直播源','',liveCh);return []}
  // 多仓 {urls:[…]}：子仓地址得抓一遍才有 sites。本地文件也能用，不必先去「抓取」页。
const kids=subscriptionChildren(parsed)
if(kids.length){
pushDiag('多仓订阅（'+name+'）：'+String(kids.length)+' 个子仓，开始抓取…')
let texts:Array<string|null>=[]
try{texts=await fetchMany(kids.map(k=>k.url),10000,6)}catch(e){texts=kids.map(()=>null)}
const out:any[]=[]
for(let i=0;i<kids.length;i++){
const t=texts[i]
if(!t||t.trimStart().startsWith('<'))continue
const kidLoose=parseJsonLoose(t)
if(kidLoose)out.push(...expandCmsSources(kidLoose.value,kids[i].name||kids[i].url).map((s:any)=>toEntry(s)).filter(e=>String(e.body).trim()))
}
if(out.length)return out
pushDiag('多仓订阅（'+name+'）：子仓都没抓到可用源，原样保存该文件')
}
return [{name,body}]
}
 // 单份规则 JSON 判定：v2 规则 / 老站源 / 单条 CMS 源。
 // 这些是「一份文件 = 一个源」，不能拿去当订阅展开（expandCmsSources 会返回空）。
const ruleJson=(parsed:any):boolean=>{
if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return false
const kind=String((parsed as any).type??'')
if((parsed as any).schema==='any.website-source/v2'||kind==='website_v2'||kind==='generic_web')return true
if((parsed as any).zhanyuan&&!Array.isArray((parsed as any).zhanyuan))return true
if(kind==='cms'&&(parsed as any).url)return true
return false
}
 // 用链接末段当源名：/source/示例影院.json → 示例影院
const urlName=(u:string):string=>{
try{
const seg=String(u).split('?')[0].split('#')[0].split('/').filter(Boolean).pop()??''
const name=decodeURIComponent(seg).replace(/\.(json|py|js|txt|list|m3u)$/i,'')
return name||'链接源'
}catch(e){return '链接源'}
}
 // 链接导入：输入框里可填多行地址，逐条抓取并按形态分流——
 //   ① 目录页（HTML）→ 找数据接口 / 订阅直链，二次抓取展开；
 //   ② CMS 订阅（sites/apiyuan/sources/urls）→ 用 expandCmsSources 展开成多个源；
 //   ③ 单份 v2 规则 .json（本机这种）→ 原样落成一个源。
 // 以前只认 ①②，把 ③ 当「认不出源」丢掉，用户手里的 v2 .json 链接就永远导不进来。
const importFromLinks=async(links:string[])=>{
const urls=links.map(x=>String(x).trim()).filter(x=>/^https?:\/\//i.test(x))
if(!urls.length){noticeMine('先填链接（http 开头，可多行），再点「链接导入」');return}
noticeMine('')
cancelRef.current=false
const candidates:Array<{name:string,url:string}>=[]   // 需要二次抓取才能展开的订阅
const singles:any[]=[]                                 // 抓到就是一份源
let readFail=0
let liveTotal=0
showTaskProgress('lib',0)
for(const u of urls){
showTaskProgress('lib',undefined,'读取 '+u)
let text=''
try{text=await fetchUrlRetry(u,15000)}catch(e){readFail++;pushDiag('抓取失败：'+u+'（'+String(e).slice(0,60)+'）');continue}
if(isLivePlaylistText(text)){liveTotal+=await importLiveText(urlName(u),u,text,true);continue}
 // 链接直接指向 .py/.js 点播源：进源库走导入分类（新增/重复/损坏/缺支持），
 // 不进直播解析——正文里的 #EXTINF 等模板字符串曾把它误判成直播表刷屏。
const codeExt=sourceCodeExt(text)
if(codeExt){singles.push({name:urlName(u),body:text,ext:codeExt});continue}
if(text.trimStart().startsWith('<')){
const t=extractDirectoryTargets(text,u)
pushDiag('目录页：接口 '+String(t.apis.length)+' 个，订阅直链 '+String(t.links.length)+' 个')
for(const api of t.apis){
try{
const got=await fetchUrl(api,15000)
if(got.trimStart().startsWith('<'))continue
const items=directoryItems(JSON.parse(got))
if(items.length){pushDiag('接口 '+api+' 返回 '+String(items.length)+' 个订阅');candidates.push(...items);break}
}catch(e){}
}
t.links.forEach(l=>candidates.push({name:urlName(l),url:l}))
continue
}
const loose=parseJsonLoose(text)
if(!loose){
 // 地址是 .py/.js 但正文认不出代码结构：仍按点播源落盘，导入分类会报损坏，
 // 不在这里丢弃、也不拿去当直播解析。
const urlExt=(u.match(/\.(py|js)(?:[?#]|$)/i)?.[1]??'').toLowerCase()
if(urlExt){singles.push({name:urlName(u),body:text,ext:urlExt});continue}
pushDiag('既不是目录页也不是 JSON：'+u);continue}
if(loose.salvaged)pushDiag('订阅被截断，已抢救完整部分（'+String(text.length)+' 字符）：'+u)
const parsed:any=loose.value
if(isVideoBackup(parsed)){singles.push(...(videoBackupEntries(parsed)??[]));continue}
if(ruleJson(parsed)){singles.push({name:urlName(u),body:text});continue}
const kids=subscriptionChildren(parsed)
if(kids.length){candidates.push(...kids);continue}
const srcs=expandCmsSources(parsed,urlName(u))
const liveRefs=livePlaylistRefs(parsed)
if(liveRefs.length)liveTotal+=await importLiveRefs(liveRefs)
if(srcs.length){pushDiag('合集导入（'+u+'）：展开 '+String(srcs.length)+' 个站点'+(liveRefs.length?'，含直播引用 '+String(liveRefs.length)+' 份':''));singles.push(...srcs.map((x:any)=>toEntry(x)));continue}
if(liveRefs.length)continue
const liveCh=parseLiveJson(parsed).filter(ch=>ch.lines.some(l=>/\.m3u8?(\?|#|$)/i.test(l.url)))
if(liveCh.length){liveTotal+=await importLiveChannels(urlName(u),u,liveCh);continue}
pushDiag('这份 JSON 认不出源结构：'+u)
}
let added=0,updated=0,skipped=0
const agg:any={dupSame:0,dupBatch:0,dupOlder:0,broken:[],unsupported:[]}
const mergeSt=(st:any)=>{added+=st.added;updated+=st.updated;skipped+=st.skipped;agg.dupSame+=st.dupSame||0;agg.dupBatch+=st.dupBatch||0;agg.dupOlder+=st.dupOlder||0;agg.broken.push(...(st.broken||[]));agg.unsupported.push(...(st.unsupported||[]))}
if(singles.length){
showTaskProgress('lib',undefined,'写入 '+String(singles.length)+' 个源…')
const st=await saveSources(singles,(d,t)=>{showTaskProgress('lib',Math.round((d/Math.max(1,t))*100));showTaskProgress('lib',undefined,'写入 '+String(d)+'/'+String(t)+' 个源…')})
mergeSt(st)
}
  // 订阅列表：边抓边展开边入库，每批完成就进源库（失败的不再重试）。
if(candidates.length){
const BATCH=12
const seen:any={}
for(let b=0;b<candidates.length;b+=BATCH){
if(cancelRef.current)break
const slice=candidates.slice(b,b+BATCH)
showTaskProgress('lib',undefined,'展开 '+String(b)+'/'+String(candidates.length)+'（已导入 '+String(added)+' 个源）')
let texts:Array<string|null>=[]
try{texts=await fetchMany(slice.map((c:any)=>c.url),8000,12)}catch(e){texts=slice.map(()=>null)}
const batch:any[]=[]
for(let i=0;i<slice.length;i++){
const body=texts[i]
if(!body||body.trimStart().startsWith('<'))continue
if(isLivePlaylistText(body)){liveTotal+=await importLiveText(String(slice[i].name||urlName(slice[i].url)),slice[i].url,body,true);continue}
 // 子仓抓到的是 .py/.js 点播源正文：进源库走导入分类，不进直播解析
 //（曾被正文里的直播模板字符串误判，逐个刷「直播源解析为空」且源被丢弃）。
const codeExt=sourceCodeExt(body)||((String(slice[i].url).match(/\.(py|js)(?:[?#]|$)/i)?.[1]??'').toLowerCase())
if(codeExt&&!body.trimStart().startsWith('{')&&!body.trimStart().startsWith('[')){
const key=String(slice[i].url).toLowerCase()
if(!seen[key]){seen[key]=true;batch.push({name:urlName(slice[i].url),body,ext:codeExt})}
continue}
const loose=parseJsonLoose(body)
if(!loose)continue
if(loose.salvaged)pushDiag('子订阅被截断，已抢救完整部分（'+String(body.length)+' 字符）：'+slice[i].url)
const parsed:any=loose.value
if(ruleJson(parsed)){batch.push({name:urlName(slice[i].url),body});continue}
const subLiveRefs=livePlaylistRefs(parsed)
if(subLiveRefs.length)liveTotal+=await importLiveRefs(subLiveRefs)
const srcs=expandCmsSources(parsed,/\.(json|txt|list|m3u)$/i.test(String(slice[i].url))?undefined:String(slice[i].name))
for(const x of srcs){
const key=String(x.url||x.name).toLowerCase()
if(seen[key])continue
seen[key]=true
batch.push(x)
}
}
if(batch.length){
const st=await saveSources(batch,(d,t)=>showTaskProgress('lib',undefined,'展开 '+String(b)+'/'+String(candidates.length)+'（本批写入 '+String(d)+'/'+String(t)+'，已导入 '+String(added)+' 个源）'))
mergeSt(st)
}
const done=Math.min(b+slice.length,candidates.length)
showTaskProgress('lib',Math.round((done/candidates.length)*100))
}
}
showTaskProgress('lib',100)
const summary=importSummary({added,updated,skipped,dupSame:agg.dupSame,dupBatch:agg.dupBatch,dupOlder:agg.dupOlder,broken:agg.broken,unsupported:agg.unsupported})+(liveTotal?'，直播 '+String(liveTotal)+' 个频道（在直播模块）':'')
showTaskProgress('lib',undefined,'完成：'+summary)
pushDiag('链接导入：'+String(urls.length)+' 个链接 → '+summary+(readFail?'，'+String(readFail)+' 个抓取失败':''))
clearTaskProgressLater('lib')
}
 // —— 源持久目录 ——
 // 只有把源文件放到「脚本容器之外」，覆盖安装才不会把它们一起替换掉。
 // Scripting 的 FileManager.documentsDirectory 是 App 级 Documents（文件 App 里能看到），
 // 覆盖安装脚本只会替换脚本容器，这个目录原样保留。
 // 另写一份 _index.json 清单：万一连 Storage 都被清空，也能按清单把源库重建出来。
 // 历史上源落在 Script.directory/sources，只在「Documents 不可用」时回退到这里。
function docSrcDir():string{
try{
const docs=String((FileManager as any).documentsDirectory??'')
return docs?Path.join(docs,'VPlayer','sources'):''
}catch(e){return ''}
}
 // 流式通道的落盘目录：**必须放在脚本容器之外**。
 // 早先试过把 .vh_live_*.jsonl 写在 Script.directory 里：真机上整批 40s 通 0、
 // 连一行阶段标记都没写出来 —— 最可能的原因是往脚本目录里新建文件触发了宿主的
 // 目录监听/重编译，正在跑的那次 Python 调用的回调就再也没回来。
 // Documents/VPlayer 是前端一直在写（sources/_index.json）的地方，已验证安全。
function docLiveDir():string{
try{
const docs=String((FileManager as any).documentsDirectory??'')
return docs?Path.join(docs,'VPlayer','live'):''
}catch(e){return ''}
}
 // 同步先认一次：Documents 是同步属性，渲染时就可用；createDirectory 是异步的，
 // 放在 initSourceDir 里补。这样第一次渲染起的路径拼接就已经指向持久目录。
 // 源的权威副本只存一份，在 App 根目录的持久存档（Documents/VPlayer/sources）。
 // Python 运行时读的是临时目录里的运行副本（temporaryDirectory，本机沙盒、
 // 不进 iCloud、系统可随时回收，缺了就从存档重新同步）。
 // 为什么不让 Python 直接读存档：真机实测源能加载但搜索返回 0 条，
 // 与旧版读运行副本时行为不一致；运行副本这条链路是验证过的，只换落点。
 // 脚本容器在 iCloud 项下，导入的源一旦落进去，iCloud 同步/下载会把文件
 // 占位或替换掉，打开脚本时卡在文件下载，下载完源就全部失效。
 // 随包的示例源仍在脚本 sources/ 里（那是脚本自身文件，不是导入的源）。
let SRC_DIR=''
let RUN_DIR=''
function runDirNow():string{
if(RUN_DIR)return RUN_DIR
try{
const tmp=String((FileManager as any).temporaryDirectory??'')
if(tmp)RUN_DIR=Path.join(tmp,'VPlayerRun','sources')
}catch(e){}
return RUN_DIR||srcDirNow()
}
try{
SRC_DIR=docSrcDir()||Path.join(Script.directory,'sources')
setSourceDir(runDirNow())
}catch(e){}
function srcDirNow():string{return SRC_DIR||Path.join(Script.directory,'sources')}
 // 把存档里的源同步进临时运行目录（只补缺失；系统回收临时目录后自动补回）。
// 脏标志+在途去重：此前每次 req 都建目录+读两个目录比对几百个源文件，
// 直接加在详情/起播延迟上。只在启动/导入/删除/还原后置脏才真同步；
// req 另查目标文件存在性兜底临时目录被系统回收。
let vaultDirty=true
let vaultSyncing:Promise<number>|null=null
async function syncVaultToRun(force=false):Promise<number>{
if(!force&&!vaultDirty)return 0
if(vaultSyncing)return vaultSyncing
vaultSyncing=syncVaultToRunInner().finally(()=>{vaultSyncing=null})
return vaultSyncing
}
async function syncVaultToRunInner():Promise<number>{
const vault=srcDirNow(),run=runDirNow()
if(vault===run)return 0
let copied=0
try{
await FileManager.createDirectory(run,true)
const rawV:any=await FileManager.readDirectory(vault)
const names:string[]=(Array.isArray(rawV)?rawV:[]).map((n:any)=>String(typeof n==='string'?n:(n&&n.name)||'')).filter(n=>/\.(py|js|json)$/i.test(n)&&n!==INDEX_FILE)
let have=new Set<string>()
try{
const rawR:any=await FileManager.readDirectory(run)
have=new Set((Array.isArray(rawR)?rawR:[]).map((n:any)=>String(typeof n==='string'?n:(n&&n.name)||'')).filter(Boolean))
}catch(e){}
const missing=names.filter(n=>!have.has(n))
const SIZE=24
for(let b=0;b<missing.length;b+=SIZE){
await Promise.all(missing.slice(b,b+SIZE).map(async n=>{
try{
const body=await FileManager.readAsString(Path.join(vault,n))
if(body){await FileManager.writeAsString(Path.join(run,n),body);copied++}
}catch(e){}
}))
}
}catch(e){}
vaultDirty=false
return copied
}
 // 旧版本运行副本所在目录（脚本容器 sources/，在 iCloud 项下）：
 // 只用于启动时把遗留的导入源迁走并删掉，不再往里写任何导入源。
function legacyRunDir():string{return Path.join(Script.directory,'sources')}
 // 路径是否落在 iCloud 里：先按 iCloud Documents 前缀判，再用宿主的
 // isFileStoredIniCloud 兜底。导入源绝不能写进 iCloud 路径。
function isICloudPath(path:string):boolean{
try{
const fm:any=FileManager as any
if(fm.isiCloudEnabled&&fm.iCloudDocumentsDirectory){
const root=String(fm.iCloudDocumentsDirectory).replace(/\/+$/,'')
if(path===root||path.startsWith(root+'/'))return true
}
if(typeof fm.isFileStoredIniCloud==='function'&&fm.isFileStoredIniCloud(path))return true
}catch(e){}
return false
}
 // 清扫脚本容器 sources/（iCloud 项下）里的导入源副本：存档里已有的直接删，
 // 存档里没有的先迁过去再删；占位文件读不出正文时留待下次。
 // 启动、导入后、全源搜索前都扫一遍——不管副本是旧版本留下的、同步回来的
 // 还是别处写进去的，都不让它在 iCloud 项下留存。示例源是随包文件，不动。
async function sweepLegacyCopies():Promise<number>{
const dir=srcDirNow(),legacy=legacyRunDir()
if(dir===legacy||isICloudPath(dir))return 0
let removed=0
try{
const raw:any=await FileManager.readDirectory(legacy)
const names:string[]=(Array.isArray(raw)?raw:[]).map((n:any)=>String(typeof n==='string'?n:(n&&n.name)||'')).filter(Boolean)
for(const n of names){
if(n===bi.file)continue
if(n!==INDEX_FILE&&!/\.(py|js|json)$/i.test(n))continue
const src=Path.join(legacy,n)
let migrated=n===INDEX_FILE
if(n!==INDEX_FILE){
const dst=Path.join(dir,n)
let has=false
try{has=await FileManager.exists(dst)}catch(e){has=false}
if(has)migrated=true
else{
const body=await FileManager.readAsString(src).catch(()=>'')
if(body){await FileManager.writeAsString(dst,body);migrated=true}
}
}
if(migrated){try{await FileManager.remove(src);removed++}catch(e){}}
}
}catch(e){}
return removed
}
const INDEX_FILE='_index.json'
 // 内置示例源可删：它是随包的离线示例，不再当「系统源」钉死在列表里。
 // 删掉之后写一个标记，启动时不再把它拷回目录、也不再塞回源库；
 // 「恢复示例源」把这个标记清掉并重新落地。
function demoGone():boolean{
try{return Storage.get<boolean>('demoGone')===true}catch(e){return false}
}
 // 示例源已删除 = 禁止调用：所有入口（req/全源搜索/换源候选/追剧/历史/续播）
 // 先过这道判定，静默跳过，不抛错、不上屏。diag 只记一行，避免刷屏。
const demoBlockDiagRef=useRef(false)
function demoBlockedFile(file:string):boolean{return file===bi.file&&demoGone()}
function demoBlocked(s:Source|null|undefined):boolean{return !!s&&demoBlockedFile(s.file)}
function diagDemoBlocked(where:string){
if(demoBlockDiagRef.current)return
demoBlockDiagRef.current=true
pushDiag('示例源已删除：禁止调用，已静默跳过（'+where+'）')
}
 // 清掉追剧/历史/续播里引用已删除示例源的条目，免得点开时再去调它。
 // 返回清理条数；追剧被清时调用方给一次友好提示即可，不要反复报错。
function purgeDeletedDemoRefs():{follow:number,history:number}{
let follow=0,history=0
try{
const keptFollow=followRef.current.filter(f=>f.sourceFile!==bi.file)
follow=followRef.current.length-keptFollow.length
if(follow)saveFollow(keptFollow)
}catch(e){}
try{
const all=loadHistory()
const kept=all.filter(h=>h.sourceFile!==bi.file)
history=all.length-kept.length
if(history){Storage.set('history',kept);setHistoryList(kept)}
}catch(e){}
try{
const r=Storage.get<any>('resume')
if(r&&String(r.sourceFile??'')===bi.file)Storage.remove('resume')
}catch(e){}
return {follow,history}
}
 // 初始化持久目录：建目录 + 把随包的内置源覆盖进去（内置源随版本更新）。
async function initSourceDir():Promise<{dir:string,fallback:boolean}>{
let dir=''
try{
const d=docSrcDir()
if(d){await FileManager.createDirectory(d,true);dir=d}
const liveDir=docLiveDir()
if(liveDir)await FileManager.createDirectory(liveDir,true)
}catch(e){}
if(!dir)dir=legacyRunDir()
const fallback=(dir===legacyRunDir())
SRC_DIR=dir
setSourceDir(runDirNow())
try{
   // 示例源被用户删过就不再拷回来（否则删了又回来，用户以为删不掉）。
   // 只拷进存档目录，再同步到临时运行目录，脚本容器里不留副本。
if(!demoGone()&&!fallback){
const body=await FileManager.readAsString(Path.join(legacyRunDir(),bi.file))
if(body)await FileManager.writeAsString(Path.join(dir,bi.file),body)
}
}catch(e){}
  // 旧版本把导入源拷了一份进脚本容器 sources/（iCloud 项下）：启动先清扫，
  // 迁入存档后删掉容器里的副本，iCloud 项下不再保有导入的视频源。
if(!fallback){
const swept=await sweepLegacyCopies()
const synced=await syncVaultToRun(true)
pushDiag('源目录：'+dir+'（iCloud 内：'+(isICloudPath(dir)?'是':'否')+'）；运行目录：'+runDirNow()+'；已清扫 iCloud 副本 '+String(swept)+' 份，同步到运行目录 '+String(synced)+' 份')
}
return {dir,fallback}
}
 // 清单落盘：源库每次变动后写一次，成本是一次小文件写入。
async function writeIndex(){
try{
const users=thaw(Storage.get<Source[]>('sources')??[]).filter(s=>s&&s.file&&s.file!==bi.file)
await FileManager.writeAsString(Path.join(srcDirNow(),INDEX_FILE),JSON.stringify(users))
}catch(e){}
}
async function readIndex():Promise<Source[]>{
try{
const text=await FileManager.readAsString(Path.join(srcDirNow(),INDEX_FILE))
const arr=JSON.parse(text)
if(!Array.isArray(arr))return []
return arr.filter((x:any)=>x&&x.file).map((x:any)=>({file:String(x.file),name:String(x.name||x.file)}))
}catch(e){return []}
}
 // 删源文件（存档 + 运行副本 + 脚本容器旧副本）并留墓碑，防止孤儿登记加回来。
async function deleteSourceFiles(files:string[]):Promise<number>{
// 源删了就忘掉「已调用」登记：同名新源再导入要重新走首次调用路径。
for(const f of files)forgetCalledSource(f)
let gone=0
for(const f of files){
for(const p of [Path.join(srcDirNow(),f),Path.join(runDirNow(),f),Path.join(legacyRunDir(),f)]){
try{if(await FileManager.exists(p)){await FileManager.remove(p);gone++}}catch(e){}
}
}
try{
const tomb=thaw(Storage.get<string[]>('srcDeleted')??[])
const have=new Set(tomb)
for(const f of files)if(!have.has(f))tomb.push(f)
Storage.set('srcDeleted',tomb.slice(-300))
}catch(e){}
return gone
}
 // 收录「目录里有、清单里没有」的源文件，但不能无条件登记：
 // 同名源重新导入时留下的旧文件（import_* 生成名）曾被当新源加回清单，
 // 源库被旧版本撑大（真实数量与显示数量不一致）。判定见 dedupe.planOrphanAdoption：
 // 未登记的 import_*、与清单内源同名/同指纹的旧副本不登记并清理文件；
 // 用户手动放进存档目录的新源文件（有意义的文件名）才补登记。
 // 清单为空（_index 丢失靠目录恢复）时全部登记，不清零源库。
async function adoptOrphans(known:Source[]):Promise<{adopted:Source[],pruned:number}>{
const gone=new Set<string>(thaw(Storage.get<string[]>('srcDeleted')??[]))
const skip=new Set<string>([bi.file,INDEX_FILE])
let names:string[]=[]
try{
const raw:any=await FileManager.readDirectory(srcDirNow())
names=(Array.isArray(raw)?raw:[]).map((n:any)=>String(typeof n==='string'?n:(n&&n.name)||'')).filter(Boolean)
}catch(e){return {adopted:[],pruned:0}}
let plan=planOrphanAdoption(known,names,{gone,skip})
  // 手动文件候选再按内容指纹比对：与清单内源同内容的副本不登记。
  // 只在真有候选时才读正文（平时启动零额外 IO）；清单侧只读同扩展名的。
if(plan.adopt.length&&known.length){
try{
const readBody=async(f:string)=>{try{return String((await FileManager.readAsString(Path.join(srcDirNow(),f)))??'')}catch(e){return ''}}
const orphanFingerprints=new Map<string,string>()
for(const a of plan.adopt){
const body=await readBody(a.file)
if(body)orphanFingerprints.set(a.file,fingerprint(body))
}
if(orphanFingerprints.size){
const exts=new Set(plan.adopt.map(a=>(a.file.match(/\.(py|js|json)$/i)?.[1]??'').toLowerCase()))
const knownFingerprints=new Set<string>()
const targets=known.filter(k=>exts.has((k.file.match(/\.(py|js|json)$/i)?.[1]??'').toLowerCase()))
for(let b=0;b<targets.length;b+=24){
const bodies=await Promise.all(targets.slice(b,b+24).map(k=>readBody(k.file)))
for(const body of bodies)if(body)knownFingerprints.add(fingerprint(body))
}
plan=planOrphanAdoption(known,names,{gone,skip,knownFingerprints,orphanFingerprints})
}
}catch(e){}
}
let pruned=0
if(plan.prune.length&&!dirMigrationIncomplete){
await deleteSourceFiles(plan.prune)
pruned=plan.prune.length
}
return {adopted:plan.adopt,pruned}
}
 // —— 源文件缺失检测 ——
 // 源正文只落在本地存档目录（Documents/VPlayer/sources），不再往 Storage 里
 // 备份一份正文。清单条目还在、文件却没了（手动删过 / 目录被清）时，
 // 启动与全源搜索前先把这类条目挑出来剔除或跳过，不让它们在 Python 里
 // 逐个 FileNotFoundError。
async function findMissing(list:Source[]):Promise<Source[]>{
const lost:Source[]=[]
const dir=srcDirNow()
  // 一次列目录拿到「哪些文件真在」，避免几百个源逐个 exists（每次都是异步 IO）。
  // 列目录失败才退回逐个判断 —— 注意 exists 是异步接口，必须 await：
  // 不 await 拿到的是 Promise（恒为真值），「文件没了」会被判成存在。
let present:Set<string>|null=null
try{
const raw:any=await FileManager.readDirectory(dir)
if(Array.isArray(raw)){
present=new Set(raw.map((n:any)=>String(typeof n==='string'?n:(n&&n.name)||'')).filter(Boolean))
}
}catch(e){present=null}
for(const s of list){
let ok=false
if(present)ok=present.has(s.file)
else try{ok=await FileManager.exists(Path.join(dir,s.file))}catch(e){ok=true}
if(!ok)lost.push(s)
}
return lost
}
 // 旧版本曾把源正文备份进 Storage（srcBulk.* 分块 + srcIndex 索引），
 // 开屏提示的已读标记也存在 Storage（seenVer）。功能下架后启动时顺手清掉
 // 这些遗留键，不让已删功能的正文副本继续占着存储。
function purgeLegacyArchiveKeys(){
try{
const idx=thaw(Storage.get<Array<{f:string,k:string}>>('srcIndex')??[])
const keys=new Set<string>(idx.map(x=>x.k).filter(Boolean))
try{
const all:any=(Storage as any).keys?.()
if(Array.isArray(all))for(const k of all)if(String(k).startsWith('srcBulk.'))keys.add(String(k))
}catch(e){}
for(const k of keys){try{Storage.remove(k)}catch(e){}}
Storage.remove('srcIndex')
Storage.remove('seenVer')
}catch(e){}
}
 // 统一的落盘入口：先按「内容指纹 + 名称归一」去重，再 add / replace / skip。
 // 重复导入同一个源时不会再往源库多塞一条（以前每次都新增，源库被撑大、
 // 全源搜索把同一个源搜好几遍）。
 // onStep：每写完一小批就回报「已写多少 / 共多少」，导入大订阅时界面才有具体进度。
const saveSources=async(items:any[],onStep?:(done:number,total:number)=>void):Promise<any>=>{
const st:any={added:0,updated:0,skipped:0,dupSame:0,dupBatch:0,dupOlder:0,broken:[],unsupported:[],olderNames:[],files:[]}
if(!items?.length)return st
const incoming=items.map(toEntry).filter(e=>e.name&&e.body.trim())
const CHUNK=16
const sourcesDir=srcDirNow()
if(sourcesDir===legacyRunDir()||isICloudPath(sourcesDir)){
pushDiag('导入已拦截：源目录落在 iCloud 内（'+sourcesDir+'），为避免源被同步下载失效，不往这里写')
noticeMine('源目录落在 iCloud 内，已拒绝导入以免源失效；请看设置「通用」页诊断日志')
return st
}
  // 旧文件的指纹只读同名候选：几百个源全读一遍在 iOS 上要好几秒。
  // 约定：fpOf 返回文件**内容**，planBatch 内部再算指纹（别在这里先算一次，
  // 那样会拿「指纹的指纹」去和内容指纹比，永远不相等，去重永远不生效）。
const fpOf=async(file:string):Promise<string>=>{
try{return await FileManager.readAsString(Path.join(sourcesDir,file))}catch(e){return ''}
}
for(let b=0;b<incoming.length;b+=CHUNK){
const slice=incoming.slice(b,b+CHUNK)
const all=thaw(Storage.get<Source[]>('sources')??[])
const plans=await planBatch(all,slice,fpOf)
for(let pi=0;pi<plans.length;pi++){
const pl=plans[pi]
if(pl.reason==='same')st.dupSame++
else if(pl.reason==='same-batch'||pl.reason==='superseded')st.dupBatch++
else if(pl.reason==='older'){st.dupOlder++;st.olderNames.push(pl.name+'（'+String(pl.detail||'')+'）')}
if(pl.action!=='skip'){
const cls=classifySource(pl.name,String(slice[pi]?.ext??'json'),pl.body)
if(cls.kind==='broken')st.broken.push({name:pl.name,reason:cls.reason})
else if(cls.kind==='unsupported')st.unsupported.push({name:pl.name,reason:cls.reason,missing:cls.missing})
}
}
const addedRows:Source[]=[]
const replaced:Array<{oldFile:string,row:Source}>=[]
   // 并行写盘：Scripting 的 writeAsString 是异步的，串行写 500 个会明显变慢。
await Promise.all(plans.map(async(p,i:number)=>{
if(p.action==='skip'){st.skipped++;return}
const ext=slice[i]?.ext??'json'
try{
if(p.action==='replace'&&p.file){
      // 同名但内容变了：写一份新文件、把条目指过去，旧文件随即删掉。
      // 旧文件留着会被启动孤儿登记当新源加回清单，源库被旧版本撑大。
const file='import_'+Date.now()+'_'+String(importSeqRef.current++)+'.'+ext
await FileManager.writeAsString(Path.join(sourcesDir,file),p.body)
replaced.push({oldFile:p.file,row:{file,name:p.name}})
await deleteSourceFiles([p.file])
st.updated++
return
}
const file='import_'+Date.now()+'_'+String(importSeqRef.current++)+'.'+ext
await FileManager.writeAsString(Path.join(sourcesDir,file),p.body)
addedRows.push({file,name:p.name})
st.added++
}catch(e){st.skipped++;pushDiag('跳过 '+p.name+'：'+String(e).slice(0,60))}
}))
const replacedRows=replaced.map(r=>r.row)
st.files.push(...addedRows,...replacedRows)
if(addedRows.length||replaced.length){
const fix:Record<string,Source>={}
for(const r of replaced)fix[r.oldFile]=r.row
const merged=all.map(s=>fix[s.file]?fix[s.file]:s).concat(addedRows)
Storage.set('sources',merged)
setSources([bi,...thaw(merged)])
}
if(onStep)onStep(Math.min(b+CHUNK,incoming.length),incoming.length)
}
await writeIndex()
  // 条目还在、存档文件却没了的源先跳过：不做这一步的话，这批源会在
  // Python 里全部 FileNotFoundError，用户看到「遍历几百个源、全都失败」，
  // 以为导入的源根本没被调用。
await sweepLegacyCopies()
vaultDirty=true;cmsMetaCache.current.clear()
await syncVaultToRun()
try{
const tomb=thaw(Storage.get<string[]>('srcDeleted')??[])
const names=new Set(st.files.map(f=>f.file))
const left=tomb.filter(x=>!names.has(x))
if(left.length!==tomb.length)Storage.set('srcDeleted',left)
}catch(e){}
importDiagDetail(st)
return st
}
 // 去重不再有独立按钮：导入时 saveSources 已按「同名 + 内容指纹」自动比对，
 // 启动时再合并一次历史遗留的同名组（见下方启动自检里的 dedupeExisting）。
const [busy,setBusy]=useState<Record<BusyKey,boolean>>({lib:false,browse:false,result:false,detail:false,play:false,liveLib:false,livePlay:false,music:false,pik:false,data:false})
const busyRef=useRef<Record<BusyKey,boolean>>({lib:false,browse:false,result:false,detail:false,play:false,liveLib:false,livePlay:false,music:false,pik:false,data:false})
const [libFilter,setLibFilter]=useState('')
const [libPage,setLibPage]=useState(0)
const [libExpanded,setLibExpanded]=useState(false)
const [siteOpen,setSiteOpen]=useState(false)
const [sitePage,setSitePage]=useState(0)
const [siteFilter,setSiteFilter]=useState('')
const [siteFavs,setSiteFavs]=useState<Array<{site:string,name:string}>>(()=>{try{return thaw(Storage.get('vpSiteFavs')??[])}catch(e){return []}})
const [siteImported,setSiteImported]=useState<Array<{site:string,name:string}>>(()=>{try{return thaw(Storage.get('vpSiteImported')??[])}catch(e){return []}})
const [favImportOpen,setFavImportOpen]=useState(false)
const [favImportText,setFavImportText]=useState('')
const [favNameText,setFavNameText]=useState('')
const cmsMetaCache=useRef(new Map<string,{body:string,meta:CmsMeta|null}>())
const [importUrl,setImportUrl]=useState('')
 // 链接导入的输入框不常驻（占一行、平时又不用）：点「导入源」展开抽屉、选「导入链接」才展开，
 // 填好后点「确认」才开始导入（粘贴不再自动导入）。
const [linkOpen,setLinkOpen]=useState(false)
 // 「导入源」就地展开抽屉二选一：源文件 / 链接。以前是并排两个按钮，功能重复又占位置。
const [importMenu,setImportMenu]=useState(false)
// 彻底删除的待确认目标：非空即弹确认框，确认后连文件一起清掉。
const [delTarget,setDelTarget]=useState<Source|null>(null)
// 一键全删的待确认标记：与 delTarget 共用同一个弹窗（Scripting 一个 List 只能挂一个）。
const [delAll,setDelAll]=useState(false)
// HIG 破坏性二次确认（行内两步）：直播源删除/清搜索历史/清观看历史首点变确认。
const [liveDelConfirm,setLiveDelConfirm]=useState('')
const [confirmClearSearch,setConfirmClearSearch]=useState(false)
const [confirmClearHistory,setConfirmClearHistory]=useState(false)
// 「清理重复源」的待确认标记：同样共用那个弹窗（第三分支）。
const [delDup,setDelDup]=useState(false)
// 清理坏源（编译不过的）也共用这个弹窗。
const [delBad,setDelBad]=useState(false)
// 导出视频备份的待确认标记（共用源库弹窗）。
const [videoBackupConfirm,setVideoBackupConfirm]=useState(false)
const [restoreConfirm,setRestoreConfirm]=useState(false)
const [restoreInfo,setRestoreInfo]=useState('')
const restorePendingRef=useRef<any>(null)
const [pikEpoch,setPikEpoch]=useState(0)
// 还原写入音乐源后通知常驻挂载的音乐视图重读音源列表（此前无通知，还原后不显示、重启才出来）
const [musicSourcesEpoch,setMusicSourcesEpoch]=useState(0)
const [videoBackupCount,setVideoBackupCount]=useState(0)
const videoBackupPendingRef=useRef<any>(null) // 确认弹窗前预打包好的视频备份，计数与实际导出同一份
 // —— 直播源 ——
 // 频道表只存 App 根目录 Documents/VPlayer/livetv/playlists.json，
 // 与导入源同一铁律：不进 iCloud、不进脚本容器；Documents 不可用时只留内存并明说。
// 直播仓：频道表/收藏/分组/翻页/播放态独立成仓，隐藏时不做频道过滤（见 liveShownAll 门控）。
const [livePlaylists,setLivePlaylists]=useState<LivePlaylist[]>([])
const [liveFavs,setLiveFavs]=useState<string[]>([])
const [liveSelId,setLiveSelId]=useState('')
const [liveGroup,setLiveGroup]=useState('') // 空=尚未选分类：选源后停在分类页，不自动选中「全部」
const [liveFilter,setLiveFilter]=useState('')
const [livePage,setLivePage]=useState(0)
// 直播提醒走 notice 分槽，默认起源 live:source（导入/更新都在源子 tab）。
const setLiveNotice=(v:string,scope='live:source')=>setNotice(v,scope)
const [liveErr,setLiveErr]=useState('')
const [liveWait,setLiveWait]=useState('')
const [liveOpening,setLiveOpening]=useState('') // 正在打开的频道 key，行内转圈（同网盘收藏打开中）
const [liveListEpoch,setLiveListEpoch]=useState(0) // 选频道后重建直播 List 回顶部，播放器在顶部
const [pikListEpoch,setPikListEpoch]=useState(0) // 网盘缓存起播后重建网盘 List 回顶部，播放器在顶部
const [livePlaying,setLivePlaying]=useState(false)
const [liveCur,setLiveCur]=useState<{playlistId:string,channel:LiveChannel,lineIndex:number}|null>(null)
const [liveLinkOpen,setLiveLinkOpen]=useState(false)
const [liveImportMenu,setLiveImportMenu]=useState(false)
const [liveUrl,setLiveUrl]=useState('')
// 直播独立播放器与独立代次：与视频互不抢播放器，起播只暂停对方保留画面。
const liveGeneration=useRef(0)
 // 连续导入多份播放列表时闭包里的 state 是旧的，用 ref 镜像做合并基准。
const livePlaylistsRef=useRef<LivePlaylist[]>([])
const liveFavsRef=useRef<string[]>([])
// 节目单（EPG）只留内存：guide.xml 几 MB，每日更新/进直播时按订阅自带地址重抓。
const [liveEpg,setLiveEpg]=useState<Record<string,any>>({})
const liveEpgRef=useRef<Record<string,any>>({})
const liveEpgBusyRef=useRef<Record<string,boolean>>({})
const liveUpdatingRef=useRef(false)
// EPG/订阅更新代次：删除/换 EPG 地址/还原时递增，抓取中的旧 EPG 与
// 自动更新凭旧代次一律丢弃，不把已删订阅写回来、不挂错节目单。
const liveEpgGenRef=useRef<Record<string,number>>({})
const liveLibGenRef=useRef(0)
function bumpLiveEpgGen(id:string){liveEpgGenRef.current[id]=(liveEpgGenRef.current[id]||0)+1}
const liveCurRef=useRef<{playlistId:string,channel:LiveChannel,lineIndex:number}|null>(null)
// 直播派生缓存：上万频道时分组统计/频道过滤是切 tab 的主要 JS 开销，
// 同一份频道表+同一筛选条件只算一次，App 其它状态引起的重渲染直接复用。
const liveDerivedRef=useRef<any>({})
// 直播落盘串行+最新胜：多处 void persistLive 并发写同一文件时旧快照
// 可能后落盘，重启后收藏回退/已删订阅复活。排队后只写最新一份。
const persistLiveChainRef=useRef<Promise<any>>(Promise.resolve())
const persistLiveGenRef=useRef(0)
const liveTriedRef=useRef<Record<string,boolean>>({})
function liveDirNow():string{
try{
const docs=String((FileManager as any).documentsDirectory??'')
return docs?Path.join(docs,'VPlayer','livetv'):''
}catch(e){return ''}
}
async function persistLive(playlists:LivePlaylist[],favs:string[]):Promise<boolean>{
const gen=++persistLiveGenRef.current
const run=async():Promise<boolean>=>{
if(gen!==persistLiveGenRef.current)return true // 已有更新快照排队，本份作废
const dir=liveDirNow()
if(!dir||isICloudPath(dir)){
pushDiag('直播源未落盘：App 根目录不可用或落在 iCloud，频道表只留在本次运行内存里')
return false
}
try{
await FileManager.createDirectory(dir,true)
if(gen!==persistLiveGenRef.current)return true
await FileManager.writeAsString(Path.join(dir,'playlists.json'),JSON.stringify({playlists,favorites:favs}))
return true
}catch(e){
pushDiag('直播源落盘失败：'+String(e).slice(0,120))
return false
}
}
const p=persistLiveChainRef.current.then(run,run)
persistLiveChainRef.current=p
return p
}
async function loadLive(){
const dir=liveDirNow()
if(!dir)return
try{
const file=Path.join(dir,'playlists.json')
if(!(await FileManager.exists(file)))return
const data=JSON.parse(String((await FileManager.readAsString(file))??'{}'))
const playlists:LivePlaylist[]=Array.isArray(data?.playlists)?data.playlists.filter((p:any)=>p&&Array.isArray(p.channels)):[]
const rawFavs:string[]=Array.isArray(data?.favorites)?data.favorites.map(String):[]
const mig=migrateLiveFavs(rawFavs,playlists);const favs:string[]=mig.favs
livePlaylistsRef.current=thaw(playlists);liveFavsRef.current=favs
if(mig.migrated||mig.expanded)void persistLive(livePlaylistsRef.current,favs)
setLivePlaylists(livePlaylistsRef.current);setLiveFavs(favs)
if(playlists.length)setLiveSelId(String(playlists[0].id))
const total=playlists.reduce((n,p)=>n+p.channels.length,0)
pushDiag('直播源已恢复：'+String(playlists.length)+' 份播放列表、'+String(total)+' 个频道、收藏 '+String(favs.length)+' 个')
 // 恢复后立即抓当前播放列表节目单：此前只在进直播抽屉/导入时抓，
 // 恢复是异步的，进抽屉时列表还没回来就会错过，正在播整行不显示。
if(playlists.length&&playlists[0].epgUrl)void fetchLiveEpg(playlists[0])
 // 每日首次打开自动更新：只抓用户自己导入的订阅链接（source），不内置任何源；
 // 失败保留旧频道表并记诊断，1 小时内不重复试（liveAutoUpdateDue）。
void autoUpdateLive()
}catch(e){pushDiag('直播源恢复失败：'+String(e).slice(0,120))}
}
 // 导入一份频道表：同来源（链接）或同名播放列表直接更新，不堆重复份。
async function importLiveChannels(name:string,source:string,channels:LiveChannel[],epgUrl?:string,keepSel?:boolean):Promise<number>{
if(!channels.length)return 0
const nm=String(name||'').trim()||'直播源'
const cur=livePlaylistsRef.current
const at=cur.findIndex(p=>(source&&p.source===source)||p.name===nm)
const entry:LivePlaylist={id:at>=0?cur[at].id:'live'+String(Date.now())+String(Math.floor(Math.random()*100000)),
name:nm,source:String(source||''),epgUrl:String(epgUrl||(at>=0?cur[at].epgUrl||'':'')),updatedAt:Date.now(),channels}
const next=at>=0?cur.map((p,i)=>i===at?entry:p):[...cur,entry]
 // 更新合并保留收藏：频道改名/改分组时按 tvg-id 把收藏键迁过去，找不到的原键保留。
if(at>=0){const favs=remapLiveFavs(cur[at].channels,channels,liveFavsRef.current,cur[at],entry);liveFavsRef.current=favs;setLiveFavs(favs)}
livePlaylistsRef.current=next;setLivePlaylists(next)
if(!keepSel){setLiveSelId(entry.id);setLiveGroup('')}
const groups=liveGroups(channels).length
const saved=await persistLive(next,liveFavsRef.current)
const msg='直播源导入：'+nm+' '+String(channels.length)+' 个频道、'+String(groups)+' 个分组'+(at>=0?'（已更新原播放列表）':'')+(saved?'':'（未落盘，仅本次运行可用）')
setLiveNotice(msg);pushDiag(msg)
if(entry.epgUrl)void fetchLiveEpg(entry)
return channels.length
}
 // 节目单抓取：地址来自播放列表文件头 x-tvg-url 或 TVBox lives 的 epg 字段，
 // 只抓用户导入订阅自带的地址；失败只记诊断，不影响频道表。
async function fetchLiveEpg(pl:LivePlaylist){
if(!pl.epgUrl||liveEpgRef.current[pl.id]||liveEpgBusyRef.current[pl.id])return
liveEpgBusyRef.current[pl.id]=true
const gen=liveEpgGenRef.current[pl.id]||0
const epgUrl=pl.epgUrl
try{
const text=await fetchUrlRetry(epgUrl,20000)
// 代次/地址/订阅存在性复查：抓取期间删除或换了 EPG 地址，旧结果丢弃。
const cur=livePlaylistsRef.current.find(x=>x.id===pl.id)
if(!cur||cur.epgUrl!==epgUrl||(liveEpgGenRef.current[pl.id]||0)!==gen)return
const epg=parseEpgXml(text,Date.now())
const n=Object.keys(epg).length
if(n){liveEpgRef.current={...liveEpgRef.current,[pl.id]:epg};setLiveEpg(liveEpgRef.current)
const hit=pl.channels.filter(ch=>epgNowText(epg,ch)).length
pushDiag('直播节目单已加载：'+pl.name+' '+String(n)+' 个节目键，频道行对齐 '+String(hit)+'/'+String(pl.channels.length))}
else pushDiag('直播节目单解析为空：'+pl.name)
}catch(e){pushDiag('直播节目单抓取失败：'+pl.name+'（'+String(e).slice(0,80)+'）')}
finally{liveEpgBusyRef.current[pl.id]=false}
}
 // quiet：批量路径（合集 lives 引用、订阅展开、混选文件）解析为空只计数、
 // 由调用方汇总记一条，不逐个刷屏；用户在直播 Tab 明确导入单份时才逐个记。
async function importLiveText(name:string,source:string,text:string,quiet?:boolean,epgUrl?:string,keepSel?:boolean):Promise<number>{
 // 单独导入节目单（epg.xml）：不是频道表，挂到当前播放列表作 EPG 并立即加载。
if(isEpgXmlText(text)){
const cur=livePlaylistsRef.current.find(x=>x.id===liveSelId)||livePlaylistsRef.current[0]
if(cur&&/^https?:\/\//i.test(source)){
const next=livePlaylistsRef.current.map(x=>x.id===cur.id?{...x,epgUrl:source}:x)
livePlaylistsRef.current=next;setLivePlaylists(next);void persistLive(next,liveFavsRef.current)
bumpLiveEpgGen(cur.id)
liveEpgRef.current={...liveEpgRef.current};delete liveEpgRef.current[cur.id]
const fresh=next.find(x=>x.id===cur.id);if(fresh)void fetchLiveEpg(fresh)
setLiveNotice('节目单已挂到「'+cur.name+'」，频道行会显示正在播的节目');pushDiag('直播节目单单独导入：挂到 '+cur.name)
return cur.channels.length
}
if(!quiet)setLiveNotice('这是节目单（EPG）不是频道表：先导入直播源，再导入节目单链接挂上去')
return 0
}
let channels=parseLivePlaylist(text)
if(!channels.length){
const loose=parseJsonLoose(text)
if(loose)channels=parseLiveJson(loose.value)
}
if(!channels.length){if(!quiet)pushDiag('直播源解析为空：'+name+'（不是 m3u/txt 频道表，也不是 JSON 频道数组）');return 0}
const epg=epgUrl||livePlaylistEpgUrls(text)[0]||''
return importLiveChannels(name,source,channels,epg,keepSel)
}
 // 合集 JSON 里的 lives 引用：逐个抓取播放列表入库，失败不拖垮站点导入。
 // 引用指向的未必真是频道表（也可能是点播配置/插件），解析为空只汇总计数，
 // 不逐份刷「直播源解析为空」。
async function importLiveRefs(refs:Array<{name:string,url:string,epg?:string,ua?:string}>):Promise<number>{
let total=0,empty=0,failed=0
for(const ref of refs){
try{
const text=await fetchUrlRetry(ref.url,15000)
const n=await importLiveText(ref.name||urlName(ref.url),ref.url,text,true,ref.epg)
if(n)total+=n;else empty++
}catch(e){failed++}
}
if(empty||failed)pushDiag('直播引用 '+String(refs.length)+' 份：'+String(total)+' 个频道入库'+(empty?'，'+String(empty)+' 份解析为空已跳过':'')+(failed?'，'+String(failed)+' 份抓取失败':''))
return total
}
 // 重新抓取一份已导入订阅并合并更新：成功才替换频道表（收藏保留、节目单重抓），
 // 失败/解析为空保留旧数据，只记诊断并提示，绝不把频道表清空。
async function refreshLivePlaylist(pl:LivePlaylist,manual?:boolean):Promise<boolean>{
if(!/^https?:\/\//i.test(pl.source))return false
try{
const text=await fetchUrlRetry(pl.source,20000)
// 抓取期间订阅被删/还原替换：不把已删订阅重新导入写回来。
if(!livePlaylistsRef.current.some(p=>p.id===pl.id)){pushDiag('直播源更新作废（订阅已删除）：'+pl.name);return false}
let n=0
const loose=isLivePlaylistText(text)?null:parseJsonLoose(text)
const refs=loose?livePlaylistRefs(loose.value):[]
if(refs.length)n=await importLiveRefs(refs)
else n=await importLiveText(pl.name,pl.source,text,true,pl.epgUrl,true)
if(!n){pushDiag('直播源更新解析为空，保留旧频道表：'+pl.name);if(manual)setLiveNotice('更新失败：'+pl.name+' 解析为空，已保留旧频道表');return false}
const fresh=livePlaylistsRef.current.find(p=>p.id===pl.id)
if(fresh&&fresh.epgUrl){bumpLiveEpgGen(pl.id);liveEpgRef.current={...liveEpgRef.current};delete liveEpgRef.current[pl.id];void fetchLiveEpg(fresh)}
return true
}catch(e){
pushDiag('直播源更新失败，保留旧频道表：'+pl.name+'（'+String(e).slice(0,80)+'）')
if(manual)setLiveNotice('更新失败：'+pl.name+' 抓取失败，已保留旧频道表（看设置「通用」页诊断日志）')
return false
}
}
 // 手动一键更新：全部已导入订阅逐份重抓，汇总成败。
async function updateAllLive(){
const subs=livePlaylistsRef.current.filter(p=>/^https?:\/\//i.test(p.source))
if(!subs.length){setLiveNotice('没有可更新的订阅：先导入直播链接，之后可一键/每日自动更新');return}
if(liveUpdatingRef.current)return
liveUpdatingRef.current=true
const gen=++liveLibGenRef.current
let ok=0
try{
for(const pl of subs){if(gen!==liveLibGenRef.current)break;setLiveNotice('正在更新直播源：'+pl.name);if(await refreshLivePlaylist(pl))ok++}
const msg='直播源一键更新完成：'+String(ok)+'/'+String(subs.length)+' 份成功'+(ok<subs.length?'，失败的已保留旧频道表':'')
setLiveNotice(msg);pushDiag(msg)
}finally{liveUpdatingRef.current=false}
}
 // 每日自动更新（底层）：启动恢复后检查，今天没成功更新过的订阅后台逐份抓；
 // 尝试时刻记 Storage，失败 1 小时内不重试。只抓用户导入的链接，不内置源。
async function autoUpdateLive(){
if(liveUpdatingRef.current)return
// 与手动刷新/删除/还原并发会互相覆盖频道表：忙时跳过，明天再试。
if(busyRef.current.liveLib||busyRef.current.data){pushDiag('直播源每日自动更新跳过：直播库/数据任务进行中');return}
let tries:Record<string,number>={}
try{tries=thaw(Storage.get('vpLiveAutoTry')??{})||{}}catch(e){}
const due=livePlaylistsRef.current.filter(p=>liveAutoUpdateDue(p,tries[p.id]||0,Date.now()))
if(!due.length)return
liveUpdatingRef.current=true
const gen=liveLibGenRef.current
try{
pushDiag('直播源每日自动更新：'+String(due.length)+' 份订阅待更新')
let ok=0
for(const pl of due){
if(gen!==liveLibGenRef.current){pushDiag('直播源每日自动更新作废（直播库已变更）');break}
tries[pl.id]=Date.now()
try{Storage.set('vpLiveAutoTry',tries)}catch(e){}
if(await refreshLivePlaylist(pl))ok++
}
pushDiag('直播源每日自动更新完成：'+String(ok)+'/'+String(due.length)+' 份成功'+(ok<due.length?'，失败的保留旧频道表':''))
}finally{liveUpdatingRef.current=false}
}
async function importLiveFromLinks(links:string[]){
let total=0,failed=0
for(const u of links){
setLiveNotice('正在读取直播源 '+u)
try{
const text=await fetchUrlRetry(u,15000)
if(isLivePlaylistText(text)){total+=await importLiveText(urlName(u),u,text);continue}
const loose=parseJsonLoose(text)
if(loose){
const refs=livePlaylistRefs(loose.value)
if(refs.length){total+=await importLiveRefs(refs);continue}
total+=await importLiveText(urlName(u),u,text);continue
}
failed++;pushDiag('直播源链接认不出格式：'+u)
}catch(e){failed++;pushDiag('直播源抓取失败：'+u+'（'+String(e).slice(0,80)+'）')}
}
if(!total)setLiveNotice('没有导入到频道：链接不是 m3u/txt/TVBox/节目单直播源，或抓取失败（看设置「通用」页诊断日志）')
else if(failed)setLiveNotice('直播源导入完成：共 '+String(total)+' 个频道，'+String(failed)+' 个链接失败')
}
async function importLivePickedFiles(){
const paths=await DocumentPicker.pickFiles({allowsMultipleSelection:true})
const valid=(paths||[]).filter((p:string)=>/\.(m3u8?|txt|json)$/i.test(p))
if(!valid.length){setLiveNotice('没有选中直播源文件（.m3u/.m3u8/.txt/.json）');return}
let total=0
for(const p of valid){
const name=String(p.split('/').pop()??'直播源').replace(/\.(m3u8?|txt|json)$/i,'')
try{
const text=String((await FileManager.readAsString(p))??'')
const loose=/\.json$/i.test(p)?parseJsonLoose(text):null
const refs=loose?livePlaylistRefs(loose.value):[]
if(refs.length)total+=await importLiveRefs(refs)
else total+=await importLiveText(name,'',text)
}catch(e){pushDiag('直播源文件读取失败：'+name+'（'+String(e).slice(0,80)+'）')}
}
if(!total)setLiveNotice('文件里没有解析出频道：确认是 m3u/txt 频道表或 JSON 频道数组')
}
function toggleLiveFav(playlist:any,ch:any){
const next=toggleLiveFavKey(liveFavsRef.current,livePlaylistsRef.current,playlist,ch)
liveFavsRef.current=next;setLiveFavs(next);void persistLive(livePlaylistsRef.current,next)
}
async function deleteLivePlaylist(id:string){
liveLibGenRef.current++;bumpLiveEpgGen(id)
liveEpgRef.current={...liveEpgRef.current};delete liveEpgRef.current[id];setLiveEpg(liveEpgRef.current)
const target=livePlaylistsRef.current.find(p=>p.id===id)
const next=livePlaylistsRef.current.filter(p=>p.id!==id)
livePlaylistsRef.current=next;setLivePlaylists(next)
if(liveSelId===id)setLiveSelId(next.length?String(next[0].id):'')
if(liveCur?.playlistId===id)stopLive()
await persistLive(next,liveFavsRef.current)
setLiveNotice('已删除直播源'+(target?'「'+target.name+'」':''))
pushDiag('直播源已删除：'+String(target?.name??id))
}
function stopLive(){
liveGeneration.current++
releasePlayback('live')
setLivePipAllowed(false)
pauseLivePlayback()
liveCurRef.current=null;liveTriedRef.current={}
setLiveWait('');setLiveOpening('')
try{livePlayer.stop()}catch(e){}setLivePlaying(false);setLiveCur(null)
}
 // 直播播放：系统播放器带头播；多线路先串行预检选活线，
 // 手动点线路直接切。10 秒未缓冲只提醒手动换线，不自动换。
async function playLive(playlistId:string,ch:LiveChannel,lineIndex?:number,keepTried=false){
  // 搜索未结束时点播：暂停搜索。48 并发搜索占满 Python 线程与网络，
  // 解析/预检被拖到超时，播放必然卡顿失败；返回结果列表后搜索继续。
pauseSearch()
// 模块级互斥：点频道即 claim 占位并暂停其他模块，不等线路预检/
// 加载成功——此前预检期直播不占位，视频/音乐照常播、音乐自动
// 续播还会在预检期误放。预检失败在下方 release 释放占位。
claimPlayback('live','直播起播，网盘播放已暂停')
liveStartedAtRef.current=Date.now();liveHeardRef.current=false
pauseLivePlayback()
if(!keepTried)Object.keys(liveTriedRef.current).forEach(k=>{if(k.indexOf(playlistId+'|'+ch.group+'|'+ch.name+'#')===0)delete liveTriedRef.current[k]}) // 自动换线保留已试记录，否则两条坏线无限互切
const token=++liveGeneration.current
const epoch=pendingEpochRef.current.live
const staleLive=()=>token!==liveGeneration.current||epoch!==pendingEpochRef.current.live
setLiveErr('');setLiveOpening(playlistId+'|'+ch.group+'|'+ch.name);setLiveWait(liveChannelIpv6Only(ch)?'正在打开频道…（IPv6 线路，需当前网络支持 IPv6）':'正在打开频道…')
let idx=lineIndex??0
if(lineIndex===undefined&&ch.lines.length>1){
let picked=-1
for(let i=0;i<ch.lines.length;i++){
if(staleLive())return
const u=ch.lines[i].url
if(urlKind(u)!=='hls'){picked=i;break}
setLiveWait('正在试线路 '+String(i+1)+'/'+String(ch.lines.length)+'…')
if(await hlsAlive(u)){picked=i;break}
pushDiag('直播线路预检失败：'+ch.name+' 线路'+String(i+1))
}
idx=picked>=0?picked:0
if(picked<0)setLiveWait('各线路预检都不通，仍交给播放器试线路 1…')
}
if(staleLive())return
const line=ch.lines[idx]
if(!line){setLiveWait('');setLiveOpening('');setLiveErr('这个频道没有可播地址');releasePlayback('live');return}
const url=line.url
const headers:Record<string,string>={...(line.headers??{})}
  // 默认 UA 会被不少 CDN 403；源没给头时补浏览器 UA 与 Referer。
const hKeys=Object.keys(headers).map(k=>k.toLowerCase())
if(!hKeys.includes('user-agent'))headers['User-Agent']='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
if(!hKeys.includes('referer')){const m=/^(https?:\/\/[^/]+)/i.exec(url);if(m)headers['Referer']=m[1]+'/'}
liveCurRef.current={playlistId,channel:ch,lineIndex:idx}
liveTriedRef.current[playlistId+'|'+ch.group+'|'+ch.name+'#'+String(idx)]=true
setLiveCur({playlistId,channel:ch,lineIndex:idx})
if(isIpv6Url(url))pushDiag('直播线路是 IPv6 地址：'+ch.name+'，当前网络不支持 IPv6 时会播不了')
pushDiag('直播播放：'+ch.name+' 线路'+String(idx+1)+'/'+String(ch.lines.length)+' kind='+urlKind(url))
  // 10 秒没缓冲出画面只提醒，不自动换源（自动换源曾导致播放崩溃，已下架）。
const startPos=livePlayer.currentTime
setTimeout(()=>{
if(!alive.current||staleLive())return
if(livePlayer.currentTime>startPos+0.5)return
pushDiag('直播 10 秒未缓冲出视频，建议手动换线路')
setLiveErr('10 秒未缓冲出视频，建议换一条线路试试')
},10000)
livePlayer.onReadyToPlay=()=>{if(staleLive())return;setLiveWait('');setLiveOpening('');setLiveErr('');livePlayer.play()}
  // 优先起播：不等缓冲攒够先出画面，避免 10 秒超时提示后才出视频。
try{(livePlayer as any).preferredForwardBufferDuration=0}catch(e){}
try{(livePlayer as any).automaticallyWaitsToMinimizeStalling=false}catch(e){}
if(!livePlayer.setSource(url,{headers})){setLiveWait('');setLiveOpening('');setLiveErr('无法加载直播地址');releasePlayback('live');return}
liveStartedAtRef.current=Date.now();liveHeardRef.current=false
setLivePipAllowed(true);setLivePlaying(true)
// 选频道自动跳播放器位置：播放器 Section 在直播 List 顶部，宿主无
// ScrollViewReader，播放器挂上后换 List key 重建回顶部（同视频回顶部
// 机制）；播放器元素跨渲染复用同一对象、AVPlayer 不换，重建不拆播放。
setTimeout(()=>{if(!staleLive())setLiveListEpoch(v=>v+1)},350)
}
// 源库工具行：展开「全部源」后同步显示自检 / 检查 / 去重 / 重置 / 全删，平时不占地方。
 // 抓取可中途取消：展开几百个订阅时用户可能等不及。
const cancelRef=useRef(false)
 // 搜索中途停止：一次全源搜索要遍历几百个源、一两分钟，用户等不及要能停。
 // 停止只跳过「还没跑到的批次/复搜回路」，已经拿到的结果照常合并上屏。
const stopRef=useRef(false)
const [stopping,setStopping]=useState(false)
 // 搜索暂停：搜索中点进剧名详情时暂停（当前批跑完后停在批间），返回结果列表自动继续。
const pauseRef=useRef(false)
const [searchPaused,setSearchPaused]=useState(false)
function pauseSearch(){if(busyRef.current.result&&!pauseRef.current){pauseRef.current=true;setSearchPaused(true);pushDiag('搜索已暂停（进入详情/播放），返回结果列表后继续')}}
function resumeSearch(){if(pauseRef.current){pauseRef.current=false;setSearchPaused(false);pushDiag('搜索已继续')}}
 // 「搜索」段的换源：不切 Tab（TabView 的选中在按钮动作里改不动，赋值 tabSel 也试过），
 // 直接把源列表摊在这一段里。选完就地收起，用户还在原来的搜索框上。
const [homePick,setHomePick]=useState(false)
 // 停止信号：和「正在等这一批 Python 返回」的 await race 起来。
 // 不这么做的话，按停止后要等当前 48 源那一批跑完（十几秒到半分钟）才收尾 —— 真机反馈「按了有延迟」。
const stopSignalRef=useRef<null|(()=>void)>(null)
// 进度按任务隔离：search（全源搜索）/ lib（导入·清理·备份）/ version（备份·还原）各一份，
// 互不覆盖、互不串显——此前共用一份状态，搜索进度同时出现在视频页进度条（与搜索行双显）
// 和设置「版本」页。渲染处只读自己任务的那份：搜索只在视频页搜索行，lib 只在视频页，
// version 只在版本页。pct 传 undefined 表示只改标签（内容判重/代理重试等阶段），保留当前百分比。
const [progressMap,setProgressMap]=useState<any>({})
const progressRef=useRef<any>({})
// 进度节流：导入/清理逐条双调用（pct+label）此前每 tick 两次整树重渲染，
// 几百个源就是上千次。中间值 250ms 合并上屏（进度在 App 根，刷一次整树重渲染），0/100/清除立即刷不丢终态。
const progressAtRef=useRef<any>({})
const progressTimerRef=useRef<any>({})
// 进度代次：新任务开始（pct=0）/清除时递增，旧任务的节流尾随与
// clearLater 定时器凭旧代次一律作废，不清掉/复活新任务的进度。
const progressGenRef=useRef<any>({})
function showTaskProgress(owner:string,pct:any,label?:string){
if(pct===0||pct===null)progressGenRef.current[owner]=(progressGenRef.current[owner]||0)+1
const cur=progressRef.current[owner]
const next=pct===null?null:{pct:pct===undefined?(cur?cur.pct:0):pct,label:label!==undefined?label:(cur?cur.label:'')}
if(cur&&next&&cur.pct===next.pct&&cur.label===next.label)return
if(!cur&&!next)return
const map={...progressRef.current};map[owner]=next;progressRef.current=map
const now=Date.now()
const immediate=!next||next.pct===0||next.pct>=100||now-(progressAtRef.current[owner]||0)>=250
if(immediate){
if(progressTimerRef.current[owner]){clearTimeout(progressTimerRef.current[owner]);progressTimerRef.current[owner]=null}
progressAtRef.current[owner]=now;setProgressMap(map);return
}
if(!progressTimerRef.current[owner]){
const gen=progressGenRef.current[owner]||0
progressTimerRef.current[owner]=setTimeout(()=>{
progressTimerRef.current[owner]=null
if((progressGenRef.current[owner]||0)!==gen)return
progressAtRef.current[owner]=Date.now();setProgressMap(progressRef.current)
},250)
}
}
function clearTaskProgress(owner:string){showTaskProgress(owner,null,'')}
function clearTaskProgressLater(owner:string){
const gen=progressGenRef.current[owner]||0
setTimeout(()=>{if((progressGenRef.current[owner]||0)===gen)clearTaskProgress(owner)},1500)
}
// 播放器在组件内 useRef 懒初始化（已验证可用）。
// 模块级 new AVPlayer() 会在无视图上下文时实例化导致渲染空白，禁止。
const [playing,setPlaying]=useState(false)
// shutdown handler 只登记一次，闭包播放标志恒为初值；走 ref 镜像判是否在播。
const playingRef=useRef(false)
const tickTimerRef=useRef<any>(null)
const tickStartRef=useRef<()=>void>(()=>{})
const tickStopRef=useRef<()=>void>(()=>{});playingRef.current=playing
const livePlayingRef=useRef(false);livePlayingRef.current=livePlaying
// 网盘播放态上抛到 App（保活让行/抽屉常驻判读）：声明必须在上方
// 播放让行 useEffect 之前，依赖数组渲染期即读，晚声明即 TDZ 白屏。
const [pikPlaying,setPikPlaying]=useState(false)
// 跨模块播放互斥仲裁（视频/直播/网盘/音乐各独立播放器）：
// 谁起播/续播谁赢，其余暂停（不关闭，保留位置/选集/频道画面）。
// pikPlaying 只表示网盘播放区打开，实际出声靠 onAudibleState 上抛；
// 视频/直播实际出声靠状态回调 + 1 秒 tick 轮询 timeControlStatus。
const [musicPauseSignal,setMusicPauseSignal]=useState(0)
const [musicResumeSignal,setMusicResumeSignal]=useState(0)
// 小唱片单击/双击判读定时器：单击暂停/播放、双击进播放器。宿主无已
// 验证的双击手势构造，单击先等一个双击窗口（320ms），窗口内第二击
// 取消单击动作改开播放器；不在首击就暂停/播放再回滚，避免音乐
// 闪停闪播与互斥信号来回打。点 × 退出/手动进音乐抽屉时清掉待判单击。
const musicFloatTapTimerRef=useRef<any>(null)
// 小唱片手动续播信号。音乐被其他模块暂停后不再自动续播（用户
// 2026-12-31 删除该功能），恢复播放只能手动点小唱片/音乐页播放钮。
const [pikPauseSignal,setPikPauseSignal]=useState(0)
const pikAudibleRef=useRef(false)
const videoAudibleRef=useRef(false)
const liveAudibleRef=useRef(false)
// 各路最近一次真实上报的出声态：续播 onset 只认真实上报跃迁。
// 仲裁暂停时我们会乐观把 audibleRef 落假，若 onset 也读它，下一报
// 对方仍在缓冲（waiting）就误判续播、反手暂停刚起播的网盘/音乐，
// 两路 ping-pong 抢所有权——真机表现为视频与网盘缓存播放没互斥。
const videoReportedRef=useRef(false)
const liveReportedRef=useRef(false)
const pikReportedRef=useRef(false)
const musicPlayingRef=useRef(false)
// 各模块最近一次转为出声的时刻：电平仲裁时最后续播者赢。
// 此前只在出声跃迁沿触发互斥，手动暂停再续播若落在轮询间隔内
// （视频/直播 1 秒、网盘 500ms），跃迁被吞、互斥失效叠音。现每轮
// 轮询/状态回调都做电平仲裁：多路同时出声就暂停较早出声的。
const videoAudibleAtRef=useRef(0)
const liveAudibleAtRef=useRef(0)
const pikAudibleAtRef=useRef(0)
// 播放所有权：最后一次起播/续播的模块拥有出声权，电平仲裁只暂停
// 非所有者。此前按出声时刻比大小判胜负，出声时刻只在跃迁沿更新：
// 隐藏常驻层定时器被冻结时暂停上报丢失、出声态与时刻都陈旧，手动
// 续播的模块时刻反而更旧，被仲裁暂停——真机表现为只在起播时互斥、
// 暂停再播放互斥失效。所有权只由起播/续播事件改写，电平上报不翻盘。
const audibleOwnerRef=useRef('')
// 各路最近一次出声上报时刻：隐藏常驻层定时器被宿主冻结时，暂停后
// 的未出声上报可能迟迟不来；上报陈旧后第一报出声按续播 onset
// 处理（见 handleChannelAudibleState），不拿残留出声态判停播。
const videoAudibleReportAtRef=useRef(0)
const liveAudibleReportAtRef=useRef(0)
const pikAudibleReportAtRef=useRef(0)
// 各路起播时刻与是否已真正出声过：起播缓冲期播放器状态是 paused
// （play() 在 onReadyToPlay 才调用），出声上报连续为假，与「对方
// 已暂停」长得一模一样。自动起播让行判读（otherAudibleOrStarting）
// 与原生暂停释放判读都靠它区分缓冲假上报与真暂停。
const videoStartedAtRef=useRef(0)
const liveStartedAtRef=useRef(0)
const pikStartedAtRef=useRef(0)
const videoHeardRef=useRef(false)
const liveHeardRef=useRef(false)
const pikHeardRef=useRef(false)
const musicPlayingAtRef=useRef(0)
// 各路最近一次被 claim 仲裁暂停的时刻（回声宽限）：音乐续播总能暂停
// 其他模块，靠的是 JS 入口同步 claim（点歌/续播 play 前 claim +
// handleMusicPlaybackState 出声跃迁再 claim），不依赖状态判读。视频/
// 直播/网盘原生控制条续播没有 JS 入口，此前只认 onset 跃迁
// （reported 落假或上报陈旧），跃迁被吞时电平仲裁反过来暂停续播者。
// 现同音乐口径：出声电平上报且 owner 不是自己即 claim 赢；仅 claim
// 暂停后 700ms 内的出声上报按暂停回声（waiting/回调滞后）重暂停，
// 防缓冲回声反手抢权 ping-pong，宽限后仍出声必是真续播。
const arbitrationPausedAtRef=useRef({video:0,live:0,pik:0})
// 起播顺序前后台排序：每次 claim 记递增序号，最后起播/续播的模块
// 是前台（唯一可播），其余按起播先后排后台并全部暂停；前台暂停/
// 关闭 release 后前台空缺，音乐不自动续播。scenePhase 只记日志判读信号
// 是在前台、后台还是 PiP 期间到达/丢失，不参与排序本身。
const playbackSeqRef=useRef(0)
const playbackOrderRef=useRef<string[]>([])
const playbackSeqOfRef=useRef<Record<string,number>>({})
const scenePhaseRef=useRef('active')
const channelPausedSinceRef=useRef<Record<string,number>>({})
function mutexSnapshot():string{
const aud=(c:string)=>c==='video'?videoAudibleRef.current:c==='live'?liveAudibleRef.current:c==='pik'?pikAudibleRef.current:musicPlayingRef.current
return '前台='+(audibleOwnerRef.current||'无')+' 顺序='+(playbackOrderRef.current.join('>')||'无')+' 出声=video:'+(aud('video')?'播':'停')+'/live:'+(aud('live')?'播':'停')+'/pik:'+(aud('pik')?'播':'停')+'/music:'+(aud('music')?'播':'停')+' 场景='+scenePhaseRef.current
}
function logMutexState(channel:string,playing:boolean){
pushDiag('[互斥] 状态 模块='+channel+' '+(playing?'播放':'暂停')+' '+mutexSnapshot())
}
// 网盘播放区打开镜像：互斥不再以出声轮询为门槛。真机网盘缓存播放
// 没做到互斥，根因是各路都 gate 在 audibleRef 上：轮询跃迁没及时
// 上抛（隐藏常驻层定时器/状态字符串差异）时，暂停信号根本不发。
// 播放区打开即视为占用，起播/续播无条件暂停对方（暂停已暂停的
// 播放器无副作用），出声轮询只作原生续播的补仲裁与停播判读。
const pikPlayingRef=useRef(false);pikPlayingRef.current=pikPlaying
// 外部音频占用退出自动恢复的标记时刻：这类自动恢复的音乐永远不许
// 反过来暂停其他模块（撞上其他模块在播只暂停自己）。手动起播
// （小唱片/音乐页点播）不带此标记，照常互斥赢。跨模块停播不再
// 自动续播音乐，无恢复意图与确认定时器。
const musicAutoResumePendingAtRef=useRef(0)
const musicHasSongRef=useRef(false)
const keeperReconcileRef=useRef<null|(()=>void)>(null)
function pauseMusicForOther(){
// 无条件发暂停信号：解析中（未出声）也要作废解析，否则解析完成
// 反过来把刚起播的模块暂停。首曲解析中 musicHasSong 可能还没
// 上抛，gate 在它上面会漏作废；无歌时信号无副作用。暂停后不记
// 恢复意图，其他模块停播音乐不自动续播，只能手动恢复。
setMusicPauseSignal((v:number)=>v+1)
}
function pausePikForOther(label:string){
// 无条件发信号：网盘未打开播放区但有缓存完成待播意图（playIntent）时，
// 信号负责清意图，否则缓存完成自动播会暂停刚起播的模块。诊断只在
// 真正在播时记，不刷屏。
const wasPlaying=pikPlayingRef.current
pikAudibleRef.current=false
setPikPauseSignal((v:number)=>v+1)
if(wasPlaying)pushDiag(label)
}
// 待起播 epoch：视频/直播解析中被其他模块 claim 时递增，解析完成
// 凭旧 epoch 一律作废，不反过来暂停已起播的模块。音乐待解析由
// pauseSignal 递增 playSeq 作废，网盘待播意图由 pauseSignal 清除。
const pendingEpochRef=useRef({video:0,live:0})
function otherAudibleOrStarting(channel:string,now:number):boolean{
// 模块级：其他模块已 claim 占位（解析/缓冲/在播）即视为占用，
// 自动起播让行，不等它真正出声才发现撞车。
if(audibleOwnerRef.current&&audibleOwnerRef.current!==channel)return true
if(channel!=='video'&&videoAudibleRef.current)return true
if(channel!=='live'&&liveAudibleRef.current)return true
if(channel!=='pik'&&pikAudibleRef.current)return true
if(channel!=='music'&&musicPlayingRef.current)return true
if(channel!=='video'&&playingRef.current&&!videoHeardRef.current&&now-videoStartedAtRef.current<15000)return true
if(channel!=='live'&&livePlayingRef.current&&!liveHeardRef.current&&now-liveStartedAtRef.current<15000)return true
if(channel!=='pik'&&pikPlayingRef.current&&!pikHeardRef.current&&now-pikStartedAtRef.current<15000)return true
return false
}
// 单一 claim 仲裁入口：owner 只在这里与 releasePlayback 改写（单写），
// 起播/续播/原生续播/外部占用恢复/缓存完成自动播一律走
// 这里，不再各处散写 owner+暂停组合。kind：manual 独占赢（同步
// 暂停其余三路+作废其待起播）；auto/restore 让行——其他模块在播或
// 正在起播时返回 false 不抢权，调用方放弃本次自动起播。claim 同时
// 把音频会话切回独占（保活静音的 mix 类别不残留到主媒体）。
function claimPlayback(channel:string,label:string,kind:'manual'|'auto'|'restore'='manual'):boolean{
if(kind!=='manual'&&otherAudibleOrStarting(channel,Date.now())){
pushDiag('[互斥] 模块='+channel+' 动作=让行 kind='+kind+' owner='+(audibleOwnerRef.current||'无'))
return false
}
const prevOwner=audibleOwnerRef.current
audibleOwnerRef.current=channel
playbackSeqRef.current++;playbackSeqOfRef.current[channel]=playbackSeqRef.current
playbackOrderRef.current=[channel,...playbackOrderRef.current.filter(c=>c!==channel)]
channelPausedSinceRef.current[channel]=0
const claimNow=Date.now()
if(channel!=='video'){pendingEpochRef.current.video++;arbitrationPausedAtRef.current.video=claimNow;pauseVideoPlayback()}
if(channel!=='live'){pendingEpochRef.current.live++;arbitrationPausedAtRef.current.live=claimNow;pauseLivePlayback()}
if(channel!=='pik'){arbitrationPausedAtRef.current.pik=claimNow;pausePikForOther(label)}
if(channel!=='music')pauseMusicForOther()
pushDiag('[互斥] 模块='+channel+' 动作=claim kind='+kind+' seq='+String(playbackSeqOfRef.current[channel])+' 前owner='+(prevOwner||'无')+' '+mutexSnapshot())
void activateVpAudioSession('exclusive')
return true
}
// 四路关闭 release：关掉所有者后 owner 清空，电平仲裁不再拿旧
// 所有权暂停后来起播的模块；关的不是所有者则不动。
function releasePlayback(channel:string){
playbackOrderRef.current=playbackOrderRef.current.filter(c=>c!==channel)
if(audibleOwnerRef.current===channel){
audibleOwnerRef.current=''
pushDiag('[互斥] 模块='+channel+' 动作=release 前台已暂停 '+mutexSnapshot())
// 前台暂停/关闭只释放占位；音乐不自动续播，手动恢复才 claim。
}
}
function handlePikPlaybackState(v:boolean){
const wasPikPlaying=pikPlayingRef.current
pikPlayingRef.current=v;setPikPlaying(v)
if(v){
 // 缓存起播自动跳播放器位置（同直播选频道）：播放器 Section 在网盘
 // List 顶部，挂上后换 List key 重建回顶部；网盘播放/浏览状态有会话
 // 快照与模块级播放器单例，重建重挂不丢播放与层级。已在播时重复
 // 上报（重挂恢复）不重复跳。
if(wasPikPlaying)return
setTimeout(()=>{if(pikPlayingRef.current)setPikListEpoch(x=>x+1)},350)
pikStartedAtRef.current=Date.now();pikHeardRef.current=false
// 不在此重复 claim：play 前已同步 claim（手动独占/自动让行），
// 原生续播走 handlePikAudibleState onset claim。effect 里再 claim
// 会把自动让行后用户手动起播的其他模块反手暂停。
pushDiag('网盘起播，视频/直播已暂停')
}else{
pikAudibleRef.current=false;pikReportedRef.current=false
releasePlayback('pik')
}
}
function nativeResumeClaim(channel:string,label:string):boolean{
// 同音乐口径的原生续播 claim：出声电平即赢，不认跃迁沿。owner
// 已是自己直接放行；claim 暂停回声宽限内重暂停不抢权；宽限外
// 出声必是用户原生续播（或后台/PiP 续播回前台首报），同步 claim
// 暂停其余三路——与音乐 handleMusicPlaybackState 出声必 claim 一致。
if(audibleOwnerRef.current===channel)return true
const pausedAt=(arbitrationPausedAtRef.current as any)[channel]||0
if(Date.now()-pausedAt<3000){
if(channel==='video')pauseVideoPlayback()
else if(channel==='live')pauseLivePlayback()
else pausePikForOther(label)
pushDiag('[互斥] 模块='+channel+' 动作=回声重暂停')
return false
}
return claimPlayback(channel,label)
}
function arbitrateAudible(){
// 电平仲裁同音乐口径：非 owner 出声说明它在 owner claim 之后又
// 续播了（claim 已同步暂停其余路），续播者赢、claim 改写所有权，
// 不再反过来暂停续播者——此前 owner 陈旧时原生续播被仲裁杀掉，
// 是视频/直播/网盘续播互斥不如音乐的根源。回声宽限内由
// nativeResumeClaim 重暂停。owner 空时同理认领出声者。
if(musicPlayingRef.current&&audibleOwnerRef.current!=='music'&&!videoAudibleRef.current&&!liveAudibleRef.current&&!pikAudibleRef.current){
claimPlayback('music','音乐续播，网盘播放已暂停');return
}
if(videoAudibleRef.current&&audibleOwnerRef.current!=='video'){nativeResumeClaim('video','视频续播，网盘播放已暂停');return}
if(liveAudibleRef.current&&audibleOwnerRef.current!=='live'){nativeResumeClaim('live','直播续播，网盘播放已暂停');return}
if(pikAudibleRef.current&&audibleOwnerRef.current!=='pik'){nativeResumeClaim('pik','网盘续播，网盘播放已暂停');return}
if(musicPlayingRef.current&&(videoAudibleRef.current||liveAudibleRef.current||pikAudibleRef.current)&&audibleOwnerRef.current!=='music'){
// 外部占用自动恢复的音乐撞上所有者在播只暂停自己；手动
// 起播已在 handleMusicPlaybackState 把所有权改成 music，不会进这里。
pauseMusicForOther();musicPlayingRef.current=false
}
}
function handleChannelAudibleState(channel:string,audible:boolean){
const isVideo=channel==='video'
const audibleRef=isVideo?videoAudibleRef:liveAudibleRef
const reportedRef=isVideo?videoReportedRef:liveReportedRef
const reportAtRef=isVideo?videoAudibleReportAtRef:liveAudibleReportAtRef
const heardRef=isVideo?videoHeardRef:liveHeardRef
const now=Date.now()
// onset = 续播事件：真实上报此前未出声，或上报已陈旧（隐藏层定时器
// 冻结期间暂停/续播上报全丢，出声态残留 true）。陈旧后第一报出声
// 按续播处理改写所有权并暂停其他模块。onset 不读 audibleRef：仲裁
// 暂停会乐观落假，读它会把缓冲中的 waiting 误判续播反手抢权。
const onset=audible&&(!reportedRef.current||now-reportAtRef.current>2500)
if(audible!==reportedRef.current)logMutexState(channel,audible)
if(onset){if(isVideo)videoAudibleAtRef.current=now;else liveAudibleAtRef.current=now}
audibleRef.current=audible;reportedRef.current=audible;reportAtRef.current=now
if(audible&&audibleOwnerRef.current!==channel){
// 电平 claim（同音乐出声必 claim）：不只认 onset 跃迁，跃迁被
// 轮询间隔/隐藏层冻结吞掉、reported 残留 true 时，续播电平
// 上报照样赢并暂停其余模块；回声宽限防暂停回声反手抢权。
if(!nativeResumeClaim(channel,isVideo?'视频续播，网盘播放已暂停':'直播续播，网盘播放已暂停'))audibleRef.current=false
}
if(audible){heardRef.current=true;channelPausedSinceRef.current[channel]=0;arbitrateAudible()}
// 暂停判读用电平不用跃迁沿：出声态被乐观落假（仲裁暂停动作顺手
// 落假）或跃迁被轮询间隔吞掉时，跃迁沿那一报可能永远不来；每报
// 未出声都判读释放占位。释放只空出前台，音乐不自动续播。
else{
// 原生暂停即释放模块占位。此前 owner 一直挂在已暂停的视频上，
// 后续手动起播/仲裁都拿陈旧所有权判读。未出声过的缓冲期假上报
// 不释放（起播预留）；但连续暂停上报满 2 秒且已过起播宽限仍不
// 释放会让 owner 永久悬空——那种情况按真暂停释放并记日志判读。
if(!channelPausedSinceRef.current[channel])channelPausedSinceRef.current[channel]=now
const startedAt=isVideo?videoStartedAtRef.current:liveStartedAtRef.current
if(heardRef.current||(now-channelPausedSinceRef.current[channel]>=2000&&now-startedAt>=15000))releasePlayback(channel)
}
}
function handlePikAudibleState(v:boolean){
const now=Date.now()
// onset 只认真实上报跃迁（见 videoReportedRef 注释）：仲裁暂停乐观
// 落假后，网盘缓冲 waiting 的下一报不得误判续播反手暂停视频。
const onset=v&&(!pikReportedRef.current||now-pikAudibleReportAtRef.current>2500)
if(v!==pikReportedRef.current)logMutexState('pik',v)
pikAudibleRef.current=v;pikReportedRef.current=v;pikAudibleReportAtRef.current=now
if(onset)pikAudibleAtRef.current=now
if(v&&audibleOwnerRef.current!=='pik'){
// 电平 claim 同视频/直播/音乐口径：原生续播出声即赢暂停其余路。
if(nativeResumeClaim('pik','网盘续播，网盘播放已暂停'))pushDiag('网盘续播，视频/直播已暂停')
else pikAudibleRef.current=false
}
if(v){pikHeardRef.current=true;channelPausedSinceRef.current.pik=0;arbitrateAudible()}
else{if(pikHeardRef.current)releasePlayback('pik')}
}
function handleMusicPlaybackState(st:any){
setMusicFloat(st)
if(!!(st&&st.playing)!==musicPlayingRef.current&&keeperReconcileRef.current)keeperReconcileRef.current()
if(st&&st.playing&&!musicPlayingRef.current)musicPlayingAtRef.current=Date.now()
if(!!(st&&st.playing)!==musicPlayingRef.current)logMutexState('music',!!(st&&st.playing))
musicPlayingRef.current=!!(st&&st.playing)
musicHasSongRef.current=!!st
if(!st){releasePlayback('music')}
if(st&&st.playing){
// 自动恢复（音频占用退出）不许暂停其他模块：
// 判读竞态下对方其实还在播时，只暂停音乐自己，
// 绝不暂停视频抢控制权。手动起播才互斥赢。
const autoResumed=!!(st as any).auto
// 自动标记保留满 10 秒窗口，不在首报就清零：此前清零后
// arbitrateAudible 的让行判读永远不成立，对方随后出声时按
// 时间戳仲裁，自动恢复的音乐出声时刻最新、反手把对方暂停。
// 手动起播才清零（小唱片续播入口也已清零）。
if(autoResumed){if(Date.now()-musicAutoResumePendingAtRef.current>=10000)musicAutoResumePendingAtRef.current=Date.now()}else musicAutoResumePendingAtRef.current=0
if(autoResumed){
if(!claimPlayback('music','音乐续播，网盘播放已暂停','auto')){setMusicPauseSignal((v:number)=>v+1);musicPlayingRef.current=false;pushDiag('音乐自动恢复撞上其他模块在播，已让行暂停音乐')}
}else{
// 视频/直播只暂停停当前画面，不关闭播放区：选集/频道/线路全保留。
claimPlayback('music','音乐起播，网盘播放已暂停')
}
}
}
const audioWatchCancelRef=useRef<null|(()=>void)>(null)
// 其他软件占用音频时视频/直播各自是否需要自动恢复：只在中断前
// 确实在播/缓冲的那一路置真，用户收起/音乐起播/关闭清掉，不擅自播。
const audioResumeRef=useRef(false)
const liveAudioResumeRef=useRef(false)
// 关闭/收起时先置 false 禁 PiP 并卸载播放器视图，等系统收窗后再释放；
// 下次起播恢复 true。只 stop/dispose 立刻退出会留下停播的小窗窗口。
// 视频/直播各一份：收起一路不禁另一路的小窗。
const [pipAllowed,setPipAllowed]=useState(true)
const [livePipAllowed,setLivePipAllowed]=useState(true)
// 视频与直播各独立 AVPlayer：此前共用一个，打开视频就把直播的源
// 顶掉（反之亦然），暂停画面/频道/选集全丢。现起播只暂停对方。
const p=useRef<AVPlayer|null>(null);if(!p.current)p.current=new AVPlayer();const player=p.current
const lp=useRef<AVPlayer|null>(null);if(!lp.current)lp.current=new AVPlayer();const livePlayer=lp.current
function markPlay(file:string,ok:boolean){
try{
 // 能力标记一起清，别让已删源的标记留下来误导后续判断。
const caps=loadCaps()
const c=caps[file]??{}
if(ok)c.playOk=(c.playOk??0)+1;else c.playBad=(c.playBad??0)+1
caps[file]=c;saveCaps(caps)
}catch(e){}
}
function pauseVideoPlayback(){audioResumeRef.current=false;videoAudibleRef.current=false;videoReportedRef.current=false;videoAudibleReportAtRef.current=Date.now();try{player.pause()}catch(e){}}
function pauseLivePlayback(){liveAudioResumeRef.current=false;liveAudibleRef.current=false;liveReportedRef.current=false;liveAudibleReportAtRef.current=Date.now();try{livePlayer.pause()}catch(e){}}
function playPosition():number{
return player.currentTime
}
const pipStatus=useObservable<PIPStatus>()
const livePipStatus=useObservable<PIPStatus>()
// 播放器视图元素只创建一次并跨渲染/切 tab 复用同一元素对象：
// 此前每次渲染都新建 AVPlayerView 元素，切子 tab/模块时宿主按新元素
// 拆掉旧源视图重挂，播放表面随之退出（切 tab 丢失视频进程）。
// 保活小窗早有同款教训（keeperPipView 只创建一次）。pipAllowed 两态
// 各缓存一份，视频/直播各一份独立元素，身份不随页面结构变化。
const videoPlayerViewRef=useRef<any>({})
function videoPlayerView(){
const k=pipAllowed?'on':'off'
if(!videoPlayerViewRef.current[k])videoPlayerViewRef.current[k]=<AVPlayerView key="vpVideoPlayer" player={player} pipStatus={pipStatus} renderingMode="controller" showsPlaybackControls allowsPictureInPicturePlayback={pipAllowed} canStartPictureInPictureAutomaticallyFromInline={pipAllowed} frame={{height:280}}/>
return videoPlayerViewRef.current[k]
}
const livePlayerViewRef=useRef<any>({})
function livePlayerView(){
const k=livePipAllowed?'on':'off'
if(!livePlayerViewRef.current[k])livePlayerViewRef.current[k]=<AVPlayerView key="vpLivePlayer" player={livePlayer} pipStatus={livePipStatus} renderingMode="controller" showsPlaybackControls allowsPictureInPicturePlayback={livePipAllowed} canStartPictureInPictureAutomaticallyFromInline={livePipAllowed} frame={{height:280}}/>
return livePlayerViewRef.current[k]
}
const active=useRef<{source:Source,vodId:string,episodes:Episode[],index:number,title:string,flag?:string}|null>(null),alive=useRef(true),generation=useRef(0)
 // 详情请求的序号：等待期间用户又点了别的源站，先回来的旧结果不能再往界面上盖。
const detailSeq=useRef(0)
 // 取详情任务的序号：被打断的旧任务收尾时不能把新任务的忙碌标记清掉，
 // 否则选集区会误闪「没有返回选集」的红色提示。
const detailTaskSeq=useRef(0)
 // 详情悬挂：加载选集/看选集时切到别的子 tab，详情数据保留但 stage 退回 home；
 // 再回「发现」时恢复详情（加载中也恢复），而不是回退结果页且剧名灰置点不了。
const detailSuspendedRef=useRef(false)
const [historyList,setHistoryList]=useState<HistoryEntry[]>(bootSnapRef.current.history)
 // 搜索历史：去重、最近在前、上限 20；点词填入并直接全源搜索。
const [searchHist,setSearchHist]=useState<string[]>(bootSnapRef.current.searchHist)
function recordSearchHist(key:string){
const k=key.trim();if(!k)return
const next=[k,...searchHist.filter(x=>x!==k)].slice(0,20)
Storage.set('vpSearchHistory',next);setSearchHist(next)
}
 // 追剧收藏：Storage 持久化，最新收藏在前。
const [followList,setFollowList]=useState<FollowEntry[]>(bootSnapRef.current.follow)
 // 追剧筛选（按剧名/源名包含）：收藏多了也能一眼找到。
const [followFilter,setFollowFilter]=useState('')
const [followLimit,setFollowLimit]=useState(60) // 追剧窗口：几百部收藏不一次挂几百行封面
 // ref 镜像：进度落盘每 5 秒只写 Storage 不 setState，靠 ref 保证后续收藏/取消不拿旧表覆盖进度。
const followRef=useRef<FollowEntry[]>(bootSnapRef.current.follow)
function saveFollow(next:FollowEntry[]){followRef.current=next;Storage.set('vpFollow',next);setFollowList(next)}
 // 追剧打开时定位到的集（线路+集名）：选集区高亮标记，换剧/换源后失效靠 file+vodId 对照。
const [followMark,setFollowMark]=useState<{file:string,vodId:string,flag:string,epName:string}|null>(null)
 // 播放进度同步进追剧条目：记源、线路 flag、线路内序号、集名与位置；没收藏的剧不建条目。
function syncFollowProgress(commit=true){
const a=active.current;if(!a||!a.vodId)return
const cur=followRef.current
const idx=cur.findIndex(f=>f.sourceFile===a.source.file&&f.vodId===String(a.vodId))
if(idx<0)return
const ep=a.episodes[a.index];if(!ep)return
const flag=a.flag??ep.flag
const lineIndex=a.episodes.filter(e=>e.flag===flag).indexOf(ep)
const next=cur.slice()
next[idx]={...cur[idx],title:a.title||cur[idx].title,sourceName:a.source.name,
epIndex:a.index,epName:ep.name,flag,lineIndex:lineIndex>=0?lineIndex:undefined,
seconds:playPosition(),updatedAt:Date.now()}
followRef.current=next;Storage.set('vpFollow',next)
if(commit)setFollowList(next)
}
const resume=historyList[0]??null
function loadHistory():HistoryEntry[]{return thaw(Storage.get<HistoryEntry[]>('history')??[])}
function writeHistory(entry:HistoryEntry,commit=true){
// 去重认 sourceFile+vodId：不同源同 vodId 是两部剧，只按 vodId
// 去重会把另一源的历史顶掉、续播串到错源。
const all=loadHistory().filter(h=>!(h.vodId===entry.vodId&&(h.sourceFile||'')===(entry.sourceFile||'')))
all.unshift(entry)
Storage.set('history',all.slice(0,20))
  // commit=false 用于每秒的进度落盘：只写 Storage，不触发 setState。
if(commit)setHistoryList(thaw(Storage.get<HistoryEntry[]>('history')??[]))
}
 // 忙碌按阶段+模块分域：直播 livePlay/liveLib 与视频 play/lib 独立，
 // 一边解析/导入不锁死另一边按钮、任务不被同键静默丢弃。ref 持有真值。
function mark(key:BusyKey,value:boolean){busyRef.current={...busyRef.current,[key]:value};setBusy(busyRef.current)}
 // 原始异常（带容器绝对路径的 FileNotFoundError 等）不直接上屏：用户看不懂，
 // 还像播放成功后冒出的报错。诊断日志保留原文，界面只给能行动的一句。
function friendlyErr(msg:string):string{
if(/FileNotFoundError|No such file or directory/i.test(msg))return '源文件不存在（可能已被删除或目录迁移未完成），请到源库确认后重试'
return msg
}
// 任务起源 scope：被拒提示与错误提醒落回发起子 tab，不串当前页。
function taskNoticeScope(keys:BusyKey[]):string{
if(keys.includes('data'))return 'settings:version'
if(keys.includes('music'))return 'music'
if(keys.includes('pik'))return 'pikpak:'+pikSubRef.current
if(keys.includes('liveLib'))return 'live:source'
if(keys.includes('lib'))return 'home:mine'
if(keys.includes('browse')||keys.includes('result'))return 'home:search'
return currentNoticeScope()
}
async function task(key:BusyKey|BusyKey[],fn:()=>Promise<void>,noticeScope?:string){
let keys=Array.isArray(key)?key.slice():[key]
// browse/result 同域：都写结果列表与内容态，并发会互相覆盖。
if(keys.includes('browse')||keys.includes('result')){
if(!keys.includes('browse'))keys.push('browse')
if(!keys.includes('result'))keys.push('result')
}
if(keys.some(k=>busyRef.current[k])){
// 被拒必须可见：此前静默 return，用户点了没反应以为按钮坏了。
// 播放/直播/详情是自动续播与内部跳转也会走的路，被拒不弹提醒防刷屏。
pushDiag('任务被拒（同域任务进行中）：'+keys.join('+'))
if(!keys.includes('play')&&!keys.includes('livePlay')&&!keys.includes('detail'))
setNotice('正在处理中，请稍候再试',noticeScope||taskNoticeScope(keys))
return false
}
keys.forEach(k=>mark(k,true))
try{await fn()}catch(e){
if(alive.current){
pushDiag('错误：'+String(e))
    // 报错要出现在起源处：播放错误在播放器下、详情错误在选集区、其余按起源 scope。
const msg=String((e as any)?.message??e)
if(keys.includes('play'))setPlayErr(friendlyErr(msg))
else if(keys.includes('livePlay'))setLiveErr(friendlyErr(msg))
else if(keys.includes('detail'))setDetailErr(friendlyErr(msg))
else setNotice(msg,noticeScope||taskNoticeScope(keys))
}
}finally{if(alive.current)keys.forEach(k=>mark(k,false))}
return true
}
 // 取详情可以被「点别的源站」直接打断：真机日志里，一部剧合并出的那批源站前两个各等满 30 秒，
 // 期间所有源站按钮都是灰的 —— 只能干等。这里不再排队，点谁就作废前一个（detailSeq 兜住
 // 迟到的结果与报错），并把忙碌标记直接转给新的这次。
const detailTagSeqRef=useRef(0)
async function taskDetail(fn:()=>Promise<void>){
detailSeq.current++
// 改点别的剧/源站：按序号作废仍在桥队列里排队的旧详情 job，
// 新序号的 job 不被旧取消误伤，迟到入队的旧序号被桥直接拒收。
detailTagSeqRef.current=nextDetailTagSeq()
try{cancelHostJobs('detail',detailTagSeqRef.current-1)}catch(e){}
const my=++detailTaskSeq.current
mark('detail',true)
try{await fn()}catch(e){if(alive.current&&my===detailTaskSeq.current){pushDiag('错误：'+String(e));setDetailErr(friendlyErr(String((e as any)?.message??e)))}}finally{if(alive.current&&my===detailTaskSeq.current)mark('detail',false)}
}
 // 最近一次 Python 日志：详情返回空时把里面的 [diag] 原因带进错误提示，
 // 用户不用翻诊断日志就知道是网络失败还是选择器没命中。
let lastPyLog=''
 // Python 日志不再上屏（诊断日志只留几条关键行），但留着原文供 pushDiag 里的 [diag] 提取用。
function applyLogs(text:string){if(!text)return;lastPyLog=text}
function diagHint(prefix:string):string{
const line=lastPyLog.split('\n').filter(l=>l.indexOf('[diag] '+prefix)>=0).pop()
if(!line)return ''
return '（'+line.replace('[diag] ','').slice(0,120)+'）'
}
useEffect(()=>{
void (async()=>{
   // 先迁旧目录（Documents 旧名 → VPlayer），再读历史日志，
   // 否则新目录先被日志占住、旧目录的源就迁不过来了。
const migReport=await migrateLegacyAppDir()
   // 先把历史日志读回来，后面每行都往它后面追加（不读就写会把上次的记录覆盖掉）。
await bootLog()
if(migReport)pushDiag(migReport)
void loadLive()
if(boot){
noticeDiscover('已恢复 '+hhmm(boot.at)+' 的全源结果（'+String(boot.items.length)+' 部），在「结果」段；再搜同一个关键词会直接复用')
pushDiag('启动：恢复 '+String(boot.items.length)+' 部全源结果（关键词「'+bootKey+'」，'+hhmm(boot.at)+' 那次搜索，10 分钟内有效）')
}
try{
const last=Storage.get<{s?:string,t?:number}>('lastStage')
if(last&&last.s&&last.s!=='idle'){
const age=last.t?Math.max(0,Math.round((Date.now()-last.t)/1000)):0
pushDiag('上次运行在「'+String(last.s)+'」中断（'+(age?String(age)+' 秒前':'未知时间')+'）：如果那次是闪退，死点就在这里')
}
}catch(e){}
crumb('启动自检')
try{
const {fallback}=await initSourceDir()
purgeLegacyArchiveKeys()
if(fallback)pushDiag('Documents 目录不可用，源文件仍落在脚本目录（覆盖安装会丢）')
const stored=thaw(Storage.get<Source[]>('sources')??[]).filter(s=>s&&s.file)
let users=stored.filter(s=>s.file!==bi.file)
if(!users.length){
const idx=await readIndex()
if(idx.length){
users=idx
pushDiag('已按持久目录清单恢复 '+String(idx.length)+' 个源条目')
}
}
const lost=dirMigrationIncomplete?[]:await findMissing(users) // 迁移未完时源还在旧目录，不能当缺失剔除
const lostFiles=new Set(lost.map(l=>l.file))
let valid=users.filter(s=>!lostFiles.has(s.file))
    // 一次性清理旧版本留下的站源模块（module_<id>.json）：本版不再接入模块，
    // 条目移出源库、文件删掉（deleteSourceFiles 留墓碑，孤儿登记不会再加回来）。
    // 目录里有、清单里没有的同形态文件一并清，免得被孤儿登记当普通源收录。
{
const isLegacyModuleFile=(f:string)=>/^module_[a-zA-Z0-9._-]+\.json$/.test(f)
const legacyFiles=new Set(valid.filter(s=>isLegacyModuleFile(s.file)).map(s=>s.file))
try{
const raw:any=await FileManager.readDirectory(srcDirNow())
for(const n of (Array.isArray(raw)?raw:[])){
const name=String(typeof n==='string'?n:(n&&n.name)||'')
if(name&&isLegacyModuleFile(name))legacyFiles.add(name)
}
}catch(e){}
if(legacyFiles.size){
valid=valid.filter(s=>!legacyFiles.has(s.file))
if(!dirMigrationIncomplete)await deleteSourceFiles([...legacyFiles])
pushDiag('启动清理：移除 '+String(legacyFiles.size)+' 个旧版本站源模块条目/文件（本版不再接入模块）')
}
}
    // 清单已被孤儿登记撑大（同名重导入的旧文件被当新源加回）：误登记条目移出、
    // 同名组保留最新一份，孤儿文件一并删掉，源库回到真实数量。
if(!dirMigrationIncomplete){
const prunedIndex=pruneInflatedIndex(valid)
if(prunedIndex.drop.length){
valid=prunedIndex.keep
await deleteSourceFiles(prunedIndex.drop.map(d=>d.file))
pushDiag('启动清理：移出 '+String(prunedIndex.drop.length)+' 个孤儿/同名旧版源，源库回到 '+String(valid.length)+' 个')
}
}
    // 目录里有、清单里没有的手动源文件补登记；旧版本孤儿不登记并清理。
const orphanPlan=dirMigrationIncomplete?{adopted:[] as Source[],pruned:0}:await adoptOrphans(valid)
if(orphanPlan.adopted.length){
valid=valid.concat(orphanPlan.adopted)
pushDiag('源目录里有 '+String(orphanPlan.adopted.length)+' 个未登记的源文件，已加回源库')
}
if(orphanPlan.pruned)pushDiag('启动清理：删掉 '+String(orphanPlan.pruned)+' 个未登记的孤儿旧文件（同名重导入的旧版本，不登记回源库）')
    // 示例源删过就不再塞回列表：用户明确删掉的东西不该每次启动都复活。
const head=demoGone()?[]:[bi]
Storage.set('sources',[...head,...valid])
setSources([...head,...thaw(valid)])
if(demoGone()){
     // 当前源/详情源若还指着已删除示例源，自动切到第一个可用源；
     // 追剧/历史/续播里引用它的条目一并清理，之后任何路径都调不到它。
const first=valid[0]
if(first){setSource(prev=>prev.file===bi.file?first:prev);setDetailSource(prev=>prev.file===bi.file?first:prev)}
  // 示例源删除即禁止调用：追剧/历史/续播引用一并清理，详情源也切走。
const cleaned=purgeDeletedDemoRefs()
pushDiag('示例源已删除：禁止调用'+(first?'，当前源已切到「'+first.name+'」':'，源库暂无可用源')
+(cleaned.follow||cleaned.history?'；已清理引用它的追剧 '+String(cleaned.follow)+' 条、历史 '+String(cleaned.history)+' 条':''))
if(cleaned.follow)noticeMine('示例源已删除，引用它的 '+String(cleaned.follow)+' 条追剧已清理，可重新搜索收藏')
}
if(lost.length){
noticeMine('有 '+String(lost.length)+' 个源文件找不到，已从源库移除，请重新导入')
pushDiag('源文件缺失：'+String(lost.length)+' 个，已移除条目')
}
if(dirMigrationIncomplete)noticeMine('目录迁移未完成：源清单已保留、未做缺失清理，旧目录文件还在；完全退出脚本重开会重试迁移')
if(!dirMigrationIncomplete)await writeIndex()
    // 同一个源文件在清单里出现多条（改过名字的重复导入）：搜索端已经按文件去重，
    // 这里把清单本身也收一遍 —— 否则源库页一次列几百行、每行都是同一份源。
    // 文件相同 = 内容相同，删掉多余条目是安全的；留第一条（含它的名字与能力标记）。
const seenFile=new Set<string>()
const kept:Source[]=[]
for(const s of valid){
if(s.file){
if(seenFile.has(s.file))continue
seenFile.add(s.file)
}
kept.push(s)
}
if(kept.length<valid.length){
const removed=valid.length-kept.length
valid=kept
Storage.set('sources',[...head,...valid]);setSources([...head,...thaw(valid)])
pushDiag('启动清理：合并 '+String(removed)+' 个同文件重复源（同一份源被重复导入）')
if(!dirMigrationIncomplete)await writeIndex()
}
    // 历史重复导入留下的同名条目：只对「同名多条」的小组读指纹，内容完全相同才合并。
const groups=new Map<string,Source[]>()
for(const s of valid){
const k=normName(s.name)
if(!k)continue
const g=groups.get(k)
if(g)g.push(s);else groups.set(k,[s])
}
const dupGroups=[...groups.values()].filter(g=>g.length>1)
if(dupGroups.length&&!dirMigrationIncomplete){ // 迁移未完时读不到正文，空指纹会误合并同名源
try{
const readOf=async(file:string)=>{try{return await FileManager.readAsString(Path.join(srcDirNow(),file))}catch(e){return ''}}
let removed=0
for(const g of dupGroups){
const {drop}=await dedupeExisting(g,readOf)
if(!drop.length)continue
const ids=new Set(drop.map(d=>d.file))
const now=thaw(Storage.get<Source[]>('sources')??[]).filter(x=>!ids.has(x.file)&&!demoBlockedFile(x.file))
Storage.set('sources',now);setSources(demoGone()?now:[bi,...now.filter(x=>x.file!==bi.file)])
removed+=drop.length
}
if(removed){pushDiag('启动清理：合并 '+String(removed)+' 个重复导入的同名源');await writeIndex()}
}catch(e){}
}
try{
const capsNow=loadCaps()
const capsVer=String(Storage.get<string>('capsVer')??'')
if(capsVer!==VER){
let cleared=0,keptBad=0
for(const k of Object.keys(capsNow)){
const c=capsNow[k]
if(!c||c.searchable!==false)continue
if(c.why==='syntax'||c.why==='detail'){keptBad++;continue}
delete capsNow[k];cleared++
}
saveCaps(capsNow);Storage.set('capsVer',VER)
if(cleared)pushDiag('升级迁移：清掉 '+String(cleared)+' 个旧版本留下的「不可搜」标记（多为上一版桥串 payload 的误判），下次搜索重新探测；'
+String(keptBad)+' 个语法错误 / 站点不支持搜索的源保留标记（源库展开「全部源」后点「坏源」可删）')
}
     // 整库自愈仍然保留：八成以上同时不可搜只可能是外部原因。
const off=Object.keys(capsNow).filter(k=>capsNow[k]?.searchable===false).length
if(valid.length>=10&&off>=Math.ceil(valid.length*0.8)){
saveCaps({})
pushDiag('已自动重置 '+String(off)+'/'+String(valid.length)+' 个「不可搜」标记：整库大比例失败不会是源本身的问题（桥或网络整轮异常），下一轮重新探测')
}
}catch(e){}
}catch(e){pushDiag('启动校验源文件失败：'+String(e))}
})()
},[])
 // ===== CMS 混合通道：.json CMS 源优先前端运行器（原生 fetch），
 // 网络层失败回退 Python _CmsSpider；业务错误不回退。Python 源不变。
const loadCmsMeta=async(s:Source):Promise<CmsMeta|null>=>{
if(!/\.json$/i.test(s.file))return null
// 缓存命中直接返回不再读全文比对：源文件变更只经导入/删除/还原，
// 那三处已清缓存（saveSources 清全表、purgeSource 删单条）。
const cached=cmsMetaCache.current.get(s.file)
if(cached)return cached.meta
let body=''
try{body=String((await FileManager.readAsString(Path.join(srcDirNow(),s.file)))??'')}catch(e){return null}
const meta=cmsMetaFromBody(body,s.name)
cmsMetaCache.current.set(s.file,{body,meta})
return meta
}
const cmsFetchFn=async(url:string,headers:Record<string,string>,timeoutMs:number)=>{
const r=await nativeFetchRaw({url,method:'GET',headers,body:null,timeoutMs})
if(!r)throw new Error('原生 fetch 不可用')
return {status:r.status,text:r.bodyText,url:r.url}
}
 // 所有 Python 调用都经这里：日志一定被消费，call 的返回结构不外泄到界面层。
async function req(s:Source,operation:string,args:any[]=[]):Promise<any>{
  // 示例源已删除就禁止调用：任何路径（当前源残留/追剧/历史/换源）走到这里
  // 都静默返回空结果，不抛「示例源已删除」上屏。空形状与 CMS 结果一致，
  // 调用方按无内容处理即可。
if(demoBlocked(s)){
diagDemoBlocked('req '+operation)
if(operation==='play')return {url:''}
if(operation==='detail')return {list:[]}
return {class:[],list:[],pagecount:0}
}
if(nativeFetchAvailable()){
const meta=await loadCmsMeta(s)
if(meta){
try{
return await cmsRequest(meta,operation,args,cmsFetchFn,operation==='detail'?{...httpHeaders(),timeoutMs:6000}:httpHeaders())
}catch(e:any){
if(!isCmsFallback(e))throw e
pushDiag('CMS 源「'+s.name+'」原生通道失败，回退 Python 通道：'+String(e?.message??e).slice(0,100))
}
}
}
await syncVaultToRun()
try{if(!(await FileManager.exists(Path.join(runDirNow(),s.file))))await syncVaultToRun(true)}catch(e){}
if(s.file===bi.file){
try{
const dst=Path.join(runDirNow(),bi.file)
if(!(await FileManager.exists(dst))){
const body=await FileManager.readAsString(Path.join(legacyRunDir(),bi.file)).catch(()=>'')
||await FileManager.readAsString(Path.join(srcDirNow(),bi.file)).catch(()=>'')
if(body)await FileManager.writeAsString(dst,body)
}
}catch(e){}
}
const r=await call(s,operation,args,operation==='detail'?detailTagSeqRef.current:0);applyLogs(r.logs)
  // Scripting 的 Python 桥返回的对象可能被冻结（readonly），
  // 后续对嵌套结构赋值会抛「Attempted to assign to readonly property」。
  // 深拷贝成普通 JS 对象再返回。
try{return JSON.parse(JSON.stringify(r.data))}catch(e){return r.data}
}
function go(next:Stage){setHistory([...history,stage]);setStage(next)}
function back(){
if(!history.length)return
setStage(history[history.length-1]);setHistory(history.slice(0,-1))
  // 退回列表时退出「选集焦点」：下次进详情要重新看到剧名/简介与源站列表，
  // 而不是停在上次的选集位置、也没有返回入口。
setEpFocus(false);setDetailErr('');setSwOpen(false);setDetail(null);detailSuspendedRef.current=false;resumeSearch()
}
function save(commit=true){
const a=active.current;if(!a)return
  // 历史的 vodId 必须是剧集 ID（series_id），不是单集 vid；否则续播时调详情接口会 404。
const entry:HistoryEntry={vodId:String(a.vodId??''),title:a.title,sourceName:a.source.name,sourceFile:a.source.file,epIndex:a.index,epName:a.episodes[a.index]?.name??'',seconds:playPosition(),updatedAt:Date.now()}
  // 只落普通字段：source 对象来自状态/Storage，可能被 Scripting 冻结，不能再塞回 Storage。
Storage.set('resume',{sourceFile:a.source.file,sourceName:a.source.name,vodId:a.vodId,index:a.index,seconds:playPosition()})
writeHistory(entry,commit)
syncFollowProgress(commit)
}
function clearList(){detailSuspendedRef.current=false;putItems([]);setCategories([]);setDetail(null);setEpisodes([]);setPage(1);setPageCount(1);setMode(null)}
// 彻底删除一个源：存档文件（及旧版本留在脚本容器里的副本）、源库清单、_index.json、能力标记、
// 指向它的续播与历史，全部清掉。
// 和以前的「移除」不同：以前只从清单里划掉，文件还在，重启后被孤儿登记
// 一加回来就又冒出来，用户以为删了其实没删。
async function purgeSource(s:Source){
const targets=[Path.join(srcDirNow(),s.file),Path.join(runDirNow(),s.file),Path.join(legacyRunDir(),s.file)]
let gone=0,failed=0
for(const p of targets){
if(!p)continue
try{
   // 先判存在：本来就没这份文件不算失败（旧副本可能早已清掉）。
if(await FileManager.exists(p)){await FileManager.remove(p);gone++}
}catch(e){failed++}
}
const all=thaw(Storage.get<Source[]>('sources')??[]).filter(x=>x.file!==s.file)
 // 示例源：写标记，否则下次启动 initSourceDir 又把它拷回来 ——「删不掉」就是这么来的。
if(s.file===bi.file){try{Storage.set('demoGone',true)}catch(e){}}
const head=demoGone()?[]:[bi]
Storage.set('sources',[...head,...all]);setSources([...head,...thaw(all)])
const caps=loadCaps()
if(caps[s.file]){delete caps[s.file];saveCaps(caps)}
try{
const tomb=thaw(Storage.get<string[]>('srcDeleted')??[]).filter(x=>x!==s.file)
tomb.push(s.file)
Storage.set('srcDeleted',tomb.slice(-300))
}catch(e){}
try{
const r=Storage.get<any>('resume')
if(r&&String(r.sourceFile??'')===s.file)Storage.remove('resume')
const h=thaw(Storage.get<HistoryEntry[]>('history')??[])
const kept=h.filter(x=>x.sourceFile!==s.file)
if(kept.length!==h.length){Storage.set('history',kept);setHistoryList(kept)}
}catch(e){}
await writeIndex()
vaultDirty=true;cmsMetaCache.current.delete(s.file)
if(s.file===bi.file){
const cleaned=purgeDeletedDemoRefs()
if(cleaned.follow)noticeMine('示例源已删除，引用它的 '+String(cleaned.follow)+' 条追剧已清理，可重新搜索收藏')
if(detailSource.file===bi.file)setDetailSource(all[0]||bi)
pushDiag('示例源已删除：禁止调用'+(cleaned.follow||cleaned.history?'；已清理引用它的追剧 '+String(cleaned.follow)+' 条、历史 '+String(cleaned.history)+' 条':''))
}
if(source.file===s.file){
  // 删的就是当前源：示例源被删后不能把 source 还指着它（文件已经没了），
  // 有其它源就切第一个，一个都不剩才回落到示例源常量（只用于占位，req 入口会拦截）。
setSource(s.file===bi.file?(all[0]||bi):bi);setHistory([]);setStage('home');clearList()
}
pushDiag('已彻底删除源 '+s.name+'：删掉 '+String(gone)+' 份文件'+(failed?'（'+String(failed)+' 份删除失败）':'')+'，清单/索引一起清理'
+(s.file===bi.file?'；示例源删掉后不会再自动恢复，需要时重新导入即可':''))
noticeMine('已删除源 '+s.name)
}
// 一键全删：源库被订阅灌到几百个之后，逐个点「删除」不现实。
// 与 purgeSource 的差别只在批量：文件仍逐个删（这是必须一次一个的部分），
// 但清单 / 索引 / 能力标记 / 续播 / 历史一次清掉——否则几百个源
// 要写几百次 Storage，慢到用户以为卡死。内置示例源不动。
async function purgeAllSources(){
const list=thaw(Storage.get<Source[]>('sources')??[]).filter(s=>s&&s.file&&s.file!==bi.file)
if(!list.length)return
let gone=0,failed=0
 // 几百个源逐个删文件要几秒，给个进度条，否则用户以为点空了。
showTaskProgress('lib',0);showTaskProgress('lib',undefined,'清理 0/'+String(list.length)+' 个源…')
for(let i=0;i<list.length;i++){
const s=list[i]
for(const p of [Path.join(srcDirNow(),s.file),Path.join(runDirNow(),s.file),Path.join(legacyRunDir(),s.file)]){
if(!p)continue
try{
if(await FileManager.exists(p)){await FileManager.remove(p);gone++}
}catch(e){failed++}
}
if(i%10===0||i===list.length-1){
showTaskProgress('lib',Math.round(((i+1)/list.length)*100))
showTaskProgress('lib',undefined,'清理 '+String(i+1)+'/'+String(list.length)+' 个源…')
}
}
Storage.set('sources',[])
saveCaps({})
try{Storage.remove('resume')}catch(e){}
try{Storage.set('history',[])}catch(e){}
setHistoryList([])
try{
const tomb=thaw(Storage.get<string[]>('srcDeleted')??[])
const have=new Set(tomb)
for(const s of list)if(!have.has(s.file))tomb.push(s.file)
Storage.set('srcDeleted',tomb.slice(-300))
}catch(e){}
setSources(demoGone()?[]:[bi]);setSource(bi);setHistory([]);setStage('home');clearList()
await writeIndex()
showTaskProgress('lib',100);showTaskProgress('lib',undefined,'已清空源库')
clearTaskProgressLater('lib')
pushDiag('已清空源库：'+String(list.length)+' 个源，删掉 '+String(gone)+' 份文件'+(failed?'（'+String(failed)+' 份删除失败）':'')+'，清单/索引/历史一起清理')
noticeMine('已清空源库：删掉 '+String(list.length)+' 个源')
}
// 「清理重复源」：源库里同一份源被复制成十几份、名字却各不相同 —— 全源搜索已经能
// 靠内容判重做到「同一份内容只搜一次」，但源库列表里那十几条还在：用户既看不出
// 哪几条是副本，也删不干净（逐条点「删除」要删十几次）。这里按内容 crc32 分组，
// 每组留第一条，其余连文件、能力标记一起清掉。删除是破坏性操作，入口带确认弹窗。
// 按内容判重：读正文 → fingerprint（去空白后的 djb2 + 长度）。
// 为什么在前端做：早先为了算 crc 先起了一次 Python（fingerprints 操作），
// 那次调用留在进程环境里的 payload 被紧接着 Shell 里的 python 继承，
// 于是后面每个批次拿回来的全是「指纹结果」——没有 results，0.0 秒整批全败。
// 读盘本来就在前端能力范围内，不必绕 Python。
// 读不到正文的源原样保留：宁可多搜一次，也不能把源吞掉。
async function contentDedupe(list:Source[],onProgress?:(done:number,total:number)=>void):Promise<{keep:Source[],drop:Source[],fpTotal:number,sample:string,unreadable:number}>{
const keep:Source[]=[]
const drop:Source[]=[]
const seen=new Map<string,Source>()
let fpTotal=0,unreadable=0,sample=''
const SIZE=24
for(let b=0;b<list.length;b+=SIZE){
const slice=list.slice(b,b+SIZE)
const bodies=await Promise.all(slice.map(async s=>{
try{return String((await FileManager.readAsString(Path.join(srcDirNow(),s.file)))??'')}catch(e){return ''}
}))
for(let i=0;i<slice.length;i++){
const body=bodies[i]
if(!body){keep.push(slice[i]);unreadable++;continue}
const fp=fingerprint(body)
const first=seen.get(fp)
if(first){
drop.push(slice[i])
if(!sample)sample=baseNameOf(slice[i].file)+' = '+baseNameOf(first.file)
continue
}
seen.set(fp,slice[i]);fpTotal++;keep.push(slice[i])
}
if(onProgress)onProgress(Math.min(b+SIZE,list.length),list.length)
}
return {keep,drop,fpTotal,sample,unreadable}
}
// 「清理重复源」：源库里同一份源被复制成十几份、名字却各不相同 —— 全源搜索已经
// 靠内容判重做到「同一份内容只搜一次」，但列表里那十几条还在：用户既看不出哪几条
// 是副本，也删不干净。这里按内容分组，每组留第一条，其余连文件、能力标记
// 一起清掉。删除是破坏性操作，入口带确认弹窗。
async function purgeDupSources(){
const list=thaw(Storage.get<Source[]>('sources')??[]).filter(s=>s&&s.file&&s.file!==bi.file)
if(list.length<2){pushDiag('清理重复源：用户源不到 2 条，没什么可清');noticeMine('去重：用户源不到 2 条，没什么可清');return}
crumb('清理重复源（比对 '+String(list.length)+' 个）')
showTaskProgress('lib',0);showTaskProgress('lib',undefined,'比对 0/'+String(list.length)+' 个源…')
const {keep,drop}=await contentDedupe(list,(d,t)=>{
showTaskProgress('lib',Math.round((d/t)*100))
showTaskProgress('lib',undefined,'比对 '+String(d)+'/'+String(t)+' 个源…')
})
if(!drop.length){
clearTaskProgress('lib')
pushDiag('清理重复源：'+String(list.length)+' 个用户源内容各不相同，没有可清的')
noticeMine('去重完成：'+String(list.length)+' 个源内容各不相同，没有重复副本')
return
}
const capsAll=loadCaps()
let gone=0,failed=0
for(let i=0;i<drop.length;i++){
const s=drop[i]
for(const p of [Path.join(srcDirNow(),s.file),Path.join(runDirNow(),s.file),Path.join(legacyRunDir(),s.file)]){
if(!p)continue
try{if(await FileManager.exists(p)){await FileManager.remove(p);gone++}}catch(e){failed++}
}
if(capsAll[s.file])delete capsAll[s.file]
showTaskProgress('lib',Math.round(((i+1)/drop.length)*100))
showTaskProgress('lib',undefined,'清理 '+String(i+1)+'/'+String(drop.length)+' 个重复源…')
}
saveCaps(capsAll)
const ids=new Set(drop.map(s=>s.file))
const rest=thaw(Storage.get<Source[]>('sources')??[]).filter(x=>!ids.has(x.file)&&!demoBlockedFile(x.file))
Storage.set('sources',rest);setSources([...rest])
 // 删掉的正好是当前在用的源：切到留下的第一条，别让界面还指着已删文件。
if(ids.has(source.file)){
const nxt=keep[0]??bi
setSource(nxt);setHistory([]);setStage('home');clearList()
}
try{
const tomb=thaw(Storage.get<string[]>('srcDeleted')??[]).filter(x=>!ids.has(x))
tomb.push(...drop.map(s=>s.file))
Storage.set('srcDeleted',tomb.slice(-300))
}catch(e){}
await writeIndex()
showTaskProgress('lib',100);showTaskProgress('lib',undefined,'已清理 '+String(drop.length)+' 个重复源')
clearTaskProgressLater('lib')
pushDiag('清理重复源：'+String(list.length)+' 个用户源 → '+String(keep.length)+' 份不同内容，删掉 '
+String(drop.length)+' 个副本（'+String(gone)+' 份文件'+(failed?'，'+String(failed)+' 份删除失败':'')+'）')
noticeMine('去重完成：删掉 '+String(drop.length)+' 个重复副本，保留 '+String(keep.length)+' 个源')
  // 保活释放在 crossSearch 的 finally 里统一做（含早退/异常）。
crumbDone()
}
// 「清理坏源」：编译不过的源（why=syntax，例如那 12 份全角冒号的副本）重试一百次
// 还是同一个错，留着只会让源库多挂十几行「（不可搜）」、每轮还要占失败名额。
// 一键连文件删掉 —— 与清理重复共用同一套删除流程（存档目录 + 旧副本 + 墓碑）。
async function purgeBadSources(){
const capsAll=loadCaps()
const all=thaw(Storage.get<Source[]>('sources')??[]).filter(s=>s&&s.file&&s.file!==bi.file)
const bad=all.filter(s=>capsAll[s.file]?.why==='syntax')
if(!bad.length){
pushDiag('清理坏源：没有「编译不过」的源可清（站点不支持搜索的源不算——它们能跑，只是搜不了）')
noticeMine('没有编译不过的源可清')
return
}
crumb('清理坏源')
const ids=new Set(bad.map(s=>s.file))
let gone=0,failed=0
for(let i=0;i<bad.length;i++){
const s=bad[i]
for(const p of [Path.join(srcDirNow(),s.file),Path.join(runDirNow(),s.file),Path.join(legacyRunDir(),s.file)]){
if(!p)continue
try{if(await FileManager.exists(p)){await FileManager.remove(p);gone++}}catch(e){failed++}
}
delete capsAll[s.file]
showTaskProgress('lib',Math.round(((i+1)/bad.length)*100))
showTaskProgress('lib',undefined,'清理坏源 '+String(i+1)+'/'+String(bad.length)+'…')
}
saveCaps(capsAll)
const rest=thaw(Storage.get<Source[]>('sources')??[]).filter(x=>!ids.has(x.file)&&!demoBlockedFile(x.file))
Storage.set('sources',rest);setSources([...rest])
if(ids.has(source.file)){
const nxt=rest.filter(x=>x.file!==bi.file)[0]??bi
setSource(nxt);setHistory([]);setStage('home');clearList()
}
try{
const tomb=thaw(Storage.get<string[]>('srcDeleted')??[]).filter(x=>!ids.has(x))
tomb.push(...bad.map(s=>s.file))
Storage.set('srcDeleted',tomb.slice(-300))
}catch(e){}
await writeIndex()
clearTaskProgress('lib')
pushDiag('清理坏源：删掉 '+String(bad.length)+' 个编译不过的源（'+String(gone)+' 份文件'
+(failed?'，'+String(failed)+' 份删除失败':'')+'）。它们是同一个语法错误的副本，重搜也不会好')
noticeMine('已清理 '+String(bad.length)+' 个编译不过的源')
crumbDone()
}
 // 读取/写入源能力标记。标记按网络路线分开存：有些源直连才通、走代理全灭，
 // 反之亦然；共用一份标记会让源在一种路线下被判死后，换路线也永远不再被调用。
 // 外部 TUN 代理开关脚本感知不到，所以负面标记再加 3 天过期重探兜底。
function capsRoute():string{
  // 优先用出口 IP 哈希区分路线：外部 TUN 代理开关脚本感知不到，
  // 但出口 IP 会变，按出口分标记就能自动隔离直连/代理两套结论。
if(egressRoute)return egressRoute
return (proxyMode==='proxy'||(proxyMode==='auto'&&!!proxyUrl.trim()))?'proxy':'direct'
}
async function detectEgress(){
  // 多个出口查询服务并行竞速，任一成功即可：串行轮试在直连全不通时
  // 要等 3 个超时叠加（约 9 秒）才开始搜索，并行最坏只等一个超时。
const urls=['https://api.ipify.org?format=json','https://ifconfig.me/ip','https://icanhazip.com']
try{
const ip=await new Promise<string>((resolve,reject)=>{
let left=urls.length
const fail=()=>{if(--left===0)reject(new Error('egress lookup failed'))}
for(const url of urls){
fetchUrl(url,3000).then((txt:string)=>{
const m=String(txt).match(/\d{1,3}(?:\.\d{1,3}){3}/)
if(m)resolve(m[0]);else fail()
}).catch(fail)
}
})
   // 按 /24 网段哈希：代理出口 IP 会在同网段内轮换，整 IP 哈希会让路线不断碎片化、
   // 标记反复重探；直连与代理出口不在同一网段，隔离效果不受影响。
const seg=ip.split('.').slice(0,3).join('.')
let h=5381
for(let i=0;i<seg.length;i++)h=((h<<5)+h+seg.charCodeAt(i))>>>0
const route='egress_'+h.toString(16)
if(route!==egressRoute){egressRoute=route;capsMemo=null;pushDiag('网络出口已识别（路线标记 '+route.slice(7)+'），源标记按此出口隔离')}
return
}catch(e){}
egressRoute=''
pushDiag('网络出口识别失败，源标记按脚本代理设置隔离')
}
 // 已用过的标记路线登记表：出口路线名是哈希、无法枚举，重置标记时靠它清全。
function capsRoutes():string[]{
const r=thaw(Storage.get<string[]>('sourceCapsRoutes')??[])
return Array.isArray(r)?r.filter((x:any)=>typeof x==='string'):[]
}
function noteCapsRoute(route:string){
const r=capsRoutes()
if(!r.includes(route)){r.push(route);Storage.set('sourceCapsRoutes',r)}
}
function resetAllCaps(){
const routes=new Set<string>([...capsRoutes(),'direct','proxy',capsRoute()])
for(const r of routes)Storage.set('sourceCaps_'+r,{})
try{Storage.remove('sourceCaps')}catch(e){}
capsMemo={};capsMemoRoute=capsRoute()
pushDiag('已重置所有源的可搜性标记（'+String(routes.size)+' 条路线）')
noticeMine('已重置所有源标记（'+String(routes.size)+' 条路线），下次全源搜索重新探测')
}
// caps 延迟落盘：loadCaps 会在渲染期被调（源库行标记），继承/剪枝的
// 写盘不能发生在渲染里——只记脏标记，下一拍统一 flush。
let capsDirtyRoute=''
let capsFlushTimer:any=null
function markCapsDirty(route:string){
capsDirtyRoute=route
if(capsFlushTimer!==null)return
capsFlushTimer=setTimeout(()=>{
capsFlushTimer=null
const r=capsDirtyRoute;capsDirtyRoute=''
if(r&&capsMemo&&capsMemoRoute===r){noteCapsRoute(r);try{Storage.set('sourceCaps_'+r,capsMemo)}catch(e){}}
},0)
}
const CAPS_MAX=2000
function capCaps(caps:SourceCaps):SourceCaps{
const keys=Object.keys(caps)
if(keys.length<=CAPS_MAX)return caps
// 封顶保留 syntax/detail（与路线无关的硬结论）与最近 checkedAt 的。
const rank=(k:string)=>{const c:any=caps[k];return (c&&(c.why==='syntax'||c.why==='detail')?1e15:0)+Number(c?.checkedAt||0)}
const keep=new Set(keys.sort((a,b)=>rank(b)-rank(a)).slice(0,CAPS_MAX))
const out:SourceCaps={}
for(const k of Object.keys(caps))if(keep.has(k))out[k]=caps[k]
return out
}
function loadCaps():SourceCaps{
const route=capsRoute()
// 返回拷贝：调用方会直改条目再 saveCaps，memo 本体被改会让
// 「没保存却已生效」、渲染读到半成品。条目浅拷贝足够（字段全标量）。
if(capsMemo&&capsMemoRoute===route){
const copy:SourceCaps={}
for(const k of Object.keys(capsMemo))copy[k]={...capsMemo[k]}
return copy
}
let caps=thaw(Storage.get<SourceCaps>('sourceCaps_'+route)??null)
if(!caps){
   // 新路线（换代理节点/出口）从最近一条旧路线继承标记打底：
   // 优质源的连通耗时与播放记录先沿用，不用从零重探；
   // 但负面结论（不可搜/失败次数，语法错误除外）清掉重探，
   // 免得旧路线判死的源在新路线被埋没。之后两条路线各自演化、互不污染。
const prev=capsRoutes().filter(r=>r!==route).pop()
caps=prev?thaw(Storage.get<SourceCaps>('sourceCaps_'+prev)??{}):thaw(Storage.get<SourceCaps>('sourceCaps')??{})
for(const k of Object.keys(caps)){
const c=caps[k]
if(c&&c.why!=='syntax'&&c.why!=='detail'){if(c.searchable===false)delete c.searchable;delete c.failCount;if(c.why==='net')delete c.why}
}
markCapsDirty(route)
try{Storage.remove('sourceCaps')}catch(e){}
if(prev)pushDiag('新网络路线已继承上一条路线的源标记打底（负面结论已清、重新探测）')
}
const stale=Date.now()-7*24*3600*1000
let pruned=0
for(const k of Object.keys(caps)){
const c=caps[k]
if(c&&c.why!=='syntax'&&c.checkedAt&&c.checkedAt<stale&&(c.searchable===false||(c.failCount??0)>0)){delete caps[k];pruned++}
}
caps=capCaps(caps)
if(pruned)markCapsDirty(route)
capsMemo=caps;capsMemoRoute=route
const copy:SourceCaps={}
for(const k of Object.keys(capsMemo))copy[k]={...capsMemo[k]}
return copy
}
// 渲染只读版：直接返回 memo 不逐条拷贝（源库页每渲染全表拷贝是持续开销）。
// 调用方只读不改；要改条目再 saveCaps 的走 loadCaps 拷贝版。
function loadCapsReadonly():SourceCaps{
if(capsMemo&&capsMemoRoute===capsRoute())return capsMemo
loadCaps()
return capsMemo||{}
}
function saveCaps(caps:SourceCaps){capsMemo=capCaps(caps);capsMemoRoute=capsRoute();noteCapsRoute(capsMemoRoute);Storage.set('sourceCaps_'+capsMemoRoute,capsMemo)}
 // ===== 置顶源 =====
 // 可以置顶多个，按置顶的先后排（先置顶的优先级更高）。置顶只影响两件事：
 // ① 全源搜索时先调用它们（排在前面的批次里，结果更早出来）；
 // ② 结果显示的源站列表里，置顶源排最前（★ 标记）。
 // 它不改变源库归属，也不会自动变成「当前源」—— 那两件事仍然由用户点。
 // 放进 Storage：几百个源的库整理一次不容易，重启就该还在。
function pinList():string[]{
try{
const v=Storage.get<string[]>('pinnedSrc')
return Array.isArray(v)?v.filter(x=>typeof x==='string'&&!!x):[]
}catch(e){return []}
}
function setPinList(list:string[]){try{Storage.set('pinnedSrc',list)}catch(e){}}
function pinRank(file:string):number{
const i=pins.indexOf(String(file??''))
return i<0?999:i
}
function togglePin(file:string){
const f=String(file??'');if(!f)return
const i=pins.indexOf(f)
const next=i>=0?pins.filter(x=>x!==f):[...pins,f]
setPins(next);setPinList(next)
pushDiag(i>=0?('已取消置顶：'+f):('已置顶 '+f+'（全源搜索先搜它，源站列表也排最前）'))
}
 // ===== 全源搜索的短时记忆 =====
 // 一次全源搜索要遍历几百个源、一两分钟；同一关键词在 GS_TTL 内再点一次没有理由重跑。
 // 只留最近 GS_KEEP 个关键词；条数不截断 —— 复用的必须是「全部结果」，
// 截到 400 条会让第二次搜索看起来像只搜到一部分（源站列表同样全存，换源才列得全）。
// 体积靠只存列表用得到的字段压住（vod_content 这类长文本不进 Storage）。
function gsNorm(k:string):string{return String(k??'').toLowerCase().replace(/\s+/g,'')}
function gsRead():GsHit[]{
try{
const arr=thaw(Storage.get<GsHit[]>('gsCache')??[])
return Array.isArray(arr)?arr:[]
}catch(e){return []}
}
 // 最近一条没过期的记忆（启动时把结果摆回「结果」段用）。
function gsLatest():GsHit|null{
const now=Date.now()
for(const h of gsRead()){
if(!h||!h.key||!Array.isArray(h.items))continue
if(now-Number(h.at||0)>GS_TTL)continue
return h
}
return null
}
function gsFind(key:string):GsHit|null{
const k=gsNorm(key)
if(!k)return null
const now=Date.now()
for(const h of gsRead()){
if(!h||h.key!==k||!Array.isArray(h.items))continue
if(now-Number(h.at||0)>GS_TTL)continue
return h
}
return null
}
function gsLean(x:any):any{
const pick=(v:any)=>({vod_id:v?.vod_id,vod_name:v?.vod_name,vod_pic:v?.vod_pic,vod_remarks:v?.vod_remarks,
__sourceName:v?.__sourceName,__sourceFile:v?.__sourceFile,__sourceMs:v?.__sourceMs})
  // 源站列表也全量存：截到 16 个会让「换源」在复用结果里少掉一半可选项。
const vs=Array.isArray(x?.__variants)
?x.__variants.map((v:any)=>({name:v?.name,file:v?.file,item:pick(v?.item)})):[]
return {...pick(x),__variants:vs}
}
function gsPut(key:string,title:string,items:any[]){
try{
const k=gsNorm(key)
if(!k)return
const hit:GsHit={key:k,at:Date.now(),title,items:items.map(gsLean)}
// 上限：条数与总体积双封顶，超了丢最旧 hit（不截单份条数，
// 复用必须是全部结果）；单份就超体积上限则不存并明说。
let hits=[hit,...gsRead().filter(h=>h&&h.key!==k)].slice(0,GS_KEEP)
let totalItems=hits.reduce((n,h)=>n+(Array.isArray(h.items)?h.items.length:0),0)
let hitsBytes=JSON.stringify(hits).length
while(hits.length>1&&(totalItems>GS_MAX_ITEMS||hitsBytes>GS_MAX_BYTES)){
const dropped=hits.pop() as GsHit
totalItems-=Array.isArray(dropped.items)?dropped.items.length:0
hitsBytes=JSON.stringify(hits).length
}
if(totalItems>GS_MAX_ITEMS||hitsBytes>GS_MAX_BYTES){
pushDiag('短时记忆未保存：结果太多（'+String(items.length)+' 部）超过体积上限，下次搜索会重跑')
return
}
Storage.set('gsCache',hits)
}catch(e){
   // 存不下要说出来：静默失败会让人以为「明明搜过，怎么又重跑一遍」。
pushDiag('短时记忆写入失败（'+String(items.length)+' 部）：'+String(e).slice(0,80))
}
}
async function play(s:Source,eps:Episode[],i:number,name:string,seconds=0,vodId=''){
if(demoBlocked(s)){diagDemoBlocked('play');return}
pauseSearch()
// 模块级互斥：点选集即 claim 占位并暂停直播/网盘/音乐，不等解析
// 成功——此前解析几秒内直播不暂停、音乐误放叠音。解析
// 失败在下方 release 释放占位。先停旧视频画面再解析。
claimPlayback('video','视频起播，网盘播放已暂停')
videoStartedAtRef.current=Date.now();videoHeardRef.current=false
save();pauseVideoPlayback()
const token=++generation.current;const epoch=pendingEpochRef.current.video;const stalePlay=()=>token!==generation.current||epoch!==pendingEpochRef.current.video;setPlayErr('');setPlayWait('');pushDiag('正在解析 '+eps[i].name+'（线路 '+String(eps[i].flag)+'）')
  // 这一条集不通时，就地试同源的其它线路：换源要重新取详情、重新定位集数，代价大得多，
  // 而同一部剧的几条线路通常只是不同 CDN，换一条往往就活了。最多看 3 条，避免越试越慢。
const cands=(eps[i]?[eps[i],...altCandidates(eps,i)]:[]).filter(e=>e.id).slice(0,3)
  // 解析必须串行：三条线路并行解析时，同一源站收到并发请求，
  // 返回的 m3u8 地址预检全失败（真机实测某源三线全灭，串行时正常）。
  // 疑似源站对并发解析限流或地址令牌被后发请求顶掉。起播慢一点也比播不了强。
let picked:{d:any,u:string,c:Episode,weak:boolean,rank?:number}|null=null
let lastMsg=''
for(let k=0;k<cands.length;k++){
const c=cands[k]
if(k>0)setPlayWait('这条线路没给出可播地址，正在试同源的其它线路（'+String(k)+'/'+String(cands.length-1)+'）…')
   // 单次解析失败（真机上见过「桥协议异常：Python 未返回结果」）不该直接判死：
   // 换个候选再走一次，往往就正常了。
let one:any=null
pushDiag('解析请求发出（'+String(c.flag)+'）')
try{one=await req(s,'play',[c.flag,c.id,[]])}
catch(e:any){
if(!alive.current||stalePlay())return
const raw=String(e?.raw??e?.message??e)
lastMsg=raw
pushDiag('解析失败（'+String(c.flag)+'）：'+raw.slice(0,160))
continue
}
if(!alive.current||stalePlay())return
pushDiag('解析已返回 kind='+urlKind(String(one?.url??'')))
const u=String(one?.url??'')
if(one?.localProxy||/^https?:\/\/(127\.0\.0\.1|localhost)/i.test(u))
throw new SourceError('capability','此来源需要本地媒体代理，首版暂未支持')
const kind=urlKind(u)
let playUrl=''
   // kind=other（无媒体后缀）先嗅探：可能是死链/网页，嗅不到就换同源其它线路。
   // 嗅探只给 4 秒预算，避免拖慢起播（见 sniffFromPage 调用处）。
if(/^https?:\/\//i.test(u)&&(kind==='hls'||kind==='video'))playUrl=u
   // 有些源在选集里给的就是直链，Python 侧没认出来（后缀不在它的名单里）：
   // 这种不用再抓一次页面，直接播。
else if(urlKind(String(c.id))==='hls'||urlKind(String(c.id))==='video')playUrl=String(c.id)
else{
    // 源站没解出地址（空串），或只丢回一个播放页：我们自己看一眼那个页面，
    // 从 HTML / 内嵌 JSON 里捞 m3u8 / mp4。很多源只是解析规则跟不上了，
    // 地址其实就明明白白写在页面里，没必要为此放弃一整条线路。
const page=/^https?:\/\//i.test(u)?u:(/^https?:\/\//i.test(String(c.id))?String(c.id):'')
if(page){
setPlayWait('这条线路没给出视频地址，正在从播放页里找…')
pushDiag('播放页嗅探开始')
const got=await sniffFromPage(page)
pushDiag('播放页嗅探结束')
if(!alive.current||stalePlay())return
if(got.why)pushDiag(got.why)
if(got.url)playUrl=got.url
}
}
if(!playUrl){
lastMsg=kind==='page'||kind==='other'?'这条线路只给了网页，页里也没找到视频地址':'源未返回 HTTP 视频地址'
pushDiag(lastMsg+'：'+String(c.flag))
if(kind==='other'&&/^https?:\/\//i.test(u)&&(!picked||(picked.rank??0)<1))picked={d:one,u,c,weak:true,rank:1}
continue
}
const pk=urlKind(playUrl)
   // m3u8 预检：系统播放器黑屏等太久，才需要预检判死链换线路。
   // 有其它线路可换时才预检：坏线（预检 403）跳过换下一条，
   // 只有一条线时预检纯属浪费时间，直接播。
if(cands.length>1)pushDiag('预检开始')
if(cands.length>1&&pk==='hls'&&!(await hlsAlive(playUrl))){
lastMsg='这条线路的播放列表打不开（多半已失效）'
pushDiag('m3u8 预检失败：'+playUrl.slice(0,120))
    // 预检走的是全局 HTTP 设置，可能和源站要求的 Referer 不一致：只当参考，
    // 候选全都不通时仍把它交给播放器试最后一次。
    // 弱候选优先级：预检失败的 hls（可能只是预检没带对请求头）> 无后缀地址（已嗅探失败，多半真死链）。
if(!picked||(picked.rank??0)<2)picked={d:one,u:playUrl,c,weak:true,rank:2}
continue
}
picked={d:one,u:playUrl,c,weak:false};break
}
if(!alive.current||stalePlay())return
if(!picked){markPlay(s.file,false);releasePlayback('video');throw new SourceError('source',lastMsg||'源未返回可播放地址')}
if(picked.weak)pushDiag('候选都不理想，仍交给播放器试一次：'+picked.u.slice(0,120))
if(picked.c!==eps[i])pushDiag('已改走线路 '+String(picked.c.flag)+'（原线路 '+String(eps[i]?.flag??'')+'）')
const d=picked.d
active.current={source:s,vodId:vodId||String(eps[i]?.id??''),episodes:eps,index:i,title:name,flag:picked.c.flag};
  // 起播即记追剧进度（实际走的线路可能是自动试的其它线路，以 picked 为准）。
syncFollowProgress(true)
const headers:Record<string,string>={...(typeof d.header==='object'&&d.header?d.header:{})}
const hKeys=Object.keys(headers).map(k=>k.toLowerCase())
if(!hKeys.includes('user-agent'))headers['User-Agent']='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
if(!hKeys.includes('referer')){const m=/^(https?:\/\/[^/]+)/i.exec(picked.u);if(m)headers['Referer']=m[1]+'/'}
pushDiag('播放请求头：'+Object.keys(headers).join(','))
const startPos=playPosition()
setTimeout(()=>{
if(!alive.current||stalePlay())return
if(playPosition()>startPos+0.5)return
pushDiag('20 秒未缓冲出视频，建议手动换源')
setPlayErr('20 秒未缓冲出视频，建议换源试试')
},20000)
let ready=false
player.onReadyToPlay=()=>{
if(stalePlay())return
   // 起播成功记一次播放成功标记（源分类/排序靠 playOk 与 playBad 对照）；
   // 以前只在高级播放器路径记，下架后不补，标记就只记失败、只降不升。
if(!ready&&!stalePlay())markPlay(s.file,true)
ready=true
   // 起播成功：把「还在缓冲」和「播放超时」都收掉 —— 慢源真的会晚到，不能让它一直挂着红字。
setPlayWait('');setPlayErr('')
if(seconds>0)player.currentTime=seconds
player.play()
   // 起播后才开预缓冲：先出画面，再攒 30 秒缓冲抗卡顿。
try{(player as any).preferredForwardBufferDuration=30}catch(e){}
}
try{(player as any).preferredForwardBufferDuration=0}catch(e){}
try{(player as any).automaticallyWaitsToMinimizeStalling=false}catch(e){}
  // 并行预热播放列表连接（不阻塞起播）：CDN 首次握手慢时能省几秒。
if(nativeFetchAvailable()){void nativeFetchRaw({url:picked.u,method:'GET',headers,body:null,timeoutMs:3000}).catch(()=>null)}
if(!player.setSource(picked.u,{headers})){releasePlayback('video');throw new SourceError('source','无法加载视频地址')}
videoStartedAtRef.current=Date.now();videoHeardRef.current=false
setPipAllowed(true);setPlaying(true)
 // 标题里的「当前播放」直接用按钮上的那个标签：两处永远一致，
 // 不会出现按钮写「145集」、标题写「第145集」这种对不上的情况。
setPlayEp(epLabelInLine(eps,i))
pushDiag(name+' · '+eps[i].name)
}
useEffect(()=>{
try{
// 不在挂载时激活音频会话：没起播就抢会话会顶掉别家音频。
// 会话只在 claim/起播/恢复时切独占（share.activateVpAudioSession）。
   // 播放错误也写到播放器下方：很多源直链失效只报在播放器里，用户看不到任何文字。
   // 界面上只留一句「哪个源播放失败」，错误码/直链这些细节写进日志文件。
player.onError=m=>{if(alive.current){setPlayWait('');setPlayErr(String(active.current?.source?.name??'当前源')+' 播放失败，建议换源试试');pushDiag('播放失败：'+m);if(active.current)markPlay(active.current.source.file,false)}}
player.onEnded=()=>{const a=active.current;if(a&&a.index+1<a.episodes.length)void task('play',()=>play(a.source,a.episodes,a.index+1,a.title,0,a.vodId));else save()}
livePlayer.onError=m=>{if(!alive.current)return;const cur=liveCurRef.current
const nextIdx=cur?cur.channel.lines.findIndex((l,i)=>i!==cur.lineIndex&&!liveTriedRef.current[cur.playlistId+'|'+cur.channel.group+'|'+cur.channel.name+'#'+String(i)]):-1
if(cur&&nextIdx>=0){pushDiag('直播播放失败，自动切线路'+String(nextIdx+1)+'：'+cur.channel.name);setLiveWait('线路'+String(cur.lineIndex+1)+' 失败，自动切线路'+String(nextIdx+1)+'…');void task('livePlay',()=>playLive(cur.playlistId,cur.channel,nextIdx,true))}
else{setLiveWait('');setLiveOpening('');setLiveErr('直播播放失败，各线路都试过了，建议换频道或更新直播源');pushDiag('直播播放失败：'+m)}}
livePlayer.onEnded=()=>{setLiveWait('');setLiveErr('直播流已结束，可换一条线路，或点「收起」后重新点频道')}
}catch(e){pushDiag('播放器初始化异常：'+String(e))}
  // controller 模式下 pipStatus 由系统驱动（didStart/didStop），不再手动绑 pip.onStateChanged。
  // 进度落盘每 5 秒一次，且只写 Storage 不 setState：
  // 每秒 setState 会让 整个源库重新渲染，是卡顿与 Python 调用被拖超时的根源。
let tick=0
// 关闭脚本同步清理视频/直播播放器：先落进度，再 pause+stop+dispose。
// 只 pause/dispose 不够，系统 PiP 仍可能拿着旧播放器继续播。
const resumeAfterInterruption=()=>{
if(!audioResumeRef.current&&!liveAudioResumeRef.current)return
const resumeVideo=audioResumeRef.current,resumeLive=liveAudioResumeRef.current
audioResumeRef.current=false;liveAudioResumeRef.current=false
if(audioWatchCancelRef.current){audioWatchCancelRef.current();audioWatchCancelRef.current=null}
if(!alive.current)return
void activateVpAudioSession().then(()=>{
if(!alive.current)return
// 只恢复中断前在播的那一路（互斥保证至多一路），另一路保持暂停画面。
// claim(restore) 让行：占用期间用户已手动起播其他模块时不抢权。
if(resumeVideo&&playingRef.current){
if(!claimPlayback('video','视频恢复，网盘播放已暂停','restore')){pushDiag('音频占用已退出，但其他模块正在播放，视频不自动恢复');return}
try{player.play()}catch(e){}
}
else if(resumeLive&&livePlayingRef.current){
if(!claimPlayback('live','直播恢复，网盘播放已暂停','restore')){pushDiag('音频占用已退出，但其他模块正在播放，直播不自动恢复');return}
try{livePlayer.play()}catch(e){}
}
else return
pushDiag('音频占用已退出，视频/直播自动恢复播放')
})
}
const offInterruption=addVpAudioInterruptionListener((type)=>{
if(type==='began'){
const vst=player.timeControlStatus,lst=livePlayer.timeControlStatus
const vAud=playingRef.current&&(vst==='playing'||vst==='waitingToPlayAtSpecifiedRate')
const lAud=livePlayingRef.current&&(lst==='playing'||lst==='waitingToPlayAtSpecifiedRate')
if(vAud||lAud){
audioResumeRef.current=!!vAud;liveAudioResumeRef.current=!!lAud
try{player.pause()}catch(e){}
try{livePlayer.pause()}catch(e){}
pushDiag('其他软件占用音频，视频/直播已暂停，退出占用后自动恢复')
if(audioWatchCancelRef.current)audioWatchCancelRef.current()
audioWatchCancelRef.current=watchVpAudioInterruptionEnd(resumeAfterInterruption,()=>audioResumeRef.current||liveAudioResumeRef.current)
}
}else if(type==='ended'){
resumeAfterInterruption()
}
})
const unregisterShutdown=registerVpShutdown(()=>{
audioResumeRef.current=false;liveAudioResumeRef.current=false
alive.current=false;generation.current++;liveGeneration.current++
try{save(false)}catch(e){}
try{player.pause()}catch(e){}
try{livePlayer.pause()}catch(e){}
setPipAllowed(false);setLivePipAllowed(false)
setPlaying(false);setLivePlaying(false)
try{player.stop()}catch(e){}
try{livePlayer.stop()}catch(e){}
try{player.dispose()}catch(e){}
try{livePlayer.dispose()}catch(e){}
liveCurRef.current=null;active.current=null
})
// 原生控制条续播/暂停走官方状态回调即时仲裁，1 秒轮询作兜底电平仲裁：
// 手动暂停再续播落在轮询间隔内时跃迁沿会被吞，只靠沿触发互斥失效。
// 视频/直播各报各的，续播一路暂停其余三路（保留画面）。
try{
const ae=(globalThis as any).AppEvents
if(ae&&ae.scenePhase&&typeof ae.scenePhase.addListener==='function'){
ae.scenePhase.addListener((phase:string)=>{
scenePhaseRef.current=String(phase||'active')
pushDiag('[互斥] 场景='+scenePhaseRef.current+' '+mutexSnapshot())
// 回前台首报补仲裁：后台/PiP 期间冻结丢失的暂停/续播信号，
// 靠电平快照对账——前台仍出声则后台全暂停，前台已暂停则
// release 释放占位，不等下一轮轮询猜。音乐不自动续播。
if(scenePhaseRef.current==='active'){
const owner=audibleOwnerRef.current
const ownerAudible=owner==='video'?videoAudibleRef.current:owner==='live'?liveAudibleRef.current:owner==='pik'?pikAudibleRef.current:owner==='music'?musicPlayingRef.current:false
if(owner&&!ownerAudible)releasePlayback(owner)
else if(owner)arbitrateAudible()
}
})
}
}catch(e){}
try{player.onTimeControlStatusChanged=(st:string)=>{
try{handleChannelAudibleState('video',playingRef.current&&(st==='playing'||st==='waitingToPlayAtSpecifiedRate'))}catch(e){}
}}catch(e){}
try{livePlayer.onTimeControlStatusChanged=(st:string)=>{
try{handleChannelAudibleState('live',livePlayingRef.current&&(st==='playing'||st==='waitingToPlayAtSpecifiedRate'))}catch(e){}
}}catch(e){}
// 主 tick 自停：没有任何一路在播（视频/直播画面已收起）就不跑
// 1 秒轮询，起播时由 playing/livePlaying effect 重启。save 只在
// 真在播且位置变化时落盘，暂停画面不每 5 秒写 Storage+历史。
let lastSavedPos=-1
const tickOnce=()=>{
try{
if(!alive.current)return
tick++
handleChannelAudibleState('video',playingRef.current&&(player.timeControlStatus==='playing'||player.timeControlStatus==='waitingToPlayAtSpecifiedRate'))
handleChannelAudibleState('live',livePlayingRef.current&&(livePlayer.timeControlStatus==='playing'||livePlayer.timeControlStatus==='waitingToPlayAtSpecifiedRate'))
if(tick%5===0&&active.current&&playingRef.current&&(player.timeControlStatus==='playing'||player.timeControlStatus==='waitingToPlayAtSpecifiedRate')){
const pos=playPosition()
if(Math.abs(pos-lastSavedPos)>0.5){lastSavedPos=pos;save(false)}
}
}catch(e){}
}
tickStartRef.current=()=>{
if(tickTimerRef.current!==null)return
tickTimerRef.current=setInterval(tickOnce,1000)
}
tickStopRef.current=()=>{
if(tickTimerRef.current!==null){clearInterval(tickTimerRef.current);tickTimerRef.current=null}
}
if(playingRef.current||livePlayingRef.current)tickStartRef.current()
return()=>{offInterruption();if(audioWatchCancelRef.current){audioWatchCancelRef.current();audioWatchCancelRef.current=null}unregisterShutdown();alive.current=false;generation.current++;liveGeneration.current++;tickStopRef.current();try{save(false)}catch(e){}try{player.pause()}catch(e){}try{livePlayer.pause()}catch(e){}try{player.stop()}catch(e){}try{livePlayer.stop()}catch(e){}try{player.dispose()}catch(e){}try{livePlayer.dispose()}catch(e){}}
},[])
async function browse(toCategory=false){
noticeSearch('')
const data=thaw((await req(source,'home',[false]))??{});setCategories(thaw(data.class??[]));putItems(thaw(data.list??[]));setTitle('首页推荐');setDetail(null);setEpisodes([]);setVariants([]);setMode(null);setPage(1);setPageCount(1);setHomeTab(toCategory?((data.list??[]).length?'result':'category'):'home')
  // 单源搜索不是全源结果：清掉「全源记忆」标记，结果页不再显示复用/重搜那一行。
setGsKey('');setGsAt(0)
  // 浏览首页是显式回到根阶段：清空返回栈并把 stage 钉回 browse，避免从详情/搜索结果点过来时残留「返回上一阶段」按钮。
setHistory([]);setStage('home')
pushDiag('首页已加载，'+String((data.class??[]).length)+' 个分类')
}
async function loadPage(target:number){
const m=mode;if(!m)return
let data:any
if(m.kind==='search')data=(await req(source,'search',[m.key,false,String(target)]))??{}
else data=(await req(source,'category',[m.tid,String(target),false,{}]))??{}
putItems(thaw(data.list??[]));setPage(Number(data.page??target));setPageCount(Math.max(1,Number(data.pagecount??1)))
pushDiag('第 '+String(target)+' 页：'+String((data.list??[]).length)+' 条')
}
async function search(){
const key=query.trim()
  // 搜索结束（含被停止）就把「停止中…」还原，下次搜索按钮回到「停止」。
stopRef.current=false;setStopping(false);pauseRef.current=false;setSearchPaused(false)
if(!key){noticeSearch('先在上面的输入框填关键词，再点「搜当前源」');setHomeTab('home');pushDiag('搜索：关键词为空，已提示');return}
recordSearchHist(key)
noticeSearch('')
setMode({kind:'search',key})
  // 单源搜索也可能卡十几秒：同样挂一个停止信号，按下停止就不等回包了。
let releaseStop:null|(()=>void)=null
const stopSig=new Promise<void>(r=>{releaseStop=()=>r()})
stopSignalRef.current=()=>{if(releaseStop)releaseStop()}
const data=await Promise.race([req(source,'search',[key,false,'1']),stopSig.then(()=>null)])
  // 中途按了停止：这次请求的结果不再上屏（回包往往要等十几秒，回来时用户已经走开了）。
if(!data||stopRef.current){stopRef.current=false;setStopping(false);pauseRef.current=false;setSearchPaused(false);pushDiag('搜索：已停止，未渲染结果');return}
putItems(thaw(data.list??[]));setPage(1);setPageCount(Math.max(1,Number(data.pagecount??1)))
setTitle('搜索：'+key);setDetail(null);setEpisodes([]);setStage('home');setHistory([]);setHomeTab('result')
setGsKey('');setGsAt(0)
pushDiag('搜索返回 '+String((data.list??[]).length)+' 条')
}
 // 全源搜索：分批并发、逐源预算、边完成边渲染，最后按名称归并。
 // 关键点：① s.per[i] 按源存结果（非混排）② vod_id 跨源去重 ③ 标题归一化去空白
 //        ④ 停止/继续 ⑤ token 竞态防护（关键词变了旧 worker 立即停）
 // 并发 4（GS_CONCURRENCY=4），单源超时 15s（GS_TIMEOUT=15000），每页 60 条（GS_PAGE=60）。
const _gsTokenRef=useRef(0)  // 搜索令牌（防抖连发时「后发先至」）
 // ===== 后台保活（熄屏 / 切后台时别把搜索挂起）=====
 // 决策在 keepalive.ts：auto 先试无感的 BackgroundKeeper（TF/PRO 可用），
 // 被拒（正式版非 PRO）记 30 天冷却、自动落到小窗保活（静音视频进画中画，
 // 正式版非 PRO 也能用）；设置里可直接选小窗或关闭。正在播放时播放器本身保活，不叠加。
 // 保活只降低被挂起的概率 —— iOS 仍可能终止 App，所以后面还有「兜底复搜」：
 // 保活是第一道，复搜才是最后的保险。
const [keeperUi,setKeeperUi]=useState<KeeperUiState>('none')
useEffect(()=>{
const onCtl=()=>setKeeperUi(pipCtl.ui)
pipCtl.listeners.add(onCtl)
return ()=>{pipCtl.listeners.delete(onCtl)}
},[])
function keeperPipStart(){
keeperOn=true;keeperMode='pip'
pipCtl.setWant(true)
}
 // 引用计数 + 串行队列：全源搜索与导入链接都可能要保活，谁先开谁后关都不能
 // 把对方的保活掐掉。启停必须串行——音频申请是异步的，若任务在申请回来前就
 // 结束、或新任务抢在释放完成前开始，旧写法会漏掉释放（小窗/音频保活一直挂着）
 // 或把新任务的保活误关。队列保证 start/stop 按调用顺序一个个落地。
const keeperRefsRef=useRef(0)
// 保活单所有权：音乐持有者与长任务引用同走这一套状态/串行队列，
// 音乐不再自维护 BackgroundKeeper（双所有权互掐停保活是互斥乱源之一）。
// 音乐持有只走音频保活、绝不拉小窗；长任务持有才可落小窗。
const keeperMusicHeldRef=useRef(false)
const keeperChainRef=useRef<Promise<void>>(Promise.resolve())
function keeperEnqueue(fn:()=>Promise<void>):Promise<void>{
keeperChainRef.current=keeperChainRef.current.then(fn,fn)
return keeperChainRef.current
}
async function keeperDoStart(){
if(keeperOn||(keeperRefsRef.current===0&&!keeperMusicHeldRef.current))return
const setting=keeperSetting()
const bk:any=(globalThis as any).BackgroundKeeper
// 每次申请前重读落盘冷却：音乐保活被拒也会写同一键（TF 掉签后
// 先在音乐侧被拒），只读启动时缓存会让搜索侧再申请一次多弹一回。
try{keeperBkRejectedAt=Number(Storage.get('vpBkRejectedAt')??0)||0}catch(e){}
const bkDenied=isBkDenied(keeperBkRejectedAt,Date.now())
const plan=planKeeper(setting,{
bkAvailable:!!bk&&typeof bk.keepAlive==='function',
bkDenied,
// 只有音乐持有时音乐本身就是播放，不以播放区打开判 none 挡掉音频保活。
playing:keeperRefsRef.current>0&&(playingRef.current||livePlayingRef.current||pikPlayingRef.current||musicPlayingRef.current),
})
if(plan==='none'){setKeeperUi('none');return}
if(plan==='pip'){
// 只有音乐持有时不拉小窗：音乐播放本身保进程，小窗只会抢 PiP 位改会话。
if(keeperRefsRef.current===0)return
if(bkDenied)pushDiag('后台保活（音频）30 天内不再申请（上次被拒后冷却中），不调用 BackgroundKeeper，直接小窗保活')
keeperPipStart();return
}
try{
   // 只申请一次：失败立刻重试只会让宿主再弹一次升级提示。
   // 申请也不能无限等：8 秒没回就当失败落小窗，别把搜索/导入一起挂住；
   // 迟到的成功由 keeperDoStop 里无条件 stopKeepAlive 收尾。
keeperBkMaybeOn=true
const ok=await Promise.race([
bk.keepAlive(),
new Promise<boolean>((_resolve,reject)=>setTimeout(()=>reject(new Error('申请超时')),8000)),
])
if(ok){
   // 不管失败原因写的是 PRO、TF 还是别的，一律记「30 天内不再申请」：
   // 反复申请只会反复弹宿主升级提示；这期间 auto 直接走小窗保活。
   // 失败后也不再 getState 查原因——那同样是 BackgroundKeeper API，可能再弹一次。
keeperBkMaybeOn=false
keeperClearDeny()
keeperOn=true;keeperMode='audio';setKeeperUi('audio')
pushDiag('后台保活已开启：熄屏或切到后台时搜索继续跑（结束或取消时自动释放）')
return
}
keeperBkMaybeOn=false
keeperDeny()
pushDiag('后台保活（音频）未开启：30 天内不再申请，避免反复弹升级提示，改用小窗保活')
}catch(e){
   // 申请超时可能迟到成功，保留 maybeOn 让释放时 stopKeepAlive 收尾；
   // 明确抛错（被拒）则音频保活肯定没开，释放时一次都别碰。
if(!/申请超时/.test(String(e)))keeperBkMaybeOn=false
keeperDeny()
pushDiag('后台保活（音频）开启失败：'+String(e).slice(0,80)+'（30 天内不再申请，改用小窗保活）')
}
if(keeperRefsRef.current>0&&fallbackKeeper(setting)==='pip')keeperPipStart()
}
async function keeperDoStop(){
if(keeperRefsRef.current>0||keeperMusicHeldRef.current)return
const wasMode=keeperMode
keeperOn=false;keeperMode='none'
if(wasMode==='pip'){
pipCtl.setWant(false)
pushDiag('小窗保活已释放')
}else{
setKeeperUi('none')
}
  // 只在音频保活真的开着、或申请超时可能迟到成功时才碰 BackgroundKeeper
  // 收尾；被拒走小窗的轮次一次都别碰——真机实测每次搜索结束无条件
  // getState/stopKeepAlive，非 TF 设备每次都弹 TF 提示。
if(shouldTouchBk({audioActive:wasMode==='audio',bkMaybeOn:keeperBkMaybeOn})){
keeperBkMaybeOn=false
try{
const st=await (globalThis as any).BackgroundKeeper?.getState?.()
if(st&&wasMode==='audio')pushDiag('后台保活结束：状态 '+String(st.status??'未知')+(st.lastFailure?'，最近失败 '+String(st.lastFailure):''))
}catch(e){}
try{await (globalThis as any).BackgroundKeeper?.stopKeepAlive?.()}catch(e){}
}
}
// 保活 reconcile：持有者（长任务引用/音乐持有）或播放态一变就按
// 当前持有者重算 mode，不靠各入口自己记该开该关：
//  · 无持有者 -> 全停；有持有者没开 -> 按 plan 开（停播补开也走这里，
//    此前因在播判 none 没开的，停播后 reconcile 补上）；
//  · pip mode：只有长任务持有且无人播放才 want，起播让行停待命
//    （播放器本身保活、不抢唯一 PiP 位），音乐持有绝不拉小窗；
//  · audio mode 纯音乐持有：定时续期重申请（BK 可能有有效期，
//    长时间只听音乐不能保活悄悄过期）。
const keeperRenewTimerRef=useRef<any>(null)
function keeperClearRenew(){if(keeperRenewTimerRef.current){clearTimeout(keeperRenewTimerRef.current);keeperRenewTimerRef.current=null}}
async function keeperReconcile(){
const taskHeld=keeperRefsRef.current>0
const musicHeld=keeperMusicHeldRef.current
if(!taskHeld&&!musicHeld){keeperClearRenew();await keeperDoStop();return}
const anyPlaying=playingRef.current||livePlayingRef.current||pikPlayingRef.current||musicPlayingRef.current
if(!keeperOn){await keeperDoStart();return}
if(keeperMode==='pip'){
const want=taskHeld&&!anyPlaying&&!pipCtl.closed
if(pipCtl.want!==want){
pipCtl.setWant(want)
pushDiag(want?'停播恢复保活小窗待命（仍有长任务）':'播放让行：停保活小窗待命，避免与视频小窗抢 PiP 位')
}
keeperClearRenew()
return
}
if(keeperMode==='audio'&&musicHeld&&!taskHeld){
const bk:any=(globalThis as any).BackgroundKeeper
if(bk&&typeof bk.keepAlive==='function'&&!isBkDenied(keeperBkRejectedAt,Date.now())){
try{await bk.keepAlive()}catch(e){}
}
keeperClearRenew()
keeperRenewTimerRef.current=setTimeout(()=>{
keeperRenewTimerRef.current=null
if(keeperMusicHeldRef.current&&keeperRefsRef.current===0)void keeperEnqueue(keeperReconcile)
},10*60*1000)
}else keeperClearRenew()
}
function keeperReconcileSoon():Promise<void>{return keeperEnqueue(keeperReconcile)}
keeperReconcileRef.current=()=>{void keeperReconcileSoon()}
function keeperStart():Promise<void>{
keeperRefsRef.current+=1
return keeperReconcileSoon()
}
function keeperStop():Promise<void>{
keeperRefsRef.current=Math.max(0,keeperRefsRef.current-1)
return keeperReconcileSoon()
}
function keeperMusicStart():Promise<void>{
keeperMusicHeldRef.current=true
return keeperReconcileSoon()
}
function keeperMusicStop():Promise<void>{
if(!keeperMusicHeldRef.current)return keeperChainRef.current
keeperMusicHeldRef.current=false
return keeperReconcileSoon()
}
 // 播放让行保活小窗：掉签后长任务走小窗保活待命，与视频 PiP 抢系统唯一
// PiP 位。起播停保活待命（播放器本身保活），停播且仍有任务引用再恢复。
useEffect(()=>{void keeperReconcileSoon()},[playing,livePlaying,pikPlaying])
// 同名合并：同一部剧在几十个源都有，列表里平铺成 N 张一模一样的卡，翻起来又慢又乱。
 // 这里按归一化片名合成一张卡，其余源塞进 __variants；详情页里可「按源站换源」。
function mergeCross(list:CrossItem[],kw=''):CrossItem[]{
const out:CrossItem[]=[]
const byKey=new Map<string,CrossItem>()
// variants 去重用 Set：同名几十源时 some 线性扫是 O(v²)，增量刷新每轮重付。
const variantSeen=new Map<string,Set<string>>()
for(const it of list){
const key=normName(String(it?.vod_name??it?.name??''))||String(it?.vod_id??'')
if(!key){out.push({...it,__variants:[{name:it.__sourceName,file:it.__sourceFile,item:it}]});continue}
const cur=byKey.get(key)
if(!cur){
const copy:CrossItem={...it,__variants:[{name:it.__sourceName,file:it.__sourceFile,item:it}]}
byKey.set(key,copy);out.push(copy)
variantSeen.set(key,new Set([String(it.__sourceFile)+'|'+String(it.vod_id)]));continue
}
const seen=variantSeen.get(key) as Set<string>
const vkey=String(it.__sourceFile)+'|'+String(it.vod_id)
if(seen.has(vkey))continue
seen.add(vkey)
const vs=cur.__variants as Array<{name?:string,file?:string,item:any}>
vs.push({name:it.__sourceName,file:it.__sourceFile,item:it})
}
if(kw){
const k=normName(kw)
// 装饰-排序：每条只算一次归一与分数，比较器内重算 normName 是 O(n log n) 次正则链。
const scoreOf=new Map<CrossItem,number>()
for(const it of out){
const n=normName(String(it?.vod_name??it?.name??''))
scoreOf.set(it,n===k?0:n.startsWith(k)?1:n.indexOf(k)>=0?2:(k.indexOf(n)>=0&&n)?3:4)
}
out.sort((a,b)=>(scoreOf.get(a)??4)-(scoreOf.get(b)??4)
||String(a?.vod_name??'').length-String(b?.vod_name??'').length
||((b.__variants as any[])?.length??0)-((a.__variants as any[])?.length??0))
}
return out
}
async function crossSearch(force=false,keyOverride?:string){
 // 保活引用必须成对释放：内层任何早退（被新搜索顶掉、源全被过滤）或抛异常，
 // 都走这里的 finally，不靠内层每个 return 自己记得。started 标记保证
 // 还没申请保活就退出的路径不会误减别人的引用。
let keeperStarted=false
try{
await crossSearchInner(force,()=>{keeperStarted=true},keyOverride)
}finally{
if(keeperStarted)void keeperStop()
}
}
async function crossSearchInner(force:boolean,markKeeperStarted:()=>void,keyOverride?:string){
const key=(keyOverride??query).trim()
_gsTokenRef.current++ // 入口即作废旧搜索 pump，预处理窗口内旧结果不得写新界面
stopRef.current=false;setStopping(false);pauseRef.current=false;setSearchPaused(false)
 // 停止信号：按下停止立刻让「等批次返回」的地方放手，不用等 Python 把这一批跑完。
let releaseStop:null|(()=>void)=null
const stopSig=new Promise<void>(r=>{releaseStop=()=>r()})
stopSignalRef.current=()=>{if(releaseStop)releaseStop()}
 // 前置条件不满足时必须有可见反馈：只写诊断日志的话，用户点完看不到任何变化，
 // 会以为按钮失灵（真实反馈过「点全源搜索没有反应」）。
if(!key){noticeSearch('先在上面的输入框填关键词，再点「全源搜索」');setHomeTab('home');pushDiag('全源搜索：关键词为空，已提示');return}
if(!sources.length){noticeSearch('源库是空的：先到底部「我的」导入源文件或订阅链接，再全源搜索');setHomeTab('home');pushDiag('全源搜索：没有源');return}
recordSearchHist(key)
 // 短时记忆：同一个关键词在 GS_TTL 内再点一次直接复用上次结果，不重跑几百个源。
 // force=true 来自结果页的「重新搜索」，跳过记忆强制重跑。
const hit=force?null:gsFind(key)
if(hit){
const mins=Math.max(0,Math.round((Date.now()-hit.at)/60000))
noticeSearch('复用 '+String(mins)+' 分钟前的搜索结果（'+String(hit.items.length)+' 部）；要重跑点「发现」页的「重搜」')
setMode({kind:'cross',key})
setTitle('全源搜索：'+key)
setDetail(null);setEpisodes([]);setVariants([]);setPickPending(false)
putItems(thaw(hit.items));setPage(1);setPageCount(1)
setStage('home');setHistory([]);setHomeTab('result')
setGsKey(gsNorm(key));setGsAt(Number(hit.at)||Date.now())
clearTaskProgress('search')
pushDiag('全源搜索：命中短时记忆（'+String(mins)+' 分钟前 '+String(hit.items.length)+' 部），直接复用，没有重新遍历源')
return
}
noticeSearch('')
setMode({kind:'cross',key})
 // 搜索前探活：覆盖导入后旧实例授权失效时，整批只会刷 48 个桥异常；
 // 先同通道轻探一次，两条通道都失效就直接引导退出重开，不起保活不排批。
const probe=await probeSearchBridge()
if(probe.auth){
noticeSearch('脚本授权已失效：请完全退出 VPlayer（上滑关闭）后重新打开，再搜索')
pushDiag('全源搜索未启动：宿主授权失效（Script execution is no longer authorized），已引导完全退出重开；源标记未改动')
clearTaskProgress('search')
return
}
await detectEgress()
const caps=loadCaps()
  // 过滤掉已知不可搜的源（与关键词无关）。
const rawTargets=sources.filter(s=>caps[s.file]?.searchable!==false&&!demoBlocked(s))
  // 重复源只搜一次：历史重复导入会让同一个源在列表里出现好几遍，
  // 逐个搜等于白等 N 倍时间，结果里还会同一部剧出现 N 次。
  // 先按「文件」去重：真机日志出现过「每批都是 48 源、连搜 13 批、
  // 每批都是通 47、连首败的文件名都一模一样」——那不是 13 批不同的源，
  // 是同一份源被搜了 13 遍（改过名字的同文件条目，按名字拦不住）。
  // 文件才是源的唯一身份（内容全在文件里），按它去重最可靠。
  // 先按「真正落盘的路径」去重。这是最强判据，也排在最前。
  // 前面几种去重都是比字符串（s.file、文件名），只要两条记录的 s.file 写法不同
  // 就都能溜过去，可它们指向的物理文件是同一个 —— 真机十几批、每批「首败」
  // 都是同一个文件名且哈希相同，正是这个形态。
  // 同一个文件可以有多种写法：`x.py`、`./x.py`、`x.py/`、`X.PY`。
  // Path.join 会把它们归一到同一个路径，字符串比较却各算一条 —— 这就是
  // 「三种重复都 0，可首败的路径哈希三批相同」的来源。判据先正常化：
  // 反斜杠转正斜杠、去掉结尾斜杠、合并重复斜杠、统一小写。
const normPath=(v:string)=>{
let t=String(v??'').replace(/\\/g,'/')
while(t.indexOf('//')>=0)t=t.replace('//','/')
t=t.replace(/\/\.\//g,'/').replace(/\/+$/,'')
return t.toLowerCase()
}
const pathSeen=new Set<string>()
const fileSeen=new Set<string>()
  // 整份源包被复制进不同目录时，路径不同、文件名相同。按文件名再收一遍。
const baseSeen=new Set<string>()
const nameSeen=new Set<string>()
const targets:Source[]=[]
let dupFile=0
let dupBase=0
let dupPath=0
for(const s of rawTargets){
if(s.file){
let rp=''
try{rp=normPath(sourcePath(s.file))}catch(e){rp=''}
if(rp){
if(pathSeen.has(rp)){dupPath++;continue}
pathSeen.add(rp)
}
if(fileSeen.has(s.file)){dupFile++;continue}
fileSeen.add(s.file)
const base=baseNameOf(s.file)
if(base){if(baseSeen.has(base)){dupBase++;continue}baseSeen.add(base)}
}
const k=normName(s.name)
if(k){if(nameSeen.has(k))continue;nameSeen.add(k)}
targets.push(s)
}
const dupSkipped=rawTargets.length-targets.length
  // 置顶的源先搜：批次是按这个数组先后切的，排前面就先进第 1 批，结果也更早出现。
  // Array.sort 在这里是稳定排序，置顶源之间保持用户置顶的先后，其余源保持源库原顺序。
const pinHits=targets.filter(s=>pinRank(s.file)<999).length
if(pinHits>1)targets.sort((a,b)=>pinRank(a.file)-pinRank(b.file))
  // 这一行是排查的主证据，别省：
  //   条目数 → 去重后的条数 → 三种重复各几条 → 落盘后到底有几个不同的物理文件。
  // 真机实测过：条目数上百、三种重复都是 0，可每批的「首败」都是同一个文件名 ——
  // 只有「不同物理文件数」能说明这些条目到底指向几个文件。
  // 逐条 try：这里原来整段包在 try 里，只要有一条解析失败就**整体回退成条目数**，
  // 于是「落地 N」会显示成和条目数一样，看起来像「全都不一样」——假数比没有更糟。
  // 这一圈必须扫 rawTargets（去重**前**的原始条目）。以前扫的是 targets，
  // 而 targets 已经按落盘路径去过重了，算出来当然「每条都不同」—— 这个数一直在骗人。
let distinctPaths=0
let unresolvable=0
  // 超时到底卡在哪一步：加载 = 源在 import 时就要联网（订阅源拉 config）；
  // 请求 = 搜索接口没回来；未开始 = 线程不够，源还没被取走。
{
const seenP=new Set<string>()
for(const t of rawTargets){
let rp=''
try{rp=normPath(sourcePath(t.file))}catch(e){rp=''}
if(!rp){unresolvable++;continue}
if(seenP.has(rp))continue
seenP.add(rp);distinctPaths++
}
}
pushDiag('全源搜索：源库 '+String(rawTargets.length)+' 条 → 去重后 '+String(targets.length)
+' 个（同落盘 '+String(dupPath)+' 条、同标识 '+String(dupFile)+' 条、同文件名 '+String(dupBase)+' 条、同名 '
+String(Math.max(0,dupSkipped-dupPath-dupFile-dupBase))+' 条），落地 '+String(distinctPaths)+' 个不同路径'
+(unresolvable?'（'+String(unresolvable)+' 条路径解析失败）':''))
if(pinHits>0)pushDiag('置顶源优先：'+String(pinHits)+' 个置顶源排在最前面调用（'
+pins.slice(0,10).map(f=>baseNameOf(f)).join(' / ')+(pins.length>10?' 等':'')+'）')
await sweepLegacyCopies()
await syncVaultToRun(true)
const lostTargets=await findMissing(targets)
if(lostTargets.length){
const lostSet=new Set(lostTargets.map(l=>l.file))
const kept=targets.filter(s=>!lostSet.has(s.file))
pushDiag('全源搜索：'+String(lostTargets.length)+' 个源文件丢失，已跳过（到源库重新导入）')
targets.splice(0,targets.length,...kept)
if(!targets.length){
noticeSearch('源文件都丢了（覆盖安装会清空 sources 目录），到底部「我的」重新导入再搜')
putItems([]);setPage(1);setPageCount(1);setTitle('全源搜索：'+key)
clearTaskProgress('search')
return
}
}
await keeperStart();markKeeperStarted()
  // 这是踩过的坑：这里原来调 Python（fingerprints 操作）去读盘算 crc，结果把
  // 整个搜索打死了 —— 那次调用留在进程环境里的 payload 被紧接着 Shell 里的
  // python 继承，后面每个批次拿回来的都是指纹结果（没有 results），0.0 秒全败。
  // 现在改成前端自己用 FileManager 读正文、用 dedupe 的 fingerprint 算判定，
  // 搜索前**一次多余的 Python 都不起**，也就不可能串味。
  // ===== 排批前的内容判重 =====
  // 真机实测：一批批跑下来，每批都「48 源 / 通 47 / 失败 1（源 1）」，首败永远是
  // 同一个文件名、同一个内容哈希、同一个 `invalid character '：' (U+FF1A)`。
  // 这不是十几个坏源，是**同一份源被复制了十几份**，还偏偏被摊进了不同的批：
  // 每批跑在一个独立子进程里，runtime 的批内判重（_dup）只能看见本批那 48 条。
  // 字符串判据（路径 / 标识 / 文件名 / 名字）全试过了，全都报 0 —— 副本的写法能
  // 各不相同，内容不会。所以排批之前先按内容收一遍：同一份内容只留一条。
let dupContent=0
if(targets.length>1){
const before=targets.length
try{
const dd=await contentDedupe(targets,(d,t)=>showTaskProgress('search',undefined,'内容判重 '+String(d)+'/'+String(t)+'…'))
if(dd.drop.length){
targets.splice(0,targets.length,...dd.keep)
dupContent=dd.drop.length
pushDiag('内容判重：'+String(before)+' 个源里只有 '+String(dd.fpTotal)+' 份不同内容（同内容 '
+String(dupContent)+' 条已在排批前跳过，如 '+dd.sample+'）；源库里这些副本还在，可到源库展开「全部源」后点「去重」删掉')
}else if(dd.fpTotal){
pushDiag('内容判重：'+String(dd.fpTotal)+' 个源内容各不相同，每份只搜一次')
}
}catch(e){pushDiag('内容判重失败，按原样搜索：'+String(e))}
}
  // 搜索顺序：上次搜通的源优先、没探测过的次之、上次失败的垫底。
  // 这样第一批就有结果冒出来（用户先看到东西），坏源集中在最后，体感快很多。
  // 备注：垫底不等于不搜，仍然会跑到，只是顺序靠后。
  // 优质源门槛：上次耗时 >6s 或失败过的源，连通性差、播起来也大概率卡，
  // 全源搜索直接跳过（置顶源除外）；没测过的保留，给一次机会证明自己。
const cls={good:0,mid:0,bad:0,unknown:0}
for(const s of targets){const c=caps[s.file]
if(!c||c.ms===undefined)cls.unknown++
else if(c.ms<=3000&&(c.playBad??0)<=(c.playOk??0))cls.good++
else if(c.ms<=6000&&!(c.failCount>0))cls.mid++
else cls.bad++}
pushDiag('源分类：优质 '+String(cls.good)+' / 普通 '+String(cls.mid)+' / 差 '+String(cls.bad)+' / 未测 '+String(cls.unknown)+'（路线 '+capsRoute()+' 的连通耗时与播放记录）')
const qualitySkip=searchScope==='all'?[]:targets.filter(s=>{
if(pinRank(s.file)<999)return false
const c=caps[s.file]
return !!c&&((c.ms??0)>6000||(c.failCount??0)>0)
})
if(qualitySkip.length){
const skipSet=new Set(qualitySkip.map(s=>s.file))
const kept=targets.filter(s=>!skipSet.has(s.file))
targets.splice(0,targets.length,...kept)
pushDiag('优质源过滤：跳过 '+String(qualitySkip.length)+' 个连通性差的源（上次耗时>6s 或失败过），实际搜索 '+String(targets.length)+' 个')
}
const rank=(s:Source)=>{const c=caps[s.file];if(!c)return 1;if(c.searchable===true)return 0;if(c.failCount)return 2;return 1}
targets.sort((a,b)=>rank(a)-rank(b)||((caps[a.file]?.ms??99999)-(caps[b.file]?.ms??99999))) // 同档按上次耗时升序，快的先跑
  // 首败的「内容哈希」在一轮里出现几次 —— 这个数才是判据：
  //   ×N 且只有一个路径 = 同一个文件被搜了 N 遍（排批/切片的问题）；
  //   ×N 而 N 个不同路径 = N 份**内容完全相同**的副本（前端判重没拦住，得看读盘）。
  // 以前标的是「同一路径出现几次」，可排批前已按路径去过重，那个数恒等于 1 ——
  // 于是十几批每批首败同一份源、日志里却一次都没提示过，白查了四个版本。
const hashCount=new Map<string,{n:number,paths:Set<string>}>()
const skipped=sources.length-targets.length
if(!targets.length){
noticeSearch('所有源都被标记为「不可搜索」：到源库展开「全部源」后点「重置」清除后重试')
pushDiag('所有源都已标记为不可搜索，请到源库展开「全部源」后点「重置」清除标记')
putItems([]);setPage(1);setPageCount(1);setTitle('全源搜索：'+key)
return
}
  // token 竞态防护：新会话直接替换旧会话。
const token=++_gsTokenRef.current
const per:Array<null|{ok:boolean;items:CrossItem[];err?:string;ms?:number}>=new Array(targets.length).fill(null)
let doneCount=0,failCount=0
  // 语法错误（编译失败）的源：重试没有意义，直接判死，只在末尾报一次总数。
let synBad=0
  // 桥协议错误（拿回来的不是这批搜索的结果）：不是源的错，一个标记都不许动。
let protoBad=0
  // 同源内重复 id 去重。以前这个集合是「全局」的：不同站点都用 1234 当 vod_id，
  // 谁先返回就把后面同 id 的结果全吞掉 —— 这是「结果莫名其妙少一半」的元凶。
  // 跨源合并交给 mergeCross（按片名合并、保留 __variants 供换源）。
const seen=new Set<string>()
  // 先切段、再给进度：这样用户点下去立刻看到 0/N 和进度条，
  // 而不是盯着一个空结果页等第一批（以前进度只画在「首页」段，切走就看不见）。
putItems([]);setPage(1);setPageCount(1)
setTitle('全源搜索：'+key);setDetail(null);setEpisodes([]);setStage('home');setHistory([]);setHomeTab('result')
showTaskProgress('search',0);showTaskProgress('search',undefined,'准备 '+String(targets.length)+' 个源…'+(dupSkipped?'（已合并 '+String(dupSkipped)+' 个重复源）':''))
  // 标题归一化：小写 + 去空白（全源搜索与单源搜索共用同一条规则）。
const kw=String(key).toLowerCase().replace(/\s+/g,'')
  // 批量搜索：每批固定条数共用一次 Python 进程。
  // 提速三件事：
  //   ① 批更大 —— 进程冷启动是固定开销，24 源/进程比 12 源/进程少一半启动次数，
  //      而单批仍受「单源硬预算」保护，不会被个别死源拖到桥超时；
  //   ② 单源预算 —— 15 秒到点即判死，Python 侧同样
  //      12s 到点即记超时、不等待，慢源不再拖住整批；
  //   ③ 单请求不换腿 —— 请求层「直连 8s + 代理 15s」两跳会让死源成本翻倍，
  //      换出口交给下面「代理重试」那一轮（整源重跑）。
  // 批大小 = 并发 = 48：一批只排一轮。
  // 试过放大到 4 轮（192），真机直接否决：三批都顶到 52s 预算，
  // 每批只通 97/128/153，吞吐从 4.2 源/秒掉到 1.8 源/秒，还丢了结果。
  // 原因是加载是串行的（_load_lock）+ 48 个线程都在 GIL 上抢：
  // 队列一长，单源的「加载」耗时从 9ms 涨到 2.2s（加载合计 426s/192 源），
  // 越排越慢。所以「一批 48、一人一个」反而是这台机器上的最优解，
  // 真正的成本是单源本身的网络耗时（慢源 8–12s），不是批屏障。
const BATCH=48
  // 并发：iOS 上 48 个线程起得来（真机 48/48、起线程 50ms），再高没试过也不敢试
  // （64 个线程直接 RuntimeError）。每批跑在 Shell 的 python
  // 子进程里，进程一退线程全没，所以不必再为「上一批线程没死」留余量。
const CONC=48
  // 不再设降档安全值：diag.log 证明 48 源降到 24 并发后要跑两轮，单源预算仍是 12s，
  // 真机加载慢时第二轮大批源在截止前返回不了 → 整批全灭（降一次就再起不来，
  // 每批补测则耗时翻倍）。失败就记失败，全程保持 48 并发——这是真机唯一通 47/48 的配置。
const PER_SOURCE=8 // 单源预算（秒），与 runtime.py 的 _SEARCH_SOURCE_BUDGET 对齐；9s 足够慢站首响，尾部不再拖整批
  // 流式先出仍然默认关闭：批耗时减半后，首屏从「一批 10s」变成「一批 6s」，
  // 流式能再省下的那几秒不值得再冒一次「整批无输出」的风险。
const LIVE_ON=true // 流式先出：源一完成就上屏，首屏不等整批；通道不通时自动退回整批渲染
  // 一批的预算：轮数 × 单源预算 + 进程启动/收尾余量（按实际并发算轮数）。
  // 轮数不能用「请求的 48 并发」算：diag.log 里同一次搜索前几批起线程 48/48 → 通 47，
  // 线程被前面的批次耗掉后只剩 24/48、25/48、5/48，一批 48 源得分 2–10 轮跑，
  // 而预算还是按 1 轮给的 16s —— 第二轮起跑时预算就见底，后半批全被判
  // 「单源预算 12s 内未返回」。日志里那几批「加载合计 0s · 最慢 0.0s · 快<2s 48/48」
  // 就是铁证：源根本没被跑过（超时记录没有 _ms/_load，统计出来全是 0）。
  // concBudget = 上一批实际起得来的线程数（下限 24、上限 CONC），只影响「算几轮」。
let concBudget=CONC
const batchBudget=(n:number,conc:number)=>{
const eff=Math.max(1,Math.min(conc,concBudget))
return Math.ceil(n/eff)*PER_SOURCE+4
}
  // 流式文件是过程产物：搜索前后各扫一次，别让它们长期堆着
  // （一批一个文件，一次全源搜索十个左右）。目录改成 Documents/VPlayer/live，
  // 与脚本容器分开 —— 早先写在 Script.directory 里，真机上整批无输出。
const clearLive=async()=>{
if(!LIVE_ON)return
const dir=docLiveDir()
if(!dir)return
try{
const raw:any=await FileManager.readDirectory(dir)
for(const n of (Array.isArray(raw)?raw:[])){
const name=String(typeof n==='string'?n:((n&&n.name)||''))
if(name.indexOf('.vh_live_')!==0)continue
try{await FileManager.remove(Path.join(dir,name))}catch(e){}
}
}catch(e){}
}
  // 必须在第一批 Python 起来之前清完：这时还没有文件在被写，删了不会打断流式。
  // （注意顺序：clearLive 是 const 箭头函数，调用点只能在它定义之后，否则 TDZ 报
  // 「Cannot access 'clearLive' before initialization」，最早那版就是这么挂的。）
await clearLive()
  // 熄屏/切后台会让整个 App 被系统挂起：真机 diag.log 里批次 3 正好撞上熄屏，
  // 整批源全被判「预算超时」，通 0。开跑前先向系统要一份后台运行时间。
  // retry=true 表示这是「失败源改用代理」的第二轮：失败不再累计 failCount，
  // 否则一次直连失败 + 一次代理失败会让好源被误标成不可搜。
const absorb=(idx:number,s:Source,res:{ok:boolean;data?:any;error?:string},retry=false)=>{
if(token!==_gsTokenRef.current)return
let entry:{ok:boolean;items:CrossItem[];err?:string;ms?:number}
   // 单源耗时（runtime 的 _ms）：换源列表按它排序，快的排前面。
const sMs=Math.max(0,Number((res as any)?._ms??0))
if(!res.ok){
entry={ok:false,items:[],err:String(res.error??'').slice(0,120),ms:sMs}
    // 桥协议错误必须先拦：一次串 payload 就能把大批源记成「批量搜索无结果」，
    // 两轮下来整个源库都被标成不可搜 —— 那不是源的问题，是桥拿错了 payload。
const authErr=isHostAuthError(res.error)
const proto=!authErr&&/桥协议异常/.test(String(res.error??''))
if(proto)protoBad++
    // 语法错误不是「这次网络不好」：换出口、加并发、再跑一百遍都是同一个错误。
    // 真机上那个全角冒号的源每批都来占一个失败名额，就是因为它只被当成
    // 「失败一次」，要攒够两次才判死 —— 而它的十几份副本各算一条，谁也攒不够。
    // 编译失败直接记成不可搜；源文件改好后到「源库 → 重置」清掉标记即可重探。
const fatal=/SyntaxError|IndentationError|TabError|invalid character|invalid syntax/i.test(String(res.error??''))
    // 本地预算到点（「单源预算 12s 内未返回」）不是网络失败：它是这批没跑完，
    // 换出口也没用。记进 failCount 会把好源标成不可搜，日志还会误报「网络 N 个」。
const localBudget=/单源预算\s*\d+s\s*内未返回|EarlyCutoff/.test(String(res.error??''))
if(proto||authErr){
     // 什么都不记：下一轮还要重搜（源文件、能力标记都保持原样）。
}else if(localBudget){
     // 同样不记：下一轮还会重搜，源文件与能力标记都保持原样。
}else if(fatal&&!retry){
caps[s.file]={searchable:false,checkedAt:Date.now(),failCount:2,why:'syntax'}
failCount++
synBad++
}else if(!retry){
failCount++
     // 失败归因：只有瞬时错误、且宿主已开代理时才记「跳过」：
     // 超时/断连这类「可能是网络抖」的失败，在没开代理时只记一次不计入淘汰，
     // 否则 12s 预算下几个慢站会被误标成永久不可搜，白丢好源。
const transient=/Timeout|URLError|Connection|SSL|socket|超时|网络|gaierror|abort/i.test(String(res.error??''))
const proxyOn=proxyMode==='proxy'||(proxyMode==='auto'&&!!proxyUrl.trim())
if(!transient||proxyOn){
const prev=caps[s.file]?.failCount??0
const fc=prev+1
caps[s.file]={searchable:fc>=2?false:undefined,checkedAt:Date.now(),failCount:fc,why:'net'}
}
}
}else{
const data=res.data??{}
if(data.searchable===false){
     // 仅详情站：与早期实现同口径，记不可搜跳过。
caps[s.file]={searchable:false,checkedAt:Date.now(),failCount:0,why:'detail'}
entry={ok:true,items:[]}
}else{
const list:any[]=Array.isArray(data.list)?data.list:[]
const items:CrossItem[]=[]
for(const v of list){
if(!v)continue
const name=String(v?.vod_name??v?.name??v?.title??'').toLowerCase().replace(/\s+/g,'')
if(name.indexOf(kw)<0)continue
const id=String(v?.vod_id??v?.id??v?.vodId??v?.vod_name??v?.name??'')
if(!id)continue
const sk=s.file+'|'+id
if(seen.has(sk))continue
seen.add(sk)
items.push({...v,__sourceName:s.name,__sourceFile:s.file,__sourceMs:sMs})
}
entry={ok:true,items,ms:sMs}
caps[s.file]={searchable:true,checkedAt:Date.now(),failCount:0,ms:sMs?Math.round((caps[s.file]?.ms??sMs)*0.6+sMs*0.4):caps[s.file]?.ms,playOk:caps[s.file]?.playOk,playBad:caps[s.file]?.playBad}
}
}
per[idx]=entry
   // 第二轮是重搜失败源，不重复计入进度（否则百分比会超过 100%）。
if(!retry)doneCount++
}
  // ===== 流式通道 =====
  // Python 每完成一个源就往 .vh_live_<tag>.jsonl 追加一行 JSON；这里在 await 期间
  // 每 800ms 读一次增量（读的是整文件，太频繁纯耗主线程），把已完成的源先 absorb 进 per 并刷新列表 —— 首屏不必等
  // 整批 48 源跑完，等最前面几个源跑完就能先出结果。
  // 三层保险：
  //   ① 宿主若在执行 Python 期间不跑 timer（一行都读不到），行为与不流式完全一致：
  //      收尾那次 pump 取到全部行，日志里「流式 0/48」能一眼看出没生效；
  //   ② 每个源只 absorb 一次（got），整批返回后只补没到过的，进度不会重复累加；
  //   ③ 读到的不再是上次内容的前缀（同名旧行 / 文件被重写）就整段重来，序号去重兜住。
// 增量刷新节流 2.5s：每次刷新都要全量 mergeCross+重渲染结果列表，
// 放音乐时再叠加旋转/计时重渲染会明显卡顿；批次结束有 force 刷新兜底，进度不丢。
let lastRefresh=0
const refreshResult=(force=false)=>{
if(token!==_gsTokenRef.current)return
const nowMs=Date.now()
if(!force&&nowMs-lastRefresh<2500)return
lastRefresh=nowMs
const m:CrossItem[]=[]
for(const p of per){if(p&&p.ok)m.push(...p.items)}
putItems(thaw(mergeCross(m,key)),true)
showTaskProgress('search',Math.min(100,Math.round((doneCount/Math.max(1,targets.length))*100)))
showTaskProgress('search',undefined,'全源搜索 '+String(doneCount)+'/'+String(targets.length))
}
  // retry=true 表示这是失败源的重搜（现已不用降档；留着这个参数供流式通道兜底）：
  // 重搜的成功/失败不重复计入 failCount，免得把本来能搜的源记成「不可搜」。
const streamBatch=async(idxList:number[],conc:number,retry=false):Promise<{okN:number,hit:number,mark:string}>=>{
const paths=idxList.map(i=>targets[i])
   // 全源搜索保持原 Python 批量通道（成熟路径，真机验证原生并发会拖垮桥授权）；
   // CMS 原生 fetch 只用于单源浏览/搜索/详情/播放。
const cmsMetas=paths.map(()=>null)
const cmsIdx=paths.map((s,i)=>cmsMetas[i]?i:-1).filter(i=>i>=0)
const pyIdx=paths.map((s,i)=>cmsMetas[i]?-1:i).filter(i=>i>=0)
const tag=LIVE_ON?('b'+String(idxList[0])+'_'+String(token)):''
const liveDir=tag?docLiveDir():''
const file=liveDir?Path.join(liveDir,'.vh_live_'+tag+'.jsonl'):''
const got=new Set<number>()
let prevLen=0,prevTail='',tail='',pumping=false,mark=''
const pump=async()=>{
    // 已按停止：不再把这一批的新结果吸进 per，停在哪就是哪（否则收尾后结果还会继续冒出来）。
if(!file||pumping||stopRef.current)return
pumping=true
try{
let text=''
try{text=await FileManager.readAsString(file)}catch(e){text=''}
if(!text)return
// 只记长度与尾部指纹：整文件 startsWith 前缀比对每 800ms 全量扫 MB 级文本。
if(text.length<prevLen||(prevLen>0&&text.slice(Math.max(0,prevLen-64),prevLen)!==prevTail)){prevLen=0;prevTail='';tail=''}
if(text.length<=prevLen)return
const delta=text.slice(prevLen)
prevLen=text.length;prevTail=text.slice(Math.max(0,prevLen-64),prevLen)
const lines=(tail+delta).split('\n')
tail=lines.pop()??''
let fresh=0
for(const ln of lines){
if(!ln)continue
let rec:any=null
try{rec=JSON.parse(ln)}catch(e){continue}
      // 阶段标记行（start / threads / done）：只记录，不当结果用。
if(rec&&rec.t){
if(rec.t==='start')mark='start'
else if(rec.t==='threads')mark='threads '+String(rec.got)+'/'+String(rec.want)+(rec.fail?'（失败 '+String(rec.fail)+'）':'')
else if(rec.t==='done')mark='done'
continue
}
const ri=Number(rec&&rec.i)
const i=pyIdx[ri]
if(i===undefined||got.has(i))continue
got.add(i)
absorb(idxList[i],paths[i],rec.r??{ok:false,error:'无结果'},retry)
fresh++
}
if(fresh)refreshResult()
}finally{pumping=false}
}
   // 流式关闭时不建定时器：这条路径与不开流式时完全一致（只是多传了一个空 tag）。
const iv=file?setInterval(()=>{void pump()},800):null
let results:Array<{ok:boolean;data?:any;error?:string}>|null=null
let err=''
const cmsFallback:number[]=[]
const cmsJobs=cmsIdx.map(async i=>{
const t0=Date.now()
try{
const data=await cmsRequest(cmsMetas[i] as CmsMeta,'search',[key,false,'1'],cmsFetchFn,{...httpHeaders(),timeoutMs:12000})
absorb(idxList[i],paths[i],{ok:true,data,_ms:Date.now()-t0} as any,retry)
got.add(i)
refreshResult()
}catch(e:any){
if(isCmsFallback(e)){cmsFallback.push(i);return}
absorb(idxList[i],paths[i],{ok:false,error:String(e?.message??e),_ms:Date.now()-t0} as any,retry)
got.add(i)
refreshResult()
}
})
try{
if(pyIdx.length){
const pyResults=await searchMany(pyIdx.map(i=>sourcePath(paths[i].file)),key,Math.min(conc,pyIdx.length),undefined,batchBudget(pyIdx.length,conc),file||undefined)
results=paths.map(()=>({ok:false,error:'无结果'}))
pyIdx.forEach((pi,k)=>{if(results)results[pi]=pyResults[k]})
}
}catch(e){
err=String(e).slice(0,120)
}
await Promise.all(cmsJobs)
   // CMS 原生通道网络失败的源：Python 批量回退一次（序号映射同 pyIdx 口径）。
if(cmsFallback.length&&!stopRef.current){
try{
const fbResults=await searchMany(cmsFallback.map(i=>sourcePath(paths[i].file)),key,Math.min(conc,cmsFallback.length),undefined,batchBudget(cmsFallback.length,Math.min(conc,cmsFallback.length)))
cmsFallback.forEach((pi,k)=>{
if(got.has(pi))return
absorb(idxList[pi],paths[pi],fbResults[k]??{ok:false,error:'无结果'},retry)
got.add(pi)
})
refreshResult()
}catch(e){
cmsFallback.forEach(pi=>{
if(got.has(pi))return
absorb(idxList[pi],paths[pi],{ok:false,error:String(e).slice(0,120)},retry)
got.add(pi)
})
}
}
if(iv!==null)clearInterval(iv)
if(file)await pump()
   // 已按停止：这一批就停在这里，不再给没回来的源补「失败」终态
   // （补了会把「没跑到」记成「失败」，还可能在收尾合并之后偷改 per）。
if(stopRef.current)return {okN:0,hit:got.size,mark}
   // 收尾补齐：流式没到过的源（含整批失败）在这里给终态，保证每个源都有结论。
for(let i=0;i<paths.length;i++){
if(!got.has(i))absorb(idxList[i],paths[i],results?results[i]??{ok:false,error:'无结果'}:{ok:false,error:err},retry)
}
let okN=0
for(const i of idxList)if(per[i]?.ok)okN++
return {okN,hit:got.size,mark}
}
let liveHit=0,liveTotal=0,liveWarned=false
let batchNo=0
const agg:Array<{load:number,start:number,span:number}>=[]
  // 超时构成（加载 / 请求 / 未开始）按批累加：这两个数决定下一步怎么修 ——
  // 卡在加载要去治「源在 import 时联网」，卡在请求才是网络出口的事。
const tpAll:Record<string,number>={}
const tpSample:Record<string,{f:string,s:number}>={}
  // 挂起检测：正常批间隔不到 0.2s。若两次之间空了几十秒，就是熄屏/切后台被系统挂起了
  // —— 这时候「本批 0 通」不是源坏了，得在日志里说清楚，别让人去删源。
let prevEnd=Date.now()
let pauseWarned=false
  // 用户点了「停止」：跳出批次循环，跳过兜底复搜与代理重试，直接合并已拿到的结果。
let stopped=false
let authStopped=false
for(let b=0;b<targets.length;b+=BATCH){
if(token!==_gsTokenRef.current)return
while(pauseRef.current&&!stopRef.current&&token===_gsTokenRef.current)await new Promise(r=>setTimeout(r,300))
if(stopRef.current){stopped=true;break}
const slice=targets.slice(b,b+BATCH)
   // 面包屑：崩在搜索里时，下次启动能看到死在「第几批、第几个源」。
crumb('全源搜索第 '+String(Math.floor(b/BATCH)+1)+'/'+String(Math.ceil(targets.length/BATCH))
+' 批（第 '+String(b+1)+'-'+String(b+slice.length)+' 源）')
const t0=Date.now()
const paused=(t0-prevEnd)/1000
if(paused>5&&!pauseWarned){
pauseWarned=true
pushDiag('检测到 '+paused.toFixed(0)+'s 中断（熄屏/切到后台/系统调度）：从第 '
+String(Math.floor(b/BATCH)+1)+' 批继续，已完成批次的结果不受影响')
}
const idxAll=slice.map((_,k)=>b+k)
   // 全程 48 并发、一批只跑一轮：失败就记失败，不再降档补测。
   // diag.log 证明降到 24 后 48 源要分两轮、单源预算仍是 12s，真机加载慢时
   // 第二轮大批源在截止前没返回 → 整批全灭；补测只是把同样的失败再跑一遍、耗时翻倍。
   // 与停止信号 race：按键一停就返回，已到的流式结果保留（Python 那批会在自己的预算内结束）。
// 每批续期失败（TF 掉签等）立刻记 30 天冷却并切小窗：旧写法吞掉
// 失败、下一批再申请，掉签后每批都可能弹一次升级提示。
// 续期走保活串行队列：直调宿主会与音乐/任务的释放交错，
// stop 后续期成功成无主保活泄漏。队列内复核仍有持有者才续。
await keeperEnqueue(async()=>{
if(!keeperOn||keeperMode!=='audio'||(keeperRefsRef.current===0&&!keeperMusicHeldRef.current))return
try{
const renewed=await (globalThis as any).BackgroundKeeper?.keepAlive?.()
if(renewed===false)throw new Error('续期被拒')
}catch(e){
keeperDeny()
if(keeperRefsRef.current>0)keeperPipStart();else{keeperOn=false;keeperMode='none'}
pushDiag('后台保活（音频）续期失败：30 天内不再申请，改用小窗保活')
}
})
const st=await Promise.race([streamBatch(idxAll,Math.min(CONC,slice.length)),stopSig.then(()=>null)])
if(token!==_gsTokenRef.current)return
if(!st||stopRef.current){stopped=true;break}
const cost=(Date.now()-t0)/1000
liveHit+=st.hit;liveTotal+=slice.length
   // 开着流式却整批 0 命中：说明通道没通（或宿主执行 Python 期间不跑 timer），
   // 结果仍然按整批渲染，只是快不起来。只在 LIVE_ON 时提示，免得默认就报错。
if(LIVE_ON&&!st.hit&&!liveWarned&&cost>2){
liveWarned=true
pushDiag('流式未生效（本批 0 命中，标记 '+(st.mark||'无')+'），已按整批结果渲染；不影响搜索结果')
}
refreshResult(true)
batchNo++
   // 宿主授权失效（覆盖安装后旧实例还在跑等）：整批瞬间协议异常，
   // 继续跑完剩余批次只是刷日志，直接停并提示重开脚本。
if(per.some(x=>x&&isHostAuthError(x.err))){
pushDiag('宿主授权已失效（Script execution is no longer authorized）：请完全退出脚本后重新打开再搜')
noticeSearch('脚本授权已失效：请完全退出 VPlayer（上滑关闭）后重新打开，再搜索')
stopped=true;authStopped=true
break
}
if(batchNo===1&&lastSearchChannel()!=='shell')pushDiag('子进程通道未生效（Shell 里跑不起 python），已回退内嵌解释器')
try{
const bt:any=lastBatchStats()
if(bt){
const slow=Array.isArray(bt.slow)?bt.slow.map((x:any)=>((Number(x.ms)/1000).toFixed(1)+'s')):[]
const bf=Array.isArray(bt.bad)&&bt.bad.length?bt.bad[0]:null
for(const x of (Array.isArray(bt.bad)?bt.bad:[])){
if(!x||!x.h)continue
const k=String(x.h)
const rec=hashCount.get(k)??{n:0,paths:new Set<string>()}
rec.n++
if(x.fp)rec.paths.add(String(x.fp))
hashCount.set(k,rec)
}
const bk=bf&&bf.h?(hashCount.get(String(bf.h))?.n??0):0
const bad=bf?(' · 首败 #'+String(bf.i??'-')+' '+String(bf.p||bf.f)
+(bf.h?'·'+String(bf.h):'')+(bk>1?' ×'+String(bk):'')+'：'+String(bf.err).slice(0,56)):''
const fix=Array.isArray(bt.sanitized)&&bt.sanitized.length?(' · 清洗 '+String(bt.sanitized.length)+' 处：'+String(bt.sanitized[0])):''
     // 耗时分布：p50 小、最慢大 = 在陪尾部空等；p50 也有 9s = 源本身就慢。
const dist=(' · p50 '+(Number(bt.p50Ms??0)/1000).toFixed(1)+'s · 快<2s '+String(bt.fast??0)+'/'+String(bt.n??0))
const dupS=bt.dup>0?(' · 同内容跳过 '+String(bt.dup)+'（'+String(bt.dupSample||'')+'）'):''
const tp:any=bt.timeoutPhase||{}
const tpParts=Object.keys(tp).map(k=>k+' '+String(tp[k]))
const tpS=tpParts.length?(' · 超时构成 '+tpParts.join(' / ')):''
     // 并发加载计数：0 说明这一批退回了串行（整批源排在一把锁后面），
     // 与「加载合计」一起看，就能确认并发加载这条路有没有真的生效。
const parS=bt.par!==undefined?(' · 并发加载 '+String(bt.par)+'/'+String(bt.n??0)):''
if(batchNo<=3){
pushDiag('批次 '+String(batchNo)+' 明细（第 '+String(b+1)+'–'+String(b+slice.length)+' 源）：起线程 '+String(bt.startMs??0)+'ms（'+String(bt.threads?.got??0)+'/'+String(bt.threads?.want??0)+'）'
+' · 加载合计 '+String(bt.loadS??0)+'s · 最慢 '+slow.join(' / ')+dist+tpS+parS+dupS+bad+fix)
}
     // 超时构成按批累加：整次搜索结束后给一行，说明「整批 0 通」到底卡在加载还是卡在请求。
for(const k of Object.keys(tp))tpAll[k]=(tpAll[k]??0)+Number(tp[k]||0)
const ts:any=bt.timeoutSample||{}
for(const k of Object.keys(ts))if(!tpSample[k])tpSample[k]={f:String(ts[k]?.f??''),s:Number(ts[k]?.s??0)}
agg.push({load:Number(bt.loadS??0),start:Number(bt.startMs??0),span:Number(bt.spanMs??0)/1000})
     // 线程不够时，把「后续批次按几轮算预算」调整过来：下限 24（再多轮就不是等网络、
     // 是等线程了，继续加预算只会让一批拖到一分钟）。只在变化时写一行，不刷屏。
const gotN=Number(bt.threads?.got||0)
if(gotN>0){
const nb=Math.max(24,Math.min(CONC,gotN))
if(nb!==concBudget){
concBudget=nb
pushDiag('本批只起了 '+String(gotN)+'/'+String(CONC)+' 个线程：后续批次预算改按 '+String(nb)
+' 线程算轮数（'+String(BATCH)+' 源需 '+String(Math.ceil(BATCH/nb))+' 轮），避免第二轮被误判超时')
}
}
}
}catch(e){}
   // 每批一行：真机上「慢在进程启动、慢在死源超时、还是在传输」看这行就够。
   // 「通 N 个」看不出是网络塌了还是源自己坏：失败构成按 网络 / 源 / 预算 / 重复 分桶。
let kindsStr=''
let dupNow=0
try{
const bt2:any=lastBatchStats()
if(bt2)dupNow=Number(bt2.dup||0)
const kd=(bt2&&bt2.kinds)||{}
const parts:Array<string>=[]
for(const k of ['网络','源','预算','重复','其它'])if(kd[k])parts.push(k+' '+String(kd[k]))
if(parts.length)kindsStr='（'+parts.join(' / ')+'）'
}catch(e){}
const okNow=idxAll.filter(i=>per[i]?.ok).length
   // 整批 0 通 + 耗时明显超预算：典型是熄屏被挂起（真机实测批次 44.9s / 通 0）。
   // 这种情况源没被真正搜过，别当失败处理 —— 它们本轮会记为失败。
if(!pauseWarned&&okNow===0&&cost>batchBudget(slice.length,Math.min(CONC,slice.length))+12){
pauseWarned=true
pushDiag('本批通 0 且耗时 '+cost.toFixed(0)+'s 超过预算（疑似熄屏/后台被挂起）：'
+String(slice.length)+' 个源本轮记为失败，先不要删源')
}
const dupStr=dupNow>0?('，同内容跳过 '+String(dupNow)):''
pushDiag('批次 '+String(batchNo)+'/'+String(Math.ceil(targets.length/BATCH))+'：'+String(slice.length)+' 源 / 通 '+String(okNow)
+(LIVE_ON?'，流式 '+String(st.hit)+'/'+String(slice.length):'')+'，并发 '+String(CONC)+'，用时 '+cost.toFixed(1)+'s'
+'，'+(lastSearchChannel()==='shell'?'子进程':'内嵌解释器')+'，失败 '+String(slice.length-okNow)+kindsStr+dupStr)
   // 等等上一批的守护线程真正退出再开下一批。
   // 真机实测：第 1 批 48 源通 47、12.5s；第 2 批通 33、28.1s 顶到预算；
   // 第 3 批通 6、28.0s。同一批大小、同一并发，只有「前面剩了多少线程」在变 ——
   // 预算到点只是让主线程不再等，卡在 socket 上的守护线程还活着，下一批建线程时
   // 跟它们抢 iOS 的线程名额。这里先问一下还剩几个，等它们走完再开工。
   // 子进程通道下线程随进程回收，不必等；内嵌解释器才需要等上一批的线程退出。
if(b+BATCH<targets.length&&lastSearchChannel()!=='shell'){
const tw=Date.now()
let left=0
for(let k=0;k<10;k++){
if(stopRef.current)break
let s2:any=null
try{s2=await threadStats()}catch(e){break}
left=Number(s2?.search??s2?.active??0)
if(left<=2)break
await new Promise<void>(r=>setTimeout(r,800))
}
const waited=(Date.now()-tw)/1000
if(left>2)pushDiag('上一批还有 '+String(left)+' 个线程没退出（等了 '+waited.toFixed(1)+'s），下一批可能变慢')
else if(waited>1.5)pushDiag('等待上一批线程回收 '+waited.toFixed(1)+'s')
}
prevEnd=Date.now()
}
if(synBad)pushDiag('语法错误源 '+String(synBad)+' 个：已直接标记为不可搜（编译失败不是网络问题，重试无意义；源文件修好后到源库展开「全部源」点「重置」重新探测）')
if(protoBad&&!authStopped)pushDiag('桥协议异常 '+String(protoBad)+' 个：这次拿回来的不是搜索结果的 payload（源标记未被改动，重搜即可）')
  // 一行汇总：加载合计 vs 批耗时。加载占比高 = 慢在源加载（GIL 串行，加并发没用）；
  // 批耗时明显大于加载 = 慢在网络尾延迟（少几个极慢的源就能翻倍提速）。
if(agg.length){
const n0=agg.length
const loadAvg=agg.reduce((a,x)=>a+x.load,0)/n0
const spanAvg=agg.reduce((a,x)=>a+x.span,0)/n0
const startAvg=agg.reduce((a,x)=>a+x.start,0)/n0
const share=spanAvg>0?Math.round((loadAvg/spanAvg)*100):0
pushDiag('耗时构成（前 '+String(n0)+' 批平均）：起线程 '+(startAvg/1000).toFixed(2)+'s · 源加载 '+loadAvg.toFixed(1)+'s · 批耗时 '+spanAvg.toFixed(1)+'s（加载占 '+String(share)+'%）')
}
{
const ks=Object.keys(tpAll)
const parts=ks.map(k=>k+' '+String(tpAll[k]))
const tot=ks.reduce((a,k)=>a+Number(tpAll[k]||0),0)
if(tot>0){
const smp=Object.keys(tpSample).map(k=>k+'：'+String(tpSample[k].f)+' 已 '+String(tpSample[k].s)+'s').join('；')
pushDiag('超时构成（共 '+String(tot)+' 个）：'+parts.join(' / ')+(smp?'（'+smp+'）':''))
}
}
  // 兜底复搜已下架：复搜才通的源播放大概率也卡，不值得再花 20s+。
  // 直连失败的源改用代理再搜一轮。实测同一订阅：直连 18 条 / 代理 43 条，
  // 差的正是这批「直连被墙、或劫持后返回空页」的源——它们在单个请求层面换腿
  // 检测不出来（状态码仍是 200），只能整源换出口重跑。
  // 只在「自动」且填了代理地址时做：用户明确选「直连」就不偷偷走代理。
let recovered=0
  // 只重试「像网络问题」的失败（超时 / 连不上 / 403 等）。源自身的代码错误
  // （ValueError、KeyError…）换出口也一样会错，重跑只是白等 12 秒。
const canRetryErr=(msg:string)=>/Timeout|URLError|HTTPError|SSL|Connection|socket|网络|超时|40[13]|45[12]|5\d\d/i.test(String(msg??''))
const retryIdxs=per.map((p,i)=>(p&&!p.ok?i:-1)).filter(i=>i>=0&&canRetryErr(String(per[i]?.err??''))).slice(0,48)
if(retryIdxs.length&&proxyUrl.trim()&&proxyMode==='auto'&&!stopRef.current){
for(let b=0;b<retryIdxs.length;b+=BATCH){
if(token!==_gsTokenRef.current||stopRef.current)break
const slice=retryIdxs.slice(b,b+BATCH)
showTaskProgress('search',undefined,'代理重试 '+String(Math.min(b+slice.length,retryIdxs.length))+'/'+String(retryIdxs.length))
let rr:Array<{ok:boolean;data?:any;error?:string}>
try{
const got=await Promise.race([searchMany(slice.map(i=>sourcePath(targets[i].file)),key,Math.min(CONC,slice.length),{proxyMode:'proxy'},batchBudget(slice.length,Math.min(CONC,slice.length))),stopSig.then(()=>null)])
rr=got??slice.map(()=>({ok:false,error:'已停止'}))
}catch(e){
rr=slice.map(()=>({ok:false,error:String(e).slice(0,120)}))
}
if(stopRef.current)break
for(let i=0;i<slice.length;i++){
const idx=slice[i]
const wasOk=per[idx]?.ok===true
absorb(idx,targets[idx],rr[i]??{ok:false,error:'无结果'},true)
if(!wasOk&&per[idx]?.ok)recovered++
}
if(token!==_gsTokenRef.current)return
const after:CrossItem[]=[]
for(const p of per){if(p&&p.ok)after.push(...p.items)}
putItems(thaw(mergeCross(after,key)),true)
}
}
saveCaps(caps)
  // 最终汇总
const merged:CrossItem[]=[]
for(const p of per){if(p&&p.ok)merged.push(...p.items)}
const mergedView=mergeCross(merged,key)
  // 收尾也保留当前页：搜完不该把正在看第 3 页的人弹回第 1 页。
putItems(thaw(mergedView),true);setPage(1);setPageCount(1)
  // 存进短时记忆：下次同一个关键词直接拿这份结果（含每条的来源与源站列表）。
  // 0 条不记：那次可能是网络/代理一时不通，再搜一次应当真的重跑，而不是复用一个空结果。
  // 中途停下的不算：这份结果只跑了一部分，存进去等于让下次同一个关键词拿半份结果。
if(mergedView.length&&!stopped){setGsKey(gsNorm(key));setGsAt(Date.now());gsPut(key,'全源搜索：'+key,mergedView)}
const stillFail=per.filter(p=>p&&!p.ok).length
const unsearchable=sources.filter(s=>caps[s.file]?.searchable===false).length
pushDiag((stopped?'全源搜索已停止':'全源搜索完成')+'：'+String(merged.length)+' 条命中，合并同名后 '+String(mergedView.length)+' 部（'
+(stopped?'已跑 '+String(batchNo)+'/'+String(Math.ceil(targets.length/BATCH))+' 批，':'遍历 '+String(targets.length)+' 个源')
+(unsearchable?'，跳过 '+String(unsearchable)+' 个已知不可搜':'')
+(dupSkipped?'，合并 '+String(dupSkipped)+' 个重复源':'')
+'，'+String(stillFail)+' 个源失败'+(recovered?'，其中 '+String(recovered)+' 个经代理重试恢复':'')
+(LIVE_ON?'；流式先到 '+String(liveHit)+'/'+String(liveTotal)+' 个源':'')+'）')
  // 「跳过 12 个已知不可搜」这句以前是个黑箱：用户只看到 12 个源不见了，不知道是源坏了
  // 还是站点本来就没搜索接口。按 why 拆开：detail=仅详情站（正常，仍能浏览），
  // syntax=编译不过（该删），net=网络反复失败（可能是外部原因）。
if(unsearchable){
const byWhy={detail:0,syntax:0,net:0,other:0}
for(const s of sources){
if(caps[s.file]?.searchable!==false)continue
const w=caps[s.file]?.why
if(w==='detail')byWhy.detail++
else if(w==='syntax')byWhy.syntax++
else if(w==='net')byWhy.net++
else byWhy.other++
}
pushDiag('不可搜 '+String(unsearchable)+' 个的构成：仅详情站（源没给搜索接口）'+String(byWhy.detail)
+' / 编译不过 '+String(byWhy.syntax)+' / 网络失败 '+String(byWhy.net)
+(byWhy.other?' / 旧标记 '+String(byWhy.other):'')
+(byWhy.syntax?'；编译不过的可到源库展开「全部源」后点「坏源」一键删掉'
:'；仅详情站仍能在首页浏览、点开看详情，只是不支持关键词搜索（与早期实现同口径）'))
}
void clearLive()
  // 失败原因聚合：只报「N 个源失败」没法定位（曾经把「源文件路径失效」
  // 也写成「连不上」，用户按提示去填代理当然没用）。这里把 TOP3 原因打进日志。
const errCount:Record<string,number>={}
for(const pp of per){
if(pp&&!pp.ok){
const k=String(pp.err??'未知错误').replace(/\s+/g,' ').slice(0,90)
errCount[k]=(errCount[k]||0)+1
}
}
const errTop=Object.entries(errCount).sort((x,y)=>y[1]-x[1]).slice(0,3)
const netFail=per.filter(pp=>pp&&!pp.ok&&canRetryErr(String(pp.err??''))).length
  // 0 条时给出可行动的方向，而不是让用户对着空结果页猜。
  // 中途停下不算「0 命中失败」：没跑到的源根本没搜过，别报成源的问题。
if(!merged.length&&!stopped){
const pathBad=/不在允许的源目录|No such file|FileNotFoundError|PermissionError/i.test(String(errTop[0]?.[0]??''))
noticeSearch(pathBad?'0 条命中：源文件路径失效（源库有条目但文件读不到），到设置「通用」页看诊断日志，重新导入一次即可'
:stillFail?'0 条命中：'+String(stillFail)+' 个源搜索失败，到设置「通用」页看诊断日志，检查系统代理（TUN）开关与节点后重试'
:'0 条命中：换个关键词试试，或确认源本身有这部资源')
}
  // 停止后的可见反馈：说明停在第几批、已跑完的源结果都留着，再点一次全源搜索会重新遍历。
if(stopped&&!authStopped){
const doneBatches=batchNo
noticeSearch('已停止：跑完 '+String(doneBatches)+'/'+String(Math.ceil(targets.length/BATCH))+' 批，这些源的结果已保留')
}
if(errTop.length&&!authStopped)pushDiag('失败原因 TOP'+String(errTop.length)+'：'+errTop.map(e=>String(e[1])+'× '+e[0]).join('  |  '))
  // 还有源直连不通：直接告诉用户下一步怎么做，不用去翻诊断猜。
if(stillFail&&!authStopped){
   // 只说还剩多少源连不上：后面那句「去填代理」既占屏又常常不对（有的源本来就失效），
   // 真正的动因和明细都在日志文件里。
if(netFail*2>=stillFail)pushDiag('仍有 '+String(stillFail)+' 个源连不上')
else pushDiag('仍有 '+String(stillFail)+' 个源失败，且不是网络问题（见上方失败原因 TOP）')
}
try{
const rep=[...hashCount.entries()].filter(e=>e[1].n>1).sort((a,b)=>b[1].n-a[1].n)[0]
if(rep){
const ps=[...rep[1].paths]
pushDiag('同内容失败累计 ×'+String(rep[1].n)+'（哈希 '+rep[0]+'）：涉及 '+String(ps.length)+' 个不同路径'
+(ps.length===1?'，是同一个文件被搜了 '+String(rep[1].n)+' 遍（排批/切片的问题）':'，是 '+String(ps.length)+' 份内容完全相同的副本（如 '+ps[0].split('/').slice(-2).join('/')+' = '+(ps[1]||'').split('/').slice(-2).join('/')+'）'))
}
}catch(e){}
clearTaskProgress('search')
stopRef.current=false;setStopping(false);pauseRef.current=false;setSearchPaused(false)
crumbDone()
}
async function openCategory(c:any){
setMode({kind:'category',tid:String(c.type_id),name:String(c.type_name??'分类')})
const data=(await req(source,'category',[String(c.type_id),'1',false,{}]))??{}
putItems(thaw(data.list??[]));setPage(1);setPageCount(Math.max(1,Number(data.pagecount??1)))
setTitle(String(c.type_name??'分类'));setDetail(null);setEpisodes([]);setStage('home');setHistory([]);setHomeTab('result')
setGsKey('');setGsAt(0)
pushDiag(String(c.type_name??'分类')+'：'+String((data.list??[]).length)+' 条')
}
 // 从指定源站取详情与选集：同名合并后由用户点选源站时调用，单源结果也走这条。
async function detailFrom(src:Source,vodId:string,locate?:FollowEntry):Promise<boolean>{
if(demoBlocked(src)){diagDemoBlocked('detail');return false}
const detailStartedAt=Date.now()
const my=++detailSeq.current
setDetailErr('');setDetailWait('')
let done=false
const soft=setTimeout(()=>{
if(done||my!==detailSeq.current)return
setDetailWait(String(src.name)+' 返回较慢，仍在等待…（最多再等 33 秒）')
},DETAIL_TIMEOUT)
let data:any
try{
data=await withTimeout(req(src,'detail',[[String(vodId)]]),DETAIL_GIVEUP,
String(src.name)+' 获取剧集超时')
}catch(e:any){
done=true;clearTimeout(soft)
   // 等待期间用户又点了别的源站：这次的结果/报错一律作废，别盖到新选区上。
if(my!==detailSeq.current)return false
setDetailWait('')
const raw=String(e?.raw??e?.message??e)
setDetailErr(friendlyErr(raw))
throw e
}
done=true;clearTimeout(soft)
if(my!==detailSeq.current)return false
setDetailWait('')
const v=data?.list?.[0];if(!v)throw new SourceError('source','详情为空'+diagHint('详情'))
const eps=parseEpisodes(v);setDetail(thaw(v));setEpisodes(thaw(eps))
diagTiming('详情·取选集',detailStartedAt,String(eps.length)+' 集')
  // 追剧定位：优先同线路同集名，其次同线路序号，再退集名/旧 epIndex；定位到就切线路+翻页+标记。
let located:Episode|null=null
if(locate&&(locate.epName||locate.flag)){
const usableEps=eps.filter(e=>!!e.id)
located=usableEps.find(e=>e.flag===locate.flag&&e.name===locate.epName)
??(locate.flag&&locate.lineIndex!=null?usableEps.filter(e=>e.flag===locate.flag)[locate.lineIndex]:undefined)
??usableEps.find(e=>e.name===locate.epName)
??(locate.epIndex!=null?usableEps[Math.min(locate.epIndex,usableEps.length-1)]:undefined)
??null
}
if(located){
const inLine=eps.filter(e=>!!e.id&&e.flag===(located as Episode).flag)
const ordinal=Math.max(0,epArrange(inLine).indexOf(located))
setLine((located as Episode).flag)
setEpPage(Math.floor(ordinal/epGrid(deviceWidth()).page)+1)
setFollowMark({file:src.file,vodId:String(vodId),flag:(located as Episode).flag,epName:(located as Episode).name})
pushDiag('追剧定位：'+(located as Episode).flag+' · 《'+(located as Episode).name+'》')
}else{
setLine(bestLine(eps));setEpPage(1);setEpFilter('');setFollowMark(null)
}
  // 详情拿到了但一集都没解析出来：明确说清楚，别让用户对着空白详情页猜。
if(!eps.length)pushDiag('详情已返回但没有选集（'+src.name+'）：可能是该源详情页结构变化，或该源只提供搜索不提供选集')
  // 按 vodId 查历史：同一部剧上次看到第几集，自动定位并提示。
const histAll=loadHistory();const last=histAll.find(h=>h.vodId===String(vodId)&&h.sourceFile===src.file&&h.epIndex<eps.length)||histAll.find(h=>h.vodId===String(vodId)&&!h.sourceFile&&h.epIndex<eps.length)
const mark=String(v.vod_remarks??'')
if(last)pushDiag((mark?mark+'　':'')+'上次看到第 '+(last.epIndex+1)+' 集《'+last.epName+'》')
else pushDiag(String(v.vod_remarks??'')||('目录 '+String(eps.length)+' 集'))
  // 已经在详情页里换源/点源站时不要再压一层返回栈：否则「← 返回」要按两次才回到列表。
  // 加载期间切过子 tab：stage 已退回 home。当前正停在「发现」就直接恢复详情；
  // 停在别的子 tab/模块则记悬挂，回「发现」时再恢复，选集不丢、不回退结果页。
if(stageRef.current!=='detail'){
if(drawerRef.current==='home'&&videoSubRef.current==='discover'){detailSuspendedRef.current=false;setStage('detail')}
else detailSuspendedRef.current=true
}else detailSuspendedRef.current=false
return true
}
// 用户点了某个源站：只有这时才真正请求这个源（此前一个源都不碰）。
async function openVariant(v:any){
const file=String(v?.file??'')
if(demoBlockedFile(file)){diagDemoBlocked('换源候选');return}
const src=sources.find(s=>s.file===file)
if(!src)throw new SourceError('source','该源已不存在（'+file+'），请到源库重新导入后重搜')
setDetailSource(src)
setPickPending(false)
 // 勾完源站就收起展开的源列表、把选集顶上来：这是「选源 → 看选集」的主线，
 // 别让用户勾完还留在一屏按钮里找选集在哪。
setVsOpen(false)
detailSuspendedRef.current=true
pushDiag('取选集：'+String(src.name))
 // detailFrom 返回 false = 等待期间又点了别的源站，这次结果已作废：不要再把人拽去选集。
if(!await detailFrom(src,String(v?.item?.vod_id??'')))return
setEpFocus(true)
}
// 源站列表：详情页的「换源」与播放中的「换源」共用同一套排序与重名标号。
// ① 用户置顶的源（★）无条件排最前，置顶之间的先后按置顶顺序；
// ② 上次搜索的连通耗时（快的在前 —— 慢源就算通，播起来也大概率卡）；
// ③ 以前搜通过的 → 没测过的 → 已知搜不通的（与源库共用 sourceCaps）；④ 站名。
function srcStations():Array<{v:any,nm:string,ms:number}>{
const capsAll=capsView
const msOf=(v:any)=>Number(v?.item?.__sourceMs??0)||1e9
const rank=(v:any)=>{
const c=capsAll[v.file]
if(c&&c.searchable===false&&c.why!=='detail')return 2
if(c&&c.searchable===true)return 0
if(c&&c.failCount)return 2
return 1
}
 // 站名去掉 .py 后缀与「[动漫]」这类分组前缀；同名站补序号，否则一排「360 资源」分不清。
const base=(v:any)=>String(v.name??'').replace(/\.(py|json|js)$/i,'').replace(/^\s*\[[^\]]*\]\s*/,'').trim()||'未命名'
const pinOf=(v:any)=>pinRank(String(v?.file??''))
const playRank=(v:any)=>{const c=capsAll[v.file];if(!c)return 1;if((c.playBad??0)>(c.playOk??0))return 2;if((c.playOk??0)>0)return 0;return 1}
const list:Array<{v:any,nm:string,ms:number}>=[]
const seen:Record<string,number>={}
for(const v of [...variants].filter(v=>!demoBlockedFile(String(v?.file??''))).sort((a,b)=>pinOf(a)-pinOf(b)||playRank(a)-playRank(b)||msOf(a)-msOf(b)||rank(a)-rank(b)||base(a).localeCompare(base(b)))){
const key=base(v).slice(0,9)
seen[key]=(seen[key]??0)+1
const nm=seen[key]>1?key+'·'+String(seen[key]):key
  // ★ 只用来肉眼区分「置顶」，排序已由 pinOf 排好，不必再挤站名的字。
list.push({v,nm:(pinOf(v)<999?'★':'')+nm,ms:msOf(v)})
}
return list
}
// 播放中换源：这个源卡住/播不出来时，就地换另一个源接着播同一集。
// 不退出播放器、不清进度（切换前先把当前进度落盘）；优先接同一集，
// 找不到同名集就按原序号夹到新源的范围里。
async function switchSource(v:any){
const file=String(v?.file??'')
if(demoBlockedFile(file)){diagDemoBlocked('播放中换源');return}
if(!(globalThis as any).__vpTriedFiles)(globalThis as any).__vpTriedFiles=new Set<string>()
const tried=(globalThis as any).__vpTriedFiles as Set<string>
if(active.current)tried.add(active.current.source.file)
tried.add(file)
const src=sources.find(s=>s.file===file)
if(!src)throw new SourceError('source','该源已不存在（'+file+'），请到源库重新导入后重搜')
const a=active.current
const at=a?a.index:0
const epName=a?a.episodes[at]?.name??'':''
const vodId=String(v?.item?.vod_id??'')
save()
const data=await req(src,'detail',[[vodId]])
const vv=data?.list?.[0]
if(!vv)throw new SourceError('source','该源详情为空（'+src.name+'），换一个源站试试')
const eps=parseEpisodes(vv)
if(!eps.length)throw new SourceError('source','该源没有返回选集（'+src.name+'），换一个源站试试')
let ni=epName?eps.findIndex(e=>e.name===epName):-1
if(ni<0)ni=Math.min(at,eps.length-1)
setDetailSource(src);setPickPending(false)
setDetail(thaw(vv));setEpisodes(thaw(eps));setLine(bestLine(eps))
const inLineNi=epArrange(eps.filter(e=>!!e.id&&e.flag===eps[ni].flag)).indexOf(eps[ni])
setEpPage(Math.floor(Math.max(0,inLineNi)/epGrid(deviceWidth()).page)+1);setVsOpen(false);setSwOpen(false);setPlayErr('')
 // 播放中换源：追剧条目跟着迁到新源，后续进度由 play/save 同步。
if(a&&followRef.current.some(f=>f.sourceFile===a.source.file&&f.vodId===String(a.vodId))){
saveFollow(followRef.current.map(f=>f.sourceFile===a.source.file&&f.vodId===String(a.vodId)
?{...f,sourceFile:src.file,sourceName:src.name,vodId,title:String(vv.vod_name??f.title)}:f))
}
pushDiag('播放中换源：'+src.name+' · 第 '+String(ni+1)+' 集《'+eps[ni].name+'》')
await play(src,eps,ni,String(vv.vod_name??''),0,vodId)
}
async function open(item:any){
// 加载开始即记悬挂：中途切 tab/模块，回来恢复详情而非结果页。
detailSuspendedRef.current=true
pauseSearch()
  // 全源结果的详情必须走它自己的源：结果来自几十个源，若仍用当前源
  // （常见是内置源）去请求别人的 vod_id，会直接抛「目录不可用」。
const ownFile=String((item as CrossItem).__sourceFile??'')
if(ownFile&&demoBlockedFile(ownFile)){diagDemoBlocked('打开结果');return}
const own=ownFile?sources.find(s=>s.file===ownFile):null
  // 同名合并带过来的「其他源站」，详情页里可用于选择与切换源站。
const vs=(Array.isArray((item as any).__variants)?thaw((item as any).__variants):[])
.filter((v:any)=>!demoBlockedFile(String(v?.file??'')))
setVariants(vs)
  // 换了部剧就把上一部的「展开全部」收回去，否则新剧一进来就是几十个按钮。
setVsOpen(false)
  // 上一部剧的超时提示与「选集焦点」不能带进来。
  // 「当前播放第几集」同理：新剧还没播，标题不能挂着上一部的集数。
setDetailErr('');setPlayErr('');setEpFocus(false);setPlayEp('')
  // 同名合并（好几个源都有这部）：进去先不碰任何源，只显示这部片和源站列表，
  // 用户点了哪个源站才去取它的详情与选集。免得一进来就默认挑一个慢源去请求，
  // 也免得几十个源同时被打开。
if(vs.length>1){
setPickPending(true)
setDetail(thaw({...item}))
setEpisodes([]);setLine('默认');setEpPage(1);setEpFilter('');setPlayEp('')
pushDiag('同名合并 '+String(vs.length)+' 个源站：先在详情页选一个源站，再取选集')
detailSuspendedRef.current=false
go('detail')
return
}
setPickPending(false)
  // 带源标记却找不到该源（源已删除/重导入换了文件名）：明确报错，
  // 不要退回当前源——那会拿别的源请求这个 vod_id，报出误导性的「目录不可用」。
if(ownFile&&!own)throw new SourceError('source','该结果的源已不存在（'+ownFile+'），请到源库重新导入后重搜')
const src=own??source
setDetailSource(src)
await detailFrom(src,String(item.vod_id))
}
 // 追剧收藏开关：详情页当前剧（待选源站时用结果自带的源标记）。
function followTarget():{file:string,name:string,vodId:string}|null{
const vodId=String(detail?.vod_id??'')
  // 播放中收藏：以实际在播的源为准。detailSource 可能残留初始值（示例源），
  // 拿它记追剧，之后点开就会去示例源取详情、报 demo.py 不存在。
const act=active.current
if(playing&&act&&act.vodId&&(!vodId||String(act.vodId)===vodId))
return {file:act.source.file,name:act.source.name,vodId:String(act.vodId)}
if(!vodId){
const a=active.current
if(playing&&a&&a.vodId)return {file:a.source.file,name:a.source.name,vodId:String(a.vodId)}
return null
}
if(pickPending){
const file=String(detail?.__sourceFile??'')
if(!file)return null
return {file,name:String(detail?.__sourceName??sources.find(x=>x.file===file)?.name??''),vodId}
}
if(demoBlocked(detailSource))return null
return {file:detailSource.file,name:detailSource.name,vodId}
}
function isFollowing():boolean{
const t=followTarget();if(!t)return false
return followRef.current.some(f=>f.sourceFile===t.file&&f.vodId===t.vodId)
}
function toggleFollow(){
const t=followTarget();if(!t)return
if(isFollowing()){
saveFollow(followRef.current.filter(f=>!(f.sourceFile===t.file&&f.vodId===t.vodId)))
noticeDiscover('已取消追剧：'+String(detail?.vod_name??active.current?.title??''))
return
}
const a=active.current
const playingThis=playing&&a&&a.source.file===t.file&&String(a.vodId)===t.vodId
const histAll2=loadHistory();const last=histAll2.find(h=>h.vodId===t.vodId&&h.sourceFile===t.file)||histAll2.find(h=>h.vodId===t.vodId&&!h.sourceFile)
const entry:FollowEntry={vodId:t.vodId,title:String(detail?.vod_name??a?.title??'未命名'),sourceName:t.name,sourceFile:t.file,
pic:String(detail?.vod_pic??''),addedAt:Date.now(),
...(last?{epIndex:last.epIndex,epName:last.epName}:{})}
saveFollow([entry,...followRef.current])
  // 播放中收藏：立刻把当前集/线路/位置记进条目。
if(playingThis)syncFollowProgress(true)
noticeDiscover('已加入追剧：'+entry.title)
}
async function openFollow(f:FollowEntry){
if(demoBlockedFile(f.sourceFile)){
purgeDeletedDemoRefs()
noticeFollow('示例源已删除，这条追剧已清理，可重新搜索收藏「'+f.title+'」')
diagDemoBlocked('追剧')
return
}
  // 旧版本可能把追剧源误记成示例源（detailSource 初始值）：示例源只有 demo-* 的剧，
  // 对不上就别真去调用，提示重新收藏，免得播放后冒出 demo.py 不存在的报错。
if(f.sourceFile===bi.file&&!/^demo-/.test(String(f.vodId))){
noticeFollow('这条追剧记录的源信息已失效，请取消收藏后从搜索结果重新收藏「'+f.title+'」')
pushDiag('追剧打开失败：源误记为示例源 '+f.title);return
}
const src=sources.find(x=>x.file===f.sourceFile)
if(!src){noticeFollow('该源已删除，无法打开「'+f.title+'」；可取消收藏后重新搜索');pushDiag('追剧打开失败：源已删除 '+f.sourceFile);return}
setDetailSource(src);setVariants([]);setPickPending(false);setVsOpen(false)
setDetailErr('');setPlayErr('');setPlayEp('')
if(await detailFrom(src,f.vodId,f))setEpFocus(true)
}
 // 续播历史：按 vodId 反查详情后从 epIndex 起播。
async function resumeFrom(h:HistoryEntry){
if(h.sourceFile&&demoBlockedFile(h.sourceFile)){purgeDeletedDemoRefs();diagDemoBlocked('历史续播');return}
  // 脏数据兜底：旧版本误把单集 vid（v1_xxx）当 vodId 写进历史，这种数据没法反查 series_id，直接跳过并清理。
if(!h.vodId||/^v\d+_/.test(h.vodId)){
const cleaned=loadHistory().filter(x=>!(x.vodId===h.vodId&&(x.sourceFile||'')===(h.sourceFile||'')))
Storage.set('history',cleaned);setHistoryList(cleaned)
throw new Error('旧历史记录已失效（'+(h.title??'')+'），请重新打开剧集')
}
  // 续播必须回到当时那个源：全源结果可能来自任意源，用当前源反查必然「详情为空」。
const own=h.sourceFile&&!(h.sourceFile===bi.file&&!/^demo-/.test(String(h.vodId)))
?sources.find(s=>s.file===h.sourceFile):null
if(!own)throw new Error('这条历史记录的源已不存在，请重新搜索打开「'+(h.title??'')+'」')
const src=own
setDetailSource(src)
setVariants([])
const data=await req(src,'detail',[[h.vodId]])
const v=data?.list?.[0];if(!v)throw new SourceError('source','历史记录失效，详情为空'+diagHint('详情'))
const eps=parseEpisodes(v);setDetail(thaw(v));setEpisodes(thaw(eps));setLine(bestLine(eps));setEpPage(1);setEpFilter('');go('detail')
const i=Math.min(h.epIndex,eps.length-1)
void task('play',()=>play(src,eps,i,h.title,h.seconds,h.vodId))
}
 // 自检：只跑 home → category → detail → play 四步，跳过 search（多数源不支持），减少串行 Python 调用避免 JSContext 超时。
 // 源文件自检：Python 侧逐个确认「路径在白名单 + 文件存在 + 能打开」。
 // 覆盖安装 / 换目录后最容易出问题的就是这一层，而界面只会显示「全部源失败」。
async function checkSourceFiles(){
const paths=sources.filter(s=>s.file!==bi.file).map(s=>sourcePath(s.file))
const r=await checkSources(paths)
if(!r.bad.length){pushDiag('源文件自检：'+String(r.checked)+' 个全部可读（源目录 '+srcDirNow()+'）');noticeMine('源文件检查通过：'+String(r.checked)+' 个全部可读');return}
pushDiag('源文件自检：'+String(r.checked)+' 个中 '+String(r.bad.length)+' 个读不到')
for(const b of r.bad.slice(0,6))pushDiag('  ✗ '+String(b.path).split('/').pop()+'：'+b.reason)
if(r.bad.length>6)pushDiag('  …其余 '+(r.bad.length-6)+' 个同类问题')
pushDiag('Python 允许的源目录：'+r.roots.join('  ,  '))
noticeMine('有 '+String(r.bad.length)+' 个源文件读不到，原因见设置「通用」页诊断日志（多半重新导入即可）')
}
async function selfCheck(){
const steps:string[]=[]
let step='首页'
try{
const h=await req(source,'home',[false]);steps.push('分类 '+String((h?.class??[]).length))
   // 自检拿到的分类同步到 UI「分类」段，用户能直接看到。
   // 深拷贝避免 Scripting 冻结对象导致 setState 触发 callEffects readonly 错误。
setCategories(thaw(h?.class??[]))
   // 首页推荐列表直接可用就不再调 category，省一次 Python 调用。
let list:any[]=thaw(h?.list??[])
if(list.length)steps.push('首页推荐 '+String(list.length)+' 条')
   // 首页列表为空（示例源以外的不少源就是这样）才走第一个分类兜底。
if(!list.length){
const c=(h?.class??[])[0]
if(!c)throw new Error('首页无分类也无推荐内容')
step='分类'
const cat=await req(source,'category',[String(c.type_id),'1',false,{}])
list=cat?.list??[]
steps.push('分类「'+String(c.type_name??c.type_id)+'」'+String(list.length)+' 条')
}
if(!list.length)throw new Error('首页推荐和分类都没有可测内容（看设置「通用」页诊断日志里的 [diag]：若显示 403/超时/SSLError，说明站点被墙或反爬，请检查系统代理（TUN）后重试）')
const d=await req(source,'detail',[[String(list[0].vod_id)]])
const v=d?.list?.[0];if(!v)throw new Error('详情为空')
const eps=parseEpisodes(v)
if(!eps.length)throw new Error('目录为空')
steps.push('目录 '+String(eps.length)+' 集 / '+String(eps.map(e=>e.flag).filter((f,i,all)=>all.indexOf(f)===i).length)+' 线路')
step='取流'
const pl=await req(source,'play',[eps[0].flag,eps[0].id,[]])
steps.push(Number(pl?.parse??0)!==0?'取流 需二次解析':('取流 '+(pl?.url?'OK':'失败')))
pushDiag('自检通过：'+steps.join(' · '))
noticeMine('自检通过：'+steps.join(' · '))
}catch(e){
const done=steps.length?'（已通过：'+steps.join(' · ')+'）':''
pushDiag('自检在「'+step+'」失败：'+String(e)+done)
noticeMine('自检在「'+step+'」失败：'+String((e as any)?.message??e))
}
}
// 线路按「直链比例」排序：直链线路不用再解析播放页，播放成功率高得多，先摆上来。
// 轻常驻：选集派生（线路统计/标签/重排）只在视频详情页构造，
// 其它模块/子 tab 期间不为隐藏的详情页算一遍；播放仓状态（active/player）不受影响。
const needDetail=drawer==='home'&&stage==='detail'
// 详情派生缓存：线路统计对每条线路全表扫描+逐集正则、选集重排全量排序，
// 此前每次根渲染重算（播放/进度/通知都陪跑）。按 episodes 引用+line 缓存，
// 集表或线路不变直接复用；episodes 每次详情加载都是新数组，引用即版本。
const detailDerivedRef=useRef<any>(null)
if(needDetail&&(!detailDerivedRef.current||detailDerivedRef.current.eps!==episodes||detailDerivedRef.current.line!==line)){
const flagsAll=episodes.map(e=>e.flag).filter((f,i,all)=>all.indexOf(f)===i)
const flagStat:Record<string,{ok:number,total:number,r:number}>={}
for(const f of flagsAll){const d=lineDirect(episodes,f);flagStat[f]={ok:d.ok,total:d.total,r:d.total?d.ok/d.total:0}}
const usable=episodes.filter(e=>!!e.id)
detailDerivedRef.current={eps:episodes,line,flags:[...flagsAll].sort((a,b)=>flagStat[b].r-flagStat[a].r),flagStat,usable,shown:epArrange(usable.filter(e=>e.flag===line))}
}
const flags=needDetail?detailDerivedRef.current.flags:[]
const flagStat:Record<string,{ok:number,total:number,r:number}>=needDetail?detailDerivedRef.current.flagStat:{}
// 没有播放地址的集点了必然报「源未返回 HTTP 视频地址」，干脆不画成按钮。
const usable=needDetail?detailDerivedRef.current.usable:[]
const epNoUrl=episodes.length-usable.length
// 显示顺序自动重排（去重+按集号升序+番外靠后，见 share.epArrange）；播放按对象定位不受影响。
const shown=needDetail?detailDerivedRef.current.shown:[]
 // 手动切换线路：只改选集列表不算生效——正在播放时要把当前集换到新线路接着播
 // （同名集优先，找不到按该线路内序号），并保留播放位置。
const switchLine=(f:string)=>{
setLine(f);setEpPage(1);setEpFilter('')
pushDiag('手动切换线路：'+f)
const a=active.current
if(!playing||!a||a.source.file!==detailSource.file)return
const cur=a.episodes[a.index]
if(!cur||cur.flag===f)return
const inLine=usable.filter(e=>e.flag===f)
if(!inLine.length)return
const ordinal=a.episodes.filter(e=>e.flag===cur.flag).indexOf(cur)
const target=inLine.find(e=>e.name===cur.name)??inLine[Math.min(Math.max(ordinal,0),inLine.length-1)]
const pos=playPosition()
pushDiag('切换线路续播：'+cur.name+' → '+f+' 的 '+target.name+'，位置 '+String(Math.floor(pos))+' 秒')
void task('play',()=>play(detailSource,usable,usable.indexOf(target),String(detail?.vod_name??a.title),pos,String(detail?.vod_id??a.vodId)))
}
const curStat=flagStat[line]??{ok:0,total:0,r:0}
 // 剧集网格按设备：手机 4 列 48 集/页原样，iPad 宽屏 8 列 96 集/页（labels.epGrid）。
const epG=epGrid(deviceWidth())
const epPairsRef=useRef<any>(null)
if(needDetail&&(!epPairsRef.current||epPairsRef.current.shown!==shown)){
const epAllLabels=epLabels(shown.map(e=>e.name))
epPairsRef.current={shown,pairs:shown.map((e,i)=>({e:e,label:epAllLabels[i]}))}
}
const epPairs=epPairsRef.current?epPairsRef.current.pairs:[]
const epQ=needDetail?epFilter.trim().toLowerCase():''
const epShownPairs=epQ?epPairs.filter(x=>(x.e.name+' '+x.label).toLowerCase().indexOf(epQ)>=0):epPairs
const epPageCount=Math.max(1,Math.ceil(epShownPairs.length/epG.page))
 // 集数变少（切线路/换剧）时页码可能越界，夹到合法范围，避免翻出空白页。
const epPageSafe=Math.min(Math.max(1,epPage),epPageCount)
const epStart=(epPageSafe-1)*epG.page
const shownLimited=epShownPairs.slice(epStart,epStart+epG.page)
 // 标签规范化（含同名剧集退回序号）在 labels.ts，纯函数，离线可测。
 // 按整条线路全量算再配对切片：翻页/筛选后「第49集」仍是第49集，不会从「第1集」重来。
 // 高亮：正在播放的集，或追剧打开定位到的上次播放集。
const markEp=(e:Episode)=>{
const a=active.current
if(playing&&a&&a.source.file===detailSource.file&&String(a.vodId)===String(detail?.vod_id??'')
&&e.flag===(a.flag??a.episodes[a.index]?.flag)&&e.name===a.episodes[a.index]?.name)return true
return !!(followMark&&followMark.file===detailSource.file&&followMark.vodId===String(detail?.vod_id??'')
&&e.flag===followMark.flag&&e.name===followMark.epName)
}
 // 源库过滤：按名称大小写不敏感包含；空串不过滤。
 // 置顶的源排最前（稳定排序，其余保持源库原顺序）：几百条里置顶的那几个要一眼能找到。
const needLib=drawer==='home'&&(videoSub==='mine'||homePick)
// 源库过滤+置顶排序缓存：几百源 filter+sort 此前每渲染重跑，导入进度 tick 期间陪跑每一 tick。
const libDerivedRef=useRef<any>(null)
if(needLib&&(!libDerivedRef.current||libDerivedRef.current.sources!==sources||libDerivedRef.current.filter!==libFilter||libDerivedRef.current.pins!==pins||libDerivedRef.current.siteMap!==siteMap)){
libDerivedRef.current={sources,filter:libFilter,pins,siteMap,list:(libFilter.trim()?sources.filter(s=>s.name.toLowerCase().indexOf(libFilter.trim().toLowerCase())>=0||(siteMap[s.file]?.host??'').indexOf(libFilter.trim().toLowerCase())>=0):sources)
.slice().sort((a,b)=>pinRank(a.file)-pinRank(b.file))}
}
const filteredSources=needLib?libDerivedRef.current.list:[]
 // 全部源翻页：每页 50 条。几百条一次全渲染会吃爆内存（真机在源库页闪退过），
 // 翻页后每页只画 50 行，过滤/置顶顺序不变。
const LIB_PAGE=50
const libPages=Math.max(1,Math.ceil(filteredSources.length/LIB_PAGE))
const libPageCur=Math.min(libPage,libPages-1)
const libShown=filteredSources.slice(libPageCur*LIB_PAGE,libPageCur*LIB_PAGE+LIB_PAGE)
const libPager=libPages>1?<VpPager label={'第 '+String(libPageCur+1)+' / '+String(libPages)+' 页 · 共 '+String(filteredSources.length)+' 条'} prevDisabled={libPageCur<=0} nextDisabled={libPageCur>=libPages-1} onPrev={()=>setLibPage(libPageCur-1)} onNext={()=>setLibPage(libPageCur+1)}/>:null
// 只统计「还在源库里」的置顶：删掉的源不必把标题上的数字撑大。
const pinsLive=needLib?(()=>{const files=new Set(sources.map(s=>s.file));return pins.filter(f=>files.has(f)).length})():0
const siteGroups=(needLib&&videoSub==='mine')?(()=>{const map=new Map<string,{site:string,kind:string,names:string[]}>();const unparsed:string[]=[]
for(const src of sources){if(src.file===bi.file)continue;const hit=siteMap[src.file]
if(!hit){unparsed.push(src.name);continue}
const g=map.get(hit.site);if(g)g.names.push(src.name);else map.set(hit.site,{site:hit.site,kind:hit.kind,names:[src.name]})}
return {groups:[...map.values()],unparsed}})():{groups:[],unparsed:[]}
const siteRows=siteGroups.groups.filter(g=>!siteFilter.trim()||g.site.toLowerCase().indexOf(siteFilter.trim().toLowerCase())>=0||g.names.some(n=>n.toLowerCase().indexOf(siteFilter.trim().toLowerCase())>=0))
const sitePages=Math.max(1,Math.ceil(siteRows.length/LIB_PAGE))
const sitePageCur=Math.min(sitePage,sitePages-1)
const siteShown=siteRows.slice(sitePageCur*LIB_PAGE,sitePageCur*LIB_PAGE+LIB_PAGE)
const siteParsed=needLib?sources.filter(s=>s.file!==bi.file&&siteMap[s.file]).length:0
const siteTotal=needLib?Math.max(0,sources.length-(sources.some(s=>s.file===bi.file)?1:0)):0
  // 「搜索」段就地换源与源库全部源共用同一套翻页（每页 50 条）与过滤。
const pickFiltered=filteredSources // 与源库共用过滤+置顶排序，不再同表算第二遍
const pickPages=Math.max(1,Math.ceil(pickFiltered.length/LIB_PAGE))
const pickPageCur=Math.min(Math.max(0,libPage),pickPages-1)
const homePickShown=pickFiltered.slice(pickPageCur*LIB_PAGE,pickPageCur*LIB_PAGE+LIB_PAGE)
const pickPager=pickPages>1?<VpPager label={'第 '+String(pickPageCur+1)+' / '+String(pickPages)+' 页 · 共 '+String(pickFiltered.length)+' 条'} prevDisabled={pickPageCur<=0} nextDisabled={pickPageCur>=pickPages-1} onPrev={()=>setLibPage(pickPageCur-1)} onNext={()=>setLibPage(pickPageCur+1)}/>:null
// 源库首页只标「当前源」：具体切哪个源统一在「全部源」展开后的列表里点。
// （早先在这里摆过一排源名按钮，与展开列表重复，已经删掉。）
 // 用户自己导入的源数（不含内置示例源）：全删只清这批，按钮的文案与是否可点都用它。
const userSourceCount=siteTotal||Math.max(0,sources.length-(sources.some(s=>s.file===bi.file)?1:0))
 // 能力标记整棵树读一次：之前在每行里各调一次 loadCaps()，源一多每次渲染要读几百次 Storage。
const capsView=needLib?loadCapsReadonly():{}
 // 编译不过的源（why=syntax）：只有这类才值得「清理坏源」，站点不支持搜索的不算。
const badSrcCount=needLib?sources.filter(s=>s.file!==bi.file&&capsView[s.file]?.why==='syntax').length:0
 // 播放器里「换源」按钮的文案：单源结果时不该摆一个点不动的按钮，多源时显示源站数。
const swTitle=variants.length>1?(swOpen?'收起换源':'换源 '+String(variants.length)):'换源'
const playingView=playing?[
  // 搜索/分类有结果时自动切到 result 内容态，底部子 tab 同步到「发现」（结果区归发现）。
<Section key="vpPlayingSection">
{videoPlayerView()}
<HStack spacing={10}>
{/* 纯图标排：文字钮窄屏换行竖排，含义走无障碍标签，换源数并入标签。 */}
<VpIconButton icon="backward.end.fill" label="上一集" disabled={busy.play} action={()=>{const a=active.current;if(a&&a.index>0)void task('play',()=>play(a.source,a.episodes,a.index-1,a.title,0,a.vodId))}}/>
<VpIconButton icon="forward.end.fill" label="下一集" disabled={busy.play} action={()=>{const a=active.current;if(a&&a.index+1<a.episodes.length)void task('play',()=>play(a.source,a.episodes,a.index+1,a.title,0,a.vodId))}}/>
<VpIconButton icon="arrow.triangle.2.circlepath" label={swTitle} selected={swOpen} disabled={variants.length<2} action={()=>setSwOpen(!swOpen)}/>
{followTarget()?<VpIconButton icon={isFollowing()?'heart.fill':'heart'} label={isFollowing()?'取消收藏':'收藏'} selected={isFollowing()} action={toggleFollow}/>:null}
{stage!=='detail'&&episodes.length?<VpIconButton icon="list.bullet.rectangle" label="选集" action={()=>{setVideoSub('discover');setHomeTab(items.length?'result':'category');setStage('detail')}}/>:null}
<Spacer/>
<VpIconButton icon="chevron.down" label="收起" action={()=>{
     // 「收起」= 结束这次观看：停播并回到列表。搜索结果不在这里清 ——
     // 除非用户再搜一次，全源结果要一直留着，回来还能接着点别的剧。
save();generation.current++;releasePlayback('video');setPipAllowed(false);pauseVideoPlayback();setSwOpen(false);setPlayErr('');setPlayEp('');try{player.stop()}catch(e){}setPlaying(false)
const keep=homeTab==='result'&&items.length>0
if(keep){setDetail(null);setEpisodes([]);setHistory([]);setStage('home')}
else{
setDetail(null);setEpisodes([]);setHistory([]);setStage('home');setHomeTab('home')
void task('browse',browse)
}
}}/>
</HStack>
{!playErr&&playWait?<VpStatus busy text={playWait} color="systemOrange"/>:null}
{playErr?<VpStatus icon="exclamationmark.triangle.fill" text={playErr} color="systemRed"/>:null}
{swOpen&&variants.length>1?(function(){
const keyOf=(v:any)=>String(v.file)+'|'+String(v.item?.vod_id)
const curKey=String(detailSource.file)+'|'+String(detail?.vod_id)
const list=srcStations()
    // 全部列出来：卡住的源往往排在后面，只给前 12 个等于逼用户退出去再找一遍。
return <VStack alignment="leading" spacing={6}>
<Text font="caption" foregroundStyle={VP_SECONDARY}>{'正在用：'+String(detailSource.name??'')+'，共 '+String(list.length)+' 个源站。点哪个就地换哪个，接着播同一集（找不到同名集就按原序号）。'}</Text>
{chunk(list,2).map((row,ri)=><HStack key={'sw'+String(ri)} spacing={8}>
{row.map(x=>{
const cur=keyOf(x.v)===curKey
       // 仅详情站（why=detail）不是坏源，别打 ✕ —— 它只是不提供搜索，详情照样能开。
const dead=capsView[x.v.file]?.searchable===false&&capsView[x.v.file]?.why!=='detail'
       // 耗时放在按钮后面：既看得出排序依据，也不至于把站名挤掉。
const msTxt=x.ms<1e9?((x.ms/1000).toFixed(1)+'s'):''
return <HStack key={'swb'+keyOf(x.v)} spacing={4}>
<Button title={(cur?'✓ ':'')+x.nm+(dead?' ✕':'')} accessibilityLabel={x.nm+(dead?'，不可搜索':'')} accessibilityAddTraits={cur?'isSelected':undefined} buttonStyle={cur?'borderedProminent':'bordered'} controlSize="small" frame={{width:146,height:44}} disabled={busy.play} action={vpGuarded(()=>{if(cur)return;void task('play',()=>switchSource(x.v))})}/>
{msTxt?<Text font="caption2" foregroundStyle={VP_SECONDARY} frame={{width:30}} lineLimit={1}>{msTxt}</Text>:null}
</HStack>
})}
</HStack>)}
</VStack>
})():null}
</Section>
]:[]
 // 追剧就地筛选：按剧名/源名包含，空串不过滤（与源库过滤同口径）。
const followKey=followFilter.trim().toLowerCase()
const followAll=(drawer==='home'&&videoSub!=='mine')?(followKey?followList.filter(f=>(f.title+' '+f.sourceName).toLowerCase().indexOf(followKey)>=0):followList):[]
const followShown=followAll.slice(0,followLimit)
// 轻常驻（视图构造层）：以下各模块视图只在成为当前抽屉/子 tab 时才构造 JSX 树，
// 隐藏模块返回空数组——状态都在 App 层仓里，切回来原样恢复，不丢搜索/播放/队列。
// 此前每次渲染（搜索进度、日志、播放状态变化）都要把全部模块的视图树构造一遍。
const browseView=(drawer==='home'&&stage!=='detail'&&videoSub!=='mine')?[
<Section>
{/* 视频导航只用底部子 tab（返回/搜索/发现/追剧/我的），不再叠加顶部五段控件重复切换。 */}
{noticeRow('home:'+videoSub)}
{busy.detail?<VpStatus busy text="正在打开详情、取选集…" color="systemOrange"/>:null}
{busy.play?<VpStatus busy text="正在解析播放地址…" color="systemOrange"/>:null}
{busy.result?(function(){
const sp=progressMap.search
const pct=sp?String(sp.pct)+'%':''
const label=stopping?'正在停止…':searchPaused?'搜索已暂停（返回结果列表后继续）':(((sp&&sp.label)||'搜索中…')+(pct&&!stopping?'  '+pct:''))
return <HStack spacing={8}>
<ProgressView progressViewStyle="circular"/>
<Text font="caption" foregroundStyle={VP_STATUS.systemOrange}>{label}</Text>
<Spacer/>
<Button title={stopping?'停止中…':'停止'} buttonStyle="bordered" role="destructive" disabled={stopping} action={()=>{
      // 同一帧做三件事：亮「停止中…」、置标记、放掉「等批次返回」的 await。
setStopping(true);stopRef.current=true;_gsTokenRef.current++ // 停止即作废后台批次，收尾复位 stopRef 后旧 pump 不得恢复写 UI
if(stopSignalRef.current)stopSignalRef.current()
      // 停止即回搜索内容态（子 tab 同步到「搜索」），并让 List 重建回顶部看搜索框；已到手的结果留在「发现」。
setHomeTab('home');jumpTop()
}}/>
</HStack>
})():null}
{busy.result&&keeperStatusText(keeperUi)?<HStack spacing={8}>
<Text font="caption2" foregroundStyle={VP_SECONDARY}>{keeperStatusText(keeperUi)}</Text>
<Spacer/>
{keeperUi==='pip-closed'||keeperUi==='pip-failed'?<Button title="重新开启" buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>pipCtl.reopen()}/>:null}
</HStack>:null}
   {/* 进度条只读 lib（导入/清理/备份）：搜索进度只在上面搜索行一份，不再双显；备份/还原的 version 不进视频页。 */}
{progressMap.lib?<VStack alignment="leading" spacing={6}>
<VpProgress label={progressMap.lib.label} pct={progressMap.lib.pct}/>
{keeperStatusText(keeperUi)?<HStack spacing={8}><Text font="caption2" foregroundStyle={VP_SECONDARY}>{keeperStatusText(keeperUi)}</Text><Spacer/>{keeperUi==='pip-closed'||keeperUi==='pip-failed'?<Button title="重新开启" buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>pipCtl.reopen()}/>:null}</HStack>:null}
</VStack>:null}
</Section>,
homeTab==='home'?<Section>
<VpHead title="搜索" subtitle={'当前源：'+source.name}/>
    {/* 胶囊内清除 = 放弃当前搜索：清关键词、清模式、回到「搜索」段（原 ✕ 语义不变）。 */}
<VpSearch title="搜索剧名" value={query} onChanged={setQuery} onClear={()=>{setQuery('');setMode(null);noticeSearch('');setHomePick(false);setHomeTab('home')}}/>
{busy.result?null:<Picker title="搜索范围" pickerStyle="menu" value={searchScope} onChanged={(v:string)=>{setSearchScope(v);Storage.set('vpScope',v)}}>
<Text tag="quality">优质源</Text>
<Text tag="all">所有源</Text>
</Picker>}
{busy.result?null:<HStack spacing={8}>
    {/* 选源：就地展开抽屉，只列视频源。 */}
<Button title={homePick?'收起':'选源'} buttonStyle="bordered" action={()=>{
setLibFilter('');setLibPage(0)
setHomePick(!homePick)
pushDiag(homePick?'选源：收起抽屉':'选源：展开抽屉')
}}/>
    {/* 测试 = 重新拉当前源分类并跳到分类页，验证源通不通。 */}
<Button title="测试" buttonStyle="bordered" disabled={busy.browse||busy.result} action={()=>{setMode(null);noticeSearch('');setHomePick(false);void task('browse',()=>browse(true))}}/>
<Button title="搜当前源" buttonStyle="bordered" disabled={busy.browse||busy.result} action={()=>{setHomePick(false);void task('result',search)}}/>
<Button title="全源搜索" buttonStyle="borderedProminent" disabled={busy.browse||busy.result} action={()=>{setHomePick(false);void task('result',crossSearch)}}/>
</HStack>}
{searchHist.length&&!busy.result?<VStack alignment="leading" spacing={6}>
<HStack spacing={8}>
<Text font="caption" foregroundStyle={VP_SECONDARY}>搜索历史</Text>
<Spacer/>
<Button title={confirmClearSearch?'确认清除':'清除'} buttonStyle="bordered" controlSize="small" frame={{height:44}} role="destructive" action={()=>{if(!confirmClearSearch){setConfirmClearSearch(true);return}setConfirmClearSearch(false);Storage.set('vpSearchHistory',[]);setSearchHist([]);pushDiag('搜索历史已清除')}}/>
</HStack>
{chunk(searchHist,4).map((row,ri)=><HStack key={'sh'+String(ri)} spacing={8}>
{row.map(w=><VpChip key={w} title={w.length>8?w.slice(0,8)+'…':w} icon="clock" action={()=>{setQuery(w);setHomePick(false);void task('result',()=>crossSearch(false,w))}}/>)}
</HStack>)}
</VStack>:null}
   {/* 就地换源列表：与源库全部源共用每页 50 条翻页，过滤框在第一行。 */}
{homePick&&!busy.result?<VStack alignment="leading" spacing={6}>
<Text font="caption2" foregroundStyle={VP_SECONDARY}>{'当前源：'+source.name}</Text>
<VpSearch title="按名称或源站域名过滤" value={libFilter} onChanged={(v:string)=>{setLibFilter(v);setLibPage(0)}} onClear={()=>{setLibFilter('');setLibPage(0)}}/>
{pickPager}
{homePickShown.length?homePickShown.map(s=><Button key={s.file} title={(source.file===s.file?'✓ ':'')+s.name} buttonStyle="bordered" disabled={busy.lib} action={()=>pickHomeSource(s)}/>):(libFilter.trim()?<VpEmpty icon="magnifyingglass" title="没有匹配的源" desc={'没有名称或域名包含「'+libFilter.trim()+'」的源，换个关键词或清除筛选。'} actionTitle="清除筛选" actionIcon="xmark.circle" action={()=>{setLibFilter('');setLibPage(0)}}/>:<VpEmpty icon="tray" title="暂无视频源" desc="源库还是空的：到底部「我的」导入源文件或订阅链接，导入后就能在这里选源搜索。"/>)}
<Text font="caption2" foregroundStyle={VP_SECONDARY}>
{'共 '+String(pickFiltered.length)+' 个源'+(libFilter.trim()?'（已按「'+libFilter.trim()+'」过滤）':'，点名字即切换')}
</Text>
{pickPager}
</VStack>:null}
</Section>:null,
homeTab==='follow'?<Section>
<VpHead title="追剧" subtitle="收藏的剧，点开接着看" right={followList.length?String(followList.length)+' 部':''}/>
{followList.length>6?<VpSearch title="筛选追剧（剧名或源名）" value={followFilter} onChanged={(v:string)=>{setFollowFilter(v);setFollowLimit(60)}} onClear={()=>{setFollowFilter('');setFollowLimit(60)}}/>:null}
{followShown.length?followShown.map(f=><HStack key={f.sourceFile+'|'+f.vodId} spacing={8}>
<Button buttonStyle="borderless" accessibilityLabel={f.title+'，'+f.sourceName} accessibilityHint="轻点两下接着看" action={vpGuarded(()=>void taskDetail(()=>openFollow(f)))}>
<HStack spacing={8} contentShape="rect">
{f.pic&&vpCoverGate.shouldLoad(f.pic)?<Image imageUrl={coverThumbUrl(f.pic,120)} resizable scaleToFill frame={{width:44,height:60}} clipShape={{type:'rect',cornerRadius:8} as any}/>:<VStack frame={{width:44,height:60}} background={{style:VP_TRACK,shape:{type:'rect',cornerRadius:8}} as any}><Image systemName="play.rectangle" foregroundStyle={VP_SECONDARY} accessibilityHidden={true}/></VStack>}
<VStack alignment="leading" spacing={2}>
<Text font="callout" fontWeight="semibold" foregroundStyle={VP_PRIMARY}>{f.title}</Text>
<Text font="caption" foregroundStyle={VP_SECONDARY}>{f.sourceName+(f.flag?' · '+lineLabel(f.flag,0):'')+(f.epName?' · 看到《'+f.epName+'》':'')}</Text>
</VStack>
<Spacer/>
<Text font="caption" foregroundStyle={VP_SECONDARY} accessibilityHidden={true}>{'›'}</Text>
</HStack>
</Button>
<Button title="取消" buttonStyle="bordered" controlSize="small" frame={{height:44}} role="destructive" action={()=>{saveFollow(followRef.current.filter(x=>!(x.sourceFile===f.sourceFile&&x.vodId===f.vodId)));noticeFollow('已取消追剧：'+f.title)}}/>
</HStack>):(followList.length?<VpEmpty icon="magnifyingglass" title="没有匹配的追剧" desc={'没有剧名或源名包含「'+followFilter.trim()+'」的收藏。'} actionTitle="清除筛选" actionIcon="xmark.circle" action={()=>setFollowFilter('')}/>:<VpEmpty icon="heart" title="暂无追剧收藏" desc="在详情页或播放器点「收藏」，剧会出现在这里，点开直接接着上次的集数看。" actionTitle="去搜索" actionIcon="magnifyingglass" action={()=>setHomeTab('home')}/>)}
{followAll.length>followShown.length?<Button title={'显示更多（已显示 '+String(followShown.length)+' / '+String(followAll.length)+'）'} buttonStyle="bordered" action={()=>setFollowLimit(followLimit+60)}/>:null}
</Section>:null,
homeTab==='follow'||homeTab==='history'?<Section>
<VpHead title="观看历史" subtitle="点一条从上次的位置接着播" right={historyList.length?String(Math.min(10,historyList.length))+' 条':''}/>
{historyList.length?<HStack spacing={8}>
<Button title={confirmClearHistory?'确认清空历史':'清空历史'} buttonStyle="bordered" frame={{height:44}} role="destructive" action={()=>{if(!confirmClearHistory){setConfirmClearHistory(true);return}setConfirmClearHistory(false);Storage.set('history',[]);setHistoryList([]);pushDiag('观看历史已清空')}}/>
</HStack>:null}
{historyList.length?historyList.slice(0,10).map(h=><Button key={h.vodId+'-'+String(h.updatedAt)} buttonStyle="borderless" disabled={busy.play} accessibilityLabel={h.title+'，'+h.sourceName+'，看到第'+String(h.epIndex+1)+'集'} accessibilityHint="轻点两下接着播" action={vpGuarded(()=>void task('play',()=>resumeFrom(h)))}>
<HStack spacing={10} contentShape="rect">
<Image systemName="clock.arrow.circlepath" foregroundStyle={VP_ACCENT} accessibilityHidden={true}/>
<VStack alignment="leading" spacing={4}>
<Text font="callout" fontWeight="semibold" foregroundStyle={VP_PRIMARY}>{h.title}</Text>
<Text font="caption" foregroundStyle={VP_SECONDARY}>{(h.sourceName?h.sourceName+' · ':'')+'第'+String(h.epIndex+1)+'集《'+h.epName+'》'+(h.updatedAt?' · '+hhmm(h.updatedAt):'')}</Text>
</VStack>
<Spacer/>
<Text font="caption" foregroundStyle={VP_SECONDARY} accessibilityHidden={true}>{'›'}</Text>
</HStack>
</Button>):<VpEmpty icon="clock" title="暂无历史记录" desc="播过的剧会出现在这里，下次点开直接从上次的位置接着播。" actionTitle="去搜索" actionIcon="magnifyingglass" action={()=>setHomeTab('home')}/>}
</Section>:null,
((homeTab==='category'||homeTab==='result')&&(categories.length||!items.length))?<Section>
<VpHead title="发现" subtitle={categories.length?'当前源：'+source.name+' · 分类':'全源搜索、分类与首页推荐结果都在这里'} right={categories.length?String(categories.length)+' 类':''}/>
{categories.length?<VStack alignment="leading" spacing={8}>
{chunk(categories,3).map((row,ri)=><HStack key={String(ri)} spacing={8}>
{row.map((c,ci)=><Button key={String(c.type_id??ci)} buttonStyle="bordered" title={String(c.type_name??'')} disabled={busy.browse||busy.result} action={vpGuarded(()=>void task('result',()=>openCategory(c)))}/>)}
</HStack>)}
</VStack>:<VpEmpty icon="safari" title="暂无结果" desc="还没有搜索或浏览结果：到底部「搜索」全源搜索，或选源点「测试」加载分类与首页推荐，结果都会出现在这里。" actionTitle="去搜索" actionIcon="magnifyingglass" action={()=>setHomeTab('home')}/>}
</Section>:null,
homeTab==='result'?(function(){
   // 两种翻页分工，界面上永远只有一套：
   //  · 全源结果（gsKey 有值 / 没走单源 mode）：所有结果都在内存里，按 RES_PAGE 本地切片翻页；
   //  · 单源搜索/分类（mode!=null）：源自己分页，一次只回一页，用源侧的页码翻页。
   // 之前全源结果既给「显示更多」又给源侧翻页，源侧 pageCount 常是 1 → 翻页点了没反应。
   // 全源搜索（mode.kind==='cross'，含搜索进行中）与缓存的 gsKey 结果都在内存里，
   // 一律本地分页 —— 以前用「!gsKey」判断，搜索途中还没写 gsKey，于是被当成单源结果，
   // 整份结果不分页地铺出来，等搜完才突然变成每页 30 条。
const local=!!gsKey||(mode!=null&&mode.kind==='cross')
   // 结果就地筛选：只过滤已到手的结果（全源=全部、单源=本页），不重新请求；
   // 换一批结果时 putItems 已清筛选，不会把新结果藏起来。
const resQ=resFilter.trim().toLowerCase()
const resShown=resQ?items.filter(v=>String(v.vod_name??'').toLowerCase().indexOf(resQ)>=0):items
const total=local?Math.max(1,Math.ceil(resShown.length/RES_PAGE)):Math.max(1,pageCount)
const cur=local?Math.min(Math.max(1,resPage),total):Math.min(Math.max(1,page),total)
const grid=resultGrid()
const rows=chunk(local?resShown.slice((cur-1)*RES_PAGE,cur*RES_PAGE):resShown,grid.cols)
const srcBusy=busy.result&&!local
const down=srcBusy||(local?cur>=total:cur>=pageCount)
return <Section>
<HStack spacing={8}>
<VStack alignment="leading" spacing={2}>
<Text font="title3" fontWeight="bold" foregroundStyle={VP_PRIMARY} accessibilityHeading="h2">{title}</Text>
<Text font="caption" foregroundStyle={VP_SECONDARY}>{String(items.length)+' 部'+(resFilter.trim()?' · 筛选后 '+String(resShown.length)+' 部':'')+(busy.result?' · 搜索中…':'')}</Text>
</VStack>
<Spacer/>
{gsKey?<Button title="重搜" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.browse||busy.result} action={()=>void task('result',()=>crossSearch(true))}/>:null}
</HStack>
{items.length>8||resFilter?<VpSearch title={local?'筛选结果（剧名）':'筛选本页结果（剧名）'} value={resFilter} onChanged={(v:string)=>{setResFilter(v);setResPage(1)}} onClear={()=>{setResFilter('');setResPage(1)}}/>:null}
{resShown.length?<VStack alignment="leading" spacing={12}>
{rows.map((row,ri)=><HStack key={String(cur)+'-'+String(ri)} alignment="top" spacing={16}>
{row.map((v,ci)=>{
      // 封面/剧名/源数三块全部定宽：剧名长短不再撑开列宽，也不会把封面挤成不同尺寸
      // （之前整列宽度由最长的那行文字决定，同一排两张封面的显示大小就不一样）。
const vs=(v as CrossItem).__variants
const vn=Array.isArray(vs)?vs.length:0
      // 列内居中：剧名按钮与「N 个源」在封面正下方对齐，不会一块靠左一块居中。
return <VStack key={String(v.vod_id??ri*grid.cols+ci)} alignment="center" spacing={4} frame={{width:grid.w}}>
      {/* 封面框定宽定高：无封面时同样占位，两列卡片不会高低错位。
          封面本身就是最大命中区，必须与剧名钮同动作：只点剧名才开详情时，
          点封面毫无反应最像「触控不灵敏」。 */}
<Button buttonStyle="borderless" accessibilityLabel={String(v.vod_name??'未命名')} accessibilityHint="轻点两下打开详情" action={vpGuarded(()=>void taskDetail(()=>open(v)))}>
{v.vod_pic&&vpCoverGate.shouldLoad(String(v.vod_pic))
?<Image imageUrl={coverThumbUrl(String(v.vod_pic),grid.w*2)} resizable scaleToFill frame={{width:grid.w,height:grid.h}} clipShape={{type:'rect',cornerRadius:12} as any}/>
:<VStack alignment="center" spacing={6} frame={{width:grid.w,height:grid.h}} contentShape="rect" background={{style:VP_TRACK,shape:{type:'rect',cornerRadius:12}} as any}>
<Image systemName="play.rectangle" foregroundStyle={VP_SECONDARY} accessibilityHidden={true}/>
<Text font="caption" foregroundStyle={VP_SECONDARY}>（无封面）</Text>
</VStack>}
</Button>
      {/* 剧名区固定两行高：单行剧名与同排的多行剧名底边对齐，下一排封面不会被顶歪。 */}
<Button title={shortName(String(v.vod_name??'未命名'))} buttonStyle="bordered" controlSize="small" frame={{width:grid.w,height:CARD_TITLE_H}} action={vpGuarded(()=>void taskDetail(()=>open(v)))}/>
      {/* 剧名下面一行元信息：备注（更新至/清晰度等）+「几个源」；来源文件名与集数在详情页。 */}
{(v.vod_remarks||vn>0)?<Text font="caption2" foregroundStyle={VP_SECONDARY} frame={{width:grid.w}} multilineTextAlignment="center">{(v.vod_remarks?String(v.vod_remarks).slice(0,12):'')+(v.vod_remarks&&vn>0?' · ':'')+(vn>0?String(vn)+' 个源':'')}</Text>:null}
</VStack>
})}
</HStack>)}
    {/* 只有一页就不显示翻页条：点了没反应的分页比没有更让人困惑。 */}
{total>1?<VpPager label={'第 '+String(cur)+' / '+String(total)+' 页'} prevDisabled={srcBusy||cur<=1} nextDisabled={down} onPrev={()=>{jumpTop();if(local)setResPage(cur-1);else void task('result',()=>loadPage(page-1))}} onNext={()=>{jumpTop();if(local)setResPage(cur+1);else void task('result',()=>loadPage(page+1))}}/>:null}
</VStack>:(busy.result?<VpStatus busy text="正在搜索，结果会陆续出现…" color="systemOrange"/>:(resFilter.trim()?<VpEmpty icon="magnifyingglass" title="没有匹配的结果" desc={'结果里没有剧名包含「'+resFilter.trim()+'」的剧，清除筛选看全部。'} actionTitle="清除筛选" actionIcon="xmark.circle" action={()=>{setResFilter('');setResPage(1)}}/>:<VpEmpty icon="film" title="暂无结果" desc="到底部「搜索」搜剧名或点「测试」加载当前源分类与首页资源，结果都会显示在这里。" actionTitle="去搜索" actionIcon="magnifyingglass" action={()=>setHomeTab('home')}/>))}
</Section>
})():null
]:[]
 // 详情元信息：备注/年份/地区/类型/演员，有什么拼什么（源站字段不齐是常态）。
const detailMeta=detail?[detail.vod_remarks,detail.vod_year,detail.vod_area,detail.vod_type_name||detail.type_name,detail.vod_actor].map((x:any)=>String(x??'').trim()).filter(Boolean).join(' · '):''
const detailView=needDetail?[
  // 播放时隐藏详情（剧名/简介/返回键），但选集仍显示方便切集；播放器里只剩「收起」负责回列表。
  // 选完源（epFocus）后只留一行「返回 + 剧名」：简介有十几行，留着它选集就得往下滑两屏，
  // 返回入口也不能丢（不然想退回列表只能先点展开换源）。
!playing&&epFocus?<Section>
<HStack spacing={8}>
<Button title="← 返回" buttonStyle="bordered" controlSize="small" frame={{height:44}} action={back}/>
<Text font="body" fontWeight="bold" foregroundStyle={VP_PRIMARY}>{String(detail?.vod_name??'')}</Text>
<Spacer/>
{followTarget()?<Button title={isFollowing()?'取消收藏':'收藏'} buttonStyle="bordered" controlSize="small" frame={{height:44}} action={toggleFollow}/>:null}
{variants.length>1?<Button title="换源" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.play} action={()=>setEpFocus(false)}/>:null}
</HStack>
</Section>:null,
!playing&&!epFocus?<Section>
<HStack spacing={8}>
<Button title="← 返回" buttonStyle="bordered" action={back}/>
<Spacer/>
{followTarget()?<Button title={isFollowing()?'取消收藏':'收藏'} buttonStyle="bordered" action={toggleFollow}/>:null}
</HStack>
<HStack>
{detail&&detail.vod_pic&&vpCoverGate.shouldLoad(String(detail.vod_pic))?<Image imageUrl={coverThumbUrl(String(detail.vod_pic),192)} resizable scaleToFill frame={{width:96,height:132}} clipShape={{type:'rect',cornerRadius:12} as any}/>:null}
<VStack alignment="leading" spacing={6}>
<Text font="title3" fontWeight="bold" foregroundStyle={VP_PRIMARY}>{String(detail?.vod_name??'')}</Text>
{detailMeta?<Text font="caption" foregroundStyle={VP_SECONDARY}>{detailMeta}</Text>:null}
{detail&&detail.vod_content?<Text font="footnote" foregroundStyle={VP_SECONDARY}>{String(detail.vod_content)}</Text>:null}
</VStack>
</HStack>
</Section>:null,
  // 源站列表：同一部剧可能在几十个源站都有。同名合并进来时这里是「选择源站」，
  // 选过之后变成「换源」；✓ 标出当前正在用的源站。默认只露 8 个 + 折叠展开，
  // 全量平铺会占满整屏、把选集挤到看不见。播放中隐藏（换源等于换一条流）。
  // 选完源进入「看选集」状态后，源站列表收成一行：想换源再点一下就展开。
!playing&&!epFocus&&variants.length>1?(function(){
const keyOf=(v:any)=>String(v.file)+'|'+String(v.item?.vod_id)
   // 待选源站时一个源都还没用过：不能拿上一个页面残留的 detailSource 冒充「当前」。
const curKey=pickPending?'':String(detailSource.file)+'|'+String(detail?.vod_id)
const list=srcStations()
const shown=vsOpen?list:list.slice(0,8)
return <Section title={(pickPending?'选择源站（':'换源（')+String(list.length)+(pickPending?' 个）':' 个源站）')}>
<Text font="caption" foregroundStyle={VP_SECONDARY}>{pickPending
?'点一个源站，才去它那里取详情和选集（★ 是置顶源，排最前；其余按上次搜索的连通速度排序）。等着的那个迟迟不回，直接点下一个就行，不用等它超时。'
:'当前：'+String(detailSource.name??'')+'（★ 是置顶源，排最前；其余按上次搜索的连通速度排序）。'}</Text>
{pickPending?noticeRow('home:discover'):null}
{pickPending&&detailErr?<VpStatus icon="exclamationmark.triangle.fill" text={detailErr} color="systemRed"/>:null}
<VStack alignment="leading" spacing={6}>
{chunk(shown,deviceWidth()>=700?4:2).map((row,ri)=><HStack key={'vs'+String(ri)} spacing={deviceWidth()>=700?6:8}>
{row.map(x=>{
const cur=keyOf(x.v)===curKey
const dead=capsView[x.v.file]?.searchable===false&&capsView[x.v.file]?.why!=='detail'
const msTxt=x.ms<1e9?((x.ms/1000).toFixed(1)+'s'):''
return <HStack key={keyOf(x.v)} spacing={4}>
<Button title={(cur?'✓ ':'')+x.nm+(dead?' ✕':'')} accessibilityLabel={x.nm+(dead?'，不可搜索':'')} accessibilityAddTraits={cur?'isSelected':undefined} buttonStyle={cur?'borderedProminent':'bordered'} controlSize="small" frame={{width:deviceWidth()>=700?Math.max(96,Math.floor((deviceWidth()-72-18)/4)-36):146,height:44}} disabled={busy.play} action={vpGuarded(()=>{if(cur)return;void taskDetail(()=>openVariant(x.v))})}/>
{msTxt?<Text font="caption2" foregroundStyle={VP_SECONDARY} frame={{width:30}} lineLimit={1}>{msTxt}</Text>:null}
</HStack>
})}
{Array.from({length:(deviceWidth()>=700?4:2)-row.length}).map((_,k)=><Text key={'vspad'+String(ri)+'_'+String(k)} font="caption" frame={{width:deviceWidth()>=700?Math.max(96,Math.floor((deviceWidth()-72-18)/4)-36)+34:180,height:44}}>{' '}</Text>)}
</HStack>)}
</VStack>
{list.length>8?<Button title={vsOpen?'收起（只留 8 个）':'展开全部 '+String(list.length)+' 个站'} buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>setVsOpen(!vsOpen)}/>:null}
</Section>
})():null,
pickPending?null:<Section title={'选集'+(playEp?' · 当前播放：'+playEp:'')}>
{noticeRow('home:discover')}
{!detailErr&&detailWait?<VpStatus busy text={detailWait} color="systemOrange"/>:null}
{detailErr?<VpStatus icon="exclamationmark.triangle.fill" text={detailErr} color="systemRed"/>:null}
{!detailErr&&!episodes.length?(busy.detail||detailWait?<VpStatus busy text="正在加载选集…"/>:<VpEmpty icon="list.bullet.rectangle" title="该源没有返回选集" desc="这个源站没给出可播放的集数。换一个来源的同一部剧，或到设置「通用」页看诊断日志。"/>):null}
   {/* 线路选择：只有 1 条时不占一整行按钮，改一行说明；多条时 3 列定宽，选中态高亮。 */}
{flags.length>1?<VStack alignment="leading" spacing={6}>
<Text font="caption" foregroundStyle={VP_SECONDARY}>播放线路（直链的排在前面，点选切换）</Text>
{chunk(flags,3).map((row,ri)=><HStack key={'line'+String(ri)} spacing={8}>
{row.map(f=><Button key={f} title={(f===line?'✓ ':'')+lineLabel(f,flags.indexOf(f))+(flagStat[f]?.r===1?' 直链':'')} accessibilityLabel={lineLabel(f,flags.indexOf(f))+(flagStat[f]?.r===1?'，直链':'')} accessibilityAddTraits={f===line?'isSelected':undefined} buttonStyle={f===line?'borderedProminent':'bordered'} controlSize="small" frame={{width:104,height:44}} disabled={busy.play} action={vpGuarded(()=>switchLine(f))}/>)}
</HStack>)}
    {/* 当前线路成色：直链比例低说明这条线路得靠源站现场解析，最容易「点开没反应」。 */}
{curStat.total>0?<Text font="caption2" foregroundStyle={curStat.r>=1?VP_STATUS.systemGreen:VP_SECONDARY}>
{'当前线路 '+String(curStat.ok)+'/'+String(curStat.total)+' 集本身是视频直链'+(curStat.r>=1?'，播放最稳':'，其余要靠源站现场解析，播不出来就换带「直链」的线路')}
</Text>:null}
    {/* 线路标识被压成「线路N」时，原始值在这里回显，方便对照诊断。 */}
{lineLabel(line,Math.max(0,flags.indexOf(line)))!==line?<Text font="caption2" foregroundStyle={VP_SECONDARY}>{'当前线路标识：'+String(line).slice(0,60)}</Text>:null}
</VStack>:(flags.length?<Text font="caption" foregroundStyle={VP_SECONDARY}>{'播放线路：'+lineLabel(flags[0],0)}</Text>:null)}
   {/* 没有播放地址的集：点了必然报错，明说一句，别让人以为按钮坏了。 */}
{epNoUrl>0?<VpStatus icon="exclamationmark.circle" text={'另有 '+String(epNoUrl)+' 集源站没给播放地址，无法播放，已略过。'} color="systemOrange"/>:null}
{shown.length>epG.page?<VpSearch title="筛选集数（如 145 / 番外）" value={epFilter} onChanged={(v:string)=>{setEpFilter(v);setEpPage(1)}} onClear={()=>{setEpFilter('');setEpPage(1)}}/>:null}
{epFilter.trim()&&shown.length?<Text font="caption" foregroundStyle={VP_SECONDARY}>{'筛选后 '+String(epShownPairs.length)+' / '+String(shown.length)+' 集'}</Text>:null}
{usable.length&&epShownPairs.length?<VStack alignment="leading" spacing={8}>
{chunk(shownLimited,epG.cols).map((row,ri)=><HStack key={'ep'+String(ri)} spacing={8}>
{row.map((x,ci)=>{const e=x.e;const cur=markEp(e);return <Button key={e.flag+'-'+String(ri*epG.cols+ci)} buttonStyle="borderless" accessibilityLabel={x.label} accessibilityAddTraits={cur?'isSelected':undefined} disabled={busy.play} action={vpGuarded(()=>{
      // 传整条可用列表：播放时才能在几条线路之间对照同一集。
void task('play',()=>play(detailSource,usable,usable.indexOf(e),String(detail?.vod_name??''),0,String(detail?.vod_id??'')))
      // 不重建列表跳顶部：播放器表面拆重挂疑似崩溃，播放器在顶部 section。
})}><HStack alignment="center" spacing={2} frame={{width:epG.w,height:44}} contentShape="rect" background={{style:cur?VP_ACCENT_BG:VP_TRACK,shape:{type:'rect',cornerRadius:12}} as any}><Spacer/>{cur?<Text font="caption2" foregroundStyle="#FFFFFF" accessibilityHidden={true}>▶</Text>:null}<Text font="footnote" fontWeight={cur?'bold':'regular'} foregroundStyle={cur?'#FFFFFF':VP_PRIMARY} lineLimit={1}>{x.label}</Text><Spacer/></HStack></Button>})}
     {/* 末行补位：最后一行少几集时不让剩下的按钮被拉宽，整列保持对齐。 */}
{Array.from({length:epG.cols-row.length}).map((_,k)=><Text key={'pad'+String(ri)+'_'+String(k)} font="caption" frame={{width:epG.w,height:44}}>{' '}</Text>)}
</HStack>)}
    {/* 翻页：每页集数按设备（手机 48 / iPad 96），页码夹在中间，只渲染一页按钮。 */}
{epPageCount>1?<VpPager label={'第 '+String(epPageSafe)+' / '+String(epPageCount)+' 页 · 共 '+String(epShownPairs.length)+' 集'} prevDisabled={busy.play||epPageSafe<=1} nextDisabled={busy.play||epPageSafe>=epPageCount} onPrev={()=>setEpPage(epPageSafe-1)} onNext={()=>setEpPage(epPageSafe+1)}/>:null}
</VStack>:(usable.length&&epFilter.trim()?<VpEmpty icon="magnifyingglass" title="没有匹配的集数" desc={'这一线路没有集名包含「'+epFilter.trim()+'」的集，清除筛选看全部 '+String(shown.length)+' 集。'} actionTitle="清除筛选" actionIcon="xmark.circle" action={()=>{setEpFilter('');setEpPage(1)}}/>:null)}
</Section>
]:[]
 // 导入源文件：选文件 → 解析（.json 订阅可能展开成几十个源）→ 自动比对去重 → 落盘。
 // 和「导入链接」共用同一个「导入」按钮（点开先选方式）。
const importPickedFiles=async()=>{
showTaskProgress('lib',0);showTaskProgress('lib',undefined,'准备导入…')
const picked=await importSources((done,total,name)=>{
showTaskProgress('lib',Math.round((done/total)*100))
showTaskProgress('lib',undefined,'读取 '+String(done)+'/'+String(total)+'（'+name+'）')
})
if(!picked.length){clearTaskProgress('lib');noticeMine('没有选中可导入的文件（.py/.js/.json 源，或 .m3u/.txt 直播源）');pushDiag('没有选中可导入的文件（.py/.js/.json/.m3u/.txt）');return}
  // .py / .js 原样落盘；.json 订阅先展开（一份文件可能含上百个站点）。
const entries:any[]=[]
let jsonFiles=0
let jsonEntryCount=0
let expanded=0
let liveTotal=0
let liveEmpty=0
let stubTotal=0
let decodedTotal=0
const shapeCnt:any={}
 // 非源形态的脱敏样本（每种形态最多留 3 个特征串，不含原文/文件名），
 // diag 里回答「未导入的到底是什么」。
const shapeSamples:any={}
for(const f of picked){
 // 内容形态优先、扩展名兜底：转发的 .py 脚本常被 iOS 存成「文本 N.txt」，
 // 只按扩展名分流会把点播代码拖进直播解析、解析为空整批跳过。
 // 深层识别（deepTextShape）：附件消息存根优先判定（只有标题/日期/⬇️
 // 附件名、没有脚本本体，不是加密串）；整份 base64/hex/urlencode 编码、
 // 代码块、注释/内嵌 JSON 解码提取后是 py/js/json/live 的照常导入，
 // body 用解码正文；配置串/说明文等明确分类计数、不静默丢弃。
const deep=deepTextShape(f.body)
const shape=deep.shape
shapeCnt[shape]=(shapeCnt[shape]||0)+1
const base=f.name.replace(/\.(m3u8?|txt|py|js|json)$/i,'')||f.name
let nonSource=false
if(shape==='msg-stub'){
stubTotal++
}else if(deep.ext==='py'||deep.ext==='js'){
if(deep.via)decodedTotal++
entries.push({name:base,ext:deep.ext,body:deep.body})
}else if(deep.ext==='json'){
jsonFiles++
if(deep.via)decodedTotal++
showTaskProgress('lib',undefined,'展开 JSON 订阅（'+f.name+'）…')
const list=await jsonEntries(f.name,deep.body)
jsonEntryCount+=list.length
if(list.length>1)expanded+=list.length
entries.push(...list)
}else if(shape==='live'||shape==='b64-live'||shape==='hex-live'||shape==='urlencoded-live'||(shape==='urls'&&/\.(m3u8?|txt)$/i.test(f.name))){
if(deep.via)decodedTotal++
showTaskProgress('lib',undefined,'导入直播源（'+f.name+'）…')
const n=await importLiveText(base||'直播源','',deep.body||f.body,true)
if(n)liveTotal+=n;else{liveEmpty++;nonSource=true}
}else if(/\.(py|js)$/i.test(f.name)){
 // 扩展名兜底：内容认不出结构也按代码落盘，导入分类会报损坏/缺支持。
entries.push({name:base,ext:(f.name.match(/\.(py|js)$/i)?.[1]??'py').toLowerCase(),body:f.body})
}else if(/\.json$/i.test(f.name)){
jsonFiles++
showTaskProgress('lib',undefined,'展开 JSON 订阅（'+f.name+'）…')
const list=await jsonEntries(f.name,f.body)
jsonEntryCount+=list.length
if(list.length>1)expanded+=list.length
entries.push(...list)
}else{liveEmpty++;nonSource=true}
if(nonSource){
const arr=shapeSamples[shape]??(shapeSamples[shape]=[])
if(arr.length<3)arr.push((deep.detail?deep.detail+'；':'')+deep.sample)
}
}
showTaskProgress('lib',undefined,'比对并写入 '+String(entries.length)+' 个源…')
const st=entries.length?await saveSources(entries,(d,t)=>{showTaskProgress('lib',Math.round((d/Math.max(1,t))*100));showTaskProgress('lib',undefined,'比对并写入 '+String(d)+'/'+String(t)+' 个源…')}):{added:0,updated:0,skipped:0,files:[] as Source[]}
showTaskProgress('lib',100)
showTaskProgress('lib',undefined,'完成：'+importSummary(st)+(liveTotal?'，直播 '+String(liveTotal)+' 个频道（在直播模块）':''))
if(st.files.length)setSource(st.files[st.files.length-1])
clearTaskProgressLater('lib')
pushDiag('导入完成：'+importSummary(st)+(liveTotal?'，直播 '+String(liveTotal)+' 个频道':''))
// 对账：选中文件总数 = 形态分布之和；代码/JSON 进源库分类计数，
 // 存根/配置/说明等非源形态单独计数，选中份数一份不少能对上。
pushDiag('导入对账：共选 '+String(picked.length)+' 份文件，形态分布 '+Object.keys(shapeCnt).map(k=>k+' '+String(shapeCnt[k])).join('、')+'；进源库比对 '+String(entries.length)+' 个条目')
if(stubTotal)pushDiag('消息存根 '+String(stubTotal)+' 份未导入：只是附件消息文本（标题+日期+⬇️ 附件文件名），不是脚本本体，也不是加密/base64；请下载附件本体（.py 等文件）后再导入')
if(decodedTotal)pushDiag('编码/提取文本 '+String(decodedTotal)+' 份已解码导入（base64/hex/urlencode/代码块/注释或内嵌 JSON，形态见对账行）')
if(liveEmpty)pushDiag('非源文本 '+String(liveEmpty)+' 份未导入（配置串/说明文/链接清单等，形态见对账行）')
for(const k of Object.keys(shapeSamples))pushDiag('非源样本形态 '+k+'×'+String(shapeCnt[k]||0)+'（脱敏特征，不含原文：'+shapeSamples[k].join(' ｜ ')+'）')
pushDiag('源已就绪，可直接浏览首页或搜索')
if(jsonFiles)pushDiag('JSON 订阅：'+String(jsonFiles)+' 份文件解析出 '+String(jsonEntryCount)+' 个条目'+(expanded?'（展开为 '+String(expanded)+' 个源）':''))
}
 // 链接导入：填好后点「确认」才开始（粘贴不再自动导入）；
 // 确认时校验每一段都像 http 链接，不像就就地提示、保留输入。
const onLinkChange=(v:string)=>{setImportUrl(v)}
const confirmLinkImport=()=>{
const parts=String(importUrl??'').trim().split(/[\s,;]+/).map(x=>x.trim()).filter(Boolean)
const ok=parts.length>0&&parts.every(p=>/^https?:\/\/\S+\.\S+/i.test(p))
if(!ok){noticeMine('链接格式不对：填 http 开头的订阅/源链接，可多行');return}
setLinkOpen(false);setImportUrl('')
void task('lib',async()=>{await keeperStart();try{await importFromLinks(parts)}finally{await keeperStop()}})
}
 // —— 导出视频备份 ——
 // 以源库清单（_index.json 登记的文件）为准打包，与源库显示同口径：
 // 同名源重新导入时旧文件留作孤儿在存档目录里，扫目录打包会把孤儿也算进去，
 // 备份数就比源库多（库里与备份计数不一致）。未登记的孤儿文件不打包、日志注明跳过数；
 // 清单读不到才回退目录扫描并明说。
 // 导出文件落 App 根目录 Documents/VPlayer/share/（不在 iCloud，源库文件本身不动），
 // 再用系统分享面板把备份文件发出去；用「导入源文件」选它即可还原全部源。
const vaultSourceFiles=async():Promise<string[]>=>{
const gone=new Set<string>(thaw(Storage.get<string[]>('srcDeleted')??[]))
try{
const raw:any=await FileManager.readDirectory(srcDirNow())
return (Array.isArray(raw)?raw:[]).map((n:any)=>String(typeof n==='string'?n:(n&&n.name)||''))
.filter(n=>/\.(py|js|json)$/i.test(n)&&n!==INDEX_FILE&&n!==bi.file&&!gone.has(n)).sort()
}catch(e){return []}
}
 // 预打包：确认弹窗的计数与实际导出的是同一份 bundle（同名已按源名合并，
 // 计数与源库显示、导入结果一致）。
// owner：进度归属——导出视频备份走 lib（视频页），一键备份走 version（版本页），同一打包逻辑不串显。
const collectVideoBackup=async(owner='lib')=>{
const dirFiles=await vaultSourceFiles()
  // 清单读得到（哪怕是空数组）就以清单为准；读不到/解析失败才回退目录扫描。
let indexEntries:any[]|null=null
try{
const arr=JSON.parse(await FileManager.readAsString(Path.join(srcDirNow(),INDEX_FILE)))
if(Array.isArray(arr))indexEntries=arr
}catch(e){indexEntries=null}
const plan=planVideoBackupFiles(indexEntries,dirFiles,bi.file)
const entries=plan.entries
const nameOf=new Map(sources.map(x=>[x.file,x.name]))
const items:any[]=[]
let missing=0
for(let i=0;i<entries.length;i++){
const file=entries[i].file
const body=await FileManager.readAsString(Path.join(srcDirNow(),file)).catch(()=>'')
if(body&&body.trim())items.push({name:entries[i].name||nameOf.get(file)||file.replace(/\.(py|js|json)$/i,''),file,ext:(file.match(/\.(py|js|json)$/i)?.[1]??'json'),body})
else missing++
if(i%24===0){showTaskProgress(owner,Math.round((i/Math.max(1,entries.length))*100));showTaskProgress(owner,undefined,'打包源库 '+String(i)+'/'+String(entries.length))}
}
return {files:entries.map(e=>e.file),items,missing,orphans:plan.orphans.length,fromIndex:plan.fromIndex,bundle:buildVideoBackup(items,new Date().toISOString())}
}
const askVideoBackup=async()=>{
showTaskProgress('lib',0);showTaskProgress('lib',undefined,'打包源库…')
const pending=await collectVideoBackup()
clearTaskProgress('lib')
if(!pending.bundle.count){noticeMine('源库里还没有导入的源，先导入再备份');return}
videoBackupPendingRef.current=pending
setVideoBackupCount(pending.bundle.count);setVideoBackupConfirm(true)
}
const exportVideoBackup=async()=>{
const pending=videoBackupPendingRef.current||await collectVideoBackup()
videoBackupPendingRef.current=null
const {files,items,missing,orphans,fromIndex,bundle}=pending
if(!bundle.count){noticeMine('源库里还没有导入的源，先导入再备份');return}
const text=JSON.stringify(bundle)
const docs=String((FileManager as any).documentsDirectory??'')
const dir=docs?Path.join(docs,'VPlayer','share'):''
const file=dir?Path.join(dir,'vplayer-backup-video.json'):''
if(dir){await FileManager.createDirectory(dir,true);await FileManager.writeAsString(file,text)}
  // 对账：清单源数 vs 打包源数，与源库显示一致；目录里未登记的孤儿文件
  // （同名重导入留下的旧文件）不打包，跳过数单独注明。
pushDiag('视频备份：'+(fromIndex?'源库清单 '+String(files.length)+' 个源':'清单读不到，回退目录扫描 '+String(files.length)+' 个源文件')
+'，打包 '+String(bundle.count)+' 个源'
+(bundle.merged?'（同名合并 '+String(bundle.merged)+' 份）':'')
+(orphans?'，跳过 '+String(orphans)+' 个未登记的孤儿文件':'')
+(missing?'，'+String(missing)+' 个读不到/为空未打包':'，无遗漏')+'，导出文件 '+(file||'未落盘'))
showTaskProgress('lib',100)
const SS=(globalThis as any).ShareSheet??(ScriptingNS as any).ShareSheet
let shared=false
if(SS&&file){try{shared=await SS.present([file])}catch(e){pushDiag('视频备份：系统分享面板失败（'+String(e).slice(0,80)+'）')}}
const warn=missing?'注意：'+String(missing)+' 个源文件读不到/为空未打包。':''
noticeMine(warn+(shared?'已导出视频备份（共 '+String(bundle.count)+' 个源），在源库「导入源文件」选它即可还原全部源'
:'视频备份已生成（共 '+String(bundle.count)+' 个源，文件 App → Scripting → Documents → VPlayer → share → vplayer-backup-video.json），在源库「导入源文件」选它即可还原'))
clearTaskProgressLater('lib')
}
 // 源链接抽屉：点链接用系统浏览器打开源站；打不开就把链接复制到剪贴板并说明。
const openSite=async(site:string)=>{
try{
const SF=(globalThis as any).Safari??(ScriptingNS as any).Safari
if(SF&&typeof SF.openURL==='function'){if(await SF.openURL(site))return}
else if(SF&&typeof SF.present==='function'){await SF.present(site);return}
}catch(e){pushDiag('打开源站失败：'+String(e).slice(0,80))}
try{
const PB=(globalThis as any).Pasteboard??(ScriptingNS as any).Pasteboard
if(PB&&typeof PB.setString==='function'){PB.setString(site);noticeMine('已复制源站链接：'+site);return}
}catch(e){}
noticeMine('源站链接：'+site)
}
 // 用户收藏的站点链接：自行导入，与脚本解析的分开显示；
 // 导入的链接就算已在解析列表里，也只加进收藏、不从原处移除。
const saveSiteFavs=(list:Array<{site:string,name:string}>)=>{setSiteFavs(list);try{Storage.set('vpSiteFavs',list)}catch(e){}}
 // 收藏名称拉取源站主页标题，不拿链接/域名凑数；拉不到才保留原名。
 // 站点形态多：https 不通试 http、无 www 试 www，标题认 <title> 与 og:site_name/og:title。
const fillFavTitles=async(list:Array<{site:string,name:string}>)=>{
const need=list.filter(f=>!f.name||f.name===f.site||f.name===f.site.replace(/^https?:\/\//,'')||(/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(f.name))||/\.(json|txt|m3u8?|list)$/i.test(f.name))
if(!need.length)return
const variants=(site:string)=>{
const host=site.replace(/^https?:\/\//,'')
const hosts=[host,host.startsWith('www.')?host.slice(4):'www.'+host]
const out:string[]=[]
for(const h of hosts){out.push('https://'+h);out.push('http://'+h);out.push('https://'+h+'/index.html')}
return [...new Set(out)]
}
const titleOf=(html:string)=>{
const pick=(re:RegExp)=>{const m=html.match(re);return m?m[1].replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#0?39;/g,"'").replace(/\s+/g,' ').trim():''}
return pick(/<title[^>]*>([\s\S]{1,120}?)<\/title>/i)
||pick(/property=["']og:site_name["'][^>]*content=["']([^"']{1,80})["']/i)
||pick(/content=["']([^"']{1,80})["'][^>]*property=["']og:site_name["']/i)
||pick(/property=["']og:title["'][^>]*content=["']([^"']{1,80})["']/i)
||pick(/<h1[^>]*>([\s\S]{1,60}?)<\/h1>/i)
}
const titles=new Map<string,string>()
const jobs:Array<{site:string,url:string}>=need.flatMap(f=>variants(f.site).map(url=>({site:f.site,url})))
try{
const texts=await fetchMany(jobs.map(j=>j.url),12000,8)
jobs.forEach((j,i)=>{
if(titles.has(j.site))return
const t=texts[i]?titleOf(String(texts[i])):''
if(t&&!/^https?:\/\//i.test(t))titles.set(j.site,t.slice(0,60))
})
}catch(e){pushDiag('拉取源站名称失败：'+String(e).slice(0,80))}
pushDiag('源站名称：'+String(titles.size)+'/'+String(need.length)+' 个收藏已换成站点名')
if(!titles.size)return
setSiteFavs(prev=>{
const next=prev.map(f=>titles.has(f.site)?{site:f.site,name:titles.get(f.site) as string}:f)
try{Storage.set('vpSiteFavs',next)}catch(e){}
return next
})
}
const confirmFavImport=()=>{
const found:Array<{site:string,name:string}>=[]
for(const line of String(favImportText??'').split(/\n+/)){
const m=line.match(/https?:\/\/[^\s]+/i)
if(!m)continue
const site=cleanSiteUrl(m[0])
if(!site)continue
const name=line.slice(0,m.index).replace(/[\t:：,，]+$/,'').trim()
if(!found.some(f=>f.site===site))found.push({site,name:name||site.replace(/^https?:\/\//,'')})
}
if(!found.length){noticeMine('没认出链接：每行填一个站点链接，可带名称');return}
const fresh=found.filter(f=>!siteFavs.some(x=>x.site===f.site))
const customName=String(favNameText??'').trim()
if(customName&&fresh.length)fresh[0]={site:fresh[0].site,name:customName}
const merged=[...siteFavs,...fresh];saveSiteFavs(merged);void fillFavTitles(merged)
setFavImportOpen(false);setFavImportText('');setFavNameText('')
noticeMine('已收藏 '+String(fresh.length)+' 条站点链接'+(found.length>fresh.length?'（'+String(found.length-fresh.length)+' 条已在收藏里）':''))
pushDiag('导入收藏站点链接 '+String(fresh.length)+' 条')
}
const removeSiteFav=(site:string)=>{saveSiteFavs(siteFavs.filter(f=>f.site!==site))}
const toggleSiteFav=(site:string,name:string)=>{
if(siteFavs.some(f=>f.site===site)){removeSiteFav(site);noticeMine('已取消收藏：'+name)}
else{saveSiteFavs([...siteFavs,{site,name}]);noticeMine('已收藏：'+name)}
}
 // 导入源链接备份（分类导入）：收藏的与当前收藏对比，存在跳过、不存在加入收藏；
 // 脚本源站的与当前列表（解析出的 + 已导入的）对比，存在跳过、不存在导入到列表最上方，
 // 左侧感叹号提醒「这个源站没有对应的视频源在源库中」。
const saveSiteImported=(list:Array<{site:string,name:string}>)=>{setSiteImported(list);try{Storage.set('vpSiteImported',list)}catch(e){}}
const importSiteList=async()=>{
const paths=await DocumentPicker.pickFiles({allowsMultipleSelection:false})
const file=(paths||[])[0]
if(!file){noticeMine('没有选中清单文件');return}
let text=''
try{text=String((await FileManager.readAsString(file))??'')}catch(e){noticeMine('源链接备份文件读不到');return}
const favIn:Array<{site:string,name:string}>=[]
const siteIn:Array<{site:string,name:string}>=[]
let section=''
let categorized=false
for(const line of text.split(/\n+/)){
const t=line.trim()
if(t.startsWith('#')){section=t.indexOf('收藏')>=0?'fav':t.indexOf('脚本')>=0?'site':section;categorized=true;continue}
const m=line.match(/https?:\/\/[^\s]+/i)
if(!m)continue
const site=cleanSiteUrl(m[0])
if(!site)continue
const rawName=line.slice(0,m.index).replace(/[\t:：,，]+$/,'').trim()
const isStar=rawName.indexOf('★')>=0
if(isStar)categorized=true
const name=rawName.replace(/★/g,'').replace(/（等 \d+ 个源）$/,'').trim()
const entry={site,name:name||site.replace(/^https?:\/\//,'')}
const bucket=(isStar||section==='fav')?favIn:siteIn
if(!bucket.some(f=>f.site===site))bucket.push(entry)
}
  // 手写清单（无分类标题、无 ★）整份进收藏
const favList=categorized?favIn:[...favIn,...siteIn]
const siteList=categorized?siteIn:[]
if(!favList.length&&!siteList.length){noticeMine('源链接备份里没认出站点链接');return}
const freshFavs=favList.filter(f=>!siteFavs.some(x=>x.site===f.site))
if(freshFavs.length){const merged=[...siteFavs,...freshFavs];saveSiteFavs(merged);void fillFavTitles(merged)}
const known=new Set([...siteGroups.groups.map(g=>g.site),...siteImported.map(x=>x.site)])
const freshSites=siteList.filter(f=>!known.has(f.site))
if(freshSites.length)saveSiteImported([...freshSites,...siteImported])
noticeMine('导入源链接备份：收藏新增 '+String(freshFavs.length)+' 条，源站新增 '+String(freshSites.length)+' 条（已存在的跳过）')
pushDiag('导入源链接备份：收藏新增 '+String(freshFavs.length)+'，源站新增 '+String(freshSites.length))
}
 // 导出源链接备份：每行「源名\t源站链接」，落 share 目录后走系统分享面板。
const exportSiteList=async()=>{
const rows=sources.filter(x=>x.file!==bi.file)
if(!rows.length&&!siteFavs.length){noticeMine('源库里还没有导入的源');return}
const orphanRows=siteImported.filter(x=>!siteGroups.groups.some(g=>g.site===x.site))
const lines=['# 我的收藏',...siteFavs.map(f=>'★ '+f.name+'\t'+f.site),
'# 脚本源站',...orphanRows.map(x=>x.name+'\t'+x.site),
...siteGroups.groups.map(g=>g.names[0]+(g.names.length>1?'（等 '+String(g.names.length)+' 个源）':'')+'\t'+g.site),
...siteGroups.unparsed.map(n=>n+'\t未解析')]
const docs=String((FileManager as any).documentsDirectory??'')
const dir=docs?Path.join(docs,'VPlayer','share'):''
const file=dir?Path.join(dir,'vplayer-backup-source-links.txt'):''
if(dir){await FileManager.createDirectory(dir,true);await FileManager.writeAsString(file,lines.join('\n')+'\n')}
const SS=(globalThis as any).ShareSheet??(ScriptingNS as any).ShareSheet
let shared=false
if(SS&&file){try{shared=await SS.present([file])}catch(e){pushDiag('导出源链接备份：系统分享面板失败（'+String(e).slice(0,80)+'）')}}
pushDiag('导出源链接备份：收藏 '+String(siteFavs.length)+' 条 + 解析去重 '+String(siteGroups.groups.length)+' 条，文件 '+(file||'未落盘'))
noticeMine(shared?'已导出源链接备份（收藏 '+String(siteFavs.length)+' + 解析 '+String(siteGroups.groups.length)+' 条）':'源链接备份已生成（文件 App → Scripting → Documents → VPlayer → share → vplayer-backup-source-links.txt）')
}
const backupAll=async()=>{
 // 备份进度归 version（版本页）；此前打包进度没清尾，条会留在版本页不消失。
showTaskProgress('version',0);showTaskProgress('version',undefined,'打包源库…')
const pending=await collectVideoBackup('version')
let livePlaylistsBak=livePlaylistsRef.current,liveFavsBak=liveFavsRef.current
if(!livePlaylistsBak.length){try{const f=Path.join(liveDirNow(),'playlists.json');const d=JSON.parse(String((await FileManager.readAsString(f))??'{}'));if(Array.isArray(d?.playlists))livePlaylistsBak=d.playlists;if(Array.isArray(d?.favorites))liveFavsBak=d.favorites}catch(e){}}
const backup=buildBackup({sources:pending.items,siteFavs,siteImported,livePlaylists:livePlaylistsBak,liveFavs:liveFavsBak,pikpakFavs:sanitizePikPakFavList(thaw(Storage.get('vpPikpakFavs')??[])),musicSources:await exportMusicSources(),follow:followRef.current,watchHistory:loadHistory(),searchHistory:searchHist,pinnedSources:pins,deletedSources:thaw(Storage.get('srcDeleted')??[]),demoGone:demoGone(),searchScope,http:{ua,referer},musicData:{
favorites:thaw(Storage.get('vpMusic_favorites')??[]),history:thaw(Storage.get('vpMusic_history')??[]),playlists:thaw(Storage.get('vpMusic_playlists')??[]),searchHistory:thaw(Storage.get('vpMusic_search_history')??[]),quality:String(Storage.get('vpMusic_quality')??'320k'),playMode:String(Storage.get('vpMusic_play_mode')??'sequence')}},new Date().toISOString(),VER)
const c=backupCounts(backup)
const docs=String((FileManager as any).documentsDirectory??'')
const dir=docs?Path.join(docs,'VPlayer','share'):''
const file=dir?Path.join(dir,'vplayer-backup.json'):''
if(dir){await FileManager.createDirectory(dir,true);await FileManager.writeAsString(file,JSON.stringify(backup))}
const SS=(globalThis as any).ShareSheet??(ScriptingNS as any).ShareSheet
let shared=false
if(SS&&file){try{shared=await SS.present([file])}catch(e){pushDiag('一键备份：系统分享面板失败（'+String(e).slice(0,80)+'）')}}
pushDiag('一键备份：源 '+String(c.sources)+'、源链接收藏 '+String(c.siteFavs)+'、源站清单 '+String(c.siteImported)+'、直播 '+String(c.live)+' 份/'+String(c.liveChannels)+' 频道、网盘收藏 '+String(c.pikpakFavs)+'、音乐源 '+String(c.musicSources)+'、追剧 '+String(c.follow)+'、观看历史 '+String(c.watchHistory)+'、音乐收藏 '+String(c.musicFavs)+'、音乐歌单 '+String(c.musicPlaylists)+'，文件 '+(file||'未落盘'))
noticeVersion(shared?'一键备份已导出（源 '+String(c.sources)+'、直播 '+String(c.live)+' 份、网盘收藏 '+String(c.pikpakFavs)+'、音乐源 '+String(c.musicSources)+'）':'备份已生成（文件 App → Scripting → Documents → VPlayer → share → vplayer-backup.json）')
showTaskProgress('version',100);showTaskProgress('version',undefined,'备份完成');clearTaskProgressLater('version')
}
const exportModuleBackup=async(scope:string)=>{
const label:any={music:'音乐',live:'直播',pikpak:'网盘',settings:'设置'}
let livePlaylistsBak=livePlaylistsRef.current,liveFavsBak=liveFavsRef.current
if(scope==='live'&&!livePlaylistsBak.length){try{const f=Path.join(liveDirNow(),'playlists.json');const d=JSON.parse(String((await FileManager.readAsString(f))??'{}'));if(Array.isArray(d?.playlists))livePlaylistsBak=d.playlists;if(Array.isArray(d?.favorites))liveFavsBak=d.favorites}catch(e){}}
const full=buildBackup({sources:[],siteFavs:[],siteImported:[],
livePlaylists:livePlaylistsBak,liveFavs:liveFavsBak,pikpakFavs:sanitizePikPakFavList(thaw(Storage.get('vpPikpakFavs')??[])),musicSources:scope==='music'?await exportMusicSources():[],follow:[],watchHistory:[],searchHistory:[],pinnedSources:[],deletedSources:[],demoGone:demoGone(),searchScope,http:{ua,referer},musicData:{favorites:thaw(Storage.get('vpMusic_favorites')??[]),history:thaw(Storage.get('vpMusic_history')??[]),playlists:thaw(Storage.get('vpMusic_playlists')??[]),searchHistory:thaw(Storage.get('vpMusic_search_history')??[]),quality:String(Storage.get('vpMusic_quality')??'320k'),playMode:String(Storage.get('vpMusic_play_mode')??'sequence')}},new Date().toISOString(),VER)
const backup=buildModuleBackup(full,scope)
const docs=String((FileManager as any).documentsDirectory??'')
const dir=docs?Path.join(docs,'VPlayer','share'):''
const fname='vplayer-backup-'+scope+'.json'
const file=dir?Path.join(dir,fname):''
if(dir){await FileManager.createDirectory(dir,true);await FileManager.writeAsString(file,JSON.stringify(backup))}
const SS=(globalThis as any).ShareSheet??(ScriptingNS as any).ShareSheet
let shared=false
if(SS&&file){try{shared=await SS.present([file])}catch(e){pushDiag(label[scope]+'备份：系统分享面板失败（'+String(e).slice(0,80)+'）')}}
pushDiag(label[scope]+'单独备份已导出：'+fname+'（与一键备份同格式，在设置「版本」页一键还原）')
const originScope:any={music:'music',live:'live:source',pikpak:'pikpak:'+pikSubRef.current,settings:'settings:version'}
setNotice(shared?label[scope]+'备份已导出，在设置「版本」页一键还原即可':label[scope]+'备份已生成（文件 App → Scripting → Documents → VPlayer → share → '+fname+'），在设置「版本」页一键还原',originScope[scope]||'settings:version')
}
const pickRestore=async()=>{
const paths=await DocumentPicker.pickFiles({allowsMultipleSelection:false})
const file=(paths||[])[0]
if(!file)return
let parsed:any=null
try{parsed=JSON.parse(String((await FileManager.readAsString(file))??''))}catch(e){noticeVersion('备份文件读不到或不是 JSON');return}
const plan=planRestore(parsed,'merge');if(!plan.backup){noticeVersion('备份校验未通过：'+String((plan.errors&&plan.errors[0]&&plan.errors[0].reason)||'结构错误'));return}
const backup=parseBackup(parsed)
if(!backup){noticeVersion(Number(parsed&&parsed.vplayerBackup)>BACKUP_VERSION?'备份来自更新版本的 VPlayer，请先升级脚本再还原':'不是 VPlayer 备份文件（vplayer-backup.json）');return}
const c=backupCounts(backup)
// 缺字段明说：还原只跑备份里有的字段，缺字段保留现有数据不清空
// （合并/覆盖同口径）；坏/孤儿条目警告计数一并明说，不静默跳过。
const overPlan=planRestore(parsed,'overwrite')
const missing=[...new Set(overPlan.steps.flatMap((st:any)=>st.missingFields||[]))]
const fieldLabel:any={sources:'视频源',siteFavs:'源链接收藏',siteImported:'源站清单',livePlaylists:'直播源',liveFavs:'直播收藏',
pikpakFavs:'网盘收藏',musicSources:'音乐源',follow:'追剧',watchHistory:'观看历史',searchHistory:'搜索历史',
pinnedSources:'置顶',deletedSources:'删除标记',demoGone:'示例源标记',searchScope:'搜索范围',http:'请求头偏好',musicData:'音乐数据'}
restorePendingRef.current={backup,fields:Object.keys(parsed)}
const missingText=missing.length?'。备份缺'+missing.map((f:string)=>fieldLabel[f]||f).join('、')+
'字段：还原只处理备份里有的字段，缺字段保留现有数据不清空':''
const warnText=plan.warnings.length?'。另有 '+String(plan.warnings.length)+' 条坏/孤儿条目，还原时会跳过或原样保留':''
setRestoreInfo('源 '+String(c.sources)+' 个、源链接收藏 '+String(c.siteFavs)+' 条、直播 '+String(c.live)+' 份/'+String(c.liveChannels)+' 频道、网盘收藏 '+String(c.pikpakFavs)+' 条（含分享提取码）、音乐源 '+String(c.musicSources)+' 个、追剧 '+String(c.follow)+' 部、观看历史 '+String(c.watchHistory)+' 条、音乐收藏 '+String(c.musicFavs)+' 首、音乐歌单 '+String(c.musicPlaylists)+' 份'+(backup.exportedAt?'（备份于 '+backup.exportedAt.slice(0,10)+'）':'')+(backup.vplayerBackup<BACKUP_VERSION?'。这是旧版备份':'')+missingText+warnText)
setRestoreConfirm(true)
}
const applyRestore=async(mode:string)=>{
const pending=restorePendingRef.current;restorePendingRef.current=null
const backup=pending&&pending.backup?pending.backup:pending
if(!backup)return
const over=mode==='overwrite'
// 原始备份字段集：parseBackup 会给缺字段填默认值，合并还原据此
// 区分「备份里没有」与「备份里是空/默认」——前者不许重置现有偏好。
const hasField=(f:string)=>!pending||!Array.isArray(pending.fields)||pending.fields.includes(f)
 // 一键还原分阶段进度（版本页进度条）：阶段权重固定，源/音乐源段内按计数推进；
 // 每阶段先让一帧给界面重绘，同步合并段不至于进度条跳过不显示。
const counts=backupCounts(backup)
const snapKeys=['sources','vpSiteFavs','vpSiteImported','vpFollow','pinnedSrc','vpPikpakFavs','history','vpSearchHistory','srcDeleted','demoGone','vpScope','http','vpMusic_favorites','vpMusic_history','vpMusic_playlists','vpMusic_search_history','vpMusic_quality','vpMusic_play_mode','vpMusic_lx_sources_v1']
let snap:any={};for(const k of snapKeys)snap[k]=thaw(Storage.get(k)??null)
const snapLive={list:livePlaylistsRef.current,favs:liveFavsRef.current}
// 文件快照真回滚：源文件/直播 playlists/音乐源脚本与 metas 还原前
// 全文入内存，失败时删新增、写回快照——只回 Storage 会留下半套文件
// 与清单对不上（孤儿源被重新登记、音乐源元数据指向已删脚本）。
const docsNow=String((FileManager as any).documentsDirectory??'')
const snapDirs=[srcDirNow(),runDirNow(),liveDirNow(),docsNow?Path.join(docsNow,'VPlayer','music-sources'):'',docsNow?Path.join(docsNow,'vplayer-music-sources'):''].filter((d,i,a)=>d&&a.indexOf(d)===i)
let fileSnap:Array<{dir:string,files:Map<string,string>}>=[]
const takeFileSnap=async()=>{
const out:Array<{dir:string,files:Map<string,string>}>=[] 
for(const dir of snapDirs){
const files=new Map<string,string>()
let names:string[]=[]
try{const raw:any=await FileManager.readDirectory(dir);names=(Array.isArray(raw)?raw:[]).map((n:any)=>String(typeof n==='string'?n:(n&&n.name)||'')).filter(Boolean)}catch(e){}
for(let i=0;i<names.length;i+=24){
await Promise.all(names.slice(i,i+24).map(async(name)=>{
try{files.set(name,String((await FileManager.readAsString(Path.join(dir,name)))??''))}catch(e){}
}))
}
out.push({dir,files})
}
return out
}
const rollbackFiles=async()=>{
for(const ent of fileSnap){
let names:string[]=[]
try{const raw:any=await FileManager.readDirectory(ent.dir);names=(Array.isArray(raw)?raw:[]).map((n:any)=>String(typeof n==='string'?n:(n&&n.name)||'')).filter(Boolean)}catch(e){}
for(const name of names){if(!ent.files.has(name)){try{await FileManager.remove(Path.join(ent.dir,name))}catch(e){}}}
try{await FileManager.createDirectory(ent.dir,true)}catch(e){}
const entries=[...ent.files.entries()]
for(let i=0;i<entries.length;i+=24){
await Promise.all(entries.slice(i,i+24).map(async([name,text])=>{
try{await FileManager.writeAsString(Path.join(ent.dir,name),text)}catch(e){}
}))
}
}
}
const stage=async(pct:number,label:string)=>{showTaskProgress('version',pct);showTaskProgress('version',undefined,label);await new Promise(r=>setTimeout(r,0))}
try{
await stage(2,'还原准备：源 '+String(counts.sources)+'、直播 '+String(counts.live)+' 份、音乐源 '+String(counts.musicSources)+'…')
fileSnap=await takeFileSnap()
if(over&&hasField('sources')){
const users=thaw(Storage.get<Source[]>('sources')??[]).filter((x:any)=>x&&x.file&&x.file!==bi.file)
await deleteSourceFiles(users.map((x:any)=>x.file))
Storage.set('sources',[]);setSources([bi]);await writeIndex()
}
await stage(5,'还原视频源 0/'+String(counts.sources)+'…')
// 只跑含字段：备份缺 sources 就不碰源库（合并/覆盖同口径）。
const st:any=hasField('sources')?await saveSources(backup.sources,(d,t)=>{showTaskProgress('version',5+Math.round((d/Math.max(1,t))*40));showTaskProgress('version',undefined,'还原视频源 '+String(d)+'/'+String(t)+'…')}):{added:0,updated:0,skipped:0,broken:[],unsupported:[]}
// 覆盖还原部分失败（坏源/缺支持）= 没还原成备份的样子：整单回滚，
// 不留半套源库。合并还原部分失败保留成功部分并在结果里报告。
if(over&&hasField('sources')&&((st.broken&&st.broken.length)||(st.unsupported&&st.unsupported.length)))throw new Error('覆盖还原有源损坏或缺少支持，已回滚')
 // 源落盘后文件名可能已变（跨设备/同名更新）：追剧/历史/置顶/删除
 // 标记按源名/指纹重映射到本机文件，对不上的保留原值不乱指。
const refs=remapBackupSourceRefs(backup,thaw(Storage.get('sources')??[]))
if(refs.remapped||refs.unmapped)pushDiag('一键还原：源文件引用重映射 '+String(refs.remapped)+' 条，未对上 '+String(refs.unmapped)+' 条')
await stage(48,'还原源链接收藏 '+String(counts.siteFavs)+' 条、源站清单 '+String(counts.siteImported)+' 条…')
const favM=!hasField('siteFavs')?{list:siteFavs,added:0}:(over?{list:backup.siteFavs,added:backup.siteFavs.length}:mergeSiteList(siteFavs,backup.siteFavs))
if(hasField('siteFavs'))saveSiteFavs(favM.list)
const impM=!hasField('siteImported')?{list:siteImported,added:0}:(over?{list:backup.siteImported,added:backup.siteImported.length}:mergeSiteList(siteImported,backup.siteImported))
if(hasField('siteImported'))saveSiteImported(impM.list)
await stage(56,'还原直播 '+String(counts.live)+' 份/'+String(counts.liveChannels)+' 频道…')
const liveM=!hasField('livePlaylists')?{list:livePlaylistsRef.current,added:0,updated:0}:(over?{list:backup.livePlaylists.map((p:any,i:number)=>({id:'live'+String(Date.now())+String(i),name:p.name,source:p.source,epgUrl:p.epgUrl||'',updatedAt:Date.now(),channels:p.channels})),added:backup.livePlaylists.length,updated:0}:mergeLivePlaylists(livePlaylistsRef.current,backup.livePlaylists,Date.now()))
const liveFavsNext=!hasField('liveFavs')?liveFavsRef.current:(over?backup.liveFavs:mergeLiveFavs(liveFavsRef.current,backup.liveFavs,liveM.list).list)
if(hasField('livePlaylists')||hasField('liveFavs')){
liveLibGenRef.current++;liveEpgRef.current={};setLiveEpg({})
livePlaylistsRef.current=liveM.list;liveFavsRef.current=liveFavsNext
setLivePlaylists(liveM.list);setLiveFavs(liveFavsNext)
if(liveM.list.length)setLiveSelId(String(liveM.list[0].id))
await persistLive(liveM.list,liveFavsNext)
}
await stage(66,'还原网盘收藏 '+String(counts.pikpakFavs)+' 条…')
const pikCur=sanitizePikPakFavList(thaw(Storage.get('vpPikpakFavs')??[]))
const pikInc=sanitizePikPakFavList(backup.pikpakFavs)
const pikM=!hasField('pikpakFavs')?{list:pikCur,added:0}:(over?{list:pikInc,added:pikInc.length}:mergePikpakFavs(pikCur,pikInc))
if(hasField('pikpakFavs')){try{Storage.set('vpPikpakFavs',pikM.list)}catch(e){}setPikEpoch(pikEpoch+1)}
await stage(72,'还原追剧 '+String(counts.follow)+' 部、观看历史 '+String(counts.watchHistory)+' 条…')
const folM=!hasField('follow')?{list:followRef.current,added:0}:(over?{list:refs.follow,added:refs.follow.length}:mergeByKey(followRef.current,refs.follow,(f:any)=>String(f.sourceFile||'')+'|'+String(f.vodId||'')))
if(hasField('follow'))saveFollow(folM.list)
const watM=!hasField('watchHistory')?{list:loadHistory(),added:0}:(over?{list:refs.watchHistory,added:refs.watchHistory.length}:mergeByKey(loadHistory(),refs.watchHistory,(h:any)=>String(h.sourceFile||'')+'|'+String(h.vodId||'')))
if(hasField('watchHistory')){Storage.set('history',watM.list.slice(0,20));setHistoryList(watM.list.slice(0,20) as HistoryEntry[])}
if(hasField('searchHistory')){const shNext=over?(backup.searchHistory||[]):[...new Set([...searchHist,...(backup.searchHistory||[])])].slice(0,20);Storage.set('vpSearchHistory',shNext);setSearchHist(shNext)}
if(hasField('pinnedSources')){const pinNext=over?refs.pinnedSources:[...new Set([...pins,...refs.pinnedSources])];setPins(pinNext);setPinList(pinNext)}
if(hasField('deletedSources')){const delNext=over?refs.deletedSources:[...new Set([...thaw(Storage.get<string[]>('srcDeleted')??[]),...refs.deletedSources])].slice(-300);Storage.set('srcDeleted',delNext)}
// 偏好只在覆盖还原写：合并还原不许把当前搜索范围/请求头/示例标记
// 换成备份里的（合并的语义是补数据，不是换设置）。
if(over&&hasField('demoGone'))Storage.set('demoGone',backup.demoGone===true)
if(over&&hasField('searchScope')){setSearchScope(backup.searchScope||'quality');Storage.set('vpScope',backup.searchScope||'quality')}
if(over&&hasField('http')){setUa((backup.http&&backup.http.ua)||'');setReferer((backup.http&&backup.http.referer)||'');Storage.set('http',{ua:(backup.http&&backup.http.ua)||'',referer:(backup.http&&backup.http.referer)||''})}
await stage(80,'还原音乐收藏 '+String(counts.musicFavs)+' 首、歌单 '+String(counts.musicPlaylists)+' 份…')
const musCur={favorites:thaw(Storage.get('vpMusic_favorites')??[]),history:thaw(Storage.get('vpMusic_history')??[]),playlists:thaw(Storage.get('vpMusic_playlists')??[]),searchHistory:thaw(Storage.get('vpMusic_search_history')??[]),quality:String(Storage.get('vpMusic_quality')??'320k'),playMode:String(Storage.get('vpMusic_play_mode')??'sequence')}
const musDataM=!hasField('musicData')?{data:null,added:0}:(over?{data:backup.musicData,added:0}:mergeMusicData(musCur,backup.musicData))
if(musDataM.data){Storage.set('vpMusic_favorites',musDataM.data.favorites);Storage.set('vpMusic_history',musDataM.data.history);Storage.set('vpMusic_playlists',musDataM.data.playlists);Storage.set('vpMusic_search_history',musDataM.data.searchHistory);if(over){Storage.set('vpMusic_quality',musDataM.data.quality);Storage.set('vpMusic_play_mode',musDataM.data.playMode)}}
await stage(84,'还原音乐源 0/'+String(counts.musicSources)+'…')
const musSt:any=hasField('musicSources')?await importMusicSources(backup.musicSources||[],over,(d:number,t:number)=>{showTaskProgress('version',84+Math.round((d/Math.max(1,t))*14));showTaskProgress('version',undefined,'还原音乐源 '+String(d)+'/'+String(t)+'…')}):{added:0,skipped:0,failed:0}
if(hasField('musicSources'))setMusicSourcesEpoch((v:number)=>v+1)
if(over&&hasField('musicSources')&&musSt.failed>0)throw new Error('覆盖还原有音乐源导入失败，已回滚')
const msg='一键还原（'+(over?'覆盖':'合并')+'）：源新增 '+String(st.added)+'、更新 '+String(st.updated)+'、跳过 '+String(st.skipped)+'；源链接收藏 '+String(favM.list.length)+' 条；直播 '+String(liveM.list.length)+' 份；网盘收藏 '+String(pikM.list.length)+' 条；音乐源新增 '+String(musSt.added)+'、跳过 '+String(musSt.skipped)+'、失败 '+String(musSt.failed)+'；追剧 '+String(folM.list.length)+' 部；观看历史 '+String(watM.list.length)+' 条；音乐收藏/歌单已还原'
// 还原换了源库：旧全源搜索短时记忆指向可能已删的源，清掉防复用旧结果。
if(hasField('sources')){try{Storage.remove('gsCache')}catch(e){}}
pushDiag(msg);noticeVersion(msg)
await stage(100,'还原完成')
clearTaskProgressLater('version')
}catch(e){clearTaskProgress('version');try{
await rollbackFiles()
for(const k of snapKeys)Storage.set(k,snap[k])
setSources([bi,...(Array.isArray(snap.sources)?snap.sources.filter((x:any)=>x&&x.file&&x.file!==bi.file):[])])
livePlaylistsRef.current=snapLive.list;liveFavsRef.current=snapLive.favs
setLivePlaylists(snapLive.list);setLiveFavs(snapLive.favs)
await persistLive(snapLive.list,snapLive.favs)
setSiteFavs(Array.isArray(snap.vpSiteFavs)?snap.vpSiteFavs:[])
setSiteImported(Array.isArray(snap.vpSiteImported)?snap.vpSiteImported:[])
if(Array.isArray(snap.vpFollow))saveFollow(snap.vpFollow)
setPins(Array.isArray(snap.pinnedSrc)?snap.pinnedSrc:[])
setHistoryList(Array.isArray(snap.history)?snap.history:[])
setSearchHist(Array.isArray(snap.vpSearchHistory)?snap.vpSearchHistory:[])
setSearchScope(String(snap.vpScope||'quality'))
setUa((snap.http&&snap.http.ua)||'');setReferer((snap.http&&snap.http.referer)||'')
setPikEpoch(pikEpoch+1);setMusicSourcesEpoch((v:number)=>v+1)
pushDiag('一键还原失败，已回滚文件、设置与直播数据')}catch(_e){}throw e}
// 快照用完即清：源文件全文别常驻内存。
finally{snap=null;fileSnap=[]}
}
 // 切换当前源（源库页里点源名）：留在源库，只把列表收起来。
 // 不切 Tab：TabView 的选中在按钮动作里改不动，别假装切了。
function pickSource(s:Source){
setSource(s);setHistory([]);clearList();setMode(null)
  // 选完就收起「全部源」列表：勾完还留在一屏源名里，得再找一次列表在哪。
setLibExpanded(false)
noticeMine('已切到 '+s.name+'。点「搜当前源」或「全源搜索」就能搜这个源')
pushDiag('已切到 '+s.name)
}
 // 「搜索」段就地换源：选完立刻收起列表，再重建 List 回顶部 ——
 // 人不用换页，眼前还是那个搜索框，关键词也还在。
function pickHomeSource(s:Source){
setSource(s);setHistory([]);clearList();setMode(null)
setHomePick(false);setLibFilter('')
setHomeTab('home');jumpTop()
noticeSearch('已切到 '+s.name+'。填关键词就能搜这个源')
pushDiag('已切到 '+s.name+'（搜索段就地换源）')
}
 // —— 直播 Tab（单独一页，排在源库后、设置前）——
// 直播仓派生只在直播抽屉内算：频道过滤/分组统计不为隐藏模块跑。
const needLive=drawer==='live'||livePlaying
const liveSel=needLive?(livePlaylists.find(p=>p.id===liveSelId)??livePlaylists[0]??null):null
// 分组只在分类步需要：选源步/频道步/收藏步不扫全表算分组；算过按频道表引用缓存。
const liveDerived=liveDerivedRef.current
if(liveSel&&liveDerived.pl!==liveSel){liveDerived.pl=liveSel;liveDerived.groups=null;liveDerived.shownKey='';liveDerived.shown=[]}
const liveGroupList=(liveSel&&liveSub==='channel'&&liveStep==='group')?(liveDerived.groups??(liveDerived.groups=liveGroups(liveSel.channels))):[]
 // 分类全部直接显示：等宽网格多行（手机 2 列宽胶囊全名、宽屏 3/4 列），不横滑隐藏；
 // 「全部」带总计数，各分类带本组频道数，一眼看清每组多少台。
const liveInGroupStep=!!liveSel&&liveSub==='channel'&&liveStep==='group'
const liveGroupItems=liveInGroupStep?[{name:'全部',count:liveSel.channels.length}].concat(liveGroupList):[]
const liveDw=liveInGroupStep?deviceWidth():0
const liveGroupCols=liveDw>=1000?4:liveDw>=700?3:2
const liveGroupW=Math.floor((liveDw-56-(liveGroupCols-1)*8)/liveGroupCols)
// 频道过滤只在收藏步/频道步算：选源步与分类步不扫上万频道（此前 liveGroup='' 也全表过滤）。
// 结果按（子tab/分类/筛选/收藏表引用）缓存，翻页与无关重渲染不重算。
const liveNeedShown=needLive&&!!liveSel&&(liveSub==='fav'||liveStep==='channel')
const liveShownKey=liveNeedShown?[liveSub,liveGroup,liveFilter.trim().toLowerCase(),liveSub==='fav'?liveFavs.length:0].join('|'):''
if(liveNeedShown&&(liveDerived.shownKey!==liveShownKey||(liveSub==='fav'&&liveDerived.favs!==liveFavs))){
liveDerived.shownKey=liveShownKey;liveDerived.favs=liveFavs
const q=liveFilter.trim().toLowerCase()
const favSet=liveSub==='fav'?new Set(liveFavs):null
liveDerived.shown=liveSel.channels.filter(ch=>{
 // 收藏子 tab 只看收藏频道（不受分组筛选影响），频道子 tab 看全部分组。
if(favSet)return (favSet.has(liveFavKey(liveSel,ch))||favSet.has(liveChannelKey(ch)))&&(!q||ch.name.toLowerCase().indexOf(q)>=0)
if(liveGroup!=='全部'&&normLiveGroup(ch.group)!==liveGroup)return false
return !q||ch.name.toLowerCase().indexOf(q)>=0||ch.group.toLowerCase().indexOf(q)>=0
})
}
const liveShownAll=liveNeedShown?liveDerived.shown:[]
const liveFavSet=liveNeedShown?(liveDerived.favSetFor===liveFavs?liveDerived.favSet:(liveDerived.favSetFor=liveFavs,liveDerived.favSet=new Set(liveFavs))):null
 // 全部频道翻页：每页 50 条，与全部源同一套翻页样式。
const LIVE_PAGE=50
const livePages=Math.max(1,Math.ceil(liveShownAll.length/LIVE_PAGE))
const livePageCur=Math.min(livePage,livePages-1)
const liveShown=liveShownAll.slice(livePageCur*LIVE_PAGE,livePageCur*LIVE_PAGE+LIVE_PAGE)
const livePager=livePages>1?<VpPager label={'第 '+String(livePageCur+1)+' / '+String(livePages)+' 页 · 共 '+String(liveShownAll.length)+' 条'} prevDisabled={livePageCur<=0} nextDisabled={livePageCur>=livePages-1} onPrev={()=>setLivePage(livePageCur-1)} onNext={()=>setLivePage(livePageCur+1)}/>:null
const confirmLiveLink=()=>{
const parts=String(liveUrl??'').trim().split(/[\s,;]+/).map(x=>x.trim()).filter(Boolean)
const ok=parts.length>0&&parts.every(p=>/^https?:\/\/\S+\.\S+/i.test(p))
if(!ok){setLiveNotice('链接格式不对：填 http 开头的直播源链接（.m3u/.txt），可多行');return}
setLiveLinkOpen(false);setLiveUrl('')
void task('liveLib',async()=>{await keeperStart();try{await importLiveFromLinks(parts)}finally{await keeperStop()}})
}
const liveView=needLive?[
livePlaying?<Section key="vpLivePlayingSection">
{livePlayerView()}
<HStack spacing={6}>
<VStack alignment="leading" spacing={2}>
<Text font="body" fontWeight="bold" foregroundStyle={VP_PRIMARY}>{liveCur?liveCur.channel.name:''}</Text>
<Text font="caption" foregroundStyle={VP_SECONDARY}>{liveCur?(liveCur.channel.group?liveCur.channel.group+' · ':'')+'线路 '+String(liveCur.lineIndex+1)+'/'+String(liveCur.channel.lines.length):''}</Text>
</VStack>
<Spacer/>
{liveCur?<VpIconButton icon={isLiveFav(liveFavs,livePlaylists.find(p=>p.id===liveCur.playlistId)??liveSel,liveCur.channel)?'star.fill':'star'} label={isLiveFav(liveFavs,livePlaylists.find(p=>p.id===liveCur.playlistId)??liveSel,liveCur.channel)?'取消收藏频道':'收藏频道'} selected={isLiveFav(liveFavs,livePlaylists.find(p=>p.id===liveCur.playlistId)??liveSel,liveCur.channel)} action={()=>toggleLiveFav(livePlaylists.find(p=>p.id===liveCur.playlistId)??liveSel,liveCur.channel)}/>:null}
<VpIconButton icon="chevron.down" label="收起" action={stopLive}/>
</HStack>
{liveCur&&liveCur.channel.lines.length>1?<HStack spacing={6}>
{liveCur.channel.lines.map((l,i)=><Button key={'ll'+String(i)} title={(i===liveCur.lineIndex?'✓ ':'')+'线路'+String(i+1)} buttonStyle={i===liveCur.lineIndex?'borderedProminent':'bordered'} controlSize="small" frame={{height:44}} disabled={busy.livePlay} action={()=>void task('livePlay',()=>playLive(liveCur.playlistId,liveCur.channel,i))}/>)}
</HStack>:null}
{!liveErr&&liveWait?<VpStatus busy text={liveWait} color="systemOrange"/>:null}
{liveErr?<VpStatus icon="exclamationmark.triangle.fill" text={liveErr} color="systemRed"/>:null}
</Section>:null,
  // 直播播放不锁子 tab：播放器留顶部，源/频道/收藏内容在下方照常切换。
liveSub!=='source'?null:<Section title={'直播源（'+String(livePlaylists.length)+' 份）'}>
{noticeRow('live:source')}
{!livePlaying&&liveWait?<VpStatus busy text={liveWait} color="systemOrange"/>:null}
{!livePlaying&&liveErr?<VpStatus icon="exclamationmark.triangle.fill" text={liveErr} color="systemRed"/>:null}
<HStack spacing={6}>
<Button title="导入直播" buttonStyle="borderedProminent" controlSize="small" frame={{height:44}} disabled={busy.liveLib} action={()=>{setLiveLinkOpen(false);setLiveImportMenu(!liveImportMenu)}}/>
{livePlaylists.some(p=>/^https?:\/\//i.test(p.source))?<Button title="一键更新" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.liveLib} action={()=>void task('liveLib',async()=>{await keeperStart();try{await updateAllLive()}finally{await keeperStop()}})}/>:null}
<Button title="导出备份" accessibilityLabel="导出直播备份" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.data||busy.liveLib} action={()=>void task(['data','liveLib'],()=>exportModuleBackup('live'),'live:source')}/>
</HStack>
{liveImportMenu?<VStack alignment="leading" spacing={6}>
<Button title="导入直播文件" buttonStyle="bordered" disabled={busy.liveLib} action={()=>{setLiveImportMenu(false);void task('liveLib',importLivePickedFiles)}}/>
<Button title="导入直播链接" buttonStyle="bordered" disabled={busy.liveLib} action={()=>{setLiveImportMenu(false);setLiveUrl('');setLiveLinkOpen(true)}}/>
</VStack>:null}
{livePlaylists.some(p=>/^https?:\/\//i.test(p.source))?<Text font="caption2" foregroundStyle={VP_SECONDARY}>已导入的订阅链接每日首次打开自动更新，也可点「一键更新」；更新保留收藏，失败保留旧频道表。</Text>:null}
{liveLinkOpen?<VStack spacing={4}>
<HStack spacing={8}><TextField title="直播源链接（.m3u/.txt，可多行）" value={liveUrl} onChanged={setLiveUrl}/>{liveUrl?<Button title="✕" accessibilityLabel="清除输入" buttonStyle="bordered" controlSize="small" frame={{width:44,height:44}} action={()=>setLiveUrl('')}/>:null}</HStack>
<HStack spacing={6}>
<Text font="caption2" foregroundStyle={VP_SECONDARY}>填好后点确认开始导入</Text>
<Spacer/>
<Button title="确认" buttonStyle="borderedProminent" disabled={busy.liveLib} action={confirmLiveLink}/>
</HStack>
</VStack>:null}
{/* 频道子 tab 已可直接选源，每份源的刷新/删除也在选源行上；源子 tab 只留导入/一键更新/说明，不再显示无法切换的单源行。JSX 子节点里注释必须用此形态，裸 // 会被当文本子节点，宿主构建报 t.__type__ undefined。 */}
{liveSel?null:<VpEmpty icon="tv" title="还没有直播源" desc="导入 .m3u/.txt/.json 直播文件或 m3u/txt/TVBox/节目单链接，频道会按分组列在这里，点频道直接播放。站点合集里带的直播引用也会自动进这里。" actionTitle="导入直播" actionIcon="square.and.arrow.down" action={()=>{setLiveLinkOpen(false);void task('liveLib',importLivePickedFiles)}}/>}
</Section>,
liveSub==='source'?null:liveSel?<Section title={liveSub==='fav'?'收藏频道':(liveStep==='source'?'选择直播源':(liveStep==='group'?'选择频道分类':'频道'))}>
{noticeRow('live:'+liveSub)}
{liveSub==='channel'&&liveStep==='source'?<VStack alignment="leading" spacing={8}>
<Text font="caption" foregroundStyle={VP_SECONDARY}>{'共 '+String(livePlaylists.length)+' 份直播源，点一份进入它的频道分类'}</Text>
{livePlaylists.map(pl=><HStack key={'livesrc'+pl.id} spacing={6}>
{/* 选源与刷新/删除是同行独立按钮，各自 borderless/bordered 独立命中框，点刷新/删除不触发选源。 */}
<Button buttonStyle="borderless" accessibilityLabel={'选择直播源 '+pl.name} accessibilityAddTraits={pl.id===liveSel.id?'isSelected':undefined} action={vpGuarded(()=>{setLiveSelId(pl.id);setLiveGroup('');setLiveFilter('');setLivePage(0);setLiveStep('group');if(pl.epgUrl)void fetchLiveEpg(pl)})}>
<HStack spacing={8} contentShape="rect" frame={{height:56}}>
<Image systemName="tv" foregroundStyle={pl.id===liveSel.id?VP_ACCENT:VP_SECONDARY} frame={{width:24}}/>
<VStack alignment="leading" spacing={2}>
<Text font="callout" fontWeight={pl.id===liveSel.id?'bold':'semibold'} foregroundStyle={pl.id===liveSel.id?VP_ACCENT:VP_PRIMARY} lineLimit={1}>{pl.name}</Text>
<Text font="caption" foregroundStyle={VP_SECONDARY}>{String(pl.channels.length)+' 个频道'}</Text>
</VStack>
<Spacer/>
</HStack>
</Button>
{/^https?:\/\//i.test(pl.source)?<Button title="刷新" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.liveLib} accessibilityLabel={'刷新直播源 '+pl.name} action={vpGuarded(()=>void task('liveLib',async()=>{await keeperStart();try{if(await refreshLivePlaylist(pl,true))setLiveNotice('已刷新直播源「'+pl.name+'」')}finally{await keeperStop()}}))}/>:null}
<Button title={liveDelConfirm===pl.id?'确认删除':'删除'} buttonStyle="bordered" controlSize="small" frame={{height:44}} role="destructive" disabled={busy.liveLib} accessibilityLabel={'删除直播源 '+pl.name} action={vpGuarded(()=>{if(liveDelConfirm!==pl.id){setLiveDelConfirm(pl.id);return}setLiveDelConfirm('');void task('liveLib',async()=>{await deleteLivePlaylist(pl.id);setLiveStep('source');setLiveGroup('');setLiveFilter('');setLivePage(0)})})}/>
</HStack>)}
</VStack>:null}
{liveSub==='channel'&&liveStep==='group'?<VStack alignment="leading" spacing={8}>
<HStack spacing={8}>
<Button title="换直播源" buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>setLiveStep('source')}/>
<Text font="caption" foregroundStyle={VP_SECONDARY} lineLimit={1}>{liveSel.name+' · '+String(liveSel.channels.length)+' 个频道'}</Text>
</HStack>
{chunk(liveGroupItems,liveGroupCols).map((row,ri)=><HStack key={'lg'+String(ri)} spacing={8}>
{row.map(g=><VpGroupChip key={g.name} title={g.name} count={g.count} width={liveGroupW} selected={g.name===liveGroup} action={()=>{setLiveGroup(g.name);setLivePage(0);setLiveStep('channel')}}/>)}
{Array.from({length:liveGroupCols-row.length}).map((_,k)=><Text key={'lgpad'+String(ri)+'_'+String(k)} font="caption" frame={{width:liveGroupW,height:48}}>{' '}</Text>)}
</HStack>)}
</VStack>:null}
{(liveSub==='fav'||liveStep==='channel')&&liveWait?<VpStatus busy text={liveWait} color="systemOrange"/>:null}
{liveSub==='fav'||liveStep==='channel'?<VpSearch title={liveSub==='fav'?'搜索收藏频道':'搜索频道'} value={liveFilter} onChanged={(v:string)=>{setLiveFilter(v);setLivePage(0)}} onClear={()=>{setLiveFilter('');setLivePage(0)}}/>:null}
{liveSub==='channel'&&liveStep==='channel'?<HStack spacing={8}>
<Button title="换直播源" buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>setLiveStep('source')}/>
<Button title="选分类" buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>setLiveStep('group')}/>
<Text font="caption" foregroundStyle={VP_SECONDARY} lineLimit={1}>{liveSel.name}</Text>
</HStack>:null}
{liveSub==='fav'||liveStep==='channel'?<Text font="caption" foregroundStyle={VP_SECONDARY}>{(liveSub==='fav'?'收藏':liveGroup)+' · '+String(liveShownAll.length)+' 个频道'+(liveFilter.trim()?'（已按「'+liveFilter.trim()+'」筛选）':'')}</Text>:null}
{liveSub==='fav'||liveStep==='channel'?livePager:null}
{(liveSub==='fav'||liveStep==='channel')&&liveShown.length?liveShown.map(ch=>{
const key=liveFavKey(liveSel,ch)
// 每行收藏态/正在播只算一次（此前 isLiveFav 线性扫收藏表 4 次、epgNowText 算 2 次）。
const fav=liveFavSet?(liveFavSet.has(key)||liveFavSet.has(liveChannelKey(ch))):false
const epgText=epgNowText(liveEpg[liveSel.id],ch)
const cur=livePlaying&&liveCur?.channel.name===ch.name&&liveCur?.channel.group===ch.group
const opening=liveOpening===liveSel.id+'|'+ch.group+'|'+ch.name
return <HStack key={key} spacing={8}>
<Button buttonStyle="borderless" accessibilityLabel={(fav?'取消收藏 ':'收藏 ')+ch.name} accessibilityAddTraits={fav?'isSelected':undefined} action={vpGuarded(()=>toggleLiveFav(liveSel,ch))}><Image systemName={fav?'star.fill':'star'} foregroundStyle={fav?{light:'#B25F00',dark:'#F5A623'}:VP_SECONDARY} frame={{width:44,height:44}} contentShape="rect"/></Button>
<Button buttonStyle="borderless" disabled={busy.livePlay} accessibilityLabel={ch.name+(cur?'，正在播放':'')+'，'+String(ch.lines.length)+'条线路'} accessibilityAddTraits={cur?'isSelected':undefined} accessibilityHint="轻点两下播放" action={vpGuarded(()=>void task('livePlay',()=>playLive(liveSel.id,ch)))}>
<HStack spacing={8} contentShape="rect">
<Image systemName={cur?'speaker.wave.2.fill':'tv'} foregroundStyle={cur?VP_ACCENT:VP_SECONDARY} accessibilityHidden={true}/>
<VStack alignment="leading" spacing={2}>
<Text font="callout" fontWeight={cur?'bold':'semibold'} foregroundStyle={cur?VP_ACCENT:VP_PRIMARY}>{ch.name}</Text>
{opening?<HStack spacing={6}><ProgressView progressViewStyle="circular"/><Text font="caption" fontWeight="semibold" foregroundStyle={VP_STATUS.systemOrange}>正在打开…</Text></HStack>:<Text font="caption" foregroundStyle={VP_SECONDARY}>{normLiveGroup(ch.group)+(ch.lines.length>1?' · '+String(ch.lines.length)+' 条线路':'')+(liveChannelIpv6Only(ch)?' · IPv6':'')}</Text>}
{/* 正在播另起一行（紫色），与分组/线路元信息分开；EPG 未加载/对不上时不占行。 */}
{epgText?<Text font="caption" foregroundStyle={VP_ACCENT} lineLimit={1}>{epgText}</Text>:null}
</VStack>
<Spacer/>
<Text font="caption" foregroundStyle={VP_SECONDARY} accessibilityHidden={true}>{'›'}</Text>
</HStack>
</Button>
</HStack>
}):(liveSub!=='fav'&&liveStep!=='channel'?null:(liveSub==='fav'&&!liveFilter.trim()?<VpEmpty icon="star" title="还没有收藏频道" desc="点频道左边的星标收藏，收藏的频道会集中在这里，找台不用翻分组。" actionTitle="看全部频道" actionIcon="tv" action={()=>{setLiveSub('channel');setLiveStep('source');setLiveGroup('');setLivePage(0)}}/>:<VpEmpty icon="magnifyingglass" title="没有匹配的频道" desc="这个分组/搜索下没有频道，换个关键词或清除筛选。" actionTitle="清除筛选" actionIcon="xmark.circle" action={()=>{setLiveFilter('');setLiveGroup('全部');setLivePage(0)}}/>))}
{liveSub==='fav'||liveStep==='channel'?livePager:null}
</Section>:null
]:[null,null,null]
const libView=(drawer==='home'&&stage!=='detail'&&videoSub==='mine')?[
<Section title={'源库（'+String(sources.length)+'）'+(pinsLive?'· 置顶 '+String(pinsLive):'')}>
{noticeRow('home:mine')}
<VpStatus icon="checkmark.circle.fill" color="systemGreen" text={'当前源：'+source.name+(siteMap[source.file]?' · '+siteMap[source.file].site:'')+(pinsLive?' · 置顶 '+String(pinsLive)+' 个':'')}/>
<HStack spacing={6}>
<Button title="导入源" buttonStyle="borderedProminent" controlSize="small" frame={{height:44}} disabled={busy.lib} action={()=>{setLinkOpen(false);setLibExpanded(false);setSiteOpen(false);setImportMenu(!importMenu)}}/>
<Button title={libExpanded?'收起':'全部源'} buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>{setLinkOpen(false);setImportMenu(false);setSiteOpen(false);setLibExpanded(!libExpanded)}}/>
<Button title={siteOpen?'收起':'源链接'} buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>{setLinkOpen(false);setImportMenu(false);setLibExpanded(false);if(!siteOpen){void fillFavTitles(siteFavs);noticeMine('源站链接：已解析 '+String(siteParsed)+'/'+String(siteTotal)+' 个源，去重后 '+String(siteGroups.groups.length)+' 个站点')}setSiteOpen(!siteOpen);setSitePage(0)}}/>
<Button title="导出备份" accessibilityLabel="导出视频备份" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.data||busy.lib} action={()=>{setLinkOpen(false);setImportMenu(false);setLibExpanded(false);setSiteOpen(false);void task(['data','lib'],askVideoBackup,'home:mine')}}/>
</HStack>
{importMenu?<VStack alignment="leading" spacing={6}>
<Button title="导入源文件" buttonStyle="bordered" disabled={busy.lib} action={()=>{setImportMenu(false);void task('lib',importPickedFiles)}}/>
<Button title="导入链接" buttonStyle="bordered" disabled={busy.lib} action={()=>{setImportMenu(false);setImportUrl('');setLinkOpen(true)}}/>
</VStack>:null}
{progressMap.lib?<VStack alignment="leading" spacing={6}>
<VpProgress label={progressMap.lib.label} pct={progressMap.lib.pct}/>
{keeperStatusText(keeperUi)?<HStack spacing={8}><Text font="caption2" foregroundStyle={VP_SECONDARY}>{keeperStatusText(keeperUi)}</Text><Spacer/>{keeperUi==='pip-closed'||keeperUi==='pip-failed'?<Button title="重新开启" buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>pipCtl.reopen()}/>:null}</HStack>:null}
</VStack>:null}
{libExpanded?<HStack spacing={4}>
<Button title={busy.lib?'自检中':'自检'} buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.lib} action={()=>void task('lib',selfCheck)}/>
<Button title={busy.lib?'检查中':'检查'} buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.lib} action={()=>void task('lib',checkSourceFiles)}/>
    {/* 坏源入口从顶部行内挪到这里：顶上只留三键，清理类的都收进「整理」。 */}
{badSrcCount>0?<Button title={'坏源'+String(badSrcCount)} buttonStyle="bordered" controlSize="small" frame={{height:44}} role="destructive" disabled={busy.lib} action={()=>setDelBad(true)}/>:null}
{userSourceCount>1?<Button title="去重" buttonStyle="bordered" controlSize="small" frame={{height:44}} role="destructive" disabled={busy.lib} action={()=>setDelDup(true)}/>:null}
<Button title="重置" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.lib} action={()=>{
resetAllCaps();crumbDone()
}}/>
{userSourceCount>0?<Button title="全删" buttonStyle="bordered" controlSize="small" frame={{height:44}} role="destructive" disabled={busy.lib} action={()=>setDelAll(true)}/>:null}
</HStack>:null}
{linkOpen?<VStack spacing={4}>
<HStack spacing={8}><TextField title="订阅/合集/直播链接（可多行）" value={importUrl} onChanged={onLinkChange}/>{importUrl?<Button title="✕" accessibilityLabel="清除输入" buttonStyle="bordered" controlSize="small" frame={{width:44,height:44}} action={()=>onLinkChange('')}/>:null}</HStack>
<HStack spacing={6}>
<Text font="caption2" foregroundStyle={VP_SECONDARY}>填好后点确认开始导入</Text>
<Spacer/>
<Button title="确认" buttonStyle="borderedProminent" disabled={busy.lib} action={confirmLinkImport}/>
</HStack>
</VStack>:null}
{siteOpen?<VStack alignment="leading" spacing={4}>
<HStack spacing={6}>
<Spacer/>
<Button title="收藏源站" buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>setFavImportOpen(!favImportOpen)}/>
<Button title="导入备份" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.data||busy.lib} action={()=>void task(['data','lib'],importSiteList,'home:mine')}/>
<Button title="导出备份" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.data||busy.lib} action={()=>void task(['data','lib'],exportSiteList,'home:mine')}/>
</HStack>
{favImportOpen?<VStack alignment="leading" spacing={4}>
<Text font="caption" foregroundStyle={VP_STATUS.systemOrange}>导入收藏：在下面粘贴站点链接</Text>
<HStack spacing={6}>
<TextField title="粘贴要收藏的站点链接" value={favImportText} onChanged={setFavImportText}/>{favImportText?<Button title="✕" accessibilityLabel="清除输入" buttonStyle="bordered" controlSize="small" frame={{width:44,height:44}} action={()=>setFavImportText('')}/>:null}
<Button title="确认" buttonStyle="borderedProminent" controlSize="small" frame={{height:44}} action={confirmFavImport}/>
</HStack>
<HStack spacing={8}><TextField title="自定义站名（空白等于自动拉取站名）" value={favNameText} onChanged={setFavNameText}/>{favNameText?<Button title="✕" accessibilityLabel="清除输入" buttonStyle="bordered" controlSize="small" frame={{width:44,height:44}} action={()=>setFavNameText('')}/>:null}</HStack>
</VStack>:null}
{siteFavs.length?<VStack alignment="leading" spacing={4}>
<Text font="subheadline" fontWeight="bold" foregroundStyle={VP_PRIMARY}>{'★ 我的收藏（'+String(siteFavs.length)+'）'}</Text>
{siteFavs.map(f=><VStack key={f.site} alignment="leading" spacing={2}>
<Text font="subheadline" fontWeight="semibold" foregroundStyle={VP_PRIMARY}>{'★ '+f.name}</Text>
<HStack spacing={6}>
<Button title={f.site.length>30?f.site.slice(0,27)+'…':f.site} buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>void openSite(f.site)}/>
<Spacer/>
<Button title="删除" buttonStyle="bordered" controlSize="small" frame={{height:44}} role="destructive" action={()=>removeSiteFav(f.site)}/>
</HStack>
</VStack>)}
</VStack>:null}
<Text font="subheadline" fontWeight="bold" foregroundStyle={VP_PRIMARY}>{'脚本源站（'+String(siteRows.length)+'）'}</Text>
<VpSearch title="过滤已解析站点" value={siteFilter} onChanged={(v:string)=>{setSiteFilter(v);setSitePage(0)}} onClear={()=>{setSiteFilter('');setSitePage(0)}}/>
{sitePages>1?<VpPager label={'第 '+String(sitePageCur+1)+' / '+String(sitePages)+' 页 · 共 '+String(siteRows.length)+' 条'} prevDisabled={sitePageCur<=0} nextDisabled={sitePageCur>=sitePages-1} onPrev={()=>setSitePage(sitePageCur-1)} onNext={()=>setSitePage(sitePageCur+1)}/>:null}
{siteImported.filter(x=>!siteGroups.groups.some(g=>g.site===x.site)).filter(x=>!siteFilter.trim()||x.site.toLowerCase().indexOf(siteFilter.trim().toLowerCase())>=0||x.name.toLowerCase().indexOf(siteFilter.trim().toLowerCase())>=0).map(x=><VStack key={x.site} alignment="leading" spacing={2}>
<HStack spacing={6}>
<Text font="subheadline" fontWeight="semibold" foregroundStyle={VP_PRIMARY}>{x.name}</Text>
<Text font="caption" fontWeight="bold" foregroundStyle={VP_STATUS.systemOrange}>无对应源</Text>
</HStack>
<HStack spacing={6}>
<Text font="footnote" foregroundStyle={VP_STATUS.systemOrange} frame={{width:36}}>!</Text>
<Button title={x.site.length>30?x.site.slice(0,27)+'…':x.site} buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>void openSite(x.site)}/>
<Spacer/>
<Button title="删除" buttonStyle="bordered" controlSize="small" frame={{height:44}} role="destructive" action={()=>saveSiteImported(siteImported.filter(y=>y.site!==x.site))}/>
</HStack>
</VStack>)}
{siteShown.map(g=><VStack key={g.site} alignment="leading" spacing={2}>
<HStack spacing={6}>
<Text font="subheadline" fontWeight="semibold" foregroundStyle={VP_PRIMARY}>{g.names[0]+(g.names.length>1?'（等 '+String(g.names.length)+' 个源）':'')}</Text>
<Text font="caption" foregroundStyle={VP_ACCENT}>{g.kind==='cms'?'CMS 接口':g.kind==='v2'?'规则源':g.kind==='legacy'?'老站源':'脚本源'}</Text>
</HStack>
<HStack spacing={6}>
<Button title={siteFavs.some(f=>f.site===g.site)?'★':'☆'} accessibilityLabel={siteFavs.some(f=>f.site===g.site)?'取消收藏此站点':'收藏此站点'} accessibilityAddTraits={siteFavs.some(f=>f.site===g.site)?'isSelected':undefined} buttonStyle="bordered" controlSize="small" frame={{width:44,height:44}} action={()=>toggleSiteFav(g.site,g.names[0])}/>
<Button title={g.site.length>34?g.site.slice(0,31)+'…':g.site} buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>void openSite(g.site)}/>
</HStack>
</VStack>)}
{siteGroups.unparsed.length&&!siteFilter.trim()?<Text font="caption2" foregroundStyle={VP_STATUS.systemOrange}>{'未解析出源站链接：'+siteGroups.unparsed.slice(0,10).join('、')+(siteGroups.unparsed.length>10?' 等 '+String(siteGroups.unparsed.length)+' 个':'')}</Text>:null}
{!siteRows.length&&!siteGroups.unparsed.length?(siteFilter.trim()?<VpEmpty icon="magnifyingglass" title="没有匹配的站点" desc={'没有站点或源名包含「'+siteFilter.trim()+'」，清除筛选看全部。'} actionTitle="清除筛选" actionIcon="xmark.circle" action={()=>{setSiteFilter('');setSitePage(0)}}/>:<VpEmpty icon="link" title="还没有源站链接" desc="源库里还没有导入的源。导入源文件或订阅链接后，源站链接会自动解析到这里。"/>):null}
</VStack>:null}
{libExpanded?<VStack alignment="leading" spacing={6}>
<VpSearch title="按名称或源站域名过滤" value={libFilter} onChanged={(v:string)=>{setLibFilter(v);setLibPage(0)}} onClear={()=>{setLibFilter('');setLibPage(0)}}/>
<Text font="caption" foregroundStyle={VP_SECONDARY}>{'共 '+String(filteredSources.length)+' 个源'+(libFilter.trim()?'（已按「'+libFilter.trim()+'」筛选）':'')+' · ★ 置顶排最前'}</Text>
{libPager}
{!libShown.length?<VpEmpty icon="magnifyingglass" title="没有匹配的源" desc={'没有名称或域名包含「'+libFilter.trim()+'」的源，换个关键词或清除筛选。'} actionTitle="清除筛选" actionIcon="xmark.circle" action={()=>{setLibFilter('');setLibPage(0)}}/>:null}
{libShown.map(s=><VStack key={s.file} alignment="leading" spacing={2}>
<HStack spacing={6}>
<Button title={pinRank(s.file)<999?'★':'☆'} accessibilityLabel={pinRank(s.file)<999?'取消置顶此源':'置顶此源'} accessibilityAddTraits={pinRank(s.file)<999?'isSelected':undefined} buttonStyle="bordered" controlSize="small" frame={{width:44,height:44}} disabled={busy.lib} action={()=>togglePin(s.file)}/>
<Button title={(source.file===s.file?'✓ ':'')+s.name+(capsView[s.file]?.searchable===false?(capsView[s.file]?.why==='detail'?'（仅详情）':'（不可搜）'):'')} accessibilityLabel={s.name} accessibilityAddTraits={source.file===s.file?'isSelected':undefined} buttonStyle={source.file===s.file?'borderedProminent':'bordered'} frame={{height:44}} disabled={busy.lib} action={()=>pickSource(s)}/>
<Spacer/>
<Button title="删除" buttonStyle="bordered" role="destructive" disabled={busy.lib} action={()=>setDelTarget(s)}/>
</HStack>
</VStack>)}
{libPager}
<Text font="caption" foregroundStyle={VP_SECONDARY}>{'★ = 置顶（可置顶多个，按置顶先后排）：全源搜索会先搜它们，结果里的源站列表也把它们排最前。'}</Text>
<Text font="caption" foregroundStyle={VP_SECONDARY}>{'当前：'+source.name+'。导入的 .py / .js 会在本机执行，.json 订阅会展开成多个源，仅导入可信文件。'}</Text>
</VStack>:null}
</Section>
]:[]
 // 请求与代理模块已下架：iOS 代理只有 TUN 模式，脚本内代理设置无意义，流量分流交给系统代理。
 // 诊断模块：所有运行日志（操作记录 + 自检 + Python 日志）集中在这里。
 // 诊断筛选：异常 = 错误/失败/异常/超时等关键词（与行内标红同一口径）。
const diagShown=(diagFilter==='bad'?diagLog.filter(l=>/错误|失败|异常|超时|Error|Exception|timeout|403|502/i.test(l)):diagLog).slice(0,4)
const diagView=(drawer==='settings'&&setSub==='general')?[
<Section title="诊断日志">
<VpHead title="诊断日志" subtitle="最近的关键记录，完整日志在文件里"/>
{noticeRow('settings:general')}
<HStack spacing={6}>
<VpChip title="全部" selected={diagFilter==='all'} action={()=>setDiagFilter('all')}/>
<VpChip title="只看异常" icon="exclamationmark.triangle" selected={diagFilter==='bad'} action={()=>setDiagFilter('bad')}/>
<Spacer/>
<Button title="复制日志" buttonStyle="bordered" controlSize="small" frame={{height:44}} fixedSize={{horizontal:true,vertical:false}} layoutPriority={1} action={()=>void copyDiagLog()}/>
<Button title="清空" buttonStyle="bordered" controlSize="small" frame={{height:44}} fixedSize={{horizontal:true,vertical:false}} layoutPriority={1} role="destructive" disabled={!diagLog.length} action={clearDiag}/>
</HStack>
{diagShown.map((l,i)=>{
    // 错误/失败/超时这类用红色，其余常规条目保持默认色。
const bad=/错误|失败|异常|超时|Error|Exception|timeout|403|502/i.test(l)
    // 每行压到 60 字：一屏能同时看到「最近发生了什么」，原文在日志文件里。
const shown=l.length<=60?l:l.slice(0,60)+'…'
return <HStack key={String(i)} alignment="top" spacing={8}>
<Image systemName={bad?'exclamationmark.circle.fill':'checkmark.circle'} foregroundStyle={bad?VP_STATUS.systemRed:VP_STATUS.systemGreen}/>
<Text font="footnote" foregroundStyle={bad?VP_STATUS.systemRed:VP_PRIMARY}>{shown}</Text>
</HStack>
})}
{!diagShown.length?<VpEmpty icon={diagFilter==='bad'?'checkmark.shield':'doc.text'} title={diagFilter==='bad'?'最近没有异常记录':'最近没有需要留意的记录'} desc="完整日志在文件里，这里只显示最近的关键记录。"/>:null}
</Section>,
]:[]
const aboutView=drawer==='settings'?[
setSub==='version'?
<Section title="版本">
<VpHead title="版本" subtitle="影视源播放工作台：视频、音乐、直播与网盘"/>
<HStack spacing={8}>
<Image systemName="play.rectangle.fill" foregroundStyle={VP_ACCENT}/>
<Text font="callout" fontWeight="bold" foregroundStyle={VP_PRIMARY}>{'VPlayer '+VER_TAG}</Text>
<Spacer/>
<Button title="一键备份" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.data||busy.lib||busy.liveLib||busy.music||busy.pik} action={()=>void task(['data','lib','liveLib','music','pik'],backupAll,'settings:version')}/>
<Button title="一键还原" buttonStyle="bordered" controlSize="small" frame={{height:44}} disabled={busy.data||busy.lib||busy.liveLib||busy.music||busy.pik} action={()=>void task(['data','lib','liveLib','music','pik'],pickRestore,'settings:version')}/>
</HStack>
{/* 备份/还原进度条贴在按钮下方，只读 version：搜索/lib 进度不串进版本页。 */}
{noticeRow('settings:version')}
{progressMap.version?<VpProgress label={progressMap.version.label} pct={progressMap.version.pct}/>:null}
<VpStatus icon="moon.zzz" text="长任务自动后台保活，切后台、熄屏不中断。"/>
</Section>:null,
setSub==='guide'?<Section title="说明">
<VpHead title="说明" subtitle="各模块用法与注意事项"/>
{noticeRow('settings:guide')}
{/* 说明行图标统一 frame 宽 24：music.note 等窄图标不定宽会让该行文字左移、与其余行不对齐 */}
<HStack alignment="top" spacing={10}>
<Image systemName="play.rectangle" foregroundStyle={VP_ACCENT} frame={{width:24}}/>
<VStack alignment="leading" spacing={2}>
<Text font="subheadline" foregroundStyle={VP_PRIMARY}>视频：「搜索」搜当前源或全源搜索，结果在「发现」；「追剧」看收藏，「我的」导入源、管源库。点剧选集播放，可换源续播。</Text>
</VStack>
</HStack>
<HStack alignment="top" spacing={10}>
<Image systemName="music.note" foregroundStyle={VP_ACCENT} frame={{width:24}}/>
<VStack alignment="leading" spacing={2}>
<Text font="subheadline" foregroundStyle={VP_PRIMARY}>音乐：导入自己的 LX 音源后搜索播放，不内置音源；小唱片单击暂停/播放、双击进播放器，可拖动挪位置（记住位置），× 彻底退出。起播互斥暂停其他模块；其他软件占用音频时自动暂停、退出后恢复。</Text>
</VStack>
</HStack>
<HStack alignment="top" spacing={10}>
<Image systemName="tv" foregroundStyle={VP_ACCENT} frame={{width:24}}/>
<VStack alignment="leading" spacing={2}>
<Text font="subheadline" foregroundStyle={VP_PRIMARY}>直播：「源」导入文件或链接，「频道」选源、选分类进频道列表，「收藏」只看收藏；订阅每日自动更新，多线路自动切换。</Text>
</VStack>
</HStack>
<HStack alignment="top" spacing={10}>
<Image systemName="externaldrive" foregroundStyle={VP_ACCENT} frame={{width:24}}/>
<VStack alignment="leading" spacing={2}>
<Text font="subheadline" foregroundStyle={VP_PRIMARY}>网盘：「文件」粘贴分享链接打开，点视频缓存后本地播放；排队缓存、再点取消、半截可续传；「收藏」「缓存」分别管理。</Text>
</VStack>
</HStack>
<HStack alignment="top" spacing={10}>
<Image systemName="link" foregroundStyle={VP_ACCENT} frame={{width:24}}/>
<VStack alignment="leading" spacing={2}>
<Text font="subheadline" foregroundStyle={VP_PRIMARY}>源链接自动解析，可收藏、导入/导出备份；源库工具在「全部源」展开后。</Text>
</VStack>
</HStack>
<HStack alignment="top" spacing={10}>
<Image systemName="archivebox" foregroundStyle={VP_ACCENT} frame={{width:24}}/>
<VStack alignment="leading" spacing={2}>
<Text font="subheadline" foregroundStyle={VP_PRIMARY}>备份：设置「版本」一键备份/还原，各模块也可单独导出；还原可选合并或覆盖。备份含网盘提取码，勿公开分享；不含缓存视频与直链。</Text>
</VStack>
</HStack>
<HStack alignment="top" spacing={10}>
<Image systemName="minus.circle" foregroundStyle={VP_ACCENT} frame={{width:24}}/>
<VStack alignment="leading" spacing={2}>
<Text font="subheadline" foregroundStyle={VP_PRIMARY}>手势：左右滑切换子 tab，选源/选集页右划逐级退回；欢迎页下滑最小化、左滑关闭。排查看设置「通用」诊断日志。</Text>
</VStack>
</HStack>
</Section>:null,
]:[null,null]
 // 主导航自绘底部栏（见 WelcomeGate 注释）：无系统 TabView、无选中态，
// 启动停在欢迎页（drawer=''），不选中任何模块，点底部栏/入口行直达模块。
const [musicOpen,setMusicOpen]=useState(false)
const [musicMounted,setMusicMounted]=useState(false)
const [musicPlayerSignal,setMusicPlayerSignal]=useState(0)
const [musicStopSignal,setMusicStopSignal]=useState(0)
const [musicFloat,setMusicFloat]=useState<any>(null)
const musicOpenRef=useRef(false)
const musicCloseAtRef=useRef(0)
// 模块抽屉：''=主 tab 栏（点 tab 直接进入模块），music/home/live/pikpak/settings=整屏模块+统一底部子栏。
// 各模块仿头部软件拆子 tab（视频 搜索/发现/追剧/我的、直播 频道/收藏/源、
// 网盘 文件/收藏/缓存、设置 通用/版本/说明），与音乐 返回/发现/搜索/歌单/我的同口径，
// 子 tab 第一项均为「返回」回欢迎页。启动 drawer='' 停欢迎页、不进任何子 tab；
// 打开视频落搜索子 tab（源库在「我的」；全源/分类/首页结果都在「发现」，搜索页不堆结果）。
// 主栏/子栏同用 VpBottomBar 统一规格占位排布（见 drawerPage），不用系统 TabView 栏、
// 不用 overlay 盖内容：系统栏宽高随项数变、overlay 会盖栏，两者都让底部栏跳来跳去。
// 状态都在 App 层/模块级队列，切子 tab 不丢搜索/播放/缓存。
// drawer/各子 tab 状态声明在上方 homeTab 处（直播区 filter 渲染期即读 liveSub，
// 声明必须在直播区之前，否则 TDZ ReferenceError 真机白屏）。
function markTabSwitch(label:string){tabSwitchStartedAt=Date.now();tabSwitchLabel=label}
function openDrawer(v:string,force?:boolean){
if(drawerRef.current===v)return
markTabSwitch('切tab·模块 '+v)
drawerRef.current=v;setDrawer(v)
// 点主 tab 进入后显示第一个内容子 tab，不恢复上次子 tab：
// 视频搜索（结果不丢，点「发现」看结果；详情/播放中不打断）、直播频道、网盘文件、设置通用；
// 音乐发现由 MusicView 在 active 变真时重置。
if(v==='home'&&stage!=='detail'){
// 悬挂的详情（加载中切模块）回视频时直达「发现」详情，不落搜索页丢选集。
if(detailSuspendedRef.current&&(detail||busyRef.current.detail)){detailSuspendedRef.current=false;setVideoSub('discover');setHomeTab(items.length?'result':'category');setStage('detail')}
else{if(videoSub!=='search')setVideoSub('search');if(homeTab!=='home')setHomeTab('home')}}
if(v==='live'){if(liveSub!=='channel')setLiveSub('channel');if(liveStep!=='source')setLiveStep('source');if(liveGroup)setLiveGroup('');if(livePage)setLivePage(0)
const sel=livePlaylistsRef.current.find(p=>p.id===liveSelId)??livePlaylistsRef.current[0]
setTimeout(()=>{if(drawerRef.current!=='live')return;if(sel&&sel.epgUrl)void fetchLiveEpg(sel);void autoUpdateLive()},300)}
if(v==='pikpak'&&pikSub!=='files')setPikSub('files')
if(v==='settings'){if(setSub!=='general')setSetSub('general');flushDiagUi()}
if(v==='music'){clearMusicFloatTap();musicOpenRef.current=true;if(!musicMounted)setMusicMounted(true);if(!musicOpen)setMusicOpen(true)}
}
function closeDrawer(){
markTabSwitch('切tab·返回欢迎页')
const v=drawerRef.current
musicCloseAtRef.current=Date.now();drawerRef.current='';setDrawer('')
if(v==='music'){musicOpenRef.current=false;setMusicOpen(false)}
// 「返回」回欢迎页，底部栏无选中态，再点同一模块照常直达。
}
// 小唱片：单击暂停/播放、双击进大唱片播放器页（判读见
// musicFloatTapTimerRef 注释）。音乐被其他模块暂停后只能靠这里或
// 音乐页播放钮手动恢复；单击播放走手动续播信号，照常互斥赢。
function openMusicPlayer(){openDrawer('music',true);setMusicPlayerSignal((v:number)=>v+1)}
function resumeMusicFloat(){musicAutoResumePendingAtRef.current=0;setMusicResumeSignal((v:number)=>v+1)}
function pauseMusicFloat(){musicAutoResumePendingAtRef.current=0;releasePlayback('music');setMusicPauseSignal((v:number)=>v+1)}
function clearMusicFloatTap(){if(musicFloatTapTimerRef.current){clearTimeout(musicFloatTapTimerRef.current);musicFloatTapTimerRef.current=null}}
function tapMusicFloat(){
if(musicFloatTapTimerRef.current){clearMusicFloatTap();openMusicPlayer();return}
musicFloatTapTimerRef.current=setTimeout(()=>{musicFloatTapTimerRef.current=null;if(musicPlayingRef.current)pauseMusicFloat();else resumeMusicFloat()},320)
}
function closeMusic(){closeDrawer()}
// 内部跳转（分类出结果、搜索完成、空状态去搜索、测试出分类）只改 homeTab 时，
// 视频子 tab 选中同步跟上（分类与结果都归「发现」、搜索表单归「搜索」），在「我的」时不被后台结果拽走。
// 子 tab 本身是统一底部栏按钮直达（见下方 onSelect），不再轮询系统 TabView 选中。
useEffect(()=>{if(tabSwitchStartedAt){diagTiming(tabSwitchLabel,tabSwitchStartedAt);tabSwitchStartedAt=0}},[drawer,videoSub,liveSub,pikSub,setSub])
useEffect(()=>{if(drawerRef.current!=='home'||videoSub==='mine')return
const want=(homeTab==='category'||homeTab==='result')?'discover':(homeTab==='follow'||homeTab==='history'?'follow':'search')
if(want!==videoSub)setVideoSub(want)},[videoSub,homeTab])
// 视频/直播起播暂停音乐并暂停网盘（此前只暂停音乐，网盘独立播放器
// 继续出声叠音）；网盘起播/续播在 onPlaybackState/onAudibleState 反向
// 暂停视频/直播与音乐，四路互斥对称。原生续播由状态回调+tick 仲裁。
useEffect(()=>{if(playing)tickStartRef.current();else if(!livePlayingRef.current)tickStopRef.current()},[playing])
useEffect(()=>{if(livePlaying)tickStartRef.current();else if(!playingRef.current)tickStopRef.current()},[livePlaying])
 // 返回结果列表（详情清空）时恢复被暂停的搜索。
useEffect(()=>{if(!detail&&!busyRef.current.detail)resumeSearch()},[detail])
// 详情加载中不恢复搜索：搜索批次与选集请求抢桥，连通源也会被堵到超时无选集。
useEffect(()=>{if(stage!=='detail'&&!busy.detail&&!playing&&!livePlaying)resumeSearch()},[stage,busy.detail,playing,livePlaying])
// 回顶部按钮的出现条件与小唱片避让共用这一份：必须当前就在视频抽屉的结果段，
// 切出结果段或关抽屉后 topJump 立刻为假，小唱片回原位 bottom 90（统一底部栏上方，栏下移后同步）。
const topJump=drawer==='home'&&homeTab==='result'&&stage==='home'&&!playing&&items.length>8
 // 返回 Scripting 的「关闭」按钮每个页面常驻，不只在首页。
// 关闭与最小化必须结构/外观一致：同一自绘函数、同尺寸圆形白底、同图标色与符号框，仅符号不同
// （关闭原 bordered 标题钮与最小化 plain 自绘钮并排时差异明显；bordered 内层背景还是胶囊形，
//  confirmationAction 是 prominent 白样式浅色下白底白图标，故两钮都 borderless 自绘：
//  无边框外观同 plain，但按下有系统变暗反馈，32 圆框整框命中）
const circleToolbarButton=(icon:string,label:string,action:()=>void)=><Button buttonStyle="borderless" accessibilityLabel={label} action={action}><ZStack frame={{width:44,height:44}} contentShape="rect"><VStack frame={{width:32,height:32}} background={{style:"white",shape:{type:"rect",cornerRadius:999}} as any}><Image systemName={icon} foregroundStyle="#111111" frame={{width:16,height:16}}/></VStack></ZStack></Button>
// 关闭/最小化只在根层 overlay 渲染一对：各页 toolbar 会被宿主合并（常驻隐藏层+当前页），真机出现各两个。
const closeOverlay=<VStack padding={{horizontal:16,top:8}}><HStack>{circleToolbarButton('xmark','关闭脚本',closeScript)}<Spacer/>{circleToolbarButton('minus','最小化脚本',minimizeScript)}</HStack><Spacer/></VStack>
 // 视频导航只用底部子 tab，不再保留五段左右滑屏：滑屏改 homeTab 会与子 tab 选中脱节。
 // 小窗保活视图只创建一次：App 每次搜索进度都会重渲染，
 // 在活着的小窗底下重建源视图会把小窗打掉（SideInstaller 真机踩过）。
const keeperPipViewRef=useRef<any>(null)
if(!keeperPipViewRef.current)keeperPipViewRef.current=<KeepAlivePipView/>
const keeperPipView=keeperPipViewRef.current
const videoDialog={
      // 一个 List 只能挂一个 confirmationDialog：导入 / 删一个 / 全删 / 清重复共用它，
      // 由 delTarget、delAll、delDup 决定这次是哪一个（Scripting 没有多弹窗叠加）。
title:videoBackupConfirm?'导出视频备份':(delBad?'清理坏源':(delDup?'清理重复源':(delAll?'彻底删除全部源':'彻底删除源'))),
isPresented:delTarget!==null||delAll||delDup||delBad||videoBackupConfirm,
onChanged:(v:boolean)=>{if(!v){setDelTarget(null);setDelAll(false);setDelDup(false);setDelBad(false);setVideoBackupConfirm(false)}},
actions:videoBackupConfirm?
<VStack spacing={8}>
<Text font="caption">{'将导出视频备份：源库全部 '+String(videoBackupCount)+' 个源（含源站地址与脚本正文），拿到文件的人都能导入。确认导出？'}</Text>
<Button title="确认导出" buttonStyle="borderedProminent" disabled={busy.data||busy.lib} action={()=>{setVideoBackupConfirm(false);void task(['data','lib'],exportVideoBackup,'home:mine')}}/>
<Button title="取消" buttonStyle="bordered" action={()=>{videoBackupPendingRef.current=null;setVideoBackupConfirm(false)}}/>
</VStack>
:delBad?
<VStack spacing={8}>
<Button title={'删除 '+String(badSrcCount)+' 个编译不过的源（连文件一起）'} buttonStyle="bordered" role="destructive" action={()=>{
setDelBad(false);void task('lib',purgeBadSources)
}}/>
<Button title="取消" buttonStyle="bordered" action={()=>setDelBad(false)}/>
</VStack>
:delDup?
<VStack spacing={8}>
<Button title="按内容去重清理" accessibilityLabel="按内容比对，每组只留一条，其余连文件删掉" buttonStyle="bordered" role="destructive" action={()=>{
setDelDup(false);void task('lib',purgeDupSources)
}}/>
<Button title="取消" buttonStyle="bordered" action={()=>setDelDup(false)}/>
</VStack>
:delAll?
<VStack spacing={8}>
<Button title={'删除全部 '+String(userSourceCount)+' 个源的文件'} buttonStyle="bordered" role="destructive" action={()=>{
setDelAll(false);void task('lib',purgeAllSources)
}}/>
<Button title="取消" buttonStyle="bordered" action={()=>setDelAll(false)}/>
</VStack>
:delTarget?
<VStack spacing={8}>
<Button title={'删除「'+String(delTarget.name)+'」的文件'} buttonStyle="bordered" role="destructive" action={()=>{
const t=delTarget;setDelTarget(null);if(t)void task('lib',()=>purgeSource(t))
}}/>
<Button title="取消" buttonStyle="bordered" action={()=>setDelTarget(null)}/>
</VStack>
:
<VStack spacing={8}>
<Button title="取消" buttonStyle="bordered" action={()=>setDelTarget(null)}/>
</VStack>
}
const restoreDialog={title:'一键还原',isPresented:restoreConfirm,onChanged:(v:boolean)=>{if(!v){setRestoreConfirm(false);restorePendingRef.current=null}},actions:
<VStack spacing={8}>
<Text font="caption">{restoreInfo+'。合并还原保留现有数据只补新增；覆盖还原先清空现有源库/清单/直播/追剧/历史/网盘收藏/音乐数据再写入。备份含网盘分享提取码，请勿公开分享。建议先点「一键备份」留一份当前数据再还原。'}</Text>
<Button title="合并还原" buttonStyle="borderedProminent" disabled={busy.data} action={()=>{setRestoreConfirm(false);void task(['data','lib','liveLib','music','pik'],()=>applyRestore('merge'),'settings:version')}}/>
<Button title="覆盖还原" buttonStyle="bordered" role="destructive" disabled={busy.data} action={()=>{setRestoreConfirm(false);void task(['data','lib','liveLib','music','pik'],()=>applyRestore('overwrite'),'settings:version')}}/>
<Button title="取消" buttonStyle="bordered" action={()=>{restorePendingRef.current=null;setRestoreConfirm(false)}}/>
</VStack>}
// 底部栏全仓统一规格（VpBottomBar，见 music_view）：主栏与各模块子栏（含音乐）
// 同外宽/高度/边距/圆角/图标字号，项数不同只均分内宽，切换模块栏不跳动。
// 内容与栏上下排布（栏占位不 overlay），内容不被栏遮挡、栏位置恒定在屏幕下方。
const BACK_ITEM={value:'back',title:'返回',icon:'chevron.left'}
// 左右滑切 tab：与底部栏同一顺序（含第一项「返回」），边界停住不循环。
// 视频详情阶段不切子 tab（swipe=false），改挂右划逐级返回手势（detailGesture），
// 详情优先：选集右划退回选源页、选源右划退回结果页，不与子 tab 滑动冲突。
// 处理函数存 ref 每渲染刷新：宿主可能保留同元素首次手势闭包，读 ref 才拿到最新状态。
const detailSwipeRef=useRef<any>(null)
detailSwipeRef.current=()=>{
if(playing)return
if(!pickPending&&epFocus&&variants.length>1){setEpFocus(false);return}
back()
}
// 键盘唤起时底部子 tab 栏固定底部被键盘遮住，不随键盘上移（各模块统一）。
const drawerPage=(content:any,items:any,selected:string,onSelect:(v:string)=>void,swipe=true,detailGesture?:any)=><VStack spacing={0} alignment="center" ignoresSafeArea={{regions:'keyboard',edges:'bottom'}} simultaneousGesture={detailGesture?detailGesture:(swipe?vpTabSwipe(items.map((m:any)=>m.value),selected,onSelect):undefined)}>{content}<Spacer/><VpBottomBar items={items} selected={selected} onSelect={onSelect}/></VStack>
const mainBar=<VpBottomBar items={WELCOME_MODULES} selected="" onSelect={(v:string)=>openDrawer(v,true)}/>
// 欢迎页不挂切模块滑动（避免一滑就进音乐，只点选进入）。下滑最小化/左滑关闭
// 手势挂根层 ZStack（见 return）：挂欢迎页 VStack 时内层 NavigationStack/List
// 滚动手势会抢走拖拽，最小化还原后尤其明显（真机左滑关闭失效）；根层同时手势
// 覆盖整屏且不随欢迎页重挂丢失。
const welcomePage=drawer===''?<VStack key={'welcome'+String(resumeEpoch)} spacing={0} alignment="center" ignoresSafeArea={{regions:'keyboard',edges:'bottom'}}><NavigationStack><WelcomeGate onOpenModule={(v:string)=>openDrawer(v,true)}/></NavigationStack><Spacer/>{mainBar}</VStack>:null
const videoContent=stage==='detail'?detailView:(videoSub==='mine'?libView:browseView)
const liveContent=liveSub==='source'?[liveView[0],liveView[1]]:[liveView[0],liveView[2]]
const setContent=setSub==='version'?aboutView[0]:(setSub==='guide'?aboutView[1]:diagView)
// 各模块内容页：同一元素复用到每个子 Tab，状态都在 App 层，切换子 tab 不丢搜索/播放/缓存队列。
const videoPage=(drawer==='home'||playing||busy.play)?<NavigationStack><ZStack alignment="bottomTrailing">
<List key={'vpList'+String(listEpoch)} navigationTitle="视频" navigationBarTitleDisplayMode="inline" confirmationDialog={videoDialog}>
{playingView}
{videoContent}
</List>
{topJump?<VStack alignment="trailing" padding={{bottom:16,trailing:16}}>
<Button title="回顶部" buttonStyle="bordered" controlSize="small" frame={{height:44}} action={()=>jumpTop()}/>
</VStack>:null}
</ZStack></NavigationStack>:null
const liveDrawerPage=(drawer==='live'||livePlaying||busy.livePlay)?<NavigationStack><List key={'vpLiveList'+String(liveListEpoch)} navigationTitle="直播" navigationBarTitleDisplayMode="inline">
{liveContent}
</List></NavigationStack>:null
const pikPage=(section:string)=><NavigationStack><List key={'vpPikList'+String(pikListEpoch)} navigationTitle="网盘" navigationBarTitleDisplayMode="inline">
<PikPakView key={'pik'+String(pikEpoch)} diag={pushDiag} section={section} onExportBackup={()=>void task(['data','pik'],()=>exportModuleBackup('pikpak'),'pikpak:'+pikSub)} exportBusy={busy.data||busy.pik} keeperStart={()=>{void keeperStart()}} keeperStop={()=>{void keeperStop()}} pauseSignal={pikPauseSignal} onClaimPlayback={(auto:boolean)=>claimPlayback('pik','网盘起播，网盘播放已暂停',auto?'auto':'manual')} active={drawer==='pikpak'} onPlaybackState={handlePikPlaybackState} onAudibleState={handlePikAudibleState}/>
</List></NavigationStack>
const setDrawerPage=drawer==='settings'?<NavigationStack><List navigationTitle="设置" navigationBarTitleDisplayMode="inline" confirmationDialog={restoreDialog}>
{setContent}
</List></NavigationStack>:null
return <ZStack alignment="bottomTrailing" ignoresSafeArea={{regions:'keyboard',edges:'bottom'}} simultaneousGesture={drawer===''?vpWelcomeSwipe(welcomeSwipeDown,welcomeSwipeLeft):undefined}>
<ZStack key="vpSlotMusic" accessibilityHidden={!musicOpen} frame={musicOpen?undefined:{width:1,height:1}} opacity={musicOpen?1:0.01}>{musicMounted?<MusicView diag={pushDiag}
onExportBackup={()=>void task(['data','music'],()=>exportModuleBackup('music'),'music')} exportBusy={busy.data||busy.music} onBack={closeMusic}
pauseSignal={musicPauseSignal} resumeSignal={musicResumeSignal} playerSignal={musicPlayerSignal}
stopSignal={musicStopSignal} active={musicOpen} sourcesSignal={musicSourcesEpoch} keeperStart={()=>keeperMusicStart()} keeperStop={()=>keeperMusicStop()}
onClaimPlayback={(auto:boolean)=>claimPlayback('music','音乐起播，网盘播放已暂停',auto?'auto':'manual')} onPlaybackState={handleMusicPlaybackState}/>:null}</ZStack>
<ZStack key="vpSlotWelcome" accessibilityHidden={drawer!==''} frame={drawer===''?undefined:{width:1,height:1}} opacity={drawer===''?1:0.01}>{drawer===''?welcomePage:null}</ZStack>
<ZStack key="vpSlotVideo" accessibilityHidden={drawer!=='home'} frame={drawer==='home'?undefined:{width:1,height:1}} opacity={drawer==='home'?1:0.01}>{(drawer==='home'||playing||busy.play)?drawerPage(videoPage,[BACK_ITEM,{value:'search',title:'搜索',icon:'magnifyingglass'},{value:'discover',title:'发现',icon:'safari'},{value:'follow',title:'追剧',icon:'heart'},{value:'mine',title:'我的',icon:'person'}],videoSub,(v:string)=>{
if(v==='back')closeDrawer();else{markTabSwitch('切tab·视频 '+v)
// 播放/详情不锁子 tab：切走只离开详情内容，播放器留顶部继续播，
// 点播放器「选集」可回选集；详情/选集数据保留不重取。
// 例外：点「发现」本身就是回详情（加载选集时切走再回来），不退出详情；
// 切到别的子 tab 记悬挂，回「发现」恢复详情而非结果页。
if(stage==='detail'&&v!=='discover'){detailSuspendedRef.current=true;setStage('home');setHistory([]);setEpFocus(false);setSwOpen(false)}
else if(v==='discover'&&detailSuspendedRef.current&&(detail||busyRef.current.detail)){detailSuspendedRef.current=false;setStage('detail')}
setVideoSub(v)
if(v==='discover')setHomeTab(items.length?'result':'category')
else if(v==='search')setHomeTab('home')
else if(v==='follow')setHomeTab('follow')}},true,stage==='detail'&&!playing?vpRightSwipe(()=>{if(detailSwipeRef.current)detailSwipeRef.current()}):undefined):null}</ZStack>
<ZStack key="vpSlotLive" accessibilityHidden={drawer!=='live'} frame={drawer==='live'?undefined:{width:1,height:1}} opacity={drawer==='live'?1:0.01}>{(drawer==='live'||livePlaying||busy.livePlay)?drawerPage(liveDrawerPage,[BACK_ITEM,{value:'channel',title:'频道',icon:'tv'},{value:'fav',title:'收藏',icon:'star'},{value:'source',title:'源',icon:'list.bullet'}],liveSub,(v:string)=>{
if(v==='back')closeDrawer();else{markTabSwitch('切tab·直播 '+v);if(v!==liveSub)setLiveSub(v)
if(livePage)setLivePage(0)
if(v==='channel'){if(liveStep!=='source')setLiveStep('source');if(liveGroup)setLiveGroup('')}}}):null}</ZStack>
<ZStack key="vpSlotPik" accessibilityHidden={drawer!=='pikpak'} frame={drawer==='pikpak'?undefined:{width:1,height:1}} opacity={drawer==='pikpak'?1:0.01}>{(drawer==='pikpak'||pikPlaying)?drawerPage(pikPage(pikSub),[BACK_ITEM,{value:'files',title:'文件',icon:'folder'},{value:'favs',title:'收藏',icon:'star'},{value:'cache',title:'缓存',icon:'internaldrive'}],pikSub,(v:string)=>{if(v==='back')closeDrawer();else{markTabSwitch('切tab·网盘 '+v);setPikSub(v)}}):null}</ZStack>
<ZStack key="vpSlotSettings" accessibilityHidden={drawer!=='settings'} frame={drawer==='settings'?undefined:{width:1,height:1}} opacity={drawer==='settings'?1:0.01}>{drawer==='settings'?drawerPage(setDrawerPage,[BACK_ITEM,{value:'general',title:'通用',icon:'gearshape'},{value:'version',title:'版本',icon:'info.circle'},{value:'guide',title:'说明',icon:'book'}],setSub,(v:string)=>{if(v==='back')closeDrawer();else{markTabSwitch('切tab·设置 '+v);setSetSub(v)}}):null}</ZStack>
{/* 小唱片浮标：音乐抽屉外常驻，单击暂停/播放、双击进播放器页；回顶部出现时上移避让。key 带播放态防宿主保留旧 action 闭包。 */}
<ZStack key="vpSlotFloat">{drawer!=='music'&&musicFloat?<MusicFloatButton key={'musicFloat'+String(topJump?154:90)+(musicFloat.playing?'p':'s')} img={musicFloat.img} playing={musicFloat.playing?true:false} bottom={topJump?154:90} action={tapMusicFloat} onDragStart={clearMusicFloatTap} onClose={()=>{clearMusicFloatTap();setMusicFloat(null);setMusicStopSignal((v:number)=>v+1)}}/>:null}</ZStack>
<ZStack key="vpSlotKeeper" accessibilityHidden={true}>{keeperPipView}</ZStack>
<ZStack key="vpSlotClose">{closeOverlay}</ZStack>
</ZStack>
}
async function run(){if(scriptPresenting)return;scriptPresenting=true
// 同 JS 上下文重开（关脚本后未杀进程再点开）：关闭闩锁不复位会让
// 保活小窗永久拉不起、第二次关闭被吞。最小化恢复不走这里复位。
if(!scriptMinimized){pipCtl.closed=false;scriptClosing=false;keeperOn=false;keeperMode='none'}
try{
 // modalPresentationStyle 默认 pageSheet（半屏，下滑直接退出脚本）；
 // 改成 fullScreen 全屏进入主界面，下滑不再误退出。
await Navigation.present({element:<App/>,modalPresentationStyle:'fullScreen'})
}finally{try{if(!scriptMinimized){try{runVpShutdown()}catch(e){}stopKeeperForExit();try{Script.exit()}catch(e){}}}finally{scriptPresenting=false}}}void run()
// 最小化后再次点开脚本：恢复呈现，不重复挂载监听
try{(Script as any).onResume(()=>{if(scriptMinimized&&!scriptPresenting){scriptMinimized=false;scriptResumeEpoch++;scriptResumeListeners.forEach(fn=>{try{fn()}catch(e){}});void run()}})}catch(e){}
