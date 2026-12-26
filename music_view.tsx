// VPlayer · 音乐 tab（JSX 原版结构）
// 发现 / 搜索 / 歌单 / 我的，五平台搜索（酷我/网易云/QQ/酷狗/咪咕），
// 播放地址来自用户自己导入的洛雪音源脚本；不内置任何音源。
// 注意：本文件必须保持 JSX 写法，禁止空白压缩 / 转函数调用式元素创建——
// Scripting 转译器不提供该全局，转完真机直接 ReferenceError 白屏。
// 音悦 · Scripting 版
// 发现 / 搜索 / 歌单 / 我的，五平台搜索（酷我/网易云/QQ/酷狗/咪咕），
// 播放地址来自用户自己导入的洛雪音源脚本。
import {Button,DragGesture,HStack,Image,LazyVGrid,List,Navigation,NavigationLink,NavigationStack,Picker,ProgressView,ScrollView,Section,Slider,Spacer,Tab,TabView,Text,TextField,Toggle,VStack,ZStack,useEffect,useObservable,useRef,useState} from 'scripting'
import {PLATFORM_CHARTS,PLATFORM_NAMES,SOURCE_PLATFORMS,directUrl,fetchLyric,fmtInterval,hotWords,platformPlaylists,playlistSongs,parseLrc,parsePlaylistLink,qqPlaylistSongs,searchSongs,wyPlaylistSongs,deleteScriptFile,importSourceFromCode,importSourceFromUrl,loadMetas,resolveViaSources,saveMetas,unloadSource} from './music'
// 类型别名（不用 import type，兼容较旧的 Scripting 转译器）
type Song = any;
type Platform = any;
type PlaylistInfo = any;
type LyricLine = any;
type LxSourceMeta = any;

const Storage: any = (globalThis as any).Storage;
const AVPlayer: any = (globalThis as any).AVPlayer;
const SharedAudioSession: any = (globalThis as any).SharedAudioSession;
const MediaPlayer: any = (globalThis as any).MediaPlayer;
const BackgroundKeeper: any = (globalThis as any).BackgroundKeeper;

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
    return v == null ? fallback : (v as T);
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

function Cover({ url, size = 48, circle = false }: { url: string; size?: number; circle?: boolean }) {
  if (url) {
    return (
      <Image
        imageUrl={url}
        resizable
        scaleToFill
        frame={{ width: size, height: size }}
        clipShape={(circle ? "circle" : { type: "rect", cornerRadius: Math.max(8, size / 8) }) as any}
        placeholder={<ProgressView progressViewStyle="circular" />}
      />
    );
  }
  return (
    <Image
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

const ACCENT = "#7C5CFF";
const PRIMARY: any = { light: "#111111", dark: "#FFFFFF" };
const SECONDARY: any = { light: "#6B7280", dark: "#9CA3AF" };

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

function Shortcut(props: { icon: string; label: string; c1: string; c2: string; action: () => void }) {
  return (
    <Button action={props.action}>
      <VStack spacing={7}>
        <Image
          systemName={props.icon}
          foregroundStyle="white"
          frame={{ width: 50, height: 50 }}
          background={grad(props.c1, props.c2)}
        />
        <Text font={12} foregroundStyle={PRIMARY}>{props.label}</Text>
      </VStack>
    </Button>
  );
}

function Chip(props: { title: string; icon?: string; action: () => void }) {
  return (
    <Button action={props.action}>
      <HStack
        spacing={5}
        padding={{ horizontal: 13, vertical: 8 }}
        glassEffect={{ type: "rect", cornerRadius: 999 } as any}
      >
        {props.icon ? <Image systemName={props.icon} foregroundStyle={SECONDARY} /> : null}
        <Text font={13} foregroundStyle={PRIMARY}>{props.title}</Text>
      </HStack>
    </Button>
  );
}

function ClearButton(props: { show: boolean; action: () => void }) {
  if (!props.show) return null;
  return <Button systemImage="xmark.circle.fill" action={props.action} />;
}

function exitToolbar(_onExit: () => void) {
  // 子页不再自带退出按钮：关闭按钮由外层以 toolbar 透传到 MusicView 根节点。
  return undefined;
}

function SectionHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <HStack spacing={8}>
      <VStack alignment="leading" spacing={2}>
        <Text font={19} fontWeight="bold" foregroundStyle={PRIMARY}>{title}</Text>
        {subtitle ? (
          <Text font={12} foregroundStyle={SECONDARY}>{subtitle}</Text>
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
    <HStack spacing={12} padding={{ vertical: 5 }}>
      <Cover url={song.img} size={54} />
      <Button buttonStyle="plain" action={props.onPlay}>
        <VStack alignment="leading" spacing={3}>
          <HStack spacing={6}>
            <Text
              fontWeight={props.isCurrent ? "bold" : "semibold"}
              foregroundStyle={props.isCurrent ? ACCENT : PRIMARY}
              multilineTextAlignment="leading"
            >
              {song.name}
            </Text>
            {props.isCurrent ? (
              <Image systemName="speaker.wave.2.fill" foregroundStyle={ACCENT} />
            ) : null}
          </HStack>
          <Text font={12} foregroundStyle={SECONDARY} multilineTextAlignment="leading">
            {`${PLATFORM_NAMES[song.source]} · ${song.singer}${song.albumName ? ` · ${song.albumName}` : ""} · ${song.interval}`}
          </Text>
        </VStack>
      </Button>
      <Spacer />
      <Button
        buttonStyle="plain"
        systemImage={props.isFav ? "heart.fill" : "heart"}
        foregroundStyle={props.isFav ? "#FF5C8A" : SECONDARY}
        action={props.onFav}
      />
    </HStack>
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
    <List navigationTitle={title}>
      <Section>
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
          songs.map((s) => props.renderSong(s, songs))
        )}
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
        <Text font={14} fontWeight="semibold" foregroundStyle={PRIMARY} multilineTextAlignment="leading" lineLimit={2}>{p.name}</Text>
        <Text font={11} foregroundStyle={SECONDARY} multilineTextAlignment="leading">
          {`${p.trackCount ? `${p.trackCount} 首` : ""}${p.trackCount && p.playCount ? " · " : ""}${p.playCount ? `${Math.round(p.playCount / 10000)} 万播放` : ""}`}
        </Text>
      </VStack>
    </NavigationLink>
  );
}

