// 音乐导入歌单链接解析离线校验：各平台分享形态 + 短链重定向跟随 + 接口错误码。
// 夹具 id 全为占位数字；网络一律用 fetch 桩，不发真实请求。
// 用法：node tests/check_music_playlist.mjs
import { parsePlaylistLink, playlistLinkShape, resolvePlaylistLink, wyPlaylistSongs, qqPlaylistSongs } from '../music.ts'

const checks = []
const check = (name, fn) => {
  try { const r = fn(); if (r && r.then) return r.then(() => checks.push([name, true, '']), (e) => checks.push([name, false, e.message])); checks.push([name, true, '']) }
  catch (e) { checks.push([name, false, e.message]) }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg) }
const eq = (got, want, msg) => must(JSON.stringify(got) === JSON.stringify(want), `${msg}：期望 ${JSON.stringify(want)}，实际 ${JSON.stringify(got)}`)
const pick = (p) => (p ? { source: p.source, id: p.id, shape: p.shape } : null)

const WY = '123456789'
const TX = '9876543210'

check('网易云完整链接各形态', () => {
  for (const u of [
    `https://music.163.com/playlist?id=${WY}`,
    `https://music.163.com/#/playlist?id=${WY}`,
    `https://music.163.com/#/my/m/music/playlist?id=${WY}`,
    `https://y.music.163.com/m/playlist?id=${WY}&userid=111222333`,
    `https://y.music.163.com/m/playlist/${WY}?userid=111222333`,
    `music.163.com/playlist?id=${WY}`,
  ]) eq(pick(parsePlaylistLink(u)), { source: 'wy', id: WY, shape: 'wy-playlist' }, u)
})

check('网易云 userid 在 id 前不误抓（旧 bug）', () => {
  eq(pick(parsePlaylistLink(`https://music.163.com/playlist?userid=111222333&creatorId=444555666&id=${WY}`)),
     { source: 'wy', id: WY, shape: 'wy-playlist' }, '应取 id 参数而非 userid')
})

check('QQ 完整链接各形态（含旧写法漏掉的 ryqq_v2/taoge）', () => {
  eq(pick(parsePlaylistLink(`https://y.qq.com/n/ryqq/playlist/${TX}`)),
     { source: 'tx', id: TX, shape: 'tx-ryqq' }, 'ryqq')
  eq(pick(parsePlaylistLink(`https://y.qq.com/n/ryqq_v2/playlist/${TX}`)),
     { source: 'tx', id: TX, shape: 'tx-ryqq' }, 'ryqq_v2 含数字旧写法匹配失败')
  eq(pick(parsePlaylistLink(`https://i.y.qq.com/n2/m/share/details/taoge.html?id=${TX}&hosteuin=abc`)),
     { source: 'tx', id: TX, shape: 'tx-taoge' }, 'taoge 分享页无 playlist 字样')
  eq(pick(parsePlaylistLink(`https://i.y.qq.com/n3/other/pages/details/playlist.html?playlistId=${TX}`)),
     { source: 'tx', id: TX, shape: 'tx-playlist' }, 'playlist.html?playlistId=')
  eq(pick(parsePlaylistLink(`https://y.qq.com/n/ryqq/playsquare/${TX}`)),
     { source: 'tx', id: TX, shape: 'tx-ryqq' }, 'playsquare')
})

check('分享文案混排：链接夹在文案中间也能认', () => {
  eq(pick(parsePlaylistLink(`分享歌单【占位歌单】https://y.music.163.com/m/playlist?id=${WY}&userid=111222333 (@网易云音乐)`)),
     { source: 'wy', id: WY, shape: 'wy-playlist' }, '网易云分享文案')
  eq(pick(parsePlaylistLink(`【QQ音乐】占位歌单 https://i.y.qq.com/n2/m/share/details/taoge.html?id=${TX} 快来听`)),
     { source: 'tx', id: TX, shape: 'tx-taoge' }, 'QQ 分享文案')
  // 文案里两个平台链接并存时取先出现的
  eq(parsePlaylistLink(`https://y.qq.com/n/ryqq/playlist/${TX} https://music.163.com/playlist?id=${WY}`).source,
     'tx', '双链接取先出现者')
})

