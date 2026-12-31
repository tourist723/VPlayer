// VPlayer · 音乐 tab（JSX 原版结构）
// 发现 / 搜索 / 歌单 / 我的，五平台搜索（酷我/网易云/QQ/酷狗/咪咕），
// 播放地址来自用户自己导入的洛雪音源脚本；不内置任何音源。
// 注意：本文件必须保持 JSX 写法，禁止空白压缩 / 转函数调用式元素创建——
// Scripting 转译器不提供该全局，转完真机直接 ReferenceError 白屏。
// VPlayer 音乐 · Scripting 版
// 发现 / 搜索 / 歌单 / 我的，五平台搜索（酷我/网易云/QQ/酷狗/咪咕），
// 播放地址来自用户自己导入的洛雪音源脚本。
import {
Button,
DragGesture,
HStack,
Image,
LazyVGrid,
List,
Navigation,
NavigationLink,
NavigationStack,
Picker,
ProgressView,
ScrollView,
Section,
Slider,
Spacer,
Text,
TextField,
Toggle,
VStack,
ZStack,
useEffect,
useRef,
useState
} from 'scripting'
import {
activateVpAudioSession,
addVpAudioInterruptionListener,
watchVpAudioInterruptionEnd,
coverThumbUrl,
createCoverGate,
listWindow,
LIST_WINDOW_FIRST,
registerVpShutdown
} from './share'
import {
PLATFORM_CHARTS,
PLATFORM_NAMES,
SOURCE_PLATFORMS,
directUrl,
fetchLyric,
fmtInterval,
hotWords,
platformPlaylists,
playlistSongs,
parseLrc,
playlistLinkShape,
qqPlaylistSongs,
resolvePlaylistLink,
searchSongs,
wyPlaylistSongs,
deleteScriptFile,
importSourceFromCode,
importSourceFromUrl,
loadMetas,
resolveViaSources,
saveMetas,
unloadSource
} from './music'
// 类型别名（不用 import type，兼容较旧的 Scripting 转译器）
type Song = any;
type Platform = any;
type PlaylistInfo = any;
type LyricLine = any;
type LxSourceMeta = any;

const Storage: any = (globalThis as any).Storage;
const AVPlayer: any = (globalThis as any).AVPlayer;
const MediaPlayer: any = (globalThis as any).MediaPlayer;

// 全仓不用 interface（1.0.5 基线无此构造），统一 type 别名。
type UserPlaylist = {
  id: string;
  name: string;
  songs: Song[];
  createdAt: number;
};

type PlayMode = "sequence" | "random" | "single";
const MODE_LABEL: Record<PlayMode, string> = {
  sequence: "顺序播放",
  random: "随机播放",
  single: "单曲循环",
};
const MODE_ICON: Record<PlayMode, string> = {
  sequence: "repeat",
  random: "shuffle",
  single: "repeat.1",
};

function storeGet<T>(key: string, fallback: T): T {
  try {
    const v = Storage.get(key);
    if (v == null) return fallback;
    // 深拷贝：Storage 返回对象可能被宿主冻结，调用方会改收藏/歌单
    // 数组与条目，直改会抛 readonly 或串改存档（同 loadMetas 口径）。
    return JSON.parse(JSON.stringify(v)) as T;
  } catch {
    return fallback;
  }
}
function storeSet(key: string, value: any) {
  try {
    Storage.set(key, value);
  } catch {}
}
const songKey = (s: Song) => `${s.source}:${s.id}`;
// 音乐仓封面地址过滤：非 http/占位地址不加载；宿主无图片失败回调，坏图暂无负缓存。
// 降采样口径见 share.coverThumbUrl。
const musicCoverGate = createCoverGate({});
// 轻常驻草稿仓：子页隐藏即卸载（只保播放与队列），但用户输入的草稿与
// 发现页数据放模块级缓存，切子 tab 回来不丢字、不重复拉取。
const musicDraft = { libNewName: "", libLink: "", profileUrl: "", discoverPlatform: "wy" as Platform };
const discoverCache = new Map<string, { at: number; playlists: PlaylistInfo[]; words: string[] }>();
const DISCOVER_TTL_MS = 10 * 60 * 1000;

function Cover({ url, size = 48, circle = false }: { url: string; size?: number; circle?: boolean }) {
  // 封面按显示尺寸降采样（QQ 800 档小行只取 150 档），同图同尺寸 URL 恒定
  // 命中宿主图片缓存；形态过滤挡住的无效地址直接走占位。
  if (url && musicCoverGate.shouldLoad(url)) {
    return (
      <Image
        accessibilityHidden={true}
        imageUrl={coverThumbUrl(url, size * 2)}
        resizable
        scaleToFill
        frame={{ width: size, height: size }}
        clipShape={(circle ? "circle" : { type: "rect", cornerRadius: Math.min(12, Math.max(8, size / 8)) }) as any}
        placeholder={<ProgressView progressViewStyle="circular" />}
      />
    );
  }
  return (
    <Image
      accessibilityHidden={true}
      systemName="music.note"
      resizable
      scaleToFit
      frame={{ width: size, height: size }}
      foregroundStyle={SECONDARY}
    />
  );
}

function MiniDisc({ url, playing }: { url: string; playing: boolean }) {
  const [angle, setAngle] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setAngle((a) => (a + 3) % 360), 100);
    return () => clearInterval(t);
  }, [playing]);
  return (
    <VStack padding={3} background={{ style: "#17171A", shape: { type: "rect", cornerRadius: 999 } } as any} rotationEffect={angle}>
      <Cover url={url} size={32} circle />
    </VStack>
  );
}

// 大唱片：角度状态关在自己组件里（同 MiniDisc 口径），旋转不重渲染
// 整个播放器页（歌词/队列列表）；500ms 一帧、步长同步放大，转速不变、重渲染减六成。
function BigDisc({ url, playing }: { url: string; playing: boolean }) {
  const [angle, setAngle] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setAngle((a) => (a + 3) % 360), 100);
    return () => clearInterval(t);
  }, [playing]);
  return (
    <VStack padding={12} background={{ style: { gradient: [{ color: "#333338", location: 0 }, { color: "#0C0C0E", location: 1 }], startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }, shape: { type: "rect", cornerRadius: 999 } } as any} rotationEffect={angle}>
      <Cover url={url} size={292} circle />
    </VStack>
  );
}

const ACCENT: any = { light: "#6A4AE0", dark: "#A78BFA" };
const ACCENT_BG = "#6A4AE0";
const PRIMARY: any = { light: "#111111", dark: "#FFFFFF" };
const SECONDARY: any = { light: "#5B6472", dark: "#9CA3AF" };

// 全仓统一底部栏规格：主 tab 栏与各模块子 tab 栏（含音乐）共用同一组件，
// 外宽/高度/边距/圆角/图标字号完全一致，项数不同只均分内宽，切换不跳动。
// 底距只留 4（原 18 太靠上、栏下大片空白）：全栏统一往屏幕下方移，贴近底边。
// 不用系统 TabView 栏：系统栏宽高随项数与附件变化，与自绘主栏来回跳。
export function vpSceneWidth(): number {
  try {
    const d: any = (globalThis as any).Device;
    const w = Number(d?.sceneBounds?.width ?? d?.screen?.width ?? 0);
    if (w > 0) return w;
  } catch {}
  return 390;
}
export function vpBottomBarWidth(): number {
  return Math.max(280, Math.min(vpSceneWidth() - 32, 520));
}
export function VpBottomBar(props: any) {
  const items = props.items || [];
  const barW = vpBottomBarWidth();
  const itemW = Math.floor((barW - 20) / Math.max(1, items.length));
  return (
    // 键盘唤起时底栏/小播放器固定屏幕底部被键盘遮住，不随键盘上移。
    <VStack padding={{ top: 6, bottom: 4 }} ignoresSafeArea={{ regions: "keyboard", edges: "bottom" }}>
      <HStack spacing={0} padding={{ horizontal: 10, vertical: 8 }} frame={{ width: barW }} glassEffect={{ type: "rect", cornerRadius: 999 } as any}>
        {items.map((m: any) => (
          <Button key={m.value} buttonStyle="borderless" accessibilityLabel={m.title} accessibilityAddTraits={props.selected === m.value ? "isSelected" : undefined} action={() => { if (!vpTapSuppressed()) props.onSelect(m.value); }}>
            <VStack spacing={2} frame={{ width: itemW, height: 48 }} contentShape="rect">
              <Image systemName={m.icon} foregroundStyle={props.selected === m.value ? ACCENT : PRIMARY} frame={{ width: 24, height: 24 }} />
              <Text font="caption2" fontWeight={props.selected === m.value ? "bold" : "regular"} foregroundStyle={props.selected === m.value ? ACCENT : PRIMARY}>{m.title}</Text>
            </VStack>
          </Button>
        ))}
      </HStack>
    </VStack>
  );
}

// 滑动抑制点按：simultaneousGesture 与卡片按钮并行，宿主在滑动松手时仍会
// 触发按钮 action（结果页左右滑误触进选源）。拖拽位移一超点按容差（14）就
// 标记抑制窗，滑动中持续刷新、松手后再续 450ms；卡片 action 先查
// vpTapSuppressed()，窗内不响应。真点按位移小、不标记，不受影响。
let vpSwipeSuppressUntil = 0;
export function vpTapSuppressed(): boolean {
  return Date.now() < vpSwipeSuppressUntil;
}
// 行/卡片/胶囊 action 统一套守卫：滑动抑制窗内吞掉这次误触点按。
export function vpGuarded(fn: () => void): () => void {
  return () => { if (!vpTapSuppressed()) fn(); };
}
function vpMarkSwipe(d: any): void {
  const dx = Number(d?.translation?.width ?? d?.translation?.x ?? 0);
  const dy = Number(d?.translation?.height ?? d?.translation?.y ?? 0);
  if (Math.max(Math.abs(dx), Math.abs(dy)) > 14) { vpSwipeSuppressUntil = Date.now() + 450; (globalThis as any).__vpSwipeSuppressUntil = vpSwipeSuppressUntil; }
}

// 主 tab/子 tab 左右滑切换：与底部栏同一顺序，左滑下一个、右滑上一个，
// 到边界停住不循环（不乱跳）。simultaneousGesture 与列表纵向滚动并行，
// 须横向位移够大且明显压过纵向才触发，点按/纵滑不受影响。
// minDistance 降到 10 是为了滑动一开始就标记抑制点按，切 tab 阈值仍是 70。
// 横向列表（每日推荐/热搜）与左右滑切子 tab 区分：横向列表上的横拖先标记
// 占用窗，切 tab 手势松手时见占用窗直接放弃，横向列表可正常滚动；
// 列表外横滑不受影响。子手势 onChanged 先于父手势 onEnded 到达。
let vpHorizontalScrollUntil = 0;
export function vpHorizontalScrollGesture(): any {
  if (typeof DragGesture !== "function") return undefined;
  return DragGesture({ minDistance: 5 }).onChanged((d: any) => {
    const dx = Number(d?.translation?.width ?? d?.translation?.x ?? 0);
    const dy = Number(d?.translation?.height ?? d?.translation?.y ?? 0);
    if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) vpHorizontalScrollUntil = Date.now() + 600;
  });
}
export function vpTabSwipe(values: string[], current: string, onSelect: (v: string) => void): any {
  if (typeof DragGesture !== "function") return undefined;
  return DragGesture({ minDistance: 10 }).onChanged(vpMarkSwipe).onEnded((d: any) => {
    vpMarkSwipe(d);
    if (Date.now() < vpHorizontalScrollUntil) return;
    const dx = Number(d?.translation?.width ?? d?.translation?.x ?? 0);
    const dy = Number(d?.translation?.height ?? d?.translation?.y ?? 0);
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
    const i = values.indexOf(current);
    if (i < 0) return;
    const next = dx < 0 ? i + 1 : i - 1;
    if (next < 0 || next >= values.length) return;
    onSelect(values[next]);
  });
}

// 详情页右划返回：只认向右（dx>0），阈值/方向占优与切 tab 同口径（70、1.8 倍），
// simultaneousGesture 与列表纵向滚动并行，点按/纵滑/左滑不触发。
export function vpRightSwipe(onRight: () => void): any {
  if (typeof DragGesture !== "function") return undefined;
  return DragGesture({ minDistance: 10 }).onChanged(vpMarkSwipe).onEnded((d: any) => {
    vpMarkSwipe(d);
    const dx = Number(d?.translation?.width ?? d?.translation?.x ?? 0);
    const dy = Number(d?.translation?.height ?? d?.translation?.y ?? 0);
    if (dx < 70 || dx < Math.abs(dy) * 1.8) return;
    onRight();
  });
}

// 主 tab 欢迎页手势：下滑最小化脚本、左滑关闭脚本（等同右上减号/左上 ×）。
// 阈值比切 tab 更大（90）且须方向明显占优（1.8 倍），防点按/滚动误触；
// simultaneousGesture 与列表滚动并行，短滑/斜滑不触发。
// 触发点改 onChanged 达阈值即发（latch 只发一次、onEnded 复位）：只靠 onEnded 时
// 拖拽被列表滚动/呈现层动画取消就收不到结束事件，最小化还原后真机左滑关闭失效。
export function vpWelcomeSwipe(onDown: () => void, onLeft: () => void): any {
  if (typeof DragGesture !== "function") return undefined;
  let fired = false;
  const check = (d: any) => {
    vpMarkSwipe(d);
    if (fired) return;
    const dx = Number(d?.translation?.width ?? d?.translation?.x ?? 0);
    const dy = Number(d?.translation?.height ?? d?.translation?.y ?? 0);
    if (dy >= 90 && dy > Math.abs(dx) * 1.8) { fired = true; onDown(); return; }
    if (dx <= -90 && Math.abs(dx) > Math.abs(dy) * 1.8) { fired = true; onLeft(); }
  };
  return DragGesture({ minDistance: 10 }).onChanged(check).onEnded((d: any) => { check(d); fired = false; });
}

function grad(c1: string, c2: string): any {
  return {
    style: {
      gradient: [
        { color: c1, location: 0 },
        { color: c2, location: 1 },
      ],
      startPoint: { x: 0, y: 0 },
      endPoint: { x: 1, y: 1 },
    },
    shape: { type: "rect", cornerRadius: 20 },
  };
}

// 歌单顶部三按钮拆成三个独立组件、各自硬编码 action，不共用通用组件/map/
// 同构结构：此前三者同为一个 Shortcut 组件渲染，宿主保留同构元素的 action
// 闭包时被最后渲染的「最近播放」覆盖，加 key 也没修好，点哪个都开最近播放。
// 面板值读 panelRef 最新值（闭包里的 panel 会停在初值），再点一次收起。
// 关键：三按钮同处一个 List 行，必须 buttonStyle="borderless" + 各自
// contentShape 命中框；默认样式在 List 里整行是一个命中框（用户说的底部框），
// 点哪都触发行内最后一个按钮（最近播放），拆组件/加 key 都修不好。
function CreatePlaylistButton(props: any) {
  return (
    <Button
      key="playlist-create-button"
      buttonStyle="borderless"
      accessibilityAddTraits={props.active ? "isSelected" : undefined}
      action={vpGuarded(() => {
        const next = props.panelRef.current === "create" ? "" : "create";
        props.panelRef.current = next;
        props.setPanel(next);
      })}
    >
      <VStack spacing={8} frame={{ width: 84, height: 76 }} contentShape="rect">
        <Image
          systemName="plus"
          foregroundStyle="white"
          frame={{ width: 50, height: 50 }}
          background={grad("#7C5CFF", "#5C8AFF")}
        />
        <Text font="caption" fontWeight={props.active ? "bold" : "regular"} foregroundStyle={props.active ? ACCENT : PRIMARY}>新建歌单</Text>
      </VStack>
    </Button>
  );
}

