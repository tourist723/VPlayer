// PikPak 功能区 UI：粘贴分享链接匿名解析、文件夹浏览、缓存队列后播放、
// 链接/单视频收藏（长按复制链接）、缓存管理。名称完整换行显示，
// 缓存不阻塞界面：可继续浏览/切 Tab，默认单下载、排队任务预解析。
// 不做磁链/云解析/登录/云盘管理；链接用户自填，不内置任何分享。
// 定宽定高、自绘胶囊、图标+文字整体居中（宿主 bordered 按钮定宽会偏心/换行）。
      // 原画链单链限额（真机坐实：分段小 Range 刷新直链仍 416）：
      // 自动改走转码链，不只提示；转码链也限额再报错。
      // 探针不阻塞：刷新一条原画链，限额点前 1MB 起 Range 是否可达。
      // 原画半截与转码内容不是同一文件，删掉从头缓存转码链。
  // 缓存播放只入队不阻塞：可继续浏览/切 Tab/播其它内容，
  // 多个视频排队缓存（单下载+预解析），完成时播放最后点选的那个。
import {
AVPlayerView,
Button,
Group,
HStack,
Image,
PIPStatus,
ProgressView,
Section,
Spacer,
Text,
TextField,
VStack,
ZStack,
useEffect,
useObservable,
useRef,
useState
} from 'scripting'
import {
PikPakFavItem,
groupPikPakFavorites,
isPikPakFavorited,
pikpakFavKey,
pikpakFavShareUrl,
removePikPakFavorite,
sanitizePikPakFavList,
togglePikPakFavorite,
togglePikPakPin,
createPikPakLevelCache,
pikpakLevelCacheKey,
PikPakQueueTask,
createPikPakTaskQueue,
baseCacheKey,
chainIdFor,
PikPakShareClient,
ShareFile,
ShareRef,
formatDuration,
formatSize,
parseShareText,
thumbOf,
PikPakCachePhase,
CACHE_PHASE_LABEL,
cacheTaskKeyFor,
monotonicCacheProgress,
bestCacheEntryByBaseKey,
completeCacheByFileId,
orderCacheTasksActiveFirst,
orderCacheCandidates,
cacheCandidatePlayable,
planChainSwitch,
pickFreshChainAfterLimit,
predictCacheLimit,
TRANSCODED_CHAIN_LIMIT_BYTES
} from './pikpak_cache'
import {
activateVpAudioSession,
addVpAudioInterruptionListener,
watchVpAudioInterruptionEnd,
coverThumbUrl,
createCoverGate,
createDiagTimingGate,
listWindow,
LIST_WINDOW_FIRST,
registerVpShutdown
} from './share'
import {
PikPakDownloadProgress,
cleanupPikPakCacheOrphans,
clearPikPakCache,
downloadPikPakCached,
getCompletePikPakCache,
loadPikPakCacheIndex,
peekPikPakCacheAny,
peekPikPakCompleteByFileId,
pikpakCacheKey,
pikpakCacheStats,
pikpakDeviceId,
pikpakFetch,
pikpakMd5,
removePikPakCacheEntry,
updatePikPakCacheThumb,
extractPikPakCover,
loadPikPakCacheTaskTable,
savePikPakCacheTaskTable,
reconcilePikPakCacheTasks,
probePikPakCandidateTotal
} from './pikpak_host'
const G: any = globalThis as any;
// 统一视觉语言（仿音乐模块）：主色与 music_view/index 对齐为紫，
// 次要色/轨道色同规格；玻璃卡片圆角 20、胶囊 999、标题 19 粗 + 12 灰副标题。
const ACCENT: any = { light: "#6A4AE0", dark: "#A78BFA" };
const ACCENT_BG = "#6A4AE0";
const PRIMARY: any = { light: "#111111", dark: "#FFFFFF" };
const SECONDARY: any = { light: "#5B6472", dark: "#9CA3AF" };
const TRACK: any = { light: "#E9E9EE", dark: "#2C2C30" };
const BUTTON_BG = { light: "#E9E9EE", dark: "#2C2C30" };
// 状态文字色同 index 口径：浅色深档达 4.5:1，dark 系统色等效值。
const STATUS: any = { systemOrange: { light: "#C93400", dark: "#FF9F0A" }, systemGreen: { light: "#1F7A33", dark: "#30D158" }, systemRed: { light: "#D70015", dark: "#FF453A" } };
function deviceWidth(): number {
try {
const d = G.Device;
const w = Number((d && d.sceneBounds && d.sceneBounds.width) || (d && d.screen && d.screen.width) || 0);
if (w > 0) return w;
} catch (e) {}
return 390;
}
// 宽屏判定按场景宽而非机型：iPad 分屏窄窗（<700）应走手机口径
// （缩略图/播放器高/按钮宽），与选集网格、结果网格、底部栏同口径；
// 按 isiPad 判会在窄分屏里仍给 420 高播放器与 128 宽缩略图挤占内容。
function isPad(): boolean {
return deviceWidth() >= 700;
}
function actionButtonWidth(): number {
const content = Math.min(deviceWidth(), isPad() ? 760 : 430) - 72;
return Math.max(120, Math.floor((content - 10) / 2));
}
function quarterButtonWidth(): number {
const content = Math.min(deviceWidth(), isPad() ? 760 : 430) - 72;
return Math.max(56, Math.floor((content - 30) / 4));
}
// 滑动抑制点按（与 music_view 手势共享全局抑制窗，不新增导入边）：
// 子 tab 左右滑松手时宿主仍触发行/按钮 action，窗内吞掉误触。
function vpGuarded(fn: () => void): () => void {
return () => { if (Date.now() >= Number((globalThis as any).__vpSwipeSuppressUntil || 0)) fn(); };
}
function ActionButton(props: { title: string; systemImage?: string; prominent?: boolean;
destructive?: boolean; disabled?: boolean; width?: number; compact?: boolean; action: () => void;
accessibilityLabel?: string; selected?: boolean }) {
const tint = props.disabled ? SECONDARY : props.prominent ? "#FFFFFF" : props.destructive ? STATUS.systemRed : ACCENT;
const bg = props.prominent && !props.disabled ? ACCENT_BG : BUTTON_BG;
// 触控反馈与 index 同口径：borderless 按下变暗（plain 无高亮像没点中），
// 标签栈 contentShape="rect" 整框命中（透明区/Spacer 默认不命中）。
return (
<Button
buttonStyle="borderless"
accessibilityLabel={props.accessibilityLabel || props.title || undefined}
accessibilityAddTraits={props.selected ? "isSelected" : undefined}
role={props.destructive ? "destructive" : undefined}
disabled={props.disabled}
action={vpGuarded(props.action)}
>
<HStack
alignment="center"
spacing={4}
frame={{ width: props.width || actionButtonWidth(), height: props.compact ? 34 : 44 }}
contentShape="rect"
background={{ style: bg, shape: { type: "rect", cornerRadius: props.compact ? 17 : 20 } } as any}
>
<Spacer />
{props.systemImage ? <Image systemName={props.systemImage} foregroundStyle={tint} /> : null}
{props.title ? <Text font="footnote" foregroundStyle={tint} lineLimit={1} fixedSize={{ horizontal: true, vertical: false }} layoutPriority={1}>{props.title}</Text> : null}
<Spacer />
</HStack>
</Button>
);
}
function IconButton(props: { icon: string; tint?: any; label?: string; selected?: boolean; action: () => void }) {
return (
<Button buttonStyle="borderless" accessibilityLabel={props.label} accessibilityAddTraits={props.selected ? "isSelected" : undefined} action={vpGuarded(props.action)}>
<ZStack frame={{ width: 44, height: 44 }} contentShape="rect">
<Image systemName={props.icon} foregroundStyle={props.tint || SECONDARY} />
</ZStack>
</Button>
);
}
function StatusRow(props: any) {
if (!props.text) return null;
const color = (props.color && STATUS[props.color]) || props.color || SECONDARY;
return (
<HStack alignment="top" spacing={8}>
{props.busy ? <ProgressView progressViewStyle="circular" />
: <Image systemName={props.icon} foregroundStyle={color} accessibilityHidden={true} />}
<Text font="footnote" foregroundStyle={color}>{props.text}</Text>
<Spacer />
{props.onClose ? (
<Button buttonStyle="borderless" accessibilityLabel="关闭提示" action={props.onClose}>
<Image systemName="xmark.circle.fill" foregroundStyle={SECONDARY} accessibilityHidden={true}
frame={{ width: 44, height: 44 }} contentShape="rect" />
</Button>
) : null}
</HStack>
);
}
// 空状态卡片：图标 + 标题 + 说明 + 可选行动按钮（仿音乐「还没有可用音源」卡）。
// 行动按钮走自绘 ActionButton（borderless + 双 Spacer 图标文字整体居中、高 44）：
// 宿主 Button title+systemImage+borderedProminent 会预留图标位把文字挤偏，
// 真机「去搜索」类按钮文字不居中；定宽 168 与 index VpActionButton 同规格。
function EmptyCard(props: any) {
return (
<VStack alignment="leading" spacing={10} padding={16}
glassEffect={{ type: "rect", cornerRadius: 20 } as any}>
<HStack spacing={8}>
<Image systemName={props.icon} foregroundStyle={ACCENT} accessibilityHidden={true} />
<Text font="body" fontWeight="bold" foregroundStyle={PRIMARY} accessibilityHeading="h3">{props.title}</Text>
</HStack>
{props.desc ? <Text font="footnote" foregroundStyle={SECONDARY}>{props.desc}</Text> : null}
{props.actionTitle ? (
<ActionButton title={props.actionTitle} systemImage={props.actionIcon}
prominent width={168} action={props.action} />
) : null}
</VStack>
);
}
// 胶囊搜索框：放大镜 + 输入 + 一键清除，与音乐搜索页同款。
function SearchField(props: any) {
return (
<HStack spacing={8} padding={{ horizontal: 16, vertical: 0 }} frame={{ height: 44 }}
glassEffect={{ type: "rect", cornerRadius: 999 } as any}>
<Image systemName="magnifyingglass" foregroundStyle={SECONDARY} accessibilityHidden={true} />
<TextField title={props.title} value={props.value} onChanged={props.onChanged} />
{props.value ? (
<Button buttonStyle="borderless" accessibilityLabel="清除筛选" action={props.onClear}>
<Image systemName="xmark.circle.fill" foregroundStyle={SECONDARY} accessibilityHidden={true}
frame={{ width: 44, height: 44 }} contentShape="rect" />
</Button>
) : null}
</HStack>
);
}
// 缓存进度条：主色填充（失败红/完成绿由 color 传入），宽度按设备宽封顶。
// 宿主 ProgressView 只验证过 circular，百分比条自绘定宽轨道 + 填充。
function ProgressBar(props: any) {
const pct = Math.max(0, Math.min(100, Number(props.pct || 0)));
const w = props.width || Math.max(140, Math.min(deviceWidth(), 760) - 72);
const fill = pct > 0 ? Math.max(8, Math.round((w * pct) / 100)) : 0;
return (
<ZStack alignment="leading" accessibilityElement="combine" accessibilityLabel={props.label || "进度"} accessibilityValue={String(Math.round(pct)) + "%"}>
<VStack frame={{ width: w, height: 6 }}
background={{ style: TRACK, shape: { type: "rect", cornerRadius: 999 } } as any}>
<Text font={1} opacity={0} accessibilityHidden={true}>.</Text>
</VStack>
{fill > 0 ? (
<VStack frame={{ width: fill, height: 6 }}
background={{ style: props.color || ACCENT, shape: { type: "rect", cornerRadius: 999 } } as any}>
<Text font={1} opacity={0} accessibilityHidden={true}>.</Text>
</VStack>
) : null}
</ZStack>
);
}
// 网盘仓封面地址过滤：非 http/占位地址不加载（宿主无失败回调，坏图暂无负缓存）；
// 已知尺寸形态按显示宽降采样。
const pikCoverGate = createCoverGate({});
function Thumb(props: { url?: string; cover?: string; icon: string; w: number; h: number }) {
const img = props.cover
? <Image accessibilityHidden={true} filePath={props.cover} resizable scaleToFill frame={{ width: props.w, height: props.h }} clipShape={{ type: "rect", cornerRadius: 12 } as any} />
: props.url && pikCoverGate.shouldLoad(props.url)
? <Image accessibilityHidden={true} imageUrl={coverThumbUrl(props.url, props.w * 2)} resizable scaleToFill frame={{ width: props.w, height: props.h }} clipShape={{ type: "rect", cornerRadius: 12 } as any} />
: null;
return img || (
<VStack frame={{ width: props.w, height: props.h }}
background={{ style: TRACK, shape: { type: "rect", cornerRadius: 12 } } as any}>
<Image systemName={props.icon} foregroundStyle={SECONDARY} accessibilityHidden={true} />
</VStack>
);
}
// 缓存行固定行高（与封面同高 84）：标题一行溢出省略、一行大小/时长，
// 播放/删除等小按钮在大小/时长行下方横排，不再把行撑高。
function CacheRow(props: any) {
return (
<HStack alignment="center" spacing={10} frame={{ height: props.h }}>
<Thumb url={props.thumb} cover={props.cover} icon="play.rectangle" w={props.w} h={props.h} />
<VStack alignment="leading" spacing={2} frame={{ height: props.h }}>
<Text font="subheadline" fontWeight="semibold" foregroundStyle={PRIMARY} lineLimit={1}>{props.name}</Text>
<Text font="caption" foregroundStyle={(props.metaColor && STATUS[props.metaColor]) || props.metaColor || SECONDARY} lineLimit={1}>{props.meta}</Text>
{props.pct != null ? <ProgressBar pct={props.pct} color={props.barColor} width={168} /> : null}
<HStack spacing={8}>{props.children}</HStack>
</VStack>
<Spacer />
</HStack>
);
}
function storeGet<T>(key: string, fallback: T): T {
try { const v = G.Storage.get(key); return v == null ? fallback : JSON.parse(JSON.stringify(v)) as T; }
catch (e) { return fallback; }
}
function storeSet(key: string, value: any): void { try { G.Storage.set(key, value); } catch (e) {} }
type FolderLevel = { parentId: string; title: string };
type CachePayload = { ref: ShareRef; file: ShareFile; name: string;
baseKey: string; fraction: number | null; completed: number;
total: number | null; speed: number; resumed: number; path: string;
chain: string; chainLabel: string; notified: boolean;
preState: string; preError: string; preAt: number;
preClient: PikPakShareClient | null; preCandidates: any[] | null;
prePromise: Promise<void> | null; phaseAt: number; enqueuedAt: number };
type CacheTask = PikPakQueueTask<CachePayload>;
// 缓存队列放模块级：切 Tab、浏览其它分享、播放其它内容都不打断下载，
// 界面重挂载后从队列恢复显示。默认单下载（一条链跑满带宽、断点
// 口径单一），排队任务可预解析直链（上限 2），轮到下载时直接开下；
// 预解析结果超过 10 分钟视为过期，下载前重新解析，不拿旧直链硬下。
const MAX_PARALLEL_CACHE = 1;
const MAX_PRE_RESOLVE = 1;
const PRE_RESOLVE_TTL_MS = 10 * 60 * 1000;
const viewHooks = { diag: (text: string) => {}, keeperStart: () => {}, keeperStop: () => {},
onTasks: (tasks: CacheTask[]) => {}, onNotice: (text: string) => {},
onPlay: (path: string, name: string) => {}, onCacheChanged: () => {},
// 界面挂载/通知可见标记：抽屉关闭或在收藏/缓存子 tab 时完成通知
// 不许被 notified 吞掉，留到回文件页时补发一次（见组件内 effect）。
mounted: false, noticeVisible: false };
let playIntentKey = "";
// 链接层级会话缓存：只存内存不落盘，打开过的根目录/文件夹层级
// 后退/再进入直接命中。关脚本清理：模块级登记 shutdown（不随组件
// 卸载注销——离开抽屉组件会卸载、缓存还要留给再进入；只认关脚本）。
// 进程退出内存本身释放，shutdown 再显式 clear 双保险防不清。
type PikLevelEntry = { ref: ShareRef; client: PikPakShareClient; files: ShareFile[]; nextPage: string };
const pikLevelCache = createPikPakLevelCache<PikLevelEntry>({ ttlMs: 15 * 60 * 1000, maxEntries: 60 });
registerVpShutdown(() => { pikLevelCache.clear(); });
// 播放/浏览会话快照（内存）：跳播放器要换 List key 重建回顶部，
// 宿主可能连带重挂本组件；快照让重挂后播放与浏览层级原样恢复，
// 播放器本体也放模块级单例，重挂不新建不释放。关脚本 shutdown 清。
let pikPlayerSingleton: any = null;
const pikSession: { playing: { path: string; name: string } | null; currentRef: ShareRef | null;
stack: FolderLevel[]; files: ShareFile[]; nextPage: string; resultOrigin: string } =
{ playing: null, currentRef: null, stack: [], files: [], nextPage: "", resultOrigin: "files" };
registerVpShutdown(() => {
pikSession.playing = null; pikSession.currentRef = null; pikSession.stack = [];
pikSession.files = []; pikSession.nextPage = ""; pikSession.resultOrigin = "files";
});
// 已缓存视频点击后先异步校验才播放/转缓存：校验期间的重复点击
// 按取消处理。否则两次校验先后返回、第一个任务又恰好快速结束时，
// 第二次会再起一个同视频任务（队列去重只挡同时在跑的）。
const cacheVerifyPending = new Set<string>();
// 校验期间再点等于取消这次点击：校验返回后不播放也不转缓存。
const cacheVerifyCancelled = new Set<string>();
// 轻量耗时诊断（第 0 期）：缓存阶段/网盘列表耗时节流记录，
// 同标签 5 秒内只记一条，慢于 800ms 的不受节流；只进诊断日志。
const diagTiming = createDiagTimingGate({
emit: (text) => viewHooks.diag(text), minIntervalMs: 5000, slowMs: 800,
});
// 结构化缓存诊断：一行说清链/字节/状态/动作，用户发日志即可定位，
// 不带文件名/链接/标识（pushDiag 侧再统一去敏兜底）。
function cacheDiag(action: string, chain: string, completed: number,
total: number, extra: string): void {
viewHooks.diag("[缓存] 动作=" + action + " 链=" + (chain || "未知") +
" 字节=" + String(Math.max(0, Math.round(completed || 0))) + "/" +
(total > 0 ? String(Math.round(total)) : "未知") +
(extra ? " " + extra : ""));
}
let cacheQueue: ReturnType<typeof createPikPakTaskQueue<CachePayload>> | null = null;
let cacheRestoreStarted = false;
let cacheRestoring = false;
let lastPersistAt = 0;
let persistTimer: any = null;
const lastTaskStatus = new Map<string, string>();
// 任务表落盘：阶段/终态变化立即写，进度变化节流写（2 秒一次），
// 不随每个进度回调写 Storage 拖性能。只存定位与状态，不存直链。
function persistCacheTasksNow(): void {
const queue = cacheQueue;
if (!queue || cacheRestoring) return;
lastPersistAt = Date.now();
const tasks = queue.list().map((task) => {
const p = task.payload;
return {
taskId: task.id, baseKey: p.baseKey,
generation: Math.max(task.generation, queue.generationOf(task.id)),
phase: task.phase, name: p.name,
shareId: p.ref.shareId, fileId: p.file.id,
parentId: p.ref.parentId || "", passCode: p.ref.passCode || "",
url: p.ref.url || "", size: p.file.size || 0,
duration: p.file.duration || 0, thumb: p.file.thumb || "",
mime: p.file.mime || "", chain: p.chain, chainLabel: p.chainLabel,
completed: p.completed, total: p.total || 0,
error: task.error || "", path: p.path,
updatedAt: Date.now(), notified: p.notified,
};
});
savePikPakCacheTaskTable({ tasks, generations: queue.generations() });
}
// 关脚本时任务表立刻落盘：2 秒节流窗内的进度/状态不能丢，
// 否则重启对账按旧表恢复（已删任务复活/进度倒退）。
registerVpShutdown(() => {
if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
persistCacheTasksNow();
});
function persistCacheTasksSoon(): void {
const now = Date.now();
if (now - lastPersistAt >= 2000) { persistCacheTasksNow(); return; }
if (persistTimer) return;
persistTimer = setTimeout(() => {
persistTimer = null;
persistCacheTasksNow();
}, 2000 - (now - lastPersistAt));
}
function getCacheQueue() {
if (!cacheQueue) {
cacheQueue = createPikPakTaskQueue<CachePayload>({
maxParallel: MAX_PARALLEL_CACHE,
run: runCacheTask,
generations: loadPikPakCacheTaskTable().generations,
onChange: (tasks) => {
viewHooks.onTasks(tasks);
// 状态/阶段/代次变化立即落盘，纯进度变化节流落盘。运行中取消/
// 删除时 status 仍是 running、只有 phase 变 cancelled 且代次递增，
// 只看 status 会落进 2 秒节流窗，窗内杀进程重启对账把已删任务
// 按旧阶段恢复回来；新任务入队同理立即写，免得排队任务凭空消失。
let terminalChanged = false;
const seenIds = new Set<string>();
for (const t of tasks) {
seenIds.add(t.id);
const sig = t.status + "|" + t.phase + "|" + String(t.generation);
if (lastTaskStatus.get(t.id) !== sig) terminalChanged = true;
lastTaskStatus.set(t.id, sig);
}
// 任务被摘除（删除/清除已结束）也要立即落盘，否则 2 秒节流窗内
// 被杀进程，重启对账会把已删任务恢复回来。
for (const id of Array.from(lastTaskStatus.keys()))
if (!seenIds.has(id)) { terminalChanged = true; lastTaskStatus.delete(id); }
if (terminalChanged) persistCacheTasksNow();
else persistCacheTasksSoon();
},
});
void restoreCacheTasks();
}
return cacheQueue;
}
// 启动对账恢复：完成索引已有的任务丢弃且不补通知；上次中断的
// 恢复为已暂停待续传（completed 已由宿主按磁盘大小对账）；
// 恢复期间用户已新起同视频任务的以新任务为准，不覆盖。
async function restoreCacheTasks(): Promise<void> {
if (cacheRestoreStarted) return;
cacheRestoreStarted = true;
try {
const plan = await reconcilePikPakCacheTasks(viewHooks.diag);
const queue = getCacheQueue();
// 恢复循环期间不增量落盘，避免中途被杀时任务表只剩已恢复的一部分。
cacheRestoring = true;
let restored = 0;
for (const action of plan) {
if (action.action === "drop-complete") continue;
if (queue.list().some((t) => t.id === action.record.taskId)) continue;
const r = action.record;
const payload: CachePayload = {
ref: { shareId: r.shareId, parentId: r.parentId,
passCode: r.passCode, url: r.url },
file: { id: r.fileId, name: r.name, size: r.size, kind: "video",
mime: r.mime, thumb: r.thumb, duration: r.duration, raw: {} },
name: r.name, baseKey: r.baseKey,
fraction: r.total > 0 ? Math.min(1, action.completed / r.total) : null,
completed: action.completed, total: r.total || r.size || null,
speed: 0, resumed: 0, path: r.path, chain: r.chain,
chainLabel: r.chainLabel, notified: r.notified,
preState: "", preError: "", preAt: 0, preClient: null,
preCandidates: null, prePromise: null, phaseAt: Date.now(),
enqueuedAt: 0,
};
if (queue.restore(r.taskId, payload, action.phase,
r.generation, action.error)) restored++;
}
cacheRestoring = false;
if (plan.length) {
persistCacheTasksNow();
viewHooks.onTasks(queue.list());
viewHooks.onCacheChanged();
if (restored > 0)
viewHooks.diag("PikPak 缓存任务已恢复 " + String(restored) +
" 个待续传（不自动下载，点续传继续）。");
}
} catch (e) {
cacheRestoring = false;
viewHooks.diag("PikPak 缓存任务对账失败：" +
String((e as any)?.message || e).slice(0, 120));
}
}
// 阶段推进统一入口：代次守卫 + 转换合法性在队列层，上一阶段
// 耗时节流记诊断，阶段变化立即落盘任务表。
function setTaskPhase(task: CacheTask, generation: number,
phase: PikPakCachePhase): boolean {
const prevPhase = task.phase;
const prevAt = task.payload.phaseAt || task.phaseAt;
if (!getCacheQueue().setPhase(task.id, generation, phase)) return false;
task.payload.phaseAt = Date.now();
if (prevPhase !== phase)
// 耗时诊断只记标签与毫秒，不记剧名（与第 0 期口径一致）。
diagTiming("缓存阶段·" + CACHE_PHASE_LABEL[prevPhase], prevAt);
persistCacheTasksNow();
return true;
}
// 解析直链（预解析与下载前共用）：自带客户端与浏览互不干扰。
// 代次失效后结果直接丢弃，不写 payload、不改阶段。
async function resolveCacheCandidates(task: CacheTask,
generation: number): Promise<any[] | null> {
const queue = getCacheQueue();
const { ref, file } = task.payload;
viewHooks.keeperStart();
try {
const client = new PikPakShareClient({ fetchFn: pikpakFetch, md5Hex: pikpakMd5, deviceId: pikpakDeviceId() });
await client.openShare(ref);
if (!queue.isCurrent(task.id, generation)) return null;
const candidates = await client.playbackCandidates(file);
if (!queue.isCurrent(task.id, generation)) return null;
task.payload.preClient = client;
task.payload.preCandidates = candidates;
task.payload.preAt = Date.now();
task.payload.preState = "ready";
task.payload.preError = "";
return candidates;
} finally {
viewHooks.keeperStop();
}
}
// 排队预解析调度：单下载之外最多 1 个排队任务提前解析（并发克制：
// 预解析与下载同打解析接口，2 并发易触发限流连带下载被拦），
// 解析完回排队阶段等下载槽；预解析失败不判任务失败，
// 轮到下载时再解析一次（可能是瞬时网络问题），原因先记下。
let preResolveActive = 0;
const preResolveWaiting: CacheTask[] = [];
function kickPreResolve(task: CacheTask): void {
if (task.payload.preState === "resolving" || task.payload.preState === "ready" ||
task.payload.preState === "waiting")
return;
task.payload.preState = "waiting";
preResolveWaiting.push(task);
pumpPreResolve();
}
function pumpPreResolve(): void {
while (preResolveActive < MAX_PRE_RESOLVE && preResolveWaiting.length) {
const task = preResolveWaiting.shift() as CacheTask;
const generation = task.generation;
const queue = getCacheQueue();
if (task.status !== "queued" || !queue.isCurrent(task.id, generation)) {
task.payload.preState = "";
continue;
}
preResolveActive++;
task.payload.preState = "resolving";
try { setTaskPhase(task, generation, "resolving"); } catch (e) {}
task.payload.prePromise = (async () => {
try {
const candidates = await resolveCacheCandidates(task, generation);
if (candidates && queue.isCurrent(task.id, generation) &&
task.status === "queued")
setTaskPhase(task, generation, "queued");
} catch (e) {
if (queue.isCurrent(task.id, generation)) {
task.payload.preState = "failed";
task.payload.preError = String((e as any)?.message || e);
if (task.status === "queued")
setTaskPhase(task, generation, "queued");
viewHooks.diag("PikPak 预解析失败（下载时重试）：" +
task.payload.name + "：" + task.payload.preError.slice(0, 100));
}
} finally {
preResolveActive--;
if (queue.isCurrent(task.id, generation))
task.payload.prePromise = null;
// pump/notify 抛错不许卡预解析队列（finally 里再包一层）。
try { pumpPreResolve(); } catch (e) {}
try { queue.notify(); } catch (e) {}
}
})();
}
}
// 单个缓存任务：完整下载+校验+索引落盘后才通知一次。
// 保活按任务引用计数；代次失效（取消/删除/重缓存）后所有
// 回调静默丢弃，不写状态、不弹通知、不自动播放。
async function runCacheTask(task: CacheTask): Promise<void> {
const { ref, file } = task.payload;
const generation = task.generation;
const queue = getCacheQueue();
const current = () => queue.isCurrent(task.id, generation);
viewHooks.keeperStart();
let lastNotify = 0;
try {
// 诊断基线：排队等待与预解析命中/过期只记标签+毫秒，
// 用来判断单下载下排队是否过久、预解析是否白做。
if (task.payload.enqueuedAt > 0)
diagTiming("缓存·排队等待", task.payload.enqueuedAt);
setTaskPhase(task, generation, "resolving");
// 排队期间预解析还没完就轮到下载：等它完成，不重复解析。
if (task.payload.prePromise) await task.payload.prePromise;
if (!current()) throw new Error("已取消缓存。");
let candidates: any[] | null = task.payload.preCandidates;
let client: PikPakShareClient | null = task.payload.preClient;
if (candidates && client && task.payload.preAt > 0)
diagTiming(Date.now() - task.payload.preAt > PRE_RESOLVE_TTL_MS ?
"缓存·预解析过期" : "缓存·预解析命中", task.payload.preAt);
if (!candidates || !client ||
Date.now() - task.payload.preAt > PRE_RESOLVE_TTL_MS) {
candidates = await resolveCacheCandidates(task, generation);
client = task.payload.preClient;
}
if (!current() || !candidates || !client)
throw new Error("已取消缓存。");
if (!candidates.length) throw new Error("这个文件没有可用直链，分享可能已失效。");
// 选链口径在纯层 orderCacheCandidates：转码优先、大文件原画沉底
// 只作兜底（原画单链字节上限真机坐实），转码 TS 按可封装算可播。
if (!candidates.some((c) => cacheCandidatePlayable(c))) {
viewHooks.diag("PikPak 无可播链：" + candidates.map((c) => c.label + "/" + (c.codec || "未知编码")).join("、"));
throw new Error("没有系统播放器可播的链（转码档编码均不支持），不缓存假装完成。");
}
const attempt = async (picked: any, isSwitch: boolean) => {
const chainId = chainIdFor(picked.quality, picked.height || 0);
task.payload.chain = picked.quality;
task.payload.chainLabel = picked.label || "";
if (isSwitch) {
// 换链是另一份文件，进度按新链已有半截大小重置并记明原因，
// 不无故回 0；同链重试/刷新直链则进度只进不退。
const partial = loadPikPakCacheIndex().find(
(e) => e.key === pikpakCacheKey(ref.shareId, file.id, chainId));
task.payload.completed = partial && !partial.complete ? partial.size : 0;
task.payload.fraction = null;
task.payload.speed = 0;
viewHooks.diag("PikPak 换链进度重置：" + picked.label + "链已有 " +
String(task.payload.completed) + " 字节。");
}
const expected = picked.quality === "origin" ? file.size : 0;
if (!picked.avSupported && current())
viewHooks.onNotice("该文件容器/编码系统播放器可能不支持，缓存后仍打不开属格式问题。");
cacheDiag("选链", picked.label, task.payload.completed, 0,
"容器=" + picked.container + " 编码=" + (picked.codec || "未知") +
" 文件字节=" + String(file.size || 0) + " 时长秒=" +
(file.duration ? String(Math.round(file.duration)) : "未知"));
let speedBytes = task.payload.completed;
let speedAt = Date.now();
return downloadPikPakCached({
key: pikpakCacheKey(ref.shareId, file.id, chainId),
url: picked.url,
fileName: file.name,
expectedSize: expected,
expectedDuration: file.duration || 0,
thumb: file.thumb || "",
resume: {
shareId: ref.shareId,
fileId: file.id,
parentId: ref.parentId || "",
passCode: ref.passCode || "",
},
token: task.token,
diag: viewHooks.diag,
chainQuality: picked.quality,
chainId,
isCurrent: current,
onPhase: (phase) => { setTaskPhase(task, generation, phase); },
refreshUrl: async () => {
if (!current()) return "";
const fresh = await client.playbackCandidates(file);
if (!current()) return "";
const next = fresh.find(
(c) => chainIdFor(c.quality, c.height || 0) === chainId
);
return next ? next.url : "";
},
onProgress: (p: PikPakDownloadProgress) => {
if (!current()) return;
const now = Date.now();
const completed = monotonicCacheProgress(
task.payload.completed, p.completedBytes);
if (now - speedAt >= 500 && completed >= speedBytes) {
task.payload.speed = ((completed - speedBytes) * 1000) / (now - speedAt);
speedBytes = completed;
speedAt = now;
}
// 百分比与字节同口径只进不退（总大小未知时宿主 fraction 可能回退；
// 换链时 attempt 已把 fraction 重置为 null，不受此限）。
// 转封装阶段 fraction 是封装百分比（从 0 起），不与下载进度取 max，
// 否则永远停在 100% 看不出封装进展。
task.payload.fraction = p.fraction == null ? task.payload.fraction :
task.phase === "remuxing" ? p.fraction :
Math.max(task.payload.fraction || 0, p.fraction);
task.payload.completed = completed;
task.payload.total = p.totalBytes;
task.payload.resumed = p.resumedBytes;
if (now - lastNotify >= 1000 || p.fraction === 1) {
lastNotify = now;
queue.notify();
persistCacheTasksSoon();
}
},
});
};
let ordered = orderCacheCandidates(candidates, file.size);
// 大文件限额预判：转码链约 364MB、原画约 906MB 处真机精确被拒，
// 下载前探各可播候选链总大小（原画总大小即文件大小，不另探），
// 全超限且无更低清晰度链时直接报错，不久等下载到上限才失败；
// 有未超限链排到最前先走它。总大小探不到不判死，照常尝试。
if ((file.size || 0) > TRANSCODED_CHAIN_LIMIT_BYTES) {
const playable = ordered.filter((c) => cacheCandidatePlayable(c));
const entries: { candidate: any; total: number }[] = [];
for (const c of playable) {
if (!current()) throw new Error("已取消缓存。");
const total = c.quality === "origin" ? (file.size || 0) :
await probePikPakCandidateTotal(c.url, file.name, viewHooks.diag);
entries.push({ candidate: c, total });
}
const pred = predictCacheLimit(entries);
cacheDiag("限额预判", pred.ordered.length ? pred.ordered[0].label : "",
0, file.size || 0, "超限链=" + pred.over.map((o) =>
o.label + " " + String(o.total) + "/" + String(o.limit)).join(",") +
" 拦截=" + (pred.blocked ? "是" : "否"));
if (pred.blocked) {
const err: any = new Error("大文件缓存预判限额：" +
pred.over.map((o) => o.label + "链约 " + formatSize(o.total) +
" 超过单链上限约 " + formatSize(o.limit)).join("；") +
"，预计下载到上限处会被服务端拒绝，已直接停止避免久等。" +
"无更低清晰度链可换，请换一个分享链接再缓存。");
err.singleLinkLimit = true;
throw err;
}
ordered = pred.ordered.concat(
ordered.filter((c) => !cacheCandidatePlayable(c)));
}
let path = "";
let lastErr: any = null;
let freshRetried = false;
const triedChains = new Set<string>();
for (let i = 0; i < ordered.length; i++) {
if (!current()) throw new Error("已取消缓存。");
triedChains.add(chainIdFor(ordered[i].quality, ordered[i].height || 0));
try {
path = await attempt(ordered[i], i > 0);
lastErr = null;
break;
} catch (e) {
lastErr = e;
const plan = current() ? planChainSwitch(e, ordered[i].quality,
i + 1 < ordered.length, freshRetried) : "fail";
if (plan === "fail") throw e;
setTaskPhase(task, generation, "resolving");
if (plan === "fresh-other") {
// 任一链撞单链限额且候选耗尽（转码 852p 约 364MB 处同样被拒）：
// 重新解析新鲜候选，优先没试过的其他清晰度转码链（体积小更
// 可能下完），其次没试过的原画；都没有才同链新授权等待 20 秒
// 后从断点重试一次（授权窗口可能随时间恢复）。只做一轮。
freshRetried = true;
cacheDiag("限额换链", ordered[i].label, task.payload.completed,
task.payload.total || 0, "状态=" + String((e as any)?.httpStatus || 416) +
" 已试链=" + Array.from(triedChains).join(","));
let fresh: any[] = [];
try { fresh = await client.playbackCandidates(file); } catch (err) {}
if (!current()) throw new Error("已取消缓存。");
const next = pickFreshChainAfterLimit(fresh, triedChains, file.size);
if (!next) {
const err: any = e;
err.message = "单链字节限额：已试链均在同一字节处被服务端拒绝" +
"（新授权同上限），且无更低清晰度链可换。断点已保留，" +
"请换一个分享链接再缓存，或稍后点续传重试。";
throw err;
}
ordered.push(next);
cacheDiag("换链", next.label, 0, 0,
"原因=单链限额 未试链");
viewHooks.onNotice("当前链限额，自动换链缓存：" + file.name);
viewHooks.onCacheChanged();
continue;
}
cacheDiag("换链", ordered[i + 1].label, task.payload.completed,
task.payload.total || 0, "原因=" +
String((e as any)?.kind || ((e as any)?.singleLinkLimit ? "单链限额" : "不可用")) +
" 状态=" + String((e as any)?.httpStatus || "无"));
viewHooks.onNotice("当前链不可用，自动换链缓存：" + file.name);
viewHooks.onCacheChanged();
}
}
if (!path) throw lastErr || new Error("缓存失败。");
// 完成通知三道门：代次有效、校验已过（宿主返回即已校验）、
// 完成索引确已落盘；三者齐了才发，且每代次只发一次。
if (!current()) throw new Error("已取消缓存。");
const doneEntry = loadPikPakCacheIndex().find(
(e) => e.complete && e.path === path);
if (!doneEntry)
throw new Error("缓存校验完成但索引未落盘，请点续传重新校验。");
task.payload.path = path;
task.payload.fraction = 1;
task.payload.completed = doneEntry.size || task.payload.completed;
task.payload.total = doneEntry.size || task.payload.total;
task.payload.speed = 0;
setTaskPhase(task, generation, "done");
if (!doneEntry.cover)
void extractPikPakCover(doneEntry, viewHooks.diag).then((c) => {
if (c && queue.generationOf(task.id) === generation)
viewHooks.onCacheChanged();
});
cacheDiag("完成", task.payload.chainLabel, task.payload.completed, task.payload.total || 0, "");
if (!task.payload.notified) {
if (playIntentKey === task.id && viewHooks.mounted) {
task.payload.notified = true;
persistCacheTasksNow();
viewHooks.onPlay(path, file.name);
} else if (viewHooks.noticeVisible) {
task.payload.notified = true;
persistCacheTasksNow();
viewHooks.onNotice("缓存完成：" + file.name);
} else {
// 抽屉已关/通知不可见：不消费 notified，落盘留待回文件页补发一次，
// 否则完成通知被空钩子吞掉、用户只看到任务行变完成。
persistCacheTasksNow();
}
}
} catch (e) {
if (!current() || task.token.cancelled || (e as any)?.staleGeneration) {
// 旧代次收尾：不弹通知、不写完成状态；但取消行字节须与磁盘
// 对齐——取消前进度可能滞后，文件其实已下大半甚至下完，
// 不同步会让用户以为没下多少、重缓存秒完成像误判。
const chainId = chainIdFor(task.payload.chain || "transcoded",
Number(String(task.payload.chainLabel || "").replace(/[^0-9]/g, "")) || 0);
const partial = loadPikPakCacheIndex().find(
(x) => x.key === pikpakCacheKey(ref.shareId, file.id, chainId)) ||
loadPikPakCacheIndex().find((x) => x.fileId === file.id);
if (partial && partial.size > task.payload.completed) {
task.payload.completed = partial.size;
if (partial.expected > 0) task.payload.total = partial.expected;
task.payload.fraction = task.payload.total ?
Math.min(1, partial.size / task.payload.total) : task.payload.fraction;
}
task.payload.speed = 0;
viewHooks.diag("PikPak 缓存取消收尾：" + file.name + " 阶段 " + task.phase +
" 已落盘 " + String(task.payload.completed) + "/" +
String(task.payload.total || "未知") + " 字节，旧代次回调已丢弃。");
queue.notify();
} else {
task.payload.speed = 0;
cacheDiag("失败", task.payload.chainLabel, task.payload.completed,
task.payload.total || 0, "状态=" + String((e as any)?.httpStatus || "无") +
" 类型=" + String((e as any)?.kind || ((e as any)?.singleLinkLimit ? "单链限额" : "其他")) +
" 原因=" + String((e as any)?.message || e).slice(0, 160));
viewHooks.onNotice("缓存失败：" + file.name + "（" + String((e as any)?.message || e) + "）");
}
throw e;
} finally {
viewHooks.keeperStop();
if (current()) viewHooks.onCacheChanged();
persistCacheTasksSoon();
}
}
export type PikPakViewProps = {
diag: (text: string) => void;
keeperStart: () => void;
keeperStop: () => void;
// 抽屉子 tab：files 文件 / favs 收藏 / cache 缓存；单实例按此过滤区块，浏览与缓存状态不丢。
section?: string;
onExportBackup?: () => void;
exportBusy?: boolean;
// 抽屉是否打开：非 active 时任务回调只暂存不重渲染，隐藏层只留播放器。
active?: boolean;
// 起播前同步 claim（组合根仲裁）：auto=true 为缓存完成/校验完成
// 自动播，其他模块在播时让行返回 false；手动点播独占暂停其余三路。
onClaimPlayback?: (auto: boolean) => boolean;
onPlaybackState?: (v: boolean) => void;
// 实际出声态上抛（playing/waiting）：原生控制条续播没有 JS 回调，
// 靠轮询跃迁判读，供组合根做跨模块互斥仲裁。
onAudibleState?: (v: boolean) => void;
// 其他模块起播暂停网盘播放（跨模块互斥，只暂停不关闭，保留位置）。
pauseSignal?: number;
};
// 链路显示名：转码档带清晰度（t720p -> 转码链 720p），
// 旧条目 chain 为 transcoded/origin 时只显示链类型。
function chainDisplayName(chain: string, chainLabel?: string): string {
if (chainLabel) return chainLabel + "链";
const m = /^t(\d+)p$/.exec(String(chain || ""));
if (m) return "转码链 " + m[1] + "p";
if (chain === "transcoded") return "转码链";
if (chain === "origin") return "原画链";
return "";
}
function cacheTaskStatusText(task: CacheTask): string {
const p = task.payload;
const chain = chainDisplayName(p.chain, p.chainLabel);
const sizeText = (formatSize(p.completed) || "0 B") +
(p.total ? " / " + formatSize(p.total) : "");
if (task.status === "queued")
return (task.phase === "resolving" ? "预解析中" :
p.preState === "ready" ? "排队中（已预解析）" : "排队中") +
(chain ? " · " + chain : "") + " · " + sizeText;
if (task.status === "running")
return (
CACHE_PHASE_LABEL[task.phase] +
(chain ? "（" + chain + "）" : "") +
(p.fraction != null ? " " + Math.round(p.fraction * 100) + "%" : "") +
" · " + sizeText +
(p.speed > 0 ? " · " + formatSize(Math.round(p.speed)) + "/s" : "") +
(p.resumed > 0 ? " · 已续传 " + formatSize(p.resumed) : "")
);
if (task.status === "done")
return "缓存完成" + (chain ? "（" + chain + "）" : "") + " · " + sizeText;
if (task.status === "cancelled")
return "已暂停（半截保留，可续传）" + (chain ? " · " + chain : "") +
" · " + sizeText + (task.error ? " · " + task.error : "");
return "缓存失败：" + task.error + (chain ? " · " + chain : "") +
" · " + sizeText;
}
export function PikPakView(props: PikPakViewProps) {
const [input, setInput] = useState("");
const [busy, setBusyState] = useState(false);
// busy ref 镜像：宿主可能保留旧 action 闭包，只读 state 双击可并发
// 两次 openShare 层级错乱。入口判读走 ref，置位同步写 ref。
const busyRef = useRef(false);
function setBusy(v: boolean) { busyRef.current = v; setBusyState(v); }
// 收藏链接打开中：记录正在打开的收藏 key，行内转圈 + 「打开中…」。
// 此前 busy 状态行只挂在文件页，收藏 tab 点开链接毫无提示（真机反馈）。
// ref 同步存最新值防重复点：宿主可能保留旧 action 闭包，busy 状态读不到最新。
const [openingFav, setOpeningFav] = useState("");
const openingFavRef = useRef("");
function setOpeningFavAll(key: string) { openingFavRef.current = key; setOpeningFav(key); }
// 进入链接后打开文件夹同样行内转圈：记录正在打开的文件夹 id，
// 不再上方通知栏播报「正在加载…」，避免通知行插入使列表跳动。
const [openingFolder, setOpeningFolder] = useState("");
const openingFolderRef = useRef("");
function setOpeningFolderAll(id: string) { openingFolderRef.current = id; setOpeningFolder(id); }
const [error, setError] = useState("");
const [notice, setNoticeRaw] = useState("");
const [noticeSection, setNoticeSection] = useState("");
const sectionRef = useRef(props.section || "");
sectionRef.current = props.section || "";
function setNotice(v: string) { setNoticeSection(sectionRef.current); setNoticeRaw(v); }
const noticeHere = notice && (!props.section || noticeSection === props.section || noticeSection === "") ? notice : "";
const [currentRef, setCurrentRef] = useState<ShareRef | null>(pikSession.currentRef);
const [stack, setStack] = useState<FolderLevel[]>(pikSession.stack);
// 浏览栈镜像 ref：宿主可能保留同 key 元素首次渲染的 action 闭包，
// 返回按钮闭包里的 stack 停在根目录（length=1）就会每次直接回文件页、
// 不逐级回退（真机）。进/退目录一律读 stackRef 最新值并同步更新。
const stackRef = useRef<FolderLevel[]>(pikSession.stack);
function setStackAll(next: FolderLevel[]) { stackRef.current = next; setStack(next); }
// 结果页来源子 tab（files/favs）：收藏点开分享就在收藏内打开，
// 不跳文件子 tab；切换子 tab 只隐藏结果页，浏览栈/层级保留，
// 切回来源子 tab 仍在原层级；退到最底层回来源列表（收藏列表/
// 文件输入页）。state 供渲染判定，ref 供旧 action 闭包读最新值。
const [resultOrigin, setResultOrigin] = useState(pikSession.resultOrigin);
const resultOriginRef = useRef(pikSession.resultOrigin);
function setResultOriginAll(origin: string) { resultOriginRef.current = origin; setResultOrigin(origin); }
const [files, setFiles] = useState<ShareFile[]>(pikSession.files);
const [nextPage, setNextPage] = useState(pikSession.nextPage);
const [favs, setFavs] = useState<PikPakFavItem[]>(() =>
sanitizePikPakFavList(storeGet("vpPikpakFavs", []))
);
const [playing, setPlaying] = useState<{ path: string; name: string } | null>(pikSession.playing);
// shutdown handler 只登记一次，闭包 playing 恒为初值；走 ref 镜像判播放中。
const playingRef = useRef<any>(null); playingRef.current = playing;
// 会话快照同步（渲染期写内存对象，不触发渲染）：List 重建重挂时恢复。
pikSession.playing = playing; pikSession.currentRef = currentRef;
pikSession.stack = stack; pikSession.files = files;
pikSession.nextPage = nextPage; pikSession.resultOrigin = resultOrigin;
// 其他软件占用音频时是否自动恢复：中断前在播/缓冲才置真，关闭播放清掉。
const interruptedResumeRef = useRef(false);
const audioWatchCancelRef = useRef<null | (() => void)>(null);
const audibleRef = useRef(false);
useEffect(() => { try { props.onPlaybackState?.(!!playing); } catch (e) {} }, [playing]);
const [tasks, setTasks] = useState<CacheTask[]>(() => getCacheQueue().list());
const [cacheInfo, setCacheInfo] = useState<{ count: number; completeCount: number; bytes: number } | null>(null);
const [showCache, setShowCache] = useState(false);
// 网盘收藏默认展开：进收藏子 tab 直接看列表，仍可点「收起收藏」收起，
// 展开/收起只认 showFavs 开关（收藏子 tab 不强制展开，收起后不被顶回）。
const [showFavs, setShowFavs] = useState(true);
const [videoOnly, setVideoOnly] = useState(false);
// 文件/收藏就地筛选（界面态，不落盘）：按名称包含，换目录自动清。
const [fileFilter, setFileFilter] = useState("");
const [favFilter, setFavFilter] = useState("");
const [confirmClear, setConfirmClear] = useState(false);
// 单条缓存删除二次确认（HIG 破坏性操作）：首点变「确认删除」，再点才删大文件。
const [confirmDelete, setConfirmDelete] = useState("");
// 大列表增量渲染窗口（文件/收藏/缓存各一份，互不串扰）：首屏上限，
// 点「显示更多」补齐；换目录/改筛选时文件窗口重置（见下方 effect）。
const [fileShown, setFileShown] = useState(LIST_WINDOW_FIRST);
const [favShownCount, setFavShownCount] = useState(LIST_WINDOW_FIRST);
const [cacheShown, setCacheShown] = useState(LIST_WINDOW_FIRST);
const [cacheVer, setCacheVer] = useState(0);
const cacheVerRef = useRef(0);
const tasksSigRef = useRef("");
const tasksFlushAtRef = useRef(0);
const tasksPendingRef = useRef<CacheTask[] | null>(null);
const tasksTimerRef = useRef<any>(null);
const clientRef = useRef<PikPakShareClient | null>(null);
const playTokenRef = useRef(0);
if (!pikPlayerSingleton) pikPlayerSingleton = new (G.AVPlayer as any)();
const player = pikPlayerSingleton;
const pipStatus = useObservable<PIPStatus>();
// 关闭时先禁 PiP 并卸载播放器视图等系统收窗，下次播放恢复（同 index 口径）。
const [pipAllowed, setPipAllowed] = useState(true);
const pauseSignalRef = useRef(props.pauseSignal || 0);
useEffect(() => {
const sig = props.pauseSignal || 0;
if (!sig || sig === pauseSignalRef.current) return;
pauseSignalRef.current = sig;
// 清待起播意图必须在早退前：还没起播（缓存中）时其他模块起播，
// 缓存完成不许再自动播抢回来。诊断只在真播时记（下方）。
playIntentKey = "";
if (!playingRef.current) return;
interruptedResumeRef.current = false;
if (audioWatchCancelRef.current) { audioWatchCancelRef.current(); audioWatchCancelRef.current = null; }
try { player.pause(); } catch (e) {}
if (audibleRef.current) { audibleRef.current = false; try { props.onAudibleState?.(false); } catch (e) {} }
props.diag("其他模块起播，网盘播放已暂停");
}, [props.pauseSignal]);
// 实际出声上抛：原生控制条续播/暂停走官方状态回调即时上抛，
// 500ms 轮询作兜底。手动暂停再续播落在轮询间隔内时跃迁沿会被吞，
// 只靠沿触发跨模块互斥失效；上抛后组合根做电平仲裁（最后续播者赢）。
useEffect(() => {
function reportAudible(st: string) {
const audible = !!playingRef.current && (st === "playing" || st === "waitingToPlayAtSpecifiedRate");
audibleRef.current = audible;
try { props.onAudibleState?.(audible); } catch (e) {}
}
try { player.onTimeControlStatusChanged = (st: string) => { try { reportAudible(st); } catch (e) {} }; } catch (e) {}
const t = setInterval(() => { if (playingRef.current) reportAudible(player.timeControlStatus); }, 500);
return () => { clearInterval(t); try { player.onTimeControlStatusChanged = undefined; } catch (e) {} };
}, []);
const favsRef = useRef<PikPakFavItem[]>(favs);
// 收藏名称/封面补查防重：切子 tab 反复进收藏页不重复发请求（失败本轮不重试）。
const favMetaTriedRef = useRef<Set<string>>(new Set());
// 操作反馈瞬时化：notice 6 秒后自动收起（可点清除钮立即关）；error 保留到下一次操作。
useEffect(() => { setFileShown(LIST_WINDOW_FIRST); }, [stack, fileFilter, videoOnly]);
useEffect(() => { setFavShownCount(LIST_WINDOW_FIRST); }, [favFilter]);
// 切子 tab 清提醒：提醒只属于产生它的当前子 tab，不跨 tab 残留。
useEffect(() => { setNotice(""); setError(""); }, [props.section]);
useEffect(() => {
if (props.active === false) return;
const pending = tasksPendingRef.current;
tasksPendingRef.current = null;
setTasks(pending || getCacheQueue().list());
}, [props.active]);
useEffect(() => {
if (!notice) return;
const t = setTimeout(() => setNoticeRaw((cur: string) => (cur === notice ? "" : cur)), 6000);
return () => clearTimeout(t);
}, [notice]);
function saveFavs(next: PikPakFavItem[]) {
favsRef.current = next;
storeSet("vpPikpakFavs", next);
setFavs(next);
}
function shareMeta(list: ShareFile[]): { title: string; thumb: string } {
const cover = list.find((f) => (f.kind === "video" || f.kind === "photo") && f.thumb);
const first = list[0];
const title = !first ? "" : list.length === 1 ? first.name
: first.name + " 等 " + String(list.length) + " 项";
return { title, thumb: cover ? cover.thumb : "" };
}
function enrichFav(ref: ShareRef, meta: { title: string; thumb: string }) {
if (!meta.title && !meta.thumb) return;
const key = pikpakFavKey({ type: "share", shareId: ref.shareId, parentId: ref.parentId });
let changed = false;
const next = favsRef.current.map((f) => {
if (f.key !== key) return f;
const generic = /^(PikPak|网盘)分享 /.test(f.title);
const title = generic && meta.title ? meta.title : f.title;
const thumb = f.thumb || meta.thumb;
if (title === f.title && thumb === f.thumb) return f;
changed = true;
return { ...f, title, thumb };
});
if (changed) saveFavs(next);
}
async function fetchFavMeta(ref: ShareRef) {
try {
const client = new PikPakShareClient({ fetchFn: pikpakFetch, md5Hex: pikpakMd5, deviceId: pikpakDeviceId() });
await client.openShare(ref);
const page = await client.listFolder(ref.parentId || "");
enrichFav(ref, shareMeta(page.files));
} catch (e) {
props.diag("PikPak 收藏名称/封面获取失败：" + String((e as any)?.message || e).slice(0, 100));
}
}
function backfillFavMeta() {
favsRef.current
.filter((f) => f.type === "share" && (!f.thumb || /^(PikPak|网盘)分享 /.test(f.title)) && !favMetaTriedRef.current.has(f.key))
.forEach((f) => { favMetaTriedRef.current.add(f.key); void fetchFavMeta({ shareId: f.shareId, parentId: f.parentId || "",
passCode: f.passCode || "", url: f.url || "" }); });
}
function togglePinFav(item: PikPakFavItem) {
const r = togglePikPakPin(favsRef.current, item.key);
saveFavs(r.list);
setNotice(r.pinned ? "已置顶" : "已取消置顶");
}
function toggleFav(item: PikPakFavItem) {
const r = togglePikPakFavorite(favsRef.current, item);
saveFavs(r.list);
setNotice(r.added ? "已收藏" : "已取消收藏");
}
async function backfillCacheThumbs() {
let changed = false;
for (const e of loadPikPakCacheIndex()) {
if (e.complete && !e.cover) {
const cover = await extractPikPakCover(e, props.diag);
if (cover) changed = true;
}
}
if (changed) bumpCache();
const missing = loadPikPakCacheIndex().filter((e) => !e.thumb && !e.cover);
if (!missing.length) return;
const reasons: string[] = [];
const byShare = new Map<string, any[]>();
missing.forEach((e) => {
const sid = e.shareId || baseCacheKey(e.key).split("/")[0] || "";
const fid = e.fileId || baseCacheKey(e.key).split("/")[1] || "";
if (!sid || !fid) { reasons.push((e.name || e.key) + "：索引缺 shareId/fileId"); return; }
if (!byShare.has(sid)) byShare.set(sid, []);
byShare.get(sid).push(e);
});
let got = 0;
await Promise.all(Array.from(byShare.entries()).map(async ([sid, entries]) => {
const client = new PikPakShareClient({ fetchFn: pikpakFetch, md5Hex: pikpakMd5, deviceId: pikpakDeviceId() });
try {
const first = entries[0];
await client.openShare({ shareId: sid, parentId: first.parentId || "", passCode: first.passCode || "", url: "" });
} catch (err) {
reasons.push("打开分享失败：" + String((err as any)?.message || err).slice(0, 100));
return;
}
let idx = 0;
const worker = async () => {
while (idx < entries.length) {
const e = entries[idx++];
try {
const fid = e.fileId || baseCacheKey(e.key).split("/")[1] || "";
const info = await client.fileInfoRaw(fid);
const thumb = thumbOf(info);
if (thumb && updatePikPakCacheThumb(e.key, thumb)) got++;
else if (thumb) reasons.push((e.name || e.key) + "：缩略图回填索引未生效");
else reasons.push((e.name || e.key) + "：file_info 无缩略图字段（字段 " +
Object.keys(info || {}).slice(0, 12).join("/") + "）");
} catch (err) {
reasons.push((e.name || e.key) + "：file_info 失败 " +
String((err as any)?.message || err).slice(0, 100));
}
}
};
await Promise.all([worker(), worker(), worker()]);
}));
props.diag("PikPak 缓存预览图补查：" + String(got) + "/" + String(missing.length) +
" 个已回填" + (reasons.length ? "；未回填原因：" + reasons.join("；") : ""));
if (got) bumpCache();
}
async function refreshCacheInfo() {
try {
setCacheInfo(await pikpakCacheStats());
} catch (e) {}
}
function bumpCache() {
cacheVerRef.current += 1;
setCacheVer(cacheVerRef.current);
void refreshCacheInfo();
}
useEffect(() => {
// 收藏默认展开：进收藏子 tab 即补查名称/封面（此前靠点展开触发）。
if (props.section === "favs" && showFavs) backfillFavMeta();
if (props.section !== "favs" || (currentRef && stack.length)) setTasks(getCacheQueue().list());
// 回到通知可见的文件页时补发此前不可见期间的完成通知（只发一次，
// 多个只报最后一个，任务行里都能看到各自完成状态）。
if (!props.section || props.section === "files" || (props.section === "favs" && currentRef && stack.length && resultOriginRef.current === "favs")) {
const pendingDone = getCacheQueue().list().filter(
(t) => t.status === "done" && !t.payload.notified);
if (pendingDone.length) {
for (const t of pendingDone) {
t.payload.notified = true;
if (playIntentKey === t.id) playIntentKey = "";
}
persistCacheTasksNow();
setNotice("缓存完成：" + pendingDone[pendingDone.length - 1].payload.name);
}
}
}, [props.section]);
useEffect(() => {
bumpCache();
setTasks(getCacheQueue().list());
// 关闭脚本同步停网盘本地播放小窗：卸载清理在 Script.exit 时不保证执行。
const resumeAfterInterruption = () => {
if (!interruptedResumeRef.current) return;
interruptedResumeRef.current = false;
if (audioWatchCancelRef.current) { audioWatchCancelRef.current(); audioWatchCancelRef.current = null; }
if (!playingRef.current) return;
void activateVpAudioSession().then(() => {
if (!playingRef.current) return;
// 恢复让行：占用期间用户已手动起播其他模块时不抢权。
if (props.onClaimPlayback && !props.onClaimPlayback(true)) {
props.diag("音频占用已退出，但其他模块正在播放，网盘不自动恢复");
return;
}
try { player.play(); } catch (e) {}
props.diag("音频占用已退出，网盘播放自动恢复");
});
};
const offInterruption = addVpAudioInterruptionListener((type) => {
if (type === "began") {
const st = player.timeControlStatus;
if (playingRef.current && (st === "playing" || st === "waitingToPlayAtSpecifiedRate")) {
interruptedResumeRef.current = true;
try { player.pause(); } catch (e) {}
props.diag("其他软件占用音频，网盘播放已暂停，退出占用后自动恢复");
if (audioWatchCancelRef.current) audioWatchCancelRef.current();
audioWatchCancelRef.current = watchVpAudioInterruptionEnd(resumeAfterInterruption, () => interruptedResumeRef.current);
}
} else if (type === "ended") {
resumeAfterInterruption();
}
});
const unregisterShutdown = registerVpShutdown(() => {
interruptedResumeRef.current = false;
playTokenRef.current += 1;
try { player.pause(); } catch (e) {}
setPipAllowed(false);
setPlaying(null);
try { player.stop(); } catch (e) {}
try { player.dispose(); } catch (e) {}
// dispose 后置空单例：同 JS 上下文重开脚本时新建播放器，
// 不复用已释放的旧单例（shutdown handler 不注销、重登记靠 share 层）。
pikPlayerSingleton = null;
});
return () => {
offInterruption();
if (audioWatchCancelRef.current) { audioWatchCancelRef.current(); audioWatchCancelRef.current = null; }
unregisterShutdown();
// 切抽屉卸载兜底停播放器，避免孤儿小窗无人收尾；但跳播放器换
// List key 重建也会触发卸载，播放中卸载只摘钩子不释放播放器
// （快照恢复后继续播），真正停播走关播放钮/shutdown。
if (!pikSession.playing) {
playTokenRef.current += 1;
try { player.pause(); player.stop(); player.dispose(); } catch (e) {}
pikPlayerSingleton = null;
}
viewHooks.mounted = false;
viewHooks.noticeVisible = false;
viewHooks.onPlay = () => {};
viewHooks.onTasks = () => {};
viewHooks.onNotice = () => {};
viewHooks.onCacheChanged = () => {};
if (tasksTimerRef.current) {
clearTimeout(tasksTimerRef.current);
tasksTimerRef.current = null;
}
tasksPendingRef.current = null;
};
}, []);
  // 队列在模块级跑，界面钩子每轮渲染刷新到最新闭包。
viewHooks.diag = props.diag;
viewHooks.keeperStart = props.keeperStart;
viewHooks.keeperStop = props.keeperStop;
// 任务快照节流：下载进度回调很密，每次都 setTasks 会整页重渲染（含文件/收藏行）。
// 状态/阶段/整百分数变化立即刷，纯进度变化最多 1000ms 刷一次（尾随补刷最新值）；
// 收藏子 tab 不显示任务行，直接跳过，回到文件/缓存子 tab 时由下方 effect 补最新快照。
viewHooks.onTasks = (next: CacheTask[]) => {
// 抽屉关闭（非 active）：只暂存 pending 不 setTasks，隐藏层不为
// 下载进度重渲染；回抽屉时下方 effect 补最新快照。
if (props.active === false) { tasksPendingRef.current = next; return; }
const sig = next.map((t) => t.id + ":" + t.status + ":" + t.phase).join("|");
const nowMs = Date.now();
if (props.section === "favs" && !(currentRef && stack.length && resultOrigin === "favs")) { tasksPendingRef.current = next; return; }
if (sig === tasksSigRef.current && nowMs - tasksFlushAtRef.current < 1000) {
tasksPendingRef.current = next;
if (!tasksTimerRef.current) tasksTimerRef.current = setTimeout(() => {
tasksTimerRef.current = null;
const pending = tasksPendingRef.current;
tasksPendingRef.current = null;
if (pending) { tasksFlushAtRef.current = Date.now(); setTasks(pending); }
}, 1000);
return;
}
tasksSigRef.current = sig;
tasksFlushAtRef.current = nowMs;
tasksPendingRef.current = null;
setTasks(next);
};
// 提醒不跨 tab：只在网盘当前可见子 tab 显示；不在时只进诊断日志，
// 任务行本身有状态，不在其他模块/子 tab 冒出或回来时残留旧提醒。
viewHooks.onNotice = (text: string) => {
if (viewHooks.noticeVisible) setNotice(text);
};
viewHooks.onPlay = (path, name) => playPath(path, name, true);
viewHooks.onCacheChanged = bumpCache;
viewHooks.mounted = true;
viewHooks.noticeVisible = !props.section || props.section === "files" || (props.section === "favs" && !!(currentRef && stack.length) && resultOrigin === "favs");
function playPath(path: string, name: string, auto = false) {
// play 前同步 claim：手动点播独占暂停其余三路；自动播（缓存完成/
// 校验完成）其他模块在播时让行，只提示已缓存可点播，不抢权叠音。
if (props.onClaimPlayback && !props.onClaimPlayback(auto)) {
setNotice("已缓存完成：其他内容正在播放，点播放即可观看「" + name + "」");
props.diag("网盘自动播让行（其他模块在播）：" + name);
return;
}
interruptedResumeRef.current = false;
void activateVpAudioSession();
setPipAllowed(true);
setPlaying({ path, name });
setError("");
const token = ++playTokenRef.current;
let ready = false;
props.diag("PikPak 播放缓存：" + name);
player.onReadyToPlay = () => {
if (token !== playTokenRef.current) return;
ready = true;
props.diag("PikPak 播放器就绪：" + name + "，时长 " +
(Number(player.duration) > 0 ? Math.round(Number(player.duration)) + " 秒" : "未知"));
try { player.play(); } catch (e) {}
};
player.onError = (message: string) => {
if (token !== playTokenRef.current) return;
props.diag("PikPak 播放失败：" + name + "：" + String(message).slice(0, 160));
setError("播放失败：" + String(message).slice(0, 120));
};
setTimeout(() => {
if (token !== playTokenRef.current || ready) return;
props.diag("PikPak 播放 10 秒未就绪：" + name + "，位置 " + String(player.currentTime || 0) +
"，时长 " + String(player.duration || "未知"));
setError("播放器 10 秒未就绪，缓存文件可能编码不支持或结构异常。");
}, 10000);
try {
if (!player.setSource(path)) throw new Error("播放器拒绝加载缓存文件。");
player.play();
} catch (e) {
props.diag("PikPak 播放失败：" + name + "：" + String((e as any)?.message || e));
setError(String((e as any)?.message || e));
}
}
function enqueueCache(ref: ShareRef, file: ShareFile, wantPlay = false) {
setError("");
// 去重键统一认 fileId（跨分享同一视频同一任务），索引定位键
// 仍是 shareId/fileId，两者分开不混用。
const key = cacheTaskKeyFor(ref.shareId, file.id);
const baseKey = pikpakCacheKey(ref.shareId, file.id);
// 同一视频只触发一次缓存：已有排队/下载中任务时再点等于取消，
// 不再入队第二个。queue.cancel 对活跃任务返回 true 并真正取消
// （排队任务直接置取消不启动，运行任务置 token 并中断下载）；
// 取消收尾期间任务仍是 running，再点也只会重复取消、不会新起
// 一个与旧任务同写一个文件的任务，收尾后才能重新点击缓存。
// 同 fileId 经不同分享打开也算同一视频，一并认活跃任务。
const queue = getCacheQueue();
const sameFileTask = file.id
? queue.list().find((t) => t.id !== key && t.payload.file.id === file.id &&
(t.status === "queued" || t.status === "running"))
: undefined;
if (queue.cancel(key) || (sameFileTask && queue.cancel(sameFileTask.id))) {
if (playIntentKey === key || (sameFileTask && playIntentKey === sameFileTask.id))
playIntentKey = "";
persistCacheTasksNow();
setNotice("已取消缓存，半截文件保留，下次点缓存续传。");
return;
}
if (cacheVerifyPending.has(key)) {
cacheVerifyCancelled.add(key);
if (playIntentKey === key) playIntentKey = "";
setNotice("已取消。");
return;
}
if (wantPlay) playIntentKey = key;
else if (playIntentKey === key) playIntentKey = "";
// 本分享无完整缓存时再按 fileId 查跨分享完整缓存：命中直接
// 校验播放，不整份重下；校验不过才按本分享重新缓存。
const cachedOwn = peekPikPakCacheAny(baseKey);
const cached = cachedOwn && cachedOwn.complete ? cachedOwn :
peekPikPakCompleteByFileId(file.id) || cachedOwn;
if (cached && cached.complete && cached.path) {
cacheVerifyPending.add(key);
const verifyGen = queue.generationOf(key);
void getCompletePikPakCache(cached.key, file.name, cached.expected || 0, file.duration || 0, props.diag).then((hit) => {
if (queue.generationOf(key) !== verifyGen) {
bumpCache();
return;
}
if (cacheVerifyCancelled.has(key)) {
cacheVerifyCancelled.delete(key);
bumpCache();
return;
}
if (hit) playPath(hit.path, file.name, true);
else {
bumpCache();
startCacheTask(key, baseKey, ref, file, null);
}
}).then(
() => { cacheVerifyPending.delete(key); cacheVerifyCancelled.delete(key); },
() => { cacheVerifyPending.delete(key); cacheVerifyCancelled.delete(key); }
);
return;
}
startCacheTask(key, baseKey, ref, file, cached);
}
function startCacheTask(key: string, baseKey: string, ref: ShareRef,
file: ShareFile, cached: any) {
const queue = getCacheQueue();
const added = queue.enqueue(key, {
ref,
file,
name: file.name,
baseKey,
fraction: cached && cached.expected > 0 ?
Math.min(1, cached.size / cached.expected) : null,
completed: cached && cached.size > 0 ? cached.size : 0,
total: (cached && cached.expected) || file.size || null,
speed: 0,
resumed: 0,
path: cached && cached.path ? cached.path : "",
chain: cached && cached.chain ? cached.chain : "",
chainLabel: "",
notified: false,
preState: "", preError: "", preAt: 0, preClient: null,
preCandidates: null, prePromise: null, phaseAt: Date.now(),
enqueuedAt: Date.now(),
});
if (added) {
// 重缓存代次已在 enqueue 递增；排队任务立即预解析，
// 正在下载的任务由 runCacheTask 自己解析，不重复。
const task = queue.list().find((t) => t.id === key);
if (task && task.status === "queued") kickPreResolve(task);
persistCacheTasksNow();
}
setNotice(added ? "已加入缓存列表，后台缓存中" : "已在缓存列表中");
}
// 删除缓存（完整/半截/任务行统一入口）：同视频有任务在跑时先
// 取消并等它收尾再删文件与索引。直接删的话任务收尾登记半截
// 会把条目和文件写回来，表现为“删掉的视频又出现在缓存里”。
// 等待期间再点该视频只会重复取消（任务仍 running），不会新起。
async function deleteCacheEntry(key: string) {
// 任务行传 baseKey、索引行传链 key；误传任务去重键时按任务反查。
const knownTask = getCacheQueue().list().find((t) => t.id === key);
const base = knownTask ? knownTask.payload.baseKey : baseCacheKey(key);
const fileId = base.split("/")[1] || "";
const shareId = base.split("/")[0] || "";
const taskId = cacheTaskKeyFor(shareId, fileId);
const queue = getCacheQueue();
// 删除先递增代次：任务不在表里也递增，校验/抽封面等旧回调
// 凭旧代次一律丢弃，不会把已删视频写回列表或再弹通知。
queue.bumpGeneration(taskId);
// 只在确有校验进行中时记取消：无条件记会残留到下次缓存完成点击
// 播放时把那次点击吞掉（代次守卫已能丢弃删除前的校验回调）。
if (cacheVerifyPending.has(taskId)) cacheVerifyCancelled.add(taskId);
if (playIntentKey === taskId) playIntentKey = "";
// 同 fileId 经不同分享起的任务也算同视频，一并取消等收尾。
const active = () => queue.list().filter((t) =>
(t.id === taskId || t.payload.baseKey === base ||
(fileId && t.payload.file.id === fileId)) &&
(t.status === "queued" || t.status === "running"));
if (active().length) {
setNotice("正在取消缓存任务，收尾后删除…");
for (const t of active()) queue.cancel(t.id);
// 取消后下载/直链请求都有超时收尾；上限兜底防任务卡死删不掉。
// 超时仍未收尾则中止本次删除（与清理全部同口径）：任务还在写文件
// 时强删，收尾登记会把条目写回来；等它收尾后再删即可。
for (let waited = 0; active().length && waited < 35000; waited += 250)
await new Promise((resolve) => setTimeout(resolve, 250));
if (active().length) {
persistCacheTasksNow();
setNotice("缓存任务仍在收尾，未删除，稍后再删。");
bumpCache();
return;
}
}
const matched = queue.list().filter((t) =>
t.payload.baseKey === base || (fileId && t.payload.file.id === fileId));
const hints = {
baseKeys: matched.map((t) => t.payload.baseKey),
fileId,
paths: matched.map((t) => t.payload.path).filter(Boolean),
};
queue.remove(taskId);
for (const t of matched) queue.remove(t.id);
await removePikPakCacheEntry(base, hints);
persistCacheTasksNow();
setNotice("已删除缓存。");
bumpCache();
}
function copyFavLink(item: PikPakFavItem) {
const url = pikpakFavShareUrl(item);
if (!url) {
setNotice("这个收藏没有可复制的链接。");
return;
}
try {
const PB = G.Pasteboard;
if (PB && typeof PB.setString === "function") {
PB.setString(url);
setNotice(item.passCode ? "已复制分享链接（含提取码）" : "已复制分享链接");
return;
}
} catch (e) {}
setNotice("复制失败：当前环境不支持剪贴板。");
}
function newClient(): PikPakShareClient {
const client = new PikPakShareClient({ fetchFn: pikpakFetch, md5Hex: pikpakMd5, deviceId: pikpakDeviceId() });
clientRef.current = client;
return client;
}
function showFiles(client: PikPakShareClient, list: ShareFile[], cacheKey = "") {
setFiles(list);
const videos = list.filter((f) => f.kind === "video");
if (!videos.length) return;
const known = videos.filter((f) => f.duration > 0);
const sources = known.map((f) => f.durationSource || "未知字段").join("、");
props.diag("PikPak 视频时长：" + String(known.length) + "/" + String(videos.length) +
" 个有标注" + (sources ? "，来源 " + sources : "") +
(known.length < videos.length ? "，其余补查 file_info" : ""));
if (known.length >= videos.length) return;
void client.fillDurations(list).then((next) => {
const got = next.filter((f) => f.kind === "video" && f.duration > 0);
if (got.length > known.length) {
setFiles(next);
if (cacheKey) { const hit = pikLevelCache.get(cacheKey); if (hit) hit.files = next; }
props.diag("PikPak 时长补查：" + String(got.length) + "/" + String(videos.length) +
" 个有标注，来源 " + got.map((f) => f.durationSource || "").filter(Boolean).join("、"));
} else props.diag("PikPak 时长补查无结果：file_info/medias 均无时长字段，显示时长未知");
}).catch(() => {});
}
async function listLevel(client: PikPakShareClient, level: FolderLevel, append = false) {
const page = await client.listFolder(level.parentId, append ? nextPage : "");
const merged = append ? files.concat(page.files) : page.files;
const key = currentRef ? pikpakLevelCacheKey(currentRef.shareId, level.parentId) : "";
showFiles(client, merged, key);
setNextPage(page.nextPageToken);
if (currentRef && key) pikLevelCache.set(key, { ref: currentRef, client, files: merged, nextPage: page.nextPageToken });
}
// 层级缓存命中上屏：不发请求，client 一并恢复（带 pass_code_token，
// 进子文件夹不用重新打开分享）。返回是否命中。
function showCachedLevel(ref: ShareRef, level: FolderLevel, origin?: string): boolean {
const hit = pikLevelCache.get(pikpakLevelCacheKey(ref.shareId, level.parentId));
if (!hit) return false;
clientRef.current = hit.client;
setCurrentRef(ref);
setVideoOnly(false);
setFileFilter("");
enrichFav(ref, shareMeta(hit.files));
setStackAll([level]);
setResultOriginAll(origin === "favs" ? "favs" : "files");
showFiles(hit.client, hit.files, pikpakLevelCacheKey(ref.shareId, level.parentId));
setNextPage(hit.nextPage);
props.diag("PikPak 分享层级缓存命中：" + String(hit.files.length) + " 项（会话缓存，未发请求）");
return true;
}
async function openShare(ref: ShareRef, title?: string, origin?: string) {
if (busyRef.current) return;
const rootLevel: FolderLevel = { parentId: ref.parentId || "", title: title || "分享内容" };
if (showCachedLevel(ref, rootLevel, origin)) { setError(""); setNotice(""); setOpeningFavAll(""); return; }
const startedAt = Date.now();
setBusy(true);
setError("");
setNotice("");
props.keeperStart();
try {
const client = newClient();
await client.openShare(ref);
const level = rootLevel;
const page = await client.listFolder(level.parentId);
pikLevelCache.set(pikpakLevelCacheKey(ref.shareId, level.parentId),
{ ref, client, files: page.files, nextPage: page.nextPageToken });
setCurrentRef(ref);
setVideoOnly(false);
setFileFilter("");
enrichFav(ref, shareMeta(page.files));
setStackAll([level]);
setResultOriginAll(origin === "favs" ? "favs" : "files");
showFiles(client, page.files, pikpakLevelCacheKey(ref.shareId, level.parentId));
setNextPage(page.nextPageToken);
props.diag("PikPak 分享已打开：" + String(page.files.length) + " 项");
diagTiming("网盘列表·打开分享", startedAt, String(page.files.length) + " 项");
} catch (e) {
setError(String((e as any)?.message || e));
} finally {
props.keeperStop();
setBusy(false);
setOpeningFavAll("");
}
}
function openFromInput() {
const ref = parseShareText(input);
if (!ref) {
setError("没识别到网盘分享链接，粘贴完整链接或分享文本（含提取码）再试。");
return;
}
void openShare(ref);
}
function favoriteFromInput() {
const ref = parseShareText(input);
if (!ref) {
setError("没识别到网盘分享链接，先粘贴链接再收藏。");
return;
}
const item = favShareItem(ref, "网盘分享 " + ref.shareId.slice(-6));
const wasFav = isPikPakFavorited(favsRef.current, pikpakFavKey(item));
toggleFav(item);
if (!wasFav) void fetchFavMeta(ref);
}
async function enterFolder(file: ShareFile) {
const client = clientRef.current;
if (!client || busyRef.current || openingFolderRef.current) return;
const hit = currentRef ? pikLevelCache.get(pikpakLevelCacheKey(currentRef.shareId, file.id)) : null;
if (hit && currentRef) {
clientRef.current = hit.client;
setError("");
setFileFilter("");
setStackAll(stackRef.current.concat([{ parentId: file.id, title: file.name }]));
showFiles(hit.client, hit.files, pikpakLevelCacheKey(currentRef.shareId, file.id));
setNextPage(hit.nextPage);
props.diag("PikPak 文件夹层级缓存命中：" + String(hit.files.length) + " 项（会话缓存，未发请求）");
return;
}
const startedAt = Date.now();
setOpeningFolderAll(file.id);
setBusy(true);
setError("");
try {
const level: FolderLevel = { parentId: file.id, title: file.name };
const page = await client.listFolder(level.parentId);
if (currentRef) pikLevelCache.set(pikpakLevelCacheKey(currentRef.shareId, level.parentId),
{ ref: currentRef, client, files: page.files, nextPage: page.nextPageToken });
setFileFilter("");
setStackAll(stackRef.current.concat([level]));
showFiles(client, page.files, currentRef ? pikpakLevelCacheKey(currentRef.shareId, level.parentId) : "");
setNextPage(page.nextPageToken);
diagTiming("网盘列表·进文件夹", startedAt, String(page.files.length) + " 项");
} catch (e) {
setError(String((e as any)?.message || e));
} finally {
setBusy(false);
setOpeningFolderAll("");
}
}
async function goBack() {
const client = clientRef.current;
if (!client || busyRef.current || stackRef.current.length <= 1) return;
const startedAt = Date.now();
setBusy(true);
setError("");
try {
const next = stackRef.current.slice(0, -1);
const level = next[next.length - 1];
const hit = currentRef ? pikLevelCache.get(pikpakLevelCacheKey(currentRef.shareId, level.parentId)) : null;
if (hit && currentRef) {
clientRef.current = hit.client;
setFileFilter("");
setStackAll(next);
showFiles(hit.client, hit.files, pikpakLevelCacheKey(currentRef.shareId, level.parentId));
setNextPage(hit.nextPage);
props.diag("PikPak 返回上级层级缓存命中：" + String(hit.files.length) + " 项（会话缓存，未发请求）");
return;
}
const page = await client.listFolder(level.parentId);
if (currentRef) pikLevelCache.set(pikpakLevelCacheKey(currentRef.shareId, level.parentId),
{ ref: currentRef, client, files: page.files, nextPage: page.nextPageToken });
setFileFilter("");
setStackAll(next);
showFiles(client, page.files, currentRef ? pikpakLevelCacheKey(currentRef.shareId, level.parentId) : "");
setNextPage(page.nextPageToken);
diagTiming("网盘列表·返回上级", startedAt, String(page.files.length) + " 项");
} catch (e) {
setError(String((e as any)?.message || e));
} finally {
setBusy(false);
}
}
async function loadMore() {
const client = clientRef.current;
if (!client || busyRef.current || !nextPage || !stack.length) return;
const startedAt = Date.now();
setBusy(true);
try {
await listLevel(client, stackRef.current[stackRef.current.length - 1], true);
// files 是闭包旧值（加载前计数），详情只记耗时不报假计数。
diagTiming("网盘列表·加载更多", startedAt);
} catch (e) {
setError(String((e as any)?.message || e));
} finally {
setBusy(false);
}
}
function favShareItem(ref: ShareRef, title: string, thumb = ""): PikPakFavItem {
return {
key: "",
type: "share",
title,
thumb,
addedAt: Date.now(),
shareId: ref.shareId,
parentId: ref.parentId,
passCode: ref.passCode,
url: ref.url,
};
}
function favVideoItem(ref: ShareRef, file: ShareFile): PikPakFavItem {
return {
key: "",
type: "video",
title: file.name,
addedAt: Date.now(),
shareId: ref.shareId,
parentId: stackRef.current.length ? stackRef.current[stackRef.current.length - 1].parentId : ref.parentId,
passCode: ref.passCode,
url: ref.url,
fileId: file.id,
name: file.name,
size: file.size,
thumb: file.thumb,
duration: file.duration,
mime: file.mime,
};
}
function openFav(item: PikPakFavItem) {
const ref: ShareRef = {
shareId: item.shareId,
parentId: item.parentId || "",
passCode: item.passCode || "",
url: item.url || "",
};
if (item.type === "share") {
if (openingFavRef.current) return;
setOpeningFavAll(item.key);
setError("");
void openShare(ref, item.title, "favs");
return;
}
const file: ShareFile = {
id: item.fileId || "",
name: item.name || item.title,
size: item.size || 0,
kind: "video",
mime: item.mime || "",
thumb: item.thumb || "",
duration: item.duration || 0,
raw: {},
};
enqueueCache(ref, file, true);
}
const favShown = favFilter.trim()
? favs.filter((f) => (f.title + " " + (f.name || "")).toLowerCase().indexOf(favFilter.trim().toLowerCase()) >= 0)
: favs;
const groups = props.section === "favs" || !props.section ? groupPikPakFavorites(favShown) : { share: [], video: [] };
const thumbW = isPad() ? 128 : 112;
const thumbH = 84;
const cacheThumbW = isPad() ? 128 : 112;
const cacheThumbH = 84;
const playerHeight = isPad() ? 420 : 220;
const sections: any[] = [];
// 非 active（抽屉关闭但播放中常驻）：只渲染播放器 section，
// 文件/收藏/缓存列表不构造、不为隐藏模块拼行。
const hiddenOnlyPlayer = props.active === false;
const inResult = !!(currentRef && stack.length);
const inOriginResult = inResult && (!props.section || props.section === resultOrigin);
if (playing) {
sections.push(
<Section title="正在播放">
<AVPlayerView
player={player}
pipStatus={pipStatus}
renderingMode="controller"
showsPlaybackControls
allowsPictureInPicturePlayback={pipAllowed}
canStartPictureInPictureAutomaticallyFromInline={pipAllowed}
frame={{ height: playerHeight }}
/>
<VStack alignment="leading" spacing={2}>
<Text font="body" fontWeight="bold" foregroundStyle={PRIMARY}>{playing.name}</Text>
<Text font="caption" foregroundStyle={SECONDARY}>本地缓存播放</Text>
</VStack>
<HStack spacing={10}>
<ActionButton
title="关闭播放"
systemImage="xmark.circle"
action={() => {
interruptedResumeRef.current = false;
playTokenRef.current += 1;
setPipAllowed(false);
try { player.pause(); } catch (e) {}
try { player.stop(); } catch (e) {} setPlaying(null);
}}
/>
</HStack>
</Section>
);
}
if (!hiddenOnlyPlayer && !(inResult && resultOrigin === "files") && (!props.section || props.section === "files")) sections.push(
<Section title="网盘分享">
<VStack alignment="leading" spacing={2}>
<Text font="title3" fontWeight="bold" foregroundStyle={PRIMARY} accessibilityHeading="h2">打开分享</Text>
<Text font="caption" foregroundStyle={SECONDARY}>粘贴链接解析文件，点视频缓存后本地播放</Text>
</VStack>
<HStack spacing={8} padding={{ horizontal: 16, vertical: 0 }} frame={{ height: 44 }}
glassEffect={{ type: "rect", cornerRadius: 999 } as any}>
<Image systemName="link" foregroundStyle={SECONDARY} accessibilityHidden={true} />
<TextField title="粘贴分享链接或分享文本（含提取码）" value={input} onChanged={setInput} />
{input ? <IconButton icon="xmark.circle.fill" label="清除输入" action={() => setInput("")} /> : null}
</HStack>
<HStack spacing={10}>
<ActionButton title={busy ? "打开中…" : "打开分享"} systemImage="link" prominent disabled={busy} action={openFromInput} />
<ActionButton title="收藏链接" systemImage="star" disabled={busy} action={favoriteFromInput} />
</HStack>
{busy ? <StatusRow busy text="正在打开分享…" color="systemOrange" /> : null}
{error ? <StatusRow icon="exclamationmark.triangle.fill" text={error} color="systemRed" onClose={() => setError("")} /> : null}
{noticeHere ? <StatusRow icon="checkmark.circle.fill" text={noticeHere} color="systemGreen" onClose={() => setNotice("")} /> : null}
{!favs.length && !tasks.length ? (
<EmptyCard icon="star" title="还没有网盘收藏"
desc="把常用分享链接或单个视频收藏起来，下次不用再翻聊天记录找链接。到「文件」打开分享后点星标，或粘贴链接点「收藏链接」。" />
) : null}
</Section>
);
if (!hiddenOnlyPlayer && (!props.section || props.section === "favs") && favs.length && !(inResult && resultOrigin === "favs" && props.section === "favs")) {
const favRows: any[] = [];
const renderFavRow = (item: PikPakFavItem) => (
<HStack
key={item.key}
alignment="center"
spacing={2}
frame={{ height: thumbH }}
contextMenu={{
menuItems: (
<Group>
<Button title="复制链接" systemImage="doc.on.doc" action={() => copyFavLink(item)} />
</Group>
),
}}
>
<Button buttonStyle="borderless" disabled={!!openingFav} accessibilityLabel={item.title + "，" + (item.type === "video" ? "视频收藏" : "分享链接收藏")} accessibilityHint="轻点两下打开" action={vpGuarded(() => openFav(item))}>
<HStack alignment="center" spacing={10} contentShape="rect">
<Thumb url={item.thumb} icon={item.type === "video" ? "play.rectangle" : "link"} w={thumbW} h={thumbH} />
<VStack alignment="leading" spacing={4}>
<Text font="subheadline" fontWeight="semibold" foregroundStyle={PRIMARY} lineLimit={2}>{item.title}</Text>
{openingFav === item.key ? (
<HStack spacing={6}>
<ProgressView progressViewStyle="circular" />
<Text font="caption" fontWeight="semibold" foregroundStyle={STATUS.systemOrange}>正在打开…</Text>
</HStack>
) : (
<Text font="caption" foregroundStyle={SECONDARY} lineLimit={1}>
{item.type === "video"
? [formatSize(item.size || 0), item.duration ? "时长 " + formatDuration(item.duration) : "时长未知"].filter(Boolean).join(" · ")
: "分享链接"}
</Text>
)}
</VStack>
<Spacer />
</HStack>
</Button>
<IconButton icon={item.pinned ? "pin.fill" : "pin"} tint={item.pinned ? ACCENT : SECONDARY} selected={!!item.pinned} label={(item.pinned ? "取消置顶 " : "置顶 ") + item.title} action={() => togglePinFav(item)} />
<IconButton icon="trash" label={"删除收藏 " + item.title} action={() => saveFavs(removePikPakFavorite(favsRef.current, item.key))} />
</HStack>
);
const favWin = listWindow(groups.share.length + groups.video.length, favShownCount);
if (showFavs && groups.share.length) {
favRows.push(<Text key="fav-share-h" font="subheadline" fontWeight="bold" foregroundStyle={PRIMARY} accessibilityHeading="h3">{"链接收藏（" + String(groups.share.length) + "）"}</Text>);
groups.share.slice(0, favWin.limit).forEach((f) => favRows.push(renderFavRow(f)));
}
if (showFavs && groups.video.length && favWin.limit > groups.share.length) {
favRows.push(<Text key="fav-video-h" font="subheadline" fontWeight="bold" foregroundStyle={PRIMARY} accessibilityHeading="h3">{"视频收藏（" + String(groups.video.length) + "）"}</Text>);
groups.video.slice(0, favWin.limit - groups.share.length).forEach((f) => favRows.push(renderFavRow(f)));
}
if (showFavs && favWin.hasMore) {
favRows.push(
<HStack key="fav-more" spacing={10}>
<ActionButton title={"显示更多收藏（已显示 " + String(favWin.limit) + " / " + String(groups.share.length + groups.video.length) + "）"}
systemImage="chevron.down.circle" action={() => setFavShownCount(favWin.next)} />
</HStack>
);
}
sections.push(
<Section title="网盘收藏">
<HStack spacing={10}>
<ActionButton
title={showFavs ? "收起收藏" : "收藏列表（" + String(favs.length) + "）"}
systemImage={showFavs ? "chevron.up" : "chevron.down"}
action={() => {
const next = !showFavs;
setShowFavs(next);
if (next) backfillFavMeta();
}}
/>
{props.onExportBackup ? <ActionButton title="导出网盘备份" systemImage="square.and.arrow.up" disabled={!!props.exportBusy} action={props.onExportBackup} /> : null}
</HStack>
{showFavs && favs.length > 6 ? (
<SearchField title="筛选收藏（名称）" value={favFilter} onChanged={setFavFilter}
onClear={() => setFavFilter("")} />
) : null}
{showFavs && favFilter.trim() && !favShown.length ? (
<EmptyCard icon="magnifyingglass" title="没有匹配的收藏"
desc={"没有名称包含「" + favFilter.trim() + "」的收藏，清除筛选看全部。"}
actionTitle="清除筛选" actionIcon="xmark.circle" action={() => setFavFilter("")} />
) : null}
{/* 收藏打开只靠行内转圈提示，不再上方通知栏播报，避免列表跳动。 */}
{error ? <StatusRow icon="exclamationmark.triangle.fill" text={error} color="systemRed" onClose={() => setError("")} /> : null}
{noticeHere ? <StatusRow icon="checkmark.circle.fill" text={noticeHere} color="systemGreen" onClose={() => setNotice("")} /> : null}
{showFavs ? favRows : null}
</Section>
);
}
if (!hiddenOnlyPlayer && inOriginResult) {
const level = stack[stack.length - 1];
const rows: any[] = [];
rows.push(
<VStack key="crumb-path" alignment="leading" spacing={2}>
<Text font="title3" fontWeight="bold" foregroundStyle={PRIMARY} lineLimit={1} accessibilityHeading="h2">{level.title}</Text>
<Text font="caption" foregroundStyle={SECONDARY}>
{(stack.length > 1 ? stack.map((l) => l.title).join(" / ") + " · " : "") + String(files.length) + " 项" + (videoOnly ? " · 仅视频" : "")}
</Text>
</VStack>
);
// 打开文件夹只靠行内转圈提示，不再上方通知栏播报，避免列表跳动。
if (error) rows.push(<StatusRow key="r-err" icon="exclamationmark.triangle.fill" text={error} color="systemRed" onClose={() => setError("")} />);
if (noticeHere) rows.push(<StatusRow key="r-notice" icon="checkmark.circle.fill" text={noticeHere} color="systemGreen" onClose={() => setNotice("")} />);
// 退到最底层（根目录返回/首页钮/空文件夹返回）：清结果页，
// 人仍在来源子 tab——收藏进入回收藏列表，粘贴链接回文件输入页，
// 不再跨子 tab 跳转。
const goHome = () => { setCurrentRef(null); setStackAll([]); setFiles([]); setNextPage(""); setNotice(""); setError(""); setVideoOnly(false); setFileFilter(""); clientRef.current = null; };
const shareFavorited = isPikPakFavorited(favs, pikpakFavKey(favShareItem(currentRef, level.title)));
rows.push(
<HStack key="crumb" spacing={10}>
<ActionButton title="" accessibilityLabel="退出此分享" systemImage="house" width={quarterButtonWidth()} disabled={busy} action={goHome} />
<ActionButton title="" accessibilityLabel="返回上一级" systemImage="chevron.left" width={quarterButtonWidth()} disabled={busy}
action={() => { if (stackRef.current.length > 1) void goBack(); else goHome(); }} />
<ActionButton title="" accessibilityLabel="仅显示视频" selected={videoOnly} systemImage={videoOnly ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle"}
prominent={videoOnly} width={quarterButtonWidth()} action={() => setVideoOnly(!videoOnly)} />
<ActionButton title="" accessibilityLabel={shareFavorited ? "取消收藏此分享" : "收藏此分享"} selected={shareFavorited} systemImage={shareFavorited ? "star.fill" : "star"} width={quarterButtonWidth()}
action={() => toggleFav(favShareItem(currentRef,
level.title === "分享内容" ? shareMeta(files).title || level.title : level.title,
shareMeta(files).thumb))} />
</HStack>
);
rows.push(
<SearchField key="file-filter" title="筛选文件（名称）" value={fileFilter}
onChanged={setFileFilter} onClear={() => setFileFilter("")} />
);
const visibleFiles = files.filter((f) => {
if (videoOnly && !(f.kind === "video" || f.kind === "folder")) return false;
const q = fileFilter.trim().toLowerCase();
return !q || f.name.toLowerCase().indexOf(q) >= 0 || f.kind === "folder";
});
if (fileFilter.trim() || videoOnly)
rows.push(
<Text key="filter-count" font="caption" foregroundStyle={SECONDARY}>
{"显示 " + String(visibleFiles.length) + " / " + String(files.length) + " 项"}
</Text>
);
if (!visibleFiles.length && !busy)
rows.push(
fileFilter.trim() ? (
<EmptyCard key="empty" icon="magnifyingglass" title="没有匹配的文件"
desc={"没有名称包含「" + fileFilter.trim() + "」的文件，清除筛选看全部。"}
actionTitle="清除筛选" actionIcon="xmark.circle" action={() => setFileFilter("")} />
) : videoOnly ? (
<EmptyCard key="empty" icon="play.rectangle" title="这里没有视频"
desc="「仅视频」筛选已开启，这个文件夹里没有视频文件。"
actionTitle="显示全部文件" actionIcon="line.3.horizontal.decrease.circle"
action={() => setVideoOnly(false)} />
) : (
<EmptyCard key="empty" icon="tray" title="这个文件夹是空的"
desc="分享方没有在这个文件夹里放文件，返回上一级看看其它目录。"
actionTitle="返回上一级" actionIcon="chevron.left"
action={() => { if (stackRef.current.length > 1) void goBack(); else goHome(); }} />
)
);
const fileWin = listWindow(visibleFiles.length, fileShown);
const taskById = new Map(tasks.map((t) => [t.id, t]));
// 缓存索引整页只读一次建表：逐行 peek 会每行读 Storage 并清洗
// 全索引，60 行就是 60 遍，切 tab/滚动重渲染时明显拖慢。
// 跨分享完整缓存同样按 fileId 建表，换分享打开也显示已缓存。
const fileCacheIndex = loadPikPakCacheIndex();
const cacheByBase = bestCacheEntryByBaseKey(fileCacheIndex);
const completeByFile = completeCacheByFileId(fileCacheIndex);
// 视频收藏态整页先建键集：逐行线性扫收藏表会随收藏数放大，
// 且行内必须读已初始化的键集，不能在声明处自引用（TDZ 崩溃）。
const favKeySet = new Set(favs.map((f) => f.key));
visibleFiles.slice(0, fileWin.limit).forEach((file) => {
const isVideo = file.kind === "video";
const cachedOwn = isVideo ?
cacheByBase[pikpakCacheKey(currentRef.shareId, file.id)] || null : null;
const cached = cachedOwn && cachedOwn.complete ? cachedOwn :
(isVideo ? completeByFile[file.id] || cachedOwn : null);
const task = isVideo
? taskById.get(cacheTaskKeyFor(currentRef.shareId, file.id))
: undefined;
const taskActive = !!task && (task.status === "queued" || task.status === "running");
const favd = isVideo && favKeySet.has(pikpakFavKey({
type: "video", shareId: currentRef.shareId, fileId: file.id,
}));
const meta = [
file.kind === "folder" ? "文件夹" : formatSize(file.size),
isVideo ? (file.duration > 0 ? "时长 " + formatDuration(file.duration) : "时长未知") : "",
]
.filter(Boolean)
.join(" · ");
const status = taskActive && task ? (task.status === "running" ?
CACHE_PHASE_LABEL[task.phase] + "，点击取消" :
(task.phase === "resolving" ? "预解析中" : "排队中") + "，点击取消") +
(task.payload.fraction != null && task.status === "running" ?
" " + Math.round(task.payload.fraction * 100) + "%" : "") :
cached && cached.complete ? "已缓存，点击播放" : cached && cached.size > 0 ? "已缓存 " + formatSize(cached.size) + "，点击续传" : isVideo ? "点击缓存" : file.kind === "folder" ? "点击打开" : "不支持";
const rowTap = () => {
if (file.kind === "folder") { if (!busyRef.current) void enterFolder(file); }
else if (isVideo) enqueueCache(currentRef, file, !!(cached && cached.complete));
};
rows.push(
<HStack key={file.id + file.name} alignment="center" spacing={10}>
<Button buttonStyle="borderless" disabled={(file.kind === "folder" && !!openingFolder) || (file.kind !== "folder" && !isVideo)} accessibilityLabel={file.name + (meta ? "，" + meta : "") + (status ? "，" + status : "")} action={vpGuarded(rowTap)}>
<HStack alignment="center" spacing={10} contentShape="rect">
<Thumb url={file.thumb} icon={file.kind === "folder" ? "folder" : isVideo ? "play.rectangle" : "doc"} w={thumbW} h={thumbH} />
<VStack alignment="leading" spacing={4}>
<Text font="subheadline" fontWeight="semibold" foregroundStyle={PRIMARY}>{file.name}</Text>
{meta ? (
<Text font="caption" foregroundStyle={SECONDARY} lineLimit={1}>
{meta}
</Text>
) : null}
{openingFolder === file.id ? (
<HStack spacing={6}>
<ProgressView progressViewStyle="circular" />
<Text font="caption" fontWeight="semibold" foregroundStyle={STATUS.systemOrange}>正在打开…</Text>
</HStack>
) : status ? (
<Text font="caption" fontWeight="bold" lineLimit={2}
foregroundStyle={taskActive && task && task.status === "running" ? STATUS.systemOrange
: cached && cached.complete ? STATUS.systemGreen : SECONDARY}>
{status}
</Text>
) : null}
{taskActive && task && task.status === "running" && task.payload.fraction != null ? (
<ProgressBar pct={Math.round(task.payload.fraction * 100)}
width={Math.max(120, Math.min(deviceWidth(), 760) - (isPad() ? 240 : 224))} />
) : null}
</VStack>
<Spacer />
</HStack>
</Button>
{isVideo ? (
<IconButton
icon={
favd
? "star.fill"
: "star"
}
tint={
favd
? { light: "#B25F00", dark: "#F5A623" }
: SECONDARY
}
label={(favd ? "取消收藏 " : "收藏 ") + file.name}
selected={favd}
action={() => toggleFav(favVideoItem(currentRef, file))}
/>
) : null}
</HStack>
);
});
if (fileWin.hasMore)
rows.push(
<HStack key="file-more" spacing={10}>
<ActionButton title={"显示更多文件（已显示 " + String(fileWin.limit) + " / " + String(visibleFiles.length) + "）"}
systemImage="chevron.down.circle" action={() => setFileShown(fileWin.next)} />
</HStack>
);
if (nextPage)
rows.push(
<HStack key="more" spacing={10}>
<ActionButton title={busy ? "加载中…" : "加载更多"} disabled={busy} action={() => void loadMore()} />
</HStack>
);
// 文件夹返回只用结果页顶部「返回」按钮：左右滑已统一为子 tab 切换（见 index drawerPage），
// 这里再挂右滑返回会与滑切子 tab 双触发。
sections.push(<Section title="当前位置">{rows}</Section>);
}
// 轻常驻：缓存索引读取与行构造只在缓存子 tab（或合并形态展开后）做，
// 文件/收藏子 tab 不为隐藏的缓存列表读索引、拼行；队列本身在模块级照常跑。
const needCacheRows = !hiddenOnlyPlayer && (props.section === "cache" || (!props.section && showCache));
const cacheIndex = needCacheRows ? loadPikPakCacheIndex() : [];
const completeEntries = cacheIndex.filter((e) => e.complete);
const completeBaseKeys = new Set(completeEntries.map((e) => baseCacheKey(e.key)));
const unfinishedTasks = needCacheRows ? tasks.filter(
(t) => !(t.status === "done" && completeBaseKeys.has(t.payload.baseKey))
) : [];
const taskBaseKeys = new Set(tasks.map((t) => t.payload.baseKey));
const partials = cacheIndex.filter(
(e) => !e.complete && !taskBaseKeys.has(baseCacheKey(e.key))
);
const cacheTotal = completeEntries.length + unfinishedTasks.length + partials.length;
// 进行中任务置顶且不占窗口预算：完整缓存再多，正在下载/排队
// 的任务也始终可见可取消；窗口只截其余行，显示更多按其余行计。
const orderedTasks = orderCacheTasksActiveFirst(unfinishedTasks);
const activeTaskCount = orderedTasks.filter(
(t) => t.status === "queued" || t.status === "running").length;
const cacheRestTotal = cacheTotal - activeTaskCount;
const cacheWin = listWindow(cacheRestTotal, cacheShown);
const cacheShownCount = activeTaskCount + cacheWin.limit;
let cacheBudget = cacheWin.limit;
const unfinishedRows: any[] = [];
if (unfinishedTasks.length || partials.length || completeEntries.length)
unfinishedRows.push(
<Text key="unfinished-h" font="subheadline" fontWeight="bold" foregroundStyle={PRIMARY} accessibilityHeading="h3">{"缓存列表（" + String(cacheTotal) + "）"}</Text>
);
orderedTasks.slice(0, Math.max(0, cacheBudget) + activeTaskCount).forEach((task) => {
const p = task.payload;
const meta = [
formatSize(p.total || p.file.size || p.completed),
p.file.duration > 0 ? "时长 " + formatDuration(p.file.duration) : "时长未知",
cacheTaskStatusText(task),
].filter(Boolean).join(" · ");
unfinishedRows.push(
<CacheRow key={"u-" + task.id} thumb={p.file.thumb} name={p.name} meta={meta}
metaColor={task.status === "failed" ? "systemRed" : task.status === "running" ? STATUS.systemOrange : undefined}
pct={task.status === "running" && p.fraction != null ? Math.round(p.fraction * 100)
: task.status === "failed" && p.fraction != null ? Math.round(p.fraction * 100) : null}
barColor={task.status === "failed" ? "systemRed" : undefined}
w={cacheThumbW} h={cacheThumbH}>
{task.status === "queued" || task.status === "running" ? (
<ActionButton title="取消" systemImage="xmark" destructive width={80} compact accessibilityLabel={"取消缓存 " + p.name}
action={() => {
getCacheQueue().cancel(task.id);
persistCacheTasksNow();
setNotice("已取消缓存，半截文件保留，下次点缓存续传。");
}} />
) : null}
{task.status === "failed" || task.status === "cancelled" ? (
<ActionButton title="续传" systemImage="arrow.clockwise" width={80} compact accessibilityLabel={"续传缓存 " + p.name} action={() => enqueueCache(p.ref, p.file)} />
) : null}
{task.status === "done" && p.path ? (
<ActionButton title="播放" systemImage="play.fill" prominent width={80} compact accessibilityLabel={"播放缓存 " + p.name} action={() => {
// 任务去重键与索引 key 不同：按 payload.baseKey 找完整条目再校验，
// 直接拿 base 查必然落空、绕过校验与 seek 修复。
const doneEntry = loadPikPakCacheIndex().find(
(e) => e.complete && baseCacheKey(e.key) === p.baseKey);
if (!doneEntry) { playPath(p.path, p.name); return; }
void getCompletePikPakCache(doneEntry.key, p.name, 0, p.file.duration || 0, props.diag).then((hit) => {
if (hit) playPath(hit.path, p.name);
else { setNotice("缓存已失效，已从列表移除。"); bumpCache(); }
});
}} />
) : null}
<ActionButton title={confirmDelete === p.baseKey ? "确认删除" : "删除"} systemImage="trash" destructive width={80} compact accessibilityLabel={"删除缓存 " + p.name}
action={() => { if (confirmDelete === p.baseKey) { setConfirmDelete(""); void deleteCacheEntry(p.baseKey); } else setConfirmDelete(p.baseKey); }} />
</CacheRow>
);
});
cacheBudget -= Math.min(Math.max(0, orderedTasks.length - activeTaskCount), Math.max(0, cacheBudget));
completeEntries.slice(0, Math.max(0, cacheBudget)).forEach((entry) => {
const meta = [
formatSize(entry.size),
entry.duration && entry.duration > 0 ? "时长 " + formatDuration(entry.duration) : "时长未知",
].filter(Boolean).join(" · ");
unfinishedRows.push(
<CacheRow key={"c-" + entry.key} thumb={entry.thumb} cover={entry.cover} name={entry.name || "未命名视频"}
meta={meta} metaColor="systemGreen" w={cacheThumbW} h={cacheThumbH}>
<ActionButton
title="播放"
accessibilityLabel={"播放缓存 " + (entry.name || "未命名视频")}
systemImage="play.fill"
prominent
width={80} compact
action={() => {
void getCompletePikPakCache(entry.key, entry.name || "未命名视频", entry.expected || 0, entry.duration || 0, props.diag).then((hit) => {
if (hit) playPath(hit.path, entry.name || "未命名视频");
else { setNotice("缓存已失效，已从列表移除。"); bumpCache(); }
});
}}
/>
<ActionButton
title={confirmDelete === entry.key ? "确认删除" : "删除"}
accessibilityLabel={"删除缓存 " + (entry.name || "未命名视频")}
systemImage="trash"
destructive
width={80} compact
action={() => { if (confirmDelete === entry.key) { setConfirmDelete(""); void deleteCacheEntry(entry.key); } else setConfirmDelete(entry.key); }}
/>
</CacheRow>
);
});
cacheBudget -= Math.min(completeEntries.length, Math.max(0, cacheBudget));
partials.slice(0, Math.max(0, cacheBudget)).forEach((entry) => {
const shareId = entry.shareId || baseCacheKey(entry.key).split("/")[0] || "";
const fileId = entry.fileId || baseCacheKey(entry.key).split("/")[1] || "";
const pct = entry.expected > 0
? Math.min(100, Math.round((entry.size / entry.expected) * 100)) + "%" : "";
const meta = [
formatSize(entry.expected || entry.size),
entry.duration && entry.duration > 0 ? "时长 " + formatDuration(entry.duration) : "时长未知",
chainDisplayName(entry.chain),
"待续传 " + pct + " " + (formatSize(entry.size) || "0 B") +
(entry.expected ? " / " + formatSize(entry.expected) : ""),
].filter(Boolean).join(" · ");
unfinishedRows.push(
<CacheRow key={"p-" + entry.key} thumb={entry.thumb} cover={entry.cover} name={entry.name || "未命名视频"}
meta={meta} metaColor="systemOrange"
pct={entry.expected > 0 ? Math.min(100, Math.round((entry.size / entry.expected) * 100)) : null}
w={cacheThumbW} h={cacheThumbH}>
<ActionButton
title="续传"
accessibilityLabel={"续传缓存 " + (entry.name || "未命名视频")}
systemImage="arrow.clockwise"
width={80} compact
action={() =>
enqueueCache({ shareId, parentId: entry.parentId || "", passCode: entry.passCode || "", url: "" },
{ id: fileId, name: entry.name || "未命名视频", size: entry.expected || 0,
kind: "video", mime: "", thumb: entry.thumb || "", duration: entry.duration || 0, raw: {} })
}
/>
<ActionButton title={confirmDelete === entry.key ? "确认删除" : "删除"} systemImage="trash" destructive width={80} compact accessibilityLabel={"删除缓存 " + (entry.name || "未命名视频")}
action={() => { if (confirmDelete === entry.key) { setConfirmDelete(""); void deleteCacheEntry(entry.key); } else setConfirmDelete(entry.key); }} />
</CacheRow>
);
});
// 不再单设「清除已结束」按钮：它只清已结束（完成/失败/取消）的任务记录，
// 不删缓存文件；每行已有「删除」，清理全部缓存时内部仍会 clearFinished。
if (!hiddenOnlyPlayer && (!props.section || props.section === "cache")) sections.push(
<Section title="缓存管理">
{error ? <StatusRow icon="exclamationmark.triangle.fill" text={error} color="systemRed" onClose={() => setError("")} /> : null}
{noticeHere ? <StatusRow icon="checkmark.circle.fill" text={noticeHere} color="systemGreen" onClose={() => setNotice("")} /> : null}
{props.section === "cache" ? null : <HStack spacing={10}>
<ActionButton
title={showCache ? "收起缓存" : tasks.length ? "查看缓存（" + String(tasks.length) + "）" : "查看缓存"}
systemImage="internaldrive"
action={() => {
setShowCache(!showCache);
setConfirmClear(false);
if (!showCache) {
// 打开缓存管理先清孤儿残留（在途下载文件受保护不删），
// 再统计与补封面，列表与占用口径才干净。
void (async () => {
const swept = await cleanupPikPakCacheOrphans(props.diag);
if (swept > 0) bumpCache();
await refreshCacheInfo();
void backfillCacheThumbs();
})();
} else {
void refreshCacheInfo();
}
}}
/>
</HStack>}
{showCache || props.section === "cache" ? (
<VStack alignment="leading" spacing={8}>
<VStack alignment="leading" spacing={2}>
<Text font="body" fontWeight="bold" foregroundStyle={PRIMARY}>
{cacheInfo ? "占用 " + (formatSize(cacheInfo.bytes) || "0 B") : "正在统计…"}
</Text>
<Text font="caption" foregroundStyle={SECONDARY}>
{cacheInfo
? "已缓存 " +
String(cacheInfo.completeCount) +
" 个完整视频" +
(cacheInfo.count > cacheInfo.completeCount
? "，另有 " + String(cacheInfo.count - cacheInfo.completeCount) + " 个未完成可续传"
: "，全部完整可播")
: "缓存占用与完整/未完成数量"}
</Text>
</VStack>
{cacheInfo && cacheInfo.count === 0 && !unfinishedRows.length ? (
<EmptyCard icon="internaldrive" title="还没有缓存"
desc="打开分享后点视频就会开始缓存，完整缓存后在这里本地播放，不占流量重复下载。" />
) : null}
{unfinishedRows}
{cacheWin.hasMore ? (
<HStack spacing={10}>
<ActionButton title={"显示更多缓存（已显示 " + String(cacheShownCount) + " / " + String(cacheTotal) + "）"}
systemImage="chevron.down.circle" action={() => setCacheShown(cacheWin.next)} />
</HStack>
) : null}
{confirmClear ? (
<HStack spacing={10}>
<ActionButton
title={"确认清理 " + String(cacheInfo ? cacheInfo.count : 0) + " 个"}
destructive
action={() => {
void (async () => {
// 确认框停留期间可能新起了任务：先取消并等收尾再清，
// 否则运行任务会把文件/任务表写回来（与单删同口径）。
const queue = getCacheQueue();
const active = () => queue.list().filter(
(t) => t.status === "queued" || t.status === "running");
if (active().length) {
setNotice("正在取消缓存任务，收尾后清理…");
for (const t of active()) queue.cancel(t.id);
for (let waited = 0; active().length && waited < 35000; waited += 250)
await new Promise((resolve) => setTimeout(resolve, 250));
if (active().length) {
setNotice("缓存任务仍在收尾，稍后再清理。");
return;
}
}
for (const t of queue.list()) queue.remove(t.id);
const n = await clearPikPakCache();
getCacheQueue().clearFinished();
persistCacheTasksNow();
setConfirmClear(false);
setNotice("已清理 " + String(n) + " 个缓存文件。");
bumpCache();
})();
}}
/>
<ActionButton title="取消" action={() => setConfirmClear(false)} />
</HStack>
) : (
<HStack spacing={10}>
<ActionButton
title="清理全部缓存"
systemImage="trash"
destructive
disabled={!cacheInfo || cacheInfo.count === 0 || getCacheQueue().activeCount() > 0}
action={() => setConfirmClear(true)}
/>
</HStack>
)}
</VStack>
) : null}
</Section>
);
if (props.section === "favs" && !favs.length && !inResult) sections.push(<Section title="网盘收藏"><EmptyCard icon="star" title="还没有网盘收藏" desc="到「文件」打开分享后点星标收藏链接或视频，收藏会集中在这里。" /></Section>);
return <>{sections}</>;
}