check('URL 编码过的分享文案先解码', () => {
  const enc = encodeURIComponent(`https://music.163.com/playlist?id=${WY}`)
  eq(pick(parsePlaylistLink(enc)), { source: 'wy', id: WY, shape: 'wy-playlist' }, '整段编码')
})

check('单曲/专辑链接不误认成歌单（旧写法会误认）', () => {
  eq(parsePlaylistLink(`https://music.163.com/song?id=${WY}`), null, '网易云单曲')
  eq(parsePlaylistLink(`https://y.music.163.com/m/song?id=${WY}`), null, '网易云移动单曲')
  eq(parsePlaylistLink('https://y.qq.com/n/ryqq/songDetail/AbC123xYz'), null, 'QQ 单曲')
  eq(playlistLinkShape(`https://music.163.com/song?id=${WY}`), 'wy-non-playlist', '形态分类供失败提示')
  eq(playlistLinkShape('随便一段文字'), 'unknown', '无关文案')
})

check('纯数字 id 保留旧行为', () => {
  eq(pick(parsePlaylistLink(WY)), { source: 'wy', id: WY, shape: 'bare-id' }, '纯数字')
})

check('短链同步解析为 null、形态可识别（须联网跟随）', () => {
  eq(parsePlaylistLink('分享 https://163cn.tv/AbC123x 来听'), null, '网易短链无 id')
  eq(playlistLinkShape('分享 https://163cn.tv/AbC123x 来听'), 'wy-short', '网易短链形态')
  eq(playlistLinkShape('https://c6.y.qq.com/base/fcgi-bin/u?__=AbC123x'), 'tx-short', 'QQ 短链形态')
  eq(playlistLinkShape('https://c.y.qq.com/base/fcgi-bin/u?__=AbC123x'), 'tx-short', 'QQ 短链 c 域')
})

// ---- 短链重定向跟随（fetch 桩）----
const realFetch = globalThis.fetch
const stubFetch = (handler) => { globalThis.fetch = handler }
const resp = ({ url = '', status = 200, location = '', body = '' }) => ({
  url, status,
  headers: { get: (k) => (String(k).toLowerCase() === 'location' ? location || null : null) },
  text: async () => body,
})

await check('网易短链：跟随到最终 URL 提取 id', async () => {
  stubFetch(async () => resp({ url: `https://y.music.163.com/m/playlist?id=${WY}&userid=111222333`, body: '<html></html>' }))
  eq(pick(await resolvePlaylistLink('分享 https://163cn.tv/AbC123x 来听')),
     { source: 'wy', id: WY, shape: 'wy-short' }, 'final url')
})

await check('QQ 短链：最终 URL 为 taoge 页提取 id', async () => {
  stubFetch(async () => resp({ url: `https://i.y.qq.com/n2/m/share/details/taoge.html?id=${TX}`, body: '' }))
  eq(pick(await resolvePlaylistLink('https://c6.y.qq.com/base/fcgi-bin/u?__=AbC123x')),
     { source: 'tx', id: TX, shape: 'tx-short' }, 'final url taoge')
})

await check('短链宿主不自动跟随：手动跟 Location 头', async () => {
  let calls = 0
  stubFetch(async (url) => {
    calls++
    if (calls === 1) return resp({ url, status: 302, location: `https://music.163.com/playlist?id=${WY}` })
    return resp({ url, body: '' })
  })
  eq(pick(await resolvePlaylistLink('https://163cn.tv/AbC123x')),
     { source: 'wy', id: WY, shape: 'wy-short' }, 'location 头')
})