function ImportPlaylistButton(props: any) {
  return (
    <Button
      key="playlist-import-button"
      buttonStyle="borderless"
      accessibilityAddTraits={props.active ? "isSelected" : undefined}
      action={vpGuarded(() => {
        const next = props.panelRef.current === "import" ? "" : "import";
        props.panelRef.current = next;
        props.setPanel(next);
      })}
    >
      <VStack spacing={8} frame={{ width: 84, height: 76 }} contentShape="rect">
        <Image
          systemName="square.and.arrow.down"
          foregroundStyle="white"
          frame={{ width: 50, height: 50 }}
          background={grad("#FF5C8A", "#FF8A5C")}
        />
        <Text font="caption" fontWeight={props.active ? "bold" : "regular"} foregroundStyle={props.active ? ACCENT : PRIMARY}>导入歌单</Text>
      </VStack>
    </Button>
  );
}

function RecentPlayButton(props: any) {
  return (
    <Button
      key="playlist-recent-button"
      buttonStyle="borderless"
      accessibilityAddTraits={props.active ? "isSelected" : undefined}
      action={vpGuarded(() => {
        const next = props.panelRef.current === "recent" ? "" : "recent";
        props.panelRef.current = next;
        props.setPanel(next);
      })}
    >
      <VStack spacing={8} frame={{ width: 84, height: 76 }} contentShape="rect">
        <Image
          systemName="clock.arrow.circlepath"
          foregroundStyle="white"
          frame={{ width: 50, height: 50 }}
          background={grad("#2FBF9B", "#5CC8FF")}
        />
        <Text font="caption" fontWeight={props.active ? "bold" : "regular"} foregroundStyle={props.active ? ACCENT : PRIMARY}>最近播放</Text>
      </VStack>
    </Button>
  );
}

function Chip(props: { title: string; icon?: string; action: () => void }) {
  return (
    <Button buttonStyle="borderless" accessibilityLabel={props.title} action={vpGuarded(props.action)}>
      <HStack
        alignment="center"
        spacing={6}
        padding={{ horizontal: 12, vertical: 0 }}
        frame={{ height: 44 }}
        fixedSize={{ horizontal: true, vertical: false }}
        contentShape="rect"
        glassEffect={{ type: "rect", cornerRadius: 999 } as any}
      >
        {props.icon ? <Image systemName={props.icon} foregroundStyle={SECONDARY} frame={{ width: 16, height: 16 }} accessibilityHidden={true} /> : null}
        <Text font="footnote" lineLimit={1} fixedSize={{ horizontal: true, vertical: false }} layoutPriority={1} foregroundStyle={PRIMARY}>{props.title}</Text>
      </HStack>
    </Button>
  );
}

function ClearButton(props: { show: boolean; action: () => void }) {
  if (!props.show) return null;
  return <Button systemImage="xmark.circle.fill" accessibilityLabel="清除输入" frame={{ width: 44, height: 44 }} action={props.action} />;
}

function exitToolbar(_onExit: () => void) {
  // 子页不再自带退出按钮：关闭按钮由外层以 toolbar 透传到 MusicView 根节点。
  return undefined;
}

function SectionHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <HStack spacing={8}>
      <VStack alignment="leading" spacing={2}>
        <Text font="title3" fontWeight="bold" foregroundStyle={PRIMARY} accessibilityHeading="h2">{title}</Text>
        {subtitle ? (
          <Text font="caption" foregroundStyle={SECONDARY}>{subtitle}</Text>
        ) : null}
      </VStack>
      <Spacer />
    </HStack>
  );
}

function SongRow(props: {
  song: Song;
  isCurrent?: boolean;
  isFav: boolean;
  onPlay: () => void;
  onFav: () => void;
}) {
  const { song } = props;
  return (
    <HStack spacing={12} padding={{ vertical: 6 }}>
      <Cover url={song.img} size={54} />
      <Button buttonStyle="borderless" accessibilityLabel={`${song.name}，${song.singer}，${PLATFORM_NAMES[song.source]}${props.isCurrent ? "，正在播放" : ""}`} accessibilityHint="播放这首歌" accessibilityAddTraits={props.isCurrent ? "isSelected" : undefined} action={vpGuarded(props.onPlay)}>
        <VStack alignment="leading" spacing={4} frame={{ height: 54 }} contentShape="rect">
          <HStack spacing={6}>
            <Text
              fontWeight={props.isCurrent ? "bold" : "semibold"}
              foregroundStyle={props.isCurrent ? ACCENT : PRIMARY}
              multilineTextAlignment="leading"
            >
              {song.name}
            </Text>
            {props.isCurrent ? (
              <Image systemName="speaker.wave.2.fill" foregroundStyle={ACCENT} accessibilityHidden={true} />
            ) : null}
          </HStack>
          <Text font="caption" foregroundStyle={SECONDARY} multilineTextAlignment="leading">
            {`${PLATFORM_NAMES[song.source]} · ${song.singer}${song.albumName ? ` · ${song.albumName}` : ""} · ${song.interval}`}
          </Text>
        </VStack>
      </Button>
      <Spacer />
      <Button
        buttonStyle="borderless"
        accessibilityLabel={(props.isFav ? "取消收藏 " : "收藏 ") + song.name}
        accessibilityAddTraits={props.isFav ? "isSelected" : undefined}
        frame={{ width: 44, height: 44 }}
        systemImage={props.isFav ? "heart.fill" : "heart"}
        foregroundStyle={props.isFav ? { light: "#D7003A", dark: "#FF6B8A" } : SECONDARY}
        action={vpGuarded(props.onFav)}
      />
    </HStack>
  );
}

// 歌单详情返回钮放页内首行：系统返回钮与根层左上 × 同位重叠（× 盖在
// 系统玻璃圆钮上），详情页隐藏系统返回钮，改这里点按 pop 回列表。
function PlaylistBackButton() {
  const dismiss = Navigation.useDismiss();
  return (
    <Button buttonStyle="borderless" accessibilityLabel="返回歌单列表" action={vpGuarded(() => dismiss())}>
      <HStack alignment="center" spacing={4} frame={{ height: 44 }} contentShape="rect">
        <Image systemName="chevron.left" foregroundStyle={ACCENT} frame={{ width: 20, height: 20 }} accessibilityHidden={true} />
        <Text font="body" foregroundStyle={ACCENT}>返回</Text>
        <Spacer />
      </HStack>
    </Button>
  );
}

