// PikPak 功能区离线校验：纯 JS 签名、分享解析、收藏、缓存完整性探针、
// 匿名客户端（注入假 fetch，不联网）。
// 用法：node tests/check_pikpak.mjs
import {md5Hex} from '../pikpak_cache.ts'
import {parseShareText, captchaSign, classifyFile, normalizeFile,
  pickPlaybackCandidates, PikPakShareClient, shareStatusError, codecKnownPlayable, parseDuration, formatDuration, durationOf, thumbOf} from '../pikpak_cache.ts'
import {sanitizePikPakFav, sanitizePikPakFavList, togglePikPakFavorite,
  groupPikPakFavorites, pikpakFavKey, pikpakFavShareUrl} from '../pikpak_cache.ts'
import {createPikPakTaskQueue} from '../pikpak_cache.ts'
import {readFileSync, writeFileSync, unlinkSync} from 'node:fs'
// shipped TS 相对导入无扩展名，Node 测试临时改写扩展名后动态导入
const hostSrc = readFileSync(new URL('../pikpak_host.ts', import.meta.url), 'utf8')
const segSrc = hostSrc.split('// __SEGMENT_BEGIN__')[1].split('// __SEGMENT_END__')[0]
writeFileSync(new URL('../.pikpak_segment_test_tmp.ts', import.meta.url),
  'import { parseContentRange } from "./pikpak_cache.ts"\n' + segSrc)
const {planSegments, segmentRangeHeader, downloadSegmented, isDownloadStalled} =
  await import('../.pikpak_segment_test_tmp.ts')
unlinkSync(new URL('../.pikpak_segment_test_tmp.ts', import.meta.url))
import {verifyDownloadedSize, verifyCacheBytes, probeMp4, progressFraction,
  sanitizePikPakCacheIndex, upsertPikPakCacheEntry, parseContentRange,
  resumeOffsetFor, plan416Recovery, chainIdFor, baseCacheKey, probeHead, headHex, isErrorPageHead,
  migrateLegacyCacheIndex, inspectMp4, judgeMp4, mp4CodecPlayable,
  cacheDeletePartition, cacheOtherChainPartition, cacheSiblingPaths,
  isCacheOwnedFileName, planOrphanCacheFiles} from '../pikpak_cache.ts'