await check('短链落地页 HTML：canonical/JSON 字段提取 id', async () => {
  stubFetch(async (url) => resp({ url, body: `<link rel="canonical" href="https://music.163.com/playlist?id=${WY}">` }))
  eq(pick(await resolvePlaylistLink('https://163cn.tv/AbC123x')),
     { source: 'wy', id: WY, shape: 'wy-short' }, 'canonical')
  stubFetch(async (url) => resp({ url, body: `<script>window.__data={"disstid":${TX}}</script>` }))
  eq(pick(await resolvePlaylistLink('https://c.y.qq.com/base/fcgi-bin/u?__=AbC123x')),
     { source: 'tx', id: TX, shape: 'tx-short' }, 'html JSON disstid')
})

await check('短链解析失败：返回 null 且 diag 脱敏（无链接/id/短码）', async () => {
  const logs = []
  stubFetch(async (url) => resp({ url, status: 404, body: '<html>gone</html>' }))
  eq(await resolvePlaylistLink('分享 https://163cn.tv/AbC123x 来听', (l) => logs.push(l)), null, '失效短链')
  must(logs.length === 1 && logs[0].includes('shape=wy-short') && logs[0].includes('status=404'),
       'diag 应记形态与状态码，实际 ' + JSON.stringify(logs))
  must(!logs[0].includes('AbC123x') && !logs[0].includes('163cn') && !logs[0].includes(WY),
       'diag 不得含短码/链接/id，实际 ' + logs[0])
  stubFetch(async () => { throw new TypeError('fetch failed https://163cn.tv/AbC123x') })
  const logs2 = []
  eq(await resolvePlaylistLink('https://163cn.tv/AbC123x', (l) => logs2.push(l)), null, '请求异常')
  must(logs2.length === 1 && !logs2[0].includes('AbC123x'), '异常 diag 只记错误名，实际 ' + JSON.stringify(logs2))
})

await check('短链落在单曲页：不扫 HTML 推荐歌单误导入', async () => {
  stubFetch(async () => resp({
    url: `https://music.163.com/song?id=${WY}`,
    body: `<a href="https://music.163.com/playlist?id=${TX}">推荐歌单</a>`,
  }))
  eq(await resolvePlaylistLink('https://163cn.tv/AbC123x'), null, '单曲短链应判失败')
})

await check('非短链不发请求：完整链接与无关文案直接返回', async () => {
  let calls = 0
  stubFetch(async () => { calls++; return resp({}) })
  eq(pick(await resolvePlaylistLink(`https://music.163.com/playlist?id=${WY}`)),
     { source: 'wy', id: WY, shape: 'wy-playlist' }, '完整链接同步解析')
  eq(await resolvePlaylistLink('随便一段文字'), null, '无关文案')
  eq(await resolvePlaylistLink('https://example.com/playlist?id=' + WY), null, '非平台域名不请求不认')
  must(calls === 0, '不应发出任何请求，实际 ' + calls)
})

await check('接口明确报错带错误码抛出，不伪装空歌单', async () => {
  stubFetch(async () => resp({ body: JSON.stringify({ code: 404, playlist: null }) }))
  let err = null
  try { await wyPlaylistSongs(WY) } catch (e) { err = e }
  must(err && err.code === 'wy-404', '网易云应抛 wy-404，实际 ' + (err && err.code))
  stubFetch(async () => resp({ body: JSON.stringify({ code: 1000, cdlist: [] }) }))
  err = null
  try { await qqPlaylistSongs(TX) } catch (e) { err = e }
  must(err && err.code === 'tx-1000', 'QQ 应抛 tx-1000，实际 ' + (err && err.code))
})

globalThis.fetch = realFetch

let failed = 0
for (const [name, ok, err] of checks) {
  if (!ok) failed++
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + err))
}
console.log('---')
console.log(`${checks.length - failed}/${checks.length} 通过`)
process.exit(failed ? 1 : 0)
