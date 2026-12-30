// 直播源解析离线校验：直接跑 share.ts 内的直播解析层（原 live.ts 已合并），不联网。
// 用法：node tests/check_live.mjs
import {parseLivePlaylist, parseLiveJson, isLivePlaylistText, sourceCodeExt, textShape, deepTextShape, textSampleFeature, livePlaylistRefs, liveGroups, normLiveGroup, liveChannelKey, liveFavKey, livePlaylistEpgUrls, parseEpgXml, isEpgXmlText, epgNowText, isIpv6Url, liveChannelIpv6Only, liveAutoUpdateDue, remapLiveFavs} from '../share.ts'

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
  must(!isLivePlaylistText(JSON.stringify({sources:[{name:'示例源',body:'#EXTM3U\n#EXTINF:-1,频道\nhttps://cdn.example.com/a.m3u8'}]})), '视频备份 JSON 正文带 EXTINF 不得误判直播')
  must(!isLivePlaylistText('<html><body>x</body></html>'), 'HTML 不是直播表')
  must(!isLivePlaylistText(''), '空文本不是直播表')
  must(!isLivePlaylistText('只有一行,https://x.example.com/a.m3u8'), '单行不误判')
})

check('点播源代码不进直播解析：正文带直播模板字符串不误判', () => {
  // .py spider 正文里常有 #EXTINF/#genre# 模板与「名称,地址」数据行，
  // 曾被子串嗅探误判成直播表，解析 0 频道刷屏且源进不了源库。
  const py = [
    'from base.spider import Spider',
    'class Spider(Spider):',
    '    def playerContent(self, flag, id, vip):',
    "        lines = ['#EXTINF:-1,' + name]",
    "        genre = '央视,#genre#'",
    "        data = [('频道一', 'https://cdn.example.com/a.m3u8')]",
    "        return {'parse': 0, 'url': id}"
  ].join('\n')
  eq(sourceCodeExt(py), 'py', 'py 代码识别')
  must(!isLivePlaylistText(py), 'py 点播源不得误判直播表')
  const js = [
    "var rule = {title: '示例', host: 'https://example.com', play_parse: true}",
    "function lazy() { return '#EXTINF:-1,频道' }",
    'module.exports = rule'
  ].join('\n')
  eq(sourceCodeExt(js), 'js', 'js 代码识别')
  must(!isLivePlaylistText(js), 'js 点播源不得误判直播表')
  eq(sourceCodeExt(M3U), '', 'M3U 不是代码')
  eq(sourceCodeExt('央视,#genre#\n频道一,https://x.example.com/a.m3u8'), '', 'TXT 频道表不是代码')
  // 真直播表仍识别（行锚定判定不误伤）。
  must(isLivePlaylistText('#EXTINF:-1,频道一\nhttps://x.example.com/a.m3u8'), '无头 M3U 应识别')
  must(isLivePlaylistText('频道一,https://x.example.com/a.m3u8\n频道二,https://x.example.com/b.m3u8\n频道三,https://x.example.com/c.m3u8'), 'TXT 多行应识别')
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

check('textShape：文本 N.txt 形态分类（不进直播跳过）', () => {
  eq(textShape('from base.spider import Spider\nclass Spider(Spider):\n    def homeContent(self, filter):\n        return {}'), 'py', 'txt 里的 py 代码')
  eq(textShape('var rule = {title: "示例"}\nmodule.exports = rule'), 'js', 'txt 里的 js 代码')
  eq(textShape('{"sites": []}'), 'json', 'txt 里的 JSON 订阅')
  eq(textShape(M3U), 'live', '真直播表')
  eq(textShape('https://example.com/a.json\nhttps://example.com/b.json'), 'urls', '链接清单')
  eq(textShape('<html></html>'), 'html', '网页')
  eq(textShape('随便一段说明文字'), 'note', '说明文')
  eq(textShape('  '), 'empty', '空')
})

check('msg-stub：附件消息存根优先判定，不误判加密/base64', () => {
  // 样本形态：频道名 + 日期 + ⬇️ 附件文件名，60 字节量级，没有插件本体。
  const stub = '示例标题\n2026-12-27 14:00\n⬇️ 示例源.py'
  const d = deepTextShape(stub)
  eq(d.shape, 'msg-stub', '存根形态')
  eq(d.ext, '', '存根不可导入')
  must(d.detail.includes('下载附件本体'), 'detail 明说下载附件本体：' + d.detail)
  eq(textShape('示例标题\n12月27日\n⬇️ abcDEF123456.py (12 KB)'), 'msg-stub', '文件名像 token 也不误判编码串')
  eq(textShape('示例标题\n2026/12/27\n示例源.py'), 'msg-stub', '裸文件名行 + 日期行')
  // 真插件正文（长、带代码结构）不算存根，哪怕注释里有下载标记。
  const py = '# ⬇️ 示例源.py 2026-12-27\nfrom base.spider import Spider\nclass Spider(Spider):\n    def homeContent(self, filter):\n        return {"class": []}  # ' + 'x'.repeat(400)
  eq(textShape(py), 'py', '真 py 不误判存根')
  // 长说明文提到附件名不是存根。
  eq(textShape('使用说明：先下载示例源.py 再导入，更新日期 2026-12-27。\n' + '这是说明文字，介绍导入步骤和注意事项，请仔细阅读后再操作。\n'.repeat(10)), 'note', '长说明文不是存根')
})

check('deepTextShape：base64/hex/urlencode 解码后是源则导入', () => {
  const py = 'from base.spider import Spider\nclass Spider(Spider):\n    def homeContent(self, filter):\n        return {}'
  const b64 = Buffer.from(py, 'utf8').toString('base64')
  let d = deepTextShape(b64)
  eq(d.shape, 'b64-py', 'b64 py 形态')
  eq(d.ext, 'py', 'b64 py ext')
  eq(d.body, py, 'b64 py body 是解码正文')
  // 换行包裹（64 列）与 urlsafe + 缺 padding。
  const wrapped = b64.replace(/(.{64})/g, '$1\n')
  eq(deepTextShape(wrapped).shape, 'b64-py', '包裹 b64')
  const urlsafe = Buffer.from(JSON.stringify({sites: [{name: '示例', api: 'https://example.com/api.php'}]}), 'utf8')
    .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  d = deepTextShape(urlsafe)
  eq(d.shape, 'b64-json', 'urlsafe b64 json')
  eq(d.ext, 'json', 'b64 json ext')
  must(d.body.includes('example.com'), 'b64 json body')
  // 嵌套一层 base64。
  eq(deepTextShape(Buffer.from(b64, 'utf8').toString('base64')).shape, 'b64-py', '嵌套 b64')
  // hex 与 urlencode。
  eq(deepTextShape(Buffer.from(py, 'utf8').toString('hex')).shape, 'hex-py', 'hex py')
  eq(deepTextShape(encodeURIComponent('{"sites":[{"name":"示例","api":"https://example.com/api.php"}]}')).shape, 'urlencoded-json', 'urlencode json')
  // b64 直播表。
  eq(deepTextShape(Buffer.from(M3U, 'utf8').toString('base64')).shape, 'b64-live', 'b64 live')
  // 解码后是二进制/配置：明确分类、不导入。
  d = deepTextShape(Buffer.from([0x1f, 0x8b, 8, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]).toString('base64'))
  eq(d.shape, 'b64-bin', 'gzip 串分类')
  eq(d.ext, '', 'gzip 串不导入')
  d = deepTextShape(Buffer.from('token=abc123\nkey=xyz789\nmode=1', 'utf8').toString('base64'))
  eq(d.shape, 'b64-config', 'b64 配置串分类')
  eq(d.ext, '', 'b64 配置不导入')
  // 普通英文长词不误判 base64。
  eq(textShape('thisisaverylongenglishwordwithoutanyspacesatallhere'), 'text', '英文长词不是 b64')
})

check('deepTextShape：代码块/注释 JSON/内嵌 JSON/小直播表提取导入', () => {
  const py = 'from base.spider import Spider\nclass Spider(Spider):\n    def searchContent(self, key, quick):\n        return {}'
  let d = deepTextShape('示例源，使用方法见下：\n```python\n' + py + '\n```')
  eq(d.shape, 'py', '围栏 py')
  eq(d.via, 'fence', '围栏 via')
  eq(d.body, py, '围栏 body')
  d = deepTextShape('// 示例订阅\n{"sites": [{"name": "示例", "api": "https://example.com/api.php"}]}')
  eq(d.shape, 'json', '注释行后 JSON')
  must(d.body.trimStart().startsWith('{'), '内嵌 JSON body 只留 JSON 段')
  d = deepTextShape('{\n  // 站点列表\n  "sites": [{"name": "示例", "api": "https://example.com/api.php"}] /* 完 */\n}')
  eq(d.shape, 'json', '带注释 JSON')
  eq(d.via, 'json-comment', '注释 JSON via')
  must(JSON.parse(d.body).sites.length === 1, '剥注释后可解析')
  eq(textShape('频道一,https://cdn.example.com/a.m3u8\n频道二,https://cdn.example.com/b.m3u8'), 'live', '两条频道行也是直播表')
  // 说明文里的单个示例地址不误判直播。
  eq(textShape('使用说明：把地址填到播放器里，例如\n频道一,https://cdn.example.com/a.m3u8\n然后保存即可观看，注意网络环境。'), 'note', '说明示例不误判直播')
})

check('deepTextShape：配置串/说明/磁链/片段明确分类 + 样本脱敏', () => {
  eq(textShape('https://example.com/api$$$token123$$$mode'), 'config', 'ext 分隔串')
  eq(textShape('host=example.com\nport=8080\npath=/api'), 'config', 'kv 配置')
  eq(textShape('a=1&b=2&c=3'), 'config', 'query 配置串')
  eq(textShape('# 使用说明\n先导入源，再到首页浏览。\n更新日志：修复搜索。'), 'note', '说明文')
  eq(textShape('magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567\nmagnet:?xt=urn:btih:89abcdef0123456789abcdef0123456789abcd'), 'magnet', '磁链清单')
  eq(textShape('<?xml version="1.0"?><plist><dict></dict></plist>'), 'xml', 'plist')
  eq(textShape('def helper(x):\n    return self.fetch(x)'), 'code-frag', '代码片段')
  eq(textShape('class Spider:\n    def homeContent(self, filter):\n        return {}'), 'py', 'class Spider 无括号')
  eq(textShape('rule = {title: "示例", host: "https://example.com"}'), 'js', '裸 rule 赋值')
  eq(textShape("import base64\nexec(base64.b64decode('aGVsbG8='))"), 'py', '混淆 py 加载器')
  eq(textShape("eval(atob('dmFyIHg9MQ=='))"), 'js', '混淆 js 加载器')
  // 样本特征只报形态、不含原文（token 不得出现在特征串里）。
  const secret = 'host=example.com\ntoken=SUPERSECRETVALUE123\nport=8080'
  const sample = textSampleFeature(secret)
  must(!sample.includes('SUPERSECRET') && !sample.includes('example.com'), '样本特征泄原文：' + sample)
  must(/len=\d+ lines=3 maxLine=\d+ first=kv charset=/.test(sample), '样本特征格式：' + sample)
  eq(deepTextShape(secret).sample, sample, 'deep 结果带脱敏样本')
})

check('兼容：tvg-id/EXTHTTP/KODIPROP/地址尾头/多分组/x-tvg-url', () => {
  const m3u = [
    '#EXTM3U x-tvg-url="https://epg.example.com/guide.xml,https://epg2.example.com/g.xml"',
    '#EXTINF:-1 tvg-id="cctv1" tvg-logo="https://img.example.com/1.png" group-title="央视;高清",频道一',
    '#EXTHTTP:{"User-Agent":"AgentX/2.0","Referer":"https://ref.example.com/"}',
    'https://cdn.example.com/1.m3u8',
    '#EXTINF:-1 tvg-id="cctv2" group-title="央视",频道二',
    '#KODIPROP:inputstream.adaptive.license_type=clearkey',
    '#KODIPROP:http-user-agent=AgentY/3.0',
    'https://cdn.example.com/2.m3u8|Referer=https://r2.example.com/&Cookie=a=b',
    '频道三,https://cdn.example.com/3.m3u8|User-Agent=AgentZ'
  ].join('\n')
  const chs = parseLivePlaylist(m3u)
  eq(chs.length, 3, '频道数')
  eq(chs[0].id, 'cctv1', 'tvg-id')
  eq(chs[0].group, '央视', '多分组取首个')
  eq(chs[0].lines[0].headers['User-Agent'], 'AgentX/2.0', 'EXTHTTP UA')
  eq(chs[0].lines[0].headers.Referer, 'https://ref.example.com/', 'EXTHTTP Referer')
  eq(chs[1].lines[0].url, 'https://cdn.example.com/2.m3u8', '地址尾头剥离')
  eq(chs[1].lines[0].headers['User-Agent'], 'AgentY/3.0', 'KODIPROP UA')
  eq(chs[1].lines[0].headers.Referer, 'https://r2.example.com/', '地址尾 Referer')
  eq(chs[2].lines[0].headers['User-Agent'], 'AgentZ', 'txt 地址尾 UA')
  const epgs = livePlaylistEpgUrls(m3u)
  eq(epgs.length, 2, 'x-tvg-url 两份')
  eq(epgs[0], 'https://epg.example.com/guide.xml', 'EPG 地址')
})

check('兼容：TVBox lives 带 epg/logo/ua，JSON 频道 tvg 字段与头', () => {
  const refs = livePlaylistRefs({lives: [{name: '直播甲', url: 'https://live.example.com/a.m3u', epg: 'https://epg.example.com/g.xml', logo: 'https://img.example.com/l.png', ua: 'AgentT'}]})
  eq(refs[0].epg, 'https://epg.example.com/g.xml', 'lives epg')
  eq(refs[0].ua, 'AgentT', 'lives ua')
  const chs = parseLiveJson([{name: '频道一', 'tvg-id': 'id1', 'tvg-logo': 'https://img.example.com/1.png', 'group-title': '央视;高清', url: 'https://cdn.example.com/1.m3u8', headers: {'user-agent': 'AgentJ'}}])
  eq(chs[0].id, 'id1', 'JSON tvg-id')
  eq(chs[0].group, '央视', 'JSON 分组')
  eq(chs[0].lines[0].headers['User-Agent'], 'AgentJ', 'JSON 头归一')
})

check('EPG XMLTV：时区/正在播/下一档/按名对齐', () => {
  const now = Date.UTC(2026, 11, 29, 12, 0, 0) // 北京时间 20:00
  const xml = `<?xml version="1.0"?><tv>
  <channel id="cctv1"><display-name>频道一</display-name></channel>
  <programme start="20261229190000 +0800" stop="20261229210000 +0800" channel="cctv1"><title lang="zh">晚间新闻 &amp; 天气</title></programme>
  <programme start="20261229210000 +0800" stop="20261229220000 +0800" channel="cctv1"><title>焦点访谈</title></programme>
  <programme start="20261229100000 +0800" stop="20261229110000 +0800" channel="cctv1"><title>已播完</title></programme>
  </tv>`
  const epg = parseEpgXml(xml, now)
  eq(epg.cctv1.now.title, '晚间新闻 & 天气', '正在播标题与实体')
  eq(epg.cctv1.next.title, '焦点访谈', '下一档')
  eq(epgNowText(epg, {id: 'cctv1', name: '频道一'}), '正在播：晚间新闻 & 天气', '按 id 文案')
  eq(epgNowText(epg, {name: '频道一'}), '正在播：晚间新闻 & 天气', '按名文案')
  eq(epgNowText(epg, {name: '不存在'}), '', '无节目空串')
  // 归一对齐：频道名写法与节目单不一致时正在播不能整行消失。
  eq(epgNowText(epg, {name: '频道一高清'}), '正在播：晚间新闻 & 天气', '归一后缀对齐')
  const xml2 = '<tv><channel id="CCTV1"><display-name>CCTV1</display-name></channel><programme start="20261229190000 +0800" stop="20261229210000 +0800" channel="CCTV1"><title>新闻联播</title></programme></tv>'
  const epg2 = parseEpgXml(xml2, now)
  eq(epgNowText(epg2, {name: 'CCTV-1 综合高清'}), '正在播：新闻联播', 'CCTV 写法归一')
  eq(epgNowText(epg2, {name: '央视一套'}), '正在播：新闻联播', '央视一套归一')
})

check('IPv6 提示判定 + 每日自动更新判定 + 收藏迁移', () => {
  must(isIpv6Url('http://[2001:db8::1]/a.m3u8'), 'IPv6 字面量（文档保留前缀夹具）')
  must(!isIpv6Url('https://cdn.example.com/a.m3u8'), '域名不是 IPv6')
  must(liveChannelIpv6Only({lines: [{url: 'http://[::1]/a.m3u8'}]}), '全 IPv6')
  must(!liveChannelIpv6Only({lines: [{url: 'http://[::1]/a.m3u8'}, {url: 'https://x.example.com/a.m3u8'}]}), '有 IPv4 线路不提示')
  const now = new Date(2026, 11, 29, 9, 0, 0).getTime()
  const yesterday = new Date(2026, 11, 28, 9, 0, 0).getTime()
  must(liveAutoUpdateDue({source: 'https://live.example.com/a.m3u', updatedAt: yesterday}, 0, now), '昨天更新过今天到期')
  must(!liveAutoUpdateDue({source: 'https://live.example.com/a.m3u', updatedAt: now - 1000}, 0, now), '今天已更新不重复')
  must(!liveAutoUpdateDue({source: '', updatedAt: yesterday}, 0, now), '文件导入无订阅链接不自动抓')
  must(!liveAutoUpdateDue({source: 'https://live.example.com/a.m3u', updatedAt: yesterday}, now - 600000, now), '刚失败过 1 小时内不重试')
  const favs = remapLiveFavs(
    [{id: 'id1', name: '频道一', group: '央视'}, {id: 'id2', name: '频道二', group: '央视'}],
    [{id: 'id1', name: '频道一高清', group: '高清'}, {id: 'id2', name: '频道二', group: '央视'}],
    ['央视|频道一', '央视|频道二', '央视|已下架'])
  eq(favs.join(','), '高清|频道一高清,央视|频道二,央视|已下架', '收藏按 tvg-id 迁移、找不到保留')
})

check('收藏更新重映射按列表隔离：同名频道不串扰、身份变化改写', () => {
  const oldChs = [{id: 'id1', name: '频道一', group: '央视'}, {id: 'id2', name: '频道二', group: '央视'}]
  const newChs = [{id: 'id1', name: '频道一高清', group: '高清'}, {id: 'id2', name: '频道二', group: '央视'}]
  const a = {name: '直播甲', source: 'https://a.example.com/live.m3u', channels: oldChs}
  const b = {name: '直播乙', source: 'https://b.example.com/live.m3u', channels: oldChs}
  const favA = liveFavKey(a, oldChs[0])
  const favB = liveFavKey(b, oldChs[0])
  // 甲更新改名：只迁甲的收藏，乙的同名频道收藏与未迁移旧键原样保留。
  const out = remapLiveFavs(oldChs, newChs, [favA, favB, '央视|频道一'], a, a)
  eq(out[0], liveFavKey(a, newChs[0]), '本列表收藏按 tvg-id 迁到新名')
  eq(out[1], favB, '其它列表同名收藏不应被迁走')
  eq(out[2], '央视|频道一', '旧键归属不明，隔离模式下原样保留')
  // 订阅地址更换（同名更新）身份变化：本列表收藏身份段一并改写，
  // 频道消失的孤儿收藏也改归新身份，不降级成旧键。
  const a2 = {name: '直播甲', source: 'https://a2.example.com/live.m3u', channels: newChs}
  const gone = liveFavKey(a, {name: '已下架', group: '央视'})
  const out2 = remapLiveFavs(oldChs, newChs, [favA, gone, favB], a, a2)
  eq(out2[0], liveFavKey(a2, newChs[0]), '地址更换后收藏改归新身份')
  eq(out2[1], liveFavKey(a2, {name: '已下架', group: '央视'}), '孤儿收藏改归新身份保留')
  eq(out2[2], favB, '地址更换不影响其它列表收藏')
  // tvg-id 重复无法判定是哪一个频道：不乱迁，保留原键。
  const dupNew = [{id: 'id1', name: '频道甲', group: '高清'}, {id: 'id1', name: '频道乙', group: '高清'}]
  const out3 = remapLiveFavs(oldChs, dupNew, [favA], a, a)
  eq(out3[0], favA, 'tvg-id 重复时不迁移收藏')
  // 旧调用方式（不传播放列表）对新键原样保留，不误迁。
  const out4 = remapLiveFavs(oldChs, newChs, [favA])
  eq(out4[0], favA, '无列表上下文时新键原样保留')
})

check('分组归一与排序：同类合并、常用靠前', () => {
  eq(normLiveGroup('央视高清'), '央视', '央视高清')
  eq(normLiveGroup('CCTV频道'), '央视', 'CCTV')
  eq(normLiveGroup('卫视HD'), '卫视', '卫视HD')
  eq(normLiveGroup('📺 影视专区'), '影视', '影视专区')
  const gs = liveGroups([{group:'卫视'},{group:'央视高清'},{group:'CCTV'},{group:'其他'}])
  eq(gs.map(g=>g.name).join(','), '央视,卫视,其他', '归一排序')
  eq(gs[0].count, 2, '央视合并计数')
  // 英文聚合源分组映射中文（窄胶囊截断只剩首字母无区分度）
  eq(normLiveGroup('General'), '综合', 'General→综合')
  eq(normLiveGroup('News'), '新闻', 'News→新闻')
  eq(normLiveGroup('Movies'), '电影', 'Movies→电影')
  eq(normLiveGroup('Kids'), '少儿', 'Kids→少儿')
  eq(normLiveGroup('Sports'), '体育', 'Sports→体育')
  eq(normLiveGroup('Entertainment'), '娱乐', 'Entertainment→娱乐')
  eq(normLiveGroup('Undefined'), '未分类', 'Undefined→未分类')
  eq(normLiveGroup('Some Long Group'), 'SomeLongGroup', '未收录英文组保留原名')
  const en = liveGroups([{group:'General'},{group:'综合'},{group:'News'}])
  eq(en.map(g=>g.name).join(','), '综合,新闻', '英文组与中文同类合并')
  eq(en[0].count, 2, '综合合并计数')
})

check('三种源形态：无引号属性 m3u / 分组嵌套与字典 JSON / 节目单识别', () => {
  const chs = parseLivePlaylist('#EXTM3U\n#EXTINF:-1 group-title=央视 tvg-id=cctv1,频道一\nhttps://cdn.example.com/1.m3u8')
  eq(chs[0].group, '央视', '无引号 group-title')
  eq(chs[0].id, 'cctv1', '无引号 tvg-id')
  const nested = parseLiveJson([{group:'央视',channels:[{name:'频道一',url:'https://cdn.example.com/1.m3u8'}]}])
  eq(nested[0].group, '央视', '嵌套分组')
  const dict = parseLiveJson({'卫视':[{name:'频道二',url:'https://cdn.example.com/2.m3u8'}]})
  eq(dict[0].group, '卫视', '字典分组')
  must(isEpgXmlText('<?xml version="1.0"?><tv><channel id="a"><display-name>甲</display-name></channel></tv>'), 'XMLTV 识别')
  must(!isEpgXmlText('#EXTM3U\n#EXTINF:-1,甲\nhttps://cdn.example.com/1.m3u8'), 'm3u 不是节目单')
})


let failed = 0
for (const [name, ok, err] of checks) {
  if (!ok) failed++
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + err))
}
console.log('---')
console.log(`${checks.length - failed}/${checks.length} 通过`)
process.exit(failed ? 1 : 0)