const checks = []
const check = (name, fn) => {
  try { fn(); checks.push([name, true, '']) }
  catch (e) { checks.push([name, false, e.message]) }
}
const checkAsync = async (name, fn) => {
  try { await fn(); checks.push([name, true, '']) }
  catch (e) { checks.push([name, false, e.message]) }
}
const eq = (actual, expected, label) => {
  if (actual !== expected) throw new Error(`${label}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}
const must = (ok, msg) => { if (!ok) throw new Error(msg) }

check('纯 JS MD5 标准向量', () => {
  eq(md5Hex(''), 'd41d8cd98f00b204e9800998ecf8427e', '空串')
  eq(md5Hex('abc'), '900150983cd24fb0d6963f7d28e17f72', 'abc')
  eq(md5Hex('The quick brown fox jumps over the lazy dog'),
    '9e107d9d372bb6826bd81d3542a419d6', 'fox')
  eq(md5Hex('a'.repeat(1000)), 'cabe45dcc9ae5b66ba86600cca6b8ba8', '长输入跨块')
  eq(md5Hex('中文签名'), md5Hex('中文签名'), 'UTF-8 稳定')
  must(/^[0-9a-f]{32}$/.test(md5Hex('中文签名')), 'UTF-8 输出形态')
})

check('captcha_sign 链形态', () => {
  const sign = captchaSign(md5Hex, '0123456789abcdef0123456789abcdef', '1700000000000')
  must(/^1\.[0-9a-f]{32}$/.test(sign), '签名形态 1.+md5')
  eq(sign, captchaSign(md5Hex, '0123456789abcdef0123456789abcdef', '1700000000000'), '同参同签')
})

check('分享文本解析：链接/提取码/父目录', () => {
  const a = parseShareText('看看这个 https://mypikpak.com/s/AbC123 提取码: x9y8 好看')
  eq(a.shareId, 'AbC123', 'shareId')
  eq(a.passCode, 'x9y8', '文案提取码')
  const b = parseShareText('https://mypikpak.com/s/AbC123/Folder9?pwd=zz42')
  eq(b.parentId, 'Folder9', 'parentId')
  eq(b.passCode, 'zz42', 'pwd 参数')
  eq(parseShareText('没有链接的文本'), null, '无链接返回 null')
  eq(parseShareText('https://example.com/s/AbC123'), null, '非 PikPak 域名不认')
})

check('文件分类与归一化', () => {
  eq(classifyFile({kind: 'drive#folder', name: '剧集'}), 'folder', '文件夹')
  eq(classifyFile({name: '第1集.mkv', mime_type: ''}), 'video', '扩展名判视频')
  eq(classifyFile({name: '说明.txt'}), 'other', '其他')
  const f = normalizeFile({id: 'f1', name: 'a.mp4', size: '1024', mime_type: 'video/mp4',
    thumbnail_link: 'https://example.com/t.jpg', duration: 90})
  eq(f.size, 1024, '大小转数字')
  eq(f.thumb, 'https://example.com/t.jpg', '缩略图')
  eq(f.duration, 90, '时长')
})

check('直链挑选不冒充原画', () => {
  const info = {medias: [
    {media_name: 'origin', link: {url: 'https://example.com/o.mkv'}},
    {media_name: '720p', link: {url: 'https://example.com/t.mp4'}},
  ]}
  const cands = pickPlaybackCandidates(info, normalizeFile({id: 'f', name: 'a.mkv', size: '10'}))
  must(cands.some(c => c.quality === 'transcoded' && c.avSupported), '转码候选可播')
  const origin = cands.find(c => c.quality === 'origin')
  eq(origin.avSupported, false, 'mkv 原画标不可播')
})

check('share_status 人话错误', () => {
  eq(shareStatusError('OK'), null, 'OK 无错')
  eq(shareStatusError('PASS_CODE_ERROR').kind, 'passcode-error', '提取码错')
  eq(shareStatusError('EXPIRED').kind, 'expired', '过期')
})

check('收藏清洗：只存定位不存直链', () => {
  const item = sanitizePikPakFav({type: 'video', title: '第1集', shareId: 'S1',
    fileId: 'F1', parentId: 'P1', passCode: 'ab12', size: 100,
    web_content_link: 'https://example.com/expire.mp4', medias: [{link: {url: 'x'}}]})
  must(item, '合法视频收藏')
  eq(item.key, 'video:S1/F1', 'key')
  must(!('web_content_link' in item) && !('medias' in item), '直链字段被剥掉')
  eq(sanitizePikPakFav({type: 'magnet', shareId: 'S1'}), null, '磁链类型不收')
  eq(sanitizePikPakFav({type: 'video', shareId: 'S1'}), null, '缺 fileId 不收')
  const list = sanitizePikPakFavList([item, item, {type: 'share', shareId: 'S2', title: '链接'}])
  eq(list.length, 2, '去重')
  const groups = groupPikPakFavorites(list)
  eq(groups.video.length, 1, '视频组')
  eq(groups.share.length, 1, '链接组')
  const toggled = togglePikPakFavorite(list, item)
  eq(toggled.added, false, '再点取消')
  eq(pikpakFavKey({type: 'share', shareId: 'S', parentId: 'P'}), 'share:S/P', '链接 key')
  eq(sanitizePikPakFav({type: 'share', shareId: 'S3', title: '合集', thumb: 'https://example.com/c.jpg'}).thumb, 'https://example.com/c.jpg', '链接收藏保留封面')
})

function mp4Bytes(withMoov) {
  const box = (type, payloadLen) => {
    const size = 8 + payloadLen
    const b = new Uint8Array(size)
    b[0] = (size >>> 24) & 255; b[1] = (size >>> 16) & 255
    b[2] = (size >>> 8) & 255; b[3] = size & 255
    for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i)
    return b
  }
  const parts = [box('ftyp', 8), box('mdat', 100)]
  if (withMoov) parts.push(box('moov', 16))
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) { out.set(p, off); off += p.length }
  return out
}
const readAtOf = (bytes) => (offset, length) =>
  offset < bytes.length ? bytes.slice(offset, offset + length) : null

function detailedMp4({duration = 600, videoCodec = 'avc1', audio = true} = {}) {
  const enc = new TextEncoder()
  const u32 = (n) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
  const cat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of parts) { out.set(p, o); o += p.length } return out }
  const box = (type, payload) => cat(u32(8 + payload.length), enc.encode(type), payload)
  const durBox = (type, sec) => box(type, cat(u32(0), u32(0), u32(0), u32(1000), u32(sec * 1000), new Uint8Array(80)))
  const trak = (handler, codec) => box('trak', box('mdia', cat(
    durBox('mdhd', duration),
    box('hdlr', cat(u32(0), u32(0), enc.encode(handler), new Uint8Array(12))),
    box('minf', box('stbl', box('stsd', cat(u32(0), u32(1), u32(16), enc.encode(codec), new Uint8Array(8))))))))
  const tracks = [trak('vide', videoCodec)]
  if (audio) tracks.push(trak('soun', 'mp4a'))
  return cat(box('ftyp', cat(enc.encode('isom'), u32(512), enc.encode('isomiso2'))),
    box('mdat', new Uint8Array(64)), box('moov', cat(durBox('mvhd', duration), ...tracks)))
}
check('MP4 结构探针：时长/轨道/编码/预览截断', () => {
  const full = detailedMp4({duration: 600, videoCodec: 'avc1'})
  const info = inspectMp4(readAtOf(full), full.length)
  eq(info.duration, 600, 'mvhd 时长')
  eq(info.codecs.join('/'), 'avc1/mp4a', '轨道编码')
  eq(info.tracks.map(t => t.handler).join('/'), 'vide/soun', '轨道类型')
  eq(verifyCacheBytes({fileName: 'a.mp4', expectedSize: full.length, actualSize: full.length,
    readAt: readAtOf(full), expectedDuration: 600}).ok, true, '真转码时长完整通过')
  const preview = detailedMp4({duration: 60, videoCodec: 'avc1'})
  const pv = verifyCacheBytes({fileName: 'a.mp4', expectedSize: preview.length,
    actualSize: preview.length, readAt: readAtOf(preview), expectedDuration: 600})
  eq(pv.ok, false, '预览截断不登记完整')
  eq(pv.preview, true, '标 preview 换链')
  const hev = detailedMp4({duration: 600, videoCodec: 'hev1'})
  eq(verifyCacheBytes({fileName: 'a.mp4', expectedSize: hev.length, actualSize: hev.length,
    readAt: readAtOf(hev), expectedDuration: 600}).ok, true, 'hev1 可播')
  const av1 = detailedMp4({duration: 600, videoCodec: 'av01'})
  const av = verifyCacheBytes({fileName: 'a.mp4', expectedSize: av1.length, actualSize: av1.length,
    readAt: readAtOf(av1), expectedDuration: 600})
  eq(av.codecUnsupported, true, 'av01 编码不支持标换链')
  eq(mp4CodecPlayable('avc1'), true, 'avc1 已知可播')
  eq(mp4CodecPlayable('xxxx'), null, '未知编码不武断')
  eq(judgeMp4({duration: 600, codecs: ['mp4a'], tracks: [{handler: 'soun', codec: 'mp4a', duration: 600}]}, 600).codecUnsupported,
    true, '无视频轨道判不可播')
  const cands = pickPlaybackCandidates({medias: [
    {media_name: 'origin', is_origin: true, link: {url: 'https://example.com/o.mp4'}},
    {media_name: '1080p', video: {height: 1080, video_codec: 'av01'}, link: {url: 'https://example.com/a.mp4'}},
    {media_name: '720p', video: {height: 720, video_codec: 'h264'}, link: {url: 'https://example.com/h.mp4'}},
    {media_name: '852p', video: {height: 852}, link: {url: 'https://example.com/u.mp4'}},
  ]}, normalizeFile({id: 'f', name: 'a.mp4', size: '10', duration: 600}))
  eq(cands[0].codec, 'h264', '优先已知可播编码转码档')
  eq(cands[0].codecPlayable, true, 'h264 标可播')
  eq(cands.find(c => c.codec === 'av01').avSupported, false, 'av01 候选标不可播')
  eq(codecKnownPlayable('hevc'), true, 'hevc 元数据可播')
  const viewSrc = readFileSync(new URL('../pikpak_view.tsx', import.meta.url), 'utf8')
  must(viewSrc.includes('player.onError'), '播放失败 diag 记录播放器错误')
  must(viewSrc.includes('expectedDuration: file.duration'), '缓存校验带原时长')
  must(viewSrc.includes('(e as any).preview'), '预览截断触发换链')
  must(hostSrc.includes('judgeMp4'), 'Python 校验路径同口径判定')
})

check('缓存完整性：大小+探针双门槛', () => {
  eq(verifyDownloadedSize(100, 57).ok, false, '截断判不完整')
  eq(verifyDownloadedSize(100, 100).ok, true, '大小一致')
  const full = detailedMp4({duration: 600, videoCodec: 'avc1'})
  eq(verifyCacheBytes({fileName: 'a.mp4', expectedSize: full.length,
    actualSize: full.length, readAt: readAtOf(full)}).ok, true, '完整 MP4 通过')
  const trunc = mp4Bytes(false)
  const v = verifyCacheBytes({fileName: 'a.mp4', expectedSize: trunc.length,
    actualSize: trunc.length, readAt: readAtOf(trunc)})
  eq(v.ok, false, '缺 moov 判不完整')
  must(/moov/.test(v.reason), '原因点名 moov')
  const unk = probeMp4(readAtOf(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), 8)
  eq(unk.ok, false, '结构未知不登记完整')
  must(/结构未知/.test(unk.reason), '结构未知原因')
  eq(probeMp4(readAtOf(new TextEncoder().encode('<html>err</html>')), 15).ok, false,
    'HTML 错误页判失败')
  const tailMoov = detailedMp4({duration: 600, videoCodec: 'hev1'})
  const ti = inspectMp4(readAtOf(tailMoov), tailMoov.length)
  eq(ti.duration, 600, 'moov 在尾时长解析')
  eq(ti.codecs.join('/'), 'hev1/mp4a', 'moov 在尾轨道编码')
  const broken = new Uint8Array(tailMoov)
  broken[24] = 0xff; broken[25] = 0xff; broken[26] = 0xff; broken[27] = 0xff
  const bi = inspectMp4(readAtOf(broken), broken.length)
  eq(bi.hasMoov, false, '顶层走查中断不假报 moov')
  const mkv = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0])
  eq(verifyCacheBytes({fileName: 'a.mkv', expectedSize: 8, actualSize: 8,
    readAt: readAtOf(mkv)}).ok, true, 'mkv 魔数通过')
  eq(verifyCacheBytes({fileName: 'a.mkv', expectedSize: 8, actualSize: 8,
    readAt: readAtOf(new Uint8Array(8))}).ok, false, 'mkv 魔数不符判失败')
})

check('缓存索引与进度口径', () => {
  const list = sanitizePikPakCacheIndex([
    {key: 'S/F', path: '/tmp/a.mp4', name: 'a.mp4', size: 57, expected: 100, complete: false, at: 1},
    {key: 'S/F', path: '/tmp/b.mp4'},
    {key: '', path: '/tmp/c.mp4'},
  ])
  eq(list.length, 1, '索引去重清洗')
  eq(list[0].complete, false, '未完成标记保留')
  const next = upsertPikPakCacheEntry(list, {...list[0], size: 100, complete: true})
  eq(next[0].complete, true, '登记完整')
  eq(progressFraction(57, 100, 1), 0.57, '百分比认字节不认宿主 fraction')
  const withResume = sanitizePikPakCacheIndex([
    {key: 'S/F', path: '/tmp/a.mp4', name: 'a.mp4', size: 57, expected: 100,
     complete: false, at: 1, shareId: 'S', fileId: 'F', parentId: 'P', passCode: 'ab12',
     thumb: 'https://example.com/t.jpg'}])
  eq(withResume[0].passCode, 'ab12', '续传定位保留提取码')
  eq(withResume[0].parentId, 'P', '续传定位保留父目录')
  eq(withResume[0].thumb, 'https://example.com/t.jpg', '缓存条目保留缩略图')
  eq(sanitizePikPakCacheIndex([{key: 'S/G', path: '/tmp/g.mp4', thumb: 'javascript:x'}])[0].thumb, '', '非 http 缩略图清洗')
})

await checkAsync('匿名客户端：captcha->打开->列表->直链（假 fetch）', async () => {
  const calls = []
  const fetchFn = async (url, init) => {
    calls.push(url)
    let data
    if (url.includes('/v1/shield/captcha/init')) data = {captcha_token: 'ct1'}
    else if (url.includes('/drive/v1/share/detail'))
      data = {share_status: 'OK', pass_code_token: 'pct1', files: [
        {id: 'd1', name: '剧集', kind: 'drive#folder'},
        {id: 'v1', name: '第1集.mp4', size: '2048', mime_type: 'video/mp4', duration: 60},
      ]}
    else if (url.includes('/drive/v1/share/file_info'))
      data = {file_info: {web_content_link: 'https://example.com/v1.mp4', medias: []}}
    else if (url.includes('/drive/v1/share?'))
      data = {share_status: 'OK', pass_code_token: 'pct1'}
    else data = {}
    return {status: 200, text: async () => JSON.stringify(data)}
  }
  const client = new PikPakShareClient({fetchFn, md5Hex, deviceId: 'a'.repeat(32)})
  await client.openShare({shareId: 'S1', parentId: '', passCode: 'ab12', url: ''})
  eq(client.passCodeToken, 'pct1', '提取码换 token')
  const page = await client.listFolder('')
  eq(page.files.length, 2, '列表两项')
  eq(page.files[0].kind, 'folder', '文件夹在前')
  const cands = await client.playbackCandidates(page.files[1])
  eq(cands[0].quality, 'origin', '原画候选')
  eq(cands[0].avSupported, true, 'mp4 可播')
  must(calls.some(u => u.includes('captcha/init')), '走了 captcha 签名')
})

check('收藏链接还原：含提取码可复制', () => {
  eq(pikpakFavShareUrl({shareId: 'S1', parentId: 'P1', passCode: 'ab12', url: ''}),
    'https://mypikpak.com/s/S1/P1?pwd=ab12', '按定位重建并附提取码')
  eq(pikpakFavShareUrl({shareId: 'S1', passCode: 'ab12',
    url: 'https://mypikpak.com/s/S1?pwd=ab12'}),
    'https://mypikpak.com/s/S1?pwd=ab12', '已有 pwd 不重复附')
  eq(pikpakFavShareUrl({shareId: 'S1', url: 'https://example.com/x'}),
    'https://mypikpak.com/s/S1', '坏 url 重建')
  eq(pikpakFavShareUrl({shareId: ''}), '', '无 shareId 返回空')
})

await checkAsync('缓存队列：排队/并行上限/去重/取消', async () => {
  const gates = {}
  const started = []
  let peak = 0, running = 0
  const q = createPikPakTaskQueue({maxParallel: 2, onChange: () => {},
    run: async (task) => {
      started.push(task.id); running++; peak = Math.max(peak, running)
      await new Promise((res) => { gates[task.id] = res })
      running--
      if (task.token.cancelled) throw new Error('已取消缓存。')
    }})
  eq(q.enqueue('a', {}), true, 'a 入队')
  eq(q.enqueue('b', {}), true, 'b 入队')
  eq(q.enqueue('c', {}), true, 'c 入队')
  eq(q.enqueue('a', {}), false, '同任务去重')
  eq(started.join(','), 'a,b', '并行上限 2，c 排队')
  eq(q.cancel('c'), true, '取消排队任务')
  gates.a(); await new Promise((r) => setTimeout(r, 0))
  eq(started.join(','), 'a,b', 'c 已取消不启动')
  eq(q.list().find((t) => t.id === 'a').status, 'done', 'a 完成')
  eq(q.cancel('b'), true, '取消运行任务')
  gates.b(); await new Promise((r) => setTimeout(r, 0))
  eq(q.list().find((t) => t.id === 'b').status, 'cancelled', 'b 取消生效')
  eq(peak, 2, '峰值并行 2')
  eq(q.enqueue('b', {}), true, '取消后可重试入队')
  gates.b(); await new Promise((r) => setTimeout(r, 0))
  eq(q.list().find((t) => t.id === 'b').status, 'done', '重试完成')
  q.clearFinished()
  eq(q.list().length, 0, '清掉已结束任务')
})

check('Range 续传与 416 自愈判定', () => {
  const cr = parseContentRange('bytes 310653483-507629458/507629459')
  eq(cr.start, 310653483, 'Content-Range 起点')
  eq(cr.total, 507629459, 'Content-Range 总大小')
  eq(parseContentRange('bytes */310653483').total, 310653483, '416 总大小')
  eq(parseContentRange(''), null, '无头返回 null')
  eq(resumeOffsetFor(310653483, 507629459), 310653483, '偏移认实际落盘')
  eq(resumeOffsetFor(507629459, 507629459), -1, '已达预期先校验不发 Range')
  eq(resumeOffsetFor(600000000, 507629459), -1, '超预期先校验')
  eq(resumeOffsetFor(100, 0), 100, '预期未知按实际续传')
  eq(plan416Recovery(310653483, 310653483), 'verify', '本地已达服务端总大小走校验')
  eq(plan416Recovery(100, 500), 'retry-actual-offset', '本地小于总大小刷新重试')
  eq(plan416Recovery(100, 0), 'restart', '总大小未知整段重下')
})

check('分段计划与停滞判定', () => {
  const segs = planSegments(310653483, 507629459, 8 * 1024 * 1024)
  eq(segs[0].start, 310653483, '首段从停滞点起')
  eq(segs[segs.length - 1].end, 507629458, '末段闭区间到总大小-1')
  eq(segmentRangeHeader(segs[0]), 'bytes=310653483-' + segs[0].end, 'Range 头形态')
  eq(planSegments(0, 100, 256).length, 1, '小文件一段')
  eq(isDownloadStalled(100, 100, 0, 60000, 60000), true, '60 秒无增长判停滞')
  eq(isDownloadStalled(100, 101, 0, 60000, 60000), false, '有增长不判停滞')
})

await checkAsync('分段下载：单链上限下小段成功+段失败刷新直链（假 fetch）', async () => {
  const total = 1000
  const source = new Uint8Array(total)
  for (let i = 0; i < total; i++) source[i] = i % 251
  const CAP = 600 // 模拟单链上限：大 Range/开区间最多给到 600 字节
  let refreshes = 0
  let failOnce = true
  const chunks = []
  let stored = 600 // 已有半截停在上限点
  chunks.push(source.slice(0, stored))
  const fetchFn = async (url, init) => {
    const range = init.headers.Range || ''
    const m = /bytes=(\d+)-(\d*)/.exec(range)
    const start = Number(m[1]); const end = m[2] === '' ? total - 1 : Number(m[2])
    const bounded = m[2] !== '' && end - start + 1 <= 256
    if (!bounded && start >= CAP)
      return {status: 416, headers: {get: (n) => n === 'content-range' ? 'bytes */' + total : null}}
    if (bounded && start === 600 && failOnce) { // 首段先 403，刷新直链后成功
      failOnce = false
      return {status: 403, headers: {get: () => null}}
    }
    const serveEnd = bounded ? end : Math.min(end, CAP - 1)
    const body = source.slice(start, serveEnd + 1)
    return {status: 206,
      headers: {get: (n) => n === 'content-range' ? `bytes ${start}-${serveEnd}/${total}` : null},
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length)}
  }
  const done = await downloadSegmented({
    url: 'https://example.com/v1', total, start: stored, segmentSize: 256,
    fetchFn,
    append: async (bytes) => { chunks.push(bytes.slice()); stored += bytes.length },
    actualSize: async () => stored,
    refreshUrl: async () => { refreshes++; return 'https://example.com/v' + (refreshes + 1) },
  })
  eq(done, total, '分段补齐到总大小')
  eq(refreshes, 1, '段 403 后刷新直链一次')
  const joined = new Uint8Array(total)
  let off = 0
  for (const c of chunks) { joined.set(c, off); off += c.length }
  must(joined.every((b, i) => b === source[i]), '拼接字节与源一致')
})

await checkAsync('分段下载：同字节反复被拒判单链限额（假 fetch）', async () => {
  const total = 1000
  let stored = 600
  let refreshes = 0
  const fetchFn = async (url, init) => {
    const m = /bytes=(\d+)-/.exec(init.headers.Range || '')
    if (Number(m[1]) >= 600)
      return {status: 416, headers: {get: (n) => n === 'content-range' ? 'bytes */' + total : null}}
    return {status: 206, headers: {get: () => null}, arrayBuffer: async () => new ArrayBuffer(0)}
  }
  let caught = null
  try {
    await downloadSegmented({
      url: 'https://example.com/v1', total, start: stored, segmentSize: 256,
      fetchFn,
      append: async (bytes) => { stored += bytes.length },
      actualSize: async () => stored,
      refreshUrl: async () => { refreshes++; return 'https://example.com/fresh' },
    })
  } catch (e) { caught = e }
  must(caught && caught.singleLinkLimit === true, '抛 singleLinkLimit')
  eq(caught.stallByte, 600, '停滞点为上限字节')
  must(refreshes >= 1, '判定前刷新过直链重试')
})


check('缓存默认转码链 + 编译防回归', () => {
  const list = sanitizePikPakCacheIndex([
    {key: 's/f', path: '/x.mp4', name: 'x.mp4', size: 1, expected: 1, complete: true, chain: 'transcoded'},
  ])
  eq(list[0].chain, 'transcoded', 'chain 字段保留')
  const viewSrc = readFileSync(new URL('../pikpak_view.tsx', import.meta.url), 'utf8')
  must(viewSrc.includes('pickFrom(candidates, true)'), '缓存默认先选转码链')
  must(!viewSrc.includes('probePikPakRangeBeforeLimit') && !hostSrc.includes('probePikPakRangeBeforeLimit'),
    '限额探针已删除（瘦身）')
  // 编译失败防回归（2026-12-26 对比 1.0.5 基线）：不是总大小问题，
  // 而是压缩/去缩进产生的超长单行与基线没有的新构造。禁止再删注释瘦身。
  const rootFiles = ['index.tsx','bridge.ts','cms.ts',
    'share.ts',
    'pikpak_cache.ts','pikpak_host.ts',
    'pikpak_view.tsx','music.ts','music_view.tsx']
  // 编译二分（2026-12-26）：小文件合并后根目录 TS 20→9 个（keepalive_asset/cmsrun/live/keepalive/pikpak 已合并）；
  // 禁止临时文件混入包、禁止 import 出现在文件中间（index 曾在 139 行）。
  for (const f of rootFiles) {
    const src = readFileSync(new URL('../' + f, import.meta.url), 'utf8')
    const maxLine = Math.max(...src.split('\n').map((l) => l.length))
    must(maxLine < 1000, f + ' 存在超长行 ' + maxLine + '（压缩单行会触发编译失败）')
    must(!/^\s*interface\s/m.test(src), f + ' 不得用 interface（基线无此构造）')
    must(!/\bReact\./.test(src), f + ' 不得残留 React. 引用')
    must(!src.includes('matchAll') && !src.includes('??=') && !src.includes('||=') && !src.includes('&&='), f + ' 不得用 matchAll/逻辑赋值等基线外新构造')
    if (f.startsWith('pikpak'))
      must(!/catch \(\w+:/.test(src), f + ' 不得用 catch 类型标注')
    // 重复 import 同一模块曾是结构差异之一（index share×3/scripting×2）：禁止回归
    const mods = [...src.matchAll(/^import \{[^}]*\} from ['"]([^'"]+)['"]/gm)].map((m) => m[1])
    must(new Set(mods).size === mods.length, f + ' 存在重复 import 模块')
  }
})

check('链标识隔离 + 首字节探针 + 旧索引迁移', () => {
  eq(chainIdFor('origin', 1080), 'origin', '原画链标识')
  eq(chainIdFor('transcoded', 852), 't852p', '转码 852p 链标识')
  eq(chainIdFor('transcoded', 1280), 't1280p', '转码 1280p 链标识')
  must(chainIdFor('transcoded', 852) !== chainIdFor('transcoded', 1280), '不同档位不同 key')
  eq(baseCacheKey('S/F#t852p'), 'S/F', '剥链后缀')
  const ftyp = mp4Bytes(true)
  eq(probeHead('a.mp4', ftyp.slice(0, 16)).ok, true, 'ftyp 头通过')
  const zero = probeHead('a.mp4', new Uint8Array(64))
  eq(zero.ok, false, '全零头判坏')
  eq(zero.badHead, true, '全零头标 badHead')
  eq(probeHead('a.mp4', new TextEncoder().encode('<html>error page....')).badHead, true,
    '错误页头判坏')
  const styp = ftyp.slice(); styp[4] = 115 // ftyp -> styp
  eq(probeHead('a.mp4', styp.slice(0, 16)).ok, true, 'styp 头通过')
  for (const t of ['moof', 'sidx', 'free', 'skip', 'wide']) {
    const h = ftyp.slice(); for (let i = 0; i < 4; i++) h[4 + i] = t.charCodeAt(i)
    eq(probeHead('a.mp4', h.slice(0, 16)).ok, true, t + ' 头通过')
  }
  const ts = new Uint8Array(188); ts[0] = 0x47; ts[188 - 1] = 0x47
  eq(probeHead('a.mp4', ts).ok, true, 'TS 同步字节头通过（转码伪装 mp4）')
  const unknown = new Uint8Array([0x00,0x00,0x00,0x18,0x6d,0x70,0x34,0x76,1,2,3,4,5,6,7,8])
  const uv = probeHead('a.mp4', unknown)
  eq(uv.ok, true, '未知二进制头放行不拒链')
  must(!uv.badHead && uv.reason.includes(headHex(unknown)), '未知头 reason 带 hex 证据')
  eq(headHex(unknown).length, 32, 'headHex 取首 16 字节')
  eq(probeHead('a.mp4', new TextEncoder().encode('{"error":"denied"}....')).badHead, true, 'JSON 错误页判坏')
  eq(isErrorPageHead(new TextEncoder().encode('  <!DOCTYPE html>')), true, 'DOCTYPE 判错误页')
  eq(isErrorPageHead(unknown), false, '未知二进制非错误页')
  const unkFull = verifyCacheBytes({fileName: 'a.mp4', expectedSize: 64, actualSize: 64,
    readAt: readAtOf((() => { const b = new Uint8Array(64); b.set(unknown); return b })())})
  eq(unkFull.ok, false, '大小达标但结构未知不登记完整')
  eq(unkFull.ok, false, '未知头不登记完整')
  for (const f of ['pikpak_cache.ts','pikpak_host.ts','bridge.ts']) {
    const src = readFileSync(new URL('../' + f, import.meta.url), 'utf8')
    must(!/structureUnknown|tailHex|8388608/.test(src), f + ' 无早期探针构造（编译失败嫌疑）')
  }
  const bad = verifyCacheBytes({fileName: 'a.mp4', expectedSize: 64, actualSize: 64,
    readAt: readAtOf(new Uint8Array(64))})
  eq(bad.badHead, true, '大小达标但全零头标污染')
  const noMoov = verifyCacheBytes({fileName: 'a.mp4', expectedSize: mp4Bytes(false).length,
    actualSize: mp4Bytes(false).length, readAt: readAtOf(mp4Bytes(false))})
  must(!noMoov.badHead, '缺 moov 不算坏头（可续传）')
  const mig = migrateLegacyCacheIndex(sanitizePikPakCacheIndex([
    {key: 'S/F1', path: '/a.mp4', size: 310, expected: 507, complete: false, chain: 'origin'},
    {key: 'S/F2', path: '/b.mp4', size: 310, expected: 0, complete: false, chain: 'transcoded'},
    {key: 'S/F3', path: '/c.mp4', size: 10, expected: 0, complete: false, chain: ''},
    {key: 'S/F4', path: '/d.mp4', size: 43, expected: 43, complete: true, chain: 'transcoded'},
    {key: 'S/F5#t852p', path: '/e.mp4', size: 1, expected: 43, complete: false, chain: 't852p'},
    {key: 'S/F6', path: '/f.mp4', size: 9, expected: 9, complete: true, chain: ''},
  ]))
  eq(mig.list.map((e) => e.key).join(','), 'S/F1#origin,S/F4#transcoded,S/F5#t852p,S/F6#legacy',
    '旧条目迁移：原画半截/完整保留并补链标识')
  eq(mig.dropped.map((e) => e.path).join(','), '/b.mp4,/c.mp4',
    '旧转码/未知半截失效删除（防拼接污染）')
  const viewSrc2 = readFileSync(new URL('../pikpak_view.tsx', import.meta.url), 'utf8')
  must(viewSrc2.includes('pikpakCacheKey(ref.shareId, file.id, chainId)'), '缓存 key 含链标识')
  must(viewSrc2.includes('peekPikPakCacheAny'), '视频行按任意链查缓存状态')
  must(viewSrc2.includes('void deleteCacheEntry(entry.key)') && viewSrc2.includes('await removePikPakCacheEntry(base)'), '删除缓存走统一入口并刷新行状态')
  must(hostSrc.includes('probeRemoteHead'), '下载前预检文件头与总大小')
  must(hostSrc.includes('localHeadBad'), '续传前校验本地半截文件头')
})

await checkAsync('分段下载：首字节坏头立即停，不重试拼接', async () => {
  let refreshes = 0
  let caught = null
  try {
    await downloadSegmented({
      url: 'https://example.com/v', total: 100, start: 0, segmentSize: 256,
      fetchFn: async () => ({status: 206, headers: {get: () => null},
        arrayBuffer: async () => new ArrayBuffer(100)}),
      append: async () => {},
      actualSize: async () => 0,
      refreshUrl: async () => { refreshes++; return 'https://example.com/fresh' },
      headCheck: () => { const e = new Error('bad head'); e.badHead = true; throw e },
    })
  } catch (e) { caught = e }
  must(caught && caught.badHead === true, '坏头原样抛出')
  eq(refreshes, 0, '坏头不刷新重试')
})

check('MPEG-TS 容器识别：登记完整不重下，remux 接线', () => {
  const ts = new Uint8Array(188 * 4)
  ts[0] = 0x47; ts[188] = 0x47; ts[376] = 0x47
  const v = verifyCacheBytes({fileName: 'a.mp4', expectedSize: ts.length, actualSize: ts.length,
    readAt: (o, l) => ts.slice(o, o + l)})
  eq(v.ok, true, 'TS 下满判完整')
  eq(v.container, 'ts', 'TS 容器标识')
  const entry = sanitizePikPakCacheIndex([{key: 'k#t852p', path: '/x.mp4', name: 'a.mp4',
    size: 10, expected: 12, complete: true, at: 1, container: 'ts-remux'}])[0]
  eq(entry.container, 'ts-remux', '条目保留 container')
  must(hostSrc.includes('remuxTsIfNeeded'), 'host 接 remux')
  must(hostSrc.includes('ts-remux'), 'remux 条目口径')
  const runtime = readFileSync(new URL('../runtime.py', import.meta.url), 'utf8')
  must(runtime.includes('remux_ts_to_mp4') && runtime.includes('remuxTsCache'), 'runtime remux op')
  must(runtime.includes('_hevc_sps_info') && runtime.includes('track["width"], track["height"]'), 'HEVC 宽高写入视频轨')
  must(hostSrc.includes('videoFrames') && hostSrc.includes('audioDuration'), 'remux diag 完整性字段')
  must(!/structureUnknown|tailHex|8388608/.test(hostSrc), '不引入早期探针构造')
})

check('UI 阶段互斥与缓存静默/队列合并/时长显示', () => {
  const viewSrc = readFileSync(new URL('../pikpak_view.tsx', import.meta.url), 'utf8')
  must(viewSrc.includes('const inResult ='), '结果阶段判定')
  must(viewSrc.includes('props.section === "files"') && viewSrc.includes('props.section === "favs"') && viewSrc.includes('props.section === "cache"'), '网盘抽屉子 tab 文件/收藏/缓存过滤缺失')
  must(viewSrc.includes('if (!playing && currentRef && stack.length'), '结果页播放时隐藏跳播放器')
  must(!viewSrc.includes('title="缓存队列"'), '独立缓存队列区块删除')
  must(viewSrc.includes('缓存列表') && viewSrc.includes('title="缓存管理"'), '队列合并进缓存管理')
  must(viewSrc.includes('enqueueCache(ref: ShareRef, file: ShareFile, wantPlay = false)'), '缓存默认静默不设播放意图')
  must(!viewSrc.includes('title="打开"') && viewSrc.includes('void enterFolder(file)'), '文件夹整行点击打开，无单独打开按钮')
  must(!viewSrc.includes('续传缓存') && viewSrc.includes('enqueueCache(currentRef, file, !!(cached && cached.complete))'), '视频整行点击缓存，已缓存点击播放，无单独缓存/播放按钮')
  must(viewSrc.includes('cacheThumbH = 84') && viewSrc.includes('scaleToFill frame={{ width: props.w') && viewSrc.includes('clipShape') && !viewSrc.includes('scaleToFit') && !viewSrc.includes('THUMB_BG'), '预览图填满裁剪无边框与右侧三行等高')
  must(viewSrc.includes('"时长 " + formatDuration(file.duration)'), '视频行显示时长')
  eq(parseDuration({duration: 492}), 492, '秒时长')
  eq(parseDuration({duration: 492000}), 492, '毫秒时长换算')
  eq(parseDuration({medias: [{duration: 61}]}), 61, 'medias 时长兜底')
  eq(formatDuration(492), '8:12', '时长格式化')
  eq(durationOf({video_info: {duration: 125}}).source, 'video_info.duration', 'video_info 时长来源')
  eq(durationOf({medias: [{}, {video: {duration: '8:12'}}]}).seconds, 492, 'medias 嵌套字符串时长')
  eq(durationOf({file_info: {medias: [{duration: 61}]}}).source, 'medias[0].duration', 'file_info medias 时长')
  must(viewSrc.includes('"时长未知"'), '无时长占位标注')
  must(viewSrc.includes('fillDurations') && viewSrc.includes('PikPak 视频时长：'), '打开时补查时长并 diag 来源')
  must(viewSrc.includes('completeEntries') && viewSrc.includes('key={"c-" + entry.key}'), '缓存管理枚举完整缓存视频')
  must(viewSrc.includes('getCompletePikPakCache(entry.key'), '完整缓存行播放按钮')
  must(viewSrc.includes('void deleteCacheEntry(entry.key)'), '完整缓存行删除按钮')
  must(viewSrc.includes('function CacheRow') && viewSrc.includes('<Thumb url={props.thumb}'), '缓存行左预览图右名称/大小时长/按钮版式')
  must(viewSrc.includes('thumb={entry.thumb}') && viewSrc.includes('thumb={p.file.thumb}'), '缓存枚举带缩略图（无则占位）')
  must(viewSrc.includes('thumb: file.thumb'), '缓存时存缩略图 URL')
  eq(thumbOf({file_info: {thumbnail_link: 'https://example.com/a.jpg'}}), 'https://example.com/a.jpg', 'file_info 缩略图字段')
  eq(thumbOf({medias: [{thumbnail_link: 'https://example.com/b.jpg'}]}), 'https://example.com/b.jpg', 'medias 缩略图字段')
  eq(thumbOf({thumbnail_link: 'javascript:x', icon_link: 'https://example.com/c.jpg'}), 'https://example.com/c.jpg', '非 http 缩略图跳过')
  must(viewSrc.includes('backfillCacheThumbs') && viewSrc.includes('updatePikPakCacheThumb'), '缓存管理打开补查预览图回填索引')
  must(viewSrc.includes('void backfillCacheThumbs()'), '打开缓存管理触发预览图补查')
  eq(sanitizePikPakCacheIndex([{key: 'S/H', path: '/tmp/h.mp4', cover: '/tmp/h.cover.jpg'}])[0].cover, '/tmp/h.cover.jpg', '缓存条目保留本地封面路径')
  eq(sanitizePikPakCacheIndex([{key: 'S/I', path: '/tmp/i.mp4', cover: 'https://example.com/x.jpg'}])[0].cover, '', '非本地路径封面清洗')
  const hostSrc = readFileSync(new URL('../pikpak_host.ts', import.meta.url), 'utf8')
  must(hostSrc.includes('extractPikPakCover') && hostSrc.includes('generateImage') && hostSrc.includes('toJPEGData'), '本地缓存 MP4 抽帧封面兜底')
  must(viewSrc.includes('filePath={props.cover}') && viewSrc.includes('cover={entry.cover}'), '缓存行优先本地抽帧封面')
  must(viewSrc.includes('未回填原因') && viewSrc.includes('file_info 无缩略图字段'), '原链接封面补查失败原因 diag')
  const pikSrc = readFileSync(new URL('../pikpak_cache.ts', import.meta.url), 'utf8')
  must(pikSrc.includes('captchaCache') && pikSrc.includes('Promise.all([worker()'), 'captcha 跨客户端缓存+并行补查提速')
  must(viewSrc.includes('systemImage="house"') && viewSrc.includes('setCurrentRef(null); setStackAll([]); setFiles([]); setNextPage("")'), '结果页首页键回网盘 tab 首页')
  must((viewSrc.match(/title="" systemImage=/g) || []).length === 4 && (viewSrc.match(/width=\{quarterButtonWidth\(\)\}/g) || []).length === 4, '结果页首页/返回/筛选/收藏四按钮只保留图标等宽排列')
  must(viewSrc.includes('systemImage="chevron.left"') && viewSrc.includes('void goBack()'), '结果页加回返回按钮')
  must(viewSrc.includes('title={showFavs ? "收起收藏"') && !viewSrc.includes('<Text font="footnote">{"收藏列表'), '收藏收起行与其它按钮同半宽胶囊风格')
  must(viewSrc.includes('"查看缓存（" + String(tasks.length) + "）"') && !viewSrc.includes('个任务）"'), '查看缓存按钮文字完整不截断')
  must(viewSrc.includes('xmark.circle.fill') && viewSrc.includes('action={() => setInput("")}'), '链接输入框 × 一键清除')
  must(viewSrc.includes('const [showFavs, setShowFavs] = useState(false)') && viewSrc.includes('{showFavs ? favRows : null}') && !viewSrc.includes('showFavs || props.section === "favs" ? favRows') && viewSrc.includes('backfillFavMeta()'), '收藏列表默认收起（收藏子 tab 不强制展开），展开/收起只认开关，展开补查名称封面')
  must(viewSrc.includes('shareMeta(page.files)') && viewSrc.includes('fetchFavMeta(ref)'), '收藏链接自动获取名称和封面')
  must(viewSrc.includes('stackRef.current.length > 1') && viewSrc.includes('stackRef.current.slice(0, -1)') && viewSrc.includes('stackRef.current.concat([level])'), '返回逐级回退读最新浏览栈镜像，不被旧闭包栈带回文件页')
  const indexSrc = readFileSync(new URL('../index.tsx', import.meta.url), 'utf8')
  must(viewSrc.includes('void openShare(ref, item.title, "favs")') && viewSrc.includes('resultOriginRef.current = origin === "favs" ? "favs" : "files"') && viewSrc.includes('props.onExitResult(origin)') && indexSrc.includes("onExitResult={(origin:string)=>setPikSub(origin==='favs'?'favs':'files')}"), '收藏进入的结果页逐级退到最底层回收藏 tab，粘贴进入回文件页')
  must(!viewSrc.includes('backSwipe') && viewSrc.includes('左右滑已统一为子 tab 切换') && viewSrc.includes('void goBack()'), '文件夹返回只用按钮，左右滑统一子 tab 切换不双触发')
  must(viewSrc.includes('videoOnly') && viewSrc.includes('f.kind === "video" || f.kind === "folder"'), '筛选按钮只显示视频（保留文件夹导航）再点关闭')
  must(viewSrc.includes('task.status === "running" ? "systemOrange"'), '缓存中状态黄色显示（与源链接收藏同色 systemOrange）')
})

await checkAsync('同一视频点击开关：再点取消，取消收尾前不新起任务', async () => {
  const gates = []
  const started = []
  const q = createPikPakTaskQueue({maxParallel: 2, onChange: () => {},
    run: async (task) => {
      started.push(task.id)
      await new Promise((res) => gates.push(res))
      if (task.token.cancelled) throw new Error('已取消缓存。')
    }})
  // 界面 enqueueCache 的口径：先 queue.cancel(key)，活跃返回 true 即取消、不入队
  const click = (id) => q.cancel(id) ? 'cancelled' : (q.enqueue(id, {}) ? 'started' : 'dup')
  eq(click('S/F'), 'started', '首次点击起任务')
  eq(click('S/F'), 'cancelled', '再点取消运行中任务')
  eq(click('S/F'), 'cancelled', '取消收尾前再点仍只取消，不新起同写一文件的任务')
  eq(q.enqueue('S/F', {}), false, '收尾前入队被去重挡住')
  eq(started.length, 1, '全程只启动过一个任务')
  gates.shift()(); await new Promise((r) => setTimeout(r, 0))
  eq(q.list().find((t) => t.id === 'S/F').status, 'cancelled', '取消收尾记 cancelled')
  eq(click('S/F'), 'started', '收尾后可重新点击缓存')
  eq(click('S/G'), 'started', '另一视频可并行')
  eq(click('S/H'), 'started', '第三个排队')
  eq(click('S/H'), 'cancelled', '再点取消排队任务')
  gates.splice(0).forEach((res) => res())
  await new Promise((r) => setTimeout(r, 0))
  must(!started.includes('S/H'), '排队取消的任务从未启动')
  const viewSrc = readFileSync(new URL('../pikpak_view.tsx', import.meta.url), 'utf8')
  must(viewSrc.includes('queue.cancel(key)'), '点击先取消活跃任务（开关语义）')
  must(viewSrc.includes('t.payload.file.id === file.id'), '同 fileId 跨分享也认同一视频')
  must(viewSrc.includes('cacheVerifyPending') && viewSrc.includes('cacheVerifyCancelled'),
    '已缓存校验期间重复点击不产生第二个任务')
  must(viewSrc.includes('缓存中，点击取消'), '行状态提示再点取消')
})

check('删除彻底：全部链+兄弟文件+孤儿计划', () => {
  const entry = (key, path) => ({key, path, name: 'a.mp4', size: 1, expected: 1,
    complete: true, at: 1, shareId: 'S', fileId: 'F', parentId: '', passCode: '',
    chain: '', duration: 0, container: '', thumb: '', cover: ''})
  const list = [entry('S/F#t720p', '/c/aaa.mp4'), entry('S/F#origin', '/c/bbb.mkv'),
    entry('S/F#t1080p', '/c/ccc.mp4.remux.mp4'), entry('S/G#t720p', '/c/ddd.mp4')]
  // 点任意一条链的删除，全部链都删；传 base key 结果一样
  eq(cacheDeletePartition(list, 'S/F#t720p').hit.length, 3, '删一条链带走全部链')
  eq(cacheDeletePartition(list, 'S/F').hit.length, 3, '按 base 删全部链')
  eq(cacheDeletePartition(list, 'S/F').keep.map((e) => e.key).join(','), 'S/G#t720p', '其它视频保留')
  eq(cacheDeletePartition(list, '').hit.length, 0, '空 key 不误删')
  eq(cacheOtherChainPartition(list, 'S/F#t720p').hit.length, 2, '胜出链之外两条待清')
  eq(cacheOtherChainPartition(list, 'S/F#t720p').keep.length, 2, '胜出链与其它视频保留')
  const sib = cacheSiblingPaths('/c/aaa.mp4')
  for (const n of ['aaa.mp4', 'aaa.mp4.remux.mp4', 'aaa.mp4.remux.mp4.samples.tmp',
    'aaa.mp4.samples.tmp', 'aaa.mp4.seekfix.mp4', 'aaa.mp4.remux.mp4.seekfix.mp4'])
    must(sib.includes('/c/' + n), '兄弟组含 ' + n)
  eq(cacheSiblingPaths('/c/aaa.mp4.remux.mp4').join(','),
    cacheSiblingPaths('/c/aaa.mp4').join(','), '从 remux 路径反推同一兄弟组')
  eq(cacheSiblingPaths('/c/aaa.mp4.remux.mp4.samples.tmp').join(','),
    cacheSiblingPaths('/c/aaa.mp4').join(','), '从 samples 临时反推同一兄弟组')
  const hex = '0123456789abcdef01234567'
  eq(isCacheOwnedFileName(hex + '.mp4'), true, '摘要落盘名属本脚本')
  eq(isCacheOwnedFileName(hex + '.cover.jpg'), true, '封面名属本脚本')
  eq(isCacheOwnedFileName('x.mp4.remux.mp4'), true, 'remux 产物属本脚本')
  eq(isCacheOwnedFileName('我的视频.mp4'), false, '用户自放文件不认')
  eq(isCacheOwnedFileName('notes.txt'), false, '无关文件不认')
  const hex2 = 'fedcba9876543210fedcba98'
  const hex3 = 'aaaaaaaaaaaaaaaaaaaaaaaa'
  const plan = planOrphanCacheFiles(
    [hex + '.mp4', hex + '.mp4.remux.mp4', hex + '.cover.jpg',
     hex2 + '.mp4', hex2 + '.mp4.samples.tmp', hex3 + '.mp4',
     '我的视频.mp4', 'notes.txt'],
    ['/c/' + hex + '.mp4', '/c/' + hex + '.cover.jpg'], // 索引引用（含兄弟展开）
    [hex2 + '.mp4']) // 正在下载，保护
  eq(plan.join(','), hex3 + '.mp4', '只清无引用非在途的本脚本文件')
  const plan2 = planOrphanCacheFiles([hex + '.mp4', hex + '.mp4.remux.mp4'],
    ['/c/' + hex + '.mp4.remux.mp4'], [])
  eq(plan2.length, 0, '索引登记 remux 时 TS 源不算孤儿')
  const viewSrc = readFileSync(new URL('../pikpak_view.tsx', import.meta.url), 'utf8')
  const host = readFileSync(new URL('../pikpak_host.ts', import.meta.url), 'utf8')
  must(viewSrc.includes('async function deleteCacheEntry') &&
    viewSrc.includes('queue.cancel(t.id)'), '删除先取消同视频任务并等收尾')
  must((viewSrc.match(/void deleteCacheEntry\(/g) || []).length >= 3,
    '完整/任务/半截三处删除统一入口')
  must(viewSrc.includes('cleanupPikPakCacheOrphans(props.diag)'),
    '打开缓存管理触发孤儿清理')
  must(host.includes('cacheDeletePartition(loadPikPakCacheIndex(), key)'),
    '宿主删除按全部链归组')
  must(host.includes('removeCacheEntryFiles') && host.includes('cacheEntryFilePaths'),
    '宿主删除文件整组（路径兄弟+封面+推导落盘名）')
  must(host.includes('protectCacheNames') && host.includes('isProtectedCacheName(e.path)'),
    '在途文件登记保护，统计不碰')
  must(host.includes('pruneOtherCacheChains'), '缓存成功后清其它链残骸')
  must(host.includes('if (!loadPikPakCacheIndex().some((e) => e.key === entry.key)) return "";'),
    '抽帧写盘前复查条目未被删')
  const runtime = readFileSync(new URL('../runtime.py', import.meta.url), 'utf8')
  must(runtime.includes('os.remove(out_path)') &&
    runtime.includes('os.remove(path + ".seekfix.mp4")'),
    'remux/seek 修复失败清半成品')
})

check('网盘收藏打开提示与清除已结束按钮', () => {
  const viewSrc = readFileSync(new URL('../pikpak_view.tsx', import.meta.url), 'utf8')
  must(!viewSrc.includes('title="清除已结束"'), '缓存管理不再有清除已结束按钮')
  must(viewSrc.includes('getCacheQueue().clearFinished()'),
    '清理全部缓存内部仍清已结束任务记录')
  must(viewSrc.includes('setOpeningFavAll(item.key)') &&
    viewSrc.includes('if (openingFavRef.current) return'),
    '收藏链接点击标记打开中且防重复点')
  must(viewSrc.includes('openingFav === item.key') &&
    viewSrc.includes('正在打开…') &&
    viewSrc.includes('disabled={!!openingFav}'),
    '收藏行内转圈打开中且按钮禁用')
  must(!viewSrc.includes('正在打开收藏链接…'),
    '收藏打开不再上方通知栏播报，只保留行内转圈')
  must(viewSrc.includes('setOpeningFavAll("")'),
    '打开结束清打开中状态')
  must(viewSrc.includes('setOpeningFolderAll(file.id)') &&
    viewSrc.includes('if (!client || busy || openingFolderRef.current) return'),
    '文件夹点击标记打开中且防重复点')
  must(viewSrc.includes('openingFolder === file.id') &&
    viewSrc.includes('disabled={file.kind === "folder" && !!openingFolder}'),
    '文件夹行内转圈打开中且文件夹行禁用')
  must(!viewSrc.includes('key="r-busy"'),
    '打开文件夹不再上方通知栏播报，只保留行内转圈')
  must(viewSrc.includes('setOpeningFolderAll("")'),
    '文件夹打开结束清打开中状态')
})

let failed = 0
for (const [name, ok, msg] of checks) {
  if (!ok) { failed++; console.log('FAIL ' + name + ' -> ' + msg) }
}
console.log(`${checks.length - failed}/${checks.length} 通过`)
if (failed) process.exit(1)


