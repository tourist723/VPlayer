// 直播源解析离线校验：直接跑 share.ts 内的直播解析层（原 live.ts 已合并），不联网。
// 用法：node tests/check_live.mjs
import {parseLivePlaylist, parseLiveJson, isLivePlaylistText, livePlaylistRefs, liveGroups, liveChannelKey} from '../share.ts'

const checks = []
const check = (name, fn) => {
  try { fn(); checks.push([name, true, '']) }
  catch (e) { checks.push([name, false, e.message]) }
}
const eq = (actual, expected, label) => {
  if (actual !== expected) throw new Error(`${label}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}
const must = (ok, msg) => { if (!ok) throw new Error(msg) }

const M3U = `#EXTM3U
#EXTINF:-1 tvg-id="a1" tvg-name="频道一" tvg-logo="https://img.example.com/a.png" group-title="央视",频道一
#EXTVLCOPT:http-user-agent=TestAgent/1.0
#EXTVLCOPT:http-referrer=https://ref.example.com/
https://cdn.example.com/a1/index.m3u8
#EXTINF:-1 group-title="央视",频道一
https://cdn2.example.com/a1/index.m3u8
#EXTINF:-1 group-title="卫视,高清",频道二
https://cdn.example.com/b2/index.m3u8?token=x,y
#EXTGRP:地方
#EXTINF:-1,频道三
https://cdn.example.com/c3/index.m3u8
`

check('M3U：分组/台标/请求头解析，同名频道合并多线路', () => {
  const chs = parseLivePlaylist(M3U)
  eq(chs.length, 3, '频道数')
  eq(chs[0].name, '频道一', '频道名')
  eq(chs[0].group, '央视', '分组')
  eq(chs[0].logo, 'https://img.example.com/a.png', '台标')
  eq(chs[0].lines.length, 2, '多线路合并')
  eq(chs[0].lines[0].headers['User-Agent'], 'TestAgent/1.0', 'UA 头')
  eq(chs[0].lines[0].headers.Referer, 'https://ref.example.com/', 'Referer 头')
  eq(chs[1].group, '卫视,高清', '分组名含逗号不截断频道名')
  eq(chs[1].name, '频道二', '频道名二')
  eq(chs[2].group, '地方', 'EXTGRP 分组')
})

check('TXT 频道表：#genre# 分段、多线路 # 分隔、重复地址去重', () => {
  const txt = `央视,#genre#
频道一,https://cdn.example.com/a.m3u8#https://cdn2.example.com/a.m3u8
频道一,https://cdn.example.com/a.m3u8
卫视,#genre#
频道二,https://cdn.example.com/b.m3u8
坏行没有地址
频道三$https://cdn.example.com/c.m3u8
`
  const chs = parseLivePlaylist(txt)
  eq(chs.length, 3, '频道数')
  eq(chs[0].lines.length, 2, '多线路且去重')
  eq(chs[1].group, '卫视', '分组切换')
  eq(chs[2].name, '频道三', '美元分隔形态')
})

check('isLivePlaylistText：与 JSON/HTML/空文本区分', () => {
  must(isLivePlaylistText(M3U), 'M3U 应识别')
  must(isLivePlaylistText('央视,#genre#\n频道一,https://x.example.com/a.m3u8'), 'TXT 应识别')
  must(!isLivePlaylistText('{"sites":[]}'), 'JSON 不是直播表')
  must(!isLivePlaylistText(JSON.stringify({sources:[{name:'示例源',body:'#EXTM3U\n#EXTINF:-1,频道\nhttps://cdn.example.com/a.m3u8'}]})), '分享包 JSON 正文带 EXTINF 不得误判直播')
  must(!isLivePlaylistText('<html><body>x</body></html>'), 'HTML 不是直播表')
  must(!isLivePlaylistText(''), '空文本不是直播表')
  must(!isLivePlaylistText('只有一行,https://x.example.com/a.m3u8'), '单行不误判')
})

check('JSON 频道数组：channels 容器与多地址', () => {
  const chs = parseLiveJson({channels: [
    {name: '频道一', group: '央视', url: 'https://cdn.example.com/a.m3u8#https://cdn2.example.com/a.m3u8'},
    {name: '频道二', category: '卫视', urls: ['https://cdn.example.com/b.m3u8']},
    {name: '无地址频道'}
  ]})
  eq(chs.length, 2, '频道数')
  eq(chs[0].lines.length, 2, '多地址')
  eq(chs[1].group, '卫视', 'category 分组')
  eq(parseLiveJson({sites: []}).length, 0, '非频道 JSON 返回空')
})

check('合集 lives 引用提取：去重、只收 http', () => {
  const refs = livePlaylistRefs({
    sites: [{name: '站一', api: 'https://a.example.com/api.php/provide/vod'}],
    lives: [
      {name: '直播甲', url: 'https://live.example.com/a.m3u'},
      {name: '直播甲重复', url: 'https://live.example.com/a.m3u'},
      {name: '坏引用', url: 'ftp://live.example.com/b.m3u'}
    ]
  })
  eq(refs.length, 1, '引用数')
  eq(refs[0].name, '直播甲', '引用名')
})

check('分组清单与频道键', () => {
  const chs = parseLivePlaylist(M3U)
  const groups = liveGroups(chs)
  eq(groups.length, 3, '分组数')
  eq(groups[0].name, '央视', '首组')
  eq(groups[0].count, 1, '首组频道数（合并后）')
  eq(liveChannelKey(chs[0]), '央视|频道一', '频道键')
})

let failed = 0
for (const [name, ok, err] of checks) {
  if (!ok) failed++
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + err))
}
console.log('---')
console.log(`${checks.length - failed}/${checks.length} 通过`)
process.exit(failed ? 1 : 0)