function PlaylistDetailPage(props: {
  source: Platform;
  id: string;
  name: string;
  img?: string;
  renderSong: (song: Song, list: Song[]) => any;
  onPlayAll: (list: Song[]) => void;
  diag?: (text: string) => void;
}) {
  const [songs, setSongs] = useState<Song[]>([]);
  const [title, setTitle] = useState(props.name);
  const [cover, setCover] = useState(props.img || "");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  // 大歌单增量渲染：首屏上限，点「显示更多」补齐；换歌单重置窗口。
  const [shownCount, setShownCount] = useState(LIST_WINDOW_FIRST);
  useEffect(() => { setShownCount(LIST_WINDOW_FIRST); }, [props.id, props.source]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const r = await playlistSongs(props.source, props.id, props.name, props.diag);
        if (!alive) return;
        setTitle(r.name || props.name);
        setCover(r.img || props.img || "");
        setSongs(r.songs);
      } catch (e: any) {
        if (alive) setError(e?.message || String(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [props.id, props.source, reloadKey]);

  return (
    <List navigationTitle={title} navigationBarBackButtonHidden={true}>
      <Section>
        <PlaylistBackButton />
        <HStack spacing={12}>
          <Cover url={cover} size={72} />
          <VStack alignment="leading" spacing={4}>
            <Text fontWeight="bold">{title}</Text>
            <Text foregroundStyle={SECONDARY}>{`${PLATFORM_NAMES[props.source]}歌单 · ${songs.length} 首`}</Text>
          </VStack>
        </HStack>
        {songs.length > 0 ? (
          <Button title="播放全部" systemImage="play.fill" action={() => props.onPlayAll(songs)} />
        ) : null}
      </Section>
      <Section title="歌曲">
        {loading ? (
          <HStack spacing={8}>
            <ProgressView progressViewStyle="circular" />
            <Text foregroundStyle={SECONDARY}>加载中…</Text>
          </HStack>
        ) : error ? (
          <VStack alignment="leading" spacing={8}>
            <Text foregroundStyle={SECONDARY}>{`加载失败：${error}`}</Text>
            <Button title="重试" systemImage="arrow.clockwise" action={() => setReloadKey(reloadKey + 1)} />
          </VStack>
        ) : songs.length === 0 ? (
          <Text foregroundStyle={SECONDARY}>这个歌单里没有可显示的歌曲</Text>
        ) : (
          songs.slice(0, listWindow(songs.length, shownCount).limit).map((s) => props.renderSong(s, songs))
        )}
        {listWindow(songs.length, shownCount).hasMore ? (
          <Button title={`显示更多（已显示 ${listWindow(songs.length, shownCount).limit} / ${songs.length}）`} systemImage="chevron.down.circle" action={() => setShownCount(listWindow(songs.length, shownCount).next)} />
        ) : null}
      </Section>
    </List>
  );
}

function PlaylistCard(props: {
  playlist: PlaylistInfo;
  size?: number;
  renderSong: (song: Song, list: Song[]) => any;
  onPlayAll: (list: Song[]) => void;
  diag?: (text: string) => void;
}) {
  const p = props.playlist;
  const size = props.size || 150;
  return (
    <NavigationLink
      destination={
        <PlaylistDetailPage
          source={p.source || "wy"}
          id={p.id}
          name={p.name}
          img={p.img}
          renderSong={props.renderSong}
          onPlayAll={props.onPlayAll}
          diag={props.diag}
        />
      }
    >
      <VStack alignment="leading" spacing={8} frame={{ width: size }}>
        <ZStack alignment="bottomTrailing">
          <Cover url={p.img} size={size} />
          <Image
            systemName="play.fill"
            foregroundStyle="white"
            frame={{ width: 30, height: 30 }}
            background={grad("#7C5CFF", "#FF5C8A")}
            padding={8}
          />
        </ZStack>
        <Text font="subheadline" fontWeight="semibold" foregroundStyle={PRIMARY} multilineTextAlignment="leading" lineLimit={2}>{p.name}</Text>
        <Text font="caption2" foregroundStyle={SECONDARY} multilineTextAlignment="leading">
          {`${p.trackCount ? `${p.trackCount} 首` : ""}${p.trackCount && p.playCount ? " · " : ""}${p.playCount ? `${Math.round(p.playCount / 10000)} 万播放` : ""}`}
        </Text>
      </VStack>
    </NavigationLink>
  );
}

function DiscoverPage(props: {
  hasSource: boolean;
  importing: boolean;
  status: string;
  onGoProfile: () => void;
  onGoSearch: () => void;
  onGoLibrary: () => void;
  onHotword: (word: string) => void;
  onExit: () => void;
  renderSong: (song: Song, list: Song[]) => any;
  onPlayAll: (list: Song[]) => void;
  diag?: (text: string) => void;
}) {
  const [sourcePlatform, setSourcePlatform] = useState<Platform>(musicDraft.discoverPlatform);
  const cachedDiscover = discoverCache.get(sourcePlatform);
  const [playlists, setPlaylists] = useState<PlaylistInfo[]>(cachedDiscover ? cachedDiscover.playlists : []);
  const [words, setWords] = useState<string[]>(cachedDiscover ? cachedDiscover.words : []);
  const [loading, setLoading] = useState(!cachedDiscover);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    musicDraft.discoverPlatform = sourcePlatform;
    // 轻常驻：发现页隐藏即卸载，回页先用模块级缓存（10 分钟内不重复拉取），
    // 过期或点重试才重新请求；播放与队列在 MusicView 仓，不受影响。
    const hit = discoverCache.get(sourcePlatform);
    if (hit && reloadKey === 0 && Date.now() - hit.at < DISCOVER_TTL_MS) {
      setPlaylists(hit.playlists);
      setWords(hit.words);
      setLoading(false);
      setError("");
      return;
    }
    let alive = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const [pls, ws] = await Promise.all([platformPlaylists(sourcePlatform, 30, props.diag), hotWords()]);
        if (!alive) return;
        discoverCache.set(sourcePlatform, { at: Date.now(), playlists: pls, words: ws });
        setPlaylists(pls);
        setWords(ws);
        // 重试成功后复位 reloadKey，否则本次挂载内切平台回来永远绕过缓存重拉。
        if (reloadKey !== 0) setReloadKey(0);
      } catch (e: any) {
        if (alive) setError(e?.message || String(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [reloadKey, sourcePlatform]);

  return (
    <ScrollView
      navigationTitle="发现"
      navigationBarTitleDisplayMode="large"
      toolbar={exitToolbar(props.onExit)}
    >
      <VStack alignment="leading" spacing={20} padding={{ horizontal: 16, vertical: 10 }}>
        {/* 源站五站选择直接平铺（原推荐/榜单/歌单/源站四按钮已删，内容区本身即推荐/榜单/歌单） */}
        <Picker
          title="源站"
          pickerStyle="segmented"
          value={sourcePlatform}
          onChanged={(v: Platform) => setSourcePlatform(v)}
        >
          <Text tag="wy">网易云</Text>
          <Text tag="tx">QQ</Text>
          <Text tag="kw">酷我</Text>
          <Text tag="kg">酷狗</Text>
          <Text tag="mg">咪咕</Text>
        </Picker>

        {!props.hasSource ? (
          <VStack
            alignment="leading"
            spacing={10}
            padding={16}
            glassEffect={{ type: "rect", cornerRadius: 20 } as any}
          >
            <HStack spacing={8}>
              <Image systemName="exclamationmark.triangle.fill" foregroundStyle="orange" />
              <Text font="body" fontWeight="bold" foregroundStyle={PRIMARY}>还没有可用音源</Text>
            </HStack>
            <Text font="footnote" foregroundStyle={SECONDARY}>
              软件不预置可用音源。没有音源，搜到的歌点了也放不出来。
            </Text>
            {/* 行动按钮与空状态卡同规格：自绘 168×44 胶囊，图标文字整体居中 */}
            <Button buttonStyle="borderless" action={vpGuarded(props.onGoProfile)}>
              <HStack alignment="center" spacing={6} frame={{ width: 168, height: 44 }} contentShape="rect" background={{ style: ACCENT_BG, shape: { type: "rect", cornerRadius: 999 } } as any}>
                <Spacer />
                <Image systemName="slider.horizontal.3" foregroundStyle="#FFFFFF" />
                <Text font="subheadline" fontWeight="semibold" foregroundStyle="#FFFFFF" lineLimit={1}>去音源管理</Text>
                <Spacer />
              </HStack>
            </Button>
            {props.status ? <Text font="footnote" foregroundStyle={SECONDARY}>{props.status}</Text> : null}
          </VStack>
        ) : null}

        <VStack alignment="leading" spacing={12}>
          <SectionHeader title={`每日推荐 · ${PLATFORM_NAMES[sourcePlatform]}`} />
          {loading ? (
            <HStack spacing={8}>
              <ProgressView progressViewStyle="circular" />
              <Text foregroundStyle={SECONDARY}>加载中…</Text>
            </HStack>
          ) : error ? (
            <VStack alignment="leading" spacing={8}>
              <Text foregroundStyle={SECONDARY}>{`加载失败：${error}`}</Text>
              <Button title="重试" systemImage="arrow.clockwise" action={() => setReloadKey(reloadKey + 1)} />
            </VStack>
          ) : (
            <ScrollView axes="horizontal" scrollIndicator="never" simultaneousGesture={vpHorizontalScrollGesture()}>
              <HStack alignment="top" spacing={12}>
                {playlists.slice(0, 10).map((p) => (
                  <PlaylistCard key={p.id} playlist={p} size={140} renderSong={props.renderSong} onPlayAll={props.onPlayAll} diag={props.diag} />
                ))}
              </HStack>
            </ScrollView>
          )}
        </VStack>

        <VStack alignment="leading" spacing={12}>
          <SectionHeader title={`榜单 · ${PLATFORM_NAMES[sourcePlatform]}`} />
          <VStack spacing={0}>
            {(PLATFORM_CHARTS[sourcePlatform] || PLATFORM_CHARTS.wy).map((c, i) => (
              <NavigationLink
                key={c.id}
                destination={
                  <PlaylistDetailPage
                    source={sourcePlatform}
                    id={c.id}
                    name={c.name}
                    renderSong={props.renderSong}
                    onPlayAll={props.onPlayAll}
                    diag={props.diag}
                  />
                }
              >
                <HStack spacing={12} padding={{ vertical: 12 }}>
                  <Text font="subheadline" fontWeight="bold" foregroundStyle={ACCENT}>{`${i + 1}`}</Text>
                  <Text font="callout" fontWeight="semibold" foregroundStyle={PRIMARY}>{c.name}</Text>
                  <Spacer />
                  <Image systemName="chevron.right" foregroundStyle={SECONDARY} />
                </HStack>
              </NavigationLink>
            ))}
          </VStack>
        </VStack>

        {words.length > 0 ? (
          <VStack alignment="leading" spacing={12}>
            <SectionHeader title="热搜" />
            <ScrollView axes="horizontal" scrollIndicator="never" simultaneousGesture={vpHorizontalScrollGesture()}>
              <HStack spacing={8}>
                {words.slice(0, 12).map((w, i) => (
                  <Chip key={w} title={`${i + 1} ${w}`} icon={i < 3 ? "flame.fill" : undefined} action={() => props.onHotword(w)} />
                ))}
              </HStack>
            </ScrollView>
          </VStack>
        ) : null}

        <VStack alignment="leading" spacing={12}>
          <SectionHeader title={`热门歌单 · ${PLATFORM_NAMES[sourcePlatform]}`} />
          {/* iPad 宽屏热门歌单四列（卡宽按场景宽均分），手机保持两列 */}
          <LazyVGrid
            columns={Array.from({ length: vpSceneWidth() >= 700 ? 4 : 2 }).map(() => ({ size: { type: "flexible", min: 120, max: "infinity" } })) as any}
            spacing={16}
          >
            {playlists.slice(10, 26).map((p) => (
              <PlaylistCard key={p.id} playlist={p} size={vpSceneWidth() >= 700 ? Math.floor((vpSceneWidth() - 32 - 48) / 4) : 168} renderSong={props.renderSong} onPlayAll={props.onPlayAll} diag={props.diag} />
            ))}
          </LazyVGrid>
        </VStack>
        <Spacer frame={{ height: 70 }} />
      </VStack>
    </ScrollView>
  );
}

function SearchPage(props: {
  keyword: string;
  setKeyword: (v: string) => void;
  platform: Platform | "all";
  onPlatform: (p: Platform | "all") => void;
  results: Song[];
  searching: boolean;
  error: string;
  searched: boolean;
  history: string[];
  onSearch: () => void;
  onLoadMore: () => void;
  onHistoryWord: (w: string) => void;
  onExit: () => void;
  renderSong: (song: Song, list: Song[]) => any;
}) {
  // 结果增量渲染：已加载的结果首屏只画一窗，点「显示更多」先补本地窗口，
  // 窗口补完再走网络「加载更多」；新搜索结果变少时窗口自动回首屏。
  const [shownCount, setShownCount] = useState(LIST_WINDOW_FIRST);
  const prevResultLenRef = useRef(0);
  useEffect(() => {
    // 新搜索结果变少（换词重搜）时窗口回首屏；加载更多变多时不重置。
    if (props.results.length < prevResultLenRef.current) setShownCount(LIST_WINDOW_FIRST);
    prevResultLenRef.current = props.results.length;
  }, [props.results.length]);
  const win = listWindow(props.results.length, shownCount);
  return (
    <ScrollView
      navigationTitle="搜索"
      navigationBarTitleDisplayMode="large"
      toolbar={exitToolbar(props.onExit)}
    >
      <VStack alignment="leading" spacing={20} padding={{ horizontal: 16, vertical: 12 }}>
        <VStack alignment="leading" spacing={12}>
          <HStack
            spacing={8}
            padding={{ horizontal: 16, vertical: 0 }}
            frame={{ height: 44 }}
            glassEffect={{ type: "rect", cornerRadius: 999 } as any}
          >
            <Image systemName="magnifyingglass" foregroundStyle={SECONDARY} />
            <TextField
            title="关键词"
            prompt="歌名 / 歌手"
            value={props.keyword}
            onChanged={props.setKeyword}
              onSubmit={props.onSearch}
            />
            <ClearButton show={!!props.keyword} action={() => props.setKeyword("")} />
          </HStack>
          <Picker
            title="平台"
            pickerStyle="segmented"
            value={props.platform}
            onChanged={(v: Platform | "all") => props.onPlatform(v)}
          >
            <Text tag="all">全站</Text>
            <Text tag="kw">酷我</Text>
            <Text tag="wy">网易云</Text>
            <Text tag="tx">QQ</Text>
            <Text tag="kg">酷狗</Text>
            <Text tag="mg">咪咕</Text>
          </Picker>
          <Button
            title={props.searching ? "正在搜索…" : props.platform === "all" ? "全站搜索" : `在${PLATFORM_NAMES[props.platform]}搜索`}
            systemImage="magnifyingglass"
            action={props.onSearch}
          />
        </VStack>

        {props.history.length > 0 && !props.searched ? (
          <VStack alignment="leading" spacing={12}>
            <SectionHeader title="搜索历史" />
            <ScrollView axes="horizontal" scrollIndicator="never" simultaneousGesture={vpHorizontalScrollGesture()}>
              <HStack spacing={8}>
                {props.history.map((w) => (
                  <Chip key={w} title={w} icon="clock" action={() => props.onHistoryWord(w)} />
                ))}
              </HStack>
            </ScrollView>
          </VStack>
        ) : null}

        <VStack alignment="leading" spacing={6}>
          <SectionHeader
            title={props.searched ? `搜索结果 · ${props.results.length}` : "搜索结果"}
            subtitle={props.searched ? (props.platform === "all" ? "全站 · 五个平台" : PLATFORM_NAMES[props.platform]) : "输入关键词后点搜索"}
          />
          {props.searching && props.results.length === 0 ? (
            <HStack spacing={8} padding={{ vertical: 16 }}>
              <ProgressView progressViewStyle="circular" />
              <Text foregroundStyle={SECONDARY}>正在搜索…</Text>
            </HStack>
          ) : props.error ? (
            <Text foregroundStyle={SECONDARY} padding={{ vertical: 16 }}>{props.error}</Text>
          ) : !props.searched ? (
            <Text font="footnote" foregroundStyle={SECONDARY} padding={{ vertical: 12 }}>搜到的歌点一下就能播</Text>
          ) : props.results.length === 0 ? (
            <Text foregroundStyle={SECONDARY} padding={{ vertical: 16 }}>没有搜到，换个平台或关键词试试</Text>
          ) : (
            props.results.slice(0, win.limit).map((s) => props.renderSong(s, props.results))
          )}
          {props.results.length > 0 ? (
            <Button
              title={props.searching ? "加载中…" : win.hasMore ? `显示更多（已显示 ${win.limit} / ${props.results.length}）` : "加载更多"}
              systemImage="chevron.down.circle"
              action={win.hasMore ? () => setShownCount(win.next) : props.onLoadMore}
            />
          ) : null}
        </VStack>
      </VStack>
    </ScrollView>
  );
}

function UserPlaylistDetailPage(props: {
  playlist: UserPlaylist;
  renderSong: (song: Song, list: Song[]) => any;
  onPlayAll: (list: Song[]) => void;
  onRemoveSong: (pl: UserPlaylist, song: Song) => void;
  // 删除歌单只在列表层提供（行尾删除钮+二次确认）：此前详情页里
  // 删自己，导航目的地随歌单一起消失，宿主导航栈状态不一致卡死。
  // 系统歌单（收藏歌单）：自动生成、不可删除，移除歌曲即取消收藏。
  system?: boolean;
  // 列表层状态进详情（不用 NavigationLink，避免系统展开箭头）时传入；
  // 不传则走导航栈 dismiss（平台歌单详情等旧路径）。
  onBack?: () => void;
}) {
  const pl = props.playlist;
  const [shownCount, setShownCount] = useState(LIST_WINDOW_FIRST);
  useEffect(() => { setShownCount(LIST_WINDOW_FIRST); }, [pl.id]);
  const win = listWindow(pl.songs.length, shownCount);
  return (
    <List navigationTitle={pl.name} navigationBarBackButtonHidden={true}>
      <Section>
        {props.onBack ? (
          <Button buttonStyle="borderless" accessibilityLabel="返回歌单列表" action={vpGuarded(props.onBack)}>
            <HStack alignment="center" spacing={4} frame={{ height: 44 }} contentShape="rect">
              <Image systemName="chevron.left" foregroundStyle={ACCENT} frame={{ width: 20, height: 20 }} accessibilityHidden={true} />
              <Text font="body" foregroundStyle={ACCENT}>返回</Text>
              <Spacer />
            </HStack>
          </Button>
        ) : (
          <PlaylistBackButton />
        )}
        <Text foregroundStyle={SECONDARY}>{`${pl.songs.length} 首歌曲`}</Text>
        {pl.songs.length > 0 ? (
          <Button title="播放全部" systemImage="play.fill" action={() => props.onPlayAll(pl.songs)} />
        ) : null}

      </Section>
      <Section title="歌曲">
        {pl.songs.length === 0 ? (
          <Text foregroundStyle={SECONDARY}>{props.system ? "点歌曲旁边的爱心，收藏的歌会自动收进这里" : "还没有歌曲，在歌曲右侧菜单里添加到这里"}</Text>
        ) : (
          pl.songs.slice(0, win.limit).map((s) => (
            <HStack key={songKey(s)} spacing={6}>
              {props.renderSong(s, pl.songs)}
              <Button systemImage="minus.circle" accessibilityLabel="移出歌单" frame={{ width: 44, height: 44 }} action={() => props.onRemoveSong(pl, s)} />
            </HStack>
          ))
        )}
        {win.hasMore ? (
          <Button title={`显示更多（已显示 ${win.limit} / ${pl.songs.length}）`} systemImage="chevron.down.circle" action={() => setShownCount(win.next)} />
        ) : null}
      </Section>
    </List>
  );
}

function LibraryPage(props: {
  favorites: Song[];
  history: Song[];
  playlists: UserPlaylist[];
  status: string;
  renderSong: (song: Song, list: Song[]) => any;
  onPlayAll: (list: Song[]) => void;
  onCreate: (name: string) => void;
  // 返回是否导入成功：失败时不清空输入框，用户可改链接重试，不必重新粘贴。
  onImportLink: (text: string) => Promise<boolean>;
  onRemoveSong: (pl: UserPlaylist, song: Song) => void;
  onDeletePlaylist: (pl: UserPlaylist) => void;
  // 收藏歌单里移除歌曲 = 取消收藏（收藏数据仍是唯一数据源，不另存一份）。
  onRemoveFavorite: (song: Song) => void;
  onClearHistory: () => void;
  onExit: () => void;
}) {
  const [newName, setNewName] = useState(musicDraft.libNewName);
  const [link, setLink] = useState(musicDraft.libLink);
  const [importing, setImporting] = useState(false);
  // 顶部三按钮展开的面板（新建/导入/最近播放），再点一次收起；平时只看歌单列表，
  // 输入框不常驻占屏（旧版新建/导入/收藏/历史四段平铺，歌单列表被挤在中间）。
  const [panel, setPanel] = useState("");
  // 面板值同步进 ref：宿主保留同 key 元素首次渲染的 action 闭包，闭包里的
  // panel 会停在初值，toggle 判断必须读 ref 里的最新值。
  const panelRef = useRef("");
  // 三按钮各自硬编码展开哪个面板（见 CreatePlaylistButton 等独立组件），
  // 这里不再有共用的 togglePanel(v) 传参入口，避免同构闭包串扰。
  // 收藏歌曲自动成一个收藏歌单置顶：数据直接读 favorites，收藏/取消即时同步，
  // 不落盘成普通歌单，避免两份数据不一致、备份还原也要多对一份。
  const [shownPlaylists, setShownPlaylists] = useState(LIST_WINDOW_FIRST);
  // 列表层删除歌单（不必点进去）：行尾删除钮先二次确认。pending 与
  // 删除回调都走 ref 镜像，防宿主保留旧 action 闭包删错/删旧表。
  const [pendingDeletePlaylist, setPendingDeletePlaylist] = useState<UserPlaylist | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const pendingDeleteRef = useRef<UserPlaylist | null>(null);
  const deletePlaylistRef = useRef(props.onDeletePlaylist);
  deletePlaylistRef.current = props.onDeletePlaylist;
  const favPlaylist: UserPlaylist = { id: "__favorites", name: "我喜欢的音乐", songs: props.favorites, createdAt: 0 };
  const allPlaylists = [favPlaylist, ...props.playlists];
  // 点歌单行进详情走状态切换，不用 NavigationLink：List 内 NavigationLink
  // 自带系统展开箭头且无法隐藏，用户要求删掉展开图标、点行进入保留。
  const [openPlaylistId, setOpenPlaylistId] = useState("");
  const openPlaylist = allPlaylists.find((pl) => pl.id === openPlaylistId);
  if (openPlaylist) {
    const isFavOpen = openPlaylist.id === "__favorites";
    return (
      <UserPlaylistDetailPage
        playlist={openPlaylist}
        renderSong={props.renderSong}
        onPlayAll={props.onPlayAll}
        onRemoveSong={isFavOpen ? (_pl, song) => props.onRemoveFavorite(song) : props.onRemoveSong}
        system={isFavOpen}
        onBack={() => setOpenPlaylistId("")}
      />
    );
  }
  return (
    <List
      confirmationDialog={{
        title: "删除歌单",
        isPresented: pendingDeletePlaylist !== null,
        onChanged: (v: boolean) => { if (!v) { pendingDeleteRef.current = null; setPendingDeletePlaylist(null); } },
        actions: (
          <VStack spacing={8}>
            <Text>{pendingDeletePlaylist ? `删除歌单「${pendingDeletePlaylist.name}」？歌单内 ${pendingDeletePlaylist.songs.length} 首歌的收录会被移除，歌曲本身不受影响。` : ""}</Text>
            <Button title="确认删除" buttonStyle="bordered" role="destructive" action={() => { const m = pendingDeleteRef.current; pendingDeleteRef.current = null; setPendingDeletePlaylist(null); if (m) deletePlaylistRef.current(m); }} />
            <Button title="取消" buttonStyle="bordered" action={() => { pendingDeleteRef.current = null; setPendingDeletePlaylist(null); }} />
          </VStack>
        ),
      }}
      navigationTitle="歌单"
      navigationBarTitleDisplayMode="large"
      listStyle="insetGroup"
      toolbar={exitToolbar(props.onExit)}
    >
      {props.status ? (
        <Section>
          <Text foregroundStyle={SECONDARY}>{props.status}</Text>
        </Section>
      ) : null}

      <Section>
        <HStack spacing={0}>
          <Spacer />
          <CreatePlaylistButton key="create" active={panel === "create"} panelRef={panelRef} setPanel={setPanel} />
          <Spacer />
          <ImportPlaylistButton key="import" active={panel === "import"} panelRef={panelRef} setPanel={setPanel} />
          <Spacer />
          <RecentPlayButton key="recent" active={panel === "recent"} panelRef={panelRef} setPanel={setPanel} />
          <Spacer />
        </HStack>
      </Section>

      {panel === "create" ? (
        <Section title="新建歌单">
          <HStack spacing={8}><TextField title="新歌单名" prompt="例如：通勤路上" value={newName} onChanged={(v: string) => { musicDraft.libNewName = v; setNewName(v); }} /><ClearButton show={!!newName} action={() => { musicDraft.libNewName = ""; setNewName(""); }} /></HStack>
          <Button
            title="新建歌单"
            systemImage="plus.circle"
            action={() => {
              if (newName.trim()) {
                props.onCreate(newName.trim());
                musicDraft.libNewName = ""; setNewName("");
                panelRef.current = ""; setPanel("");
              }
            }}
          />
        </Section>
      ) : null}

      {panel === "import" ? (
        <Section title="导入平台歌单">
          <Text foregroundStyle={SECONDARY}>粘贴网易云或 QQ 音乐的歌单链接（含短链/分享文案），导入为我的歌单</Text>
          <HStack spacing={8}><TextField title="歌单链接" prompt="粘贴歌单链接或分享文案" value={link} onChanged={(v: string) => { musicDraft.libLink = v; setLink(v); }} /><ClearButton show={!!link} action={() => { musicDraft.libLink = ""; setLink(""); }} /></HStack>
          <Button
            title={importing ? "导入中…" : "导入歌单"}
            systemImage="square.and.arrow.down"
            action={async () => {
              if (!link.trim() || importing) return;
              setImporting(true);
              try {
                // 只有导入成功才清空并收起；失败保留原文方便改链接重试（旧写法
                // 无条件清空，解析失败时链接直接消失，看起来像点了没生效）。
                if (await props.onImportLink(link.trim())) {
                  musicDraft.libLink = ""; setLink("");
                  panelRef.current = ""; setPanel("");
                }
              } finally {
                setImporting(false);
              }
            }}
          />
        </Section>
      ) : null}

      {panel === "recent" ? (
        <Section title={`最近播放（${props.history.length}）`}>
          {props.history.length > 0 ? (
            <Button title={confirmClearHistory ? "确认清空播放历史" : "清空播放历史"} systemImage="trash" role="destructive" action={() => { if (confirmClearHistory) { setConfirmClearHistory(false); props.onClearHistory(); } else setConfirmClearHistory(true); }} />
          ) : null}
          {props.history.length === 0 ? (
            <Text foregroundStyle={SECONDARY}>播放过的歌会出现在这里</Text>
          ) : (
            props.history.slice(0, 50).map((s) => props.renderSong(s, props.history))
          )}
        </Section>
      ) : null}

      <Section title={`我的歌单（${allPlaylists.length}）`}>
        {allPlaylists.slice(0, listWindow(allPlaylists.length, shownPlaylists).limit).map((pl) => {
          const isFavPlaylist = pl.id === "__favorites";
          const cover = pl.songs.length > 0 ? pl.songs[0].img || "" : "";
          return (
            <HStack key={pl.id} spacing={4}>
            <Button
              key={`open-${pl.id}`}
              buttonStyle="borderless"
              accessibilityLabel={`打开歌单 ${pl.name}`}
              action={vpGuarded(() => setOpenPlaylistId(pl.id))}
            >
              <HStack spacing={12} padding={{ vertical: 4 }}>
                {cover ? (
                  <Cover url={cover} size={56} />
                ) : (
                  <Image
                    systemName={isFavPlaylist ? "heart.fill" : "music.note.list"}
                    foregroundStyle="white"
                    frame={{ width: 56, height: 56 }}
                    background={isFavPlaylist ? grad("#FF5C8A", "#FF3B5C") : grad("#7C5CFF", "#5C8AFF")}
                  />
                )}
                <VStack alignment="leading" spacing={4}>
                  <Text font="callout" fontWeight="semibold" foregroundStyle={PRIMARY} lineLimit={1}>{pl.name}</Text>
                  <Text font="footnote" foregroundStyle={SECONDARY} lineLimit={1}>
                    {isFavPlaylist ? `${pl.songs.length} 首 · 收藏的歌曲都在这里` : `${pl.songs.length} 首`}
                  </Text>
                </VStack>
                <Spacer />
              </HStack>
            </Button>
            {isFavPlaylist ? null : (
              <Button
                key={`del-${pl.id}`}
                buttonStyle="borderless"
                systemImage="trash"
                accessibilityLabel={`删除歌单 ${pl.name}`}
                frame={{ width: 44, height: 44 }}
                action={vpGuarded(() => { pendingDeleteRef.current = pl; setPendingDeletePlaylist(pl); })}
              />
            )}
            </HStack>
          );
        })}
        {listWindow(allPlaylists.length, shownPlaylists).hasMore ? (
          <Button title={`显示更多歌单（已显示 ${listWindow(allPlaylists.length, shownPlaylists).limit} / ${allPlaylists.length}）`} systemImage="chevron.down.circle" action={() => setShownPlaylists(listWindow(allPlaylists.length, shownPlaylists).next)} />
        ) : null}
      </Section>
    </List>
  );
}

function ProfilePage(props: {
  sources: LxSourceMeta[];
  quality: string;
  setQuality: (q: string) => void;
  importing: boolean;
  status: string;
  onImportUrl: (url: string) => Promise<void>;
  onToggleSource: (meta: LxSourceMeta, enabled: boolean) => void;
  onDeleteSource: (meta: LxSourceMeta) => void;
  onClearHistory: () => void;
  onExportBackup?: () => void;
  exportBusy?: boolean;
  onExit: () => void;
}) {
  const [url, setUrl] = useState(musicDraft.profileUrl);
  // 音源只保留从地址导入：点「导入音源」直接展开地址输入框，不再二选一抽屉。
  // 粘贴脚本入口已删（备份还原的正文导入走 music.ts，不受影响）。
  const [importOpen, setImportOpen] = useState(false);
  const importOpenRef = useRef(false);
  // 音源卡片默认折叠只显名称+版本，点行展开作者/平台/描述/删除；展开集合走 ref
  // 防宿主旧 action 闭包读到旧集合（同歌单三按钮教训）。
  const [expandedSources, setExpandedSources] = useState<string[]>([]);
  const expandedRef = useRef<string[]>([]);
  // 删除音源必须二次确认：卡片整行点击不删除（List 行内按钮曾整卡触发误删）
  const [pendingDelete, setPendingDelete] = useState<LxSourceMeta | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  return (
    <List
      confirmationDialog={{
        title: "删除音源",
        isPresented: pendingDelete !== null,
        onChanged: (v: boolean) => { if (!v) setPendingDelete(null); },
        actions: (
          <VStack spacing={8}>
            <Text>{pendingDelete ? `删除「${pendingDelete.name}」？删除后需重新导入。` : ""}</Text>
            <Button title="确认删除" buttonStyle="bordered" role="destructive" action={() => { const m = pendingDelete; setPendingDelete(null); if (m) props.onDeleteSource(m); }} />
            <Button title="取消" buttonStyle="bordered" action={() => setPendingDelete(null)} />
          </VStack>
        ),
      }}
      navigationTitle="我的"
      navigationBarTitleDisplayMode="large"
      listStyle="insetGroup"
      toolbar={exitToolbar(props.onExit)}
    >
      <Section>
        <HStack spacing={12}>
          <Image
            systemName="music.note"
            foregroundStyle="white"
            frame={{ width: 48, height: 48 }}
            background={grad("#7C5CFF", "#FF5C8A")}
          />
          <VStack alignment="leading" spacing={4}>
            <Text font="headline" fontWeight="bold" foregroundStyle={PRIMARY}>VPlayer 音乐</Text>
            <Text font="caption" foregroundStyle={SECONDARY}>
              {`已导入 ${props.sources.length} 个音源 · 音质 ${props.quality}`}
            </Text>
          </VStack>
          <Spacer />
        </HStack>
      </Section>

      {/* 播放设置移到最上方：音质是日常最常调的，不该埋在导入区下面。 */}
      <Section title="播放设置">
        <Picker title="优先音质" pickerStyle="segmented" value={props.quality} onChanged={props.setQuality}>
          <Text tag="128k">128k</Text>
          <Text tag="320k">320k</Text>
          <Text tag="flac">FLAC</Text>
          <Text tag="flac24bit">Hi-Res</Text>
        </Picker>
        <Text font="footnote" foregroundStyle={SECONDARY}>
          音源不支持所选音质时会自动降到它支持的最高一档。多个音源按列表顺序依次尝试。
        </Text>
        <Button title={confirmClearHistory ? "确认清空播放历史" : "清空播放历史"} systemImage="trash" role="destructive" action={() => { if (confirmClearHistory) { setConfirmClearHistory(false); props.onClearHistory(); } else setConfirmClearHistory(true); }} />
        {props.onExportBackup ? <Button title="导出音乐备份" systemImage="square.and.arrow.up" disabled={!!props.exportBusy} action={props.onExportBackup} /> : null}
      </Section>

      <Section title="音源管理">
        {props.sources.length === 0 ? (
          <Text foregroundStyle={SECONDARY}>还没有导入任何音源</Text>
        ) : (
          props.sources.map((m) => {
            const expanded = expandedSources.indexOf(m.id) >= 0;
            return (
            <VStack key={m.id} alignment="leading" spacing={6}>
              <HStack spacing={8}>
                <Button key={`expand-${m.id}`} buttonStyle="borderless" accessibilityLabel={`${expanded ? "收起" : "展开"}音源 ${m.name}`} accessibilityAddTraits={expanded ? "isSelected" : undefined} action={vpGuarded(() => {
                  const cur = expandedRef.current;
                  const next = cur.indexOf(m.id) >= 0 ? cur.filter((x) => x !== m.id) : [...cur, m.id];
                  expandedRef.current = next;
                  setExpandedSources(next);
                })}>
                  <HStack spacing={6} frame={{ height: 44 }} contentShape="rect">
                    <Text font="callout" foregroundStyle={PRIMARY} lineLimit={1}>{`${m.name}${m.version ? ` v${m.version}` : ""}`}</Text>
                  </HStack>
                </Button>
                <Spacer />
                <Toggle title="" accessibilityLabel={"启用音源 "+m.name} value={m.enabled} onChanged={(v: boolean) => props.onToggleSource(m, v)} />
              </HStack>
              {expanded ? (
                <VStack alignment="leading" spacing={6}>
                  <Text font="footnote" foregroundStyle={SECONDARY}>
                    {`${m.author ? `作者 ${m.author} · ` : ""}支持 ${m.platforms.map((p) => PLATFORM_NAMES[p as Platform] || p).join(" / ") || "未知平台"}`}
                  </Text>
                  {m.description ? (
                    <Text font="footnote" foregroundStyle={SECONDARY}>{m.description}</Text>
                  ) : null}
                  <Button title="删除这个音源" systemImage="trash" buttonStyle="bordered" role="destructive" action={() => setPendingDelete(m)} />
                </VStack>
              ) : null}
            </VStack>
            );
          })
        )}
        {/* 自绘居中按钮：borderedProminent 的 title+systemImage 图标槽挤偏文字（真机不居中），
            改 borderless + 双 Spacer，图标文字整体居中；外层 HStack 双 Spacer 让按钮在行内居中。 */}
        <HStack spacing={0}>
          <Spacer />
          <Button buttonStyle="borderless" action={vpGuarded(() => { importOpenRef.current = !importOpenRef.current; setImportOpen(importOpenRef.current); })}>
            <HStack alignment="center" spacing={6} frame={{ width: 220, height: 44 }} contentShape="rect" background={{ style: ACCENT_BG, shape: { type: "rect", cornerRadius: 999 } } as any}>
              <Spacer />
              <Image systemName="square.and.arrow.down" foregroundStyle="#FFFFFF" />
              <Text font="callout" fontWeight="semibold" foregroundStyle="#FFFFFF" lineLimit={1}>导入音源</Text>
              <Spacer />
            </HStack>
          </Button>
          <Spacer />
        </HStack>
        {importOpen ? (
          <VStack alignment="leading" spacing={8}>
            <HStack spacing={8}><TextField title="脚本地址" prompt="https://…/latest.js" value={url} onChanged={(v: string) => { musicDraft.profileUrl = v; setUrl(v); }} /><ClearButton show={!!url} action={() => { musicDraft.profileUrl = ""; setUrl(""); }} /></HStack>
            <Button
              title={props.importing ? "导入中…" : "下载并导入"}
              systemImage="square.and.arrow.down"
              action={() => {
                if (url.trim()) props.onImportUrl(url.trim());
              }}
            />
            <Text font="footnote" foregroundStyle={SECONDARY}>
              填入你自己的音源脚本地址。再次导入同一地址会更新它。
            </Text>
          </VStack>
        ) : null}
        {props.status ? <Text foregroundStyle={SECONDARY}>{props.status}</Text> : null}
      </Section>

    </List>
  );
}

function PlayerPage(props: {
  current: Song | null;
  playing: boolean;
  loading: boolean;
  position: number;
  duration: number;
  mode: PlayMode;
  status: string;
  lyricLines: LyricLine[];
  queue: Song[];
  isFav: boolean;
  onToggle: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (sec: number) => void;
  onCycleMode: () => void;
  sleepMin: number;
  onCycleSleep: () => void;
  onFav: () => void;
  onSwitchSource: () => void;
  sourceName?: string;
  onPlayQueueSong: (song: Song) => void;
  onClose: () => void;
  onExit: () => void;
}) {
  const [scrub, setScrub] = useState<number | null>(null);
  const [pane, setPane] = useState(0); // 0 封面 1 歌词 2 队列
  const paneLockRef = useRef(false);
  const [queueShown, setQueueShown] = useState(LIST_WINDOW_FIRST);
  const scrubRef = useRef<number | null>(null);
  const song = props.current;
  // 队列窗口自动扩到当前曲所在档：播到第 200 首时打开队列不能只看到
  // 前 60 首且找不到当前曲高亮；只扩不缩，用户手动展开的不回退。
  const curQueueIdx = song ? props.queue.findIndex((s: Song) => songKey(s) === songKey(song)) : -1;
  useEffect(() => {
    if (curQueueIdx < 0) return;
    const need = Math.ceil((curQueueIdx + 1) / LIST_WINDOW_FIRST) * LIST_WINDOW_FIRST;
    setQueueShown((prev: number) => Math.max(prev, need));
  }, [curQueueIdx]);
  if (!song) {
    return (
      <List
      navigationTitle="正在播放"
      navigationBarTitleDisplayMode="inline"
      listStyle="plain"
      toolbar={{
        topBarLeading: (
          <Button title="关闭" systemImage="chevron.down" action={props.onClose} />
        ),
        topBarTrailing: (
          <Button title="退出" systemImage="xmark.circle.fill" action={props.onExit} />
        ),
      }}
    >
        <Section>
          <Text foregroundStyle={SECONDARY}>还没有播放歌曲，去发现或搜索页点一首歌吧</Text>
        </Section>
      </List>
    );
  }
  const dur = Math.max(props.duration || song.intervalSec || 0, 1);
  const pos = Math.min(scrub ?? props.position, dur);
  let lyricIdx = -1;
  for (let i = 0; i < props.lyricLines.length; i++) {
    if (props.lyricLines[i].time <= props.position) lyricIdx = i;
    else break;
  }
  const lyricWindow = props.lyricLines.slice(Math.max(0, lyricIdx - 3), lyricIdx + 6);
  return (
    <VStack
      navigationTitle=""
      navigationBarTitleDisplayMode="inline"
      toolbar={{
        topBarLeading: (
          <Button title="关闭" systemImage="chevron.down" action={props.onClose} />
        ),
        topBarTrailing: (
          <Button title="退出" systemImage="xmark.circle.fill" action={props.onExit} />
        ),
      }}
    >
      <VStack
        spacing={24}
        padding={{ horizontal: 24, vertical: 16 }}
        onDragGesture={{
          minDistance: 6,
          coordinateSpace: "global",
          onChanged: (d: any) => {
            const h = d?.translation?.height ?? d?.translation?.y ?? 0;
            const w = d?.translation?.width ?? d?.translation?.x ?? 0;
            if (pane !== 2 && h > 35 && h > Math.abs(w) * 1.3) props.onClose();
            else if (!paneLockRef.current && Math.abs(w) > 35 && Math.abs(w) > Math.abs(h) * 1.3) {
              paneLockRef.current = true;
              setPane((p) => (w < 0 ? (p + 1) % 3 : (p + 2) % 3));
            }
          },
          onEnded: () => {
            paneLockRef.current = false;
          },
        } as any}
      >
        <VStack spacing={6}>
          <Text font="title3" fontWeight="bold" foregroundStyle={PRIMARY} multilineTextAlignment="center" lineLimit={2}>
            {song.name}
          </Text>
          <Text font="footnote" foregroundStyle={SECONDARY} multilineTextAlignment="center" lineLimit={1}>
            {`${song.singer}${song.albumName ? ` · ${song.albumName}` : ""} · ${PLATFORM_NAMES[song.source]}`}
          </Text>
          {props.sourceName ? (
            <Text font="caption" foregroundStyle={SECONDARY} multilineTextAlignment="center" lineLimit={1}>
              {`当前音源：${props.sourceName}`}
            </Text>
          ) : null}
        </VStack>

        <VStack
          highPriorityGesture={
            pane === 2
              ? undefined
              : (DragGesture({ minDistance: 8, coordinateSpace: "global" })
              .onChanged((d: any) => {
                const h = d?.translation?.height ?? d?.translation?.y ?? 0;
                const w = d?.translation?.width ?? d?.translation?.x ?? 0;
                if (h > 35 && h > Math.abs(w) * 1.3) props.onClose();
                else if (!paneLockRef.current && Math.abs(w) > 35 && Math.abs(w) > Math.abs(h) * 1.3) {
                  paneLockRef.current = true;
                  setPane((p) => (w < 0 ? (p + 1) % 3 : (p + 2) % 3));
                }
              })
              .onEnded(() => {
                paneLockRef.current = false;
              }) as any)
          }
        >
        {pane === 2 ? (
          <VStack alignment="leading" spacing={4} frame={{ height: 316 }}>
            <Text font="subheadline" fontWeight="bold" foregroundStyle={PRIMARY}>{`播放队列（${props.queue.length}）`}</Text>
            <ScrollView frame={{ height: 272 }}>
            <VStack alignment="leading" spacing={4}>
            {props.queue.slice(0, listWindow(props.queue.length, queueShown).limit).map((s, i) => {
              const isCur = songKey(s) === songKey(song);
              return (
                <Button key={`${songKey(s)}-${i}`} accessibilityLabel={s.name} accessibilityAddTraits={isCur ? "isSelected" : undefined} action={() => props.onPlayQueueSong(s)}>
                  <HStack spacing={12} padding={{ vertical: 6 }}>
                    <Cover url={s.img} size={44} />
                    <VStack alignment="leading" spacing={4}>
                      <Text font="subheadline" fontWeight={isCur ? "bold" : "semibold"} foregroundStyle={isCur ? { light: "#D7003A", dark: "#FF6B8A" } : PRIMARY} multilineTextAlignment="leading" lineLimit={1}>
                        {s.name}
                      </Text>
                      <Text font="caption" foregroundStyle={SECONDARY} multilineTextAlignment="leading" lineLimit={1}>
                        {`${s.singer} · ${PLATFORM_NAMES[s.source]}`}
                      </Text>
                    </VStack>
                    <Spacer />
                    {isCur ? <Image systemName="speaker.wave.2.fill" foregroundStyle={{ light: "#D7003A", dark: "#FF6B8A" }} /> : null}
                    <Text font="caption" foregroundStyle={SECONDARY}>{s.interval}</Text>
                  </HStack>
                </Button>
              );
            })}
            {listWindow(props.queue.length, queueShown).hasMore ? (
              <Button title={`显示更多（已显示 ${listWindow(props.queue.length, queueShown).limit} / ${props.queue.length}）`} systemImage="chevron.down.circle" action={() => setQueueShown(listWindow(props.queue.length, queueShown).next)} />
            ) : null}
            </VStack>
            </ScrollView>
          </VStack>
        ) : (
        <Button accessibilityLabel={pane === 1 ? "显示封面" : "显示歌词"} action={() => setPane(pane === 1 ? 0 : 1)}>
          {pane === 1 ? (
            <VStack spacing={8} padding={{ horizontal: 8, vertical: 16 }} frame={{ height: 316 }}>
              {lyricWindow.length === 0 ? (
                <Text font="subheadline" foregroundStyle={SECONDARY}>暂无歌词，点这里返回封面</Text>
              ) : (
                lyricWindow.map((l, i) => {
                  const isCur = Math.max(0, lyricIdx - 3) + i === lyricIdx;
                  return (
                    <Text key={`${l.time}-${i}`} font={isCur ? 17 : 14} fontWeight={isCur ? "bold" : "regular"} foregroundStyle={isCur ? PRIMARY : SECONDARY} multilineTextAlignment="center">
                      {l.text || "♪"}
                    </Text>
                  );
                })
              )}
            </VStack>
          ) : (
            <BigDisc url={song.img} playing={props.playing} />
          )}
        </Button>

        )}
        </VStack>

        <Spacer />
        <Text font="footnote" foregroundStyle={SECONDARY} multilineTextAlignment="center">
          {props.status || (props.loading ? "解析播放地址中…" : props.playing ? "正在播放" : "已暂停")}
        </Text>

        <HStack spacing={24}>
          <Button accessibilityLabel={(props.isFav ? "取消收藏 " : "收藏 ") + song.name} accessibilityAddTraits={props.isFav ? "isSelected" : undefined} action={props.onFav}>
            <Image systemName={props.isFav ? "heart.fill" : "heart"} foregroundStyle={props.isFav ? "#FF3B5C" : SECONDARY} frame={{ width: 44, height: 44 }} />
          </Button>
          <Button accessibilityLabel="歌词" accessibilityAddTraits={pane === 1 ? "isSelected" : undefined} action={() => setPane(1)}>
            <Image systemName="text.bubble" foregroundStyle={pane === 1 ? "#FF3B5C" : SECONDARY} frame={{ width: 44, height: 44 }} />
          </Button>
          <Button accessibilityLabel="切换音源" action={props.onSwitchSource}>
            <Image systemName="arrow.triangle.2.circlepath" foregroundStyle={SECONDARY} frame={{ width: 44, height: 44 }} />
          </Button>
          <Button accessibilityLabel="定时关闭" accessibilityValue={props.sleepMin ? String(props.sleepMin) + "分钟" : "关"} action={props.onCycleSleep}>
            <Image systemName="moon.zzz" foregroundStyle={props.sleepMin ? "#FF3B5C" : SECONDARY} frame={{ width: 44, height: 44 }} />
          </Button>
        </HStack>

        <VStack spacing={2}>
          <Slider
            accessibilityLabel="播放进度"
            accessibilityValue={fmtInterval(pos) + " / " + fmtInterval(dur)}
            min={0}
            max={dur}
            step={1}
            value={pos}
            tint="#FF3B5C"
            onChanged={(v: number) => {
              // 拖动连续触发：整数秒判等后再 set，避免整页（含队列/歌词）连发重渲染。
              const sec = Math.round(v);
              scrubRef.current = sec;
              setScrub((cur) => (cur === sec ? cur : sec));
            }}
            onEditingChanged={(editing: boolean) => {
              if (!editing && scrubRef.current != null) {
                props.onSeek(scrubRef.current);
                scrubRef.current = null;
                setScrub(null);
              }
            }}
          />
          <HStack>
            <Text font="caption2" foregroundStyle={SECONDARY}>{fmtInterval(pos)}</Text>
            <Spacer />
            <Text font="caption2" foregroundStyle={SECONDARY}>{fmtInterval(dur)}</Text>
          </HStack>
        </VStack>

        <HStack spacing={16}>
          <Button accessibilityLabel="播放模式" accessibilityValue={MODE_LABEL[props.mode]} action={props.onCycleMode}>
            <Image systemName={MODE_ICON[props.mode]} foregroundStyle={SECONDARY} frame={{ width: 44, height: 44 }} />
          </Button>
          <Button accessibilityLabel="上一首" action={props.onPrev}>
            <Image systemName="backward.end.fill" foregroundStyle={PRIMARY} frame={{ width: 44, height: 44 }} />
          </Button>
          <Button accessibilityLabel={props.loading ? "加载中" : props.playing ? "暂停" : "播放"} action={props.onToggle}>
            <Image
              systemName={props.loading ? "hourglass" : props.playing ? "pause.fill" : "play.fill"}
              foregroundStyle="white"
              frame={{ width: 68, height: 68 }}
              background={{ style: "#FF3B5C", shape: { type: "rect", cornerRadius: 999 } } as any}
            />
          </Button>
          <Button accessibilityLabel="下一首" action={props.onNext}>
            <Image systemName="forward.end.fill" foregroundStyle={PRIMARY} frame={{ width: 44, height: 44 }} />
          </Button>
          <Button accessibilityLabel="播放队列" accessibilityAddTraits={pane === 2 ? "isSelected" : undefined} action={() => setPane(pane === 2 ? 0 : 2)}>
            <Image systemName="list.bullet" foregroundStyle={SECONDARY} frame={{ width: 44, height: 44 }} />
          </Button>
        </HStack>

        <Spacer minLength={10} />
      </VStack>
    </VStack>
  );
}

function updateNowPlaying(song: Song | null, playing: boolean, pos: number, dur: number) {
  try {
    if (!song) {
      MediaPlayer.nowPlayingInfo = null;
      return;
    }
    MediaPlayer.nowPlayingInfo = {
      title: song.name,
      artist: song.singer,
      albumTitle: song.albumName,
      playbackRate: playing ? 1 : 0,
      elapsedPlaybackTime: pos,
      playbackDuration: dur || song.intervalSec || 0,
      mediaType: "audio",
      isLiveStream: false,
    };
  } catch {}
}

// 保活单所有权：音乐不再自维护 BackgroundKeeper，持有/释放委托根层
// 同一套状态与串行队列（与搜索/网盘长任务同账），避免双所有权互掐
// 停保活、改音频会话。被拒 30 天冷却由根层统一判读。本地只记持有
// 标志防重复申请/释放，启停串行防播放/暂停连发乱序。
const musicKeeperHooks: { start: () => Promise<void>; stop: () => Promise<void> } = {
  start: async () => {},
  stop: async () => {},
};
let musicKeeperHeld = false;
let musicKeeperChain: Promise<void> = Promise.resolve();
function keepAlive(on: boolean): Promise<void> {
  musicKeeperChain = musicKeeperChain.then(async () => {
    if (on && !musicKeeperHeld) {
      musicKeeperHeld = true;
      try { await musicKeeperHooks.start(); } catch {}
    } else if (!on && musicKeeperHeld) {
      musicKeeperHeld = false;
      try { await musicKeeperHooks.stop(); } catch {}
    }
  }, async () => {});
  return musicKeeperChain;
}

// 「返回」是统一底部栏第一项，点击直接 onBack（不再用系统 Tab 守门轮询）。
export function MusicView(props: { diag?: (text: string) => void; toolbar?: any; onBack?: () => void; pauseSignal?: number; resumeSignal?: number; playerSignal?: number; stopSignal?: number; active?: boolean; sourcesSignal?: number; onPlaybackState?: (st: { title: string; img: string; playing: boolean; auto?: boolean } | null) => void; onExportBackup?: () => void; exportBusy?: boolean; onClaimPlayback?: (auto: boolean) => boolean; keeperStart?: () => Promise<void>; keeperStop?: () => Promise<void> }) {
  if (props.keeperStart) musicKeeperHooks.start = props.keeperStart;
  if (props.keeperStop) musicKeeperHooks.stop = props.keeperStop;
  const [page, setPage] = useState("discover");
  useEffect(() => {
    // 同上下文重开时上次退出可能没走完 keepAlive(false)，本地持有标志
    // 不复位会挡掉本次保活申请、根层永不持有。
    musicKeeperHeld = false;
    try {
      props?.diag?.("音乐 tab 已启动");
    } catch {}
  }, []);
  // 主界面触发视频/直播等其他音频时暂停音乐；切回抽屉可续播（视图常驻不卸载）
  // 暂停信号同时作废正在进行的解析：序号递增让迟到结果丢弃，且必须无条件
  // 收尾 loading/playing/status——旧写法只在已有播放器与当前曲时收尾，
  // 首曲解析中（播放器还没建）被打断会永远停在「解析中」，状态文案还
  // 停在「正在播放」与实际暂停不一致。已装载的歌保留 loadedKey，切回
  // 点播放可直接续播；解析中的歌 loadedKey 本就是空，点播放重新解析。
  const pauseSignalRef = useRef(0);
  useEffect(() => {
    const sig = props.pauseSignal || 0;
    if (!sig || sig === pauseSignalRef.current) return;
    pauseSignalRef.current = sig;
    interruptedResumeRef.current = false;
    playSeqRef.current += 1;
    const wasLoading = loadingRef.current;
    const player = playerRef.current;
    if (player) {
      try { player.pause(); } catch {}
    }
    // 尝试中已 setSource 但未确认可播的源一并脱钩：计时器不再把它的
    // 进度/状态同步到当前曲（见 playerSongKeyRef 口径）。
    if (wasLoading) playerSongKeyRef.current = "";
    loadingRef.current = false;
    playingRef.current = false;
    setLoading(false);
    setPlaying(false);
    keepAlive(false);
    const song = currentRef.current;
    if (song) {
      setStatus(wasLoading ? "已暂停：解析已取消，点播放重新解析" : "已暂停");
      updateNowPlaying(song, false, positionRef.current || 0, durationRef.current || song.intervalSec || 0);
    }
    try { props?.diag?.(wasLoading ? "音乐解析已作废并暂停（小唱片单击/其他模块起播）" : "音乐已暂停（小唱片单击/其他模块起播）"); } catch {}
  }, [props.pauseSignal]);
  // 音乐抽屉是否在前台：切回主 tab 后视图常驻 1x1 隐藏，但内部计时每秒 setPosition
  // 会让整棵音乐树（发现/搜索/歌单列表）每秒重渲染，与全源搜索结果叠加就是
  // 「搜索结束卡顿感还残存」的主因。后台时冻结 UI 更新，只更新 ref 与播放状态同步。
  const activeRef = useRef(true);
  activeRef.current = props.active !== false;
  // 点主 tab 进入音乐显示第一个内容子 tab「发现」，不恢复上次子 tab。
  useEffect(() => {
    if (props.active !== false) setPage("discover");
  }, [props.active]);
  // 小唱片手动续播走 resumeSignal（清自动标记、照常互斥赢）。音乐
  // 被其他模块暂停后不再自动续播，只能手动恢复；仅外部音频占用
  // 退出走自动恢复（置自动标记、撞上其他模块在播让行）。
  // play 前同步 claim（组合根仲裁）：手动起播独占暂停其余三路；
  // 中断恢复其他模块在播时让行。无 claim 钩子时放行（独立形态）。
  function claimMusic(auto: boolean): boolean {
    try { return props.onClaimPlayback ? props.onClaimPlayback(auto) : true; } catch { return true; }
  }
  function doResumeMusic() {
    const song = currentRef.current;
    if (!song || playingRef.current) return;
    autoResumedRef.current = false;
    interruptedResumeRef.current = false;
    const player = playerRef.current;
    if (!player || loadedKeyRef.current !== songKey(song)) {
      playSong(song, queueRef.current);
      try { props?.diag?.("小唱片点击续播：重新解析播放"); } catch {}
      return;
    }
    // 续播等待期间若被跨模块暂停信号作废（序号已递增），迟到的续播
    // 不得把歌又拉起来与视频/直播叠音。
    const seq = playSeqRef.current;
    // 模块级占位先行：同步 claim 再等音频会话，等待期其他模块起播
    // 会递增 seq 作废本次续播。保活不阻塞起播（此前 await keepAlive
    // 排在保活队列后，申请挂住时音乐迟迟不播、迟到又叠音）。
    if (!claimMusic(false)) {
      try { props?.diag?.("音乐续播让行（其他模块在播）"); } catch {}
      return;
    }
    ensureAudioSession().then(async () => {
      if (playSeqRef.current !== seq || loadedKeyRef.current !== songKey(song)) return;
      if (!claimMusic(false)) {
        try { props?.diag?.("音乐续播让行（其他模块在播）"); } catch {}
        return;
      }
      try { player.play(); } catch {}
      void keepAlive(true);
      playingRef.current = true;
      setPlaying(true);
      setStatus("正在播放");
      updateNowPlaying(song, true, player.currentTime || 0, player.duration || durationRef.current);
      try { props?.diag?.("小唱片点击续播：已继续播放"); } catch {}
    });
  }
  const resumeSignalRef = useRef(0);
  useEffect(() => {
    const sig = props.resumeSignal || 0;
    if (!sig || sig === resumeSignalRef.current) return;
    resumeSignalRef.current = sig;
    doResumeMusic();
  }, [props.resumeSignal]);
  const dismiss = Navigation.useDismiss();
  const [showPlayer, setShowPlayer] = useState(false);
  // 双击主界面小唱片：直达正在播放的大唱片播放器页（单击暂停/播放）。
  const playerSignalRef = useRef(0);
  useEffect(() => {
    const sig = props.playerSignal || 0;
    if (!sig || sig === playerSignalRef.current) return;
    playerSignalRef.current = sig;
    if (!currentRef.current) return;
    setShowPlayer(true);
    try { props?.diag?.("小唱片双击：进入大唱片播放器页"); } catch {}
  }, [props.playerSignal]);
  const exitApp = () => {
    setShowPlayer(false);
    try { props?.diag?.("音乐抽屉返回主界面"); } catch {}
    setPage("discover");
    try { props.onBack?.(); } catch {}
  };
  const [sources, setSources] = useState<LxSourceMeta[]>(() => loadMetas());
  const [quality, setQualityState] = useState<string>(() => storeGet("vpMusic_quality", "320k"));
  const [favorites, setFavorites] = useState<Song[]>(() => storeGet("vpMusic_favorites", []));
  const [history, setHistory] = useState<Song[]>(() => storeGet("vpMusic_history", []));
  const [playlists, setPlaylists] = useState<UserPlaylist[]>(() => storeGet("vpMusic_playlists", []));
  const [status, setStatus] = useState("");
  const [importing, setImporting] = useState(false);

  const [keyword, setKeyword] = useState("");
  const [platform, setPlatform] = useState<Platform | "all">("all");
  const [results, setResults] = useState<Song[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searched, setSearched] = useState(false);
  const [searchPage, setSearchPage] = useState(1);
  const [searchHistory, setSearchHistory] = useState<string[]>(() =>
    storeGet("vpMusic_search_history", [])
  );

  const [current, setCurrent] = useState<Song | null>(null);
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(false);
  useEffect(() => { playingRef.current = playing; }, [playing]);
  const [loading, setLoading] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [mode, setMode] = useState<PlayMode>(() => storeGet("vpMusic_play_mode", "sequence"));
  const [lyricLines, setLyricLines] = useState<LyricLine[]>([]);
  const [queue, setQueue] = useState<Song[]>([]);

  const playerRef = useRef<any>(null);
  const queueRef = useRef<Song[]>([]);
  const indexRef = useRef(0);
  const modeRef = useRef<PlayMode>(mode);
  const failStreakRef = useRef(0);
  const [sleepMin, setSleepMin] = useState(0);
  const currentRef = useRef<Song | null>(null);
  const loadingRef = useRef(false);
  const loadedKeyRef = useRef("");
  // 播放器里当前装着哪首歌的源（setSource 成功才写入）：与 loadedKeyRef
  // （已确认可播）分开。切歌解析期播放器里还是旧歌的源，计时器若照单
  // 同步，会把旧歌进度/时长/playing 写到新歌上；只同步装源与当前曲一致时。
  const playerSongKeyRef = useRef("");
  const playSeqRef = useRef(0);
  // 其他软件占用音频时是否自动恢复：中断前在播/解析才置真，用户手动
  // 暂停/切歌/跨模块暂停/退出音乐清掉，占用退出不擅自播。
  const interruptedResumeRef = useRef(false);
  // 本次起播是否音频占用退出的自动恢复：随 onPlaybackState 上抛 auto，
  // 组合根据此让行——自动恢复不许反手暂停其他模块正在播的视频。
  // 手动点播/切歌清掉，手动起播照常互斥赢。
  const autoResumedRef = useRef(false);
  const audioWatchCancelRef = useRef<null | (() => void)>(null);
  const positionRef = useRef(0);
  const durationRef = useRef(0);
  const sourcesRef = useRef(sources);
  const qualityRef = useRef(quality);
  const actionsRef = useRef<any>({});
  const searchSeqRef = useRef(0);
  const lastNpSecRef = useRef(-1);
  sourcesRef.current = sources;
  // 一键还原在主界面写入音乐源后发信号：本视图常驻挂载不卸载，
  // 音源列表只在首次挂载时读过，不重读就还原后不显示、重启脚本才出来。
  // 只刷新列表不动播放器/队列，正在播的歌不受影响。
  const sourcesSignalRef = useRef(0);
  useEffect(() => {
    const sig = props.sourcesSignal || 0;
    if (!sig || sig === sourcesSignalRef.current) return;
    sourcesSignalRef.current = sig;
    const metas = loadMetas();
    setSources(metas);
    // 一键还原同时写入音乐收藏/歌单/历史/偏好，常驻视图一并重读免重启。
    setFavorites(storeGet("vpMusic_favorites", []));
    setHistory(storeGet("vpMusic_history", []));
    setPlaylists(storeGet("vpMusic_playlists", []));
    setSearchHistory(storeGet("vpMusic_search_history", []));
    setQualityState(storeGet("vpMusic_quality", "320k"));
    setMode(storeGet("vpMusic_play_mode", "sequence"));
    try { props?.diag?.("还原后音乐源列表已刷新（" + String(metas.length) + " 个）"); } catch {}
  }, [props.sourcesSignal]);
  qualityRef.current = quality;
  modeRef.current = mode;

  const persistFavorites = (v: Song[]) => {
    setFavorites(v);
    storeSet("vpMusic_favorites", v);
  };
  const persistHistory = (v: Song[]) => {
    setHistory(v);
    storeSet("vpMusic_history", v);
  };
  const persistPlaylists = (v: UserPlaylist[]) => {
    setPlaylists(v);
    storeSet("vpMusic_playlists", v);
  };
  const setQuality = (q: string) => {
    setQualityState(q);
    storeSet("vpMusic_quality", q);
  };

  // 收藏 Set 缓存：每行 isFav 此前线性扫收藏表并反复拼 songKey，
  // 播放时每秒重渲染 60 行 × 收藏数。按 favorites 引用缓存 Set。
  const favSetRef = useRef<{ list: Song[]; set: Set<string> } | null>(null);
  if (!favSetRef.current || favSetRef.current.list !== favorites) {
    favSetRef.current = { list: favorites, set: new Set(favorites.map((f) => songKey(f))) };
  }
  const isFav = (s: Song) => favSetRef.current!.set.has(songKey(s));
  const toggleFav = (s: Song) => {
    if (isFav(s)) {
      persistFavorites(favorites.filter((f) => songKey(f) !== songKey(s)));
      setStatus(`已取消收藏《${s.name}》`);
    } else {
      persistFavorites([s, ...favorites]);
      setStatus(`已收藏《${s.name}》`);
    }
  };

  function ensurePlayer() {
    if (!playerRef.current) playerRef.current = new AVPlayer();
    return playerRef.current;
  }
  function ensureAudioSession(): Promise<void> {
    // 主媒体独占 playback（不用 mixWithOthers）：带混音时其他软件只会
    // 混音不发中断，自动暂停/恢复无从触发。不缓存：保活静音视频可能
    // 已把类别切成 mixWithOthers，每次起播/续播都切回独占。
    return activateVpAudioSession();
  }

  // 当前歌曲实际使用的音源 id（空=平台直链/未定）：按 id 跟踪而非 enabled 序号，
  // 启用/停用音源会让序号错位，切源就会切到错误目标、看起来像没生效
  const sourceIdRef = useRef("");
  const [sourceName, setSourceName] = useState("");
  // opts：手动切源时指定起始音源、保留播放进度、带上切换前/目标音源名做明确反馈
  async function playSong(song: Song, list: Song[], opts?: { startSourceId?: string; resumeAt?: number; switchFrom?: string; targetName?: string; auto?: boolean }) {
    interruptedResumeRef.current = false;
    // 自动标记只认本次起播性质：手动点播/切歌/切源清掉照常互斥赢，
    // 中断恢复重解析置上让行。此前标记粘住不清，手动续播
    // 被组合根当自动恢复让行，暂停再播放互斥失效。
    autoResumedRef.current = !!opts?.auto;
    // 模块级占位：点歌即 claim，解析期其他模块已被暂停；中断自动
    // 恢复撞上其他模块占位直接让行不解析。解析完成
    // 待起播时下方再 claim 一次复核（等待期可能被手动起播顶掉，
    // 那时 seq 已被暂停信号作废，这里是双保险）。
    if (!claimMusic(!!opts?.auto)) {
      setStatus("已暂停：其他内容正在播放，点播放继续");
      try { props?.diag?.("音乐自动起播让行（其他模块占位）：" + song.name); } catch {}
      return;
    }
    const seq = ++playSeqRef.current;
    const q = list && list.length ? list : [song];
    let idx = q.findIndex((s) => songKey(s) === songKey(song));
    if (idx < 0) idx = 0;
    queueRef.current = q;
    indexRef.current = idx;
    currentRef.current = song;
    setQueue(q);
    setCurrent(song);
    // 手动切源保留进度续播，不从头来（从头重播会被误认成没切源）
    const resumeAt = Math.max(0, Number(opts?.resumeAt) || 0);
    setPosition(resumeAt);
    positionRef.current = resumeAt;
    setDuration(song.intervalSec || 0);
    durationRef.current = song.intervalSec || 0;
    setLyricLines([]);
    loadingRef.current = true;
    setLoading(true);
    playingRef.current = false;
    setPlaying(false);
    loadedKeyRef.current = "";
    // 切歌/切源先停旧歌再解析：旧写法解析期旧歌继续出声、界面却显示
    // 解析中，全部音源失败后旧歌还在播而状态写「放不出来」，声音与
    // 状态对不上。先暂停并脱钩旧源、清掉旧音源名，失败即静默停在
    // 明确的失败状态，成功才由新源出声；自动下一源/下一首仍走下面
    // 原有轮换逻辑。手动切源的 from/目标名已在调用前捕获，不受影响。
    const oldPlayer = playerRef.current;
    if (oldPlayer) {
      try { oldPlayer.pause(); } catch {}
    }
    playerSongKeyRef.current = "";
    sourceIdRef.current = "";
    setSourceName("");
    setStatus(opts?.switchFrom ? `正在切换音源：「${opts.switchFrom}」→「${opts.targetName || "下一个音源"}」，重新解析《${song.name}》…` : `正在解析《${song.name}》的播放地址…`);
    updateNowPlaying(song, false, 0, song.intervalSec || 0);
    // 只记播放历史，绝不自动加入收藏（收藏只由爱心按钮手动触发）
    setHistory((prev) => {
      const next = [song, ...prev.filter((s) => songKey(s) !== songKey(song))].slice(0, 100);
      storeSet("vpMusic_history", next);
      return next;
    });
    let sourceLyric = false;
    fetchLyric(song)
      .then((lines) => {
        if (playSeqRef.current === seq && lines.length && !sourceLyric) setLyricLines(lines);
      })
      .catch(() => {});
    const enabled = sourcesRef.current.filter((m) => m.enabled);
    // 尝试顺序：从指定音源起轮换全部启用音源，最后平台直链兜底；
    // 目标音源失败会轮换到其它音源（含切回原音源），结果在状态/diag 里明说，不静默
    const order: number[] = [];
    const found = opts?.startSourceId ? enabled.findIndex((m) => m.id === opts.startSourceId) : -1;
    const first = found >= 0 ? found : 0;
    for (let i = 0; i < enabled.length; i++) order.push((first + i) % enabled.length);
    order.push(-1);
    let log = "";
    for (const attempt of order) {
      if (playSeqRef.current !== seq) return;
      let url: string | null = null;
      let via = "";
      if (attempt >= 0) {
        const r = await resolveViaSources([enabled[attempt]], song, qualityRef.current, (m: string) => (log = m));
        if (playSeqRef.current !== seq) return;
        if (r) {
          url = r.url;
          via = r.sourceName;
          if (r.lyric) {
            const lines = parseLrc(r.lyric);
            if (lines.length) { sourceLyric = true; setLyricLines(lines); }
          }
        }
      } else {
        url = await directUrl(song, qualityRef.current);
        if (playSeqRef.current !== seq) return;
        if (url) via = "平台直链兜底";
      }
      if (!url) {
        // 单个音源没给地址也明说并自动轮换下一个，不静默干等到全部失败。
        if (attempt >= 0) setStatus(`音源「${enabled[attempt].name}」没有返回可用地址，自动切换下一个音源…`);
        continue;
      }
      await ensureAudioSession();
      if (playSeqRef.current !== seq) return;
      // 解析完成待起播：play 前同步 claim。自动起播撞上其他模块
      // 在播让行（不装源不出声）；手动点播独占暂停其余三路。
      if (!claimMusic(!!opts?.auto)) {
        loadingRef.current = false;
        setLoading(false);
        setStatus("已暂停：其他内容正在播放，点播放继续");
        try { props?.diag?.("音乐自动起播让行（其他模块在播）：" + song.name); } catch {}
        return;
      }
      const player = ensurePlayer();
      // 异常判定：时长明显太短（试听片段）、缓冲超时、播放错误 -> 自动切下一个音源
      const outcome = await new Promise<string>((resolve) => {
        let done = false;
        const finish = (v: string) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
        const timer = setTimeout(() => {
          const pos = Number(player.currentTime) || 0;
          if (pos <= 0.5 && player.timeControlStatus !== "playing") finish("buffer-timeout");
          else finish("ok");
        }, 15000);
        player.onReadyToPlay = () => {
          if (playSeqRef.current !== seq) { finish("stale"); return; }
          const dur = Number(player.duration) || 0;
          const expect = Number(song.intervalSec) || 0;
          if (expect > 60 && dur > 0 && dur < expect * 0.5) { finish("too-short"); return; }
          if (resumeAt > 0 && (!dur || resumeAt < dur - 2)) { try { player.currentTime = resumeAt; } catch {} }
          player.play();
          playingRef.current = true;
          setPlaying(true);
          loadingRef.current = false;
          setLoading(false);
          updateNowPlaying(song, true, player.currentTime || 0, dur || expect);
          finish("ok");
        };
        player.onEnded = () => { if (playSeqRef.current === seq) actionsRef.current.next?.(true); };
        player.onError = (message: string) => { log = message || log; finish("error"); };
        // 装源成功才认领播放器：计时器此后同步的进度/状态属于这首歌；
        // 装源失败播放器里仍是已暂停的旧源，脱钩不认领。
        if (!player.setSource(url)) { playerSongKeyRef.current = ""; finish("error"); return; }
        playerSongKeyRef.current = songKey(song);
        player.play();
      });
      if (playSeqRef.current !== seq || outcome === "stale") return;
      if (outcome === "ok") {
        sourceIdRef.current = attempt >= 0 ? enabled[attempt].id : "";
        setSourceName(via);
        loadedKeyRef.current = songKey(song);
        failStreakRef.current = 0;
        await keepAlive(true);
        // keepAlive 等待期间可能被跨模块暂停作废或已切到下一首：
        // 迟到的成功收尾不得把 playing/status 写回旧歌（暂停方/新歌
        // 已接管状态）；已装载的源保留 loadedKey，点播放可直接续播。
        if (playSeqRef.current !== seq) return;
        playingRef.current = true;
        setPlaying(true);
        loadingRef.current = false;
        setLoading(false);
        if (opts?.switchFrom && opts.targetName && via === opts.targetName) {
          setStatus(`已切换到音源「${via}」，正在播放`);
          try { props?.diag?.(`音乐手动切源成功：「${opts.switchFrom}」→「${via}」`); } catch {}
        } else if (opts?.switchFrom && opts.targetName) {
          setStatus(`音源「${opts.targetName}」不可用，已改用「${via}」播放`);
          try { props?.diag?.(`音乐手动切源：目标「${opts.targetName}」不可用，实际改用「${via}」（原「${opts.switchFrom}」）`); } catch {}
        } else {
          setStatus(`正在播放 · 地址来自 ${via}`);
        }
        updateNowPlaying(song, true, 0, song.intervalSec || 0);
        return;
      }
      try { props?.diag?.(`音乐音源异常（${via}：${outcome}），自动切换下一个音源`); } catch {}
      setStatus(`音源「${via}」异常（${outcome === "too-short" ? "时长明显太短" : outcome === "buffer-timeout" ? "缓冲超时" : "播放失败"}），自动切换下一个音源…`);
      try { player.pause(); } catch {}
      // 本源已判异常：停声并脱钩，playing 落回 false（loading 保持，
      // 还在自动轮换下一个音源），不让失败源的进度继续同步到界面。
      playerSongKeyRef.current = "";
      playingRef.current = false;
      setPlaying(false);
    }
    loadingRef.current = false;
    setLoading(false);
    playingRef.current = false;
    setPlaying(false);
    // 全部音源失败：明确停声收尾——播放器暂停、脱钩旧源、清音源名、
    // 关保活、锁屏状态落 paused，不留「界面说放不出来、旧歌还在播」。
    // 之后是否自动跳下一首仍按下面原有 failStreak 逻辑。
    const failedPlayer = playerRef.current;
    if (failedPlayer) {
      try { failedPlayer.pause(); } catch {}
    }
    playerSongKeyRef.current = "";
    loadedKeyRef.current = "";
    sourceIdRef.current = "";
    setSourceName("");
    keepAlive(false);
    updateNowPlaying(song, false, positionRef.current || 0, durationRef.current || song.intervalSec || 0);
    try { props?.diag?.(enabled.length ? `音乐播放失败：全部音源不可用《${song.name}》` : "音乐播放失败：没有启用音源"); } catch {}
    failStreakRef.current += 1;
    if (enabled.length && q.length > 1 && failStreakRef.current < Math.min(q.length, 5)) {
      setStatus(`《${song.name}》放不出来，自动跳下一首…`);
      setTimeout(() => { if (playSeqRef.current === seq) actionsRef.current.next?.(false); }, 1200);
    } else {
      setStatus(enabled.length
        ? `放不出来：${log || "全部音源都没有返回可用地址"}。换个平台搜同一首歌试试。`
        : "没有可用音源：先到「我的 → 音源管理」导入音源脚本，再回来播放。");
    }
  }
  // 手动切换音源：从当前音源（按 id 定位）的下一个开始重新解析同一首歌，保留进度；
  // 点击立刻给状态+diag 反馈（当前→目标），只有一个启用音源时明说并只刷新地址
  function switchSource() {
    const song = currentRef.current;
    if (!song) { setStatus("还没有播放歌曲，先点一首歌再切源"); return; }
    // 解析途中当前音源尚未定下（sourceId 已清），此时切源只能按错位
    // 序号重开一轮解析、反馈的当前音源也是错的；明说等解析完成再切，
    // 解析失败会自动轮换下一源/下一首，不需要靠连点切源脱困。
    if (loadingRef.current) { setStatus("正在解析播放地址，解析完成后再切源"); return; }
    const enabled = sourcesRef.current.filter((m) => m.enabled);
    if (!enabled.length) { setStatus("没有可用音源，先导入音源脚本"); try { props?.diag?.("音乐手动切源：没有启用音源"); } catch {} return; }
    const curIdx = enabled.findIndex((m) => m.id === sourceIdRef.current);
    const fromName = curIdx >= 0 ? enabled[curIdx].name : (sourceName || "平台直链兜底");
    const target = enabled[(curIdx + 1) % enabled.length];
    // 只有已装载确认可播时播放器进度才是这首歌的；失败/未装载时播放器
    // 里可能是旧歌进度，改用界面进度 ref，避免切源跳到旧歌位置续播。
    const resumeAt = Math.max(0, Number(loadedKeyRef.current === songKey(song) ? playerRef.current?.currentTime : 0) || positionRef.current || 0);
    if (enabled.length === 1) {
      setStatus(`只有一个启用音源「${target.name}」，无可切换，已重新解析播放地址…`);
      try { props?.diag?.(`音乐手动切源：只有一个启用音源「${target.name}」，重新解析地址`); } catch {}
    } else {
      setStatus(`正在切换音源：「${fromName}」→「${target.name}」…`);
      try { props?.diag?.(`音乐手动切源：「${fromName}」→「${target.name}」，保留进度 ${Math.round(resumeAt)} 秒重解析`); } catch {}
    }
    playSong(song, queueRef.current.length ? queueRef.current : [song], { startSourceId: target.id, resumeAt, switchFrom: fromName, targetName: target.name });
  }

  function playAll(list: Song[]) {
    if (list.length) {
      playSong(list[0], list);
      setShowPlayer(true);
    }
  }

  function togglePlay() {
    interruptedResumeRef.current = false;
    autoResumedRef.current = false;
    const song = currentRef.current;
    if (!song) return;
    const player = playerRef.current;
    if (!player || loadedKeyRef.current !== songKey(song)) {
      playSong(song, queueRef.current);
      return;
    }
    if (playing) {
      player.pause();
      playingRef.current = false;
      setPlaying(false);
      setStatus("已暂停");
      keepAlive(false);
      updateNowPlaying(song, false, player.currentTime || 0, player.duration || durationRef.current);
    } else {
      // 续播等待期间若被跨模块暂停信号作废（序号已递增）或已切歌，
      // 迟到的续播不得把旧歌又拉起来。
      const seq = playSeqRef.current;
      // 同 doResumeMusic 口径：play 前先同步 claim 占位暂停其他模块，
      // 会话就绪后再 claim 复核；此前只在异步回调里 claim，等待期
      // 其他模块照常播、迟到 claim 还可能与新起播打架。
      claimMusic(false);
      ensureAudioSession().then(async () => {
        if (playSeqRef.current !== seq || loadedKeyRef.current !== songKey(song)) return;
        claimMusic(false);
        player.play();
        void keepAlive(true);
        playingRef.current = true;
        setPlaying(true);
        setStatus("正在播放");
        updateNowPlaying(song, true, player.currentTime || 0, player.duration || durationRef.current);
      });
    }
  }

  function next(auto = false) {
    const q = queueRef.current;
    if (!q.length) return;
    if (auto && modeRef.current === "single") {
      const player = playerRef.current;
      if (player) {
        if (!claimMusic(true)) return;
        player.currentTime = 0;
        player.play();
        setPlaying(true);
        setPosition(0);
        positionRef.current = 0;
      }
      return;
    }
    let idx = indexRef.current;
    if (modeRef.current === "random" && q.length > 1) {
      do {
        idx = Math.floor(Math.random() * q.length);
      } while (idx === indexRef.current);
    } else {
      idx = (idx + 1) % q.length;
    }
    playSong(q[idx], q, { auto });
  }

  function prev() {
    const q = queueRef.current;
    if (!q.length) return;
    const player = playerRef.current;
    if (player && positionRef.current > 3 && loadedKeyRef.current === songKey(q[indexRef.current])) {
      player.currentTime = 0;
      setPosition(0);
      positionRef.current = 0;
      return;
    }
    const idx = (indexRef.current - 1 + q.length) % q.length;
    playSong(q[idx], q);
  }

  function seek(sec: number) {
    const player = playerRef.current;
    const song = currentRef.current;
    if (!player || !song || loadedKeyRef.current !== songKey(song)) return;
    player.currentTime = sec;
    setPosition(sec);
    positionRef.current = sec;
    updateNowPlaying(song, playing, sec, durationRef.current);
  }

  function cycleMode() {
    const order: PlayMode[] = ["sequence", "random", "single"];
    const m = order[(order.indexOf(modeRef.current) + 1) % order.length];
    setMode(m);
    modeRef.current = m;
    storeSet("vpMusic_play_mode", m);
    setStatus(MODE_LABEL[m]);
  }

  useEffect(() => {
    if (!sleepMin) return;
    const t = setTimeout(() => {
      interruptedResumeRef.current = false;
      // 与跨模块暂停信号同口径作废解析：切歌解析途中定时到，只暂停
      // 播放器的话解析完成还会自己播起来，与「已暂停」状态不一致。
      playSeqRef.current += 1;
      const wasLoading = loadingRef.current;
      const player = playerRef.current;
      if (player) {
        try { player.pause(); } catch {}
      }
      if (wasLoading) playerSongKeyRef.current = "";
      loadingRef.current = false;
      playingRef.current = false;
      setLoading(false);
      setPlaying(false);
      keepAlive(false);
      setSleepMin(0);
      setStatus(wasLoading ? "睡眠定时到了，已暂停播放（解析已取消）" : "睡眠定时到了，已暂停播放");
      const song = currentRef.current;
      if (song) updateNowPlaying(song, false, positionRef.current || 0, durationRef.current || song.intervalSec || 0);
    }, sleepMin * 60 * 1000);
    return () => clearTimeout(t);
  }, [sleepMin]);

  function cycleSleep() {
    const order = [0, 15, 30, 60];
    const m = order[(order.indexOf(sleepMin) + 1) % order.length];
    setSleepMin(m);
    setStatus(m ? `睡眠定时 ${m} 分钟后暂停` : "睡眠定时已关闭");
  }

  actionsRef.current = {
    toggle: togglePlay,
    next,
    prev,
    seek,
    cycleMode,
    seekBy: (d: number) => seek(Math.max(0, positionRef.current + d)),
  };

  // 其他软件占用音频：中断前在播/解析才暂停并记恢复意图，占用退出
  // 自动恢复（解析被打断的重新解析）；原本就暂停的不擅自播。官方
  // 监听只给 began/ended，无 shouldResume，靠 interruptedResumeRef 判读。
  useEffect(() => {
    const resumeAfterInterruption = () => {
      if (!interruptedResumeRef.current) return;
      interruptedResumeRef.current = false;
      autoResumedRef.current = true;
      if (audioWatchCancelRef.current) { audioWatchCancelRef.current(); audioWatchCancelRef.current = null; }
      const song = currentRef.current;
      if (!song || playingRef.current) return;
      const player = playerRef.current;
      if (!player || loadedKeyRef.current !== songKey(song)) {
        try { props?.diag?.("音频占用已退出，音乐重新解析自动恢复"); } catch {}
        playSong(song, queueRef.current, { auto: true });
        return;
      }
      const seq = playSeqRef.current;
      ensureAudioSession().then(async () => {
        if (playSeqRef.current !== seq || loadedKeyRef.current !== songKey(song)) return;
        if (!claimMusic(true)) {
          try { props?.diag?.("音频占用已退出，但其他模块正在播放，音乐不自动恢复"); } catch {}
          return;
        }
        try { player.play(); } catch {}
        void keepAlive(true);
        playingRef.current = true;
        setPlaying(true);
        setStatus("正在播放");
        updateNowPlaying(song, true, player.currentTime || 0, player.duration || durationRef.current);
        try { props?.diag?.("音频占用已退出，音乐自动恢复播放"); } catch {}
      });
    };
    const off = addVpAudioInterruptionListener((type) => {
      if (type === "began") {
        if (!playingRef.current && !loadingRef.current) return;
        interruptedResumeRef.current = true;
        const wasLoading = loadingRef.current;
        if (wasLoading) {
          playSeqRef.current += 1;
          playerSongKeyRef.current = "";
          loadingRef.current = false;
          setLoading(false);
        }
        try { playerRef.current?.pause(); } catch {}
        playingRef.current = false;
        setPlaying(false);
        keepAlive(false);
        setStatus("其他软件占用音频，已暂停，退出占用后自动恢复");
        const song = currentRef.current;
        if (song) updateNowPlaying(song, false, positionRef.current || 0, durationRef.current || song.intervalSec || 0);
        try { props?.diag?.("其他软件占用音频，音乐已暂停，退出占用后自动恢复"); } catch {}
        // 对方只是暂停不杀进程时 ended 可能不来：轮询 isOtherAudioPlaying 兜底。
        if (audioWatchCancelRef.current) audioWatchCancelRef.current();
        audioWatchCancelRef.current = watchVpAudioInterruptionEnd(resumeAfterInterruption, () => interruptedResumeRef.current);
      } else if (type === "ended") {
        resumeAfterInterruption();
      }
    });
    return () => {
      off();
      if (audioWatchCancelRef.current) { audioWatchCancelRef.current(); audioWatchCancelRef.current = null; }
    };
  }, []);

  useEffect(() => {
    try {
      MediaPlayer.setAvailableCommands([
        "play",
        "pause",
        "stop",
        "nextTrack",
        "previousTrack",
        "skipForward",
        "skipBackward",
        "changeRepeatMode",
        "changeShuffleMode",
      ]);
      MediaPlayer.commandHandler = (command: string) => {
        const a = actionsRef.current;
        switch (command) {
          case "play":
          case "pause":
            a.toggle?.();
            break;
          case "stop":
            a.seek?.(0);
            a.toggle?.();
            break;
          case "nextTrack":
            a.next?.(false);
            break;
          case "previousTrack":
            a.prev?.();
            break;
          case "skipForward":
            a.seekBy?.(15);
            break;
          case "skipBackward":
            a.seekBy?.(-15);
            break;
          case "changeRepeatMode":
          case "changeShuffleMode":
            a.cycleMode?.();
            break;
        }
      };
    } catch {}
    const timer = setInterval(() => {
      if (!activeRef.current && !playingRef.current && !loadingRef.current) return;
      const player = playerRef.current;
      const song = currentRef.current;
      if (!player || !song) return;
      // 播放器里装的不是当前曲（切歌解析期/失败脱钩后）时不同步：
      // 旧歌的进度/时长/playing 写到新歌上、甚至把 loading 清掉，
      // 正是切歌/切源失败时状态不一致的来源。装源认领见 playSong。
      if (playerSongKeyRef.current !== songKey(song)) return;
      const pos = Number(player.currentTime) || 0;
      const dur = Number(player.duration) || 0;
      // 计时节流：500ms 轮询只在秒数/时长/播放状态真正变化时才 setState，
      // 否则音乐视图常驻挂载时每秒两次全量重渲染，与主界面全源搜索叠加卡顿。
      // 歌词/进度按秒显示，秒级更新足够；positionRef 仍每轮更新供切源续播用。
      const prevPos = positionRef.current;
      positionRef.current = pos;
      if (activeRef.current && Math.floor(pos) !== Math.floor(prevPos)) setPosition(pos);
      if (dur > 0 && Math.abs(dur - durationRef.current) > 0.5) {
        durationRef.current = dur;
        if (activeRef.current) setDuration(dur);
      }
      const st = player.timeControlStatus;
      if (st === "playing") {
        if (!playingRef.current) {
          playingRef.current = true; setPlaying(true);
          // 手动续播后占用提示不得常驻：实际在播就把中断文案换回正在播放。
          setStatus((cur: string) => cur.indexOf("其他软件占用音频") === 0 ? "正在播放" : cur);
        }
        if (loadingRef.current) {
          loadingRef.current = false;
          setLoading(false);
        }
      } else if (st === "paused" && !loadingRef.current) {
        if (playingRef.current) { playingRef.current = false; setPlaying(false); }
      }
      const sec = Math.floor(pos);
      if (activeRef.current && sec !== lastNpSecRef.current && sec % 5 === 0) {
        lastNpSecRef.current = sec;
        updateNowPlaying(song, st === "playing", pos, durationRef.current);
      }
    }, 500);
    // 关闭脚本同步停音乐：Script.exit 不保证跑卸载清理，须先 pause+stop+dispose。
    const unregisterShutdown = registerVpShutdown(() => {
      interruptedResumeRef.current = false;
      playSeqRef.current += 1;
      const player = playerRef.current;
      if (player) {
        try { player.pause(); } catch {}
        try { player.stop(); } catch {}
        try { player.dispose(); } catch {}
        playerRef.current = null;
      }
      playingRef.current = false;
      loadingRef.current = false;
      updateNowPlaying(null, false, 0, 0);
      keepAlive(false);
    });
    return () => {
      unregisterShutdown();
      clearInterval(timer);
      try { playerRef.current?.pause(); } catch {}
      try { playerRef.current?.stop(); } catch {}
      try {
        playerRef.current?.dispose();
      } catch {}
      updateNowPlaying(null, false, 0, 0);
      keepAlive(false);
    };
  }, []);

  async function doSearch(kw: string, plat: Platform | "all", pageNum: number, append: boolean) {
    const word = kw.trim();
    if (!word) {
      setSearchError("先输入歌名或歌手");
      return;
    }
    const seq = ++searchSeqRef.current;
    setSearching(true);
    setSearchError("");
    setSearched(true);
    try {
      let list: Song[];
      if (plat === "all") {
        const settled = await Promise.allSettled(
          (["kw", "wy", "tx", "kg", "mg"] as Platform[]).map((pl) => searchSongs(pl, word, pageNum, 12))
        );
        const lists = settled.map((r) => (r.status === "fulfilled" ? r.value : []));
        if (lists.every((l) => l.length === 0)) throw new Error("五个平台都没搜到结果");
        list = [];
        for (let i = 0; i < 12; i++) for (const l of lists) if (l[i]) list.push(l[i]);
      } else {
        list = await searchSongs(plat, word, pageNum, 30);
      }
      if (searchSeqRef.current !== seq) return;
      setSearchPage(pageNum);
      setResults((prev) => {
        if (!append) return list;
        const seen = new Set(prev.map(songKey));
        return [...prev, ...list.filter((s) => !seen.has(songKey(s)))];
      });
      if (!append) {
        setSearchHistory((prev) => {
          const next = [word, ...prev.filter((w) => w !== word)].slice(0, 20);
          storeSet("vpMusic_search_history", next);
          return next;
        });
      }
    } catch (e: any) {
      if (searchSeqRef.current !== seq) return;
      if (!append) setResults([]);
      setSearchError(
        `${plat === "all" ? "全站" : PLATFORM_NAMES[plat]}搜索失败：${e?.message || e}。接口可能限流或需要换个网络，酷我/网易云通常最稳。`
      );
    } finally {
      if (searchSeqRef.current === seq) setSearching(false);
    }
  }

  async function importUrl(url: string) {
    if (importing) return;
    setImporting(true);
    setStatus("正在下载并验证音源脚本…");
    try {
      const meta = await importSourceFromUrl(url);
      let metas = loadMetas();
      const dups = metas.filter((m) => m.url === url && m.id !== meta.id);
      for (const d of dups) {
        unloadSource(d.id);
        await deleteScriptFile(d.id);
      }
      metas = metas.filter((m) => !(m.url === url && m.id !== meta.id));
      saveMetas(metas);
      setSources(metas);
      setStatus(
        `已导入音源「${meta.name}」${meta.version ? ` v${meta.version}` : ""}，支持 ${meta.platforms.map((p) => PLATFORM_NAMES[p as Platform] || p).join(" / ") || "未知平台"}，现在可以搜歌播放了`
      );
    } catch (e: any) {
      setStatus(`音源导入失败：${e?.message || e}`);
    } finally {
      setImporting(false);
    }
  }

  const renderSong = (song: Song, list: Song[]) => (
    <SongRow
      key={songKey(song)}
      song={song}
      isCurrent={!!current && songKey(current) === songKey(song)}
      isFav={isFav(song)}
      onPlay={() => {
        playSong(song, list);
        setShowPlayer(true);
      }}
      onFav={() => toggleFav(song)}
    />
  );

  const hasSource = sources.some((m) => m.enabled);
  // 小唱片右上角 × 彻底退出音乐：停播并释放播放器、清队列/当前曲/歌词/定时，
  // current 清空后 onPlaybackState 回 null，小唱片随之消失；再听歌重新点歌即可。
  const stopSignalRef = useRef(0);
  useEffect(() => {
    const sig = props.stopSignal || 0;
    if (!sig || sig === stopSignalRef.current) return;
    stopSignalRef.current = sig;
    interruptedResumeRef.current = false;
    playSeqRef.current += 1;
    const player = playerRef.current;
    if (player) {
      try { player.pause(); } catch {}
      try { player.stop(); } catch {}
      try { player.dispose(); } catch {}
      playerRef.current = null;
    }
    queueRef.current = [];
    indexRef.current = 0;
    currentRef.current = null;
    loadedKeyRef.current = "";
    playerSongKeyRef.current = "";
    loadingRef.current = false;
    playingRef.current = false;
    positionRef.current = 0;
    durationRef.current = 0;
    sourceIdRef.current = "";
    setQueue([]);
    setCurrent(null);
    setPlaying(false);
    setLoading(false);
    setPosition(0);
    setDuration(0);
    setLyricLines([]);
    setSourceName("");
    setSleepMin(0);
    setShowPlayer(false);
    setStatus("已退出音乐播放");
    keepAlive(false);
    updateNowPlaying(null, false, 0, 0);
    try { props?.diag?.("小唱片 × 彻底退出音乐播放：已停播并清队列"); } catch {}
  }, [props.stopSignal]);
  // 主界面右下角转圈小唱片浮标状态同步
  useEffect(() => {
    try { props.onPlaybackState?.(current ? { title: current.name, img: current.img || "", playing, auto: playing && autoResumedRef.current } : null); } catch {}
    if (playing) autoResumedRef.current = false;
  }, [current, playing]);

  // 抽屉隐藏时不构造迷你播放器/底栏，只保播放器与队列本身。
  const miniPlayer = props.active === false ? null : current ? (
    <HStack spacing={10} padding={{ horizontal: 10, vertical: 4 }} frame={{ width: vpBottomBarWidth(), height: 52 }}>
      {/* 播放器页打开时 mini 在 cover 下不可见，停转省一台 200ms 定时器 */}
      <MiniDisc url={current.img} playing={playing && props.active !== false && !showPlayer} />
      <Button accessibilityLabel={"打开播放器，" + current.name} action={() => setShowPlayer(true)}>
        <VStack alignment="leading" spacing={2}>
          <Text font="subheadline" fontWeight="semibold" foregroundStyle={PRIMARY} lineLimit={1}>{current.name}</Text>
          <Text font="caption" foregroundStyle={SECONDARY} lineLimit={1}>
            {loading ? (status || "解析播放地址中…") : `${current.singer}${sourceName ? ` · 音源 ${sourceName}` : ""} · ${fmtInterval(position)} / ${fmtInterval(duration || current.intervalSec)}`}
          </Text>
        </VStack>
      </Button>
      <Spacer />
      {/* 独立图标钮命中框定 44pt（HIG 最小命中），与播放器页同口径 */}
      <Button
        accessibilityLabel={loading ? "加载中" : playing ? "暂停" : "播放"}
        systemImage={loading ? "hourglass" : playing ? "pause.fill" : "play.fill"}
        frame={{ width: 44, height: 44 }}
        action={togglePlay}
      />
      <Button systemImage="arrow.triangle.2.circlepath" accessibilityLabel="切换音源" frame={{ width: 44, height: 44 }} action={switchSource} />
      <Button systemImage="forward.fill" accessibilityLabel="下一首" frame={{ width: 44, height: 44 }} action={() => next(false)} />
    </HStack>
  ) : (
    <HStack spacing={10} padding={{ horizontal: 12, vertical: 4 }} frame={{ width: vpBottomBarWidth(), height: 52 }}>
      <Image
        systemName="music.note"
        foregroundStyle="white"
        frame={{ width: 34, height: 34 }}
        background={grad("#7C5CFF", "#FF5C8A")}
      />
      <VStack alignment="leading" spacing={2}>
        <Text font="subheadline" fontWeight="semibold" foregroundStyle={PRIMARY}>未在播放</Text>
        <Text font="caption" foregroundStyle={SECONDARY}>点一首歌开始听</Text>
      </VStack>
      <Spacer />
      <Button title="去搜索" systemImage="magnifyingglass" action={() => setPage("search")} />
    </HStack>
  );

  // 轻常驻：只构造当前子页（隐藏子页不构造 JSX、不挂载，停计时/动画/重渲染），
  // 只保播放与队列（MusicView 仓）+ 草稿/发现缓存（模块级）；底部栏规格不变不跳。
  const musicPage = (value: string, content: any) => (
    <ZStack key={value}>{content}</ZStack>
  );
  // 隐藏且未播未解析：整棵音乐树不构造（hooks 已全部跑完才返回，
  // 顺序不乱）；播放/解析中常驻保队列与状态同步。
  if (props.active === false && !playing && !loading) return <ZStack />;
  return (
    <ZStack ignoresSafeArea={{ regions: "keyboard", edges: "bottom" }} fullScreenCover={{
            isPresented: showPlayer,
            onChanged: setShowPlayer,
            // PlayerPage 只在打开时构造：每渲染构造整页（歌词/队列行）
            // 是隐藏常驻的重渲染税，关着时 content 给空。
            content: showPlayer ? (
              <NavigationStack>
                <PlayerPage
                  current={current}
                  playing={playing && props.active !== false}
                  loading={loading}
                  position={position}
                  duration={duration}
                  mode={mode}
                  status={status}
                  lyricLines={lyricLines}
                  queue={queue}
                  isFav={current ? isFav(current) : false}
                  onToggle={togglePlay}
                  onNext={() => next(false)}
                  onPrev={prev}
                  onSeek={seek}
                  onCycleMode={cycleMode}
                  sleepMin={sleepMin}
                  onCycleSleep={cycleSleep}
                  onFav={() => current && toggleFav(current)}
                  onSwitchSource={switchSource}
                  sourceName={sourceName}
                  onPlayQueueSong={(song) => playSong(song, queueRef.current)}
                  onClose={() => setShowPlayer(false)}
                  onExit={exitApp}
                />
              </NavigationStack>
            ) : null,
          }}>
      <VStack spacing={0} alignment="center" simultaneousGesture={vpTabSwipe(["back", "discover", "search", "library", "profile"], page, (v: string) => { if (v === "back") exitApp(); else setPage(v); })}>
        <ZStack>
        {page === "discover" && props.active !== false ? musicPage("discover",
          <NavigationStack>
            <DiscoverPage
                      hasSource={hasSource}
                      importing={importing}
                      status={status}
                      onGoProfile={() => setPage("profile")}
                      onGoSearch={() => setPage("search")}
                      onGoLibrary={() => setPage("library")}
                      onExit={exitApp}
                      onHotword={(w) => {
                        setKeyword(w);
                        setPage("search");
                        doSearch(w, platform, 1, false);
                      }}
                      renderSong={renderSong}
                      onPlayAll={playAll}
                      diag={props.diag}
                    />
          </NavigationStack>
        ) : null}
        {page === "search" && props.active !== false ? musicPage("search",
          <NavigationStack>
            <SearchPage
                      keyword={keyword}
                      setKeyword={setKeyword}
                      platform={platform}
                      onPlatform={(p) => {
                        setPlatform(p);
                        if (keyword.trim()) doSearch(keyword, p, 1, false);
                      }}
                      results={results}
                      searching={searching}
                      error={searchError}
                      searched={searched}
                      history={searchHistory}
                      onSearch={() => doSearch(keyword, platform, 1, false)}
                      onLoadMore={() => doSearch(keyword, platform, searchPage + 1, true)}
                      onExit={exitApp}
                      onHistoryWord={(w) => {
                        setKeyword(w);
                        doSearch(w, platform, 1, false);
                      }}
                      renderSong={renderSong}
                    />
          </NavigationStack>
        ) : null}
        {page === "library" && props.active !== false ? musicPage("library",
          <NavigationStack>
            <LibraryPage
                      favorites={favorites}
                      history={history}
                      playlists={playlists}
                      status={status}
                      renderSong={renderSong}
                      onPlayAll={playAll}
                      onExit={exitApp}
                      onCreate={(name) => {
                        persistPlaylists([
                          { id: `pl_${Date.now().toString(36)}`, name, songs: [], createdAt: Date.now() },
                          ...playlists,
                        ]);
                        setStatus(`已新建歌单「${name}」`);
                      }}
                      onImportLink={async (text) => {
                        // 诊断日志脱敏：只记链接形态/平台/长度/错误码/歌曲数，
                        // 不记完整链接与歌单 id；失败原因分形态提示，不再静默没生效。
                        const shape = playlistLinkShape(text);
                        const len = String(text || "").length;
                        const parsed = await resolvePlaylistLink(text, (line) => {
                          try { props?.diag?.(line); } catch {}
                        });
                        if (!parsed) {
                          try { props?.diag?.(`音乐导入歌单未识别 shape=${shape} len=${len}`); } catch {}
                          setStatus(
                            shape.endsWith("-short")
                              ? "短链没解析出歌单，可能已失效；请在原 App 打开歌单后复制完整链接再试"
                              : shape.endsWith("-non-playlist")
                                ? "这是单曲/专辑等非歌单链接，请分享歌单页的链接再导入"
                                : "没识别出歌单链接，目前支持网易云 / QQ 音乐歌单链接（含短链/分享文案）",
                          );
                          return false;
                        }
                        try {
                          const r =
                            parsed.source === "tx"
                              ? await qqPlaylistSongs(parsed.id)
                              : await wyPlaylistSongs(parsed.id);
                          if (!r.songs.length) {
                            try { props?.diag?.(`音乐导入歌单为空 shape=${parsed.shape || shape} source=${parsed.source} len=${len} code=empty`); } catch {}
                            setStatus("这个歌单没有导入到歌曲，歌单可能为空、未公开或链接已失效");
                            return false;
                          }
                          persistPlaylists([
                            {
                              id: `pl_${Date.now().toString(36)}`,
                              name: r.name || "导入的歌单",
                              songs: r.songs,
                              createdAt: Date.now(),
                            },
                            ...playlists,
                          ]);
                          try { props?.diag?.(`音乐导入歌单成功 shape=${parsed.shape || shape} source=${parsed.source} len=${len} songs=${r.songs.length}`); } catch {}
                          setStatus(`已导入歌单「${r.name}」，共 ${r.songs.length} 首`);
                          return true;
                        } catch (e: any) {
                          try { props?.diag?.(`音乐导入歌单失败 shape=${parsed.shape || shape} source=${parsed.source} len=${len} code=${e?.code || e?.name || "Error"}`); } catch {}
                          // 状态文案去掉可能夹带的完整链接，避免把分享链接回显上屏。
                          const msg = String(e?.message || e).replace(/https?:\/\/\S+/g, "").trim();
                          setStatus(`歌单导入失败：${msg || "网络请求失败，请稍后重试"}`);
                          return false;
                        }
                      }}
                      onRemoveSong={(pl, song) => {
                        persistPlaylists(
                          playlists.map((p) =>
                            p.id === pl.id
                              ? { ...p, songs: p.songs.filter((s) => songKey(s) !== songKey(song)) }
                              : p
                          )
                        );
                        setStatus(`已从「${pl.name}」移除《${song.name}》`);
                      }}
                      onDeletePlaylist={(pl) => {
                        persistPlaylists(playlists.filter((p) => p.id !== pl.id));
                        setStatus(`已删除歌单「${pl.name}」`);
                      }}
                      onRemoveFavorite={(song) => toggleFav(song)}
                      onClearHistory={() => {
                        persistHistory([]);
                        setStatus("播放历史已清空");
                      }}
                    />
          </NavigationStack>
        ) : null}
        {page === "profile" && props.active !== false ? musicPage("profile",
          <NavigationStack>
            <ProfilePage
                      sources={sources}
                      quality={quality}
                      setQuality={setQuality}
                      importing={importing}
                      status={status}
                      onExportBackup={props.onExportBackup} exportBusy={props.exportBusy}
                      onExit={exitApp}
                      onImportUrl={importUrl}
                      onToggleSource={(meta, enabled) => {
                        const metas = sources.map((m) => (m.id === meta.id ? { ...m, enabled } : m));
                        saveMetas(metas);
                        setSources(metas);
                      }}
                      onDeleteSource={async (meta) => {
                        unloadSource(meta.id);
                        await deleteScriptFile(meta.id);
                        const metas = sources.filter((m) => m.id !== meta.id);
                        saveMetas(metas);
                        setSources(metas);
                        setStatus(`已删除音源「${meta.name}」`);
                      }}
                      onClearHistory={() => {
                        persistHistory([]);
                        setStatus("播放历史已清空");
                      }}
                    />
          </NavigationStack>
        ) : null}
        </ZStack>
        <Spacer />
        {miniPlayer}
        {props.active !== false ? <VpBottomBar items={[{value:"back",title:"返回",icon:"chevron.left"},{value:"discover",title:"发现",icon:"sparkles"},{value:"search",title:"搜索",icon:"magnifyingglass"},{value:"library",title:"歌单",icon:"music.note.list"},{value:"profile",title:"我的",icon:"person.crop.circle"}]} selected={page} onSelect={(v: string) => { if (v === "back") exitApp(); else setPage(v); }} /> : null}
      </VStack>
    </ZStack>

  );
}
