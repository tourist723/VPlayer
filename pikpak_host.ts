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
import {
verifyCacheFile,
remuxTsCache,
repairMp4Seek
} from './bridge'
import {
md5Hex as pureMd5Hex,
PikPakCacheEntry,
VerifyVerdict,
baseCacheKey,
bestCacheEntryByBaseKey,
findCompleteCacheByFileId,
cacheOtherChainPartition,
cacheSiblingPaths,
planOrphanCacheFiles,
cacheCandidateKeys,
cacheKeyDigestPrefixes,
planDerivedCacheFiles,
migrateLegacyCacheIndex,
judgeMp4,
parseContentRange,
pikpakCacheTotalBytes,
probeHead,
headHex,
plan416Recovery,
planCacheFinish,
durationTruncated,
isSuspectCompleteCacheEntry,
progressFraction,
resumeOffsetFor,
sanitizePikPakCacheIndex,
upsertPikPakCacheEntry,
verifyCacheBytes,
verifyDownloadedSize,
PIKPAK_REFERER,
PIKPAK_UA,
genDeviceId,
PikPakCachePhase,
PikPakCacheTaskRecord,
CacheTaskReconcileAction,
planCacheTaskReconcile,
monotonicCacheProgress,
sanitizeCacheTaskTable
} from './pikpak_cache'
// __SEGMENT_BEGIN__
// 背景：大文件整段下载曾每次精确停在同一字节（约总大小六成处），
// 刷新直链后从该偏移续传必 HTTP 416。同一字节点精确复现，
// 不像直链过期，更像直链签名只授权前段字节 / 单链字节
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
// 取消回调挂载即补触发：取消可能发生在解析/探活/fetch 等待期，
// 那时 token.cancel 还不存在；后来下载器才挂上回调若不补调用，
// 用户已取消、队列已放行下一个，旧下载却继续写文件（真机：
// 取消后重缓存直接完成）。挂载时 token 已取消就立即执行。
export function armCancel(token: SegmentToken, fn: () => void): void {
token.cancel = fn;
if (token.cancelled) { try { fn(); } catch (e) {} }
}
function headerOf(resp: SegmentFetchResponse, name: string): string {
try {
return String((resp.headers && resp.headers.get && resp.headers.get(name)) || "");
} catch (e) { return ""; }
}
function segError(message: string, status: number, kind = ""): Error {
const err: any = new Error(message);
err.segmentRejected = true;
err.status = status;
err.httpStatus = status;
err.kind = kind || classifyDownloadHttp(status);
return err;
}
// 下载失败分类（纯逻辑）：401/403 多半直链过期或被拦截，刷新直链才有
// 意义；429/503 是限流，立刻重试+刷链只会加重拦截，必须退避等；
// 416 是 Range/授权范围问题；408/5xx/网络/短读是瞬时故障退避重试。
// 此前四类混在一起立即重试 3 次就判单链限额换链从 0 下，是半途报错
// 与从 0 下载的主因之一。
export function classifyDownloadHttp(status: number): string {
const n = Number(status) || 0;
if (n === 401 || n === 403) return "auth";
if (n === 429 || n === 503) return "ratelimit";
if (n === 416) return "range";
if (n === 408 || n >= 500 || n === 0) return "transient";
return "fatal";
}
export function downloadBackoffMs(attempt: number, retryAfterSec = 0): number {
const ra = Number(retryAfterSec) || 0;
if (ra > 0) return Math.min(60000, Math.max(1000, ra * 1000));
const n = Math.max(1, Number(attempt) || 1);
return Math.min(30000, 1000 * Math.pow(2, n - 1));
}
// 自适应段长（纯逻辑）：段太小请求频繁易触发限流、段太大单段失败
// 重下成本高且易撞大 Range 限制。快（>=2MB/s）翻倍封顶 32MB，
// 慢（<256KB/s）或限流/拦截减半保底 2MB；中间速度保持。
export function nextSegmentSize(current: number, bytesPerSec: number,
kind = ""): number {
const cur = Math.max(1, Number(current) || PIKPAK_SEGMENT_SIZE);
if (kind === "ratelimit" || kind === "auth")
return Math.max(2 * 1024 * 1024, Math.floor(cur / 2));
const bps = Number(bytesPerSec) || 0;
if (bps >= 2 * 1024 * 1024)
return Math.min(32 * 1024 * 1024, cur * 2);
if (bps > 0 && bps < 256 * 1024)
return Math.max(2 * 1024 * 1024, Math.floor(cur / 2));
return cur;
}
// 退避抖动（纯逻辑）：指数退避加 0~25% 抖动，避免多任务/重试
// 同步打服务端；Retry-After 是服务端明示，不加抖动照认。
export function backoffWithJitter(baseMs: number, rand: number): number {
const base = Math.max(0, Number(baseMs) || 0);
const r = Math.min(1, Math.max(0, Number(rand) || 0));
return Math.round(base * (1 + r * 0.25));
}
function retryAfterOf(resp: SegmentFetchResponse): number {
const v = headerOf(resp, "retry-after");
const n = Number(v);
return isFinite(n) && n > 0 ? n : 0;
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
sleepFn?: (ms: number) => Promise<void>; stallTimeoutMs?: number;
headCheck?: (bytes: Uint8Array) => void }): Promise<number> {
const total = Number(opts.total) || 0;
if (!(total > 0)) throw new Error("总大小未知。");
let segSize = Math.max(1, Number(opts.segmentSize) || PIKPAK_SEGMENT_SIZE);
const adaptiveSeg = segSize >= 1024 * 1024;
let urlIssuedAt = Date.now();
const maxAttempts = Math.max(1, Number(opts.maxSegmentAttempts) || 6);
const sleep = opts.sleepFn || ((ms: number) =>
new Promise<void>((r) => setTimeout(r, ms)));
const stallMs = Math.max(1000, Number(opts.stallTimeoutMs) || 45000);
const diag = opts.diag || (() => {});
const token = opts.token || { cancelled: false };
let url = opts.url;
let completed = Math.max(0, Math.min(total, Number(opts.start) || 0));
diag("PikPak 分段开始：" + completed + "/" + total + "，段 " + segSize + "。");
while (completed < total) {
if (token.cancelled) throw new Error("已取消缓存。");
// 直链保活：长下载直链会过期，段界（不在段中）链龄超 8 分钟
// 主动刷一次，避免下到一半 403 再退避；刷失败继续用旧链。
if (opts.refreshUrl && Date.now() - urlIssuedAt > 8 * 60 * 1000) {
try {
const fresh = await opts.refreshUrl();
if (fresh) { url = fresh; diag("PikPak 直链保活刷新（链龄超 8 分钟）。"); }
} catch (e) {}
urlIssuedAt = Date.now();
}
const segStartedAt = Date.now();
const seg: SegmentPlan = {
start: completed,
end: Math.min(total, completed + segSize) - 1,
};
const segPlanBytes = seg.end - seg.start + 1;
let attempt = 0;
let segDone = false;
let lastStatus = 0;
let noProgressFails = 0;
// 416 同偏移计数：真机日志两链都在同一字节确定性 416，刷新直链
// 后仍同偏移拒绝即单链限额，第二次就判，不再空转 6 次退避约 45 秒。
let rangeStallAt = -1;
let rangeSameOffset = 0;
while (!segDone) {
attempt++;
// 段内部分成功后重试：剩余字节按新起点重算。此前 segBytes 固定为
// 整段长，补齐剩余也被判短读，且服务端多发时会越过段界重复拼接，
// 文件校验不过被整组失效从 0 重下（162 卡住后重缓存）。
const segBytes = seg.end - seg.start + 1;
let appendedThisAttempt = 0;
let pending: Uint8Array[] = [];
let pendingBytes = 0;
const flushPending = async () => {
if (!pendingBytes) return;
let merged: Uint8Array;
if (pending.length === 1) merged = pending[0];
else {
merged = new Uint8Array(pendingBytes);
let off = 0;
for (const b of pending) { merged.set(b, off); off += b.length; }
}
pending = [];
const n = pendingBytes;
pendingBytes = 0;
await opts.append(merged);
appendedThisAttempt += n;
if (opts.onProgress) opts.onProgress(completed + appendedThisAttempt, total);
};
try {
const resp = await opts.fetchFn(url, {
method: "GET",
headers: { ...(opts.headers || {}), Range: segmentRangeHeader(seg) },
});
const status = Number(resp && resp.status) || 0;
lastStatus = status;
if (!(status >= 200 && status < 300)) {
const cr = parseContentRange(headerOf(resp, "content-range"));
const kind = classifyDownloadHttp(status);
diag("PikPak 分段 " + seg.start + "-" + seg.end + " 第 " + attempt + " 次失败 HTTP " + status +
"（" + kind + "），总大小 " + (cr && cr.total > 0 ? cr.total : "未知") + "，停滞 " + completed + "。");
const err: any = segError("段下载失败（HTTP " + (status || "?") + "）", status, kind);
err.retryAfter = retryAfterOf(resp);
throw err;
}
if (status === 206) {
const cr = parseContentRange(headerOf(resp, "content-range"));
if (cr && cr.start >= 0 && cr.start !== seg.start)
throw segError("段起点不一致", status);
} else if (seg.start > 0) {
          // 服务端不认 Range 回整文件：拼上去必错位，判段失败走刷新/限额判定。
const err: any = segError("服务端不认 Range（回 HTTP 200）", status, "range-ignored");
err.rangeIgnored = true;
throw err;
}
        // status 200 且 seg.start===0：只取本段字节，多余的丢弃并取消流。
const stream = resp.dataStream || resp.body;
if (stream && typeof stream.getReader === "function") {
const reader = stream.getReader();
armCancel(token, () => {
try {
reader.cancel();
} catch (e) {}
});
// 慢滴看门狗：45 秒无数据才判停滞挡不住「每几十秒来一点」的
// 近零速连接，大文件会拖到直链过期再报错。60 秒窗口均速
// 低于 32KB/s 判瞬时故障，退避刷新直链从落盘处续。
let slowWindowAt = Date.now();
let slowWindowBytes = appendedThisAttempt + pendingBytes;
for (;;) {
if (token.cancelled) throw new Error("已取消缓存。");
if (appendedThisAttempt + pendingBytes >= segBytes) {
try {
reader.cancel();
} catch (e) {}
break;
}
// 段内停滞超时：此前 reader.read() 可无限挂起/慢滴，表现为速度
// 掉到近 0 还不报错。45 秒无数据判瞬时故障，退避后从落盘处续。
let stallTimer: any = null;
const chunk = await Promise.race([
reader.read(),
new Promise((_, reject) => {
stallTimer = setTimeout(() => {
try { reader.cancel(); } catch (e) {}
reject(segError("段下载停滞（" + Math.round(stallMs / 1000) + " 秒无数据）", 0, "transient"));
}, stallMs);
}),
]).finally(() => { if (stallTimer) clearTimeout(stallTimer); });
if (chunk.done) break;
const value = chunk.value;
if (value == null) continue;
let bytes =
value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBuffer);
const room = segBytes - appendedThisAttempt - pendingBytes;
if (bytes.length > room) bytes = bytes.slice(0, room);
if (bytes.length) {
if (opts.headCheck && seg.start === 0 && appendedThisAttempt === 0 && pendingBytes === 0)
opts.headCheck(bytes);
// 写合并：宿主 appendData 是跨桥调用，逐 chunk 落盘把吞吐压在
// 桥往返上、速度忽快忽慢。攒满 4MB 再落盘，段尾/失败时冲刷。
pending.push(bytes);
pendingBytes += bytes.length;
if (pendingBytes >= 4 * 1024 * 1024) await flushPending();
const nowMs = Date.now();
if (nowMs - slowWindowAt >= 60000) {
const got = appendedThisAttempt + pendingBytes - slowWindowBytes;
if (got < 32 * 1024 * 60) {
try { reader.cancel(); } catch (e) {}
throw segError("段下载过慢（60 秒均速低于 32KB/s）", 0, "transient");
}
slowWindowAt = nowMs;
slowWindowBytes = appendedThisAttempt + pendingBytes;
}
}
}
await flushPending();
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
if (completed >= total || completed % (64 * 1024 * 1024) < segPlanBytes)
diag("PikPak 分段累计 " + completed + "/" + total + "。");
if (adaptiveSeg) {
const secs = Math.max(0.001, (Date.now() - segStartedAt) / 1000);
segSize = nextSegmentSize(segSize, segPlanBytes / secs);
}
if (opts.onProgress) opts.onProgress(completed, total);
} catch (e) {
if (token.cancelled) throw new Error("已取消缓存。");
if (e && e.badHead) throw e;
// 已收到的字节先冲刷落盘再对齐，避免退避重试重下已到手部分。
try { await flushPending(); } catch (e2) {}
        // 对齐实际落盘大小：段内已 append 的部分不重下，剩余部分重试。
let actual = completed + appendedThisAttempt;
try {
const stat = await opts.actualSize();
if (stat > 0) actual = Math.max(completed, Math.min(total, stat));
} catch (e2) {}
const progressed = actual > completed;
completed = actual;
if (completed >= total || completed > seg.end) {
segDone = true;
break;
}
// 有进展就不算连续失败：此前短读/中断只要累计 3 次就判限额换链，
// 哪怕每次都在前进。无进展连续失败达上限才放弃；总轮次封顶防死循环。
if (progressed) noProgressFails = 0;
else noProgressFails++;
const kind = String((e && e.kind) || classifyDownloadHttp(Number(e && e.status) || 0));
if (kind === "range" && !progressed) {
if (rangeStallAt === completed) rangeSameOffset++;
else { rangeStallAt = completed; rangeSameOffset = 1; }
if (rangeSameOffset >= 2) {
diag("PikPak 分段在 " + completed + " 处刷新直链后仍 HTTP 416，判单链限额换链，不再重试。");
throw limitError(completed, total);
}
} else if (progressed) { rangeStallAt = -1; rangeSameOffset = 0; }
if (noProgressFails >= maxAttempts || attempt >= 30) {
diag("PikPak 分段在 " + completed + " 处无进展失败 " + noProgressFails +
" 次仍失败 HTTP " + (lastStatus || "?") + "（" + kind + "）。");
// 只有 416 在刷新直链后仍同字节被拒，才是单链字节限额；
// 403/429/不认 Range 是拦截/限流，保留半截稍后重试，不换链从 0 下。
if (kind === "range") throw limitError(completed, total);
const err: any = e instanceof Error ? e : new Error(String(e));
err.httpStatus = lastStatus;
err.kind = kind;
if (kind === "range-ignored") err.rangeIgnored = true;
throw err;
}
// 退避：限流认 Retry-After，其余指数退避。立即重试是触发拦截的
// 常见原因，尤其 429 后还刷链调解析接口会把限流打成封禁。
if (adaptiveSeg && (kind === "ratelimit" || kind === "auth"))
segSize = nextSegmentSize(segSize, 0, kind);
const retryAfter = Number(e && e.retryAfter) || 0;
const waitMs = retryAfter > 0 ?
downloadBackoffMs(noProgressFails || 1, retryAfter) :
backoffWithJitter(downloadBackoffMs(noProgressFails || 1), Math.random());
diag("PikPak 分段失败（" + kind + "），" + Math.round(waitMs / 1000) +
" 秒后从 " + completed + " 字节续。");
await sleep(waitMs);
if (token.cancelled) throw new Error("已取消缓存。");
// 刷新直链只对过期/范围类立刻做；限流不刷（解析接口同样被限），
// 瞬时故障第二次无进展失败才刷，减少解析接口调用。
const wantRefresh = kind === "auth" || kind === "range" ||
kind === "range-ignored" || (kind === "transient" && noProgressFails >= 2);
if (wantRefresh && opts.refreshUrl) {
try {
const fresh = await opts.refreshUrl();
if (fresh) {
url = fresh;
urlIssuedAt = Date.now();
diag("PikPak 分段已刷新直链，重试 " + completed + " 字节起的剩余段。");
}
} catch (e2) {}
}
        // 下一轮按对齐后的 completed 重算段范围（同段剩余）。
seg.start = completed;
        // seg.end 不变：仍以原段终点为界，避免段越拉越大。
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
// 待续传任务的半截文件保护摘要：取消后半截可能未登记索引，
// 孤儿清理若只看索引会把可续传文件删掉；任务表还在就保护其
// 全部候选链落盘名。任务被删除并清表后才允许扫掉残留。
function taskTableDigestPrefixes(): string[] {
try {
const keys: string[] = [];
for (const r of loadPikPakCacheTaskTable().tasks)
for (const k of cacheCandidateKeys([r.baseKey], r.chain, r.chainLabel))
keys.push(k);
return cacheKeyDigestPrefixes(keys);
} catch (e) { return []; }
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
referencedCacheNames(loadPikPakCacheIndex()), protectedCacheNames(),
taskTableDigestPrefixes());
let removed = 0;
for (const name of plan) {
const still = planOrphanCacheFiles([name],
referencedCacheNames(loadPikPakCacheIndex()), protectedCacheNames(),
taskTableDigestPrefixes());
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
// 缓存索引内存 memo：文件/缓存页每渲染都 load（深拷贝+清洗+迁移全表），
// 下载进度 2 次/秒触发重渲染时索引越大越卡。所有写入口都走 save，
// save 时同步 memo；load 返回浅拷贝防调用方原地改动污染 memo。
let cacheIndexMemo: PikPakCacheEntry[] | null = null;
export function loadPikPakCacheIndex(): PikPakCacheEntry[] {
if (cacheIndexMemo) return cacheIndexMemo.slice();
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
cacheIndexMemo = mig.list;
return mig.list.slice();
}
function savePikPakCacheIndex(list: PikPakCacheEntry[]): void { cacheIndexMemo = list.slice(); storeSet(CACHE_INDEX_KEY, list); }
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
// node:fs 探测结果 memoize（含 null）：下载轮询每 500ms 都重新 require
// 是纯浪费，宿主能力在会话内不会变。
let nodeFsCache: any = undefined;
function nodeFs(): any {
if (nodeFsCache !== undefined) return nodeFsCache;
const req = G.require || (typeof require !== "undefined" ? require : null);
try { nodeFsCache = req ? req("node:fs") : null; } catch (e) { nodeFsCache = null; }
return nodeFsCache;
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
export type RemuxOutcome = { path: string; size: number; duration: number;
container: string } | { error: string; preview?: boolean } | null;
// 转封装后必须先验产物（结构/轨道/时长）才删 TS 源、才许登记完成。
// 旧版封装成功即删源登记，半截 TS 封装出的短视频也冒充完成且无法续传；
// 现产物验不过只删产物、保留源文件，调用方按未完成处理或换链。
async function remuxTsIfNeeded(path: string, container: string,
diag: (text: string) => void,
onPhase?: (phase: PikPakCachePhase) => void,
expectedDuration = 0,
onRemuxProgress?: (fraction: number) => void): Promise<RemuxOutcome> {
if (container !== "ts") return null;
if (onPhase) onPhase("remuxing");
diag("PikPak 缓存是 MPEG-TS 容器，换封装 MP4 后播放。");
// 桥无返回/超时不等于封装没做完：产物可能已完整落盘只是结果行丢了
// （与全源搜索同期时真机实测）。失败先认领产物——验结构/轨道/时长
// 通过就登记完成，不让用户对着已下满的源文件反复续传。
const adoptProduct = async (): Promise<RemuxOutcome> => {
const productPath = path + ".remux.mp4";
if (!(await fileExists(productPath))) return null;
const size = await pikpakActualFileSize(productPath);
if (!(size > 0)) return null;
const product = await verifyPikPakCacheFile(productPath, "cache.mp4",
size, expectedDuration);
if (!product.ok || durationTruncated(product.duration, expectedDuration))
return null;
diag("PikPak TS 换封装桥无返回，但产物已落盘且校验通过，认领完成：" +
size + " 字节，时长 " + Math.round(product.duration) + " 秒。");
await removeQuiet(path);
await removeQuiet(productPath + ".samples.tmp");
return { path: productPath, size, duration: product.duration || 0,
container: "ts-remux3" };
};
// 进度轮询：Python 侧写 .remux.progress（百分比），大文件封装
// 分钟级，界面显示真实百分比而不是停在下载 100% 像卡死。
let progTimer: any = null;
if (onRemuxProgress) {
const progPath = path + ".remux.mp4.remux.progress";
let lastPct = -1;
progTimer = setInterval(async () => {
try {
const text = await G.FileManager.readAsString(progPath);
const pct = Number(String(text || "").trim());
if (isFinite(pct) && pct !== lastPct && pct >= 0 && pct <= 100) {
lastPct = pct;
onRemuxProgress(pct / 100);
}
} catch (e) {}
}, 1000);
}
try {
const srcSize = await pikpakActualFileSize(path).catch(() => 0);
const r = await remuxTsCache(path, await pikpakCacheDir(), srcSize);
if (progTimer) clearInterval(progTimer);
if (r && r.ok && r.path && Number(r.size) > 0) {
const product = await verifyPikPakCacheFile(r.path, "cache.mp4",
Number(r.size), expectedDuration);
const short = durationTruncated(Number(r.duration) || product.duration,
expectedDuration);
if (!product.ok || short) {
const reason = short ?
"封装产物时长 " + Math.round(Number(r.duration) || product.duration) +
" 秒，明显短于原文件 " + Math.round(expectedDuration) + " 秒" :
"封装产物校验不过：" + product.reason;
diag("PikPak TS 换封装产物不合格（" + reason +
"），已删产物、保留源文件待续传/换链。");
await removeQuiet(r.path);
await removeQuiet(r.path + ".samples.tmp");
return { error: reason, preview: short || !!product.preview };
}
diag("PikPak TS 换封装完成：" + (r.codecs || []).join("/") + "，" + r.size + " 字节，视频 " + (r.width || 0) + "x" + (r.height || 0) + " " + (r.videoFrames || 0) + " 帧 " + (r.videoDuration || 0) + " 秒，音频 " + (r.audioDuration || 0) + " 秒。");
await removeQuiet(path);
return { path: r.path, size: Number(r.size), duration: Number(r.duration) || 0, container: "ts-remux3" };
}
const reason = String((r && r.error) || "未知");
const adopted = await adoptProduct();
if (adopted) return adopted;
diag("PikPak TS 换封装失败：" + reason + "，保留 TS 缓存不重下。");
return { error: reason };
} catch (e) {
if (progTimer) clearInterval(progTimer);
const reason = String((e as any)?.message || e);
const adopted = await adoptProduct();
if (adopted) return adopted;
diag("PikPak TS 换封装异常：" + reason + "，保留 TS 缓存不重下。");
return { error: reason };
}
}
function remuxError(outcome: RemuxOutcome): Error {
const err: any = new Error(
"转封装未完成：" + String((outcome && outcome.error) || "未知") +
"。源文件已保留，可续传重试。");
if (outcome && outcome.preview) err.preview = true;
else err.incomplete = true;
return err;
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
const remuxed = await remuxTsIfNeeded(entry.path, "ts", diag, undefined,
expectedDuration || entry.duration || 0);
if (remuxed && remuxed.path) {
const next = { ...entry, path: remuxed.path, size: remuxed.size,
duration: entry.duration || remuxed.duration || 0, container: remuxed.container };
savePikPakCacheIndex(upsertPikPakCacheEntry(loadPikPakCacheIndex(), next));
return next;
}
// TS 本身系统播放器播不了，封装没成功就不能冒充完整可播：
// 降级未完成（源文件保留），界面走续传重新校验/封装或换链。
diag("PikPak 已登记 TS 缓存封装未完成，降级待续传：" +
String((remuxed && remuxed.error) || "未知"));
savePikPakCacheIndex(upsertPikPakCacheEntry(loadPikPakCacheIndex(),
{ ...entry, size: verdict.size, complete: false, container: "ts",
at: Date.now() }));
return null;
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
const fixed = await repairMp4Seek(entry.path, await pikpakCacheDir(), entry.size || 0);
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
return bestCacheEntryByBaseKey(loadPikPakCacheIndex())[baseKey] || null;
}
// 跨分享完整缓存：同 fileId 已完整缓存（经任一分享）直接命中播放，
// 不因换了分享链接就整份重下；半截不跨分享复用（链文件不同）。
export function peekPikPakCompleteByFileId(fileId: string):
PikPakCacheEntry | null {
return findCompleteCacheByFileId(loadPikPakCacheIndex(), fileId);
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
});
armCancel(token, () => {
try {
void task.cancel();
} catch (e) {}
});
let managerBytes = 0;
let managerTotal: number | null = null;
let managerFraction: number | null = null;
task.onProgress = (p: any) => {
managerBytes = Math.max(managerBytes, Number((p && p.completedBytes) || 0));
if (p && p.totalBytes != null) managerTotal = Number(p.totalBytes);
if (p && p.fractionCompleted != null) managerFraction = Number(p.fractionCompleted);
onProgress(managerBytes, managerTotal, managerFraction);
};
// 进度真实性以磁盘字节为准：宿主管理器回调可能稀疏/滞后，
// 界面显示很慢但文件其实已接近下完。轮询落盘大小取较大者上报。
let polling = true;
const poll = (async () => {
while (polling) {
await new Promise((r) => setTimeout(r, 1000));
if (!polling) break;
try {
const disk = (await fileExists(destination)) ?
await pikpakActualFileSize(destination) : 0;
if (disk > managerBytes) {
managerBytes = disk;
onProgress(managerBytes, managerTotal, managerFraction);
}
} catch (e) {}
}
})();
try {
await task.waitUntilFinished();
} finally {
polling = false;
void poll;
}
if (token.cancelled) {
// 取消收尾屏障：管理器取消是异步的，wait 可能先返回而原生
// 下载仍在写。等落盘大小连续稳定才放行队列下一个任务，
// 否则单下载名存实亡、两任务抢带宽且取消后文件悄悄下完。
let last = -1;
let stable = 0;
for (let i = 0; i < 240 && stable < 3; i++) {
try { void task.cancel(); } catch (e) {}
await new Promise((r) => setTimeout(r, 500));
const disk = (await fileExists(destination)) ?
await pikpakActualFileSize(destination) : 0;
if (disk > managerBytes) {
managerBytes = disk;
onProgress(managerBytes, managerTotal, managerFraction);
}
if (disk === last) stable += 1;
else { stable = 0; last = disk; }
}
throw new Error("已取消缓存。");
}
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
if (!(status >= 200 && status < 300)) {
diag("PikPak 直链预检被拒 HTTP " + status + "（" + classifyDownloadHttp(status) +
"），不凭预检判死，下载阶段退避/刷新重试。");
return 0;
}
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
// 缓存前探候选链总大小（Range 0-63 一发）：供限额预判，避免大文件
// 久等下载到单链上限才失败。探不到返回 0（未知不判死）；坏头同样
// 返回 0，下载阶段预检会快速换链，不在此提前判死整任务。
export async function probePikPakCandidateTotal(
url: string, fileName: string,
diag: (text: string) => void): Promise<number> {
try { return await probeRemoteHead(url, fileName, diag); }
catch (e) { return 0; }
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
if (!(status >= 200 && status < 300)) {
const err: any = new Error("下载失败（HTTP " + (status || "?") + "）。");
err.httpStatus = status;
err.kind = classifyDownloadHttp(status);
err.retryAfter = Number(headerOf("retry-after")) || 0;
throw err;
}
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
// 断点保住（重点）：服务端这次不认 Range 回整文件，绝不删半截
// 从 0 重下。抛 rangeIgnored 让外层切小段 Range+刷新直链续，
// 半截原样保留；分段也失败就报稍后重试，断点仍在。
try {
const st = resp.dataStream || resp.body;
if (st && typeof st.getReader === "function") {
const r = st.getReader();
try { await r.cancel(); } catch (e) {}
}
} catch (e) {}
const err: any = new Error("服务端不认续传 Range（回 HTTP 200），已保留断点。");
err.rangeIgnored = true;
err.kind = "range-ignored";
err.httpStatus = 200;
throw err;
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
armCancel(token, () => {
try {
void reader.cancel();
} catch (e) {}
});
let headPending: Uint8Array[] = [];
let headBytes = 0;
let headChecked = completed > 0;
// 写合并 4MB：逐 chunk 跨桥 appendData 压吞吐且速度抖动。
let pending: Uint8Array[] = [];
let pendingBytes = 0;
const flushPending = async () => {
if (!pendingBytes) return;
let merged: Uint8Array;
if (pending.length === 1) merged = pending[0];
else {
merged = new Uint8Array(pendingBytes);
let off = 0;
for (const b of pending) { merged.set(b, off); off += b.length; }
}
pending = [];
const n = pendingBytes;
pendingBytes = 0;
await FM.appendData(destination, G.Data.fromUint8Array(merged));
completed += n;
onProgress(completed, total, null);
};
let slowWindowAt = Date.now();
let slowWindowBytes = completed;
const appendValue = async (value: any) => {
const bytes = chunkBytes(value) || new Uint8Array(value);
pending.push(bytes);
pendingBytes += bytes.length;
if (pendingBytes >= 4 * 1024 * 1024) await flushPending();
};
for (;;) {
if (token.cancelled) { await flushPending(); throw new Error("已取消缓存。"); }
let stallTimer: any = null;
let chunk: any;
try {
chunk = await Promise.race([
reader.read(),
new Promise((_, reject) => {
stallTimer = setTimeout(() => {
try { void reader.cancel(); } catch (e) {}
const err: any = new Error("整段下载停滞（45 秒无数据）。");
err.stalled = true;
reject(err);
}, 45000);
}),
]);
} catch (e) {
await flushPending();
throw e;
} finally {
if (stallTimer) clearTimeout(stallTimer);
}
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
// 进度只在写合并冲刷时上报：逐 chunk 上报触发界面计算拖卡脚本。
// 慢滴看门狗（同分段引擎）：60 秒均速低于 32KB/s 抛停滞，
// 外层切分段刷新直链续，不让近零速连接拖到直链过期报错。
if (Date.now() - slowWindowAt >= 60000) {
if (completed + pendingBytes - slowWindowBytes < 32 * 1024 * 60) {
await flushPending();
try { void reader.cancel(); } catch (e) {}
const err: any = new Error("整段下载过慢（60 秒均速低于 32KB/s）。");
err.stalled = true;
throw err;
}
slowWindowAt = Date.now();
slowWindowBytes = completed + pendingBytes;
}
}
if (!headChecked && headPending.length) {
const head = new Uint8Array(headBytes);
let off = 0;
for (const b of headPending) { head.set(b, off); off += b.length; }
assertHead(fileName, head);
for (const b of headPending)
await appendValue(b);
onProgress(completed, total, null);
}
await flushPending();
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
chainId?: string; expectedDuration?: number; retried?: boolean; forceStream?: boolean; thumb?: string;
// 状态机接线：onPhase 报下载/校验/转封装阶段；isCurrent 为代次守卫，
// 删除/取消/重缓存递增代次后返回 false，旧回调不写索引不报进度。
onPhase?: (phase: PikPakCachePhase) => void; isCurrent?: () => boolean };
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
// 代次已失效（取消/删除/重缓存）时不清理其它链、不写任何状态。
if (!opts.isCurrent || opts.isCurrent())
await pruneOtherCacheChains(opts.key);
return path;
} finally {
release();
}
}
async function downloadPikPakCachedInner(opts: PikPakDownloadOpts): Promise<string> {
// 代次守卫：alive 为假说明任务已被取消/删除/重缓存取代，
// 后续进度、索引登记一律丢弃，抛 stale 让界面层静默收尾。
const alive = () => !opts.isCurrent || opts.isCurrent();
const phase = (next: PikPakCachePhase) => {
if (alive() && opts.onPhase) opts.onPhase(next);
};
const staleError = (): Error => {
const err: any = new Error("已取消缓存。");
err.staleGeneration = true;
return err;
};
const hit = await getCompletePikPakCache(opts.key, opts.fileName, opts.expectedSize, opts.expectedDuration || 0);
if (hit) {
(opts.diag || (() => {}))("PikPak 缓存命中已落盘完整文件：" + hit.size +
" 字节，跳过下载直接校验完成（此前取消时文件可能已下完）。");
if (!alive()) throw staleError();
phase("verifying");
opts.onProgress({ fraction: 1, completedBytes: hit.size, totalBytes: hit.size || null, resumedBytes: hit.size });
phase("done");
return hit.path;
}
const dir = await pikpakCacheDir();
const existing = peekPikPakCache(opts.key);
let destination =
existing && existing.path ? existing.path : Path.join(dir, cacheFileName(opts.key, opts.fileName));
// 未完成条目却指向封装产物（旧版半成品降级/对账残留）：产物不能当
// 续传落盘文件往后拼，删产物回到源文件路径重新下满再封装。
if (existing && !existing.complete && /\.remux\.mp4$/i.test(destination)) {
await removeQuiet(destination);
await removeQuiet(destination + ".samples.tmp");
destination = destination.replace(/\.remux\.mp4$/i, "");
}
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
// 代次已失效（取消/删除）时整组都不碰：取消须保留半截续传，
// 删除的收尾由删除路径负责，旧任务不能再删新任务的文件。
if (!alive()) return;
savePikPakCacheIndex(loadPikPakCacheIndex().filter((e) => e.key !== opts.key));
await removeCacheSiblings(destination);
};
const retryFresh = async (): Promise<string> => {
// 取消/删除后不许再刷新直链重下（校验期间点取消也要停）。
if (!alive() || opts.token.cancelled) throw staleError();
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
// 已下满只差封装的续传：本地大小已达登记预期就跳过直链探活，
// 直接走下面校验+转封装，不重下、不等解析（探活曾耗时十余秒，
// 且探活总大小漂移会把已下满文件误判成未下满）。
const knownExpected = expected > 0 ? expected :
(existing && !existing.complete && existing.expected > 0 ?
existing.expected : 0);
const localActual = (await fileExists(destination)) ?
await pikpakActualFileSize(destination) : 0;
const alreadyFull = knownExpected > 0 && localActual >= knownExpected;
if (alreadyFull) {
expected = knownExpected;
diag("PikPak 本地已下满（" + localActual + "/" + expected +
" 字节），续传只校验/转封装，不探活不重下。");
} else if (knownExpected > 0 && localActual > 0 && localActual < knownExpected) {
// 断点续传且总大小已知：跳过预检请求。预检每次续传都多打一发
// Range，限流时先被预检触发拦截；预检总大小漂移还会把半截误判
// 成超预期整组删除从 0 下。认登记预期，Range 响应再对账。
expected = knownExpected;
diag("PikPak 断点续传跳过预检：" + localActual + "/" + expected + " 字节。");
} else {
const servedTotal = await probeRemoteHead(opts.url, opts.fileName, diag);
if (servedTotal > 0) expected = servedTotal;
// 探活拿不到总大小时认旧半截登记的预期（上次探活/响应拿到过），
// 不能把预期清零后凭半截文件大小判完成。
else if (!expected && existing && !existing.complete && existing.expected > 0)
expected = existing.expected;
}
  // 续传偏移认实际落盘大小，不认登记值：登记来自下载进度，可能虚高，
  // 虚高偏移会把数据拼错位，达到服务端总大小还会反复 416。
let actual = (await fileExists(destination)) ? await pikpakActualFileSize(destination) : 0;
if (actual > 0 && (actual < 16 || (await localHeadBad(destination, opts.fileName)))) {
diag("PikPak 本地半截文件头异常（" + actual + " 字节），已失效删除，从头缓存。");
await invalidate();
actual = 0;
forceStream = true;
}
const registerPartialEarly = async (container = "") => {
const size = (await fileExists(destination)) ?
await pikpakActualFileSize(destination) : 0;
if (alive())
savePikPakCacheIndex(upsertPikPakCacheEntry(loadPikPakCacheIndex(),
makeEntry(false, size, expected, opts.expectedDuration || 0,
container || (existing && existing.container) || "")));
return size;
};
let resumeFrom = resumeOffsetFor(actual, expected);
if (resumeFrom < 0) {
phase("verifying");
const v = await verifyPikPakCacheFile(destination, opts.fileName, expected, opts.expectedDuration || 0);
if (v.ok) {
const remuxed = await remuxTsIfNeeded(destination, v.container, diag, phase,
opts.expectedDuration || 0);
if (!alive()) throw staleError();
if (v.container === "ts" && !(remuxed && remuxed.path)) {
await registerPartialEarly("ts");
throw remuxError(remuxed);
}
const finalPath = remuxed && remuxed.path ? remuxed.path : destination;
const finalSize = remuxed && remuxed.path ? remuxed.size : v.size;
savePikPakCacheIndex(upsertPikPakCacheEntry(loadPikPakCacheIndex(),
makeEntry(true, finalSize, expected, opts.expectedDuration || (remuxed && remuxed.path ? remuxed.duration : 0) || v.duration || 0,
remuxed && remuxed.path ? remuxed.container : v.container, finalPath)));
opts.onProgress({ fraction: 1, completedBytes: finalSize, totalBytes: finalSize, resumedBytes: finalSize });
phase("done");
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
// 下载响应报的总大小（流式 content-length+续传起点 / 管理器 total）
// 是权威总大小来源之一：探活拿不到时靠它判下满，绝不凭流结束判完成。
let reportedTotal = 0;
let lastReportAt = 0;
const report = (completed: number, total: number | null, fraction: number | null) => {
if (total && total > reportedTotal) reportedTotal = total;
if (!alive()) return;
// 进度上报节流：逐 chunk 上报触发界面层计算/持久化排队，大文件
// 高频回调本身拖慢下载。250ms 合并一次，完成时必报。
const nowMs = Date.now();
const isFinal = total != null && total > 0 && completed >= total;
if (!isFinal && nowMs - lastReportAt < 250) {
lastCompleted = monotonicCacheProgress(lastCompleted, completed);
return;
}
lastReportAt = nowMs;
// 进度字节只进不退：管理器失败切流式、直链刷新等回退值不显示回 0。
lastCompleted = monotonicCacheProgress(lastCompleted, completed);
const totalBytes = expected > 0 ? expected : total;
opts.onProgress({ fraction: progressFraction(lastCompleted, totalBytes || 0, fraction),
completedBytes: lastCompleted, totalBytes, resumedBytes: resumeFrom });
};
report(resumeFrom, expected || null, null);
const registerPartial = async (container = "") => {
// 半截登记大小以磁盘实际为准，不认进度登记值；代次失效时
// 只返回磁盘大小供收尾对账，不写索引（删除后不把条目写回来）。
const size = (await fileExists(destination)) ? await pikpakActualFileSize(destination) : 0;
if (alive())
savePikPakCacheIndex(upsertPikPakCacheEntry(loadPikPakCacheIndex(),
makeEntry(false, size, expected || reportedTotal, opts.expectedDuration || 0,
container || (existing && existing.container) || "")));
return size;
};
let url = opts.url;
const finishIfValid = async (verifyExpected: number): Promise<string | null> => {
phase("verifying");
// 收尾门：实际落盘未与权威总大小相等（或续传总大小未知）时
// 不校验、不封装、不登记完成，返回 null 让调用方续传/报未完成。
let total = verifyExpected || expected || reportedTotal;
if (!total && resumeFrom > 0) {
try { total = await probeRemoteHead(url, opts.fileName, diag); } catch (e) {}
if (total > 0) expected = total;
}
const actualNow = (await fileExists(destination)) ?
await pikpakActualFileSize(destination) : 0;
const gate = planCacheFinish(actualNow, total, resumeFrom);
if (gate !== "finish") {
diag("PikPak 缓存未下满不进封装：实际 " + actualNow + " 字节，总大小 " +
(total || "未知") + "，续传起点 " + resumeFrom + "，判定 " + gate + "。");
return null;
}
const verdict = await verifyPikPakCacheFile(destination, opts.fileName, total, opts.expectedDuration || 0);
if (!verdict.ok) return null;
diag("PikPak 缓存结构：容器 " + (verdict.container || "未知") + "，时长 " + (verdict.duration ? Math.round(verdict.duration) + " 秒" : "未知") +
"，轨道 " + ((verdict.tracks || []).map((t) => (t.handler || "?") + ":" + (t.codec || "?")).join("/") || "未知") + "。");
const remuxed = await remuxTsIfNeeded(destination, verdict.container, diag, phase,
opts.expectedDuration || 0,
(f) => opts.onProgress({ fraction: f, completedBytes: lastCompleted,
totalBytes: expected || total, resumedBytes: resumeFrom }));
if (verdict.container === "ts" && !(remuxed && remuxed.path)) {
await registerPartial("ts");
throw remuxError(remuxed);
}
// 校验+转封装都过了、索引落盘前最后一道代次检查：失效就不登记、
// 不报完成，界面层也不会弹完成通知。
if (!alive()) throw staleError();
const finalPath = remuxed && remuxed.path ? remuxed.path : destination;
const finalSize = remuxed && remuxed.path ? remuxed.size : verdict.size;
savePikPakCacheIndex(upsertPikPakCacheEntry(loadPikPakCacheIndex(),
makeEntry(true, finalSize, total || verifyExpected || expected,
opts.expectedDuration || (remuxed && remuxed.path ? remuxed.duration : 0) || verdict.duration || 0,
remuxed && remuxed.path ? remuxed.container : verdict.container, finalPath)));
opts.onProgress({ fraction: 1, completedBytes: finalSize, totalBytes: finalSize, resumedBytes: resumeFrom });
phase("done");
return finalPath;
};
url = opts.url;
let segmentedTried = false;
const limitMessage = (stallByte: number): string =>
"缓存停在 " + stallByte + " 字节处，分段下载也被服务端拒绝，疑似网盘单链字节限额/授权范围限制" +
(opts.chainQuality === "transcoded"
? "（转码链）。断点已保留。"
: "（原画链）。");
  // 分段模式：从实际落盘大小逐段续。成功返回 true；单链限额抛带提示的错。
const trySegmented = async (fromActual: number): Promise<boolean> => {
if (segmentedTried || !(expected > 0) || fromActual >= expected) return false;
segmentedTried = true;
phase("downloading");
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
if (e && (e.rangeIgnored || e.kind === "auth" || e.kind === "ratelimit")) {
// 拦截/限流/不认 Range：断点保留，不换链、不从 0 下。
const err: any = e;
err.message = String(err.message || e) +
" 断点已保留，稍后点续传从断点继续，不会从头下载。";
throw err;
}
if (e && e.singleLinkLimit) {
const err: any = new Error(limitMessage(Number(e.stallByte) || fromActual));
err.singleLinkLimit = true;
err.stallByte = Number(e.stallByte) || fromActual;
throw err;
}
throw e;
}
};
// 下载前先登记半截条目：取消会递增代次，收尾 registerPartial
// 因代次失效不再写索引；若此前从未登记，半截文件无索引引用，
// 删除按索引找不到、孤儿清理又可能误删待续传。先登记则删除
// 整组、续传定位、孤儿保护都有依据。
await registerPartialEarly();
try {
phase("downloading");
// 大文件也先走原生管理器/整段单连接：162 直走 JS 分段逐段请求
// 实测更慢且占 JS 线程拖卡脚本。分段只作停滞/中断/限额时的兜底续传。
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
diag("PikPak 下载管理器失败（" + String((e && e.message) || e) +
"），按落盘大小流式续传，不从 0 重来。");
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
if (!alive() || opts.token.cancelled) throw staleError();
await removeCacheSiblings(destination);
resumeFrom = 0;
}
// 显示进度只进不退：管理器登记虚高切流式时不回退到落盘值以下。
lastCompleted = monotonicCacheProgress(lastCompleted, resumeFrom);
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
if (!expected && reportedTotal > 0) expected = reportedTotal;
const sizeNow = await registerPartial();
if (e && e.rangeIgnored) {
diag("PikPak 续传不认 Range，断点 " + sizeNow + " 字节保留，切分段续。");
if (!(await trySegmented(sizeNow))) throw e;
} else if (e && (e.http416 || e.rangeMismatch)) {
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
} else if (!opts.retried && e && (e.httpStatus || e.kind)) {
// 起步就被拒（403/429/5xx，半截为 0 或总大小未知）：此前直接
// 报错让用户手动重开。退避后刷新直链重试一次，半截原样保留。
const waitMs = downloadBackoffMs(2, Number(e.retryAfter) || 0);
diag("PikPak 起步失败 HTTP " + (e.httpStatus || "?") + "（" + (e.kind || "") +
"），" + Math.round(waitMs / 1000) + " 秒后刷新直链重试，断点 " + sizeNow + " 字节保留。");
await new Promise((r) => setTimeout(r, waitMs));
if (!alive() || opts.token.cancelled) throw staleError();
return retryFresh();
} else {
throw e;
}
}
if (!expected && reportedTotal > 0) expected = reportedTotal;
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
phase("verifying");
const verdict = await verifyPikPakCacheFile(destination, opts.fileName, expected, opts.expectedDuration || 0);
const finalGate = planCacheFinish(verdict.size, expected, resumeFrom);
if (finalGate === "resume" || finalGate === "unknown-total") {
await registerPartial();
const err: any = new Error((finalGate === "unknown-total" ?
"续传总大小未知，无法确认已下满，未进封装" :
"缓存未下满（" + verdict.size + "/" + expected + " 字节），未进封装") +
"。点「续传缓存」补齐剩余部分。");
err.incomplete = true;
throw err;
}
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
// 统计只查存在性：此前每次 bumpCache 都逐个校验全部完整缓存
// （走 Python 桥串行队列），缓存越多脚本越卡。完整性在播放/续传
// 入口校验，不在统计路径重复验。
alive.push(e);
}
if (dropped.length) {
// 写回前重读索引合并：统计 await 期间下载完成新登记的条目不在
// alive 快照里，整表写回会把刚登记的完整条目抹掉。只删快照里
// 确认文件已没的 key，其余（含期间新增）原样保留。
const droppedKeys = new Set(dropped.map((e) => e.key));
const merged = loadPikPakCacheIndex().filter((e) => !droppedKeys.has(e.key));
savePikPakCacheIndex(merged);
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
export async function removePikPakCacheEntry(key: string,
hints: { baseKeys?: string[]; fileId?: string; paths?: string[] } = {}):
Promise<number> {
const base = baseCacheKey(key);
const fileId = hints.fileId || base.split("/")[1] || "";
const table = loadPikPakCacheTaskTable();
const matchedRecords = table.tasks.filter((r) =>
r.baseKey === base || (fileId && r.fileId === fileId) ||
(hints.baseKeys || []).indexOf(r.baseKey) >= 0);
const bases = [base].concat(hints.baseKeys || [])
.concat(matchedRecords.map((r) => r.baseKey));
const list = loadPikPakCacheIndex();
const hit = list.filter((e) =>
bases.indexOf(baseCacheKey(e.key)) >= 0 ||
(fileId && e.fileId === fileId));
const keep = list.filter((e) => hit.indexOf(e) < 0);
savePikPakCacheIndex(keep);
// 任务表同步清掉同视频记录：留着会让孤儿清理继续保护残留，
// 重启对账还会把已删任务恢复为待续传。
if (matchedRecords.length)
savePikPakCacheTaskTable({
tasks: table.tasks.filter((r) => matchedRecords.indexOf(r) < 0),
generations: table.generations,
});
let removed = await removeCacheEntryFiles(hit, keep, false);
// 未登记索引的半截/封面残留：按候选链 key 摘要扫目录定向删，
// 同 fileId 跨分享的 base 一并展开；其它条目仍引用的不删。
const candidateKeys: string[] = [];
for (const r of matchedRecords)
for (const k of cacheCandidateKeys([r.baseKey], r.chain, r.chainLabel))
candidateKeys.push(k);
for (const k of cacheCandidateKeys(bases)) candidateKeys.push(k);
const keepNames: string[] = [];
for (const e of keep)
for (const p of cacheEntryFilePaths(e)) keepNames.push(cacheNameOf(p));
try {
const dir = await pikpakCacheDir();
const raw: any = await G.FileManager.readDirectory(dir);
if (Array.isArray(raw)) {
const names = raw.map((n: any) =>
String(typeof n === "string" ? n : (n && n.name) || "")).filter(Boolean);
for (const name of planDerivedCacheFiles(names, candidateKeys, keepNames)) {
const path = Path.join(dir, name);
if (await fileExists(path)) { await removeQuiet(path); removed++; }
}
}
} catch (e) {}
for (const path of (hints.paths || [])
.concat(matchedRecords.map((r) => r.path))) {
if (!path || keepNames.indexOf(cacheNameOf(path)) >= 0) continue;
if (path.indexOf(cacheDirPathSync() + "/") !== 0) continue;
for (const sib of cacheSiblingPaths(path))
if (await fileExists(sib)) { await removeQuiet(sib); removed++; }
}
// 最后扫一遍孤儿：任务表已清，存量残留（旧版取消未登记等）
// 一并带走；待续传任务与在途文件仍受保护不误删。
removed += await cleanupPikPakCacheOrphans();
return removed;
}

// ---------- 缓存任务表落盘与启动对账 ----------
// 任务表与完成索引分开存：索引只登记文件，任务表登记状态机
// （阶段/代次/原因/定位）。启动（首次打开网盘）时对账三方：
// 任务表、完成索引、磁盘实际文件；临时文件（samples/seekfix
// 半成品）在对账时清掉，remux 产物与半截源文件保留供续传。
const CACHE_TASKS_KEY = "vpPikpakCacheTasks";
export function loadPikPakCacheTaskTable(): {
tasks: PikPakCacheTaskRecord[]; generations: Record<string, number> } {
return sanitizeCacheTaskTable(storeGet(CACHE_TASKS_KEY, null));
}
export function savePikPakCacheTaskTable(table: {
tasks: PikPakCacheTaskRecord[]; generations: Record<string, number> }): void {
const clean = sanitizeCacheTaskTable(table);
// 代次表封顶防无限增长：任务在表里的代次必留，其余按写入顺序
// 留最近的，旧代次丢弃后同 id 重缓存从任务表代次继续递增。
const genEntries: [string, number][] = [];
for (const key of Object.keys(clean.generations))
genEntries.push([key, clean.generations[key]]);
if (genEntries.length > 300) {
const keepIds = new Set(clean.tasks.map((t) => t.taskId));
const kept = genEntries.filter((e) => keepIds.has(e[0]))
.concat(genEntries.filter((e) => !keepIds.has(e[0])).slice(-300));
clean.generations = {};
for (const entry of kept) clean.generations[entry[0]] = entry[1];
}
storeSet(CACHE_TASKS_KEY, clean);
}
export async function reconcilePikPakCacheTasks(
diag: (text: string) => void = () => {}): Promise<CacheTaskReconcileAction[]> {
const table = loadPikPakCacheTaskTable();
if (!table.tasks.length) return [];
let index = loadPikPakCacheIndex();
const diskSizes: Record<string, number> = {};
let tempRemoved = 0;
for (const record of table.tasks) {
const entries = index.filter((e) => baseCacheKey(e.key) === record.baseKey);
const candidates: string[] = [];
for (const e of entries) if (e.path) candidates.push(e.path);
if (record.path && candidates.indexOf(record.path) < 0)
candidates.push(record.path);
// 断点以磁盘大小为准：候选路径里实际存在的最大文件即半截大小；
// 候选都读不到且确有候选路径时记 0（文件已没，不假报进度）。
if (candidates.length) {
let best = 0;
for (const path of candidates) {
// 封装产物大小不是续传断点：半成品产物不计入已下字节，
// 否则重载会把产物大小当半截进度、甚至误判已下满。
if (/\.remux\.mp4$/i.test(path) &&
!entries.some((e) => e.complete && e.path === path &&
!isSuspectCompleteCacheEntry(e, record.duration))) continue;
if (await fileExists(path))
best = Math.max(best, await pikpakActualFileSize(path));
}
diskSizes[record.taskId] = best;
}
// 对账时没有任务在跑，samples/seekfix 只可能是上次中断的半成品。
// 只删缓存目录内的临时文件：任务表/索引里的路径不作任意删除依据。
const cacheDir = cacheDirPathSync();
for (const path of candidates)
for (const sib of cacheSiblingPaths(path))
if (sib.indexOf(cacheDir + "/") === 0 &&
/(\.samples\.tmp|\.seekfix\.mp4)$/i.test(sib) &&
!isProtectedCacheName(sib) && (await fileExists(sib))) {
await removeQuiet(sib);
tempRemoved++;
}
}
// 已封装半成品识别：上次在校验/封装时被杀，产物可能已写完但索引
// 没登记，也可能只写一半。产物结构+时长都对原文件才登记完整；
// 时长明显不足或结构坏的删产物，任务恢复待续传/重新缓存。
for (const record of table.tasks) {
if (record.phase !== "remuxing" && record.phase !== "verifying" &&
record.phase !== "done") continue;
const entries = index.filter((e) => baseCacheKey(e.key) === record.baseKey);
if (entries.some((e) => e.complete &&
!isSuspectCompleteCacheEntry(e, record.duration))) continue;
const cacheDir = cacheDirPathSync();
const products: string[] = [];
for (const e of entries)
for (const sib of cacheSiblingPaths(e.path || ""))
if (/\.remux\.mp4$/i.test(sib) && products.indexOf(sib) < 0)
products.push(sib);
if (record.path && /\.remux\.mp4$/i.test(record.path) &&
products.indexOf(record.path) < 0) products.push(record.path);
for (const product of products) {
if (product.indexOf(cacheDir + "/") !== 0 ||
isProtectedCacheName(product) || !(await fileExists(product))) continue;
const size = await pikpakActualFileSize(product);
const verdict = await verifyPikPakCacheFile(product, "cache.mp4",
size, record.duration || 0);
const short = durationTruncated(verdict.duration, record.duration);
if (!verdict.ok || short) {
await removeQuiet(product);
await removeQuiet(product + ".samples.tmp");
tempRemoved++;
diag("PikPak 对账清理已封装半成品：产物 " + size + " 字节，时长 " +
Math.round(verdict.duration || 0) + "/" +
Math.round(record.duration || 0) + " 秒，任务恢复待续传。");
continue;
}
if (record.duration > 0 && record.chain === "transcoded") {
const height = Number(String(record.chainLabel || "")
.replace(/[^0-9]/g, "")) || 0;
const chainId = height > 0 ? "t" + height + "p" : "transcoded";
index = upsertPikPakCacheEntry(index, {
key: record.baseKey + "#" + chainId, path: product,
name: record.name, size, expected: record.total || 0,
complete: true, at: Date.now(), shareId: record.shareId,
fileId: record.fileId, parentId: record.parentId,
passCode: record.passCode, chain: chainId,
duration: record.duration, container: "ts-remux3",
thumb: record.thumb, cover: "",
});
savePikPakCacheIndex(index);
// 产物已验完整，冗余 TS 源一并清掉，不占双份空间。
for (const sib of cacheSiblingPaths(product))
if (sib !== product && sib.indexOf(cacheDir + "/") === 0 &&
!isProtectedCacheName(sib) &&
!/(\.samples\.tmp|\.seekfix\.mp4|\.cover\.jpg)$/i.test(sib))
await removeQuiet(sib);
diag("PikPak 对账认领已封装完整产物：" + size + " 字节，时长 " +
Math.round(verdict.duration || 0) + " 秒。");
}
}
}
const plan = planCacheTaskReconcile(table.tasks, index, diskSizes);
// 假完整条目（封装半成品）清索引+整组文件，任务已恢复待重新缓存，
// 不能一边显示已缓存一边又待续传。
const suspectBaseKeys = plan.filter((a) => a.suspectComplete)
.map((a) => a.record.baseKey);
if (suspectBaseKeys.length) {
const hit = index.filter((e) => e.complete &&
suspectBaseKeys.indexOf(baseCacheKey(e.key)) >= 0);
const keep = index.filter((e) => hit.indexOf(e) < 0);
savePikPakCacheIndex(keep);
await removeCacheEntryFiles(hit, keep, true);
diag("PikPak 对账清除假完整缓存 " + String(hit.length) +
" 条，相关任务待重新缓存。");
}
const dropped = plan.filter((a) => a.action === "drop-complete").length;
const paused = plan.filter((a) => a.action === "restore-paused").length;
diag("PikPak 缓存任务对账：" + String(plan.length) + " 个任务，" +
String(dropped) + " 个已有完整缓存丢弃、" + String(paused) +
" 个中断恢复为待续传，清理临时文件 " + String(tempRemoved) + " 个。");
return plan;
}
