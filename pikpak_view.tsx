// PikPak 功能区 UI：粘贴分享链接匿名解析、文件夹浏览、缓存队列后播放、
// 链接/单视频收藏（长按复制链接）、缓存管理。名称完整换行显示，
// 缓存不阻塞界面：可继续浏览/切 Tab，多个任务排队并行（上限 2）。
// 不做磁链/云解析/登录/云盘管理；链接用户自填，不内置任何分享。
// 定宽定高、自绘胶囊、图标+文字整体居中（宿主 bordered 按钮定宽会偏心/换行）。
      // 原画链单链限额（真机坐实：分段小 Range 刷新直链仍 416）：
      // 自动改走转码链，不只提示；转码链也限额再报错。
      // 探针不阻塞：刷新一条原画链，限额点前 1MB 起 Range 是否可达。
      // 原画半截与转码内容不是同一文件，删掉从头缓存转码链。
  // 缓存播放只入队不阻塞：可继续浏览/切 Tab/播其它内容，
  // 多个视频排队并行缓存（上限 2），完成时播放最后点选的那个。
import {AVPlayerView,Button,Group,HStack,Image,PIPStatus,ProgressView,Section,Spacer,Text,TextField,VStack,ZStack,useEffect,useObservable,useRef,useState} from 'scripting'
import {PikPakFavItem,groupPikPakFavorites,isPikPakFavorited,pikpakFavKey,pikpakFavShareUrl,removePikPakFavorite,sanitizePikPakFavList,togglePikPakFavorite,PikPakQueueTask,createPikPakTaskQueue,baseCacheKey,chainIdFor,PikPakShareClient,ShareFile,ShareRef,formatDuration,formatSize,parseShareText,thumbOf} from './pikpak_cache'
import {PikPakDownloadProgress,cleanupPikPakCacheOrphans,clearPikPakCache,downloadPikPakCached,getCompletePikPakCache,loadPikPakCacheIndex,peekPikPakCacheAny,pikpakCacheKey,pikpakCacheStats,pikpakDeviceId,pikpakFetch,pikpakMd5,removePikPakCacheEntry,updatePikPakCacheThumb,extractPikPakCover} from './pikpak_host'
const G: any = globalThis as any;
// 统一视觉语言（仿音乐模块）：主色与 music_view/index 对齐为紫，
// 次要色/轨道色同规格；玻璃卡片圆角 20、胶囊 999、标题 19 粗 + 12 灰副标题。
const ACCENT = "#7C5CFF";
const PRIMARY: any = { light: "#111111", dark: "#FFFFFF" };
const SECONDARY: any = { light: "#6B7280", dark: "#9CA3AF" };
const TRACK: any = { light: "#E9E9EE", dark: "#2C2C30" };
const BUTTON_BG = { light: "#E9E9EE", dark: "#2C2C30" };
function deviceWidth(): number {
try {
const d = G.Device;
const w = Number((d && d.sceneBounds && d.sceneBounds.width) || (d && d.screen && d.screen.width) || 0);
if (w > 0) return w;
} catch (e) {}
return 390;
}
function isPad(): boolean {
try {
if (G.Device && typeof G.Device.isiPad === "boolean") return G.Device.isiPad;
} catch (e) {}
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
destructive?: boolean; disabled?: boolean; width?: number; action: () => void }) {
const tint = props.disabled ? "systemGray" : props.prominent ? "#FFFFFF" : props.destructive ? "systemRed" : ACCENT;
const bg = props.prominent && !props.disabled ? ACCENT : BUTTON_BG;
// 触控反馈与 index 同口径：borderless 按下变暗（plain 无高亮像没点中），
// 标签栈 contentShape="rect" 整框命中（透明区/Spacer 默认不命中）。
return (
<Button
buttonStyle="borderless"
role={props.destructive ? "destructive" : undefined}
disabled={props.disabled}
action={vpGuarded(props.action)}
>
<HStack
alignment="center"
spacing={4}
frame={{ width: props.width || actionButtonWidth(), height: 40 }}
contentShape="rect"
background={{ style: bg, shape: { type: "rect", cornerRadius: 20 } } as any}
>
<Spacer />
{props.systemImage ? <Image systemName={props.systemImage} foregroundStyle={tint} /> : null}
{props.title ? <Text font="footnote" foregroundStyle={tint} lineLimit={1}>{props.title}</Text> : null}
<Spacer />
</HStack>
</Button>
);
}
function IconButton(props: { icon: string; tint?: string; action: () => void }) {
return (
<Button buttonStyle="borderless" action={vpGuarded(props.action)}>
<ZStack frame={{ width: 34, height: 34 }} contentShape="rect">
<Image systemName={props.icon} foregroundStyle={props.tint || "systemGray"} />
</ZStack>
</Button>
);
}
function StatusRow(props: any) {
if (!props.text) return null;
const color = props.color || SECONDARY;
return (
<HStack alignment="top" spacing={8}>
{props.busy ? <ProgressView progressViewStyle="circular" />
: <Image systemName={props.icon} foregroundStyle={color} />}
<Text font={13} foregroundStyle={color} lineLimit={3}>{props.text}</Text>
<Spacer />
{props.onClose ? (
<Button buttonStyle="borderless" action={props.onClose}>
<Image systemName="xmark.circle.fill" foregroundStyle={SECONDARY}
frame={{ width: 32, height: 32 }} contentShape="rect" />
</Button>
) : null}
</HStack>
);
}
// 空状态卡片：图标 + 标题 + 说明 + 可选行动按钮（仿音乐「还没有可用音源」卡）。
// 行动按钮走自绘 ActionButton（plain + 双 Spacer 图标文字整体居中、高 40）：
// 宿主 Button title+systemImage+borderedProminent 会预留图标位把文字挤偏，
// 真机「去搜索」类按钮文字不居中；定宽 168 与 index VpActionButton 同规格。
function EmptyCard(props: any) {
return (
<VStack alignment="leading" spacing={10} padding={16}
glassEffect={{ type: "rect", cornerRadius: 20 } as any}>
<HStack spacing={8}>
<Image systemName={props.icon} foregroundStyle={ACCENT} />
<Text font={17} fontWeight="bold" foregroundStyle={PRIMARY}>{props.title}</Text>
</HStack>
{props.desc ? <Text font={13} foregroundStyle={SECONDARY}>{props.desc}</Text> : null}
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
<HStack spacing={8} padding={{ horizontal: 14, vertical: 10 }}
glassEffect={{ type: "rect", cornerRadius: 999 } as any}>
<Image systemName="magnifyingglass" foregroundStyle={SECONDARY} />
<TextField title={props.title} value={props.value} onChanged={props.onChanged} />
{props.value ? (
<Button buttonStyle="borderless" action={props.onClear}>
<Image systemName="xmark.circle.fill" foregroundStyle={SECONDARY}
frame={{ width: 28, height: 28 }} contentShape="rect" />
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
<ZStack alignment="leading">
<VStack frame={{ width: w, height: 6 }}
background={{ style: TRACK, shape: { type: "rect", cornerRadius: 999 } } as any}>
<Text font={1} opacity={0}>.</Text>
</VStack>
{fill > 0 ? (
<VStack frame={{ width: fill, height: 6 }}
background={{ style: props.color || ACCENT, shape: { type: "rect", cornerRadius: 999 } } as any}>
<Text font={1} opacity={0}>.</Text>
</VStack>
) : null}
</ZStack>
);
}
function Thumb(props: { url?: string; cover?: string; icon: string; w: number; h: number }) {
const img = props.cover
? <Image filePath={props.cover} resizable scaleToFill frame={{ width: props.w, height: props.h }} clipShape={{ type: "rect", cornerRadius: 12 } as any} />
: props.url
? <Image imageUrl={props.url} resizable scaleToFill frame={{ width: props.w, height: props.h }} clipShape={{ type: "rect", cornerRadius: 12 } as any} />
: null;
return img || (
<VStack frame={{ width: props.w, height: props.h }}
background={{ style: TRACK, shape: { type: "rect", cornerRadius: 12 } } as any}>
<Image systemName={props.icon} foregroundStyle={SECONDARY} />
</VStack>
);
}
function CacheRow(props: any) {
return (
<VStack alignment="leading" spacing={8}>
<HStack alignment="top" spacing={10}>
<Thumb url={props.thumb} cover={props.cover} icon="play.rectangle" w={props.w} h={props.h} />
<VStack alignment="leading" spacing={4}>
<Text font={15} fontWeight="semibold" foregroundStyle={PRIMARY}>{props.name}</Text>
<Text font={12} foregroundStyle={props.metaColor || SECONDARY}>{props.meta}</Text>
<HStack spacing={10}>{props.children}</HStack>
</VStack>
<Spacer />
</HStack>
{props.pct != null ? <ProgressBar pct={props.pct} color={props.barColor} /> : null}
</VStack>
);
}
function storeGet<T>(key: string, fallback: T): T {
try { const v = G.Storage.get(key); return v == null ? fallback : JSON.parse(JSON.stringify(v)) as T; }
catch (e) { return fallback; }
}
function storeSet(key: string, value: any): void { try { G.Storage.set(key, value); } catch (e) {} }
type FolderLevel = { parentId: string; title: string };
type CachePayload = { ref: ShareRef; file: ShareFile; name: string; fraction: number | null;
completed: number; total: number | null; speed: number; resumed: number; path: string; chain: string };
type CacheTask = PikPakQueueTask<CachePayload>;
// 缓存队列放模块级：切 Tab、浏览其它分享、播放其它内容都不打断下载，
// 界面重挂载后从队列恢复显示。并行上限 2，其余排队。
const MAX_PARALLEL_CACHE = 2;
const viewHooks = { diag: (text: string) => {}, keeperStart: () => {}, keeperStop: () => {},
onTasks: (tasks: CacheTask[]) => {}, onNotice: (text: string) => {},
onPlay: (path: string, name: string) => {}, onCacheChanged: () => {} };
let playIntentKey = "";
// 已缓存视频点击后先异步校验才播放/转缓存：校验期间的重复点击
// 按取消处理。否则两次校验先后返回、第一个任务又恰好快速结束时，
// 第二次会再起一个同视频任务（队列去重只挡同时在跑的）。
const cacheVerifyPending = new Set<string>();
// 校验期间再点等于取消这次点击：校验返回后不播放也不转缓存。
const cacheVerifyCancelled = new Set<string>();
let cacheQueue: ReturnType<typeof createPikPakTaskQueue<CachePayload>> | null = null;
function getCacheQueue() {
if (!cacheQueue)
cacheQueue = createPikPakTaskQueue<CachePayload>({
maxParallel: MAX_PARALLEL_CACHE,
run: runCacheTask,
onChange: (tasks) => viewHooks.onTasks(tasks),
});
return cacheQueue;
}
// 单个缓存任务：自带客户端（与浏览/其它任务互不干扰），完整下载+校验后
// 登记完成。保活按任务引用计数，几个任务在跑就持有几份。
async function runCacheTask(task: CacheTask): Promise<void> {
const { ref, file } = task.payload;
viewHooks.keeperStart();
let lastNotify = 0;
try {
const client = new PikPakShareClient({ fetchFn: pikpakFetch, md5Hex: pikpakMd5, deviceId: pikpakDeviceId() });
await client.openShare(ref);
if (task.token.cancelled) throw new Error("已取消缓存。");
const candidates = await client.playbackCandidates(file);
if (task.token.cancelled) throw new Error("已取消缓存。");
if (!candidates.length) throw new Error("这个文件没有可用直链，分享可能已失效。");
const pickFrom = (list: typeof candidates, wantTranscoded: boolean) => {
const o = list.find((c) => c.quality === "origin");
const t = list.find((c) => c.quality === "transcoded" && c.codecPlayable) ||
list.find((c) => c.quality === "transcoded" && c.avSupported);
if (wantTranscoded) return t || o || list[0];
return o && o.avSupported ? o : t || o || list[0];
};
if (!candidates.some((c) => c.avSupported)) {
viewHooks.diag("PikPak 无可播链：" + candidates.map((c) => c.label + "/" + (c.codec || "未知编码")).join("、"));
throw new Error("没有系统播放器可播的链（转码档编码均不支持），不缓存假装完成。");
}
const attempt = async (picked: any) => {
const chainId = chainIdFor(picked.quality, picked.height || 0);
task.payload.chain = picked.quality;
task.payload.completed = 0;
task.payload.fraction = null;
const expected = picked.quality === "origin" ? file.size : 0;
if (!picked.avSupported)
viewHooks.onNotice("该文件容器/编码系统播放器可能不支持，缓存后仍打不开属格式问题。");
viewHooks.diag("PikPak 缓存播放选链：" + picked.label + " " + picked.container + " 编码 " + (picked.codec || "未知") + "，原时长 " + (file.duration ? Math.round(file.duration) + " 秒" : "未知"));
let speedBytes = 0;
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
refreshUrl: async () => {
const fresh = await client.playbackCandidates(file);
const next = fresh.find(
(c) => chainIdFor(c.quality, c.height || 0) === chainId
);
return next ? next.url : "";
},
onProgress: (p: PikPakDownloadProgress) => {
const now = Date.now();
if (now - speedAt >= 500 && p.completedBytes >= speedBytes) {
task.payload.speed = ((p.completedBytes - speedBytes) * 1000) / (now - speedAt);
speedBytes = p.completedBytes;
speedAt = now;
}
task.payload.fraction = p.fraction;
task.payload.completed = p.completedBytes;
task.payload.total = p.totalBytes;
task.payload.resumed = p.resumedBytes;
if (now - lastNotify >= 400 || p.fraction === 1) {
lastNotify = now;
getCacheQueue().notify();
}
},
});
};
const picked = pickFrom(candidates, true) || candidates[0];
const ordered = [picked].concat(candidates.filter((c) => c !== picked));
let path = "";
let lastErr: any = null;
for (let i = 0; i < ordered.length; i++) {
if (task.token.cancelled) throw new Error("已取消缓存。");
try {
path = await attempt(ordered[i]);
lastErr = null;
break;
} catch (e) {
lastErr = e;
const switchable = e && ((e as any).singleLinkLimit || (e as any).badHead || (e as any).preview || (e as any).codecUnsupported);
if (!switchable || task.token.cancelled || i + 1 >= ordered.length) throw e;
viewHooks.diag(
"PikPak " + ordered[i].label + "链不可用（" +
String((e as any)?.message || e) + "），自动换链：" + ordered[i + 1].label + "。"
);
viewHooks.onNotice("当前链不可用，自动换链缓存：" + file.name);
viewHooks.onCacheChanged();
}
}
if (!path) throw lastErr || new Error("缓存失败。");
// 下载刚完成就被取消：不自动播放、不抽封面，完整缓存保留，
// 下次点击直接播放。队列会按 token 把状态记为已取消。
if (task.token.cancelled) throw new Error("已取消缓存。");
task.payload.path = path;
task.payload.fraction = 1;
const doneEntry = loadPikPakCacheIndex().find((e) => e.complete && e.path === path);
if (doneEntry && !doneEntry.cover)
void extractPikPakCover(doneEntry, viewHooks.diag).then((c) => { if (c) viewHooks.onCacheChanged(); });
viewHooks.diag("PikPak 缓存完成：" + file.name);
if (playIntentKey === task.id) viewHooks.onPlay(path, file.name);
else viewHooks.onNotice("缓存完成：" + file.name);
} catch (e) {
if (task.token.cancelled) {
viewHooks.diag("PikPak 缓存已取消：" + file.name);
if (playIntentKey === task.id)
viewHooks.onNotice("已取消缓存，半截文件保留，下次点缓存续传。");
} else {
viewHooks.diag("PikPak 缓存失败：" + file.name + "：" + String((e as any)?.message || e));
viewHooks.onNotice("缓存失败：" + file.name + "（" + String((e as any)?.message || e) + "）");
}
throw e;
} finally {
viewHooks.keeperStop();
viewHooks.onCacheChanged();
}
}
export type PikPakViewProps = {
diag: (text: string) => void;
keeperStart: () => void;
keeperStop: () => void;
// 抽屉子 tab：files 文件 / favs 收藏 / cache 缓存；单实例按此过滤区块，浏览与缓存状态不丢。
section?: string;
onOpenResult?: () => void;
// 结果页退到最底层时回进入前的子 tab（收藏进入回收藏，粘贴进入回文件）。
onExitResult?: (origin: string) => void;
};
function cacheTaskStatusText(task: CacheTask): string {
const p = task.payload;
if (task.status === "queued") return "排队中";
if (task.status === "running")
return (
"缓存中" + (p.chain === "transcoded" ? "（转码链）" : "") +
(p.fraction != null ? " " + Math.round(p.fraction * 100) + "%" : "") +
" · " +
formatSize(p.completed) +
(p.total ? " / " + formatSize(p.total) : "") +
(p.speed > 0 ? " · " + formatSize(Math.round(p.speed)) + "/s" : "") +
(p.resumed > 0 ? " · 已续传 " + formatSize(p.resumed) : "")
);
if (task.status === "done")
return "缓存完成" + (p.chain === "transcoded" ? "（转码链）" : p.chain === "origin" ? "（原画链）" : "");
if (task.status === "cancelled") return "已暂停（半截保留，可续传）";
return "缓存失败：" + task.error;
}
export function PikPakView(props: PikPakViewProps) {
const [input, setInput] = useState("");
const [busy, setBusy] = useState(false);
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
const [notice, setNotice] = useState("");
const [currentRef, setCurrentRef] = useState<ShareRef | null>(null);
const [stack, setStack] = useState<FolderLevel[]>([]);
// 浏览栈镜像 ref：宿主可能保留同 key 元素首次渲染的 action 闭包，
// 返回按钮闭包里的 stack 停在根目录（length=1）就会每次直接回文件页、
// 不逐级回退（真机）。进/退目录一律读 stackRef 最新值并同步更新。
const stackRef = useRef<FolderLevel[]>([]);
function setStackAll(next: FolderLevel[]) { stackRef.current = next; setStack(next); }
// 结果页来源子 tab（files/favs）：收藏点开分享后切到文件页浏览，
// 逐级退文件夹到最底层再返回时应回收藏 tab，而不是文件输入页。
// 用 ref 存最新值，避开宿主保留旧 action 闭包读到过期来源。
const resultOriginRef = useRef("files");
const [files, setFiles] = useState<ShareFile[]>([]);
const [nextPage, setNextPage] = useState("");
const [favs, setFavs] = useState<PikPakFavItem[]>(() =>
sanitizePikPakFavList(storeGet("vpPikpakFavs", []))
);
const [playing, setPlaying] = useState<{ path: string; name: string } | null>(null);
const [tasks, setTasks] = useState<CacheTask[]>(() => getCacheQueue().list());
const [cacheInfo, setCacheInfo] = useState<{ count: number; completeCount: number; bytes: number } | null>(null);
const [showCache, setShowCache] = useState(false);
// 网盘收藏默认收起（收藏子 tab 也不强制展开）：只认 showFavs 开关，
// 此前收藏子 tab 恒显列表，「收起收藏」点了没反应。
const [showFavs, setShowFavs] = useState(false);
const [videoOnly, setVideoOnly] = useState(false);
// 文件/收藏就地筛选（界面态，不落盘）：按名称包含，换目录自动清。
const [fileFilter, setFileFilter] = useState("");
const [favFilter, setFavFilter] = useState("");
const [confirmClear, setConfirmClear] = useState(false);
const [cacheVer, setCacheVer] = useState(0);
const cacheVerRef = useRef(0);
const clientRef = useRef<PikPakShareClient | null>(null);
const playerRef = useRef<any>(null);
const playTokenRef = useRef(0);
if (!playerRef.current) playerRef.current = new (G.AVPlayer as any)();
const player = playerRef.current;
const pipStatus = useObservable<PIPStatus>();
const favsRef = useRef<PikPakFavItem[]>(favs);
// 操作反馈瞬时化：notice 6 秒后自动收起（可点清除钮立即关）；error 保留到下一次操作。
useEffect(() => {
if (!notice) return;
const t = setTimeout(() => setNotice((cur: string) => (cur === notice ? "" : cur)), 6000);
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
.filter((f) => f.type === "share" && (!f.thumb || /^(PikPak|网盘)分享 /.test(f.title)))
.forEach((f) => void fetchFavMeta({ shareId: f.shareId, parentId: f.parentId || "",
passCode: f.passCode || "", url: f.url || "" }));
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
bumpCache();
setTasks(getCacheQueue().list());
return () => { viewHooks.onPlay = () => {}; viewHooks.onTasks = () => {}; viewHooks.onNotice = () => {}; };
}, []);
  // 队列在模块级跑，界面钩子每轮渲染刷新到最新闭包。
viewHooks.diag = props.diag;
viewHooks.keeperStart = props.keeperStart;
viewHooks.keeperStop = props.keeperStop;
viewHooks.onTasks = setTasks;
viewHooks.onNotice = setNotice;
viewHooks.onPlay = (path, name) => playPath(path, name);
viewHooks.onCacheChanged = bumpCache;
function playPath(path: string, name: string) {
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
const key = pikpakCacheKey(ref.shareId, file.id);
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
const cached = peekPikPakCacheAny(key);
if (cached && cached.complete && cached.path) {
cacheVerifyPending.add(key);
void getCompletePikPakCache(cached.key, file.name, cached.expected || 0, 0, props.diag).then((hit) => {
if (cacheVerifyCancelled.has(key)) {
cacheVerifyCancelled.delete(key);
bumpCache();
return;
}
if (hit) playPath(hit.path, file.name);
else {
bumpCache();
startCacheTask(key, ref, file, null);
}
}).then(
() => { cacheVerifyPending.delete(key); cacheVerifyCancelled.delete(key); },
() => { cacheVerifyPending.delete(key); cacheVerifyCancelled.delete(key); }
);
return;
}
startCacheTask(key, ref, file, cached);
}
function startCacheTask(key: string, ref: ShareRef, file: ShareFile, cached: any) {
const added = getCacheQueue().enqueue(key, {
ref,
file,
name: file.name,
fraction: null,
completed: cached && cached.size > 0 ? cached.size : 0,
total: file.size || null,
speed: 0,
resumed: 0,
path: "",
chain: "",
});
setNotice(added ? "已加入缓存列表，后台缓存中" : "已在缓存列表中");
}
// 删除缓存（完整/半截/任务行统一入口）：同视频有任务在跑时先
// 取消并等它收尾再删文件与索引。直接删的话任务收尾登记半截
// 会把条目和文件写回来，表现为“删掉的视频又出现在缓存里”。
// 等待期间再点该视频只会重复取消（任务仍 running），不会新起。
async function deleteCacheEntry(key: string) {
const base = baseCacheKey(key);
const fileId = base.split("/")[1] || "";
const queue = getCacheQueue();
// 同 fileId 经不同分享起的任务也算同视频，一并取消等收尾。
const active = () => queue.list().filter((t) =>
(t.id === base || (fileId && t.payload.file.id === fileId)) &&
(t.status === "queued" || t.status === "running"));
if (active().length) {
setNotice("正在取消缓存任务，收尾后删除…");
for (const t of active()) queue.cancel(t.id);
if (playIntentKey === base) playIntentKey = "";
// 取消后下载/直链请求都有超时收尾；上限兜底防任务卡死删不掉，
// 超时后仍删，残留由打开缓存管理时的孤儿清理收尾。
for (let waited = 0; active().length && waited < 35000; waited += 250)
await new Promise((resolve) => setTimeout(resolve, 250));
}
queue.remove(base);
for (const t of queue.list())
if (fileId && t.payload.file.id === fileId) queue.remove(t.id);
await removePikPakCacheEntry(base);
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
function showFiles(client: PikPakShareClient, list: ShareFile[]) {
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
props.diag("PikPak 时长补查：" + String(got.length) + "/" + String(videos.length) +
" 个有标注，来源 " + got.map((f) => f.durationSource || "").filter(Boolean).join("、"));
} else props.diag("PikPak 时长补查无结果：file_info/medias 均无时长字段，显示时长未知");
}).catch(() => {});
}
async function listLevel(client: PikPakShareClient, level: FolderLevel, append = false) {
const page = await client.listFolder(level.parentId, append ? nextPage : "");
showFiles(client, append ? files.concat(page.files) : page.files);
setNextPage(page.nextPageToken);
}
async function openShare(ref: ShareRef, title?: string, origin?: string) {
if (busy) return;
setBusy(true);
setError("");
setNotice("");
props.keeperStart();
try {
const client = newClient();
await client.openShare(ref);
const level: FolderLevel = { parentId: ref.parentId || "", title: title || "分享内容" };
const page = await client.listFolder(level.parentId);
setCurrentRef(ref);
setVideoOnly(false);
setFileFilter("");
enrichFav(ref, shareMeta(page.files));
setStackAll([level]);
resultOriginRef.current = origin === "favs" ? "favs" : "files";
if (props.onOpenResult) props.onOpenResult();
showFiles(client, page.files);
setNextPage(page.nextPageToken);
props.diag("PikPak 分享已打开：" + String(page.files.length) + " 项");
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
if (!client || busy || openingFolderRef.current) return;
setOpeningFolderAll(file.id);
setBusy(true);
setError("");
try {
const level: FolderLevel = { parentId: file.id, title: file.name };
const page = await client.listFolder(level.parentId);
setFileFilter("");
setStackAll(stackRef.current.concat([level]));
showFiles(client, page.files);
setNextPage(page.nextPageToken);
} catch (e) {
setError(String((e as any)?.message || e));
} finally {
setBusy(false);
setOpeningFolderAll("");
}
}
async function goBack() {
const client = clientRef.current;
if (!client || busy || stackRef.current.length <= 1) return;
setBusy(true);
setError("");
try {
const next = stackRef.current.slice(0, -1);
const level = next[next.length - 1];
const page = await client.listFolder(level.parentId);
setFileFilter("");
setStackAll(next);
showFiles(client, page.files);
setNextPage(page.nextPageToken);
} catch (e) {
setError(String((e as any)?.message || e));
} finally {
setBusy(false);
}
}
async function loadMore() {
const client = clientRef.current;
if (!client || busy || !nextPage || !stack.length) return;
setBusy(true);
try {
await listLevel(client, stackRef.current[stackRef.current.length - 1], true);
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
const groups = groupPikPakFavorites(favShown);
const thumbW = isPad() ? 128 : 112;
const thumbH = 84;
const cacheThumbW = isPad() ? 128 : 112;
const cacheThumbH = 84;
const playerHeight = isPad() ? 420 : 220;
const sections: any[] = [];
const inResult = !!(currentRef && stack.length);
if (playing) {
sections.push(
<Section title="正在播放">
<AVPlayerView
player={player}
pipStatus={pipStatus}
renderingMode="controller"
showsPlaybackControls
canStartPictureInPictureAutomaticallyFromInline
frame={{ height: playerHeight }}
/>
<VStack alignment="leading" spacing={2}>
<Text font={17} fontWeight="bold" foregroundStyle={PRIMARY}>{playing.name}</Text>
<Text font={12} foregroundStyle={SECONDARY}>本地缓存播放</Text>
</VStack>
<HStack spacing={10}>
<ActionButton
title="关闭播放"
systemImage="xmark.circle"
action={() => {
playTokenRef.current += 1;
try { player.pause(); } catch (e) {}
setPlaying(null);
}}
/>
</HStack>
</Section>
);
}
if (!playing && !inResult && (!props.section || props.section === "files")) sections.push(
<Section title="网盘分享">
<VStack alignment="leading" spacing={2}>
<Text font={19} fontWeight="bold" foregroundStyle={PRIMARY}>打开分享</Text>
<Text font={12} foregroundStyle={SECONDARY}>粘贴链接解析文件，点视频缓存后本地播放</Text>
</VStack>
<HStack spacing={8} padding={{ horizontal: 14, vertical: 10 }}
glassEffect={{ type: "rect", cornerRadius: 999 } as any}>
<Image systemName="link" foregroundStyle={SECONDARY} />
<TextField title="粘贴分享链接或分享文本（含提取码）" value={input} onChanged={setInput} />
{input ? <IconButton icon="xmark.circle.fill" action={() => setInput("")} /> : null}
</HStack>
<HStack spacing={10}>
<ActionButton title={busy ? "打开中…" : "打开分享"} systemImage="link" prominent disabled={busy} action={openFromInput} />
<ActionButton title="收藏链接" systemImage="star" disabled={busy} action={favoriteFromInput} />
</HStack>
{busy ? <StatusRow busy text="正在打开分享…" color="systemOrange" /> : null}
{error ? <StatusRow icon="exclamationmark.triangle.fill" text={error} color="systemRed" onClose={() => setError("")} /> : null}
{notice ? <StatusRow icon="checkmark.circle.fill" text={notice} color="systemGreen" onClose={() => setNotice("")} /> : null}
{!favs.length && !tasks.length ? (
<EmptyCard icon="star" title="还没有网盘收藏"
desc="把常用分享链接或单个视频收藏起来，下次不用再翻聊天记录找链接。到「文件」打开分享后点星标，或粘贴链接点「收藏链接」。" />
) : null}
</Section>
);
if ((!props.section || props.section === "favs") && favs.length) {
const favRows: any[] = [];
const renderFavRow = (item: PikPakFavItem) => (
<HStack
key={item.key}
alignment="center"
spacing={6}
contextMenu={{
menuItems: (
<Group>
<Button title="复制链接" systemImage="doc.on.doc" action={() => copyFavLink(item)} />
</Group>
),
}}
>
<Button buttonStyle="borderless" disabled={!!openingFav} action={vpGuarded(() => openFav(item))}>
<HStack alignment="center" spacing={10} contentShape="rect">
<Thumb url={item.thumb} icon={item.type === "video" ? "play.rectangle" : "link"} w={thumbW} h={thumbH} />
<VStack alignment="leading" spacing={3}>
<Text font={15} fontWeight="semibold" foregroundStyle={PRIMARY}>{item.title}</Text>
{openingFav === item.key ? (
<HStack spacing={6}>
<ProgressView progressViewStyle="circular" />
<Text font={12} fontWeight="semibold" foregroundStyle="systemOrange">正在打开…</Text>
</HStack>
) : (
<Text font={12} foregroundStyle={SECONDARY} lineLimit={1}>
{item.type === "video"
? [formatSize(item.size || 0), item.duration ? "时长 " + formatDuration(item.duration) : "时长未知"].filter(Boolean).join(" · ")
: "分享链接"}
</Text>
)}
</VStack>
<Spacer />
</HStack>
</Button>
<IconButton icon="trash" action={() => saveFavs(removePikPakFavorite(favsRef.current, item.key))} />
</HStack>
);
if (groups.share.length) {
favRows.push(<Text key="fav-share-h" font={15} fontWeight="bold" foregroundStyle={PRIMARY}>{"链接收藏（" + String(groups.share.length) + "）"}</Text>);
groups.share.forEach((f) => favRows.push(renderFavRow(f)));
}
if (groups.video.length) {
favRows.push(<Text key="fav-video-h" font={15} fontWeight="bold" foregroundStyle={PRIMARY}>{"视频收藏（" + String(groups.video.length) + "）"}</Text>);
groups.video.forEach((f) => favRows.push(renderFavRow(f)));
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
{showFavs ? favRows : null}
</Section>
);
}
if (!playing && currentRef && stack.length && (!props.section || props.section === "files")) {
const level = stack[stack.length - 1];
const rows: any[] = [];
rows.push(
<VStack key="crumb-path" alignment="leading" spacing={2}>
<Text font={19} fontWeight="bold" foregroundStyle={PRIMARY}>{level.title}</Text>
<Text font={12} foregroundStyle={SECONDARY}>
{stack.map((l) => l.title).join(" / ") + " · " + String(files.length) + " 项" + (videoOnly ? " · 仅视频" : "")}
</Text>
</VStack>
);
// 打开文件夹只靠行内转圈提示，不再上方通知栏播报，避免列表跳动。
if (error) rows.push(<StatusRow key="r-err" icon="exclamationmark.triangle.fill" text={error} color="systemRed" onClose={() => setError("")} />);
if (notice) rows.push(<StatusRow key="r-notice" icon="checkmark.circle.fill" text={notice} color="systemGreen" onClose={() => setNotice("")} />);
// 退到最底层（根目录返回/首页钮/空文件夹返回）：清结果页后回来源
// 子 tab——收藏进入回收藏 tab，粘贴链接进入回文件页。来源读 ref
// 最新值，旧闭包也不会把收藏进入的返回带回文件页。
const goHome = () => { const origin = resultOriginRef.current; resultOriginRef.current = "files"; setCurrentRef(null); setStackAll([]); setFiles([]); setNextPage(""); setNotice(""); setError(""); setVideoOnly(false); setFileFilter(""); clientRef.current = null; if (props.onExitResult) props.onExitResult(origin); };
const shareFavorited = isPikPakFavorited(favs, pikpakFavKey(favShareItem(currentRef, level.title)));
rows.push(
<HStack key="crumb" spacing={10}>
<ActionButton title="" systemImage="house" width={quarterButtonWidth()} disabled={busy} action={goHome} />
<ActionButton title="" systemImage="chevron.left" width={quarterButtonWidth()} disabled={busy}
action={() => { if (stackRef.current.length > 1) void goBack(); else goHome(); }} />
<ActionButton title="" systemImage={videoOnly ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle"}
prominent={videoOnly} width={quarterButtonWidth()} action={() => setVideoOnly(!videoOnly)} />
<ActionButton title="" systemImage={shareFavorited ? "star.fill" : "star"} width={quarterButtonWidth()}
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
<Text key="filter-count" font={12} foregroundStyle={SECONDARY}>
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
visibleFiles.forEach((file) => {
const isVideo = file.kind === "video";
const cached = isVideo ? peekPikPakCacheAny(pikpakCacheKey(currentRef.shareId, file.id)) : null;
const task = isVideo
? tasks.find((t) => t.id === pikpakCacheKey(currentRef.shareId, file.id))
: undefined;
const taskActive = !!task && (task.status === "queued" || task.status === "running");
const meta = [
file.kind === "folder" ? "文件夹" : formatSize(file.size),
isVideo ? (file.duration > 0 ? "时长 " + formatDuration(file.duration) : "时长未知") : "",
]
.filter(Boolean)
.join(" · ");
const status = taskActive ? (task && task.status === "running" ? "缓存中，点击取消" : "排队中，点击取消") : cached && cached.complete ? "已缓存，点击播放" : cached && cached.size > 0 ? "已缓存 " + formatSize(cached.size) + "，点击续传" : isVideo ? "点击缓存" : file.kind === "folder" ? "点击打开" : "不支持";
const rowTap = () => {
if (file.kind === "folder") { if (!busy) void enterFolder(file); }
else if (isVideo) enqueueCache(currentRef, file, !!(cached && cached.complete));
};
rows.push(
<HStack key={file.id + file.name + "-" + String(cacheVer)} alignment="center" spacing={6}>
<Button buttonStyle="borderless" disabled={file.kind === "folder" && !!openingFolder} action={vpGuarded(rowTap)}>
<HStack alignment="center" spacing={10} contentShape="rect">
<Thumb url={file.thumb} icon={file.kind === "folder" ? "folder" : isVideo ? "play.rectangle" : "doc"} w={thumbW} h={thumbH} />
<VStack alignment="leading" spacing={3}>
<Text font={15} fontWeight="semibold" foregroundStyle={PRIMARY}>{file.name}</Text>
{meta ? (
<Text font={12} foregroundStyle={SECONDARY} lineLimit={1}>
{meta}
</Text>
) : null}
{openingFolder === file.id ? (
<HStack spacing={6}>
<ProgressView progressViewStyle="circular" />
<Text font={12} fontWeight="semibold" foregroundStyle="systemOrange">正在打开…</Text>
</HStack>
) : status ? (
<Text font={12} fontWeight="bold" lineLimit={1}
foregroundStyle={taskActive && task && task.status === "running" ? "systemOrange"
: cached && cached.complete ? "systemGreen" : SECONDARY}>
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
isPikPakFavorited(favs, pikpakFavKey(favVideoItem(currentRef, file)))
? "star.fill"
: "star"
}
tint={
isPikPakFavorited(favs, pikpakFavKey(favVideoItem(currentRef, file)))
? "#F5A623"
: "systemGray"
}
action={() => toggleFav(favVideoItem(currentRef, file))}
/>
) : null}
</HStack>
);
});
if (nextPage)
rows.push(
<HStack key="more" spacing={10}>
<ActionButton title={busy ? "加载中…" : "加载更多"} disabled={busy} action={() => void loadMore()} />
</HStack>
);
// 文件夹返回只用结果页顶部「返回」按钮：左右滑已统一为子 tab 切换（见 index drawerPage），
// 这里再挂右滑返回会与滑切子 tab 双触发。
sections.push(<Section title={level.title}>{rows}</Section>);
}
const cacheIndex = loadPikPakCacheIndex();
const completeEntries = cacheIndex.filter((e) => e.complete);
const unfinishedTasks = tasks.filter(
(t) => !(t.status === "done" && completeEntries.some((e) => baseCacheKey(e.key) === t.id))
);
const partials = cacheIndex.filter(
(e) => !e.complete && !tasks.some((t) => t.id === baseCacheKey(e.key))
);
const unfinishedRows: any[] = [];
if (unfinishedTasks.length || partials.length || completeEntries.length)
unfinishedRows.push(
<Text key="unfinished-h" font={15} fontWeight="bold" foregroundStyle={PRIMARY}>{"缓存列表（" + String(completeEntries.length + unfinishedTasks.length + partials.length) + "）"}</Text>
);
completeEntries.forEach((entry) => {
const meta = [
formatSize(entry.size),
entry.duration && entry.duration > 0 ? "时长 " + formatDuration(entry.duration) : "时长未知",
entry.chain === "transcoded" ? "转码链" : entry.chain === "origin" ? "原画链" : "",
"已缓存",
].filter(Boolean).join(" · ");
unfinishedRows.push(
<CacheRow key={"c-" + entry.key} thumb={entry.thumb} cover={entry.cover} name={entry.name || "未命名视频"}
meta={meta} metaColor="systemGreen" w={cacheThumbW} h={cacheThumbH}>
<ActionButton
title="播放"
systemImage="play.fill"
prominent
width={104}
action={() => {
void getCompletePikPakCache(entry.key, entry.name || "未命名视频", entry.expected || 0, 0, props.diag).then((hit) => {
if (hit) playPath(hit.path, entry.name || "未命名视频");
else { setNotice("缓存已失效，已从列表移除。"); bumpCache(); }
});
}}
/>
<ActionButton
title="删除"
systemImage="trash"
destructive
width={104}
action={() => { void deleteCacheEntry(entry.key); }}
/>
</CacheRow>
);
});
unfinishedTasks.forEach((task) => {
const p = task.payload;
const meta = [
formatSize(p.total || p.file.size || p.completed),
p.file.duration > 0 ? "时长 " + formatDuration(p.file.duration) : "时长未知",
cacheTaskStatusText(task),
].filter(Boolean).join(" · ");
unfinishedRows.push(
<CacheRow key={"u-" + task.id} thumb={p.file.thumb} name={p.name} meta={meta}
metaColor={task.status === "failed" ? "systemRed" : task.status === "running" ? "systemOrange" : undefined}
pct={task.status === "running" && p.fraction != null ? Math.round(p.fraction * 100)
: task.status === "failed" && p.fraction != null ? Math.round(p.fraction * 100) : null}
barColor={task.status === "failed" ? "systemRed" : undefined}
w={cacheThumbW} h={cacheThumbH}>
{task.status === "queued" || task.status === "running" ? (
<ActionButton title="取消" systemImage="xmark" destructive width={104}
action={() => getCacheQueue().cancel(task.id)} />
) : null}
{task.status === "failed" || task.status === "cancelled" ? (
<ActionButton title="续传" systemImage="arrow.clockwise" width={104} action={() => enqueueCache(p.ref, p.file)} />
) : null}
{task.status === "done" && p.path ? (
<ActionButton title="播放" systemImage="play.fill" prominent width={104} action={() => {
// task.id 是 base key，索引条目带链后缀：按 base 找完整条目再校验，
// 直接拿 base 查必然落空、绕过校验与 seek 修复。
const doneEntry = loadPikPakCacheIndex().find(
(e) => e.complete && baseCacheKey(e.key) === task.id);
if (!doneEntry) { playPath(p.path, p.name); return; }
void getCompletePikPakCache(doneEntry.key, p.name, 0, 0, props.diag).then((hit) => {
if (hit) playPath(hit.path, p.name);
else { setNotice("缓存已失效，已从列表移除。"); bumpCache(); }
});
}} />
) : null}
<ActionButton title="删除" systemImage="trash" destructive width={104}
action={() => { void deleteCacheEntry(task.id); }} />
</CacheRow>
);
});
partials.forEach((entry) => {
const shareId = entry.shareId || baseCacheKey(entry.key).split("/")[0] || "";
const fileId = entry.fileId || baseCacheKey(entry.key).split("/")[1] || "";
const pct = entry.expected > 0
? Math.min(100, Math.round((entry.size / entry.expected) * 100)) + "%" : "";
const meta = [
formatSize(entry.expected || entry.size),
entry.duration && entry.duration > 0 ? "时长 " + formatDuration(entry.duration) : "时长未知",
"待续传 " + pct + " " + formatSize(entry.size),
].filter(Boolean).join(" · ");
unfinishedRows.push(
<CacheRow key={"p-" + entry.key} thumb={entry.thumb} cover={entry.cover} name={entry.name || "未命名视频"}
meta={meta} metaColor="systemOrange"
pct={entry.expected > 0 ? Math.min(100, Math.round((entry.size / entry.expected) * 100)) : null}
w={cacheThumbW} h={cacheThumbH}>
<ActionButton
title="续传"
systemImage="arrow.clockwise"
width={104}
action={() =>
enqueueCache({ shareId, parentId: entry.parentId || "", passCode: entry.passCode || "", url: "" },
{ id: fileId, name: entry.name || "未命名视频", size: entry.expected || 0,
kind: "video", mime: "", thumb: entry.thumb || "", duration: entry.duration || 0, raw: {} })
}
/>
<ActionButton title="删除" systemImage="trash" destructive width={104}
action={() => { void deleteCacheEntry(entry.key); }} />
</CacheRow>
);
});
// 不再单设「清除已结束」按钮：它只清已结束（完成/失败/取消）的任务记录，
// 不删缓存文件；每行已有「删除」，清理全部缓存时内部仍会 clearFinished。
if (!props.section || props.section === "cache") sections.push(
<Section title="缓存管理">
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
<Text font={17} fontWeight="bold" foregroundStyle={PRIMARY}>
{cacheInfo ? "占用 " + (formatSize(cacheInfo.bytes) || "0 B") : "正在统计…"}
</Text>
<Text font={12} foregroundStyle={SECONDARY}>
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
{confirmClear ? (
<HStack spacing={10}>
<ActionButton
title="确认清理全部"
destructive
action={() => {
void (async () => {
const n = await clearPikPakCache();
getCacheQueue().clearFinished();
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
if (props.section === "favs" && !favs.length) sections.push(<Section title="网盘收藏"><EmptyCard icon="star" title="还没有网盘收藏" desc="到「文件」打开分享后点星标收藏链接或视频，收藏会集中在这里。" /></Section>);
return <>{sections}</>;
}
