// 逐段拉取 [start,total) 并 append 到目标文件。completed 以实际 append
// 字节为准；段内失败先用 actualSize() 对齐落盘大小，再刷新直链重试
// 该段剩余部分，避免重复拼接。返回最终 completed。
// 已完整缓存且校验通过才返回条目；登记为完整但校验不过的降级为未完成。
// 缓存一个视频并返回本地路径。已完整缓存直接返回；半截文件续传；
// 下载后大小+探针双校验通过才登记完整，失败保留半截供下次续传。
  // 当前链质量（origin/transcoded）：单链限额提示时区分建议。
    // 已达/超预期大小：先校验，通过直接用；不过（多半拼错位/截断冒充）整段重下。
// 限额探针（只记 diag，不阻塞主流程）：限额点前 1MB 起发小 Range，
// 区分「起始偏移限制」（限额点前也 416）与「总量/授权范围限制」
// （限额点前可达、跨过限额点才拒）。调用方不 await。
// ---------- 缓存管理（一个入口：占用 + 清理） ----------
// PikPak 功能区宿主层：网络、签名、缓存下载与校验。
// 签名用纯 JS MD5（pikpak_md5.ts），非 TF 版 Scripting 也能跑；
// 下载走宿主 DownloadManager / 流式 fetch，不占嵌入式 Python。
// 数据目录 Documents/VPlayer/pikpak/，Storage 键 vpPikpak*。
import {fetch as scriptingFetch,Path} from 'scripting'
import {verifyCacheFile,remuxTsCache,repairMp4Seek} from './bridge'
import {md5Hex as pureMd5Hex,PikPakCacheEntry,VerifyVerdict,baseCacheKey,cacheDeletePartition,cacheOtherChainPartition,cacheSiblingPaths,planOrphanCacheFiles,migrateLegacyCacheIndex,judgeMp4,parseContentRange,pikpakCacheTotalBytes,probeHead,headHex,plan416Recovery,progressFraction,resumeOffsetFor,sanitizePikPakCacheIndex,upsertPikPakCacheEntry,verifyCacheBytes,verifyDownloadedSize,PIKPAK_REFERER,PIKPAK_UA,genDeviceId} from './pikpak_cache'
// __SEGMENT_BEGIN__
// 背景（真机证据）：某文件总大小 507,629,459，整段下载每次精确停在
// 310,653,483 字节，刷新直链后从该偏移续传必 HTTP 416。同一字节点
// 精确复现，不像直链过期，更像直链签名只授权前段字节 / 单链字节
// 上限，或 CDN 对该对象大 Range 段的限制。对策：小段 Range 逐段
// 拉取拼接，每段失败可刷新直链重试该段；若分段也在同一总字节被拒，
// 判定疑似单链限额，抛 singleLinkLimit 让界面建议转码链。
// ---- 分段下载引擎（原 pikpak_segment.ts，内联排除新文件编译嫌疑）----
// PikPak 分段下载纯引擎（注入 fetch/append，可离线测试）。
export const PIKPAK_SEGMENT_SIZE = 8 * 1024 * 1024;
export type SegmentPlan = { start: number; end: number }; // end 为闭区间
export function planSegments(
start: number,
total: number,
segmentSize: number = PIKPAK_SEGMENT_SIZE
): SegmentPlan[] {
const from = Math.max(0, Number(start) || 0);
const size = Math.max(0, Number(total) || 0);
const seg = Math.max(1, Number(segmentSize) || PIKPAK_SEGMENT_SIZE);
const out: SegmentPlan[] = [];
for (let s = from; s < size; s += seg)
out.push({ start: s, end: Math.min(size, s + seg) - 1 });
return out;
}
export function segmentRangeHeader(seg: SegmentPlan): string {
return "bytes=" + seg.start + "-" + seg.end;
}
export type SegmentFetchResponse = {
status: number;
headers?: { get?: (name: string) => string | null };
dataStream?: any;
body?: any;
arrayBuffer?: () => Promise<ArrayBuffer>;
};
export type SegmentToken = { cancelled: boolean; cancel?: () => void };
function headerOf(resp: SegmentFetchResponse, name: string): string {
try {
return String((resp.headers && resp.headers.get && resp.headers.get(name)) || "");
} catch (e) { return ""; }
}
function segError(message: string, status: number): Error {
const err: any = new Error(message);
err.segmentRejected = true;
err.status = status;
return err;
}
function limitError(stallByte: number, total: number): Error {
const err: any = new Error(
"分段下载也在 " + stallByte + " 字节处被服务端拒绝（总大小 " + total +
" 字节），疑似单链字节限额/授权范围限制。"
);
err.singleLinkLimit = true;
err.stallByte = stallByte;
return err;
}
export async function downloadSegmented(opts: { url: string; total: number; start: number;
segmentSize?: number; headers?: Record<string, string>;
fetchFn: (url: string, init: any) => Promise<SegmentFetchResponse>;
append: (bytes: Uint8Array) => Promise<void>; actualSize: () => Promise<number>;
refreshUrl?: () => Promise<string>; onProgress?: (completed: number, total: number) => void;
diag?: (text: string) => void; token?: SegmentToken; maxSegmentAttempts?: number;
headCheck?: (bytes: Uint8Array) => void }): Promise<number> {
const total = Number(opts.total) || 0;
if (!(total > 0)) throw new Error("总大小未知。");
const segSize = Math.max(1, Number(opts.segmentSize) || PIKPAK_SEGMENT_SIZE);
const maxAttempts = Math.max(1, Number(opts.maxSegmentAttempts) || 3);
const diag = opts.diag || (() => {});
const token = opts.token || { cancelled: false };
let url = opts.url;
let completed = Math.max(0, Math.min(total, Number(opts.start) || 0));
diag("PikPak 分段开始：" + completed + "/" + total + "，段 " + segSize + "。");
while (completed < total) {
if (token.cancelled) throw new Error("已取消缓存。");
const seg: SegmentPlan = {
start: completed,
end: Math.min(total, completed + segSize) - 1,
};
const segBytes = seg.end - seg.start + 1;
let attempt = 0;
let segDone = false;
let lastStatus = 0;
while (!segDone) {
attempt++;
let appendedThisAttempt = 0;
try {
const resp = await opts.fetchFn(url, {
method: "GET",
headers: { ...(opts.headers || {}), Range: segmentRangeHeader(seg) },
});
const status = Number(resp && resp.status) || 0;
lastStatus = status;
if (status === 416 || status === 403 || status === 401 || status === 429) {
const cr = parseContentRange(headerOf(resp, "content-range"));
diag("PikPak 分段 " + seg.start + "-" + seg.end + " 第 " + attempt + " 次被拒 HTTP " + status +
"，总大小 " + (cr && cr.total > 0 ? cr.total : "未知") + "，停滞 " + completed + "。");
throw segError("段请求被拒（HTTP " + status + "）", status);
}
if (!(status >= 200 && status < 300))
throw segError("段下载失败（HTTP " + (status || "?") + "）", status);
if (status === 206) {
const cr = parseContentRange(headerOf(resp, "content-range"));
if (cr && cr.start >= 0 && cr.start !== seg.start)
throw segError("段起点不一致", status);
} else if (seg.start > 0) {
          // 服务端不认 Range 回整文件：拼上去必错位，判段失败走刷新/限额判定。
throw segError("服务端不认 Range（回 HTTP 200）", status);
}
        // status 200 且 seg.start===0：只取本段字节，多余的丢弃并取消流。
const stream = resp.dataStream || resp.body;
if (stream && typeof stream.getReader === "function") {
const reader = stream.getReader();
token.cancel = () => {
try {
reader.cancel();
} catch (e) {}
};
for (;;) {
if (token.cancelled) throw new Error("已取消缓存。");
if (appendedThisAttempt >= segBytes) {
try {
reader.cancel();
} catch (e) {}
break;
}
const chunk = await reader.read();
if (chunk.done) break;
const value = chunk.value;
if (value == null) continue;
let bytes =
value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBuffer);
const room = segBytes - appendedThisAttempt;
if (bytes.length > room) bytes = bytes.slice(0, room);
if (bytes.length) {
if (opts.headCheck && seg.start === 0 && appendedThisAttempt === 0)
opts.headCheck(bytes);
await opts.append(bytes);
appendedThisAttempt += bytes.length;
if (opts.onProgress) opts.onProgress(completed + appendedThisAttempt, total);
}
}
} else if (typeof resp.arrayBuffer === "function") {
const buf = new Uint8Array(await resp.arrayBuffer());
const bytes = buf.length > segBytes ? buf.slice(0, segBytes) : buf;
if (bytes.length) {
if (opts.headCheck && seg.start === 0) opts.headCheck(bytes);
await opts.append(bytes);
}
appendedThisAttempt = bytes.length;
if (opts.onProgress) opts.onProgress(completed + appendedThisAttempt, total);
} else {
throw new Error("当前环境不支持流式下载。");
}
if (appendedThisAttempt < segBytes) {
diag("PikPak 分段 " + seg.start + "-" + seg.end + " 第 " + attempt + " 次短读到 " +
(completed + appendedThisAttempt) + "（应 " + segBytes + "）。");
throw segError("段短读", status);
}
completed += segBytes;
          // 本段已补齐（短读判定与落盘不一致时以落盘为准），进下一段。
segDone = true;
diag("PikPak 分段 " + seg.start + "-" + seg.end + " 成功，累计 " + completed + "/" + total + "。");
if (opts.onProgress) opts.onProgress(completed, total);
} catch (e) {
if (token.cancelled) throw new Error("已取消缓存。");
if (e && e.badHead) throw e;
        // 对齐实际落盘大小：段内已 append 的部分不重下，剩余部分重试。
let actual = completed + appendedThisAttempt;
try {
const stat = await opts.actualSize();
if (stat > 0) actual = Math.max(completed, Math.min(total, stat));
} catch (e2) {}
const progressed = actual > completed;
completed = actual;
if (completed >= total) {
segDone = true;
break;
}
if (completed > seg.end) {
segDone = true;
break;
}
if (attempt >= maxAttempts) {
diag("PikPak 分段在 " + completed + " 处重试 " + attempt + " 次仍失败 HTTP " + (lastStatus || "?") + "。");
if (e && e.segmentRejected) throw limitError(completed, total);
throw e;
}
        // 段被拒/短读：刷新直链重试该段剩余部分；无刷新能力则同链重试。
if (opts.refreshUrl) {
try {
const fresh = await opts.refreshUrl();
if (fresh) {
url = fresh;
diag("PikPak 分段已刷新直链，重试 " + completed + " 字节起的剩余段。");
}
} catch (e2) {}
}
        // 下一轮按对齐后的 completed 重算段范围（同段剩余）。
seg.start = completed;
        // seg.end 不变：仍以原段终点为界，避免段越拉越大。
if (!progressed && attempt >= maxAttempts) throw limitError(completed, total);
}
}
}
diag("PikPak 分段完成：" + completed + "/" + total + "。");
return completed;
}
// 停滞判定（纯逻辑）：字节数在超时内无增长即停滞。
export function isDownloadStalled(
lastBytes: number,
currentBytes: number,
lastGrowthAt: number,
now: number,
timeoutMs: number
): boolean {
if (currentBytes > lastBytes) return false;
return now - lastGrowthAt >= timeoutMs;
}
// __SEGMENT_END__
const G: any = globalThis as any;
export function pikpakMd5(s: string): string { return pureMd5Hex(s); }
export function pikpakFetch(url: string, init: any): Promise<any> {
return (typeof scriptingFetch === "function" ? scriptingFetch : G.fetch)(url, init);
}
function storeGet<T>(key: string, fallback: T): T {
try { const v = G.Storage.get(key); return v == null ? fallback : JSON.parse(JSON.stringify(v)) as T; }
catch (e) { return fallback; }
}
function storeSet(key: string, value: any): void { try { G.Storage.set(key, value); } catch (e) {} }
export function pikpakDeviceId(): string {
let id = String(storeGet("vpPikpakDeviceId", "") || "");
if (!/^[0-9a-f]{32}$/.test(id)) {
id = genDeviceId();
storeSet("vpPikpakDeviceId", id);
}
return id;
}
// ---------- 缓存目录与索引 ----------
export async function pikpakCacheDir(): Promise<string> {
const dir = cacheDirPathSync();
await G.FileManager.createDirectory(dir, true);
return dir;
}
function cacheDirPathSync(): string {
const docs = String(G.FileManager.documentsDirectory || "");
return Path.join(docs, "VPlayer", "pikpak", "cache");
}
// 正在下载/校验/remux/抽帧的文件名登记表（引用计数）：孤儿清理与
// 缓存统计都不许碰它们。下载落盘前先登记，登记晚了清理可能把
// 刚创建、索引还没登记的半截文件当孤儿删掉。
const inFlightCacheNames = new Map<string, number>();
function cacheNameOf(path: string): string {
const parts = String(path || "").split("/");
return parts[parts.length - 1] || "";
}
function protectCacheNames(paths: string[]): () => void {
const names = (paths || []).map(cacheNameOf).filter(Boolean);
for (const n of names) inFlightCacheNames.set(n, (inFlightCacheNames.get(n) || 0) + 1);
let released = false;
return () => {
if (released) return;
released = true;
for (const n of names) {
const left = (inFlightCacheNames.get(n) || 0) - 1;
if (left > 0) inFlightCacheNames.set(n, left); else inFlightCacheNames.delete(n);
}
};
}
function protectedCacheNames(): string[] {
return Array.from(inFlightCacheNames.keys());
}
function isProtectedCacheName(path: string): boolean {
return inFlightCacheNames.has(cacheNameOf(path));
}
// 一条索引条目在缓存目录里的全部文件：登记路径的兄弟组（TS 源/
// remux/samples/seekfix）、登记封面、按 key 推导的封面与落盘名
// （含旧版无链 key 的落盘名）。删除只删登记路径必然漏文件。
function cacheEntryFilePaths(entry: PikPakCacheEntry): string[] {
const dir = cacheDirPathSync();
const out: string[] = [];
const add = (p: string) => { if (p && out.indexOf(p) < 0) out.push(p); };
for (const p of cacheSiblingPaths(entry.path || "")) add(p);
if (entry.cover) add(entry.cover);
for (const key of [entry.key, baseCacheKey(entry.key)]) {
if (!key) continue;
add(Path.join(dir, pureMd5Hex(key).slice(0, 24) + ".cover.jpg"));
for (const p of cacheSiblingPaths(Path.join(dir, cacheFileName(key, entry.name || ""))))
add(p);
}
return out;
}
function referencedCacheNames(list: PikPakCacheEntry[]): string[] {
const out: string[] = [];
for (const e of list || []) {
if (e.path) out.push(e.path);
if (e.cover) out.push(e.cover);
}
return out;
}
// 删条目文件整组；仍被保留条目引用的同名文件不删（多条目可能
// 共用同一路径）。respectProtected 时在途文件跳过（自动清理用），
// 用户明确删除时不跳过（界面已先取消并等任务收尾）。
async function removeCacheEntryFiles(entries: PikPakCacheEntry[],
keepList: PikPakCacheEntry[], respectProtected: boolean): Promise<number> {
const keepNames = new Set<string>();
for (const e of keepList || [])
for (const p of cacheEntryFilePaths(e)) keepNames.add(cacheNameOf(p));
let removed = 0;
for (const entry of entries || [])
for (const path of cacheEntryFilePaths(entry)) {
const name = cacheNameOf(path);
if (!name || keepNames.has(name)) continue;
if (respectProtected && isProtectedCacheName(path)) continue;
if (await fileExists(path)) { await removeQuiet(path); removed++; }
}
return removed;
}
// 某条链成功后清同视频其它链条目+文件；在途的其它链先保留，
// 等它收尾时自己的成功/删除路径再处理，不中途抽文件。
async function pruneOtherCacheChains(keepKey: string): Promise<void> {
const part = cacheOtherChainPartition(loadPikPakCacheIndex(), keepKey);
const hit = part.hit.filter((e) => !isProtectedCacheName(e.path));
if (!hit.length) return;
const keep = part.keep.concat(part.hit.filter((e) => hit.indexOf(e) < 0));
savePikPakCacheIndex(keep);
await removeCacheEntryFiles(hit, keep, true);
}
let orphanSweepRunning = false;
// 孤儿清理：打开缓存管理时扫一遍缓存目录，删无索引引用、非在途、
// 且文件名形态属本脚本的文件（已删视频的残留封面/remux 临时等）。
// 每删一个前复查索引与在途表，计划后新登记/新开下载的不删。
export async function cleanupPikPakCacheOrphans(
diag: (text: string) => void = () => {}): Promise<number> {
if (orphanSweepRunning) return 0;
orphanSweepRunning = true;
try {
const dir = await pikpakCacheDir();
let raw: any = null;
try { raw = await G.FileManager.readDirectory(dir); } catch (e) { return 0; }
if (!Array.isArray(raw)) return 0;
const names = raw.map((n: any) =>
String(typeof n === "string" ? n : (n && n.name) || "")).filter(Boolean);
const plan = planOrphanCacheFiles(names,
referencedCacheNames(loadPikPakCacheIndex()), protectedCacheNames());
let removed = 0;
for (const name of plan) {
const still = planOrphanCacheFiles([name],
referencedCacheNames(loadPikPakCacheIndex()), protectedCacheNames());
if (!still.length) continue;
const path = Path.join(dir, name);
if (await fileExists(path)) { await removeQuiet(path); removed++; }
}
if (removed > 0)
diag("PikPak 缓存孤儿清理：删除 " + removed + " 个无索引引用的残留文件。");
return removed;
} finally {
orphanSweepRunning = false;
}
}
const CACHE_INDEX_KEY = "vpPikpakCacheIndex";
const droppedLegacyPaths = new Set<string>();
export function loadPikPakCacheIndex(): PikPakCacheEntry[] {
const raw = sanitizePikPakCacheIndex(storeGet(CACHE_INDEX_KEY, []));
const mig = migrateLegacyCacheIndex(raw);
const changed =
mig.dropped.length > 0 || mig.list.some((e, i) => !raw[i] || e.key !== raw[i].key);
if (changed) {
savePikPakCacheIndex(mig.list);
const fresh = mig.dropped.filter((e) => !droppedLegacyPaths.has(e.path));
for (const e of fresh) droppedLegacyPaths.add(e.path);
if (fresh.length) void removeCacheEntryFiles(fresh, mig.list, true);
}
return mig.list;
}
function savePikPakCacheIndex(list: PikPakCacheEntry[]): void { storeSet(CACHE_INDEX_KEY, list); }
export function updatePikPakCacheThumb(key: string, thumb: string): boolean {
if (!/^https?:\/\//.test(thumb || "")) return false;
const list = loadPikPakCacheIndex();
let changed = false;
const next = list.map((e) => {
if (e.key === key && e.thumb !== thumb) { changed = true; return { ...e, thumb }; }
return e;
});
if (changed) savePikPakCacheIndex(next);
return changed;
}
export function updatePikPakCacheCover(key: string, cover: string): boolean {
if (!cover) return false;
const list = loadPikPakCacheIndex();
let changed = false;
const next = list.map((e) => {
if (e.key === key && e.cover !== cover) { changed = true; return { ...e, cover }; }
return e;
});
if (changed) savePikPakCacheIndex(next);
return changed;
}
export async function extractPikPakCover(entry: PikPakCacheEntry,
diag: (text: string) => void): Promise<string> {
if (entry.cover && (await fileExists(entry.cover))) return entry.cover;
if (!entry.complete || !entry.path || !(await fileExists(entry.path))) return "";
if (typeof G.AVAsset !== "function" || !G.MediaTime || typeof G.MediaTime.make !== "function") {
diag("PikPak 本地抽帧不可用：宿主无 AVAsset/MediaTime，改走原链接封面。");
return "";
}
let asset: any = null;
try {
asset = new G.AVAsset(entry.path);
let dur = Number(entry.duration) || 0;
try { const d = await asset.loadDuration(); if (Number(d && d.seconds) > 0) dur = Number(d.seconds); } catch (e) {}
const at = dur > 2 ? Math.min(dur - 1, Math.max(1, dur * 0.1)) : 0;
const opts: any = { maximumSize: { width: 320, height: 180 } };
try {
opts.toleranceBefore = G.MediaTime.make({ seconds: 2, preferredTimescale: 600 });
opts.toleranceAfter = G.MediaTime.make({ seconds: 2, preferredTimescale: 600 });
} catch (e) {}
const r = await asset.generateImage(
G.MediaTime.make({ seconds: at, preferredTimescale: 600 }), opts);
const image = r && r.image;
if (!image || typeof image.toJPEGData !== "function")
throw new Error("抽帧结果无图片数据");
const data = image.toJPEGData(0.7);
const bytes = data && typeof data.toUint8Array === "function" ? data.toUint8Array() : null;
if (!bytes || !bytes.length) throw new Error("抽帧 JPEG 编码为空");
const coverPath = Path.join(await pikpakCacheDir(),
pureMd5Hex(entry.key).slice(0, 24) + ".cover.jpg");
// 抽帧是异步的：期间用户可能已删除该缓存。写盘前复查索引，
// 条目没了就别把封面写回去（已删视频在文件夹里留残骸的来源之一）。
if (!loadPikPakCacheIndex().some((e) => e.key === entry.key)) return "";
const releaseCover = protectCacheNames([coverPath]);
try {
await G.FileManager.writeAsBytes(coverPath, new Uint8Array(bytes));
if (!updatePikPakCacheCover(entry.key, coverPath)) {
// 写盘期间被删：刚写的封面立刻清掉，不等孤儿清理。
await removeQuiet(coverPath);
return "";
}
} finally {
releaseCover();
}
diag("PikPak 本地抽帧封面完成：" + (entry.name || entry.key) + "，取帧 " +
Math.round(at) + " 秒。");
return coverPath;
} catch (e) {
diag("PikPak 本地抽帧失败：" + (entry.name || entry.key) + "：" +
String((e as any)?.message || e).slice(0, 120) + "，改走原链接封面。");
return "";
} finally {
try { if (asset && asset.dispose) asset.dispose(); } catch (e) {}
}
}
export function pikpakCacheKey(shareId: string, fileId: string, chainId = ""): string {
return String(shareId || "") + "/" + String(fileId || "") + (chainId ? "#" + chainId : "");
}
function safeFileName(name: string): string {
const cleaned = String(name || "video").replace(/[\\/:*?"<>|]/g, "_").trim();
return cleaned || "video";
}
// 缓存文件名由 key 摘要 + 原扩展名决定：同一视频永远落同一文件，
// 断点续传与复用都靠它定位，不靠登记路径猜。
function cacheFileName(key: string, fileName: string): string {
const extMatch = /\.([a-z0-9]{2,5})$/i.exec(String(fileName || ""));
const ext = extMatch ? "." + extMatch[1].toLowerCase() : ".mp4";
return pureMd5Hex(key).slice(0, 24) + ext;
}
async function fileExists(path: string): Promise<boolean> {
try { return !!(await G.FileManager.exists(path)); } catch (e) { return false; }
}
async function removeQuiet(path: string): Promise<void> {
try { if (await G.FileManager.exists(path)) await G.FileManager.remove(path); } catch (e) {}
}
// 整组删兄弟文件（源/remux/samples/seekfix）；remux 成功后只删
// TS 源那种保留产物的场景不要用这个，仍用 removeQuiet 单删。
async function removeCacheSiblings(path: string): Promise<void> {
for (const p of cacheSiblingPaths(path)) await removeQuiet(p);
}
// 实际落盘大小：续传偏移与登记大小都以它为准，不认登记/进度值。
export async function pikpakActualFileSize(path: string): Promise<number> {
const fs = nodeFs();
if (fs) {
try {
return Number(fs.statSync(path).size || 0);
} catch (e) { return 0; }
}
try {
  // node:fs 不可用（非 TF 形态未知）：走 Python 短调用拿大小/文件头/moov 结果，
  // 判定口径仍在 pikpak_cache.ts。
const dir = await pikpakCacheDir();
const r = await verifyCacheFile(path, dir);
return Number(r.size) || 0;
} catch (e) { return 0; }
}
// ---------- 校验：node:fs 优先，Python 短调用兜底 ----------
function nodeFs(): any {
const req = G.require || (typeof require !== "undefined" ? require : null);
try { return req ? req("node:fs") : null; } catch (e) { return null; }
}
export async function verifyPikPakCacheFile(path: string, fileName: string,
expectedSize: number, expectedDuration = 0): Promise<VerifyVerdict> {
const fs = nodeFs();
if (fs) {
try {
const size = Number(fs.statSync(path).size || 0);
const fd = fs.openSync(path, "r");
try {
const readAt = (offset: number, length: number): Uint8Array | null => {
const buf = new Uint8Array(length);
const read = fs.readSync(fd, buf, 0, length, offset);
return read > 0 ? buf.slice(0, read) : null;
};
return verifyCacheBytes({ fileName, expectedSize, actualSize: size, readAt, expectedDuration });
} finally {
try {
fs.closeSync(fd);
} catch (e) {}
}
} catch (e) { return { ok: false, size: 0, reason: "缓存文件不存在或读不到", container: "" }; }
}
const dir = await pikpakCacheDir();
const r = await verifyCacheFile(path, dir);
const head = new Uint8Array(
(String(r.headHex || "").match(/.{2}/g) || []).map((h: string) => parseInt(h, 16))
);
if (r.container === "ts") {
const sc = verifyDownloadedSize(expectedSize, r.size);
if (!sc.ok) return { ok: false, size: r.size, reason: sc.reason, container: "ts" };
return { ok: true, size: r.size, reason: "", container: "ts", duration: 0, codecs: [], tracks: [] };
}
const extMatch = /\.([a-z0-9]{2,5})$/i.exec(String(fileName || "").toLowerCase());
const ext = extMatch ? extMatch[1] : "";
if (ext === "mp4" || ext === "mov" || ext === "m4v") {
const sizeCheck = verifyDownloadedSize(expectedSize, r.size);
const info = { size: r.size, container: ext, duration: Number(r.duration) || 0,
codecs: r.codecs || [], tracks: r.tracks || [] };
if (!sizeCheck.ok) return { ...info, ok: false, reason: sizeCheck.reason };
const hv = probeHead(fileName, head);
if (!hv.ok && hv.badHead) return { ...info, ok: false, reason: hv.reason, badHead: true };
if (r.hasFtyp && !r.hasMoov)
return { ...info, ok: false, reason: "MP4 缺 moov 索引（文件不完整或未下完）" };
const judged = judgeMp4(info, expectedDuration);
if (!judged.ok) return { ...judged, size: r.size };
return { ...info, ok: true, reason: hv.reason || "" };
}
return verifyCacheBytes({
fileName,
expectedSize,
actualSize: r.size,
readAt: (offset: number) => (offset === 0 ? head : null),
});
}
async function remuxTsIfNeeded(path: string, container: string,
diag: (text: string) => void): Promise<{ path: string; size: number; duration: number; container: string } | null> {
if (container !== "ts") return null;
diag("PikPak 缓存是 MPEG-TS 容器，换封装 MP4 后播放。");
try {
const r = await remuxTsCache(path, await pikpakCacheDir());
if (r && r.ok && r.path && Number(r.size) > 0) {
diag("PikPak TS 换封装完成：" + (r.codecs || []).join("/") + "，" + r.size + " 字节，视频 " + (r.width || 0) + "x" + (r.height || 0) + " " + (r.videoFrames || 0) + " 帧 " + (r.videoDuration || 0) + " 秒，音频 " + (r.audioDuration || 0) + " 秒。");
await removeQuiet(path);
return { path: r.path, size: Number(r.size), duration: Number(r.duration) || 0, container: "ts-remux3" };
}
diag("PikPak TS 换封装失败：" + String((r && r.error) || "未知") + "，保留 TS 缓存不重下。");
} catch (e) {
diag("PikPak TS 换封装异常：" + String((e as any)?.message || e) + "，保留 TS 缓存不重下。");
}
return null;
}
export async function getCompletePikPakCache(key: string, fileName: string, expectedSize: number,
expectedDuration = 0, diag: (text: string) => void = () => {}): Promise<PikPakCacheEntry | null> {
// 校验/remux/seek 修复期间登记在途，孤儿清理与统计不许碰这组文件。
const known = loadPikPakCacheIndex().find((e) => e.key === key) || null;
const release = protectCacheNames(known ? cacheEntryFilePaths(known) : []);
try {
const hit = await getCompletePikPakCacheInner(key, fileName, expectedSize,
expectedDuration, diag);
// 已有完整链可用，同视频其它链的半截/旧文件顺手清掉，不留残骸。
if (hit) await pruneOtherCacheChains(hit.key);
return hit;
} finally {
release();
}
}
async function getCompletePikPakCacheInner(key: string, fileName: string, expectedSize: number,
expectedDuration = 0, diag: (text: string) => void = () => {}): Promise<PikPakCacheEntry | null> {
const entry = loadPikPakCacheIndex().find((e) => e.key === key) || null;
if (!entry || !entry.complete) return null;
if (!(await fileExists(entry.path))) {
const keep = loadPikPakCacheIndex().filter((e) => e.key !== key);
savePikPakCacheIndex(keep);
// 文件没了封面/兄弟文件还在，一并清，不留孤儿。
await removeCacheEntryFiles([entry], keep, false);
return null;
}
const expected = (entry.container === "ts-remux" || entry.container === "ts-remux3") ? entry.size
: expectedSize > 0 ? expectedSize : entry.expected || 0;
const verdict = await verifyPikPakCacheFile(entry.path, fileName || entry.name, expected, expectedDuration || entry.duration || 0);
if (!verdict.ok) {
if (verdict.badHead || verdict.preview || verdict.codecUnsupported || (expected > 0 && verdict.size >= expected)) {
const keep = loadPikPakCacheIndex().filter((e) => e.key !== key);
savePikPakCacheIndex(keep);
await removeCacheEntryFiles([entry], keep, false);
return null;
}
savePikPakCacheIndex(
upsertPikPakCacheEntry(loadPikPakCacheIndex(), {
...entry,
size: verdict.size,
complete: false,
at: Date.now(),
shareId: entry.shareId || "",
fileId: entry.fileId || "",
parentId: entry.parentId || "",
passCode: entry.passCode || "",
})
);
return null;
}
if (verdict.container === "ts") {
const remuxed = await remuxTsIfNeeded(entry.path, "ts", () => {});
if (remuxed) {
const next = { ...entry, path: remuxed.path, size: remuxed.size,
duration: remuxed.duration || entry.duration || 0, container: remuxed.container };
savePikPakCacheIndex(upsertPikPakCacheEntry(loadPikPakCacheIndex(), next));
return next;
}
if (!entry.container) {
const next = { ...entry, size: verdict.size, container: "ts" };
savePikPakCacheIndex(upsertPikPakCacheEntry(loadPikPakCacheIndex(), next));
return next;
}
}
// 旧 remux 布局修复：container 标记为 ts-remux 的要修；更早的条目可能
// 没写 container，但路径带 .remux.mp4 后缀，同样是旧布局，一并强制重排。
// 此前修复失败被静默吞掉、且缓存管理「已完成任务」播放绕过本函数，
// 表现为修了仍卡顿。现失败记 diag 并保留旧标记，下次播放重试；
// diag 出现「seek 布局已修复」才算生效，没有这行说明没走到修复。
const needsSeekFix = entry.container === "ts-remux" ||
(entry.container !== "ts-remux3" && /\.remux\.mp4$/i.test(entry.path || ""));
if (needsSeekFix) {
try {
diag("PikPak 缓存 seek 布局修复开始：" + (entry.name || fileName));
const fixed = await repairMp4Seek(entry.path, await pikpakCacheDir());
if (fixed && fixed.ok && Number(fixed.size) > 0) {
const next = { ...entry, size: Number(fixed.size), container: "ts-remux3" };
savePikPakCacheIndex(upsertPikPakCacheEntry(loadPikPakCacheIndex(), next));
diag("PikPak 缓存 seek 布局已修复（ts-remux3）：" + (entry.name || fileName) + "，" + fixed.size + " 字节");
return next;
}
diag("PikPak 缓存 seek 布局修复失败：" + String((fixed && fixed.error) || "未知") + "，建议删除该缓存重新缓存");
} catch (e) {
diag("PikPak 缓存 seek 布局修复异常：" + String((e as any)?.message || e) + "，建议删除该缓存重新缓存");
}
}
return { ...entry, size: verdict.size };
}
function peekPikPakCache(key: string): PikPakCacheEntry | null {
return loadPikPakCacheIndex().find((e) => e.key === key) || null;
}
export function peekPikPakCacheAny(baseKey: string): PikPakCacheEntry | null {
const list = loadPikPakCacheIndex().filter(
(e) => e.key === baseKey || baseCacheKey(e.key) === baseKey
);
list.sort((a, b) =>
a.complete === b.complete ? b.at - a.at || b.size - a.size : a.complete ? -1 : 1
);
return list[0] || null;
}
// ---------- 下载：宿主优先，断点续传，完整校验后才登记完整 ----------
export type PikPakDownloadProgress = {
fraction: number | null;
completedBytes: number;
totalBytes: number | null;
resumedBytes: number;
};
export type PikPakCancelToken = { cancelled: boolean; cancel?: () => void };
const DOWNLOAD_HEADERS = { "User-Agent": PIKPAK_UA, Referer: PIKPAK_REFERER };
async function downloadViaManager(
DM: any,
url: string,
destination: string,
onProgress: (completed: number, total: number | null, fraction: number | null) => void,
token: PikPakCancelToken
): Promise<void> {
const queue = await DM.open({ identifier: "vplayer-pikpak" });
const task = await queue.download({
url,
destination,
headers: DOWNLOAD_HEADERS,
notifyOnFinished: { success: "缓存完成", failure: "缓存失败" },
});
token.cancel = () => {
try {
void task.cancel();
} catch (e) {}
};
task.onProgress = (p: any) => {
onProgress(
Number((p && p.completedBytes) || 0),
p && p.totalBytes != null ? Number(p.totalBytes) : null,
p && p.fractionCompleted != null ? Number(p.fractionCompleted) : null
);
};
await task.waitUntilFinished();
}
function chunkBytes(value: any): Uint8Array | null {
try {
if (value instanceof Uint8Array) return value;
if (value && typeof value.toUint8Array === "function")
return new Uint8Array(value.toUint8Array());
if (value instanceof ArrayBuffer) return new Uint8Array(value);
if (ArrayBuffer.isView(value))
return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
} catch (e) {}
return null;
}
function badHeadError(reason: string): Error {
const err: any = new Error(reason + "，已停止该链下载。");
err.badHead = true;
return err;
}
function assertHead(fileName: string, head: Uint8Array): void {
const v = probeHead(fileName, head);
if (!v.ok && v.badHead) throw badHeadError(v.reason + "（头 " + headHex(head) + "）");
}
async function probeRemoteHead(
url: string,
fileName: string,
diag: (text: string) => void
): Promise<number> {
let resp: any;
try {
resp = await pikpakFetch(url, {
method: "GET",
headers: { ...DOWNLOAD_HEADERS, Range: "bytes=0-63" },
});
} catch (e) { return 0; }
const status = Number(resp && resp.status) || 0;
const headerOf = (name: string): string => {
try {
return String((resp.headers && resp.headers.get && resp.headers.get(name)) || "");
} catch (e) { return ""; }
};
const cr = parseContentRange(headerOf("content-range"));
let total = cr && cr.total > 0 ? cr.total : 0;
if (status === 416) return total;
if (!(status >= 200 && status < 300)) return 0;
if (!total && status === 200)
total = Number(headerOf("content-length")) || Number(resp.expectedContentLength) || 0;
let head = new Uint8Array(0);
try {
const stream = resp.dataStream || resp.body;
if (stream && typeof stream.getReader === "function") {
const reader = stream.getReader();
while (head.length < 32) {
const chunk = await reader.read();
if (chunk.done) break;
const bytes = chunkBytes(chunk.value);
if (!bytes || !bytes.length) break;
const next = new Uint8Array(head.length + bytes.length);
next.set(head);
next.set(bytes, head.length);
head = next;
}
try {
await reader.cancel();
} catch (e) {}
} else if (status === 206 && typeof resp.arrayBuffer === "function") {
head = new Uint8Array(await resp.arrayBuffer());
}
} catch (e) {
if (e && e.badHead) throw e;
return total;
}
if (head.length >= 8) {
const v = probeHead(fileName, head);
const evidence = "状态 " + status + " 类型 " + (headerOf("content-type") || "无") + " 头 " + headHex(head);
if (!v.ok && v.badHead) {
diag("PikPak 直链预检失败：" + v.reason + "（总大小 " + (total || "未知") + "，" + evidence + "），换链。");
throw badHeadError(v.reason);
}
diag("PikPak 直链预检：总大小 " + (total || "未知") + " 字节，文件头" + (v.reason ? "未知但放行（" + evidence + "）" : "正常") + "。");
}
return total;
}
async function localHeadBad(path: string, fileName: string): Promise<boolean> {
const fs = nodeFs();
let head: Uint8Array | null = null;
if (fs) {
try {
const fd = fs.openSync(path, "r");
try {
const buf = new Uint8Array(64);
const read = fs.readSync(fd, buf, 0, 64, 0);
head = read > 0 ? buf.slice(0, read) : null;
} finally {
try { fs.closeSync(fd); } catch (e) {}
}
} catch (e) { return false; }
} else {
try {
const r = await verifyCacheFile(path, await pikpakCacheDir());
head = new Uint8Array(
(String(r.headHex || "").match(/.{2}/g) || []).map((h: string) => parseInt(h, 16))
);
} catch (e) { return false; }
}
if (!head || head.length < 8) return false;
const v = probeHead(fileName, head);
return !v.ok && !!v.badHead;
}
// 流式下载，支持 Range 断点续传：已有半截文件时带 Range 续下，
// 服务端不认 Range（回 200）就清掉重下，不把整文件拼到半截后面。
async function downloadViaStream(
url: string,
destination: string,
resumeFrom: number,
onProgress: (completed: number, total: number | null, fraction: number | null) => void,
token: PikPakCancelToken,
fileName = ""
): Promise<number> {
const FM = G.FileManager;
const headers: Record<string, string> = { ...DOWNLOAD_HEADERS };
if (resumeFrom > 0) headers["Range"] = "bytes=" + resumeFrom + "-";
const resp: any = await pikpakFetch(url, { method: "GET", headers });
const status = Number(resp && resp.status) || 0;
const headerOf = (name: string): string => {
try {
return String((resp.headers && resp.headers.get && resp.headers.get(name)) || "");
} catch (e) { return ""; }
};
if (status === 416) {
const cr = parseContentRange(headerOf("content-range"));
const err: any = new Error("续传范围不被服务端接受（HTTP 416）。");
err.http416 = true;
err.servedTotal = cr && cr.total > 0 ? cr.total : 0;
throw err;
}
if (!(status >= 200 && status < 300))
throw new Error("下载失败（HTTP " + (status || "?") + "），直链可能已过期，返回重新打开。");
if (resumeFrom > 0 && status === 206) {
const cr = parseContentRange(headerOf("content-range"));
if (cr && cr.start >= 0 && cr.start !== resumeFrom) {
const err: any = new Error("服务端返回的续传起点与本地不一致。");
err.rangeMismatch = true;
err.servedTotal = cr.total > 0 ? cr.total : 0;
throw err;
}
}
let completed = resumeFrom;
if (resumeFrom > 0 && status === 200) {
await removeCacheSiblings(destination);
completed = 0;
}
const lengthHeader =
resp.expectedContentLength != null
? Number(resp.expectedContentLength)
: Number(resp.headers && resp.headers.get ? resp.headers.get("content-length") : 0) || 0;
const total = lengthHeader > 0 ? completed + lengthHeader : null;
onProgress(completed, total, null);
const stream = resp.dataStream || resp.body;
if (stream && typeof stream.getReader === "function") {
const reader = stream.getReader();
token.cancel = () => {
try {
void reader.cancel();
} catch (e) {}
};
let headPending: Uint8Array[] = [];
let headBytes = 0;
let headChecked = completed > 0;
const appendValue = async (value: any) => {
if (resp.dataStream) {
await FM.appendData(destination, value);
completed += Number(value.length != null ? value.length : value.byteLength || 0);
} else {
const bytes = chunkBytes(value) || new Uint8Array(value);
await FM.appendData(destination, G.Data.fromUint8Array(bytes));
completed += bytes.length;
}
};
for (;;) {
if (token.cancelled) throw new Error("已取消缓存。");
const chunk = await reader.read();
if (chunk.done) break;
const value = chunk.value;
if (value == null) continue;
if (!headChecked) {
const bytes = chunkBytes(value);
if (bytes) {
headPending.push(bytes);
headBytes += bytes.length;
if (headBytes < 16) continue;
const head = new Uint8Array(headBytes);
let off = 0;
for (const b of headPending) { head.set(b, off); off += b.length; }
try {
assertHead(fileName, head);
} catch (e) {
try { await reader.cancel(); } catch (e2) {}
await removeCacheSiblings(destination);
throw e;
}
headChecked = true;
for (const b of headPending)
await appendValue(resp.dataStream ? G.Data.fromUint8Array(b) : b);
headPending = [];
onProgress(completed, total, null);
continue;
}
headChecked = true;
}
await appendValue(value);
onProgress(completed, total, null);
}
if (!headChecked && headPending.length) {
const head = new Uint8Array(headBytes);
let off = 0;
for (const b of headPending) { head.set(b, off); off += b.length; }
assertHead(fileName, head);
for (const b of headPending)
await appendValue(resp.dataStream ? G.Data.fromUint8Array(b) : b);
onProgress(completed, total, null);
}
return completed;
}
const CAP = 300 * 1024 * 1024;
if (completed > 0) throw new Error("当前环境不支持流式续传，请清除缓存后重新缓存。");
if (total && total > CAP)
throw new Error("文件太大（超过 300 MB）且当前环境不支持流式下载，无法缓存播放。");
const buf = await resp.arrayBuffer();
if (token.cancelled) throw new Error("已取消缓存。");
assertHead(fileName, new Uint8Array(buf).slice(0, 64));
await FM.writeAsBytes(destination, new Uint8Array(buf));
completed = buf.byteLength;
onProgress(completed, total, null);
return completed;
}
// 分段下载宿主接线：小段 Range 逐段拼接，每段失败刷新直链重试。
// 整段/续传在同一字节点精确卡死（疑似单链限额）时切到这里。
async function downloadViaSegments(opts: {
url: string;
destination: string;
start: number;
total: number;
report: (completed: number, total: number | null, fraction: number | null) => void;
token: PikPakCancelToken;
  // 416/直链失效时刷新直链重试一次（重新解析 file_info 选链）。
refreshUrl?: () => Promise<string>;
diag: (text: string) => void;
fileName?: string;
}): Promise<number> {
const FM = G.FileManager;
return downloadSegmented({
headCheck: (bytes) => assertHead(opts.fileName || "", bytes),
url: opts.url,
total: opts.total,
start: opts.start,
headers: DOWNLOAD_HEADERS,
fetchFn: (u, init) => pikpakFetch(u, init),
append: async (bytes) => {
await FM.appendData(opts.destination, G.Data.fromUint8Array(bytes));
},
actualSize: async () =>
(await fileExists(opts.destination)) ? pikpakActualFileSize(opts.destination) : 0,
refreshUrl: opts.refreshUrl,
onProgress: (completed, total) => opts.report(completed, total, null),
diag: opts.diag,
token: opts.token,
});
}
const STALL_TIMEOUT_MS = 60000;
// 整段顺序下载停滞监测：字节数 60 秒无增长判定停滞，取消当前下载
// 并抛 stall 错误，调用方自动切分段模式从停滞点续。
async function withStallWatch(
run: () => Promise<any>,
getBytes: () => number,
token: PikPakCancelToken,
diag: (text: string) => void
): Promise<any> {
let lastBytes = getBytes();
let lastGrowthAt = Date.now();
let stalled = false;
const timer = setInterval(() => {
const now = Date.now();
const bytes = getBytes();
if (bytes > lastBytes) {
lastBytes = bytes;
lastGrowthAt = now;
return;
}
if (!stalled && isDownloadStalled(lastBytes, bytes, lastGrowthAt, now, STALL_TIMEOUT_MS)) {
stalled = true;
diag(
"PikPak 整段下载停滞：停在 " + bytes + " 字节已 " +
Math.round(STALL_TIMEOUT_MS / 1000) + " 秒无增长，切换分段下载。"
);
try {
if (token.cancel) token.cancel();
} catch (e) {}
}
}, 5000);
try {
const r = await run();
if (stalled) {
const err: any = new Error("整段下载停滞。");
err.stalled = true;
err.stallByte = getBytes();
throw err;
}
return r;
} catch (e) {
if (stalled && !token.cancelled) {
const err: any = new Error("整段下载停滞。");
err.stalled = true;
err.stallByte = getBytes();
throw err;
}
throw e;
} finally {
clearInterval(timer);
}
}
export type PikPakDownloadOpts = { key: string; url: string; fileName: string;
expectedSize: number; resume?: { shareId: string; fileId: string; parentId: string; passCode: string };
onProgress: (p: PikPakDownloadProgress) => void; token: PikPakCancelToken;
refreshUrl?: () => Promise<string>; diag?: (text: string) => void; chainQuality?: string;
chainId?: string; expectedDuration?: number; retried?: boolean; forceStream?: boolean; thumb?: string };
export async function downloadPikPakCached(opts: PikPakDownloadOpts): Promise<string> {
// 落盘前先登记在途文件名（含推导落盘名与已有条目路径）：孤儿
// 清理/统计在这期间不许碰。成功后清同视频其它链残骸再返回。
const existing = peekPikPakCache(opts.key);
const release = protectCacheNames([
existing ? existing.path : "", existing ? existing.cover || "" : "",
Path.join(cacheDirPathSync(), cacheFileName(opts.key, opts.fileName)),
]);
try {
const path = await downloadPikPakCachedInner(opts);
await pruneOtherCacheChains(opts.key);
return path;
} finally {
release();
}
}
async function downloadPikPakCachedInner(opts: PikPakDownloadOpts): Promise<string> {
const hit = await getCompletePikPakCache(opts.key, opts.fileName, opts.expectedSize, opts.expectedDuration || 0);
if (hit) {
opts.onProgress({ fraction: 1, completedBytes: hit.size, totalBytes: hit.size || null, resumedBytes: hit.size });
return hit.path;
}
const dir = await pikpakCacheDir();
const existing = peekPikPakCache(opts.key);
const destination =
existing && existing.path ? existing.path : Path.join(dir, cacheFileName(opts.key, opts.fileName));
let expected = Number(opts.expectedSize) || 0;
const diag = opts.diag || (() => {});
const chain = opts.chainId || opts.chainQuality || "";
let forceStream = !!opts.forceStream;
const makeEntry = (complete: boolean, size: number, exp: number, duration: number,
container = "", pathOverride = ""): PikPakCacheEntry => ({
key: opts.key, path: pathOverride || destination, name: safeFileName(opts.fileName), size, expected: exp, container,
complete, at: Date.now(), shareId: opts.resume?.shareId || "", fileId: opts.resume?.fileId || "",
parentId: opts.resume?.parentId || "", passCode: opts.resume?.passCode || "", chain, duration,
thumb: opts.thumb || (existing && existing.thumb) || "", cover: (existing && existing.cover) || "",
});
const invalidate = async () => {
// 失效整组删（源/remux/临时）；封面先留着供同链重试复用，
// 最终放弃时由删除/孤儿清理收尾，不在这里误删后留坏封面路径。
savePikPakCacheIndex(loadPikPakCacheIndex().filter((e) => e.key !== opts.key));
await removeCacheSiblings(destination);
};
const retryFresh = async (): Promise<string> => {
let freshUrl = opts.url;
if (opts.refreshUrl) {
try {
const fresh = await opts.refreshUrl();
if (fresh) freshUrl = fresh;
} catch (e) {}
}
return downloadPikPakCached({ ...opts, url: freshUrl, expectedSize: expected, retried: true, forceStream: true });
};
if (opts.token.cancelled) throw new Error("已取消缓存。");
const servedTotal = await probeRemoteHead(opts.url, opts.fileName, diag);
if (servedTotal > 0) expected = servedTotal;
  // 续传偏移认实际落盘大小，不认登记值：登记来自下载进度，可能虚高，
  // 虚高偏移会把数据拼错位，达到服务端总大小还会反复 416。
let actual = (await fileExists(destination)) ? await pikpakActualFileSize(destination) : 0;
if (actual > 0 && (actual < 16 || (await localHeadBad(destination, opts.fileName)))) {
diag("PikPak 本地半截文件头异常（" + actual + " 字节），已失效删除，从头缓存。");
await invalidate();
actual = 0;
forceStream = true;
}
let resumeFrom = resumeOffsetFor(actual, expected);
if (resumeFrom < 0) {
const v = await verifyPikPakCacheFile(destination, opts.fileName, expected, opts.expectedDuration || 0);
if (v.ok) {
const remuxed = await remuxTsIfNeeded(destination, v.container, diag);
const finalPath = remuxed ? remuxed.path : destination;
const finalSize = remuxed ? remuxed.size : v.size;
savePikPakCacheIndex(upsertPikPakCacheEntry(loadPikPakCacheIndex(),
makeEntry(true, finalSize, expected, (remuxed && remuxed.duration) || v.duration || opts.expectedDuration || 0,
remuxed ? remuxed.container : v.container, finalPath)));
opts.onProgress({ fraction: 1, completedBytes: finalSize, totalBytes: finalSize, resumedBytes: finalSize });
return finalPath;
}
diag("PikPak 缓存大小已达预期但校验不过（" + v.reason + "），已失效删除。");
await invalidate();
if (v.preview || v.codecUnsupported) {
const err: any = new Error(v.reason + "。");
err.preview = !!v.preview; err.codecUnsupported = !!v.codecUnsupported;
throw err;
}
actual = 0;
resumeFrom = 0;
forceStream = true;
}
let lastCompleted = resumeFrom;
const report = (completed: number, total: number | null, fraction: number | null) => {
lastCompleted = Math.max(lastCompleted, completed);
const totalBytes = expected > 0 ? expected : total;
opts.onProgress({ fraction: progressFraction(completed, totalBytes || 0, fraction),
completedBytes: completed, totalBytes, resumedBytes: resumeFrom });
};
report(resumeFrom, expected || null, null);
const registerPartial = async () => {
const size = (await fileExists(destination)) ? await pikpakActualFileSize(destination) : 0;
savePikPakCacheIndex(upsertPikPakCacheEntry(loadPikPakCacheIndex(),
makeEntry(false, size, expected, opts.expectedDuration || 0)));
return size;
};
const finishIfValid = async (verifyExpected: number): Promise<string | null> => {
const verdict = await verifyPikPakCacheFile(destination, opts.fileName, verifyExpected, opts.expectedDuration || 0);
if (!verdict.ok) return null;
diag("PikPak 缓存结构：容器 " + (verdict.container || "未知") + "，时长 " + (verdict.duration ? Math.round(verdict.duration) + " 秒" : "未知") +
"，轨道 " + ((verdict.tracks || []).map((t) => (t.handler || "?") + ":" + (t.codec || "?")).join("/") || "未知") + "。");
const remuxed = await remuxTsIfNeeded(destination, verdict.container, diag);
const finalPath = remuxed ? remuxed.path : destination;
const finalSize = remuxed ? remuxed.size : verdict.size;
savePikPakCacheIndex(upsertPikPakCacheEntry(loadPikPakCacheIndex(),
makeEntry(true, finalSize, verifyExpected || expected,
(remuxed && remuxed.duration) || verdict.duration || opts.expectedDuration || 0,
remuxed ? remuxed.container : verdict.container, finalPath)));
opts.onProgress({ fraction: 1, completedBytes: finalSize, totalBytes: finalSize, resumedBytes: resumeFrom });
return finalPath;
};
let url = opts.url;
let segmentedTried = false;
const limitMessage = (stallByte: number): string =>
"缓存停在 " + stallByte + " 字节处，分段下载也被服务端拒绝，疑似网盘单链字节限额/授权范围限制" +
(opts.chainQuality === "transcoded"
? "（当前已是转码链）。可稍后重试，或换一个分享链接再缓存。"
: "（原画链）。");
  // 分段模式：从实际落盘大小逐段续。成功返回 true；单链限额抛带提示的错。
const trySegmented = async (fromActual: number): Promise<boolean> => {
if (segmentedTried || !(expected > 0) || fromActual >= expected) return false;
segmentedTried = true;
diag("PikPak 切分段：" + fromActual + " 续，共 " + expected + "。");
try {
await downloadViaSegments({
url,
destination,
start: fromActual,
total: expected,
report,
token: opts.token,
refreshUrl: opts.refreshUrl,
diag,
fileName: opts.fileName,
});
return true;
} catch (e) {
if (opts.token.cancelled) {
await registerPartial();
throw new Error("已取消缓存。");
}
if (e && e.badHead) {
await invalidate();
throw e;
}
await registerPartial();
if (e && e.singleLinkLimit) {
const err: any = new Error(limitMessage(Number(e.stallByte) || fromActual));
err.singleLinkLimit = true;
err.stallByte = Number(e.stallByte) || fromActual;
throw err;
}
throw e;
}
};
try {
await withStallWatch(
async () => {
const DM = G.DownloadManager;
if (resumeFrom > 0) {
await downloadViaStream(url, destination, resumeFrom, report, opts.token, opts.fileName);
} else if (!forceStream && DM && typeof DM.open === "function") {
try {
await downloadViaManager(DM, url, destination, report, opts.token);
} catch (e) {
if (opts.token.cancelled) throw new Error("已取消缓存。");
if (e && e.stalled) throw e;
            // 下载管理器失败但已落盘一部分：按实际大小流式续传，不整段重来。
const partial = (await fileExists(destination))
? await pikpakActualFileSize(destination)
: 0;
resumeFrom = resumeOffsetFor(partial, expected);
if (resumeFrom < 0) return;
if (
resumeFrom > 0 &&
(resumeFrom < 16 || (await localHeadBad(destination, opts.fileName)))
) {
await removeCacheSiblings(destination);
resumeFrom = 0;
}
lastCompleted = resumeFrom;
await downloadViaStream(url, destination, resumeFrom, report, opts.token, opts.fileName);
}
} else {
await downloadViaStream(url, destination, 0, report, opts.token, opts.fileName);
}
},
() => lastCompleted,
opts.token,
diag
);
} catch (e) {
if (opts.token.cancelled) {
await registerPartial();
throw new Error("已取消缓存。");
}
if (e && e.badHead) {
await invalidate();
throw e;
}
  // 整段下载"完成"但不完整，且精确停在某字节：分段从停滞点续。
const sizeNow = await registerPartial();
if (e && (e.http416 || e.rangeMismatch)) {
const plan = plan416Recovery(sizeNow, Number(e.servedTotal) || 0);
diag(
"PikPak 续传 416：本地实际 " + sizeNow + " 字节，服务端总大小 " +
(Number(e.servedTotal) || "未知") + "，自愈策略 " + plan + "，转分段下载。"
);
if (plan === "verify") {
if (sizeNow === Number(e.servedTotal)) {
const done = await finishIfValid(sizeNow);
if (done) return done;
}
diag("PikPak 缓存已污染（本地 " + sizeNow + " 字节校验不过），已失效删除。");
await invalidate();
if (!opts.retried) return retryFresh();
throw badHeadError("缓存校验不过且重下仍失败");
}
      // 不再整段重下（真机证明整段也精确停在同一字节）：分段逐段续。
if (!(await trySegmented(sizeNow))) throw e;
} else if (e && e.stalled) {
diag("PikPak 停滞点 " + sizeNow + " 字节，转分段下载续。");
if (!(await trySegmented(sizeNow))) throw e;
} else if (expected > 0 && sizeNow > 0 && sizeNow < expected) {
      // 网络中断等中途失败：分段模式逐段续，每段可刷新直链。
diag("PikPak 整段下载中断于 " + sizeNow + " 字节，转分段下载续。");
if (!(await trySegmented(sizeNow))) throw e;
} else {
throw e;
}
}
let done = await finishIfValid(expected);
if (done) return done;
const sizeNow = await registerPartial();
if (expected > 0 && sizeNow < expected) {
diag(
"PikPak 整段下载停在 " + sizeNow + " 字节（应为 " + expected +
" 字节），转分段下载续。"
);
if (await trySegmented(sizeNow)) {
done = await finishIfValid(expected);
if (done) return done;
}
}
const verdict = await verifyPikPakCacheFile(destination, opts.fileName, expected, opts.expectedDuration || 0);
if (verdict.badHead || verdict.preview || verdict.codecUnsupported || (expected > 0 && verdict.size >= expected)) {
diag("PikPak 下载完成但校验不过（" + verdict.reason + "），已失效删除。");
await invalidate();
if (!opts.retried) return retryFresh();
throw badHeadError("重下后仍校验不过（" + verdict.reason + "）");
}
await registerPartial();
const err: any = new Error(verdict.reason + "。点「续传缓存」补齐剩余部分。");
err.incomplete = true;
throw err;
}
export async function pikpakCacheStats(): Promise<{ count: number; completeCount: number; bytes: number }> {
const list = loadPikPakCacheIndex();
const alive: PikPakCacheEntry[] = [];
const dropped: PikPakCacheEntry[] = [];
for (const e of list) {
// 在途条目（下载/remux/校验中）不校验不删除：文件正被写，
// 此刻校验不过或路径暂时不存在都不代表缓存失效。
if (isProtectedCacheName(e.path)) { alive.push(e); continue; }
if (!(await fileExists(e.path))) { dropped.push(e); continue; }
if (e.complete) {
try {
const v = await verifyPikPakCacheFile(e.path, e.name, (e.container === "ts-remux" || e.container === "ts-remux3") ? e.size : e.expected || 0, e.duration || 0);
if (!v.ok) { dropped.push(e); continue; }
} catch (err) {}
}
alive.push(e);
}
if (dropped.length) {
savePikPakCacheIndex(alive);
// 失效条目整组删（封面/兄弟文件），不只删登记路径留残骸。
await removeCacheEntryFiles(dropped, alive, true);
}
return {
count: alive.length,
completeCount: alive.filter((e) => e.complete).length,
bytes: pikpakCacheTotalBytes(alive),
};
}
export async function clearPikPakCache(): Promise<number> {
const list = loadPikPakCacheIndex();
// 先清索引再删文件：期间异步抽帧/补查复查索引失败，不会把
// 封面/缩略图写回已清理的条目。最后扫一遍孤儿（在途文件保留）。
savePikPakCacheIndex([]);
let removed = await removeCacheEntryFiles(list, [], false);
removed += await cleanupPikPakCacheOrphans();
return removed;
}
// 删除一个视频的全部链条目与文件整组（key 传链 key 或 base key
// 都一样）。调用方若有同视频任务在跑，须先取消并等其收尾，
// 否则任务收尾登记半截会把条目写回来（界面删除路径已处理）。
export async function removePikPakCacheEntry(key: string): Promise<number> {
const part = cacheDeletePartition(loadPikPakCacheIndex(), key);
savePikPakCacheIndex(part.keep);
return removeCacheEntryFiles(part.hit, part.keep, false);
}