const CHART_COLORS: [string, string][] = [
  ["#FF5C8A", "#FF9A5C"],
  ["#5C8AFF", "#5CD6FF"],
  ["#7C5CFF", "#C65CFF"],
  ["#00B894", "#55E6C1"],
];

function ChartsPage(props: { platform: Platform; renderSong: (song: Song, list: Song[]) => any; onPlayAll: (list: Song[]) => void; diag?: (text: string) => void }) {
  const charts = PLATFORM_CHARTS[props.platform] || PLATFORM_CHARTS.wy;
  return (
    <ScrollView navigationTitle={`${PLATFORM_NAMES[props.platform]}榜单`} navigationBarTitleDisplayMode="large">
      <VStack alignment="leading" spacing={4} padding={{ horizontal: 16, vertical: 12 }}>
        {charts.map((c, i) => (
          <NavigationLink
            key={c.id}
            destination={<PlaylistDetailPage source={props.platform} id={c.id} name={c.name} renderSong={props.renderSong} onPlayAll={props.onPlayAll} diag={props.diag} />}
          >
            <HStack spacing={12} padding={{ vertical: 14 }}>
              <Text font={15} fontWeight="bold" foregroundStyle={ACCENT}>{`${i + 1}`}</Text>
              <Text font={16} fontWeight="semibold" foregroundStyle={PRIMARY}>{c.name}</Text>
              <Spacer />
              <Image systemName="chevron.right" foregroundStyle={SECONDARY} />
            </HStack>
          </NavigationLink>
        ))}
      </VStack>
    </ScrollView>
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
  const [playlists, setPlaylists] = useState<PlaylistInfo[]>([]);
  const [words, setWords] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [sourcePlatform, setSourcePlatform] = useState<Platform>("wy");
  const [sourceOpen, setSourceOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const [pls, ws] = await Promise.all([platformPlaylists(sourcePlatform, 30, props.diag), hotWords()]);
        if (!alive) return;
        setPlaylists(pls);
        setWords(ws);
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

  const today = new Date();
  const dateText = `${today.getMonth() + 1} 月 ${today.getDate()} 日`;

  return (
    <ScrollView
      navigationTitle="发现"
      navigationBarTitleDisplayMode="large"
      toolbar={exitToolbar(props.onExit)}
    >
      <VStack alignment="leading" spacing={20} padding={{ horizontal: 16, vertical: 10 }}>
        <HStack spacing={8}>
          <Chip title="推荐" icon="sparkles" action={() => setReloadKey(reloadKey + 1)} />
          <NavigationLink destination={<ChartsPage platform={sourcePlatform} renderSong={props.renderSong} onPlayAll={props.onPlayAll} diag={props.diag} />}>
            <HStack spacing={5} padding={{ horizontal: 13, vertical: 8 }} glassEffect={{ type: "rect", cornerRadius: 999 } as any}>
              <Image systemName="chart.bar.fill" foregroundStyle={SECONDARY} />
              <Text font={13} foregroundStyle={PRIMARY}>榜单</Text>
            </HStack>
          </NavigationLink>
          <Chip title="歌单" icon="music.note.list" action={props.onGoLibrary} />
          <Chip title={(SOURCE_PLATFORMS.find((sp) => sp.id === sourcePlatform) || SOURCE_PLATFORMS[0]).name} icon="waveform" action={() => setSourceOpen(!sourceOpen)} />
          <Spacer />
        </HStack>

        {sourceOpen ? (
          <Picker
            title="源站"
            pickerStyle="segmented"
            value={sourcePlatform}
            onChanged={(v: Platform) => {
              setSourcePlatform(v);
              setSourceOpen(false);
            }}
          >
            <Text tag="wy">网易云</Text>
            <Text tag="tx">QQ</Text>
            <Text tag="kw">酷我</Text>
            <Text tag="kg">酷狗</Text>
            <Text tag="mg">咪咕</Text>
          </Picker>
        ) : null}

        {!props.hasSource ? (
          <VStack
            alignment="leading"
            spacing={10}
            padding={16}
            glassEffect={{ type: "rect", cornerRadius: 20 } as any}
          >
            <HStack spacing={8}>
              <Image systemName="exclamationmark.triangle.fill" foregroundStyle="orange" />
              <Text font={18} fontWeight="bold">还没有可用音源</Text>
            </HStack>
            <Text foregroundStyle={SECONDARY}>
              软件不预置可用音源。没有音源，搜到的歌点了也放不出来。
            </Text>
            <Button title="去音源管理" systemImage="slider.horizontal.3" action={props.onGoProfile} />
            {props.status ? <Text foregroundStyle={SECONDARY}>{props.status}</Text> : null}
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
            <ScrollView axes="horizontal" scrollIndicator="never">
              <HStack alignment="top" spacing={14}>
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
                <HStack spacing={12} padding={{ vertical: 11 }}>
                  <Text font={15} fontWeight="bold" foregroundStyle={ACCENT}>{`${i + 1}`}</Text>
                  <Text font={16} fontWeight="semibold" foregroundStyle={PRIMARY}>{c.name}</Text>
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
            <ScrollView axes="horizontal" scrollIndicator="never">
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
          <LazyVGrid
            columns={[
              { size: { type: "flexible", min: 140, max: "infinity" } },
              { size: { type: "flexible", min: 140, max: "infinity" } },
            ] as any}
            spacing={16}
          >
            {playlists.slice(10, 26).map((p) => (
              <PlaylistCard key={p.id} playlist={p} size={168} renderSong={props.renderSong} onPlayAll={props.onPlayAll} diag={props.diag} />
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
            padding={{ horizontal: 14, vertical: 12 }}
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
            <ScrollView axes="horizontal" scrollIndicator="never">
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
            <Text font={13} foregroundStyle={SECONDARY} padding={{ vertical: 12 }}>搜到的歌点一下就能播</Text>
          ) : props.results.length === 0 ? (
            <Text foregroundStyle={SECONDARY} padding={{ vertical: 16 }}>没有搜到，换个平台或关键词试试</Text>
          ) : (
            props.results.map((s) => props.renderSong(s, props.results))
          )}
          {props.results.length > 0 ? (
            <Button
              title={props.searching ? "加载中…" : "加载更多"}
              systemImage="chevron.down.circle"
              action={props.onLoadMore}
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
  onDelete: (pl: UserPlaylist) => void;
}) {
  const pl = props.playlist;
  return (
    <List navigationTitle={pl.name}>
      <Section>
        <Text foregroundStyle={SECONDARY}>{`${pl.songs.length} 首歌曲`}</Text>
        {pl.songs.length > 0 ? (
          <Button title="播放全部" systemImage="play.fill" action={() => props.onPlayAll(pl.songs)} />
        ) : null}
        <Button title="删除这个歌单" systemImage="trash" action={() => props.onDelete(pl)} />
      </Section>
      <Section title="歌曲">
        {pl.songs.length === 0 ? (
          <Text foregroundStyle={SECONDARY}>还没有歌曲，在歌曲右侧菜单里添加到这里</Text>
        ) : (
          pl.songs.map((s) => (
            <HStack key={songKey(s)} spacing={6}>
              {props.renderSong(s, pl.songs)}
              <Button systemImage="minus.circle" action={() => props.onRemoveSong(pl, s)} />
            </HStack>
          ))
        )}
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
  onImportLink: (text: string) => Promise<void>;
  onRemoveSong: (pl: UserPlaylist, song: Song) => void;
  onDeletePlaylist: (pl: UserPlaylist) => void;
  onClearHistory: () => void;
  onExit: () => void;
}) {
  const [newName, setNewName] = useState("");
  const [link, setLink] = useState("");
  const [importing, setImporting] = useState(false);
  return (
    <List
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

      <Section title="新建歌单">
        <HStack spacing={8}><TextField title="新歌单名" prompt="例如：通勤路上" value={newName} onChanged={setNewName} /><ClearButton show={!!newName} action={() => setNewName("")} /></HStack>
        <Button
          title="新建歌单"
          systemImage="plus.circle"
          action={() => {
            if (newName.trim()) {
              props.onCreate(newName.trim());
              setNewName("");
            }
          }}
        />
        {props.playlists.map((pl) => (
          <NavigationLink
            key={pl.id}
            destination={
              <UserPlaylistDetailPage
                playlist={pl}
                renderSong={props.renderSong}
                onPlayAll={props.onPlayAll}
                onRemoveSong={props.onRemoveSong}
                onDelete={props.onDeletePlaylist}
              />
            }
          >
            <HStack spacing={10}>
              <Image systemName="music.note.list" foregroundStyle={SECONDARY} />
              <VStack alignment="leading" spacing={2}>
                <Text>{pl.name}</Text>
                <Text font={13} foregroundStyle={SECONDARY}>{`${pl.songs.length} 首`}</Text>
              </VStack>
              <Spacer />
              <Image systemName="chevron.right" foregroundStyle={SECONDARY} />
            </HStack>
          </NavigationLink>
        ))}
      </Section>

      <Section title="导入平台歌单">
        <Text foregroundStyle={SECONDARY}>粘贴网易云或 QQ 音乐的歌单链接，导入为我的歌单</Text>
        <HStack spacing={8}><TextField title="歌单链接" prompt="https://music.163.com/playlist?id=…" value={link} onChanged={setLink} /><ClearButton show={!!link} action={() => setLink("")} /></HStack>
        <Button
          title={importing ? "导入中…" : "导入歌单"}
          systemImage="square.and.arrow.down"
          action={async () => {
            if (!link.trim() || importing) return;
            setImporting(true);
            try {
              await props.onImportLink(link.trim());
              setLink("");
            } finally {
              setImporting(false);
            }
          }}
        />
      </Section>

      <Section title={`收藏（${props.favorites.length}）`}>
        {props.favorites.length > 0 ? (
          <Button title="播放全部收藏" systemImage="play.fill" action={() => props.onPlayAll(props.favorites)} />
        ) : null}
        {props.favorites.length === 0 ? (
          <Text foregroundStyle={SECONDARY}>点歌曲旁边的爱心收藏到这里</Text>
        ) : (
          props.favorites.map((s) => props.renderSong(s, props.favorites))
        )}
      </Section>

      <Section title={`最近播放（${props.history.length}）`}>
        {props.history.length > 0 ? (
          <Button title="清空播放历史" systemImage="trash" action={props.onClearHistory} />
        ) : null}
        {props.history.length === 0 ? (
          <Text foregroundStyle={SECONDARY}>播放过的歌会出现在这里</Text>
        ) : (
          props.history.slice(0, 50).map((s) => props.renderSong(s, props.history))
        )}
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
  onImportCode: (code: string) => Promise<void>;
  onToggleSource: (meta: LxSourceMeta, enabled: boolean) => void;
  onDeleteSource: (meta: LxSourceMeta) => void;
  onClearHistory: () => void;
  onExit: () => void;
}) {
  const [url, setUrl] = useState("");
  const [code, setCode] = useState("");
  // 删除音源必须二次确认：卡片整行点击不删除（List 行内按钮曾整卡触发误删）
  const [pendingDelete, setPendingDelete] = useState<LxSourceMeta | null>(null);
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
          <VStack alignment="leading" spacing={3}>
            <Text font={18} fontWeight="bold" foregroundStyle={PRIMARY}>音悦</Text>
            <Text font={12} foregroundStyle={SECONDARY}>
              {`已导入 ${props.sources.length} 个音源 · 音质 ${props.quality}`}
            </Text>
          </VStack>
          <Spacer />
        </HStack>
      </Section>
      <Section title="音源管理">
        {props.sources.length === 0 ? (
          <Text foregroundStyle={SECONDARY}>还没有导入任何音源</Text>
        ) : (
          props.sources.map((m) => (
            <VStack key={m.id} alignment="leading" spacing={6}>
              <Toggle
                title={`${m.name}${m.version ? ` v${m.version}` : ""}`}
                value={m.enabled}
                onChanged={(v: boolean) => props.onToggleSource(m, v)}
              />
              <Text font={13} foregroundStyle={SECONDARY}>
                {`${m.author ? `作者 ${m.author} · ` : ""}支持 ${m.platforms.map((p) => PLATFORM_NAMES[p as Platform] || p).join(" / ") || "未知平台"}`}
              </Text>
              {m.description ? (
                <Text font={13} foregroundStyle={SECONDARY}>{m.description}</Text>
              ) : null}
              <Button title="删除这个音源" systemImage="trash" buttonStyle="bordered" role="destructive" action={() => setPendingDelete(m)} />
            </VStack>
          ))
        )}
        {props.status ? <Text foregroundStyle={SECONDARY}>{props.status}</Text> : null}
      </Section>

      <Section title="从地址导入">
        <HStack spacing={8}><TextField title="脚本地址" prompt="https://…/latest.js" value={url} onChanged={setUrl} /><ClearButton show={!!url} action={() => setUrl("")} /></HStack>
        <Button
          title={props.importing ? "导入中…" : "下载并导入"}
          systemImage="square.and.arrow.down"
          action={() => {
            if (url.trim()) props.onImportUrl(url.trim());
          }}
        />
        <Text font={13} foregroundStyle={SECONDARY}>
          填入你自己的音源脚本地址。再次导入同一地址会更新它。
        </Text>
      </Section>

      <Section title="粘贴脚本导入">
        <HStack spacing={8}>
          <TextField
            title="脚本内容"
            prompt="把音源 .js 的全部内容粘贴到这里"
            value={code}
            onChanged={setCode}
          />
          <ClearButton show={!!code} action={() => setCode("")} />
        </HStack>
        <Button
          title={props.importing ? "导入中…" : "导入粘贴的脚本"}
          systemImage="doc.on.clipboard"
          action={async () => {
            if (!code.trim()) return;
            await props.onImportCode(code);
            setCode("");
          }}
        />
      </Section>

      <Section title="播放设置">
        <Picker title="优先音质" pickerStyle="segmented" value={props.quality} onChanged={props.setQuality}>
          <Text tag="128k">128k</Text>
          <Text tag="320k">320k</Text>
          <Text tag="flac">FLAC</Text>
          <Text tag="flac24bit">Hi-Res</Text>
        </Picker>
        <Text font={13} foregroundStyle={SECONDARY}>
          音源不支持所选音质时会自动降到它支持的最高一档。多个音源按列表顺序依次尝试。
        </Text>
        <Button title="清空播放历史" systemImage="trash" action={props.onClearHistory} />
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
  const [angle, setAngle] = useState(0);
  useEffect(() => {
    if (!props.playing) return;
    const t = setInterval(() => setAngle((a) => (a + 3) % 360), 100);
    return () => clearInterval(t);
  }, [props.playing]);
  const scrubRef = useRef<number | null>(null);
  const song = props.current;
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
        spacing={22}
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
        <VStack spacing={5}>
          <Text font={20} fontWeight="bold" foregroundStyle={PRIMARY} multilineTextAlignment="center" lineLimit={2}>
            {song.name}
          </Text>
          <Text font={13} foregroundStyle={SECONDARY} multilineTextAlignment="center" lineLimit={1}>
            {`${song.singer}${song.albumName ? ` · ${song.albumName}` : ""} · ${PLATFORM_NAMES[song.source]}`}
          </Text>
          {props.sourceName ? (
            <Text font={12} foregroundStyle={SECONDARY} multilineTextAlignment="center" lineLimit={1}>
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
            <Text font={15} fontWeight="bold" foregroundStyle={PRIMARY}>{`播放队列（${props.queue.length}）`}</Text>
            <ScrollView frame={{ height: 272 }}>
            <VStack alignment="leading" spacing={4}>
            {props.queue.map((s, i) => {
              const isCur = songKey(s) === songKey(song);
              return (
                <Button key={`${songKey(s)}-${i}`} action={() => props.onPlayQueueSong(s)}>
                  <HStack spacing={12} padding={{ vertical: 6 }}>
                    <Cover url={s.img} size={44} />
                    <VStack alignment="leading" spacing={3}>
                      <Text font={14} fontWeight={isCur ? "bold" : "semibold"} foregroundStyle={isCur ? "#FF3B5C" : PRIMARY} multilineTextAlignment="leading" lineLimit={1}>
                        {s.name}
                      </Text>
                      <Text font={12} foregroundStyle={SECONDARY} multilineTextAlignment="leading" lineLimit={1}>
                        {`${s.singer} · ${PLATFORM_NAMES[s.source]}`}
                      </Text>
                    </VStack>
                    <Spacer />
                    {isCur ? <Image systemName="speaker.wave.2.fill" foregroundStyle="#FF3B5C" /> : null}
                    <Text font={12} foregroundStyle={SECONDARY}>{s.interval}</Text>
                  </HStack>
                </Button>
              );
            })}
            </VStack>
            </ScrollView>
          </VStack>
        ) : (
        <Button action={() => setPane(pane === 1 ? 0 : 1)}>
          {pane === 1 ? (
            <VStack spacing={9} padding={{ horizontal: 8, vertical: 16 }} frame={{ height: 316 }}>
              {lyricWindow.length === 0 ? (
                <Text font={14} foregroundStyle={SECONDARY}>暂无歌词，点这里返回封面</Text>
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
            <VStack padding={12} background={{ style: { gradient: [{ color: "#333338", location: 0 }, { color: "#0C0C0E", location: 1 }], startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }, shape: { type: "rect", cornerRadius: 999 } } as any} rotationEffect={angle}>
              <Cover url={song.img} size={292} circle />
            </VStack>
          )}
        </Button>

        )}
        </VStack>

        <Spacer />
        <Text font={13} foregroundStyle={SECONDARY} multilineTextAlignment="center">
          {props.status || (props.loading ? "解析播放地址中…" : props.playing ? "正在播放" : "已暂停")}
        </Text>

        <HStack spacing={40}>
          <Button action={props.onFav}>
            <Image systemName={props.isFav ? "heart.fill" : "heart"} foregroundStyle={props.isFav ? "#FF3B5C" : "#9CA3AF"} frame={{ width: 30, height: 30 }} />
          </Button>
          <Button action={() => setPane(1)}>
            <Image systemName="text.bubble" foregroundStyle={pane === 1 ? "#FF3B5C" : "#9CA3AF"} frame={{ width: 30, height: 30 }} />
          </Button>
          <Button action={props.onSwitchSource}>
            <Image systemName="arrow.triangle.2.circlepath" foregroundStyle="#9CA3AF" frame={{ width: 30, height: 30 }} />
          </Button>
          <Button action={props.onCycleSleep}>
            <Image systemName="moon.zzz" foregroundStyle={props.sleepMin ? "#FF3B5C" : "#9CA3AF"} frame={{ width: 30, height: 30 }} />
          </Button>
        </HStack>

        <VStack spacing={2}>
          <Slider
            min={0}
            max={dur}
            step={1}
            value={pos}
            tint="#FF3B5C"
            onChanged={(v: number) => {
              scrubRef.current = v;
              setScrub(v);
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
            <Text font={11} foregroundStyle={SECONDARY}>{fmtInterval(pos)}</Text>
            <Spacer />
            <Text font={11} foregroundStyle={SECONDARY}>{fmtInterval(dur)}</Text>
          </HStack>
        </VStack>

        <HStack spacing={24}>
          <Button action={props.onCycleMode}>
            <Image systemName={MODE_ICON[props.mode]} foregroundStyle="#9CA3AF" frame={{ width: 34, height: 34 }} />
          </Button>
          <Button action={props.onPrev}>
            <Image systemName="backward.end.fill" foregroundStyle={PRIMARY} frame={{ width: 40, height: 40 }} />
          </Button>
          <Button action={props.onToggle}>
            <Image
              systemName={props.loading ? "hourglass" : props.playing ? "pause.fill" : "play.fill"}
              foregroundStyle="white"
              frame={{ width: 68, height: 68 }}
              background={{ style: "#FF3B5C", shape: { type: "rect", cornerRadius: 999 } } as any}
            />
          </Button>
          <Button action={props.onNext}>
            <Image systemName="forward.end.fill" foregroundStyle={PRIMARY} frame={{ width: 40, height: 40 }} />
          </Button>
          <Button action={() => setPane(pane === 2 ? 0 : 2)}>
            <Image systemName="list.bullet" foregroundStyle="#9CA3AF" frame={{ width: 34, height: 34 }} />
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

async function keepAlive(on: boolean) {
  try {
    if (on) await BackgroundKeeper.keepAlive();
    else await BackgroundKeeper.stopKeepAlive();
  } catch {}
}

// 「返回」tab 守门：选中即回主界面（抽屉式切换，非嵌套 TabView）
function MusicBackGate(props: { sel: any; onBack: () => void }) {
  useEffect(() => {
    const check = () => {
      try {
        if (props.sel?.value === "back") props.onBack();
      } catch {}
    };
    check();
    const t = setInterval(check, 250);
    return () => clearInterval(t);
  }, []);
  return (
    <VStack spacing={12} padding={24}>
      <Text font={17} fontWeight="semibold" foregroundStyle={PRIMARY}>返回 VPlayer</Text>
      <Button title="返回" systemImage="chevron.left" buttonStyle="borderedProminent" action={props.onBack} />
    </VStack>
  );
}

export function MusicView(props: { diag?: (text: string) => void; toolbar?: any; onBack?: () => void; pauseSignal?: number; resumeSignal?: number; active?: boolean; sourcesSignal?: number; onPlaybackState?: (st: { title: string; img: string; playing: boolean } | null) => void }) {
  const selection = useObservable<string>("discover");
  const setPage = (p: string) => {
    try { selection.setValue(p); } catch { try { selection.value = p; } catch {} }
  };
  useEffect(() => {
    try {
      props?.diag?.("音乐 tab 已启动");
    } catch {}
  }, []);
  // 主界面触发视频/直播等其他音频时暂停音乐；切回抽屉可续播（视图常驻不卸载）
  const pauseSignalRef = useRef(0);
  useEffect(() => {
    const sig = props.pauseSignal || 0;
    if (!sig || sig === pauseSignalRef.current) return;
    pauseSignalRef.current = sig;
    const player = playerRef.current;
    if (player && currentRef.current) {
      try { player.pause(); } catch {}
      setPlaying(false);
      keepAlive(false);
      updateNowPlaying(currentRef.current, false, player.currentTime || 0, player.duration || durationRef.current);
      try { props?.diag?.("主界面播放其他音频，音乐已暂停"); } catch {}
    }
  }, [props.pauseSignal]);
  // 音乐抽屉是否在前台：切回主 tab 后视图常驻 1x1 隐藏，但内部计时每秒 setPosition
  // 会让整棵音乐树（发现/搜索/歌单列表）每秒重渲染，与全源搜索结果叠加就是
  // 「搜索结束卡顿感还残存」的主因。后台时冻结 UI 更新，只更新 ref 与播放状态同步。
  const activeRef = useRef(true);
  activeRef.current = props.active !== false;
  // 其他 tab 点小唱片续播：主界面递增 resumeSignal，这里直接续播不跳页。
  const resumeSignalRef = useRef(0);
  useEffect(() => {
    const sig = props.resumeSignal || 0;
    if (!sig || sig === resumeSignalRef.current) return;
    resumeSignalRef.current = sig;
    const song = currentRef.current;
    if (!song || playingRef.current) return;
    const player = playerRef.current;
    if (!player || loadedKeyRef.current !== songKey(song)) {
      playSong(song, queueRef.current);
      try { props?.diag?.("小唱片点击续播：重新解析播放"); } catch {}
      return;
    }
    ensureAudioSession().then(async () => {
      await keepAlive(true);
      try { player.play(); } catch {}
      playingRef.current = true;
      setPlaying(true);
      updateNowPlaying(song, true, player.currentTime || 0, player.duration || durationRef.current);
      try { props?.diag?.("小唱片点击续播：已继续播放"); } catch {}
    });
  }, [props.resumeSignal]);
  const dismiss = Navigation.useDismiss();
  const [showPlayer, setShowPlayer] = useState(false);
  const exitApp = () => {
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
  const playSeqRef = useRef(0);
  const positionRef = useRef(0);
  const durationRef = useRef(0);
  const sourcesRef = useRef(sources);
  const qualityRef = useRef(quality);
  const actionsRef = useRef<any>({});
  const searchSeqRef = useRef(0);
  const audioReadyRef = useRef<Promise<void> | null>(null);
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

  const isFav = (s: Song) => favorites.some((f) => songKey(f) === songKey(s));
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
    if (!audioReadyRef.current) {
      audioReadyRef.current = (async () => {
        try {
          await SharedAudioSession.setCategory("playback", ["mixWithOthers"]);
          await SharedAudioSession.setActive(true);
        } catch {}
      })();
    }
    return audioReadyRef.current;
  }

  // 当前歌曲实际使用的音源 id（空=平台直链/未定）：按 id 跟踪而非 enabled 序号，
  // 启用/停用音源会让序号错位，切源就会切到错误目标、看起来像没生效
  const sourceIdRef = useRef("");
  const [sourceName, setSourceName] = useState("");
  // opts：手动切源时指定起始音源、保留播放进度、带上切换前/目标音源名做明确反馈
  async function playSong(song: Song, list: Song[], opts?: { startSourceId?: string; resumeAt?: number; switchFrom?: string; targetName?: string }) {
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
    setPlaying(false);
    loadedKeyRef.current = "";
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
      if (!url) continue;
      await ensureAudioSession();
      if (playSeqRef.current !== seq) return;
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
          setPlaying(true);
          loadingRef.current = false;
          setLoading(false);
          updateNowPlaying(song, true, player.currentTime || 0, dur || expect);
          finish("ok");
        };
        player.onEnded = () => { if (playSeqRef.current === seq) actionsRef.current.next?.(true); };
        player.onError = (message: string) => { log = message || log; finish("error"); };
        if (!player.setSource(url)) { finish("error"); return; }
        player.play();
      });
      if (playSeqRef.current !== seq || outcome === "stale") return;
      if (outcome === "ok") {
        sourceIdRef.current = attempt >= 0 ? enabled[attempt].id : "";
        setSourceName(via);
        loadedKeyRef.current = songKey(song);
        failStreakRef.current = 0;
        await keepAlive(true);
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
    }
    loadingRef.current = false;
    setLoading(false);
    setPlaying(false);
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
    const enabled = sourcesRef.current.filter((m) => m.enabled);
    if (!enabled.length) { setStatus("没有可用音源，先导入音源脚本"); try { props?.diag?.("音乐手动切源：没有启用音源"); } catch {} return; }
    const curIdx = enabled.findIndex((m) => m.id === sourceIdRef.current);
    const fromName = curIdx >= 0 ? enabled[curIdx].name : (sourceName || "平台直链兜底");
    const target = enabled[(curIdx + 1) % enabled.length];
    const resumeAt = Math.max(0, Number(playerRef.current?.currentTime) || positionRef.current || 0);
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
    const song = currentRef.current;
    if (!song) return;
    const player = playerRef.current;
    if (!player || loadedKeyRef.current !== songKey(song)) {
      playSong(song, queueRef.current);
      return;
    }
    if (playing) {
      player.pause();
      setPlaying(false);
      keepAlive(false);
      updateNowPlaying(song, false, player.currentTime || 0, player.duration || durationRef.current);
    } else {
      ensureAudioSession().then(async () => {
        await keepAlive(true);
        player.play();
        setPlaying(true);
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
    playSong(q[idx], q);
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
      const player = playerRef.current;
      if (player) player.pause();
      setPlaying(false);
      keepAlive(false);
      setSleepMin(0);
      setStatus("睡眠定时到了，已暂停播放");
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
      const player = playerRef.current;
      const song = currentRef.current;
      if (!player || !song) return;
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
        if (!playingRef.current) { playingRef.current = true; setPlaying(true); }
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
    return () => {
      clearInterval(timer);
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

  async function importCode(code: string) {
    if (importing) return;
    setImporting(true);
    setStatus("正在验证音源脚本…");
    try {
      const meta = await importSourceFromCode(code);
      setSources(loadMetas());
      setStatus(`已导入音源「${meta.name}」，支持 ${meta.platforms.map((p) => PLATFORM_NAMES[p as Platform] || p).join(" / ") || "未知平台"}`);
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
  // 主界面右下角转圈小唱片浮标状态同步
  useEffect(() => {
    try { props.onPlaybackState?.(current ? { title: current.name, img: current.img || "", playing } : null); } catch {}
  }, [current, playing]);

  const miniPlayer = current ? (
    <HStack spacing={10} padding={{ horizontal: 10, vertical: 4 }}>
      <MiniDisc url={current.img} playing={playing && props.active !== false} />
      <Button action={() => setShowPlayer(true)}>
        <VStack alignment="leading" spacing={2}>
          <Text font={14} fontWeight="semibold" foregroundStyle={PRIMARY} lineLimit={1}>{current.name}</Text>
          <Text font={12} foregroundStyle={SECONDARY} lineLimit={1}>
            {loading ? (status || "解析播放地址中…") : `${current.singer}${sourceName ? ` · 音源 ${sourceName}` : ""} · ${fmtInterval(position)} / ${fmtInterval(duration || current.intervalSec)}`}
          </Text>
        </VStack>
      </Button>
      <Spacer />
      <Button
        systemImage={loading ? "hourglass" : playing ? "pause.fill" : "play.fill"}
        action={togglePlay}
      />
      <Button systemImage="arrow.triangle.2.circlepath" action={switchSource} />
      <Button systemImage="forward.fill" action={() => next(false)} />
    </HStack>
  ) : (
    <HStack spacing={10} padding={{ horizontal: 12, vertical: 4 }}>
      <Image
        systemName="music.note"
        foregroundStyle="white"
        frame={{ width: 34, height: 34 }}
        background={grad("#7C5CFF", "#FF5C8A")}
      />
      <VStack alignment="leading" spacing={2}>
        <Text font={15} fontWeight="semibold" foregroundStyle={PRIMARY}>未在播放</Text>
        <Text font={12} foregroundStyle={SECONDARY}>点一首歌开始听</Text>
      </VStack>
      <Spacer />
      <Button title="去搜索" systemImage="magnifyingglass" action={() => setPage("search")} />
    </HStack>
  );

  return (
    <TabView
      selection={selection}
      tabBarMinimizeBehavior="never"
      tint={ACCENT}
      tabViewBottomAccessory={miniPlayer}
      fullScreenCover={{
            isPresented: showPlayer,
            onChanged: setShowPlayer,
            content: (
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
            ),
          }}
    >
        <Tab title="返回" systemImage="chevron.left" value="back">
          <NavigationStack>
            <MusicBackGate sel={selection} onBack={exitApp} />
          </NavigationStack>
        </Tab>
        <Tab title="发现" systemImage="sparkles" value="discover">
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
        </Tab>
        <Tab title="搜索" systemImage="magnifyingglass" value="search">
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
        </Tab>
        <Tab title="歌单" systemImage="music.note.list" value="library">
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
                        const parsed = parsePlaylistLink(text);
                        if (!parsed) {
                          setStatus("没识别出歌单链接，目前支持网易云 / QQ 音乐歌单链接");
                          return;
                        }
                        try {
                          const r =
                            parsed.source === "tx"
                              ? await qqPlaylistSongs(parsed.id)
                              : await wyPlaylistSongs(parsed.id);
                          if (!r.songs.length) {
                            setStatus("这个歌单没有导入到歌曲，链接可能已失效");
                            return;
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
                          setStatus(`已导入歌单「${r.name}」，共 ${r.songs.length} 首`);
                        } catch (e: any) {
                          setStatus(`歌单导入失败：${e?.message || e}`);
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
                      onClearHistory={() => {
                        persistHistory([]);
                        setStatus("播放历史已清空");
                      }}
                    />
          </NavigationStack>
        </Tab>
        <Tab title="我的" systemImage="person.crop.circle" value="profile">
          <NavigationStack>
            <ProfilePage
                      sources={sources}
                      quality={quality}
                      setQuality={setQuality}
                      importing={importing}
                      status={status}
                      onExit={exitApp}
                      onImportUrl={importUrl}
                      onImportCode={importCode}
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
        </Tab>
    </TabView>
  );
}
