export const PLATFORM_NAMES = { kw: "酷我", wy: "网易云", tx: "QQ音乐", kg: "酷狗", mg: "咪咕" };
const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
export async function httpText(url, init, timeoutMs = 15e3) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: init?.method || "GET",
      headers: { "User-Agent": UA, ...(init?.headers || {}) },
      body: init?.body,
      signal: ctrl.signal,
    });
    return await res.text();
  } finally {
    clearTimeout(timer);
      // 给异步 inited 一点时间；timer 到期 finish
  }
}
export async function httpJson(url, init, timeoutMs = 15e3) {
  const text = await httpText(url, init, timeoutMs);
  return JSON.parse(text);
}
export function fmtInterval(sec) {
  if (!sec || !isFinite(sec)) return "--:--";
  sec = Math.round(sec);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
function cleanName(s) {
  return String(s || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, "")
    .trim();
}
function https(url) {
  return String(url || "").replace(/^http:\/\//, "https://");
}
async function searchWy(keyword, page, limit) {
  const body = new URLSearchParams({
    s: keyword,
    type: "1",
    offset: String((page - 1) * limit),
    limit: String(limit),
    total: "true",
  }).toString();
  const j = await httpJson("https://music.163.com/api/cloudsearch/pc", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: "https://music.163.com/" },
    body,
  });
  const songs = j?.result?.songs || [];
  return songs.map((s) => {
    const types = [];
    const priv = s.privilege || {};
    if (priv.maxbr >= 999e3) types.push({ type: "flac" });
    types.push({ type: "320k" }, { type: "128k" });
    return {
      source: "wy",
      id: String(s.id),
      songmid: String(s.id),
      name: cleanName(s.name),
      singer: (s.ar || []).map((a) => a.name).join(" / "),
      albumName: s.al?.name || "",
      albumId: String(s.al?.id || ""),
      img: https(s.al?.picUrl || ""),
      intervalSec: Math.round((s.dt || 0) / 1e3),
      interval: fmtInterval((s.dt || 0) / 1e3),
      types,
    };
  });
}
async function searchKw(keyword, page, limit) {
  const qs = new URLSearchParams({
    client: "kt",
    all: keyword,
    pn: String(page - 1),
    rn: String(limit),
    uid: "794762570",
    ver: "kwplayer_ar_9.3.0.1",
    vipver: "1",
    show_copyright_off: "1",
    newver: "1",
    ft: "music",
    cluster: "0",
    strategy: "2012",
    encoding: "utf8",
    rformat: "json",
    vermerge: "1",
    mobi: "1",
    issubtitle: "1",
  }).toString();
  const text = await httpText(`http://search.kuwo.cn/r.s?${qs}`);
  const j = JSON.parse(text.replace(/'/g, '"'));
  return (j.abslist || []).map((s) => {
    const rid = String(s.MUSICRID || "").replace("MUSIC_", "");
    const info = String(s.N_MINFO || "");
    const types = [];
    if (/format:flac/.test(info)) types.push({ type: "flac" });
    if (/bitrate:320/.test(info)) types.push({ type: "320k" });
    types.push({ type: "128k" });
    const pic = s.web_albumpic_short
      ? `https://img1.kuwo.cn/star/albumcover/${s.web_albumpic_short}`
      : s.web_artistpic_short
        ? `https://img1.kuwo.cn/star/starheads/${s.web_artistpic_short}`
        : "";
    return {
      source: "kw",
      id: rid,
      songmid: rid,
      name: cleanName(s.SONGNAME),
      singer: cleanName(s.ARTIST),
      albumName: cleanName(s.ALBUM),
      albumId: String(s.ALBUMID || ""),
      img: pic,
      intervalSec: Number(s.DURATION) || 0,
      interval: fmtInterval(Number(s.DURATION) || 0),
      types,
    };
  });
}
async function searchTx(keyword, page, limit) {
  const qs = new URLSearchParams({
    ct: "24",
    qqmusic_ver: "1298",
    new_json: "1",
    remoteplace: "txt.yqq.song",
    t: "0",
    aggr: "1",
    cr: "1",
    catZhida: "1",
    lossless: "0",
    flag_qc: "0",
    p: String(page),
    n: String(limit),
    w: keyword,
    g_tk: "5381",
    loginUin: "0",
    hostUin: "0",
    format: "json",
    inCharset: "utf8",
    outCharset: "utf-8",
    notice: "0",
    platform: "yqq.json",
    needNewCode: "0",
  }).toString();
  const j = await httpJson(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?${qs}`, {
    headers: { Referer: "https://y.qq.com/portal/player.html" },
  });
  const list = j?.data?.song?.list || [];
  return list.map((s) => {
    const file = s.file || {};
    const types = [];
    if (file.size_flac) types.push({ type: "flac", size: String(file.size_flac) });
    if (file.size_320mp3) types.push({ type: "320k", size: String(file.size_320mp3) });
    if (file.size_128mp3) types.push({ type: "128k", size: String(file.size_128mp3) });
    if (!types.length) types.push({ type: "128k" });
    const albumMid = s.album?.mid || "";
    return {
      source: "tx",
      id: String(s.mid || s.id || ""),
      songmid: String(s.mid || ""),
      strMediaMid: file.media_mid || "",
      albumMid,
      name: cleanName(s.name),
      singer: (s.singer || []).map((a) => a.name).join(" / "),
      albumName: s.album?.name || "",
      albumId: String(s.album?.id || ""),
      img: albumMid ? `https://y.gtimg.cn/music/photo_new/T002R800x800M000${albumMid}.jpg` : "",
      intervalSec: Number(s.interval) || 0,
      interval: fmtInterval(Number(s.interval) || 0),
      types,
    };
  });
}
async function searchKg(keyword, page, limit) {
  const qs = new URLSearchParams({
    keyword,
    page: String(page),
    pagesize: String(limit),
    userid: "-1",
    clientver: "",
    platform: "WebFilter",
    tag: "em",
    filter: "2",
    iscorrection: "1",
    privilege_filter: "0",
  }).toString();
  const j = await httpJson(`https://songsearch.kugou.com/song_search_v2?${qs}`, {
    headers: { Referer: "https://www.kugou.com/" },
  });
  const list = j?.data?.lists || [];
  return list.map((s) => {
    const types = [];
    if (s.SQFileHash) types.push({ type: "flac", hash: s.SQFileHash, size: String(s.SQFileSize || "") });
    if (s.HQFileHash) types.push({ type: "320k", hash: s.HQFileHash, size: String(s.HQFileSize || "") });
    types.push({ type: "128k", hash: s.FileHash, size: String(s.FileSize || "") });
    return {
      source: "kg",
      id: String(s.Audioid || s.FileHash || ""),
      songmid: String(s.Audioid || ""),
      hash: s.FileHash || "",
      name: cleanName(s.SongName),
      singer: cleanName(s.SingerName),
      albumName: cleanName(s.AlbumName),
      albumId: String(s.AlbumID || ""),
      img: https(String(s.Image || "").replace("{size}", "240")),
      intervalSec: Number(s.Duration) || 0,
      interval: fmtInterval(Number(s.Duration) || 0),
      types,
    };
  });
}
async function searchMg(keyword, page, limit) {
  const j = await httpJson(
    `https://app.c.nf.migu.cn/bmw/search/song/v1.0?text=${encodeURIComponent(keyword)}&pageNo=${page}&pageSize=${limit}`,
    { headers: { Referer: "https://music.migu.cn/" } },
  );
  const items = j?.data?.items || [];
  return items
    .map((it) => {
      const s = it.song || it;
      const types = [];
      for (const f of s.audioFormats || []) {
        const rate = String(f.formatType || "");
        if (rate === "ZQ" || rate === "SQ") types.push({ type: "flac" });
        else if (rate === "HQ") types.push({ type: "320k" });
        else if (rate === "PQ") types.push({ type: "128k" });
      }
      if (!types.length) types.push({ type: "128k" });
      const raw = s.img2 || s.img1 || s.img3 || "";
      const img = raw ? (raw.startsWith("http") ? raw : "https://d.musicapp.migu.cn" + raw) : "";
      return {
        source: "mg",
        id: String(s.copyrightId || s.songId || ""),
        songmid: String(s.copyrightId || ""),
        copyrightId: String(s.copyrightId || ""),
        name: cleanName(s.songName || s.name),
        singer: (s.singerList || []).map((a) => a.name).join(" / "),
        albumName: s.album || s.albumName || "",
        albumId: String(s.albumId || ""),
        img: https(img),
        intervalSec: Number(s.duration) || 0,
        interval: fmtInterval(Number(s.duration) || 0),
        types,
        lrcUrl: s.lrcUrl || "",
      };
    })
    .filter((s) => s.id && s.name);
}
export async function searchSongs(platform, keyword, page = 1, limit = 30) {
  switch (platform) {
    case "wy":
      return searchWy(keyword, page, limit);
    case "kw":
      return searchKw(keyword, page, limit);
    case "tx":
      return searchTx(keyword, page, limit);
    case "kg":
      return searchKg(keyword, page, limit);
    case "mg":
      return searchMg(keyword, page, limit);
  }
}
export async function hotWords() {
  try {
    const text = await httpText(
      "http://hotword.kuwo.cn/hotword.s?prod=kwplayer_ar_9.3.0.1&corp=kuwo&newver=2&pcmp4=1&notrace=0&uid=794762570",
    );
    return text
      .replace(/^TEXT=/, "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20);
  } catch {
    return [];
  }
}
export async function hotPlaylists(limit = 30) {
  const j = await httpJson(
    `https://music.163.com/api/playlist/list?cat=${encodeURIComponent("全部")}&order=hot&offset=0&limit=${limit}`,
    { headers: { Referer: "https://music.163.com/" } },
  );
  return (j.playlists || []).map((p) => ({
    id: String(p.id),
    name: p.name,
    img: https(p.coverImgUrl || ""),
    playCount: p.playCount,
    trackCount: p.trackCount,
    source: "wy",
  }));
}
export const CHARTS = [
  { id: "19723756", name: "飙升榜" },
  { id: "3779629", name: "新歌榜" },
  { id: "3778678", name: "热歌榜" },
  { id: "2884035", name: "原创榜" },
];
export async function wyPlaylistSongs(id) {
  const j = await httpJson(`https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(String(id || ""))}&n=1000`, {
    headers: { Referer: "https://music.163.com/" },
  });
  // 接口明确报错（歌单不存在/未公开等）要带错误码抛出，不能伪装成空歌单，
  // 否则导入侧只看到「没生效」，诊断日志也无从判断是链接错还是接口拒。
  const code = Number(j?.code);
  if (code && code !== 200) {
    const err: any = new Error(`网易云歌单接口返回 ${code}，歌单可能不存在或未公开`);
    err.code = `wy-${code}`;
    throw err;
  }
  const pl = j.playlist || {};
  let tracks = pl.tracks || [];
  // v6 详情 tracks 只回前 10 首（实测 trackCount=24 只回 10），数量对不上；
  // 用 trackIds 全量 id 走 v3 歌曲详情批量补齐（实测 24/24）。
  const trackIds = (pl.trackIds || []).map((t) => t.id).filter(Boolean);
  if (trackIds.length > tracks.length) {
    try {
      const c = encodeURIComponent(JSON.stringify(trackIds.map((tid) => ({ id: tid }))));
      const j2 = await httpJson(`https://music.163.com/api/v3/song/detail?c=${c}`, {
        headers: { Referer: "https://music.163.com/" },
      });
      if ((j2.songs || []).length > tracks.length) tracks = j2.songs;
    } catch {
      // 补齐失败保留已有 tracks，不让详情整体失败。
    }
  }
  const privs = j.privileges || [];
  const songs = tracks.map((s, i) => {
    const priv = privs[i] || {};
    const types = [];
    if ((priv.maxbr || 0) >= 999e3) types.push({ type: "flac" });
    types.push({ type: "320k" }, { type: "128k" });
    return {
      source: "wy",
      id: String(s.id),
      songmid: String(s.id),
      name: cleanName(s.name),
      singer: (s.ar || []).map((a) => a.name).join(" / "),
      albumName: s.al?.name || "",
      albumId: String(s.al?.id || ""),
      img: https(s.al?.picUrl || ""),
      intervalSec: Math.round((s.dt || 0) / 1e3),
      interval: fmtInterval((s.dt || 0) / 1e3),
      types,
    };
  });
  return { name: pl.name || "歌单", img: https(pl.coverImgUrl || ""), songs, trackCount: pl.trackCount || songs.length };
}
// 歌单分享链接解析。真实分享形态远不止桌面版 playlist?id= 一种：
// 网易云有 y.music.163.com/m/playlist、#/playlist、163cn.tv 短链；
// QQ 有 n/ryqq(_v2)/playlist、n2/.../taoge.html?id=、playlist.html?playlistId=、
// base/fcgi-bin/u?__= 短链；且常混在「【歌单】… 链接 (@平台)」分享文案里。
// 旧写法用 [^0-9]* 跨段匹配：ryqq_v2 / n2 里的数字会让 QQ 链接整体匹配失败，
// taoge.html 又不含 playlist 字样，短链没有数字 id——这些形态一律返回 null，
// 表现为「导入歌单没生效」。另外 playlist?userid=…&id=… 会把 userid 误当歌单 id，
// song?id= 单曲链接也会被误认成歌单。故改为按链接逐个结构化解析：
// 只认歌单路径段，id 只取路径段或名为 id/playlistId/disstid 的参数。
function normalizeLinkText(text) {
  let t = String(text || "")
    .replace(/&amp;/gi, "&")
    .replace(/&#38;/g, "&")
    .replace(/\\\//g, "/")
    .replace(/＆/g, "&")
    .replace(/？/g, "?")
    .replace(/[​‌‍﻿]/g, "");
  // 整段被 URL 编码过的分享文案（https%3A%2F%2F…playlist%3Fid%3D…）先解码再解析；
  // 解码失败（文案里有裸 %）就保留原文，不让解析整体失败。
  if (/%3a%2f%2f|%2fplaylist|%3fid%3d/i.test(t)) {
    try {
      t = decodeURIComponent(t);
    } catch {}
  }
  return t;
}
// 从分享文案里逐个切出候选链接串（空白/引号/尖括号分隔），保留各自在原文中的
// 位置：文案里同时出现两个平台链接时取先出现的那个，不按平台优先级抢。
function linkTokens(t) {
  const out = [];
  const re = /[^\s"'<>]+/g;
  let m = null;
  while ((m = re.exec(t)) !== null) out.push({ token: m[0], index: m.index });
  return out;
}
function playlistCandidateFromToken(token, index) {
  const lower = token.toLowerCase();
  const wyAt = lower.indexOf("music.163.com");
  const wyBareAt = wyAt >= 0 ? wyAt : lower.indexOf("163.com");
  if (wyBareAt >= 0 && lower.indexOf("playlist") >= 0) {
    // 路径式 playlist/123 优先；参数式只认名为 id/playlistId 的参数，
    // 避免 userid/creatorId 在 id 前面时被误抓（旧写法的实际 bug）。
    const m =
      lower.match(/playlist(?:\.html)?\/(\d{4,})/) ||
      lower.match(/[?&#](?:playlistid|id)=(\d{4,})/);
    if (m) return { source: "wy", id: m[1], shape: "wy-playlist", index: index + wyBareAt };
    return null;
  }
  const txAt = lower.indexOf("y.qq.com");
  if (txAt >= 0) {
    let m = null;
    let shape = "tx-playlist";
    if (lower.indexOf("taoge") >= 0) {
      // QQ 分享页：i.y.qq.com/n2/m/share/details/taoge.html?id=…（无 playlist 字样）
      shape = "tx-taoge";
      m = lower.match(/[?&#](?:id|disstid|dissid|playlistid)=(\d{4,})/);
    } else if (lower.indexOf("playlist") >= 0 || lower.indexOf("playsquare") >= 0) {
      // 桌面/移动歌单页：n/ryqq/playlist/…、n/ryqq_v2/playlist/…、
      // n3/.../playlist.html?playlistId=…、playsquare/…
      shape = lower.indexOf("/ryqq") >= 0 ? "tx-ryqq" : "tx-playlist";
      m =
        lower.match(/(?:playlist|playsquare)(?:\.html)?\/(\d{4,})/) ||
        lower.match(/[?&#](?:playlistid|disstid|dissid|id)=(\d{4,})/);
    }
    if (m) return { source: "tx", id: m[1], shape, index: index + txAt };
    return null;
  }
  return null;
}
export function parsePlaylistLink(text) {
  const t = normalizeLinkText(text);
  let best = null;
  for (const { token, index } of linkTokens(t)) {
    const cand = playlistCandidateFromToken(token, index);
    if (cand && (!best || cand.index < best.index)) best = cand;
  }
  if (best) return { source: best.source, id: best.id, shape: best.shape };
  // 纯数字按网易云歌单 id 处理（旧行为保留，方便手动填 id）。
  if (/^\d{5,}$/.test(t.trim())) return { source: "wy", id: t.trim(), shape: "bare-id" };
  return null;
}
// 短链识别：本身不带歌单 id，必须联网跟随重定向才能解析（见 resolvePlaylistLink）。
// 只认两个平台的官方短链域名，粘贴的任意链接不会被拿去请求。
function shortPlaylistLink(text) {
  const t = normalizeLinkText(text);
  let m = t.match(/(?:https?:\/\/)?163cn\.tv\/[A-Za-z0-9_-]+/i);
  if (m) {
    const url = /^https?:\/\//i.test(m[0]) ? m[0] : `https://${m[0]}`;
    return { source: "wy", url, shape: "wy-short" };
  }
  m = t.match(/(?:https?:\/\/)?((?:[a-z0-9-]+\.)?y\.qq\.com)\/base\/fcgi-bin\/u\?__=([A-Za-z0-9_-]+)/i);
  if (m) return { source: "tx", url: `https://${m[1].toLowerCase()}/base/fcgi-bin/u?__=${m[2]}`, shape: "tx-short" };
  m = t.match(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)?y\.qq\.com\/t\/[A-Za-z0-9_-]+/i);
  if (m) {
    const url = /^https?:\/\//i.test(m[0]) ? m[0] : `https://${m[0]}`;
    return { source: "tx", url, shape: "tx-short" };
  }
  return null;
}
// 链接形态分类，只供诊断日志/失败提示用：只记形态与平台，不记完整链接和 id。
export function playlistLinkShape(text) {
  const parsed = parsePlaylistLink(text);
  if (parsed) return parsed.shape;
  const short = shortPlaylistLink(text);
  if (short) return short.shape;
  const lower = normalizeLinkText(text).toLowerCase();
  if (lower.indexOf("163.com") >= 0 || lower.indexOf("163cn.tv") >= 0) return "wy-non-playlist";
  if (lower.indexOf("y.qq.com") >= 0) return "tx-non-playlist";
  return "unknown";
}
// 短链落地页 HTML 里提取歌单：优先 canonical/og:url/meta 刷新/脚本跳转里的
// 完整歌单链接（最可信），再退到页面 JSON 里的歌单 id 字段，最后才扫全文链接
// （页面里可能混有推荐歌单，故全文扫只作兜底且限定同平台）。
function parsePlaylistFromHtml(html, hintSource) {
  const text = normalizeLinkText(String(html || "").slice(0, 512 * 1024));
  const headUrls = [];
  const urlRe = /(?:canonical|og:url|refresh|location(?:\.href|\.replace)?)[^"'<>]{0,200}?["'](https?:\/\/[^"']+)["']/gi;
  let m = null;
  while ((m = urlRe.exec(text)) !== null) headUrls.push(m[1]);
  for (const u of headUrls) {
    const p = parsePlaylistLink(u);
    if (p && p.source === hintSource) return p;
  }
  const idRe =
    hintSource === "tx"
      ? /["']?(?:disstid|dissid|playlistId)["']?\s*[:=]\s*["']?(\d{4,})/i
      : /["']?playlistId["']?\s*[:=]\s*["']?(\d{4,})/i;
  m = text.match(idRe);
  if (m) return { source: hintSource, id: m[1], shape: hintSource === "tx" ? "tx-playlist" : "wy-playlist" };
  const p = parsePlaylistLink(text);
  return p && p.source === hintSource ? p : null;
}
// 导入入口：先同步解析完整链接；只有短链时才联网跟随重定向——
// 依次看 fetch 的最终 URL、Location 头、落地页 HTML 里的歌单链接。
// 失败返回 null 并通过 onLog 记录脱敏原因（形态/平台/长度/状态码/错误名，
// 不记完整链接与 id），调用方据此给用户明确提示而不是静默没生效。
export async function resolvePlaylistLink(text, onLog) {
  const direct = parsePlaylistLink(text);
  if (direct) return direct;
  const short = shortPlaylistLink(text);
  if (!short) return null;
  const len = String(text || "").length;
  let url = short.url;
  for (let hop = 0; hop < 5; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15e3);
    let res = null;
    try {
      res = await fetch(url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
    } catch (e) {
      onLog?.(`音乐导入歌单短链请求失败 shape=${short.shape} source=${short.source} len=${len} err=${e?.name || "Error"}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
    const finalUrl = String(res?.url || "");
    if (finalUrl && finalUrl !== url) {
      const fromFinal = parsePlaylistLink(finalUrl);
      if (fromFinal && fromFinal.source === short.source) return { ...fromFinal, shape: short.shape };
      // 短链最终落在单曲/专辑等非歌单页：这是单曲分享，直接判失败，
      // 不能再扫落地页 HTML——页面里的推荐歌单链接会被误当成分享目标。
      if (playlistLinkShape(finalUrl).endsWith("-non-playlist")) {
        onLog?.(`音乐导入歌单短链未解析 shape=${short.shape} source=${short.source} len=${len} status=${Number(res?.status) || 0} finalShape=${playlistLinkShape(finalUrl)}`);
        return null;
      }
    }
    // 宿主 fetch 若不自动跟随重定向，会把 3xx 原样返回：手动跟 Location 再试。
    let loc = "";
    try {
      loc = String(res?.headers?.get?.("location") || "");
    } catch {}
    if (loc) {
      const fromLoc = parsePlaylistLink(loc);
      if (fromLoc && fromLoc.source === short.source) return { ...fromLoc, shape: short.shape };
      if (/^https?:\/\//i.test(loc) && loc !== url) {
        url = loc;
        continue;
      }
    }
    let html = "";
    try {
      html = await res.text();
    } catch {}
    const fromHtml = parsePlaylistFromHtml(html, short.source);
    if (fromHtml) return { ...fromHtml, shape: short.shape };
    onLog?.(
      `音乐导入歌单短链未解析 shape=${short.shape} source=${short.source} len=${len} status=${Number(res?.status) || 0} finalShape=${playlistLinkShape(finalUrl)}`,
    );
    return null;
  }
  onLog?.(`音乐导入歌单短链重定向过多 shape=${short.shape} source=${short.source} len=${len}`);
  return null;
}
export async function qqPlaylistSongs(id, countOnly = false) {
  // 详情接口一次返回全部歌曲（实测 total_song_num=66 与 songlist 长度一致）；
  // 大歌单若 cur_song_num < total_song_num，用 song_begin 分页补齐。
  let begin = 0;
  let cd = {};
  const raw = [];
  for (let page = 0; page < 20; page++) {
    const url = `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&disstid=${encodeURIComponent(String(id || ""))}&song_begin=${begin}&song_num=${countOnly ? 1 : 500}&format=json&g_tk=5381&loginUin=0&hostUin=0&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0`;
    const j = await httpJson(url, { headers: { Referer: "https://y.qq.com/" } });
    // 同网易云：接口明确报错要带错误码抛出，不伪装成空歌单（见 wyPlaylistSongs）。
    const code = Number(j?.code);
    if (page === 0 && code) {
      const err: any = new Error(`QQ 歌单接口返回 ${code}，歌单可能不存在或未公开`);
      err.code = `tx-${code}`;
      throw err;
    }
    cd = (j.cdlist || [])[0] || {};
    const batch = cd.songlist || [];
    raw.push(...batch);
    const total = Number(cd.total_song_num || cd.songnum) || raw.length;
    // 只取数量时第一页的 total_song_num 已够，不再分页拉全量歌曲。
    if (countOnly || !batch.length || raw.length >= total) break;
    begin = raw.length;
  }
  const songs = raw
    .map((s) => {
      const file = s.file || {};
      const types = [];
      if (file.size_flac || s.sizeflac) types.push({ type: "flac" });
      if (file.size_320mp3 || s.size320) types.push({ type: "320k" });
      types.push({ type: "128k" });
      const albumMid = s.album?.mid || s.albummid || "";
      const mid = s.mid || s.songmid || "";
      return {
        source: "tx",
        id: String(mid),
        songmid: String(mid),
        strMediaMid: file.media_mid || s.strMediaMid || "",
        albumMid,
        name: cleanName(s.name || s.title || s.songname),
        singer: (s.singer || []).map((a) => a.name).join(" / "),
        albumName: s.album?.name || s.albumname || "",
        albumId: String(s.album?.id || s.albumid || ""),
        img: albumMid ? `https://y.gtimg.cn/music/photo_new/T002R800x800M000${albumMid}.jpg` : "",
        intervalSec: Number(s.interval) || 0,
        interval: fmtInterval(Number(s.interval) || 0),
        types,
      };
    })
    .filter((s) => s.id && s.name);
  return { name: cd.dissname || "QQ歌单", img: https(cd.logo || ""), songs, trackCount: Number(cd.total_song_num || cd.songnum) || songs.length };
}
export function parseLrc(lrc) {
  const lines = [];
  for (const raw of String(lrc || "").split("\n")) {
    const tags: any[] = [];
    const tagRe = /\[(\d+):(\d+(?:\.\d+)?)\]/g;
    let tagM: any = null;
    while ((tagM = tagRe.exec(raw)) !== null) tags.push(tagM);
    if (!tags.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, "").trim();
    for (const t of tags) {
      lines.push({ time: Number(t[1]) * 60 + Number(t[2]), text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}
export async function fetchLyric(song) {
  try {
    if (song.source === "wy") {
      const j = await httpJson(`https://music.163.com/api/song/lyric?id=${song.id}&lv=-1&kv=-1&tv=-1`, {
        headers: { Referer: "https://music.163.com/" },
      });
      return parseLrc(j?.lrc?.lyric || "");
    }
    if (song.source === "tx" && song.songmid) {
      const j = await httpJson(
        `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${song.songmid}&format=json&nobase64=1`,
        { headers: { Referer: "https://y.qq.com/portal/player.html" } },
      );
      return parseLrc(j?.lyric || "");
    }
    if (song.source === "kg" && song.hash) {
      const kw = encodeURIComponent(`${song.name} ${song.singer}`);
      const j = await httpJson(
        `http://lyrics.kugou.com/search?ver=1&man=yes&client=mobi&keyword=${kw}&hash=${song.hash}&timelength=${song.intervalSec * 1e3}`,
      );
      const cand = (j.candidates || [])[0];
      if (cand) {
        const d = await httpJson(
          `http://lyrics.kugou.com/download?ver=1&client=mobi&id=${cand.id}&accesskey=${cand.accesskey}&fmt=lrc&charset=utf8`,
        );
        if (d.content) {
          const text = decodeURIComponent(escape(atob(d.content)));
          return parseLrc(text);
        }
      }
      return [];
    }
    if (song.source === "mg" && song.lrcUrl) {
      const text = await httpText(song.lrcUrl);
      return parseLrc(text);
    }
  } catch {
    return [];
  }
  return [];
}
export async function directUrl(song, quality) {
  try {
    if (song.source === "kw") {
      const br = quality === "flac" ? "2000kflac" : quality === "320k" ? "320kmp3" : "128kmp3";
      const text = await httpText(
        `http://antiserver.kuwo.cn/anti.s?format=mp3&rid=MUSIC_${song.id}&type=convert_url3&br=${br}&agent=iPhone&callback=getlink&jpcallback=getlink.mp3`,
      );
      const m = text.match(/"url"\s*:\s*"([^"]+)"/);
      if (m) return https(m[1].replace(/\\\//g, "/"));
    }
    if (song.source === "wy") {
      return `https://music.163.com/song/media/outer/url?id=${song.id}.mp3`;
    }
  } catch {}
  return null;
}
const Storage = globalThis.Storage;
const FileManager = globalThis.FileManager;
const META_KEY = "vpMusic_lx_sources_v1";
// 音乐源统一放 Documents/VPlayer/music-sources（与源库/直播/网盘同树），
// 旧版独立目录 Documents/vplayer-music-sources 首次访问自动迁移（只补缺失，不覆盖）。
function sourceDir() {
  const docs = FileManager.documentsDirectory;
  return `${docs}/VPlayer/music-sources`;
}
function legacySourceDir() {
  const docs = FileManager.documentsDirectory;
  return `${docs}/vplayer-music-sources`;
}
let dirReady = null;
async function ensureDir() {
  if (dirReady) return dirReady;
  dirReady = (async () => {
    try {
      const dir = sourceDir();
      if (!(await FileManager.exists(dir))) await FileManager.createDirectory(dir, true);
      // 旧目录迁移：逐个文件补到新目录，已存在的跳过；旧目录保留不删（可回滚）。
      const legacy = legacySourceDir();
      if (await FileManager.exists(legacy)) {
        const names = await FileManager.readDirectory(legacy).catch(() => []);
        for (const name of names || []) {
          const base = String(name).split("/").pop();
          if (!base || !/\.js$/i.test(base)) continue;
          const dst = `${dir}/${base}`;
          if (await FileManager.exists(dst)) continue;
          const body = await FileManager.readAsString(`${legacy}/${base}`).catch(() => null);
          if (body != null) await FileManager.writeAsString(dst, body);
        }
      }
    } catch {}
  })();
  return dirReady;
}
export function loadMetas() {
  try {
    const v = Storage.get(META_KEY);
    // 深拷贝：Storage 返回对象可能被宿主冻结，调用方又会改 metas
    // 数组/条目（enabled/platform），直改会抛 readonly 或串改存档。
    if (Array.isArray(v)) return JSON.parse(JSON.stringify(v));
  } catch {}
  return [];
}
export function saveMetas(metas) {
  try {
    Storage.set(META_KEY, metas);
  } catch {}
  // 元数据同步镜像到 VPlayer/music-sources/metas.json：Storage 读不到时
  // 备份导出仍能从文件恢复链接+启用状态（此前只存 Storage 是备份漏音源的隐患）。
  void (async () => {
    try {
      await ensureDir();
      await FileManager.writeAsString(`${sourceDir()}/metas.json`, JSON.stringify(metas || []));
    } catch {}
  })();
}
async function loadMetasFromFile() {
  try {
    await ensureDir();
    const text = await FileManager.readAsString(`${sourceDir()}/metas.json`);
    const v = JSON.parse(String(text || "[]"));
    if (Array.isArray(v)) return v;
  } catch {}
  return [];
}
async function saveScript(id, code) {
  await ensureDir();
  await FileManager.writeAsString(`${sourceDir()}/${id}.js`, code);
}
async function readScript(id) {
  await ensureDir();
  try {
    return await FileManager.readAsString(`${sourceDir()}/${id}.js`);
  } catch {
    try {
      return await FileManager.readAsString(`${legacySourceDir()}/${id}.js`);
    } catch {
      return null;
    }
  }
}
export async function deleteScriptFile(id) {
  try {
    await FileManager.remove(`${sourceDir()}/${id}.js`);
  } catch {}
  try {
    await FileManager.remove(`${legacySourceDir()}/${id}.js`);
  } catch {}
}
export function parseScriptInfo(code) {
  const head = code.slice(0, 4e3);
  const get = (key) => {
    const m = head.match(new RegExp(`@${key}\\s+([^\\n\\r*]+)`));
    return m ? m[1].trim() : "";
  };
  return {
    name: get("name") || "未命名音源",
    description: get("description"),
    version: get("version"),
    author: get("author"),
    homepage: get("homepage"),
  };
}
function nodeRequire(name) {
  try {
    const req = typeof require !== "undefined" ? require : globalThis.require;
    return req ? req(name) : null;
  } catch {
    return null;
  }
}
function toBuffer(input) {
  const B = globalThis.Buffer;
  if (B) {
    if (typeof input === "string") return B.from(input, "utf8");
    if (input instanceof Uint8Array) return B.from(input);
    if (Array.isArray(input)) return B.from(input);
    if (input && typeof input === "object" && input.type === "Buffer") return B.from(input.data);
  }
  return input;
}
function bufferLike(bytes) {
  const u = new Uint8Array(bytes);
  const B = globalThis.Buffer;
  u.toString = (enc) => {
    if (B) return B.from(u).toString(enc || "utf8");
    if (enc === "hex")
      return Array.from(u)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    if (enc === "base64") {
      let s = "";
      u.forEach((b) => (s += String.fromCharCode(b)));
      return btoa(s);
    }
    return new TextDecoder().decode(u);
  };
  u.join = (sep) => Array.prototype.join.call(u, sep ?? ",");
  return u;
}
function makeUtils() {
  const nc = nodeRequire("node:crypto");
  const nz = nodeRequire("node:zlib");
  const B = globalThis.Buffer;
  return {
    buffer: {
      from(input, encoding) {
        if (B) {
          const buf =
            typeof input === "string"
              ? B.from(input, encoding === "base64" ? "base64" : encoding === "hex" ? "hex" : "utf8")
              : B.from(input);
          return Array.from(buf);
        }
        if (typeof input === "string") return Array.from(new TextEncoder().encode(input));
        return Array.from(input || []);
      },
      bufToString(buf, encoding) {
        if (B)
          return B.from(buf).toString(encoding === "base64" ? "base64" : encoding === "hex" ? "hex" : "utf8");
        return new TextDecoder().decode(new Uint8Array(buf));
      },
    },
    crypto: {
      md5(str) {
        if (!nc) throw new Error("node:crypto 不可用");
        return nc.createHash("md5").update(String(str)).digest("hex");
      },
      sha1(str) {
        if (!nc) throw new Error("node:crypto 不可用");
        return nc.createHash("sha1").update(String(str)).digest("hex");
      },
      randomBytes(n) {
        if (nc) return bufferLike(nc.randomBytes(n));
        const out = new Uint8Array(n);
        globalThis.crypto?.getRandomValues?.(out);
        return bufferLike(out);
      },
      aesEncrypt(buffer, mode, key, iv) {
        if (!nc) throw new Error("node:crypto 不可用");
        const cipher = nc.createCipheriv(mode, toBuffer(key), iv ? toBuffer(iv) : null);
        const out = B.concat([cipher.update(toBuffer(buffer)), cipher.final()]);
        return bufferLike(out);
      },
      aesDecrypt(buffer, mode, key, iv) {
        if (!nc) throw new Error("node:crypto 不可用");
        const cipher = nc.createDecipheriv(mode, toBuffer(key), iv ? toBuffer(iv) : null);
        const out = B.concat([cipher.update(toBuffer(buffer)), cipher.final()]);
        return bufferLike(out);
      },
      rsaEncrypt() {
        throw new Error("lx.utils.crypto.rsaEncrypt 未实现（移动端脚本环境）");
      },
      rsaDecrypt() {
        throw new Error("lx.utils.crypto.rsaDecrypt 未实现（移动端脚本环境）");
      },
    },
    zlib: {
      inflate(buf) {
        if (!nz) throw new Error("zlib.inflate 未实现");
        return bufferLike(nz.inflateSync(toBuffer(buf)));
      },
      deflate(buf) {
        if (!nz) throw new Error("zlib.deflate 未实现");
        return bufferLike(nz.deflateSync(toBuffer(buf)));
      },
    },
  };
}
function lxRequest(url, options, callback) {
  if (typeof options === "function") {
    callback = options;
    options = {};
  }
  options = options || {};
  const headers = { ...(options.headers || {}) };
  const hasCT = Object.keys(headers).some((k) => k.toLowerCase() === "content-type");
  let body;
  if (options.form && typeof options.form === "object") {
    body = new URLSearchParams(
      Object.fromEntries(Object.entries(options.form).map(([k, v]) => [k, String(v ?? "")])),
    ).toString();
    if (!hasCT) headers["Content-Type"] = "application/x-www-form-urlencoded";
  } else if (options.formData && typeof options.formData === "object") {
    body = new URLSearchParams(
      Object.fromEntries(Object.entries(options.formData).map(([k, v]) => [k, String(v ?? "")])),
    ).toString();
    if (!hasCT) headers["Content-Type"] = "application/x-www-form-urlencoded";
  } else if (options.body != null) {
    if (typeof options.body === "string") body = options.body;
    else if (options.body instanceof Uint8Array || Array.isArray(options.body))
      body = new TextDecoder().decode(new Uint8Array(options.body));
    else {
      body = JSON.stringify(options.body);
      if (!hasCT) headers["Content-Type"] = "application/json";
    }
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), options.timeout || 15e3);
  fetch(url, { method: String(options.method || "get").toUpperCase(), headers, body, signal: ctrl.signal })
    .then(async (res) => {
      clearTimeout(timer);
      const ab = await res.arrayBuffer();
      const text = new TextDecoder().decode(ab);
      const hdrs = {};
      try {
        res.headers.forEach((v, k) => (hdrs[k] = v));
      } catch {}
      const resp = {
        statusCode: res.status,
        status: res.status,
        statusMessage: res.statusText || "",
        headers: hdrs,
        body: text,
        raw: new Uint8Array(ab),
        bytes: new Uint8Array(ab),
      };
      callback(null, resp, text);
    })
    .catch((e) => {
      clearTimeout(timer);
      callback(e instanceof Error ? e : new Error(String(e)), null);
    });
  return () => ctrl.abort();
}
const loaded = new Map();
// lx 串行：globalThis.lx 是全脚本共享槽，音源脚本加载时同步读它注册
// handler、handler 异步回调里还可能再读。并发 eval/resolve 交错会让
// A 源的 handler 读到 B 源的 lx（请求/事件串话）。所有触 lx 的操作
// （load/eval/resolve/import）统一进串行队列，内部互调走 *Inner 不重入。
let lxChain: Promise<any> = Promise.resolve();
function lxSerial<T>(fn: () => Promise<T>): Promise<T> {
  const run = lxChain.then(fn, fn);
  lxChain = run.then(() => {}, () => {});
  return run;
}
async function loadSourceInner(meta) {
  const cached = loaded.get(meta.id);
  if (cached?.handler) return cached;
  const code = await readScript(meta.id);
  if (!code) throw new Error("音源脚本文件丢失，请重新导入");
  return evalSourceInner(meta, code);
}
function evalSourceInner(meta, code) {
  return new Promise((resolve, reject) => {
    const info = parseScriptInfo(code);
    const entry = { meta, handler: null, inited: null, lx: null };
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      const sources = entry.inited?.sources || {};
      meta.platforms = Object.keys(sources);
      meta.qualitys = {};
      for (const k of meta.platforms) meta.qualitys[k] = sources[k]?.qualitys || [];
      loaded.set(meta.id, entry);
      resolve(entry);
    };
    const timer = setTimeout(finish, 8e3);
    const lx = {
      EVENT_NAMES: { request: "request", inited: "inited", updateAlert: "updateAlert" },
      env: "mobile",
      version: "2.0.0",
      currentScriptInfo: {
        name: info.name,
        description: info.description,
        version: info.version,
        author: info.author,
        homepage: info.homepage,
      },
      request: lxRequest,
      on(eventName, handler) {
        if (eventName === "request") entry.handler = handler;
      },
      send(eventName, data) {
        if (eventName === "inited") {
          entry.inited = data;
          clearTimeout(timer);
          finish();
        } else if (eventName === "updateAlert") {
          entry.updateAlert = data;
        }
      },
      utils: makeUtils(),
    };
    entry.lx = lx;
    const g = globalThis;
    g.lx = lx;
    if (!g.window) g.window = g;
    try {
      // 音源脚本在加载时同步读取 globalThis.lx 并注册 handler
      new Function(code)();
    } catch (e) {
      clearTimeout(timer);
      reject(e instanceof Error ? e : new Error(String(e)));
      return;
    }
    // 不恢复旧 lx：部分脚本会在异步回调里再读 globalThis.lx。
    // 调用某个音源的 handler 前会把 globalThis.lx 切回它自己的那份（见 resolveViaSources）。
  });
}
export async function importSourceFromUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`);
  const code = await res.text();
  return importSourceFromCode(code, url);
}
export async function importSourceFromCode(code, url = "") {
  return lxSerial(() => importSourceFromCodeInner(code, url));
}
async function importSourceFromCodeInner(code, url = "") {
  if (!/EVENT_NAMES|globalThis\.lx|\blx\./.test(code.slice(0, 2e5))) {
    throw new Error("这不像洛雪音源脚本（缺少 lx 协议）");
  }
  const info = parseScriptInfo(code);
  const id = `src_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const meta = {
    id,
    name: info.name,
    version: info.version,
    author: info.author,
    description: info.description,
    url,
    enabled: true,
    platforms: [],
    qualitys: {},
    addedAt: Date.now(),
  };
  await saveScript(id, code);
  const entry = await evalSourceInner(meta, code);
  if (!entry.handler) {
    await deleteScriptFile(id);
    throw new Error("音源未注册 request 处理器");
  }
  const metas = loadMetas();
  metas.push(meta);
  saveMetas(metas);
  return meta;
}
export function unloadSource(id) {
  loaded.delete(id);
}
function musicInfoOf(song) {
  return {
    name: song.name,
    singer: song.singer,
    source: song.source,
    songmid: song.songmid || song.id,
    id: song.id,
    albumId: song.albumId || "",
    albumName: song.albumName,
    albumMid: song.albumMid || "",
    strMediaMid: song.strMediaMid || "",
    hash: song.hash || "",
    copyrightId: song.copyrightId || "",
    interval: song.interval,
    img: song.img,
    types: song.types,
    _types: Object.fromEntries(song.types.map((t) => [t.type, t])),
  };
}
function normResult(r) {
  if (!r) return null;
  if (typeof r === "string") return /^https?:\/\//.test(r) ? { url: r } : null;
  if (typeof r === "object" && typeof r.url === "string" && /^https?:\/\//.test(r.url)) {
    return { url: r.url, lyric: r.lyric || r.lrc, cover: r.cover || r.pic };
  }
  return null;
}
const QUALITY_ORDER = ["flac24bit", "flac", "320k", "192k", "128k"];
function pickQuality(want, available) {
  if (!available?.length) return want;
  if (available.includes(want)) return want;
  const idx = QUALITY_ORDER.indexOf(want);
  for (let i = idx + 1; i < QUALITY_ORDER.length; i++) {
    if (available.includes(QUALITY_ORDER[i])) return QUALITY_ORDER[i];
  }
  return available[available.length - 1];
}
export async function resolveViaSources(metas, song, quality, onLog) {
  return lxSerial(() => resolveViaSourcesInner(metas, song, quality, onLog));
}
async function resolveViaSourcesInner(metas, song, quality, onLog) {
  const errors = [];
  for (const meta of metas) {
    if (!meta.enabled) continue;
    try {
      const entry = await loadSourceInner(meta);
      if (!entry.handler) continue;
      const q = pickQuality(quality, meta.qualitys[song.source]);
      globalThis.lx = entry.lx;
      const result = await Promise.race([
        entry.handler({
          source: song.source,
          action: "musicUrl",
          info: { type: q, musicInfo: musicInfoOf(song) },
        }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("音源解析超时")), 25e3)),
      ]);
      const norm = normResult(result);
      if (norm) return { ...norm, sourceName: meta.name };
      errors.push(`${meta.name}: 返回空地址`);
    } catch (e) {
      errors.push(`${meta.name}: ${e?.message || e}`);
    }
  }
  if (errors.length) onLog?.(errors.join("；"));
  return null;
}

// ---- 源站推荐 / 榜单（发现页选源站后，推荐与榜单都走对应平台）----
export const SOURCE_PLATFORMS = [
  { id: "wy", name: "网易云" },
  { id: "tx", name: "QQ" },
  { id: "kw", name: "酷我" },
  { id: "kg", name: "酷狗" },
  { id: "mg", name: "咪咕" },
];
export const PLATFORM_CHARTS = {
  wy: CHARTS,
  tx: [
    { id: "top:26", name: "热歌榜" },
    { id: "top:27", name: "新歌榜" },
    { id: "top:4", name: "流行指数榜" },
    { id: "top:62", name: "飙升榜" },
  ],
  kw: [
    { id: "bang:93", name: "酷我飙升榜" },
    { id: "bang:16", name: "酷我热歌榜" },
    { id: "bang:17", name: "酷我新歌榜" },
    { id: "bang:158", name: "抖音热歌榜" },
  ],
  kg: [
    { id: "rank:8888", name: "TOP500" },
    { id: "rank:6666", name: "飙升榜" },
    { id: "rank:23784", name: "网络红歌榜" },
    { id: "rank:52144", name: "抖音热歌榜" },
  ],
  mg: [
    { id: "search:热门", name: "热门榜" },
    { id: "search:新歌", name: "新歌榜" },
    { id: "search:经典", name: "经典榜" },
    { id: "search:流行", name: "流行榜" },
  ],
};
function pseudoPlaylists(platform) {
  return ["热门推荐", "新歌推荐", "经典老歌", "流行精选", "伤感情歌", "治愈轻音乐"].map((name) => ({
    id: "search:" + name,
    name,
    img: "",
    playCount: 0,
    trackCount: 0,
    source: platform,
  }));
}
async function enrichCovers(platform, list, onLog) {
  // 伪歌单（搜索精选）封面与数量都靠搜索结果：拉 50 首，首图作封面、
  // 实际返回数作数量，与点开详情看到的歌曲数一致，不再显示假 0 首。
  await Promise.all(
    list.map(async (p) => {
      if (p.img && p.trackCount) return;
      try {
        const songs = await searchSongs(platform, p.name, 1, 50);
        if (!p.img && songs[0]?.img) p.img = songs[0].img;
        if (!p.trackCount && songs.length) p.trackCount = songs.length;
      } catch (e) {
        onLog?.(`音乐发现 ${platform} 封面补齐失败 ${p.name}：${e?.message || e}`);
      }
    }),
  );
  return list;
}
// QQ 歌单数量回填：详情接口 total_song_num 为真实总数，6 路并行逐个补齐。
// 注意不能等全部回填完才返回列表：30 个详情请求在真机上会被限速/超时，
// 发现页长时间空白甚至被判空列表。设 8 秒总截止，先返回已回填部分，
// 未回填的数量留空不显示（界面已隐藏 0 首），点开详情仍是真实数量。
async function enrichQqCounts(list, onLog) {
  const queue = list.filter((p) => !p.trackCount);
  let i = 0;
  // 截止后停 worker：此前 Promise.race 返回后后台仍把剩余全量详情拉完，
  // 与封面图抢带宽且结果不再上屏，纯浪费。
  let stopped = false;
  async function worker() {
    while (!stopped && i < queue.length) {
      const p = queue[i++];
      try {
        const r = await qqPlaylistSongs(p.id, true);
        p.trackCount = r.trackCount || r.songs.length;
      } catch (e) {
        onLog?.(`音乐发现 tx 歌单数量回填失败 ${p.name}：${e?.message || e}`);
      }
    }
  }
  const deadline = new Promise((resolve) => setTimeout(() => { stopped = true; resolve(null); }, 8000));
  await Promise.race([
    Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]),
    deadline,
  ]);
  const filled = list.filter((p) => p.trackCount).length;
  onLog?.(`音乐发现 tx 歌单 ${list.length} 个，数量已回填 ${filled} 个`);
  return list;
}
// 空值过滤：无名/无 id 的歌单不呈现；封面缺失先补齐，仍空则跨源站兜底
function cleanPlaylists(list) {
  return (list || []).filter((p) => p && p.id && String(p.name || "").trim());
}
async function crossSourcePlaylists(platform, limit, onLog) {
  for (const fb of ["wy", "kw", "tx"]) {
    if (fb === platform) continue;
    try {
      const list = cleanPlaylists(await platformPlaylists(fb, limit, onLog));
      if (list.length) {
        onLog?.(`音乐发现 ${platform} 无可用歌单，跨源站兜底使用 ${fb} 歌单`);
        return list;
      }
    } catch {}
  }
  return [];
}
export async function platformPlaylists(platform, limit = 30, onLog) {
  try {
    if (platform === "wy") { const l = cleanPlaylists(await hotPlaylists(limit)); if (l.length) return l; }
    if (platform === "tx") {
      const j = await httpJson(
        `https://c.y.qq.com/splcloud/fcgi-bin/fcg_get_diss_by_tag.fcg?picmid=1&rnd=${Math.random()}&g_tk=5381&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0&categoryId=10000000&sortId=5&sin=0&ein=${limit - 1}`,
        { headers: { Referer: "https://y.qq.com/" } },
      );
      const list = (j?.data?.list || []).map((p) => ({
        id: String(p.dissid),
        name: cleanName(p.dissname),
        img: https(p.imgurl || ""),
        playCount: p.listennum || p.listen_num || 0,
        // QQ 歌单列表接口没有歌曲数字段（实测只有 dissid/dissname/imgurl/listennum），
        // 数量从详情接口 total_song_num 回填，见 enrichQqCounts。
        trackCount: p.song_cnt || p.total_song_num || p.songnum || 0,
        source: "tx",
      }));
      if (cleanPlaylists(list).length) return enrichQqCounts(cleanPlaylists(list), onLog);
    }
    if (platform === "kw") {
      const j = await httpJson(
        `http://wapi.kuwo.cn/api/pc/classify/playlist/getRcmPlayList?loginUid=0&loginSid=0&appUid=76039576&pn=1&rn=${limit}&order=hot`,
      );
      const list = (j?.data?.data || []).map((p) => ({
        id: String(p.id),
        name: cleanName(p.name),
        img: https(p.img || ""),
        playCount: Number(p.listencnt) || 0,
        trackCount: Number(p.total) || 0,
        source: "kw",
      }));
      if (cleanPlaylists(list).length) return cleanPlaylists(list);
    }
    if (platform === "kg") {
      const j = await httpJson(
        `https://mobilecdn.kugou.com/api/v3/tag/playlist?version=9108&tag_id=0&page=1&pagesize=${limit}`,
      );
      const list = (j?.data?.info || []).map((p) => ({
        id: String(p.specialid),
        name: cleanName(p.specialname),
        img: https(String(p.imgurl || "").replace("{size}", "240")),
        playCount: p.playcount || 0,
        trackCount: p.songcount || 0,
        source: "kg",
      }));
      if (cleanPlaylists(list).length) return cleanPlaylists(list);
    }
  } catch (e) {
    onLog?.(`音乐发现 ${platform} 歌单接口失败，回退搜索精选：${e?.message || e}`);
  }
  onLog?.(`音乐发现 ${platform} 无歌单接口数据，回退搜索精选`);
  const pseudo = cleanPlaylists(await enrichCovers(platform, pseudoPlaylists(platform), onLog));
  const usable = pseudo.filter((p) => p.img && p.trackCount);
  if (usable.length >= Math.ceil(pseudo.length / 2)) return pseudo;
  const cross = await crossSourcePlaylists(platform, limit, onLog);
  return cross.length ? cross : pseudo;
}
async function qqTopSongs(topid) {
  const j = await httpJson(
    `https://c.y.qq.com/v8/fcg-bin/fcg_v8_toplist_cp.fcg?g_tk=5381&uin=0&format=json&inCharset=utf-8&outCharset=utf-8&notice=0&platform=h5&needNewCode=1&tpl=3&page=detail&type=top&topid=${topid}`,
    { headers: { Referer: "https://y.qq.com/" } },
  );
  const songs = (j.songlist || [])
    .map((it) => {
      const s = it.data || {};
      const albumMid = s.albummid || "";
      return {
        source: "tx",
        id: String(s.songmid || ""),
        songmid: String(s.songmid || ""),
        strMediaMid: s.strMediaMid || "",
        albumMid,
        name: cleanName(s.songname),
        singer: (s.singer || []).map((a) => a.name).join(" / "),
        albumName: s.albumname || "",
        albumId: String(s.albumid || ""),
        img: albumMid ? `https://y.gtimg.cn/music/photo_new/T002R800x800M000${albumMid}.jpg` : "",
        intervalSec: Number(s.interval) || 0,
        interval: fmtInterval(Number(s.interval) || 0),
        types: [{ type: "320k" }, { type: "128k" }],
      };
    })
    .filter((s) => s.id && s.name);
  return { name: j.topinfo?.ListName || "QQ榜单", img: https(j.topinfo?.pic || ""), songs };
}
async function kwBangSongs(id) {
  const j = await httpJson(
    `http://kbangserver.kuwo.cn/ksong.s?from=pc&fmt=json&pn=0&rn=100&type=bang&data=content&id=${id}&show_copyright_off=0&pcmp4=1&isbang=1`,
  );
  const songs = (j.musiclist || [])
    .map((s) => ({
      source: "kw",
      id: String(s.id),
      songmid: String(s.id),
      name: cleanName(s.name),
      singer: cleanName(s.artist),
      albumName: cleanName(s.album),
      albumId: String(s.albumid || ""),
      // 酷我榜单接口歌曲不带任何封面字段（实测 musiclist 无 pic/albumpic），
      // 用榜单封面 v9_pic2 兜底，避免列表全是占位图。
      img: https(s.pic || s.albumpic || j.v9_pic2 || ""),
      intervalSec: Number(s.duration) || 0,
      interval: fmtInterval(Number(s.duration) || 0),
      types: /FLAC/i.test(String(s.formats || ""))
        ? [{ type: "flac" }, { type: "320k" }, { type: "128k" }]
        : [{ type: "320k" }, { type: "128k" }],
    }))
    .filter((s) => s.id && s.name);
  return { name: j.name || "酷我榜单", img: https(j.v9_pic2 || ""), songs };
}
async function kwPlaylistSongs(id) {
  // 详情 total 为真实总数（实测 261），rn=100 只回一页，必须按 pn 分页拉全量。
  let j = {};
  const raw = [];
  for (let pn = 0; pn < 20; pn++) {
    j = await httpJson(
      `http://nplserver.kuwo.cn/pl.svc?op=getlistinfo&pid=${id}&pn=${pn}&rn=100&encode=utf-8&keyset=pl2012&identity=kuwo&pcmp4=1&vipver=MUSIC_9.0.5.0_W1&newver=1`,
    );
    const batch = j.musiclist || [];
    raw.push(...batch);
    const total = Number(j.total) || raw.length;
    if (!batch.length || raw.length >= total) break;
  }
  const songs = raw
    .map((s) => ({
      source: "kw",
      id: String(s.id),
      songmid: String(s.id),
      name: cleanName(s.name),
      singer: cleanName(s.artist),
      albumName: cleanName(s.album),
      albumId: String(s.albumid || ""),
      // 酷我歌单详情歌曲封面字段是 albumpic（实测），不是 pic；此前只取
      // pic 导致详情里每首歌都没封面。artistpic 兜底。
      img: https(s.albumpic || s.pic || s.artistpic || ""),
      intervalSec: Number(s.duration) || 0,
      interval: fmtInterval(Number(s.duration) || 0),
      types: [{ type: "320k" }, { type: "128k" }],
    }))
    .filter((s) => s.id && s.name);
  return { name: j.title || "酷我歌单", img: https(j.pic || ""), songs, trackCount: Number(j.total) || songs.length };
}
async function kgSongs(url, fallbackName) {
  // 酷狗详情按 page 分页（pagesize=100），total 为真实总数，拉全量再映射。
  const raw = [];
  let total = 0;
  for (let page = 1; page <= 20; page++) {
    const u = url.replace(/([?&]page=)\d+/, "$1" + page);
    const j = await httpJson(u);
    const batch = j?.data?.info || [];
    total = Number(j?.data?.total) || total;
    raw.push(...batch);
    if (!batch.length || (total && raw.length >= total)) break;
  }
  const songs = raw
    .map((s) => {
      const file = String(s.filename || "");
      const parts = file.split(" - ");
      return {
        source: "kg",
        id: String(s.audio_id || s.hash || ""),
        songmid: String(s.audio_id || ""),
        hash: s.hash || "",
        name: cleanName(parts.length > 1 ? parts.slice(1).join(" - ") : file),
        singer: cleanName(parts.length > 1 ? parts[0] : ""),
        albumName: cleanName(s.album_name || ""),
        albumId: String(s.album_id || ""),
        img: https(String(s.imgurl || "").replace("{size}", "240")),
        intervalSec: Number(s.duration) || 0,
        interval: fmtInterval(Number(s.duration) || 0),
        types: [
          { type: "320k", hash: s.hash || "" },
          { type: "128k", hash: s.hash || "" },
        ],
      };
    })
    .filter((s) => s.id && s.name);
  return { name: fallbackName, img: "", songs, trackCount: total || songs.length };
}
export async function playlistSongs(platform, id, name, onLog) {
  const sid = String(id || "");
  let r = null;
  try {
    if (sid.startsWith("search:")) {
      const kw = sid.slice(7) || name || "热门";
      const songs = await searchSongs(platform, kw, 1, 50);
      r = { name: name || kw, img: songs[0]?.img || "", songs };
    } else if (platform === "wy") r = await wyPlaylistSongs(sid);
    else if (platform === "tx")
      r = sid.startsWith("top:") ? await qqTopSongs(sid.slice(4)) : await qqPlaylistSongs(sid);
    else if (platform === "kw")
      r = sid.startsWith("bang:") ? await kwBangSongs(sid.slice(5)) : await kwPlaylistSongs(sid);
    else if (platform === "kg") {
      r = sid.startsWith("rank:")
        ? await kgSongs(
            `https://mobilecdn.kugou.com/api/v3/rank/song?version=9108&rankid=${sid.slice(5)}&page=1&pagesize=100`,
            name || "酷狗榜单",
          )
        : await kgSongs(
            `https://mobilecdn.kugou.com/api/v3/special/song?version=9108&specialid=${sid}&page=1&pagesize=100`,
            name || "酷狗歌单",
          );
    } else if (platform === "mg") {
      const songs = await searchSongs("mg", name || "热门", 1, 50);
      r = { name: name || "咪咕推荐", img: songs[0]?.img || "", songs };
    }
  } catch (e) {
    onLog?.(`音乐发现 ${platform} 歌单详情失败 ${name || id}，回退搜索精选：${e?.message || e}`);
  }
  if (r?.songs) r.songs = r.songs.filter((x) => x && x.id && String(x.name || "").trim());
  if ((!r || !r.songs?.length) && name) {
    onLog?.(`音乐发现 ${platform} 歌单详情为空 ${name}，回退搜索精选`);
    let songs = await searchSongs(platform, name, 1, 50).catch(() => []);
    if (!songs.length) {
      // 本源站搜索也空（如酷狗被拦截）：跨源站搜索兜底，空列表不直接呈现
      for (const fb of ["wy", "kw", "tx", "mg"]) {
        if (fb === platform) continue;
        songs = await searchSongs(fb, name, 1, 50).catch(() => []);
        if (songs.length) { onLog?.(`音乐发现 ${platform} 详情跨源站兜底使用 ${fb} 搜索`); break; }
      }
    }
    if (songs.length) return { name, img: r?.img || songs[0]?.img || "", songs };
  }
  if (!r) throw new Error("该源站歌单加载失败");
  return r;
}

// 一键备份/还原：导出全部导入音源（地址 + 脚本正文），还原逐个重导入。
export async function exportMusicSources() {
  // 三路兜底：Storage 元数据 → metas.json 镜像 → 目录里实际 .js 文件扫描，
  // 任一路有数据就备份，杜绝「有音源却备份出 0 个」。
  let metas = loadMetas();
  if (!metas.length) metas = await loadMetasFromFile();
  const out = [];
  const seenIds = new Set();
  for (const meta of metas) {
    if (!meta || !meta.id) continue;
    seenIds.add(meta.id);
    const code = await readScript(meta.id);
    out.push({ name: meta.name || "", version: meta.version || "", author: meta.author || "",
      url: meta.url || "", enabled: meta.enabled !== false, code: code || "" });
  }
  try {
    await ensureDir();
    const names = await FileManager.readDirectory(sourceDir()).catch(() => []);
    for (const name of names || []) {
      const base = String(name).split("/").pop() || "";
      if (!/\.js$/i.test(base)) continue;
      const id = base.replace(/\.js$/i, "");
      if (seenIds.has(id)) continue;
      const code = await readScript(id);
      if (!code || !code.trim()) continue;
      const info = parseScriptInfo(code);
      out.push({ name: info.name || "", version: info.version || "", author: info.author || "",
        url: "", enabled: true, code });
    }
  } catch {}
  return out;
}
// 音乐源内容指纹：与 share.ts 的 fingerprint 同口径（去全部空白后 djb2），
// 缩进/换行不同的同一份脚本算同一源。music.ts 不引 share.ts，避免新增模块依赖边。
function musicCodeFingerprint(code) {
  const s = String(code || "").replace(/\s+/g, "");
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36) + "-" + String(s.length);
}
// 合并还原去重计划（纯函数，离线可测）：与已有源同地址（trim 后）或同内容指纹
// 的备份条目跳过、不重复添加；无地址的粘贴源只能靠指纹判重——此前只比地址，
// 这类源合并还原几次就重复几次。备份内部重复同样只留第一份。
// 无地址又无正文的坏条目原样留给调用方尝试导入并计失败，不在这里吞掉。
export function planMusicSourceMerge(existing, incoming) {
  const urls = new Set();
  const fps = new Set();
  const note = (item) => {
    const url = String((item && item.url) || "").trim();
    if (url) urls.add(url);
    const code = item && typeof item.code === "string" ? item.code : "";
    if (code.trim()) fps.add(musicCodeFingerprint(code));
  };
  for (const item of existing || []) note(item);
  const fresh = [];
  let skipped = 0;
  for (const item of incoming || []) {
    const url = String((item && item.url) || "").trim();
    const code = item && typeof item.code === "string" ? item.code : "";
    if ((url && urls.has(url)) || (code.trim() && fps.has(musicCodeFingerprint(code)))) {
      skipped++;
      continue;
    }
    fresh.push(item);
    note(item);
  }
  return { fresh, skipped };
}
// onStep(done,total)：一键还原进度条用，每处理完一份回报；total 含合并跳过的。
export async function importMusicSources(list, overwrite, onStep) {
  let added = 0, skipped = 0, failed = 0;
  if (overwrite) {
    for (const meta of loadMetas()) { unloadSource(meta.id); await deleteScriptFile(meta.id); }
    saveMetas([]);
  }
  // 合并还原先读已有源的地址+正文做去重计划（覆盖还原已清空，计划只去备份
  // 内部重复）；已有源脚本文件读不到时只剩地址可比，粘贴源会重新导入补回正文。
  const existing = [];
  for (const meta of loadMetas()) {
    existing.push({ url: meta.url || "", code: (await readScript(meta.id)) || "" });
  }
  const plan = planMusicSourceMerge(existing, list || []);
  skipped = plan.skipped;
  const total = (list || []).length;
  let done = skipped;
  if (onStep) onStep(done, total);
  const seenFps = new Set(existing.filter((e) => e.code.trim()).map((e) => musicCodeFingerprint(e.code)));
  for (const item of plan.fresh) {
    try {
      const meta = item.code && item.code.trim()
        ? await importSourceFromCode(item.code, item.url || "")
        : await importSourceFromUrl(item.url);
      // 只有地址、正文为空的条目下载后才知道内容：与已有源同指纹则撤掉刚
      // 导入的这份（元数据+脚本文件+已加载缓存）并计跳过，不留重复。
      const importedCode = (await readScript(meta.id)) || "";
      if (importedCode.trim() && seenFps.has(musicCodeFingerprint(importedCode))) {
        unloadSource(meta.id);
        await deleteScriptFile(meta.id);
        saveMetas(loadMetas().filter((m) => m.id !== meta.id));
        skipped++;
        done++;
        if (onStep) onStep(done, total);
        continue;
      }
      if (importedCode.trim()) seenFps.add(musicCodeFingerprint(importedCode));
      if (item.enabled === false) {
        const metas = loadMetas();
        const at = metas.findIndex((m) => m.id === meta.id);
        if (at >= 0) { metas[at].enabled = false; saveMetas(metas); }
      }
      added++;
    } catch (e) { failed++; }
    done++;
    if (onStep) onStep(done, total);
  }
  return { added, skipped, failed };
}
