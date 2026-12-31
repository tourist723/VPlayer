// PikPak 缓存纯逻辑（不依赖宿主，可离线测试）：缓存索引、完整性判定、
// 格式探针。宿主层负责下载落盘与读文件字节，判定口径全在这里。
// 完整性门槛：实际大小 == 预期大小 且格式探针通过，才登记为完整缓存
// 并允许本地播放。宿主下载报完成不算数（曾有下载管理器提前报完成、
// 实际只下了一半的真机记录），半截文件只登记为未完成供断点续传。
  // 续传定位（未完成任务在缓存管理里点续传时重新解析直链用）
// 实际大小判定：预期已知必须相等；预期未知要求实际非空（探针再兜底）。
// 进度口径：百分比只认实际字节/总大小，宿主 fraction 仅在字节缺失时参考。
// MP4/MOV/M4V：走顶层盒子找 moov。截断文件通常缺 moov（在文件尾部），
// 大小对了但 moov 缺失同样判不完整，不登记播放。
// 按扩展名选探针：mp4 系走盒子；已知容器查魔数；未知容器只靠大小判定，
// 原因里如实标注未做格式探针。
// 大小 + 探针组合判定。actualSize 由宿主 stat 得到；读不到大小直接判失败。
// ---------- Range / 416 自愈判定（纯逻辑） ----------
// 解析 Content-Range： "bytes 100-199/500" 或 416 的 "bytes */500"。
// 416 后怎么自愈：本地实际大小已达到服务端总大小 → 走完整性校验
// （直链实际对象可能小于元数据大小，下完却永远判不完整、续传必 416）；
// 本地小于服务端总大小 → 用实际大小作偏移刷新直链重试；
// 拿不到服务端总大小 → 刷新直链后仍 416 就整段重下。
export type PikPakCacheEntry = { key: string; path: string; name: string; size: number;
expected: number; complete: boolean; at: number; shareId?: string; fileId?: string;
parentId?: string; passCode?: string; chain?: string; duration?: number; container?: string; thumb?: string; cover?: string };
export function sanitizePikPakCacheIndex(raw: any): PikPakCacheEntry[] {
if (!Array.isArray(raw)) return [];
const out: PikPakCacheEntry[] = [], seen = new Set<string>();
for (const item of raw) {
if (!item || typeof item !== "object") continue;
const key = String(item.key || ""), path = String(item.path || "");
if (!key || !path || seen.has(key)) continue;
seen.add(key);
out.push({ key, path, name: String(item.name || ""), size: Number(item.size) || 0,
expected: Number(item.expected) || 0, complete: item.complete === true, at: Number(item.at) || 0,
shareId: String(item.shareId || ""), fileId: String(item.fileId || ""),
parentId: String(item.parentId || ""), passCode: String(item.passCode || ""),
chain: String(item.chain || ""), duration: Number(item.duration) || 0, container: String(item.container || ""),
thumb: /^https?:\/\//.test(String(item.thumb || "")) ? String(item.thumb) : "",
cover: /^\//.test(String(item.cover || "")) && String(item.cover).length < 1000 ? String(item.cover) : "" });
}
return out;
}
export function upsertPikPakCacheEntry(list: PikPakCacheEntry[], entry: PikPakCacheEntry): PikPakCacheEntry[] {
return [entry].concat(list.filter((e) => e.key !== entry.key));
}
export function pikpakCacheTotalBytes(list: PikPakCacheEntry[]): number {
return list.reduce((sum, e) => sum + (Number(e.size) || 0), 0);
}
export function verifyDownloadedSize(expectedSize: number, actualSize: number): { ok: boolean; reason: string } {
const expected = Number(expectedSize) || 0;
const actual = Number(actualSize) || 0;
if (!(actual > 0)) return { ok: false, reason: "下载完成但文件为空或读不到" };
if (expected > 0 && actual !== expected)
return {
ok: false,
reason:
actual < expected
? "缓存不完整：实际 " + actual + " 字节，应为 " + expected + " 字节"
: "缓存大小异常：实际 " + actual + " 字节，应为 " + expected + " 字节",
};
return { ok: true, reason: "" };
}
export function progressFraction(completedBytes: number, totalBytes: number, hostFraction?: number | null): number | null {
const done = Number(completedBytes) || 0;
const total = Number(totalBytes) || 0;
if (total > 0) return Math.max(0, Math.min(1, done / total));
if (hostFraction != null && isFinite(hostFraction))
return Math.max(0, Math.min(1, Number(hostFraction)));
return null;
}
// ---------- 格式探针 ----------
// readAt(offset, length) 由宿主注入（node:fs 或 Python 桥），返回实际读到的字节。
export type ReadAtFn = (offset: number, length: number) => Uint8Array | null;
export type Mp4Track = { handler: string; codec: string; duration: number };
export type ProbeVerdict = { ok: boolean; reason: string; container: string; badHead?: boolean;
duration?: number; codecs?: string[]; tracks?: Mp4Track[]; codecUnsupported?: boolean; preview?: boolean };
function ascii(bytes: Uint8Array, start: number, len: number): string {
let s = "";
for (let i = 0; i < len && start + i < bytes.length; i++)
s += String.fromCharCode(bytes[start + i]);
return s;
}
function u32be(bytes: Uint8Array, start: number): number {
return (
bytes[start] * 16777216 + bytes[start + 1] * 65536 + bytes[start + 2] * 256 + bytes[start + 3]
);
}
const MP4_OK_CODEC = /^(avc1|avc3|hvc1|hev1|dvh1|dvhe)$/;
const MP4_BAD_CODEC = /^(av01|vp08|vp09|mp4v|divx|xvid|wmv3|vc-1|rv40|h263|s263|encv|mjpg|jpeg|png)$/;
export function mp4CodecPlayable(codec: string): boolean | null {
const c = String(codec || "").toLowerCase();
if (MP4_OK_CODEC.test(c)) return true;
if (MP4_BAD_CODEC.test(c)) return false;
return null;
}
function boxDuration(b: Uint8Array): number {
if (!b || b.length < 20) return 0;
const v = b[0];
const tsAt = v === 1 ? 20 : 12;
const durAt = v === 1 ? 24 : 16;
if (b.length < durAt + 4) return 0;
const timescale = u32be(b, tsAt);
if (!(timescale > 0)) return 0;
let dur = u32be(b, durAt);
if (v === 1) {
if (b.length < 32) return 0;
dur = dur * 4294967296 + u32be(b, 28);
}
return dur / timescale;
}
export function inspectMp4(readAt: ReadAtFn, size: number): { duration: number; tracks: Mp4Track[];
codecs: string[]; hasMoov: boolean; hasFtyp: boolean } {
const tracks: Mp4Track[] = [];
let duration = 0, hasMoov = false, hasFtyp = false, boxes = 0;
const containers = ["moov", "trak", "mdia", "minf", "stbl", "edts", "dinf", "udta"];
const walk = (start: number, end: number, depth: number, track: Mp4Track | null) => {
let off = start;
while (off + 8 <= end && boxes++ < 1024 && depth <= 8) {
const h = readAt(off, 16);
if (!h || h.length < 8) return;
let boxSize = u32be(h, 0);
const type = ascii(h, 4, 4);
let headLen = 8;
if (boxSize === 1) {
if (h.length < 16 || u32be(h, 8) > 0) return;
boxSize = u32be(h, 12); headLen = 16;
} else if (boxSize === 0) boxSize = end - off;
if (boxSize < headLen || off + boxSize > end + 8) return;
const body = off + headLen, boxEnd = Math.min(end, off + boxSize);
if (type === "ftyp" || type === "styp") hasFtyp = true;
if (type === "moov" || type === "moof") hasMoov = true;
if (type === "mvhd") duration = boxDuration(readAt(body, 32) || new Uint8Array(0));
else if (type === "mdhd" && track)
track.duration = boxDuration(readAt(body, 32) || new Uint8Array(0));
else if (type === "hdlr" && track) {
const b = readAt(body, 12);
if (b && b.length >= 12) track.handler = ascii(b, 8, 4);
} else if (type === "stsd" && track) {
const b = readAt(body, 16);
if (b && b.length >= 16 && u32be(b, 4) > 0) track.codec = ascii(b, 12, 4);
}
if (containers.indexOf(type) >= 0 || type === "meta") {
let child: Mp4Track | null = track;
if (type === "trak") { child = { handler: "", codec: "", duration: 0 }; tracks.push(child); }
walk(body + (type === "meta" ? 4 : 0), boxEnd, depth + 1, child);
}
off += boxSize;
}
};
walk(0, size, 0, null);
if (!(duration > 0)) duration = tracks.reduce((m, t) => Math.max(m, t.duration || 0), 0);
const codecs = tracks.map((t) => t.codec).filter(Boolean);
return { duration, tracks, codecs, hasMoov, hasFtyp };
}
// 时长截断判定：实际时长明显短于原文件（<80% 且差 >5 秒）即半成品。
// 转封装产物、已登记完整条目都用同一口径，避免半截 TS 封装后冒充完成。
export function durationTruncated(actualDuration: number,
expectedDuration: number): boolean {
const actual = Number(actualDuration) || 0;
let expected = Number(expectedDuration) || 0;
if (expected > 21600 && actual > 0 &&
Math.abs(expected / 1000 - actual) < expected / 5000) expected /= 1000;
return expected > 0 && actual > 0 && actual < expected * 0.8 &&
expected - actual > 5;
}
export function judgeMp4(info: { duration: number; tracks: Mp4Track[]; codecs: string[] },
expectedDuration = 0): ProbeVerdict {
const base = { container: "mp4", duration: info.duration, codecs: info.codecs, tracks: info.tracks };
const videos = info.tracks.filter((t) => t.handler === "vide" || mp4CodecPlayable(t.codec) !== null);
if (!info.tracks.length)
return { ...base, ok: false, reason: "MP4 结构未知（无轨道信息），不登记完整" };
if (info.tracks.length && !videos.length)
return { ...base, ok: false, codecUnsupported: true, reason: "MP4 无视频轨道（" + (info.codecs.join("/") || "未知") + "），系统播放器无法播放" };
const known = videos.map((t) => mp4CodecPlayable(t.codec)).filter((x) => x !== null);
if (known.length && known.every((x) => x === false))
return { ...base, ok: false, codecUnsupported: true, reason: "视频编码系统播放器不支持：" + videos.map((t) => t.codec).join("/") };
let exp = Number(expectedDuration) || 0;
if (exp > 21600 && info.duration > 0 && Math.abs(exp / 1000 - info.duration) < exp / 5000) exp /= 1000;
if (durationTruncated(info.duration, exp))
return { ...base, ok: false, preview: true, reason: "疑似预览截断：缓存时长 " + Math.round(info.duration) + " 秒，原文件约 " + Math.round(exp) + " 秒" };
return { ...base, ok: true, reason: "" };
}
export function probeMp4(readAt: ReadAtFn, size: number, expectedDuration = 0): ProbeVerdict {
const info = inspectMp4(readAt, size);
const base = { container: "mp4", duration: info.duration, codecs: info.codecs, tracks: info.tracks };
if (info.hasMoov) return judgeMp4(info, expectedDuration);
if (!info.hasFtyp) {
const head = readAt(0, 32) || new Uint8Array(0);
if (isErrorPageHead(head) || head.every((b) => b === 0))
return { ...base, ok: false, reason: "文件头是错误页或全零（非视频数据）", badHead: true };
return { ...base, ok: false, reason: "MP4 结构未知（未找到 moov，头 " + headHex(head) + "），不登记完整" };
}
return { ...base, ok: false, reason: "MP4 缺 moov 索引（文件不完整或未下完）" };
}
const MAGIC: { exts: string[]; check: (head: Uint8Array) => boolean; label: string }[] = [
{ exts: ["mkv", "webm"], label: "Matroska/WebM", check: (h) => h.length >= 4 && h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3 },
{ exts: ["avi"], label: "AVI", check: (h) => ascii(h, 0, 4) === "RIFF" && ascii(h, 8, 4) === "AVI " },
{ exts: ["flv"], label: "FLV", check: (h) => ascii(h, 0, 3) === "FLV" },
{ exts: ["ts", "m2ts"], label: "MPEG-TS", check: (h) => h.length >= 1 && h[0] === 0x47 },
{ exts: ["rmvb", "rm"], label: "RMVB", check: (h) => ascii(h, 0, 4) === ".RMF" },
];
function probeContainer(fileName: string, readAt: ReadAtFn, size: number, expectedDuration = 0): ProbeVerdict {
const tsHead = readAt(0, 377);
if (tsHead && tsHead.length >= 377 && tsHead[0] === 0x47 && tsHead[188] === 0x47 && tsHead[376] === 0x47)
return { ok: true, reason: "", container: "ts" };
const m = /\.([a-z0-9]{2,5})$/i.exec(String(fileName || "").toLowerCase());
const ext = m ? m[1] : "";
if (ext === "mp4" || ext === "mov" || ext === "m4v") return probeMp4(readAt, size, expectedDuration);
const magic = MAGIC.find((x) => x.exts.indexOf(ext) >= 0);
if (magic) {
const head = readAt(0, 16);
if (!head || head.length < 4)
return { ok: false, reason: "读不到文件头，缓存可能不完整", container: ext };
if (!magic.check(head))
return { ok: false, reason: "文件头与 " + magic.label + " 格式不符（可能下到了错误页）", container: ext, badHead: true };
return { ok: true, reason: "", container: ext };
}
return { ok: true, reason: "未知容器，未做格式探针", container: ext };
}
export type VerifyVerdict = ProbeVerdict & { size: number };
export function verifyCacheBytes(opts: { fileName: string; expectedSize: number; actualSize: number;
readAt: ReadAtFn; expectedDuration?: number }): VerifyVerdict {
const sizeCheck = verifyDownloadedSize(opts.expectedSize, opts.actualSize);
if (!sizeCheck.ok)
return { ok: false, size: Number(opts.actualSize) || 0, reason: sizeCheck.reason, container: "" };
const probe = probeContainer(opts.fileName, opts.readAt, opts.actualSize, opts.expectedDuration || 0);
if (!probe.ok) return { ...probe, size: opts.actualSize };
return { ...probe, ok: true, size: opts.actualSize };
}
export function chainIdFor(quality: string, height: number): string {
if (quality === "transcoded") return height > 0 ? "t" + height + "p" : "transcoded";
return quality || "origin";
}
export function baseCacheKey(key: string): string {
const i = String(key || "").indexOf("#");
return i >= 0 ? String(key).slice(0, i) : String(key || "");
}
// 同一视频多链条目里挑展示/播放代表：完整优先，其次最近登记、
// 再其次已下字节多。文件列表一次建表复用，不逐行重读全索引。
function betterCacheEntry(a: PikPakCacheEntry,
b: PikPakCacheEntry): PikPakCacheEntry {
if (a.complete !== b.complete) return a.complete ? a : b;
if ((a.at || 0) !== (b.at || 0)) return (a.at || 0) > (b.at || 0) ? a : b;
return (a.size || 0) >= (b.size || 0) ? a : b;
}
export function bestCacheEntryByBaseKey(list: PikPakCacheEntry[]):
Record<string, PikPakCacheEntry> {
const out: Record<string, PikPakCacheEntry> = {};
for (const e of list || []) {
const base = baseCacheKey(e.key);
if (!base) continue;
out[base] = out[base] ? betterCacheEntry(out[base], e) : e;
}
return out;
}
// 跨分享完整缓存命中：fileId 全局唯一，同一文件经另一分享打开时
// 已有完整缓存直接播，不重复下载。只认完整条目——半截是另一条链
// 的文件，拿来续传会串文件；条目 fileId 缺失时退回 key 后段比对。
export function findCompleteCacheByFileId(list: PikPakCacheEntry[],
fileId: string): PikPakCacheEntry | null {
const fid = String(fileId || "");
if (!fid) return null;
let best: PikPakCacheEntry | null = null;
for (const e of list || []) {
if (!e.complete || !e.path) continue;
const entryFid = e.fileId || baseCacheKey(e.key).split("/")[1] || "";
if (entryFid !== fid) continue;
best = best ? betterCacheEntry(best, e) : e;
}
return best;
}
export function completeCacheByFileId(list: PikPakCacheEntry[]):
Record<string, PikPakCacheEntry> {
const out: Record<string, PikPakCacheEntry> = {};
for (const e of list || []) {
if (!e.complete || !e.path) continue;
const fid = e.fileId || baseCacheKey(e.key).split("/")[1] || "";
if (!fid) continue;
out[fid] = out[fid] ? betterCacheEntry(out[fid], e) : e;
}
return out;
}
// 缓存列表行序：进行中（排队/下载）永远置顶且不受窗口预算截断，
// 否则完整缓存超过一窗时正在下载的任务被藏到「显示更多」后面，
// 用户看不到进度也点不到取消；其余任务次之，完整/半截按原序。
export function orderCacheTasksActiveFirst<T extends { status: string }>(
tasks: T[]): T[] {
const active = (tasks || []).filter(
(t) => t.status === "queued" || t.status === "running");
const rest = (tasks || []).filter(
(t) => t.status !== "queued" && t.status !== "running");
return active.concat(rest);
}
// 删除一个视频要删它全部链条目（原画/各转码档各一份文件+封面）：
// 只删点中的那条链，其余链文件会留在缓存文件夹里“莫名出现”。
// key 传完整链 key 或 base key 都一样，按 base 归组。
export function cacheDeletePartition(list: PikPakCacheEntry[], key: string):
{ hit: PikPakCacheEntry[]; keep: PikPakCacheEntry[] } {
const base = baseCacheKey(key);
const hit: PikPakCacheEntry[] = [], keep: PikPakCacheEntry[] = [];
for (const e of list || [])
if (base && baseCacheKey(e.key) === base) hit.push(e); else keep.push(e);
return { hit, keep };
}
// 某条链缓存成功后，同视频其它链条目（换链前留下的半截/旧完整）
// 不再需要：留着只会占空间且删除时漏删。keepKey 为胜出链。
export function cacheOtherChainPartition(list: PikPakCacheEntry[], keepKey: string):
{ hit: PikPakCacheEntry[]; keep: PikPakCacheEntry[] } {
const base = baseCacheKey(keepKey);
const hit: PikPakCacheEntry[] = [], keep: PikPakCacheEntry[] = [];
for (const e of list || [])
if (base && e.key !== keepKey && baseCacheKey(e.key) === base) hit.push(e);
else keep.push(e);
return { hit, keep };
}
// 一个缓存文件在同目录下的全部兄弟文件：TS 源、remux 产物、
// remux 的 samples 临时文件、seek 修复临时文件。删除/孤儿判定
// 都要整组看，只删索引登记的那个路径必然漏掉其余几个。
export function cacheSiblingPaths(path: string): string[] {
let core = String(path || "");
if (!core) return [];
const suffixes = [".remux.progress", ".seekfix.mp4", ".samples.tmp", ".remux.mp4"];
let stripped = true;
while (stripped) {
stripped = false;
for (const s of suffixes)
if (core.toLowerCase().endsWith(s)) {
core = core.slice(0, core.length - s.length);
stripped = true;
}
}
if (!core) return [String(path)];
return [core, core + ".remux.mp4", core + ".remux.mp4.samples.tmp",
core + ".samples.tmp", core + ".seekfix.mp4", core + ".remux.mp4.seekfix.mp4",
core + ".remux.mp4.remux.progress"];
}
function cacheBaseName(name: string): string {
const parts = String(name || "").split("/");
return parts[parts.length - 1] || "";
}
// 只认本脚本自己会生成的文件名形态：key 摘要（24 位 hex）打头，
// 或 remux/seekfix/samples/cover 兄弟后缀。缓存目录在 Documents
// 里用户可见，形态之外的文件一律不碰，宁可漏清不可误删。
export function isCacheOwnedFileName(name: string): boolean {
const base = cacheBaseName(name);
if (!base) return false;
if (/^[0-9a-f]{24}\./.test(base)) return true;
return /\.(remux\.mp4|seekfix\.mp4|samples\.tmp|cover\.jpg|remux\.progress)$/i.test(base);
}
// 孤儿清理计划：目录里形态属本脚本、且不被索引引用、也不在
// 保护名单（正在下载/校验/抽帧）里的文件。引用与保护都按兄弟
// 整组展开：索引登记 TS 源时，它的 remux 产物不算孤儿，反之亦然。
// 删除/保护候选 key：未完成任务取消后半截可能还没登记索引，
// 只按索引删必然残留。落盘名由链 key 摘要决定，故按 base 展开
// 全部可能链（原画/转码/旧版/常见清晰度档）反推摘要定位文件。
export function cacheCandidateKeys(baseKeys: string[],
chain = "", chainLabel = ""): string[] {
const out: string[] = [];
const add = (k: string) => { if (k && out.indexOf(k) < 0) out.push(k); };
const height = Number(String(chainLabel || "").replace(/[^0-9]/g, "")) || 0;
for (const raw of baseKeys || []) {
const base = baseCacheKey(raw);
if (!base) continue;
add(base);
for (const id of ["origin", "transcoded", "legacy",
"t144p", "t240p", "t360p", "t480p", "t540p", "t720p",
"t1080p", "t1440p", "t2160p"]) add(base + "#" + id);
if (chain) add(base + "#" + chainIdFor(chain, height));
}
return out;
}
export function cacheKeyDigestPrefixes(keys: string[]): string[] {
const out: string[] = [];
for (const k of keys || []) {
const d = md5Hex(k).slice(0, 24);
if (out.indexOf(d) < 0) out.push(d);
}
return out;
}
// 按候选 key 摘要计划删除目录文件：只认本脚本形态且摘要命中，
// 保留名单（其它条目仍引用）不删。封面/兄弟后缀同摘要一并带走。
export function planDerivedCacheFiles(fileNames: string[],
candidateKeys: string[], keepNames: string[]): string[] {
const prefixes = cacheKeyDigestPrefixes(candidateKeys);
const keep = new Set((keepNames || []).map(cacheBaseName));
const out: string[] = [];
for (const name of fileNames || []) {
const base = cacheBaseName(name);
if (!base || keep.has(base) || out.indexOf(base) >= 0) continue;
if (!isCacheOwnedFileName(base)) continue;
if (prefixes.some((d) => base.indexOf(d + ".") === 0)) out.push(base);
}
return out;
}
export function planOrphanCacheFiles(fileNames: string[], referencedNames: string[],
protectedNames: string[], protectedPrefixes: string[] = []): string[] {
const keep = new Set<string>();
for (const name of (referencedNames || []).concat(protectedNames || [])) {
const base = cacheBaseName(name);
if (!base) continue;
keep.add(base);
for (const sib of cacheSiblingPaths(base)) keep.add(cacheBaseName(sib));
}
const out: string[] = [], seen = new Set<string>();
for (const name of fileNames || []) {
const base = cacheBaseName(name);
if (!base || seen.has(base)) continue;
seen.add(base);
if (isCacheOwnedFileName(base) && !keep.has(base) &&
!(protectedPrefixes || []).some((d) => d && base.indexOf(d + ".") === 0))
out.push(base);
}
return out;
}
const HEAD_BOX = ["ftyp", "styp", "free", "skip", "wide", "moov", "moof", "mdat", "pnot", "sidx"];
export function headHex(head: Uint8Array): string {
let out = "";
for (let i = 0; i < Math.min(32, head ? head.length : 0); i++)
out += (head[i] < 16 ? "0" : "") + head[i].toString(16);
return out;
}
export function isErrorPageHead(head: Uint8Array): boolean {
if (!head || !head.length) return false;
let i = 0;
if (head.length >= 3 && head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) i = 3;
while (i < head.length && (head[i] === 32 || head[i] === 9 || head[i] === 10 || head[i] === 13)) i++;
if (i >= head.length) return false;
const c = head[i];
if (c === 0x7b || c === 0x5b) return true;
if (c !== 0x3c) return false;
const t = ascii(head, i, Math.min(16, head.length - i)).toLowerCase();
return t.indexOf("<!doctype") === 0 || t.indexOf("<html") === 0 || t.indexOf("<?xml") === 0 || t.indexOf("<head") === 0 || t.indexOf("<body") === 0;
}
export function probeHead(fileName: string, head: Uint8Array): ProbeVerdict {
const m = /\.([a-z0-9]{2,5})$/i.exec(String(fileName || "").toLowerCase());
const ext = m ? m[1] : "";
if (!head || head.length < 8)
return { ok: false, reason: "文件头太短，无法校验", container: ext };
if (isErrorPageHead(head))
return { ok: false, reason: "首字节是 HTML/JSON 错误页", container: ext, badHead: true };
if (head.every((b) => b === 0))
return { ok: false, reason: "首字节全零（非视频数据）", container: ext, badHead: true };
if (head[0] === 0x47) return { ok: true, reason: "", container: "ts" };
const type = ascii(head, 4, 4);
const boxSize = u32be(head, 0);
if (HEAD_BOX.indexOf(type) >= 0 && (boxSize === 0 || boxSize === 1 || boxSize >= 8))
return { ok: true, reason: "", container: ext || "mp4" };
const magic = MAGIC.find((x) => x.check(head));
if (magic) return { ok: true, reason: "", container: ext };
return { ok: true, reason: "未知容器头 " + headHex(head), container: ext };
}
export function migrateLegacyCacheIndex(list: PikPakCacheEntry[]): { list: PikPakCacheEntry[]; dropped: PikPakCacheEntry[] } {
const out: PikPakCacheEntry[] = [];
const dropped: PikPakCacheEntry[] = [];
const seen = new Set<string>();
for (const e of list) {
let key = e.key;
if (key.indexOf("#") < 0) {
if (e.complete)
key += "#" + (e.chain === "origin" || e.chain === "transcoded" ? e.chain : "legacy");
else if (e.chain === "origin" && e.expected > 0) key += "#origin";
else {
dropped.push(e);
continue;
}
}
if (seen.has(key)) {
dropped.push(e);
continue;
}
seen.add(key);
out.push(key === e.key ? e : { ...e, key, chain: key.split("#")[1] || e.chain });
}
return { list: out, dropped };
}
export function parseContentRange(value: string): { start: number; end: number; total: number } | null {
const m = /bytes\s+(?:(\d+)-(\d+)|\*)\/(\d+|\*)/i.exec(String(value || ""));
if (!m) return null;
const num = (s: string) => (s === "*" ? -1 : Number(s) || 0);
return { start: m[1] ? num(m[1]) : -1, end: m[2] ? num(m[2]) : -1, total: num(m[3]) };
}
// 续传偏移只能认实际落盘大小，登记值（下载管理器进度）可能虚高：
// 虚高偏移拼到半截文件后面会造成文件损坏，偏移达到服务端总大小还会 416。
export function resumeOffsetFor(actualSize: number, expectedSize: number): number {
const actual = Math.max(0, Number(actualSize) || 0);
const expected = Number(expectedSize) || 0;
if (expected > 0 && actual >= expected) return -1; // 已达/超预期：先校验，别再发 Range
return actual;
}
// 下载收尾门：只有实际落盘与权威总大小相等才许校验/转封装/登记完成。
// 总大小未知时，续传（已有半截）绝不凭流结束就判完成——服务端短读、
// 关闭脚本后重载都曾让半截 TS 直接进封装；全新下载流结束可进校验，
// 再由封装产物时长与原时长对照兜底。
export type CacheFinishGate = "finish" | "resume" | "unknown-total" | "oversize";
export function planCacheFinish(actualSize: number, totalSize: number,
resumedBytes: number): CacheFinishGate {
const actual = Math.max(0, Number(actualSize) || 0);
const total = Math.max(0, Number(totalSize) || 0);
if (total > 0) {
if (actual === total) return "finish";
return actual < total ? "resume" : "oversize";
}
return (Number(resumedBytes) || 0) > 0 ? "unknown-total" : "finish";
}
// 已登记完整的封装半成品识别：转封装产物时长明显短于原文件，
// 或非封装条目大小与预期不符。旧版曾把半截 TS 封装登记完成，
// 对账时认出来降级重做，不再显示完成却播不了。
export function isSuspectCompleteCacheEntry(entry: PikPakCacheEntry,
originalDuration: number): boolean {
if (!entry || !entry.complete) return false;
const remuxed = entry.container === "ts-remux" ||
entry.container === "ts-remux3" || /\.remux\.mp4$/i.test(entry.path || "");
if (remuxed)
return durationTruncated(entry.duration, originalDuration);
return entry.expected > 0 && entry.size !== entry.expected;
}
export function plan416Recovery(actualSize: number, servedTotal: number): "verify" | "retry-actual-offset" | "restart" {
const actual = Math.max(0, Number(actualSize) || 0);
const total = Number(servedTotal) || 0;
if (total > 0 && actual >= total) return "verify";
if (total > 0 && actual < total) return "retry-actual-offset";
return "restart";
}

// ===== 合并自 pikpak_md5.ts（减少根目录文件数，编译二分）=====
// 纯 JS MD5（RFC 1321 标准实现）：PikPak captcha_sign 签名用。
// 非 TF 版 Scripting 的原生 Crypto 被 PRO 门控，签名不能依赖宿主，
// 这里自带实现，TF / 非 TF 同一条路径，结果一致。
// 输入按 UTF-8 编码，输出小写 hex。
const S = [
7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const K: number[] = [];
for (let i = 0; i < 64; i++) K.push(Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296));
function utf8Bytes(str: string): number[] {
const out: number[] = [];
for (let i = 0; i < str.length; i++) {
let c = str.charCodeAt(i);
if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
const c2 = str.charCodeAt(i + 1);
if (c2 >= 0xdc00 && c2 <= 0xdfff) {
c = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
i++;
}
}
if (c < 0x80) out.push(c);
else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
else if (c < 0x10000)
out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
else
out.push(
0xf0 | (c >> 18),
0x80 | ((c >> 12) & 0x3f),
0x80 | ((c >> 6) & 0x3f),
0x80 | (c & 0x3f)
);
}
return out;
}
function leftRotate(x: number, c: number): number {
return (x << c) | (x >>> (32 - c));
}
function toHexLE(word: number): string {
let s = "";
for (let i = 0; i < 4; i++) {
const b = (word >>> (i * 8)) & 0xff;
s += (b < 16 ? "0" : "") + b.toString(16);
}
return s;
}
export function md5Hex(input: string): string {
const bytes = utf8Bytes(String(input == null ? "" : input));
const bitLen = bytes.length * 8;
bytes.push(0x80);
while (bytes.length % 64 !== 56) bytes.push(0);
  // 64 位小端长度（输入远小于 2^32 位，高 32 位补 0 即可，但仍按完整形态写）
let len = bitLen;
for (let i = 0; i < 8; i++) {
bytes.push(len & 0xff);
len = Math.floor(len / 256);
}
let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
const M: number[] = new Array(16);
for (let chunk = 0; chunk < bytes.length; chunk += 64) {
for (let i = 0; i < 16; i++) {
const j = chunk + i * 4;
M[i] = bytes[j] | (bytes[j + 1] << 8) | (bytes[j + 2] << 16) | (bytes[j + 3] << 24);
}
let A = a0, B = b0, C = c0, D = d0;
for (let i = 0; i < 64; i++) {
let F: number, g: number;
if (i < 16) { F = (B & C) | (~B & D); g = i; }
else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
else { F = C ^ (B | ~D); g = (7 * i) % 16; }
F = (F + A + K[i] + M[g]) | 0;
A = D; D = C; C = B;
B = (B + leftRotate(F, S[i])) | 0;
}
a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
}
return toHexLE(a0) + toHexLE(b0) + toHexLE(c0) + toHexLE(d0);
}

// ===== 网盘缓存状态机（第 1 期，纯逻辑可离线测试）=====
// 阶段单向推进：排队 -> 解析 -> 下载 -> 校验 -> 转封装 -> 完成，
// 失败/取消为终态并记原因。换链/续下允许校验回下载、下载回解析，
// 但进度字节不无故回 0（见 monotonicCacheProgress）。
// 代次（generation）：删除/取消/重缓存都递增，旧代次的异步回调
// （进度、完成、失败、抽封面）一律丢弃，不写状态、不弹通知。
export type PikPakCachePhase = "queued" | "resolving" | "downloading" |
"verifying" | "remuxing" | "done" | "failed" | "cancelled";
export const CACHE_PHASE_LABEL: Record<PikPakCachePhase, string> = {
queued: "排队中", resolving: "解析中", downloading: "下载中",
verifying: "校验中", remuxing: "转封装中", done: "已完成",
failed: "已失败", cancelled: "已暂停",
};
const CACHE_PHASE_NEXT: Record<PikPakCachePhase, PikPakCachePhase[]> = {
queued: ["queued", "resolving", "cancelled", "failed"],
resolving: ["resolving", "queued", "downloading", "verifying", "cancelled", "failed"],
downloading: ["downloading", "resolving", "verifying", "cancelled", "failed"],
verifying: ["verifying", "remuxing", "downloading", "resolving", "done", "cancelled", "failed"],
remuxing: ["remuxing", "verifying", "resolving", "downloading", "done", "cancelled", "failed"],
done: ["done"],
failed: ["failed"],
cancelled: ["cancelled"],
};
export function isCachePhase(v: any): boolean {
return typeof v === "string" && v in CACHE_PHASE_LABEL;
}
export function canTransitionCachePhase(from: PikPakCachePhase,
to: PikPakCachePhase): boolean {
if (!isCachePhase(from) || !isCachePhase(to)) return false;
return CACHE_PHASE_NEXT[from].indexOf(to) >= 0;
}
export function isCachePhaseTerminal(phase: PikPakCachePhase): boolean {
return phase === "done" || phase === "failed" || phase === "cancelled";
}
// 同一视频去重键统一：fileId 全局唯一，跨分享打开同一文件也算同一
// 任务；无 fileId 时退回 shareId/fileId。缓存索引 key 仍是
// shareId/fileId#链（落盘定位），与任务去重键分开，互不冒充。
export function cacheTaskKeyFor(shareId: string, fileId: string): string {
const fid = String(fileId || "");
if (fid) return "file:" + fid;
return "share:" + String(shareId || "") + "/" + fid;
}
// 进度字节单调不回退：重试/换直链/管理器切流式时宿主报的字节可能
// 小于已显示值（登记虚高对齐落盘等），显示口径只进不退；真正换链
// 从头下时由调用方显式传 reset=true 并说明原因，不在这里偷偷回 0。
export function monotonicCacheProgress(prev: number, next: number,
reset = false): number {
const p = Math.max(0, Number(prev) || 0);
const n = Math.max(0, Number(next) || 0);
return reset ? n : Math.max(p, n);
}
// ---------- 缓存任务表（落盘形态，纯清洗/对账计划）----------
// 只存可重新解析的定位（shareId/fileId/父目录/提取码）与状态，
// 绝不存会过期的直链；url 只认分享链接形态，其余清洗掉。
export type PikPakCacheTaskRecord = { taskId: string; baseKey: string;
generation: number; phase: PikPakCachePhase; name: string;
shareId: string; fileId: string; parentId: string; passCode: string;
url: string; size: number; duration: number; thumb: string; mime: string;
chain: string; chainLabel: string; completed: number; total: number;
error: string; path: string; updatedAt: number; notified: boolean };
export type PikPakCacheTaskTable = { tasks: PikPakCacheTaskRecord[];
generations: Record<string, number> };
function cleanTaskStr(v: any, max: number): string {
return String(v == null ? "" : v).slice(0, max);
}
export function sanitizeCacheTaskRecord(raw: any): PikPakCacheTaskRecord | null {
if (!raw || typeof raw !== "object") return null;
const shareId = cleanTaskStr(raw.shareId, 128);
const fileId = cleanTaskStr(raw.fileId, 128);
const taskId = cleanTaskStr(raw.taskId, 200) || cacheTaskKeyFor(shareId, fileId);
if (!taskId || (!shareId && !fileId)) return null;
const url = cleanTaskStr(raw.url, 500);
return {
taskId,
baseKey: cleanTaskStr(raw.baseKey, 300) ||
(shareId + "/" + fileId),
generation: Math.max(1, Math.floor(Number(raw.generation) || 1)),
phase: isCachePhase(raw.phase) ? raw.phase : "cancelled",
name: cleanTaskStr(raw.name || "未命名视频", 300),
shareId, fileId,
parentId: cleanTaskStr(raw.parentId, 128),
passCode: cleanTaskStr(raw.passCode, 32),
url: /^https?:\/\/(www\.)?mypikpak\.(com|net)\/s\//i.test(url) ? url : "",
size: Math.max(0, Number(raw.size) || 0),
duration: Math.max(0, Number(raw.duration) || 0),
thumb: /^https?:\/\//.test(String(raw.thumb || "")) ?
cleanTaskStr(raw.thumb, 2000) : "",
mime: cleanTaskStr(raw.mime, 128),
chain: cleanTaskStr(raw.chain, 64),
chainLabel: cleanTaskStr(raw.chainLabel, 64),
completed: Math.max(0, Number(raw.completed) || 0),
total: Math.max(0, Number(raw.total) || 0),
error: cleanTaskStr(raw.error, 300),
path: /^\//.test(String(raw.path || "")) ? cleanTaskStr(raw.path, 1000) : "",
updatedAt: Math.max(0, Number(raw.updatedAt) || 0),
notified: raw.notified === true,
};
}
export function sanitizeCacheTaskTable(raw: any): PikPakCacheTaskTable {
const tasks: PikPakCacheTaskRecord[] = [];
const byId = new Map<string, PikPakCacheTaskRecord>();
const rawTasks = raw && Array.isArray(raw.tasks) ? raw.tasks : [];
for (const item of rawTasks) {
const rec = sanitizeCacheTaskRecord(item);
if (!rec) continue;
const prev = byId.get(rec.taskId);
if (!prev || rec.updatedAt >= prev.updatedAt) byId.set(rec.taskId, rec);
}
for (const rec of byId.values()) tasks.push(rec);
const generations: Record<string, number> = {};
const rawGen = raw && raw.generations && typeof raw.generations === "object" ?
raw.generations : {};
for (const key of Object.keys(rawGen)) {
const gen = Math.floor(Number(rawGen[key]) || 0);
if (key && gen > 0) generations[cleanTaskStr(key, 200)] = gen;
}
// 任务表里的代次不低于代次表，防旧表覆盖把代次倒退、旧回调复活。
for (const rec of tasks)
generations[rec.taskId] = Math.max(generations[rec.taskId] || 0, rec.generation);
// 封顶 100 时活跃任务（排队/解析/下载/校验/转封装）优先保留：
// 落盘时全表 updatedAt 相同，只按时间截断会任意丢掉排队任务，
// 重启后队列凭空少任务。选完再按更新时间排序，返回序不变。
const kept = tasks.slice().sort((a, b) => {
const aa = isCachePhaseTerminal(a.phase) ? 1 : 0;
const bb = isCachePhaseTerminal(b.phase) ? 1 : 0;
return aa - bb || b.updatedAt - a.updatedAt;
}).slice(0, 100);
kept.sort((a, b) => b.updatedAt - a.updatedAt);
return { tasks: kept, generations };
}
// 启动对账计划（纯判定，宿主负责 stat/删临时文件）：
// 完成索引说了算——已有完整条目的任务直接丢弃且不补通知；
// 上次活跃中中断的任务恢复为已暂停待续传，completed 以磁盘
// 实际大小为准（diskSizes 有记录时，哪怕是 0 也认磁盘）；
// 失败/暂停原样恢复，原因保留。
export type CacheTaskReconcileAction = { record: PikPakCacheTaskRecord;
action: "drop-complete" | "restore-paused" | "restore-terminal";
phase: PikPakCachePhase; completed: number; error: string;
suspectComplete?: boolean };
export function planCacheTaskReconcile(records: PikPakCacheTaskRecord[],
index: PikPakCacheEntry[],
diskSizes: Record<string, number>): CacheTaskReconcileAction[] {
const out: CacheTaskReconcileAction[] = [];
for (const record of records || []) {
const entries = (index || []).filter(
(e) => baseCacheKey(e.key) === record.baseKey);
const complete = entries.find((e) => e.complete);
if (complete && isSuspectCompleteCacheEntry(complete, record.duration)) {
// 已封装半成品：源文件多半已被旧版封装后删除，断点不可用，
// completed 记 0 重新缓存；宿主据 suspectComplete 清掉假完整条目。
out.push({ record, action: "restore-paused", phase: "cancelled",
completed: 0, suspectComplete: true,
error: "已封装半成品时长不足，需重新缓存" });
continue;
}
if (complete) {
out.push({ record, action: "drop-complete", phase: "done",
completed: complete.size || record.completed, error: "" });
continue;
}
const partial = entries.slice().sort((a, b) => b.size - a.size)[0];
const hasDisk = diskSizes && Object.prototype.hasOwnProperty.call(
diskSizes, record.taskId);
const completed = hasDisk ? Math.max(0, Number(diskSizes[record.taskId]) || 0) :
partial ? Math.max(0, partial.size || 0) : record.completed;
if (record.phase === "failed" || record.phase === "cancelled") {
out.push({ record, action: "restore-terminal", phase: record.phase,
completed, error: record.error });
} else if (record.phase === "done") {
out.push({ record, action: "restore-paused", phase: "cancelled",
completed, error: "上次完成未登记完整索引，可续传校验" });
} else {
out.push({ record, action: "restore-paused", phase: "cancelled",
completed, error: "上次在" + CACHE_PHASE_LABEL[record.phase] +
"时中断，可续传" });
}
}
return out;
}

// ===== 合并自 pikpak_queue.ts（减少根目录文件数，编译二分）=====
// PikPak 缓存队列纯调度（不依赖宿主，可离线测试）：多任务排队、
// 限定并行数（网盘默认单下载，排队任务由界面层预解析）、单个
// 取消、同任务去重、代次守卫。真正的下载由调用方注入 runner，
// 进度写回任务对象后调 notify 刷新界面。队列实例放模块级，
// 切 Tab / 界面重挂载都不丢任务。
export type PikPakQueueStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export type PikPakQueueTask<T> = { id: string; payload: T;
status: PikPakQueueStatus; phase: PikPakCachePhase; phaseAt: number;
generation: number; error: string;
token: { cancelled: boolean; generation: number; cancel?: () => void } };
export type PikPakTaskQueue<T> = { list: () => PikPakQueueTask<T>[];
activeCount: () => number;
enqueue: (id: string, payload: T) => boolean;
cancel: (id: string) => boolean;
remove: (id: string) => void; clearFinished: () => void;
notify: () => void;
generationOf: (id: string) => number;
bumpGeneration: (id: string) => number;
isCurrent: (id: string, generation: number) => boolean;
setPhase: (id: string, generation: number, phase: PikPakCachePhase,
error?: string) => boolean;
restore: (id: string, payload: T, phase: PikPakCachePhase,
generation: number, error: string) => boolean;
generations: () => Record<string, number> };
export function createPikPakTaskQueue<T>(opts: { maxParallel: number;
run: (task: PikPakQueueTask<T>) => Promise<void>;
onChange: (tasks: PikPakQueueTask<T>[]) => void;
generations?: Record<string, number> }): PikPakTaskQueue<T> {
const maxParallel = Math.max(1, Math.floor(opts.maxParallel) || 1);
let tasks: PikPakQueueTask<T>[] = [];
let running = 0;
const genMap = new Map<string, number>();
for (const key of Object.keys(opts.generations || {})) {
const gen = Math.floor(Number((opts.generations || {})[key]) || 0);
if (key && gen > 0) genMap.set(key, gen);
}
// emit 抛错不许卡队列：onChange 是界面/落盘钩子，抛错若冒泡到
// pump/finally 会让 running 不减、后续任务永不启动。钩子错误吞掉，
// 任务状态本身已在表里，下一次 emit 会把最新快照再发一遍。
function emit() { try { opts.onChange(tasks.slice()); } catch (e) {} }
function nextGeneration(id: string): number {
const gen = (genMap.get(id) || 0) + 1;
genMap.set(id, gen);
return gen;
}
function pump() {
while (running < maxParallel) {
const next = tasks.find((t) => t.status === "queued");
if (!next) return;
next.status = "running";
running += 1;
emit();
void (async () => {
try {
await opts.run(next);
// 取消/删除已递增代次时，旧 runner 的收尾不改阶段与原因，
// 只由队列按 token 记终态，界面通知走代次守卫另行丢弃。
if (next.token.cancelled) {
next.status = "cancelled";
if (next.phase !== "cancelled") next.phase = "cancelled";
next.phaseAt = Date.now();
} else {
next.status = "done";
next.phase = "done";
next.phaseAt = Date.now();
}
} catch (e) {
if (next.token.cancelled) {
next.status = "cancelled";
next.phase = "cancelled";
next.phaseAt = Date.now();
} else {
next.status = "failed";
next.phase = "failed";
next.phaseAt = Date.now();
next.error = String((e as any)?.message || e);
}
} finally {
running -= 1;
emit();
try { pump(); } catch (e) {}
}
})();
}
}
return {
list: () => tasks.slice(),
activeCount: () =>
tasks.filter((t) => t.status === "queued" || t.status === "running").length,
    // 同一任务已在排队/下载中返回 false，不重复入队；
    // 已完成/失败/取消的旧任务被新任务替换（重缓存），代次递增，
    // 旧任务未落地的回调（抽封面等）凭旧代次被丢弃。
enqueue(id, payload) {
const existing = tasks.find((t) => t.id === id);
if (existing && (existing.status === "queued" || existing.status === "running"))
return false;
tasks = tasks.filter((t) => t.id !== id);
const generation = nextGeneration(id);
tasks.push({
id,
payload,
status: "queued",
phase: "queued",
phaseAt: Date.now(),
generation,
error: "",
token: { cancelled: false, generation },
});
emit();
pump();
return true;
},
cancel(id) {
const task = tasks.find((t) => t.id === id);
if (!task) return false;
if (task.status !== "queued" && task.status !== "running") return false;
// 先递增代次再中断：中断触发的进度/完成/失败回调都属旧代次。
nextGeneration(id);
task.token.cancelled = true;
task.phase = "cancelled";
task.phaseAt = Date.now();
if (!task.error) task.error = "已取消缓存，半截文件保留";
if (task.status === "queued") task.status = "cancelled";
else {
try {
if (task.token.cancel) task.token.cancel();
} catch (e) {}
}
emit();
return true;
},
remove(id) {
// 删除同样递增代次（任务不在表里也递增），旧回调永不复活。
nextGeneration(id);
const task = tasks.find((t) => t.id === id);
if (task && task.status === "running") {
// 运行中只标记取消，等收尾后由调用方再 remove 真正摘除；
// 这里先摘会让同 id 新任务与旧任务同写一个文件。
task.token.cancelled = true;
task.phase = "cancelled";
task.phaseAt = Date.now();
try {
if (task.token.cancel) task.token.cancel();
} catch (e) {}
emit();
return;
}
tasks = tasks.filter((t) => t.id !== id);
emit();
},
clearFinished() {
for (const t of tasks)
if (t.status !== "queued" && t.status !== "running")
nextGeneration(t.id);
tasks = tasks.filter((t) => t.status === "queued" || t.status === "running");
emit();
},
notify: emit,
generationOf: (id) => genMap.get(id) || 0,
bumpGeneration: (id) => nextGeneration(id),
isCurrent: (id, generation) => {
const task = tasks.find((t) => t.id === id);
return !!task && task.generation === generation &&
genMap.get(id) === generation && !task.token.cancelled;
},
setPhase(id, generation, phase, error) {
const task = tasks.find((t) => t.id === id);
if (!task || task.generation !== generation) return false;
if (genMap.get(id) !== generation || task.token.cancelled) return false;
if (!canTransitionCachePhase(task.phase, phase)) return false;
task.phase = phase;
task.phaseAt = Date.now();
if (error != null) task.error = error;
emit();
return true;
},
    // 启动对账恢复终态任务（已暂停/失败）：不启动 runner，
    // 代次沿用落盘值并登记进代次表，重缓存时再递增。
restore(id, payload, phase, generation, error) {
const existing = tasks.find((t) => t.id === id);
// 对账期间用户已新起/完成/删除同视频任务时以新状态为准：
// 已有任务（不论状态）不覆盖，代次已被取消/删除递增过的
// 旧记录不复活（否则删掉的任务会在对账后又出现）。
if (existing) return false;
const gen = Math.max(1, Math.floor(Number(generation) || 1));
if (gen < (genMap.get(id) || 0)) return false;
genMap.set(id, Math.max(genMap.get(id) || 0, gen));
const status: PikPakQueueStatus = phase === "failed" ? "failed" :
phase === "done" ? "done" : "cancelled";
tasks.push({
id, payload, status,
phase: isCachePhaseTerminal(phase) ? phase : "cancelled",
phaseAt: Date.now(), generation: gen, error: error || "",
token: { cancelled: status === "cancelled", generation: gen },
});
emit();
return true;
},
generations: () => {
const out: Record<string, number> = {};
genMap.forEach((gen, id) => { out[id] = gen; });
return out;
},
};
}

// ---- 网盘收藏纯层（原 pikpak_fav.ts 合并）----
  // video 专属定位与展示信息
// PikPak 收藏纯逻辑（不依赖宿主，可离线测试）。
// 只收两类：分享链接收藏、单个视频收藏。单独成区，不与追剧混。
// 条目只存可重新解析的定位（shareId/fileId/parentId/提取码），
// 点开时重新走 file_info 取新鲜直链，绝不存会过期的直链。
export type PikPakFavType = "share" | "video";
export type PikPakFavItem = { key: string; type: PikPakFavType; title: string; addedAt: number;
shareId: string; parentId: string; passCode: string; url: string; fileId?: string;
pinned?: boolean; pinnedAt?: number;
name?: string; size?: number; thumb?: string; duration?: number; mime?: string };
export function pikpakFavKey(item: Partial<PikPakFavItem>): string {
if (item.type === "video")
return "video:" + String(item.shareId || "") + "/" + String(item.fileId || "");
return "share:" + String(item.shareId || "") + "/" + String(item.parentId || "");
}
function cleanStr(v: any, max = 2000): string { return String(v == null ? "" : v).slice(0, max); }
function cleanNum(v: any): number { const n = Number(v); return isFinite(n) && n > 0 ? n : 0; }
// 把任意来源（Storage）的条目清洗成合法收藏，非法返回 null。
// 直链字段（web_content_link/medias 等）一律不保留。
export function sanitizePikPakFav(raw: any): PikPakFavItem | null {
if (!raw || typeof raw !== "object") return null;
const type = String(raw.type || "");
if (type !== "share" && type !== "video") return null;
const item: PikPakFavItem = {
key: "",
type: type as PikPakFavType,
title: cleanStr(raw.title || raw.name || "未命名", 300) || "未命名",
addedAt: cleanNum(raw.addedAt) || Date.now(),
shareId: cleanStr(raw.shareId, 128),
parentId: cleanStr(raw.parentId, 128),
passCode: cleanStr(raw.passCode, 32),
url: cleanStr(raw.url, 500),
pinned: raw.pinned === true,
pinnedAt: raw.pinned === true ? cleanNum(raw.pinnedAt) : 0,
};
if (!item.shareId) return null;
if (type === "share") item.thumb = cleanStr(raw.thumb, 2000);
if (type === "video") {
item.fileId = cleanStr(raw.fileId, 128);
item.name = cleanStr(raw.name || raw.title, 300);
item.size = cleanNum(raw.size);
item.thumb = cleanStr(raw.thumb, 2000);
item.duration = cleanNum(raw.duration);
item.mime = cleanStr(raw.mime, 128);
if (!item.fileId) return null;
}
item.key = pikpakFavKey(item);
return item;
}
export function sanitizePikPakFavList(raw: any): PikPakFavItem[] {
const seen = new Set<string>(), out: PikPakFavItem[] = [];
for (const r of Array.isArray(raw) ? raw : []) {
const item = sanitizePikPakFav(r);
if (item && !seen.has(item.key)) { seen.add(item.key); out.push(item); }
}
return out;
}
export function isPikPakFavorited(list: PikPakFavItem[], key: string): boolean {
return (list || []).some((f) => f.key === key);
}
export function togglePikPakFavorite(list: PikPakFavItem[], item: PikPakFavItem): { list: PikPakFavItem[]; added: boolean } {
const clean = sanitizePikPakFav(item);
if (!clean) return { list: list || [], added: false };
if (isPikPakFavorited(list, clean.key))
return { list: (list || []).filter((f) => f.key !== clean.key), added: false };
return { list: [clean].concat(list || []), added: true };
}
export function removePikPakFavorite(list: PikPakFavItem[], key: string): PikPakFavItem[] {
return (list || []).filter((f) => f.key !== key);
}
export function togglePikPakPin(list: PikPakFavItem[], key: string, now = Date.now()): { list: PikPakFavItem[]; pinned: boolean } {
let pinned = false;
const next = (list || []).map((f) => {
if (f.key !== key) return f;
pinned = !f.pinned;
return { ...f, pinned, pinnedAt: pinned ? now : 0 };
});
return { list: next, pinned };
}
export function groupPikPakFavorites(list: PikPakFavItem[]): { share: PikPakFavItem[]; video: PikPakFavItem[] } {
const groups: { share: PikPakFavItem[]; video: PikPakFavItem[] } = { share: [], video: [] };
for (const f of list || []) if (groups[f.type]) groups[f.type].push(f);
// 置顶在组内排前（后置顶的更靠前），未置顶保持原顺序（稳定排序）。
for (const k of ["share", "video"] as const)
groups[k] = groups[k].map((f, i) => ({ f, i })).sort((a, b) =>
(Number(!!b.f.pinned) - Number(!!a.f.pinned)) ||
((b.f.pinnedAt || 0) - (a.f.pinnedAt || 0)) || (a.i - b.i)).map((x) => x.f);
return groups;
}
// ---- 网盘链接层级会话缓存（纯层）----
// 只活在本次脚本运行内存里：打开过的分享根目录/文件夹层级留一份，
// 后退/再进入直接命中不发请求；不落盘，关脚本由界面层 shutdown
// 清理统一清空（进程退出内存本身也释放，双保险防不清）。带 TTL 与
// 条数上限防陈旧/膨胀，过期条目取时即删。
export function pikpakLevelCacheKey(shareId: string, parentId: string): string {
return String(shareId || "") + "/" + String(parentId || "");
}
export function createPikPakLevelCache<T>(opts?: { ttlMs?: number; maxEntries?: number }) {
const ttlMs = (opts && opts.ttlMs) || 15 * 60 * 1000;
const maxEntries = (opts && opts.maxEntries) || 60;
const map = new Map<string, { value: T; at: number }>();
return {
get(key: string, now = Date.now()): T | null {
const e = map.get(key);
if (!e) return null;
if (now - e.at > ttlMs) { map.delete(key); return null; }
// 命中刷新 LRU 顺序（不刷新 at，TTL 仍从写入算，防永久陈旧）。
map.delete(key); map.set(key, e);
return e.value;
},
set(key: string, value: T, now = Date.now()): void {
map.delete(key);
map.set(key, { value, at: now });
while (map.size > maxEntries) {
const oldest = map.keys().next().value;
if (oldest == null) break;
map.delete(oldest);
}
},
delete(key: string): void { map.delete(key); },
clear(): void { map.clear(); },
size(): number { return map.size; },
};
}
// 收藏条目还原成可分享的完整链接（含提取码），长按复制用。
// url 缺失或形态不对时按 shareId/parentId 重建；提取码以 ?pwd= 附上，
// 对方粘贴回本脚本或 PikPak 都能直接打开。
export function pikpakFavShareUrl(item: Partial<PikPakFavItem>): string {
const shareId = String(item.shareId || "");
if (!shareId) return "";
let url = String(item.url || "");
if (!/^https?:\/\/(www\.)?mypikpak\.(com|net)\/s\//i.test(url)) {
const parentId = String(item.parentId || "");
url = "https://mypikpak.com/s/" + shareId + (parentId ? "/" + parentId : "");
}
const passCode = String(item.passCode || "");
if (passCode && !/[?&](pwd|pass_code|password)=/i.test(url))
url += (url.indexOf("?") >= 0 ? "&" : "?") + "pwd=" + encodeURIComponent(passCode);
return url;
}

// ============ 网盘分享协议层（原 pikpak.ts 合并减少文件数防编译失败） ============
// PikPak 分享匿名解析核心（协议层，不依赖 Scripting 宿主 API，可离线测试）。
// 协议流程参考开源实现 TeamBreakerr/gopeed-extension-pikpak（MIT）与
// AList/OpenList 的 pikpak_share 驱动：
//   captcha/init 算 captcha_sign -> share/detail 列文件 -> share/file_info 取直链。
// 匿名访问时 PikPak 只给视频返回 medias 播放链接，web_content_link 恒为空；
// 照片等非视频文件拿不到原图直链，只能拿到 thumbnail_link 预览图。
// 本脚本不实现 PikPak 账号登录。
// 签名计算（md5）与网络请求（fetch）都由调用方注入：宿主层 host.ts 用
// TF 版 Scripting 的原生 Crypto / fetch 实现，后续做非 TF 兼容时只换注入实现。
  // origin=原文件直链，transcoded=转码播放链，preview=预览图（非原图）
    // 预览图：thumbnail_link 为主（AList 参考实现），icon_link 兜底（rclone 文件字段）。
// 从 file_info（或列表项本身）里挑可用直链，并如实标注质量。
// 视频：web_content_link 或 medias 原画链为 origin；只有转码链时标 transcoded。
// 照片：匿名只有 web_content_link 才算原图；medias/thumbnail 一律标 preview，绝不冒充原图。
      // 参考实现约定 medias[0] 为原画链、其余为转码链；无 is_origin 标记时
      // 仍按原画处理但标注来源，下载到的是否为原文件以文件大小对照为准。
  // 取单个文件的直链信息（file_info）。列表项自带可用链时可先 pickMediaLink(file.raw)。
// ---------- 在线播放链路选择 ----------
// 真机反馈：origin 直链下载很快但播放缓冲不出来。原因通常是 origin 为
// mkv/hevc 等 AVPlayer 不支持的容器/编码，或直链校验请求头而播放器不带头。
// 策略：在线播放优先转码链（HLS/MP4），origin 只作下载与最后兜底。
export type ShareRef = { shareId: string; parentId: string; passCode: string; url: string };
export type FileKind = "folder" | "video" | "photo" | "other";
export type ShareFile = { id: string; name: string; size: number; kind: FileKind;
mime: string; thumb: string; duration: number; durationSource?: string; raw: any };
export type MediaLink = { url: string; quality: "origin" | "transcoded" | "preview"; label: string };
export class PikPakError extends Error {
kind: string;
constructor(kind: string, message: string) {
super(message);
this.kind = kind;
}
}
// Web 端签名常量（公开客户端参数，来自上述开源实现）。
const WEB_CLIENT_ID = "YUMx5nI8ZU8Ap8pm";
const WEB_CLIENT_VERSION = "2.0.0";
const WEB_PACKAGE_NAME = "mypikpak.com";
const WEB_ALGORITHMS = [
"C9qPpZLN8ucRTaTiUMWYS9cQvWOE",
"+r6CQVxjzJV6LCV",
"F",
"pFJRC",
"9WXYIDGrwTCz2OiVlgZa90qpECPD6olt",
"/750aCr4lm/Sly/c",
"RB+DT/gZCrbV",
"",
"CyLsf7hdkIRxRm215hl",
"7xHvLi2tOYP0Y92b",
"ZGTXXxu8E/MIWaEDB+Sm/",
"1UI3",
"E7fP5Pfijd+7K+t6Tg/NhuLq0eEUVChpJSkrKxpO",
"ihtqpG6FMt65+Xk+tWUH2",
"NhXXU9rg4XXdzo7u5o",
];
export const PIKPAK_UA =
"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/117.0.0.0 Safari/537.36";
export const PIKPAK_REFERER = "https://mypikpak.com/";
// captcha_sign：md5 链。md5Hex 由宿主注入（TF 版用原生 Crypto.md5）。
export function captchaSign(
md5Hex: (s: string) => string,
deviceId: string,
timestamp: string
): string {
let s = WEB_CLIENT_ID + WEB_CLIENT_VERSION + WEB_PACKAGE_NAME + deviceId + timestamp;
for (const salt of WEB_ALGORITHMS) {
s = md5Hex(s + salt).toLowerCase();
}
return "1." + s;
}
export function genDeviceId(random: () => number = Math.random): string {
const hex = "0123456789abcdef";
let s = "";
for (let i = 0; i < 32; i++) s += hex.charAt(Math.floor(random() * 16));
return s;
}
// 从整段分享文本里提取链接与提取码。
// 支持：纯链接、带提取码的分享文案、链接后跟提取码、?pwd= 参数。
export function parseShareText(text: string): ShareRef | null {
const raw = String(text || "");
const m = /https?:\/\/(?:www\.)?mypikpak\.(?:com|net)\/s\/([A-Za-z0-9_-]+)(?:\/([A-Za-z0-9_-]+))?([^\s"'<>]*)/i.exec(raw);
if (!m) return null;
const shareId = m[1];
const parentId = m[2] || "";
const tail = m[3] || "";
let passCode = "";
const pwdInUrl = /[?&](?:pwd|pass_code|password)=([A-Za-z0-9]{3,12})/i.exec(tail);
if (pwdInUrl) passCode = pwdInUrl[1];
if (!passCode) {
const code = /(?:提取码|访问码|提取密码|密码|pass\s*code|pwd)\s*[:：]?\s*([A-Za-z0-9]{4,8})/i.exec(raw);
if (code) passCode = code[1];
}
return {
shareId,
parentId,
passCode,
url: "https://mypikpak.com/s/" + shareId + (parentId ? "/" + parentId : ""),
};
}
const VIDEO_EXT = /\.(mp4|mkv|mov|avi|wmv|flv|webm|m4v|ts|m2ts|rmvb|3gp|mpg|mpeg)$/i;
const PHOTO_EXT = /\.(jpg|jpeg|png|gif|webp|heic|heif|bmp|tiff?|avif)$/i;
export function classifyFile(raw: any): FileKind {
if (!raw) return "other";
if (raw.kind === "drive#folder") return "folder";
const mime = String(raw.mime_type || "").toLowerCase();
const name = String(raw.name || "");
if (mime.indexOf("video/") === 0 || VIDEO_EXT.test(name)) return "video";
if (mime.indexOf("image/") === 0 || PHOTO_EXT.test(name)) return "photo";
return "other";
}
function durationValue(v: any): number {
if (typeof v === "string" && v.indexOf(":") >= 0) {
const parts = v.split(":").map((x) => Number(x) || 0);
if (parts.length >= 2 && parts.length <= 3)
return parts.reduce((a, b) => a * 60 + b, 0);
}
let n = Number(v) || 0;
if (n > 360000) n = n / 1000;
return n > 0 ? n : 0;
}
export function durationOf(raw: any): { seconds: number; source: string } {
if (!raw) return { seconds: 0, source: "" };
const cands: Array<[string, any]> = [
["duration", raw.duration], ["video_duration", raw.video_duration],
["duration_ms", raw.duration_ms], ["video_info.duration", raw.video_info?.duration],
["video.duration", raw.video?.duration], ["params.duration", raw.params?.duration],
["file_info.duration", raw.file_info?.duration],
];
const medias = Array.isArray(raw.medias) ? raw.medias
: Array.isArray(raw.file_info?.medias) ? raw.file_info.medias : [];
medias.forEach((md: any, i: number) => {
cands.push(["medias[" + i + "].duration", md?.duration]);
cands.push(["medias[" + i + "].video.duration", md?.video?.duration]);
cands.push(["medias[" + i + "].video_info.duration", md?.video_info?.duration]);
});
for (const [source, v] of cands) {
const n = durationValue(v);
if (n > 0) return { seconds: n, source };
}
return { seconds: 0, source: "" };
}
export function parseDuration(raw: any): number {
return durationOf(raw).seconds;
}
export function thumbOf(raw: any): string {
if (!raw) return "";
const cands = [raw.thumbnail_link, raw.icon_link, raw.thumbnail, raw.thumb,
raw.cover_link, raw.cover, raw.screenshot_link, raw.params?.thumbnail_link,
raw.file_info?.thumbnail_link, raw.file_info?.icon_link];
for (const c of cands) if (typeof c === "string" && /^https?:\/\//.test(c)) return c;
const medias = Array.isArray(raw.medias) ? raw.medias : [];
for (const md of medias) {
const c = md?.thumbnail_link || md?.icon_link || md?.thumbnail;
if (typeof c === "string" && /^https?:\/\//.test(c)) return c;
}
return "";
}
export function normalizeFile(raw: any): ShareFile {
const d = durationOf(raw);
return { id: String(raw?.id || ""), name: String(raw?.name || "未命名"),
size: parseInt(String(raw?.size ?? "0"), 10) || 0, kind: classifyFile(raw),
mime: String(raw?.mime_type || ""), thumb: thumbOf(raw),
duration: d.seconds, durationSource: d.source, raw: raw || {} };
}
// share_status 转人话错误。OK 返回 null。
export function shareStatusError(status: string, statusText?: string): PikPakError | null {
const s = String(status || "");
if (!s || s === "OK") return null;
if (s === "PASS_CODE_EMPTY") return new PikPakError("passcode-empty", "这个分享需要提取码，填上提取码再打开。");
if (s === "PASS_CODE_ERROR") return new PikPakError("passcode-error", "提取码不对，检查一下再试。");
if (s === "PROHIBITED") return new PikPakError("prohibited", "被网盘拦截了（当前网络出口不被接受）。换个网络或代理节点再试。");
if (/EXPIRE/i.test(s)) return new PikPakError("expired", "分享链接已过期。");
if (/NOT_FOUND|DELETED|INVALID/i.test(s)) return new PikPakError("not-found", "分享不存在或已被删除，链接可能失效了。");
return new PikPakError("api", "打开分享失败：" + s + (statusText ? "（" + statusText + "）" : ""));
}
export function formatSize(bytes: number): string {
const n = Number(bytes) || 0;
if (n <= 0) return "";
if (n < 1024) return n + " B";
if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
if (n < 1073741824) return (n / 1048576).toFixed(1) + " MB";
return (n / 1073741824).toFixed(2) + " GB";
}
export function formatDuration(seconds: number): string {
const s = Math.round(Number(seconds) || 0);
if (s <= 0) return "";
const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
return (h > 0 ? h + ":" + mm : mm) + ":" + String(sec).padStart(2, "0");
}
// ---------- 匿名客户端 ----------
export type FetchLike = (
url: string,
init: { method?: string; headers?: Record<string, string>; body?: string }
) => Promise<{ status: number; ok?: boolean; text: () => Promise<string> }>;
export type ClientOptions = { fetchFn: FetchLike; md5Hex: (s: string) => string;
deviceId: string; timeoutMs?: number };
const captchaCache = { token: "" };
const HOST_PAIRS = [
{ api: "api-drive.mypikpak.com", user: "user.mypikpak.com" },
{ api: "api-drive.mypikpak.net", user: "user.mypikpak.net" },
];
function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
return new Promise<T>((resolve, reject) => {
let done = false;
const t = setTimeout(() => {
if (done) return;
done = true;
reject(new PikPakError("network", message));
}, ms);
p.then(
(v) => {
if (done) return;
done = true;
clearTimeout(t);
resolve(v);
},
(e) => {
if (done) return;
done = true;
clearTimeout(t);
reject(e);
}
);
});
}
export class PikPakShareClient {
private fetchFn: FetchLike;
private md5Hex: (s: string) => string;
private deviceId: string;
private timeoutMs: number;
private hostIndex = 0;
private captchaToken = captchaCache.token;
passCodeToken = "";
shareId = "";
constructor(opts: ClientOptions) {
this.fetchFn = opts.fetchFn;
this.md5Hex = opts.md5Hex;
this.deviceId = opts.deviceId;
this.timeoutMs = opts.timeoutMs || 25000;
}
private hosts() {
return HOST_PAIRS[Math.min(this.hostIndex, HOST_PAIRS.length - 1)];
}
private headers(): Record<string, string> {
return { "User-Agent": PIKPAK_UA, "Content-Type": "application/json",
"X-Client-ID": WEB_CLIENT_ID, "X-Device-ID": this.deviceId,
"X-Captcha-Token": this.captchaToken || "" };
}
private async httpJson(
url: string,
method: string,
body?: any
): Promise<{ status: number; data: any; text: string }> {
let resp: any;
try {
resp = await withTimeout(
this.fetchFn(url, {
method,
headers: this.headers(),
body: body != null ? JSON.stringify(body) : undefined,
}),
this.timeoutMs,
"网络超时，检查网络或代理后再试。"
);
} catch (e) {
if (e instanceof PikPakError) throw e;
throw new PikPakError("network", "网络请求失败，检查网络或代理后再试。");
}
const text = await resp.text();
let data: any = null;
try {
data = text ? JSON.parse(text) : null;
} catch (e) { data = null; }
return { status: resp.status, data, text };
}
async refreshCaptcha(action: string): Promise<void> {
const ts = String(Date.now());
const body = {
action,
captcha_token: this.captchaToken || "",
client_id: WEB_CLIENT_ID,
device_id: this.deviceId,
meta: {
captcha_sign: captchaSign(this.md5Hex, this.deviceId, ts),
client_version: WEB_CLIENT_VERSION,
package_name: WEB_PACKAGE_NAME,
timestamp: ts,
user_id: "",
},
redirect_uri: "xlaccsdk01://xbase.cloud/callback?state=harbor",
};
let r: { status: number; data: any; text: string };
try {
r = await this.httpJson(
"https://" + this.hosts().user + "/v1/shield/captcha/init?client_id=" + WEB_CLIENT_ID,
"POST",
body
);
} catch (e) {
      // .com 域名不通时切 .net 再试一次（某些代理规则集对两域名分流不同）。
if (this.hostIndex === 0) {
this.hostIndex = 1;
this.captchaToken = "";
return this.refreshCaptcha(action);
}
throw e;
}
if (!r.data || !r.data.captcha_token) {
const desc =
(r.data && (r.data.error_description || r.data.error)) || "HTTP " + r.status;
throw new PikPakError("api", "网盘验证失败：" + desc);
}
this.captchaToken = String(r.data.captcha_token);
}
private async request(path: string, query: Record<string, string>): Promise<any> {
const parts: string[] = [];
for (const k of Object.keys(query)) {
if (query[k] === "" || query[k] == null) continue;
parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(query[k]));
}
const action = "GET:" + path;
for (let attempt = 0; attempt < 3; attempt++) {
if (!this.captchaToken) await this.refreshCaptcha(action);
      // URL 每轮重拼：captcha 阶段可能已从 .com 切到 .net。
const url = "https://" + this.hosts().api + path + (parts.length ? "?" + parts.join("&") : "");
const r = await this.httpJson(url, "GET");
if (!r.data) throw new PikPakError("api", "网盘返回异常（HTTP " + r.status + "）。");
const code = r.data.error_code;
if (code === 9 && attempt < 2) {
this.captchaToken = "";
captchaCache.token = "";
continue;
}
if (code) {
throw new PikPakError(
"api",
"网盘接口错误 " + code + "：" + (r.data.error_description || r.data.error || "")
);
}
return r.data;
}
throw new PikPakError("api", "网盘验证反复失效，稍后再试。");
}
  // 打开分享：有提取码时先换 pass_code_token。返回后即可 listFolder。
async openShare(ref: ShareRef): Promise<void> {
this.shareId = ref.shareId;
this.passCodeToken = "";
if (ref.passCode) {
const info = await this.request("/drive/v1/share", { share_id: ref.shareId,
pass_code: ref.passCode, thumbnail_size: "SIZE_LARGE", limit: "100" });
const err = shareStatusError(info.share_status, info.share_status_text);
if (err) throw err;
this.passCodeToken = String(info.pass_code_token || "");
}
}
async listFolder(
parentId: string,
pageToken = ""
): Promise<{ files: ShareFile[]; nextPageToken: string }> {
const resp = await this.request("/drive/v1/share/detail", {
share_id: this.shareId,
parent_id: parentId || "",
pass_code_token: this.passCodeToken || "",
thumbnail_size: "SIZE_LARGE",
with_audit: "true",
limit: "100",
page_token: pageToken || "",
filters: '{"phase":{"eq":"PHASE_TYPE_COMPLETE"},"trashed":{"eq":false}}',
});
const err = shareStatusError(resp.share_status, resp.share_status_text);
if (err) throw err;
if (resp.pass_code_token && !this.passCodeToken)
this.passCodeToken = String(resp.pass_code_token);
const files = (Array.isArray(resp.files) ? resp.files : []).map(normalizeFile);
return { files, nextPageToken: String(resp.next_page_token || "") };
}
async fileInfoRaw(fileId: string): Promise<any> {
const resp = await this.request("/drive/v1/share/file_info", {
share_id: this.shareId,
file_id: fileId,
pass_code_token: this.passCodeToken || "",
});
return resp.file_info || resp;
}
  // 在线播放候选链：每次现取 file_info（直链有时效，列表项里的可能已过期）。
async playbackCandidates(file: ShareFile): Promise<PlaybackCandidate[]> {
const info = await this.fileInfoRaw(file.id);
const list = pickPlaybackCandidates(info, file);
if (list.length) return list;
return pickPlaybackCandidates(file.raw, file);
}
async fillDurations(files: ShareFile[]): Promise<ShareFile[]> {
const missing = files.filter((f) => f.kind === "video" && (!(f.duration > 0) || !f.thumb)).slice(0, 30);
if (!missing.length) return files;
const filled = new Map<string, any>();
let idx = 0;
const worker = async () => {
while (idx < missing.length) {
const f = missing[idx++];
try {
const info = await this.fileInfoRaw(f.id);
const d = durationOf(info);
filled.set(f.id, { seconds: d.seconds, source: "file_info." + d.source, thumb: thumbOf(info) });
} catch (e) {}
}
};
await Promise.all([worker(), worker(), worker(), worker(), worker()]);
if (!filled.size) return files;
return files.map((f) => {
const d = filled.get(f.id);
if (!d) return f;
return { ...f, duration: f.duration > 0 ? f.duration : d.seconds,
durationSource: f.duration > 0 ? f.durationSource : d.source, thumb: f.thumb || d.thumb };
});
}
}
export type PlaybackCandidate = MediaLink & { width: number; height: number; codec: string;
container: string; avSupported: boolean; codecPlayable: boolean };
const AV_OK_CONTAINER = /^(mp4|m4v|mov|m3u8)$/;
const AV_BAD_CONTAINER = /^(mkv|avi|wmv|flv|webm|rmvb|rm|ts|m2ts|3gp|mpg|mpeg|vob|asf|f4v)$/;
export function guessContainer(nameOrUrl: string, mime = ""): string {
const s = String(nameOrUrl || "").toLowerCase();
const m = /\.([a-z0-9]{2,5})(?:[?#]|$)/.exec(s);
if (m) return m[1];
const mm = /video\/([a-z0-9.+-]+)/.exec(String(mime || "").toLowerCase());
if (mm) return mm[1] === "quicktime" ? "mov" : mm[1] === "x-matroska" ? "mkv" : mm[1];
if (/\.m3u8/.test(s)) return "m3u8";
return "";
}
export function codecKnownPlayable(codec = ""): boolean {
return /^(avc1|avc3|hvc1|hev1|dvh1|dvhe|h264|h265|hevc|avc)$/.test(String(codec || "").toLowerCase());
}
export function avPlayerSupported(container: string, codec = ""): boolean {
const c = String(container || "").toLowerCase();
const v = String(codec || "").toLowerCase();
if (AV_BAD_CONTAINER.test(c)) return false;
if (/av0?1|vp9|vp8|mpeg2|wmv|rv40|h263|divx|xvid|vc-?1|mp4v|encv/.test(v)) return false;
if (AV_OK_CONTAINER.test(c)) return true;
return false;
}
function mediaDims(md: any): { width: number; height: number; codec: string } {
const v = (md && (md.video || md.video_info)) || {};
let width = Number(v.width || md.width || 0) || 0;
let height = Number(v.height || md.height || 0) || 0;
const name = String((md && (md.media_name || md.resolution_name || md.name)) || "");
if (!height) {
const m = /(\d{3,4})p/i.exec(name);
if (m) height = parseInt(m[1], 10);
const wh = /(\d{3,5})\s*[x×]\s*(\d{3,5})/.exec(name);
if (wh) {
width = parseInt(wh[1], 10);
height = parseInt(wh[2], 10);
}
}
const codec = String(v.video_codec || v.codec || v.codec_name || md.video_codec || md.codec || md.codec_name || "");
return { width, height, codec };
}
// 返回按播放优先级排序的候选链：转码（AV 支持、清晰度适中优先）> origin。
export function pickPlaybackCandidates(info: any, file: ShareFile): PlaybackCandidate[] {
const out: PlaybackCandidate[] = [];
if (!info) return out;
const medias: any[] = Array.isArray(info.medias) ? info.medias : [];
const seen = new Set<string>();
const push = (c: PlaybackCandidate) => {
if (!c.url || seen.has(c.url)) return;
seen.add(c.url);
out.push(c);
};
const originMedias: any[] = [];
const transcoded: PlaybackCandidate[] = [];
medias.forEach((md, idx) => {
if (!md || !md.link || !md.link.url) return;
const isOrigin = md.is_origin === true || /origin/i.test(String(md.media_name || "")) || idx === 0;
if (isOrigin) {
originMedias.push(md);
return;
}
const dims = mediaDims(md);
const url = String(md.link.url);
const container = guessContainer(url) || "mp4";
transcoded.push({
url,
quality: "transcoded",
label: dims.height ? "转码 " + dims.height + "p" : "转码",
width: dims.width,
height: dims.height,
codec: dims.codec,
container,
avSupported: avPlayerSupported(container, dims.codec),
codecPlayable: codecKnownPlayable(dims.codec),
});
});
  // 清晰度适中优先：720~1080 最先，其次更高，最后更低；AV 不支持的沉底。
const rank = (c: PlaybackCandidate) => {
let r = c.codecPlayable ? 0 : c.avSupported ? 50 : 100;
if (c.height >= 720 && c.height <= 1080) r += 0;
else if (c.height > 1080) r += 10;
else if (c.height > 0) r += 20;
else r += 15;
return r;
};
transcoded.sort((a, b) => rank(a) - rank(b) || b.height - a.height);
transcoded.forEach(push);
const direct = String(info.web_content_link || "");
const originUrl = direct || (originMedias[0] ? String(originMedias[0].link.url) : "");
if (originUrl) {
const dims = originMedias[0] ? mediaDims(originMedias[0]) : { width: 0, height: 0, codec: "" };
const container = guessContainer(file.name, file.mime) || guessContainer(originUrl);
push({
url: originUrl,
quality: "origin",
label: "原画",
width: dims.width,
height: dims.height,
codec: dims.codec,
container,
avSupported: avPlayerSupported(container, dims.codec),
codecPlayable: codecKnownPlayable(dims.codec),
});
}
return out;
}

// ---------- 缓存选链（纯逻辑，可离线测试） ----------
// 原画链有单链字节上限（真机两次坐实：约 310MB 与 906MB 处精确
// 卡死、刷新直链分段小 Range 仍 416），上限位置不固定，大文件走
// 原画链迟早撞墙。转码链体积更小但同样可能撞限额（852p 约
// 364MB 处真机被拒），缓存默认转码优先、撞限额换其他清晰度；
// 大文件（>=256MB，已低于两次实测上限）更必须转码优先，原画只作
// 转码全不可用时的最后兜底，撞限额再自动切回转码（见下）。
// 转码链常是 MPEG-TS 伪装 mp4：容器判 AV 不支持不等于不可播，
// 下满后 remux 成 MP4 即可播，选链时按可封装处理，不沉底/拒选。
export const LARGE_CACHE_FILE_BYTES = 256 * 1024 * 1024;
export function cacheCandidatePlayable(c: PlaybackCandidate): boolean {
return !!(c && (c.avSupported || c.codecPlayable ||
(c.quality === "transcoded" && c.container === "ts")));
}
export function orderCacheCandidates(
candidates: PlaybackCandidate[], fileSize: number): PlaybackCandidate[] {
const large = (Number(fileSize) || 0) >= LARGE_CACHE_FILE_BYTES;
const score = (c: PlaybackCandidate): number => {
if (c.quality === "transcoded") {
if (c.codecPlayable) return 0;
if (c.avSupported) return 1;
if (c.container === "ts") return 2;
return 9;
}
if (c.quality === "origin") return large ? 8 : (c.avSupported ? 3 : 10);
return 99;
};
const seen = new Set<string>();
const deduped: { c: PlaybackCandidate; i: number }[] = [];
(candidates || []).forEach((c, i) => {
if (!c || !c.url || c.quality === "preview") return;
const id = chainIdFor(c.quality, c.height || 0);
if (seen.has(id)) return;
seen.add(id);
deduped.push({ c, i });
});
deduped.sort((a, b) => score(a.c) - score(b.c) || a.i - b.i);
return deduped.map((x) => x.c);
}
// 换链判定（纯逻辑）：单链限额/坏头/预览截断/编码不支持可换下一条；
// 候选耗尽且撞单链限额时不整任务失败——原画、转码都一样（转码
// 852p 链真机在约 364MB 处同样被拒）：重新解析一次新鲜候选，
// 优先没试过的其他清晰度转码链，其次没试过的原画，最后同链新
// 授权等待后从断点重试（见界面层 fresh-other）。只做一轮，
// 防各链互踢死循环；限流不换链、断点保留口径不变。
// 单链限额预判（纯逻辑）：真机日志坐实转码链约 364MB、原画链约
// 906MB 处精确 416、新授权同上限。缓存前探得各候选链总大小后，
// 全超限且无更低清晰度链时直接报错，不再久等下载到上限才失败；
// 有未超限链则把它排到最前（低清晰度链体积小更可能整条下完），
// 总大小未知的链不判死（预检被拒不等于限额），排在已知未超限之后。
export const TRANSCODED_CHAIN_LIMIT_BYTES = 364066439;
export const ORIGIN_CHAIN_LIMIT_BYTES = 906294061;
export function cacheChainLimitBytes(quality: string): number {
return quality === "origin" ? ORIGIN_CHAIN_LIMIT_BYTES :
TRANSCODED_CHAIN_LIMIT_BYTES;
}
export type CacheLimitEntry = { candidate: PlaybackCandidate; total: number };
export function predictCacheLimit(entries: CacheLimitEntry[]): {
blocked: boolean; ordered: PlaybackCandidate[];
over: { label: string; total: number; limit: number }[] } {
const viable: PlaybackCandidate[] = [];
const unknown: PlaybackCandidate[] = [];
const overC: PlaybackCandidate[] = [];
const over: { label: string; total: number; limit: number }[] = [];
(entries || []).forEach((e) => {
if (!e || !e.candidate) return;
const limit = cacheChainLimitBytes(e.candidate.quality);
const total = Number(e.total) || 0;
if (total > limit) {
overC.push(e.candidate);
over.push({ label: e.candidate.label, total, limit });
} else if (total > 0) viable.push(e.candidate);
else unknown.push(e.candidate);
});
return { blocked: overC.length > 0 && !viable.length && !unknown.length,
ordered: viable.concat(unknown).concat(overC), over };
}
export function planChainSwitch(error: any, currentQuality: string,
hasNext: boolean, freshRetried: boolean): string {
const e = error || {};
const switchable = !!(e.singleLinkLimit || e.badHead ||
e.preview || e.codecUnsupported);
if (!switchable) return "fail";
if (hasNext) return "next";
if (e.singleLinkLimit && !freshRetried) return "fresh-other";
return "fail";
}
// 新鲜候选里挑下一条（纯逻辑）：没试过的转码链（清晰度低者优先，
// 总体积小更可能整条下完不撞限额）> 没试过的原画 > 无（同链新授权
// 真机同上限，不再等待重试）。tried 是已试 chainId 集合。
export function pickFreshChainAfterLimit(
fresh: PlaybackCandidate[], tried: Set<string>,
fileSize: number): PlaybackCandidate | null {
const ordered = orderCacheCandidates(fresh || [], fileSize);
const untriedT = ordered.filter((c) => c.quality === "transcoded" &&
!tried.has(chainIdFor(c.quality, c.height || 0)));
if (untriedT.length)
return untriedT.slice().sort((a, b) =>
(a.height || 9999) - (b.height || 9999))[0];
const untriedO = ordered.find((c) => c.quality === "origin" &&
!tried.has(chainIdFor(c.quality, c.height || 0)));
if (untriedO) return untriedO;
// 同链新授权不再重试：真机两链均在精确字节处 416、新授权同上限，
// 确定性限额，等待重试只空转。无未试链即返回 null 明确失败。
return null;
}
