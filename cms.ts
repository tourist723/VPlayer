/** 从任意订阅 JSON 里取出全部老站源条目并转成 v2 规则。 */
// ⚠ 这一层只做纯文本/纯 JSON 解析，不发任何网络请求。
/** 归一时要剥掉的协议参数（大小写不敏感）。 */
// ============ 苹果CMS（MacCMS v10）源解析层 ============
// 订阅格式多（apiyuan / TVBox 的 sites / 本站导出的 sources），解析规则必须
// 单独成层才能离线单测；而且 Scripting 里没有 URL 类，地址拆分必须自己做。
export const CMS_QUERY_KEYS = ['ac', 'ids', 'wd', 'pg', 't', 'at', 'pagesize', 'page']
/** 拆 http(s) 地址；非 http(s) 或畸形返回 null。 */
export function parseUrlParts(raw) {
let s = String(raw == null ? '' : raw).trim()
if (!s) return null
let scheme = 'http'
const m = /^([a-z][a-z0-9+.-]*):\/\//i.exec(s)
if (m) scheme = m[1].toLowerCase()
else if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null
  // 协议后多余的斜杠要丢掉：订阅里常见 https:///host/（笔误），
  // 浏览器的 URL 解析会把它规范成 https://host/，这里保持同样行为。
s = s.replace(/^(?:[a-z][a-z0-9+.-]*:)?\/+/i, '')
if (scheme !== 'http' && scheme !== 'https') return null
const slash = s.indexOf('/')
  // 域名统一小写（等价于 new URL 的规范化），避免同一站点因大小写被当成两个源。
const host = (slash >= 0 ? s.slice(0, slash) : s).toLowerCase()
  // 主机名合法性：订阅里混着 "http://:https://xx"、"http://@site https://xx"
  // 这类脏地址，浏览器 URL 解析会直接抛错，这里同样拒收。
if (!/^[a-z0-9._-]+(?::\d{1,5})?$/i.test(host)) return null
let rest = slash >= 0 ? s.slice(slash) : '/'
if (!host) return null
const hi = rest.indexOf('#')
if (hi >= 0) rest = rest.slice(0, hi)
const qi = rest.indexOf('?')
const path = qi >= 0 ? rest.slice(0, qi) : rest
const query = qi >= 0 ? rest.slice(qi + 1) : ''
return { scheme, host, path, query }
    /* 保留原串 */
}
export function parseQueryPairs(query) {
const out = []
String(query || '').split('&').forEach(seg => {
if (!seg) return
const ei = seg.indexOf('=')
const k = ei >= 0 ? seg.slice(0, ei) : seg
const v = ei >= 0 ? seg.slice(ei + 1) : ''
try {
out.push([decodeURIComponent(k), decodeURIComponent(v)])
} catch (e) {
out.push([k, v])
}
})
return out
}
export function buildQuery(pairs) {
return pairs.map(p => encodeURIComponent(p[0]) + '=' + encodeURIComponent(p[1])).join('&')
}
function urlHasAc(u) {
const p = parseUrlParts(u)
if (!p) return /[?&]ac=/i.test(String(u || ''))
return parseQueryPairs(p.query).some(pair => pair[0].toLowerCase() === 'ac')
}
/** 看起来像苹果CMS v10 接口（path 里有 api.php / provide/vod，或自带 ac= 参数）。 */
export function isCmsApiUrl(raw) {
const p = parseUrlParts(String(raw == null ? '' : raw))
if (!p) return false
const path = (p.path || '').toLowerCase()
if (path.indexOf('api.php') >= 0 || path.indexOf('provide/vod') >= 0) return true
return urlHasAc(p.scheme + '://' + p.host + p.path + (p.query ? '?' + p.query : ''))
}
/**
 * 把订阅/站点给的接口地址归一成「基地址」。
 *
 * 例：http://api.example.com/api.php/provide/vod?ac=detail&wd= → http://api.example.com/api.php/provide/vod
 *     只剥协议参数，其余 query（token 之类）保留；path 里带 {cate} 模板的拒收。
 */
export function cmsBaseFromApi(raw) {
const s = String(raw == null ? '' : raw).trim().replace(/^['"]+|['"]+$/g, '')
if (!s) return ''
const p = parseUrlParts(s)
if (!p) return ''
let decoded = p.path
try {
decoded = decodeURIComponent(decoded)
} catch (e) {
}
if (/[{}]/.test(p.path) || /[{}]/.test(decoded)) return ''
const kept = parseQueryPairs(p.query).filter(pair => {
if (CMS_QUERY_KEYS.indexOf(pair[0].toLowerCase()) >= 0) return false
return !/[{}]/.test(pair[0]) && !/[{}]/.test(pair[1])
})
return p.scheme + '://' + p.host + p.path + (kept.length ? '?' + buildQuery(kept) : '')
}
export function firstStr() {
for (let i = 0; i < arguments.length; i++) {
const v = arguments[i]
if (typeof v === 'string' && v.trim()) return v.trim()
}
return ''
}
/** 组合请求头（只收 UA / Referer，避免把订阅里的任意字段当头发出去）。 */
function mkHeaders(ua, referer) {
  // 播放页真实流多藏在第三方 iframe 且加密；通用引擎不臆造地址（与早期实现一致）。
const h = {}
const u = String(ua == null ? '' : ua).trim()
const r = String(referer == null ? '' : referer).trim()
if (u) h['User-Agent'] = u
if (r) h['Referer'] = r
return Object.keys(h).length ? h : undefined
}
/** 模板参数名别名（与 runtime.py 的 TPL_ALIASES 同口径）。 */
const TPL_ALIASES = { wd: ['wd', 'key', 'keyword', 'keywords', 'search', 'name'], ids: ['ids', 'id', 'vid', 'vod_id'] }
/** 只有半套地址的官链：把 ?wd= 换成 ?ids=（或反过来）当另一半模板。 */
function tplSwap(url, from, to) {
const s = String(url || '').trim()
if (!s) return ''
const fromAl = TPL_ALIASES[from] || [from]
const toName = (TPL_ALIASES[to] || [to])[0]
let out = s
for (const a of fromAl) out = out.replace(new RegExp('\\{' + a + '\\}', 'gi'), '{' + toName + '}')
if (out !== s) return out
const p = parseUrlParts(s.startsWith('//') ? 'http:' + s : s)
if (!p) return ''
const pairs = parseQueryPairs(p.query)
let hit = false
for (let i = 0; i < pairs.length; i++) {
const k = pairs[i][0]
if (!hit && String(pairs[i][1]).trim() === '' && fromAl.indexOf(k.toLowerCase()) >= 0) {
pairs[i] = [toName, pairs[i][1]]
hit = true
}
}
if (!hit) return ''
return p.scheme + '://' + p.host + p.path + (pairs.length ? '?' + buildQuery(pairs) : '')
}
/**
 * 地址类型：ac=标准苹果CMS协议；tpl=自定义模板（?wd= / ?ids= / 占位符）。
 * 判据不能只看有没有 ac：没有查询串的地址是标准基地址，不是模板。
 */
function apiKind(u) {
const s = String(u || '')
if (urlHasAc(s)) return 'ac'
const p = parseUrlParts(s.startsWith('//') ? 'http:' + s : s)
if (!p) return 'tpl'
return p.query && p.query !== '?' ? 'tpl' : 'ac'
}
/**
 * 订阅里的接口条目（searchurl/detailurl）的请求规格识别，三种官链变体区别对待：
 *   1. 纯模板接口（iyf / 人人）：两个地址都不带 ac，只认 ?wd= / ?ids=
 *   2. 双基地址（官链|Mac）：详情走另一个只认 ids 的别名
 *   3. 半套地址：按同脚本常用参数（wd/ids）推另一半模板
 */
/**
 * 归一化订阅条目里的 URL。真实订阅存在各种怪癖：
 *   ":https://api.example.com/..." —— 模板残留的前导冒号
 *   "https://api.example.com/..." 外层带引号、前后空格
 *   " http://... " 首尾空白
 * 只做安全清洗（去空白/引号/前导冒号），不拼协议、不补全 host。
 */
export function normalizeApiUrl(raw) {
let s = String(raw == null ? '' : raw).trim().replace(/^['"\s]+|['"\s]+$/g, '')
s = s.replace(/^:+(?=(?:https?|\/\/):?\/?\/?)/i, '')
return s
}
export function apiSpecOf(it) {
if (!it || typeof it !== 'object' || Array.isArray(it)) return null
const s = normalizeApiUrl(firstStr(it.searchurl, it.searchUrl))
const d = normalizeApiUrl(firstStr(it.detailurl, it.detailUrl))
const useS = !!s && /^(?:https?:)?\/\//i.test(s)
const useD = !!d && /^(?:https?:)?\/\//i.test(d)
if (!useS && !useD) return null
const sBase = useS ? cmsBaseFromApi(s) : ''
const dBase = useD ? cmsBaseFromApi(d) : ''
const sKind = useS && sBase ? apiKind(s) : ''
const dKind = useD && dBase ? apiKind(d) : ''
if (!sBase && !dBase) return null
if (!sBase) {
return dKind === 'tpl'
? { base: dBase, search: tplSwap(d, 'ids', 'wd'), detail: d, searchOnly: true }
: { base: dBase, search: '', detail: '', searchOnly: false }
}
if (!dBase) {
return sKind === 'tpl'
? { base: sBase, search: s, detail: tplSwap(s, 'wd', 'ids'), searchOnly: true }
: { base: sBase, search: '', detail: '', searchOnly: false }
}
if (sKind === 'tpl' && dKind === 'tpl') return { base: sBase, search: s, detail: d, searchOnly: true }
const base = sKind === 'ac' ? sBase : dBase
const spec = { base, search: sKind === 'tpl' ? s : '', detail: dKind === 'tpl' ? d : '', searchOnly: false }
if (sKind === 'ac' && dKind === 'ac' && sBase !== dBase) spec.detail = d
return spec
}
/**
 * 解析订阅/配置，产出可直接使用的 CMS 源（按基地址去重）。
 * 识别形态：[…] / {apiyuan:[…]} / {sites:[…]} / {sources:[…]} / 单对象 / 嵌套 {data|config|list}。
 */
// ============ 老站源条目 → website_v2 规则 ============
// 字段映射：容器推导 / 相对 XPath / 搜索模板 / 分组选集。
// 早期实现在浏览器里用 new URL；Scripting 没有 URL 类，siteRoot 改用 parseUrlParts。
/**
 * 判定老站源条目。
 *
 * 第三方订阅里的这类条目有两种形态，都不能漏：
 *   1. 有 websearchurl（可搜索站）：websearchurl 是搜索页 URL，searchname/searchid 是 XPath；
 *   2. 无 websearchurl（仅详情站）：只有 searchUrl + searchid（详情 URL 模板，含 #/## 占位）
 *      + detaillist/detailjs 详情 XPath。早期实现的硬条件会漏掉这一整类，
 *      实际占整份订阅的相当一部分。这里放宽：只要有详情 XPath 或 XPath 字段即认。
 * 有小写 searchurl/detailurl/api 的仍是苹果CMS条目，交给 CMS 通道。
 *
 * 注意：zhanyuan / apiyuan / sites 是订阅文件里的既有字段名，属于兼容协议，
 * 不是本项目的命名。
 */
export function isLegacySource(entry) {
if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
if (entry.searchurl || entry.detailurl || entry.api) return false
const hasDetail = typeof entry.detaillist === 'string' && entry.detaillist.trim().length > 0
const hasSearchXPath = /^\s*\/\//.test(String(entry.searchname || '')) || /^\s*\/\//.test(String(entry.searchid || ''))
const hasSearchURL = /^https?:\/\//i.test(firstStr(entry.websearchurl))
if (!hasDetail && !hasSearchXPath && !hasSearchURL) return false
  // 至少要有站台地址或详情 XPath，避免把无关对象误判成站源
return hasDetail || hasSearchXPath || hasSearchURL
}
function elementPath(xp) {
return String(xp == null ? '' : xp).trim()
.replace(/\/text\(\)\s*$/, '')
.replace(/\/@[A-Za-z_][\w:.-]*\s*$/, '')
.trim()
}
/** 从字段 XPath 拆出「元素路径」和「属性名」，用于封面多属性兜底。 */
function fieldAttrPath(xp) {
const s = String(xp == null ? '' : xp).trim()
const m = s.match(/^(.*)\/@([A-Za-z_][\w:.-]*)\s*$/)
if (m) return { path: m[1].trim(), attr: m[2] }
return { path: elementPath(s), attr: '' }
}
/** 推导「一条搜索结果」的容器 XPath（与早期实现一致）。 */
export function deriveItemSelector(fields) {
const pic = elementPath(fields.pic)
if (pic) {
const at = pic.search(/\/li\b/)
if (at >= 0) return pic.slice(0, at + 3)
}
const id = elementPath(fields.id)
if (id.startsWith('//')) return id + '/..'
const name = elementPath(fields.name)
if (name.startsWith('//')) return name + '/..'
return ''
}
/**
 * 把整页绝对 XPath 改成相对列表项求值。
 * 早期实现的 relXPath 只处理「字段以 itemSel 开头」和「字段是 //…」两种，
 * 但第三方订阅里 deriveItemSelector 常产出以 `/..` 结尾的容器（如
 * `//div[@class=&&&module-card-item-title&&&]/a/..`），而字段是
 * `//div[...]/a/strong/text()` —— 两者前缀不同（`/a/..` vs `/a/`），
 * 早期实现会生成 `.//div[...]/a/strong/text()`，在 div 节点上求值恒为空，
 * 表现为「源导入了但搜索 0 条」。这里把 `/..` 剥掉再比前缀，产出 `./strong/text()`。
 */
export function relXPath(sel, itemSel) {
const s = String(sel == null ? '' : sel).trim()
if (!s) return ''
const bases = [itemSel]
  // 容器是 `.../a/..` 时，实际节点是 a 的父元素；字段路径里仍含 `/a`，
  // 所以要把末尾两段 `/a/..` 一起剥掉再比前缀：
  //   itemSel=//div/a/..  字段=//div/a/strong/text()  →  ./a/strong/text()
if (itemSel && /\/\.\.$/.test(itemSel)) bases.push(itemSel.replace(/\/[^\/]+\/\.\.$/, ''))
for (const base of bases) {
if (base && s.startsWith(base)) {
const rest = s.slice(base.length)
return rest ? '.' + rest : '.'
}
}
if (s.startsWith('//')) return '.' + s
return s
}
function searchTemplate(raw) {
const s = String(raw == null ? '' : raw).trim()
if (!s) return ''
if (/\{(?:keyword|wd|q|k|word)[^}]*\}/i.test(s)) return s
if (/[=?&]$/.test(s)) return s + '{keyword:url}'
if (s.includes('?')) return s + '&wd={keyword:url}'
return s + '?wd={keyword:url}'
}
function siteRoot(entry) {
const direct = firstStr(entry.searchUrl, entry.searchurl)
if (/^https?:\/\//i.test(direct)) {
const p = parseUrlParts(direct)
if (p) return p.scheme + '://' + p.host
}
const p = parseUrlParts(firstStr(entry.websearchurl))
return p ? p.scheme + '://' + p.host : ''
}
/** 单条老站源 → website_v2 规则。 */
export function legacyToRule(entry, opts = {}) {
if (!isLegacySource(entry)) return null
const root = siteRoot(entry)
const name = firstStr(entry.name) || String(opts.name || '') || ('站源' + (opts.index != null ? opts.index + 1 : ''))
const ua = firstStr(entry.searchUA, entry.playUA)
const playUA = firstStr(entry.playUA) || ua
  // searchid 有两种语义：XPath（//div/a/@href，搜索结果 id）与详情 URL 模板
  //（http://host/detail/#.html，仅详情站）。后者必须以 http 开头、含 # 占位，
  // 绝不能当 XPath 塞进规则（否则 relXPath 变成 .//http://… 必然 0 结果）。
const isFieldXPath = (v) => {
const s = String(v == null ? '' : v).trim()
if (!s || /^https?:\/\//i.test(s)) return false
return /^(\/\/|\.\/|\/)/.test(s)
}
const fields = {
name: isFieldXPath(entry.searchname) ? String(entry.searchname).trim() : '',
id: isFieldXPath(entry.searchid) ? String(entry.searchid).trim() : '',
pic: isFieldXPath(entry.searchpic) ? String(entry.searchpic).trim() : '',
remark: isFieldXPath(entry.searchstarr) ? String(entry.searchstarr).trim() : '',
}
const itemSelector = deriveItemSelector(fields)
const rel = (v) => relXPath(v, itemSelector)
  // 没有 websearchurl 的「仅详情站」不生成 search 段；v2 引擎会把它当不可搜源
  //（searchContent 直接返回空），全源搜索时跳过而不误报失败。
const searchURL = searchTemplate(entry.websearchurl)
const search = { url: searchURL, method: 'GET', response: 'html' }
if (itemSelector) search.itemSelector = itemSelector
if (fields.name) search.title = { selector: rel(fields.name), attribute: 'text' }
if (fields.id) search.id = { selector: rel(fields.id), attribute: 'href', transforms: [{ type: 'absoluteURL' }] }
  // 封面兜底：订阅里的 searchpic 常写死 //img/@data-original，站点换成
  // data-src / src 就取空。保留原 XPath 作主选择器，再按元素路径换属性兜底，
  // 最后用容器内第一张 img 兜底。v2 引擎的 fallbacks 会继承 absoluteURL。
if (fields.pic) {
const cp = fieldAttrPath(fields.pic)
const elem = rel(cp.path)
search.cover = {
selector: rel(fields.pic),
attribute: 'src',
transforms: [{ type: 'absoluteURL' }],
fallbacks: [
{ selector: elem + '/@data-src', attribute: 'src' },
{ selector: elem + '/@data-original', attribute: 'src' },
{ selector: elem + '/@src', attribute: 'src' },
{ selector: './/img/@data-original', attribute: 'src' },
{ selector: './/img/@data-src', attribute: 'src' },
{ selector: './/img/@src', attribute: 'src' },
],
}
}
if (fields.remark) search.remark = { selector: rel(fields.remark), attribute: 'text' }
  // 早期实现兜底取页面第一个 h1；这里扩展支持订阅里的 detailtitle（没有则与早期实现相同）。
const detail = {
url: '{detailURL}',
method: 'GET',
response: 'html',
title: { selector: firstStr(entry.detailtitle) || '//h1//text()', attribute: 'text' },
}
const playback = {}
const groupSel = String(entry.detaillist == null ? '' : entry.detaillist).trim()
if (groupSel) playback.episodeGroupSelector = groupSel
  // 有的订阅把 detailxl 直接写成选择器字符串（不是 field 对象）；v2 引擎的 _as_field 会归一化。
if (firstStr(entry.detailxl)) playback.episodeGroupName = firstStr(entry.detailxl)
  // detailjs/detailjsurl 虽写成绝对 XPath，语义上是在每个 detaillist 容器里求值。
if (firstStr(entry.detailjs)) {
playback.episodeName = { selector: relXPath(firstStr(entry.detailjs), groupSel), attribute: 'text' }
}
if (firstStr(entry.detailjsurl)) {
playback.episodeURL = {
selector: relXPath(firstStr(entry.detailjsurl), groupSel),
attribute: 'href',
transforms: [{ type: 'absoluteURL' }],
}
}
const h = {}
if (playUA) h['User-Agent'] = playUA
if (root) h.Referer = root + '/'
if (Object.keys(h).length) playback.headers = h
const rule = {
schema: 'any.website-source/v2',
type: 'website_v2',
name,
siteURL: root || firstStr(entry.websearchurl),
categories: [],
detail,
playback,
}
  // 仅详情站：search 段留空 URL，v2 引擎 searchContent 会直接返回空列表，
  // 桥侧据此把它记为「不可搜」跳过，不再每次全源搜索都去请求必然失败的 URL。
rule.search = searchURL ? search : { url: '', method: 'GET', response: 'html' }
if (ua) rule.siteHeaders = { 'User-Agent': ua }
return rule
}
export function expandCmsSources(data, fallbackName) {
const fallback = String(fallbackName == null ? '' : fallbackName).trim() || 'CMS 源'
const out = []
const seen = {}
const push = (name, api, ua, referer, tpl) => {
const base = cmsBaseFromApi(api)
if (!base) return
const key = base.toLowerCase()
if (seen[key]) return
seen[key] = true
const item = {
name: String(name == null ? '' : name).trim() || fallback,
type: 'cms',
url: base,
headers: mkHeaders(ua, referer),
cmsSearch: '',
cmsDetail: '',
cmsSearchOnly: false
}
if (tpl) {
if (tpl.search) item.cmsSearch = tpl.search
if (tpl.detail) item.cmsDetail = tpl.detail
if (tpl.searchOnly) item.cmsSearchOnly = true
}
out.push(item)
}
const pushApi = (it, idx, multi) => {
if (!it || typeof it !== 'object') return
const spec = apiSpecOf(it)
const api = (spec && spec.base) || firstStr(it.detailurl, it.searchurl, it.api, it.url)
const name = firstStr(it.name, it.title) || (multi && idx != null ? fallback + String(idx + 1) : fallback)
push(name, api, firstStr(it.detailua, it.searchua, it.ua), firstStr(it.detailreferer, it.referer), spec)
}
const restoreSpec = it => {
const s = firstStr(it.cmsSearch)
const d = firstStr(it.cmsDetail)
if (!s && !d) return null
return { search: s, detail: d, searchOnly: it.cmsSearchOnly === true }
}
const pushSite = (it, idx, multi) => {
if (!it || typeof it !== 'object') return
    // 站点合集里 type 的常见口径：0=XML 接口、1=JSON 接口（都是苹果CMS协议，
    // 本脚本都能跑）；3=JAR/spider 驱动（api 是类名不是地址），不支持、跳过。
const type = it.type === undefined || it.type === null ? '' : String(it.type).trim()
if (type && type !== '0' && type !== '1') return
    // api 的别名字段：apiUrl / url / address；有的合集把接口地址放在 ext 字符串里。
const extUrl = typeof it.ext === 'string' && /^https?:\/\//i.test(it.ext.trim()) ? it.ext.trim() : ''
const api = normalizeApiUrl(firstStr(it.api, it.apiUrl, it.url, it.address, extUrl))
if (!api || !/^(?:https?:)?\/\//i.test(api)) return
if (!type && !isCmsApiUrl(api)) return
const fb = multi && idx != null ? fallback + String(idx + 1) : fallback
const ua = firstStr(it.ua, it.userAgent, it.headers && (it.headers['User-Agent'] || it.headers['user-agent']))
const referer = firstStr(it.referer, it.headers && (it.headers.Referer || it.headers.referer))
push(firstStr(it.name, it.title, it.key) || fb, api, ua, referer)
}
const pushOwn = (it, idx) => {
push(
firstStr(it.name) || fallback + String(idx + 1),
it.url,
firstStr(it.headers && it.headers['User-Agent'], it.headers && it.headers['user-agent']),
firstStr(it.headers && it.headers['Referer'], it.headers && it.headers['referer']),
restoreSpec(it)
)
}
  /** 判断一个 JSON 对象是否是老站源条目。 */
const isLegacyEntry = (it) => {
if (!it || typeof it !== 'object') return false
    // 有 searchurl/detailurl/api 的交给 CMS 通道
if (it.searchurl || it.detailurl || it.api) return false
if (!firstStr(it.websearchurl)) return false
return typeof it.searchname === 'string' || typeof it.searchid === 'string' || typeof it.detaillist === 'string'
}
  /** 老站源条目转成 website_v2 规则。 */
const seenLegacy = {}
const pushLegacy = (it, idx, multi) => {
if (!isLegacyEntry(it)) return
const name = firstStr(it.name, it.title) || (multi && idx != null ? fallback + String(idx + 1) : fallback)
const rule = legacyToRule(it, { name, index: multi && idx != null ? idx : null })
if (!rule) return
    // 合集里同一站可能在多个分组重复出现：按站址+名称去重，计数才与源库一致。
const key = String(rule.siteURL || '').toLowerCase() + '|' + name.toLowerCase()
if (seenLegacy[key]) return
seenLegacy[key] = true
out.push({ name, type: 'website_v2', url: rule.siteURL || '', rule })
}
const seenRule = {}
const pushRule = (it, idx, multi) => {
const rule = it && typeof it === 'object' ? (it.rule && typeof it.rule === 'object' ? it.rule : it) : null
if (!rule || (rule.schema !== 'any.website-source/v2' && String(rule.type || '') !== 'website_v2')) return false
const name = firstStr(it.name, rule.name) || (multi && idx != null ? fallback + String(idx + 1) : fallback)
const key = String(rule.siteURL || '').toLowerCase() + '|' + name.toLowerCase()
if (seenRule[key]) return true
seenRule[key] = true
out.push({ name, type: 'website_v2', url: rule.siteURL || '', rule })
return true
}
  // 站点合集的容器形态很多，统一递归展开（深度上限防环/防爆）：
  //   数组容器：sites / apiyuan / zhanyuan / sources / data / list / items /
  //             children / collection(s) / groups / categories …
  //   对象映射：api_site / sites 写成 {名称或域名: {api…}}，或 {分组: [站点…]}
  //   嵌套合集：数组里混着 {name, sites:[…]} 这样的子合集
  // 同一站点在多个分组重复出现时靠 push/pushLegacy/pushRule 的去重收敛，
  // 展开计数与最终入库计数同口径。
const ARRAY_KEYS = ['zhanyuan', 'apiyuan', 'sites', 'site', 'sources', 'children',
'collection', 'collections', 'groups', 'categories', 'items', 'list', 'data', 'config']
const dispatch = (it, i, multi, depth) => {
if (!it || typeof it !== 'object') return
if (Array.isArray(it)) { walk(it, depth + 1); return }
if (isLegacyEntry(it)) { pushLegacy(it, i, multi); return }
if (pushRule(it, i, multi)) return
if (String(it.type || '') === 'cms' && firstStr(it.url)) { pushOwn(it, i); return }
if (it.detailurl || it.searchurl) { pushApi(it, i, multi); return }
if (it.api || it.apiUrl || it.address || (it.url && isCmsApiUrl(it.url))) { pushSite(it, i, multi); return }
    // 既不是站源也不是接口条目：可能是子合集容器，递归进去。
walk(it, depth + 1)
}
const walk = (j, depth) => {
if (!j || depth > 6) return
if (Array.isArray(j)) {
const multi = j.length > 1
j.forEach((it, i) => dispatch(it, i, multi, depth))
return
}
if (typeof j !== 'object') return
    // 单条站点/规则对象先认，避免把它的字段当容器再展开一遍。
if (isLegacyEntry(j)) { pushLegacy(j, null, false); return }
if (pushRule(j, null, false)) return
if (j.detailurl || j.searchurl) { pushApi(j); return }
if (String(j.type || '') === 'cms' && firstStr(j.url)) { pushOwn(j, null); return }
let hit = false
for (const k of ARRAY_KEYS) {
if (Array.isArray(j[k]) && j[k].length) { walk(j[k], depth + 1); hit = true }
}
    // 对象映射形态：api_site 是 {域名: {name, api}}；也有合集把 sites 写成
    // {站点名: {api…}} 或 {分组名: [站点…]}。逐个值看形态分流。
for (const k of ['api_site', 'sites', 'site', 'sources']) {
const v = j[k]
if (!v || typeof v !== 'object' || Array.isArray(v)) continue
Object.keys(v).forEach((name, i) => {
const it = v[name]
if (Array.isArray(it)) { walk(it, depth + 1); hit = true }
else if (it && typeof it === 'object') {
dispatch({ ...it, name: firstStr(it.name, it.title) || name }, i, true, depth)
hit = true
}
})
}
if (hit) return
if (j.api || j.apiUrl || j.address) { pushSite(j); return }
    // 兜底：{分组名: [站点…]} / {任意键: {sites:[…]}} 这类无固定字段名的合集，
    // 只往数组和「含已知容器键」的对象里走，不钻 headers 之类的普通字段。
for (const k of Object.keys(j)) {
const v = j[k]
if (Array.isArray(v) && v.length && v.some(it => it && typeof it === 'object')) walk(v, depth + 1)
else if (v && typeof v === 'object' && ARRAY_KEYS.some(ak => Array.isArray(v[ak]))) walk(v, depth + 1)
else if (v && typeof v === 'object' && (v.api || v.detailurl || v.searchurl)) {
dispatch({ ...v, name: firstStr(v.name, v.title) || k }, null, true, depth)
}
}
}
walk(data, 0)
return out
}
/** 绝对化候选地址（相对路径按 base 解析），非 http(s) 一律丢。 */
export function absUrl(raw, base) {
const s = String(raw == null ? '' : raw).trim()
if (!s || s.startsWith('#') || /^(javascript|data|mailto|tel):/i.test(s)) return ''
if (/^\/\//.test(s)) return 'https:' + s
if (/^https?:\/\//i.test(s)) return s
if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return ''
if (!base) return ''
const b = parseUrlParts(base)
if (!b) return ''
if (s.startsWith('/')) return b.scheme + '://' + b.host + s
const dir = b.path.replace(/[^/]*$/, '')
return b.scheme + '://' + b.host + dir + s
}
/** 看起来像「订阅文件」的链接（目录页里的直链）。 */
export const SUB_FILE_RE = /\.(json|txt|list|m3u)(?:$|[?#])/i
/** TVBox / CatVod 多仓：{urls:[…]} 的子仓地址。 */
export function subscriptionChildren(data) {
const out = []
if (!data || typeof data !== 'object') return out
  // 多仓子仓列表的字段名各家不一：urls 最常见，也有 subscriptions / warehouses。
const arr = ['urls', 'subscriptions', 'warehouses', 'stores']
.map(k => data[k]).find(v => Array.isArray(v) && v.length)
if (!arr) return out
const seen = {}
arr.forEach(it => {
let url = ''
let nm = ''
if (typeof it === 'string') url = it.trim()
else if (it && typeof it === 'object') {
url = firstStr(it.url, it.api, it.apiUrl, it.sub, it.link)
nm = firstStr(it.name, it.title)
}
if (url && !seen[url]) { seen[url] = true; out.push({ name: nm, url }) }
})
return out
}
/**
 * 从目录网页（HTML）里找出「可能装着订阅列表」的目标。
 *   apis：页面脚本里的数据接口（fetch / axios / $.get / $.ajax），只收同源地址；
 *   links：<a href> 里像订阅文件的直链。
 */
export function extractDirectoryTargets(html, baseUrl) {
const text = String(html == null ? '' : html)
const base = String(baseUrl == null ? '' : baseUrl).trim()
const apis = []
const links = []
const bp = parseUrlParts(base)
const origin = bp ? bp.scheme + '://' + bp.host : ''
const addApi = raw => {
const a = absUrl(raw, base)
if (!a || apis.indexOf(a) >= 0) return
if (/\.(css|js|png|jpg|jpeg|gif|svg|webp|woff2?|ttf|ico)(?:$|[?#])/i.test(a)) return
if (origin) {
const ap = parseUrlParts(a)
if (!ap || ap.scheme + '://' + ap.host !== origin) return
}
if (apis.length < 8) apis.push(a)
}
const addLink = raw => {
const a = absUrl(raw, base)
if (!a || !SUB_FILE_RE.test(a) || links.indexOf(a) >= 0) return
if (links.length < 200) links.push(a)
}
const reApi = [
/(?:fetch|axios(?:\.(?:get|post))?|\$\.(?:getJSON|get|post))\s*\(\s*['"]([^'"<>]{1,500})['"]/gi,
/\.ajax\s*\(\s*(?:\{[\s\S]{0,240}?)?url\s*:\s*['"]([^'"<>]{1,500})['"]/gi,
/url\s*:\s*['"]([^'"<>]{1,500}?(?:\.php|\.json|\/api\/)[^'"<>]{0,300})['"]/gi
]
for (const re of reApi) {
let m
while ((m = re.exec(text))) addApi(m[1])
}
const reHref = /<a\s[^>]*href\s*=\s*['"]([^'"<>]{1,500})['"]/gi
let h
while ((h = reHref.exec(text))) addLink(h[1])
return { apis, links }
}
/**
 * 目录接口返回的 JSON → 可勾选的订阅项 {name,url}。
 * 兼容 [ {name,url} ] / {data:[…]} / {list:[…]} / {items:[…]} / {urls:[…]}。
 */
export function directoryItems(data) {
let arr = null
if (Array.isArray(data)) arr = data
else if (data && typeof data === 'object') {
for (const k of ['data', 'list', 'items', 'urls', 'sites']) {
if (Array.isArray(data[k])) {
arr = data[k]
break
}
}
}
if (!arr) return []
const out = []
const seen = {}
for (const it of arr) {
let url = ''
let nm = ''
if (typeof it === 'string') url = it.trim()
else if (it && typeof it === 'object') {
url = firstStr(it.url, it.link, it.api, it.apiUrl, it.searchurl, it.detailurl, it.sub)
nm = firstStr(it.name, it.title, it.label)
}
const a = absUrl(url, '')
if (!a || seen[a]) continue
seen[a] = true
out.push({ name: nm || a, url: a })
}
return out
}

// ============ CMS 前端运行器（原 cmsrun.ts，2026-12-26 合并减少文件数/import 层级） ============
// 错误分两类：
// - CmsFallbackError：网络层失败（连不上/超时/HTTP 403·429·5xx/非 JSON
//   挑战页），调用方应回退 Python 通道再试一次；
// - 普通 Error：站点明确返回的业务错误（msg、搜索禁用、影片不存在等），
//   换通道结果一样，不回退，避免双倍请求。
// ============ 苹果CMS 前端运行器（原生 fetch 通道） ============
// 与 runtime.py 的 _CmsSpider 同口径：同样的请求 URL、同样的归一化、
// 同样的错误文案。区别只在网络通道——这里由注入的 fetchFn 发请求
// （宿主原生 fetch，URLSession 浏览器级 TLS 指纹），Python urllib 的
// 指纹会被不少站点掐连接/握手超时。Python 源不走这里，保持现状。
export type CmsMeta = {
name: string
url: string
headers?: Record<string, string>
cmsSearch?: string
cmsDetail?: string
cmsSearchOnly?: boolean
}
export type CmsFetchResult = {status: number; text: string; url: string}
export type CmsFetchFn = (url: string, headers: Record<string, string>, timeoutMs: number) => Promise<CmsFetchResult>
export class CmsFallbackError extends Error {
fallback = true
constructor(message: string) { super(message) }
}
export function isCmsFallback(e: any): boolean {
return !!(e && (e as any).fallback === true)
}
const DEFAULT_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
// TPL_ALIASES 与上方解析层共用同一份定义（合并前两文件各有一份同值定义）。
const SEARCH_FORBID_RE = /forbid|not\s*allowed|not\s*support|unsupported|disabled?|禁止|不支持|未开放|不允许/i
function txt(v: any): string {
return v == null ? '' : String(v).trim()
}
/**
 * 从源文件正文认出 CMS meta；不是 CMS 源（v2 规则/老站源/陌生 JSON）返回 null。
 * 落盘形态 {sources:[{name,type:'cms',url,headers,cmsSearch,…}]}，
 * 也认扁平条目与订阅形态（与 runtime _expand_metas 取第一条 CMS 同口径）。
 */
export function cmsMetaFromBody(body: string, fallbackName: string): CmsMeta | null {
let parsed: any = null
try { parsed = JSON.parse(String(body || '')) } catch (e) { return null }
if (!parsed || typeof parsed !== 'object') return null
if (!Array.isArray(parsed)) {
if (parsed.schema === 'any.website-source/v2' || parsed.type === 'website_v2' || parsed.type === 'generic_web') return null
if (parsed.zhanyuan && !Array.isArray(parsed.zhanyuan) && typeof parsed.zhanyuan === 'object') return null
}
let entries: any[] = []
try { entries = expandCmsSources(parsed, fallbackName || 'CMS 源') } catch (e) { return null }
const hit = entries.find((x: any) => x && x.type === 'cms' && txt(x.url))
if (!hit) return null
const meta: CmsMeta = {name: txt(hit.name) || fallbackName || 'CMS 源', url: txt(hit.url)}
if (hit.headers && typeof hit.headers === 'object') meta.headers = hit.headers
if (txt(hit.cmsSearch)) meta.cmsSearch = txt(hit.cmsSearch)
if (txt(hit.cmsDetail)) meta.cmsDetail = txt(hit.cmsDetail)
if (hit.cmsSearchOnly === true) meta.cmsSearchOnly = true
return meta
}
/** 在基地址上追加协议参数（已有同名参数先剔除，与 _with_params 同口径）。 */
export function cmsWithParams(base: string, params: Record<string, any>): string {
const p = parseUrlParts(base)
if (!p) return base
const keys = new Set(Object.keys(params).map(k => k.toLowerCase()))
const pairs = parseQueryPairs(p.query).filter(pair => !keys.has(pair[0].toLowerCase()))
for (const k of Object.keys(params)) {
const v = params[k]
if (v != null && String(v) !== '') pairs.push([k, String(v)])
}
return p.scheme + '://' + p.host + p.path + (pairs.length ? '?' + buildQuery(pairs) : '')
}
/** 自定义接口模板拼 URL（占位符 / 空值参数两种写法，与 _tpl_url 同口径）。 */
export function cmsTplUrl(tpl: string, key: string, value: string, pg = 1): string {
let s = txt(tpl).replace(/^['"]+|['"]+$/g, '')
if (!s) return ''
if (s.indexOf('://') < 0) {
if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return ''
s = 'http://' + s.replace(/^\/+/, '')
}
const p = parseUrlParts(s)
if (!p) return ''
const raw = txt(value)
if (!raw) return ''
const quoted = encodeURIComponent(raw)
if (s.indexOf('{') >= 0) {
let out = s
for (const alias of TPL_ALIASES[key] || [key]) {
out = out.replace(new RegExp('\\{' + alias + '\\}', 'gi'), quoted)
}
out = out.replace(/\{(?:pg|page)\}/gi, String(Math.max(1, Math.floor(Number(pg) || 1))))
if (out.indexOf('{') >= 0 || out.indexOf('}') >= 0) return ''
const hi = out.indexOf('#')
return hi >= 0 ? out.slice(0, hi) : out
}
const aliases = (TPL_ALIASES[key] || [key]).map(a => a.toLowerCase())
const pairs = parseQueryPairs(p.query)
let filled = false
const outPairs = pairs.map(pair => {
if (!filled && aliases.indexOf(pair[0].toLowerCase()) >= 0 && txt(pair[1]) === '') {
filled = true
return [pair[0], raw]
}
return pair
})
if (!filled) {
for (let i = outPairs.length - 1; i >= 0; i--) {
if (txt(outPairs[i][1]) === '') { outPairs[i] = [outPairs[i][0], raw]; filled = true; break }
}
}
if (!filled) outPairs.push([key, raw])
return p.scheme + '://' + p.host + p.path + (outPairs.length ? '?' + buildQuery(outPairs) : '')
}
function pgInt(v: any): number {
const n = parseInt(String(v == null ? '' : v).trim(), 10)
return Number.isFinite(n) && n >= 1 ? n : 1
}
export function cmsPageMeta(res: any, pg: number): {page: number; pagecount: number; total: number} {
const page = pgInt((res && res.page) || pg)
let total = parseInt(String((res && res.total) || 0), 10)
if (!Number.isFinite(total)) total = 0
let pcount = res ? res.pagecount : null
if (pcount == null) {
let limit = parseInt(String((res && res.limit) || 0), 10)
if (!Number.isFinite(limit)) limit = 0
pcount = total && limit ? Math.floor(total / limit) + 1 : 1
}
pcount = parseInt(String(pcount), 10)
if (!Number.isFinite(pcount)) pcount = 1
return {page, pagecount: Math.max(1, pcount), total}
}
export function cmsNormCategories(cls: any): Array<{type_id: string; type_name: string}> {
const out: Array<{type_id: string; type_name: string}> = []
let list = cls
if (list && typeof list === 'object' && !Array.isArray(list)) list = [list]
if (!Array.isArray(list)) return out
for (const it of list) {
if (!it || typeof it !== 'object') continue
const tid = it.type_id != null ? it.type_id : it.id
if (tid == null || txt(tid) === '') continue
out.push({type_id: txt(tid), type_name: txt(it.type_name || it.name)})
}
return out
}
export function cmsNormList(lst: any): any[] {
const out: any[] = []
if (!Array.isArray(lst)) return out
for (const it of lst) {
if (!it || typeof it !== 'object' || Array.isArray(it)) continue
const vid = it.vod_id != null ? it.vod_id : it.id
if (vid == null || txt(vid) === '') continue
const item = {...it}
item.vod_id = txt(vid)
item.vod_name = txt(it.vod_name || it.name)
item.vod_pic = txt(it.vod_pic || it.pic)
item.vod_remarks = txt(it.vod_remarks || it.remarks)
out.push(item)
}
return out
}
/** 站点错误信封 {code,msg}（无 list 时才认 msg，与 _api_msg 同口径）。 */
export function cmsApiMsg(res: any): string {
if (!res || typeof res !== 'object' || Array.isArray(res)) return ''
if (res.list != null) return ''
return txt(res.msg)
}
const MEDIA_EXT_RE = /\.(?:m3u8|mp4|flv|ts|mkv|m4v|mov|webm|avi|mpd)(?=$|[?#&;])/i
const OFFICIAL_HOSTS = ['v.qq.com', 'film.qq.com', 'm.v.qq.com', 'iqiyi.com', 'iq.com', 'youku.com', 'tudou.com',
'mgtv.com', 'bilibili.com', 'b23.tv', 'sohu.com', 'ixigua.com', 'le.com', 'pptv.com', '1905.com', 'acfun.cn']
export function cmsIsMediaUrl(url: string): boolean {
return MEDIA_EXT_RE.test(txt(url))
}
function officialPlatform(url: string): string {
const p = parseUrlParts(url)
if (!p) return ''
const host = p.host.replace(/:\d+$/, '')
for (const h of OFFICIAL_HOSTS) {
if (host === h || host.endsWith('.' + h)) return h
}
return ''
}
function originOf(base: string): string {
const p = parseUrlParts(base)
return p ? p.scheme + '://' + p.host + '/' : ''
}
function resolveAgainst(pageUrl: string, ref: string): string {
const r = txt(ref)
if (!r) return ''
if (r.startsWith('//')) return 'https:' + r
if (/^https?:\/\//i.test(r)) return r
const p = parseUrlParts(pageUrl)
if (!p) return r
const origin = p.scheme + '://' + p.host
if (r.startsWith('/')) return origin + r
const dir = p.path.slice(0, p.path.lastIndexOf('/') + 1)
const parts = (dir + r).split('/')
const out: string[] = []
for (const seg of parts) {
if (seg === '.') continue
if (seg === '..') { out.pop(); continue }
out.push(seg)
}
return origin + out.join('/')
}
export function cmsPickMediaFromPage(html: string, pageUrl: string): string[] {
const text = String(html || '').replace(/\\\//g, '/').replace(/&amp;/g, '&')
const out: string[] = []
const pats = [
/<(?:video|source)[^>]+src\s*=\s*["']([^"']+)["']/gi,
/(?:url|src|source|file|playUrl|videoUrl|m3u8)\s*[:=]\s*["']([^"']+)["']/gi,
/<iframe[^>]+src\s*=\s*["']([^"']+)["']/gi,
/(https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4|flv|ts|mkv|mpd)[^\s"'<>\\]*)/gi,
]
for (const pat of pats) {
let m: RegExpExecArray | null
while ((m = pat.exec(text)) !== null) {
const v = txt(m[1])
if (!v) continue
const full = resolveAgainst(pageUrl, v.startsWith('//') ? 'https:' + v : v)
if (cmsIsMediaUrl(full) && out.indexOf(full) < 0) out.push(full)
}
}
out.sort((a, b) => {
const rank = (u: string) => u.toLowerCase().indexOf('.m3u8') >= 0 ? 0 : (/\.(mp4|flv)/i.test(u) ? 1 : 2)
return rank(a) - rank(b)
})
return out
}
export type CmsRunnerOpts = {ua?: string; referer?: string; timeoutMs?: number}
/** CMS 操作 → VHD 源协议（home/category/search/detail/play），与 _CmsSpider 同形态。 */
export async function cmsRequest(meta: CmsMeta, operation: string, args: any[], fetchFn: CmsFetchFn, opts: CmsRunnerOpts = {}): Promise<any> {
const timeoutMs = opts.timeoutMs || 15000
const tplSearch = txt(meta.cmsSearch)
const tplDetail = txt(meta.cmsDetail)
const searchOnly = meta.cmsSearchOnly === true || (!!tplSearch && !!tplDetail)
const headers = (): Record<string, string> => {
const h: Record<string, string> = {'User-Agent': DEFAULT_UA, Accept: 'application/json, text/plain, */*'}
const raw = meta.headers
if (raw && typeof raw === 'object') {
for (const k of Object.keys(raw)) {
if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k)) continue
const v = (raw as any)[k]
if (typeof v === 'string' || typeof v === 'number') {
for (const hk of Object.keys(h)) if (hk.toLowerCase() === k.toLowerCase()) delete h[hk]
h[k] = String(v)
}
}
}
    // 用户在「请求头」配置的值优先级最高（与 Python spider.http 同口径）。
if (opts.ua) h['User-Agent'] = opts.ua
if (opts.referer) h.Referer = opts.referer
return h
}
const getText = async (url: string): Promise<string> => {
let resp: CmsFetchResult
try {
resp = await fetchFn(url, headers(), timeoutMs)
} catch (e: any) {
throw new CmsFallbackError(txt(e && e.message) || String(e))
}
if (resp.status < 200 || resp.status >= 300) {
const p = parseUrlParts(url)
const msg = '站点返回 HTTP ' + String(resp.status) + '（' + (p ? p.host : '') + '）'
      // 403/429/5xx 多半是 WAF/指纹拦截，换 Python 通道还有机会；其余 4xx 是业务问题。
if (resp.status === 403 || resp.status === 429 || resp.status >= 500) throw new CmsFallbackError(msg)
throw new Error(msg)
}
return String(resp.text == null ? '' : resp.text)
}
const getJson = async (url: string): Promise<any> => {
const text = await getText(url)
try {
return JSON.parse(text)
} catch (e) {
      // 非 JSON 多半是人机校验/拦截页，Python 通道指纹不同可能过，值得回退。
throw new CmsFallbackError('站点返回了非 JSON 内容（可能是错误页或人机校验）：' + txt(text).slice(0, 120))
}
}
const coerce = (j: any): any => {
if (j && typeof j === 'object' && !Array.isArray(j)) return j
if (Array.isArray(j)) return {list: j}
throw new Error('站点返回格式异常（期望 JSON 对象）')
}
const checkBase = (): string => {
if (!txt(meta.url)) throw new Error('CMS 源地址无效：' + txt(meta.url))
return meta.url
}
const resolvePlayUrl = async (raw: string, depth: number): Promise<{url: string; page: string}> => {
let u = txt(raw)
if (u.startsWith('//')) u = 'https:' + u
if (!u) throw new Error('该集没有播放地址（可能需换线路或源已失效）')
if (cmsIsMediaUrl(u)) return {url: u, page: ''}
const platform = officialPlatform(u)
if (platform) {
throw new Error('该源只提供官方平台页面（' + platform + '），需要「官解」接口才能播放；请换用该源的资源站线路')
}
const p = parseUrlParts(u)
if (!p) {
throw new Error('该源返回的是内部播放标识「' + u.slice(0, 48) + '」，不是 http 直链（需要该站点专用解析）')
}
const html = await getText(u)
if (html.replace(/^\s+/, '').slice(0, 7).toUpperCase() === '#EXTM3U') return {url: u, page: ''}
const found = cmsPickMediaFromPage(html, u)
if (found.length) return {url: found[0], page: u}
if (depth < 1) {
const text = html.replace(/\\\//g, '/')
const re = /<iframe[^>]+src\s*=\s*["']([^"']+)["']/gi
let m: RegExpExecArray | null
while ((m = re.exec(text)) !== null) {
const v = txt(m[1])
if (!v) continue
const full = resolveAgainst(u, v.startsWith('//') ? 'https:' + v : v)
if (full === u || !parseUrlParts(full)) continue
if (cmsIsMediaUrl(full)) return {url: full, page: u}
try { return await resolvePlayUrl(full, depth + 1) } catch (e) {
if (isCmsFallback(e)) throw e
continue
}
}
}
throw new Error('播放页内未找到视频直链（站点可能需要登录/人机校验）：' + p.host)
}
if (operation === 'home') {
const pg = 1
if (searchOnly) return {class: [], list: [], page: pg, pagecount: 0, total: 0}
const res = coerce(await getJson(cmsWithParams(checkBase(), {ac: 'list', pg})))
const msg = cmsApiMsg(res)
if (msg) throw new Error('站点返回错误：' + msg)
const metaPage = cmsPageMeta(res, pg)
return {class: cmsNormCategories(res.class), list: cmsNormList(res.list), ...metaPage}
}
if (operation === 'category') {
const tid = txt(args[0])
const pg = pgInt(args[1])
if (!tid) throw new Error('缺少分类 id（tid）')
if (searchOnly) return {list: [], page: pg, pagecount: 0, total: 0}
const res = coerce(await getJson(cmsWithParams(checkBase(), {ac: 'list', pg, t: tid})))
const msg = cmsApiMsg(res)
if (msg) throw new Error('站点返回错误：' + msg)
return {list: cmsNormList(res.list), ...cmsPageMeta(res, pg)}
}
if (operation === 'search') {
const key = txt(args[0])
const pg = pgInt(args[2])
if (!key) throw new Error('搜索关键词为空')
let res: any
if (tplSearch) {
const url = cmsTplUrl(tplSearch, 'wd', key, pg)
if (!url) throw new Error('自定义搜索模板无效：' + tplSearch)
res = coerce(await getJson(url))
} else {
res = coerce(await getJson(cmsWithParams(checkBase(), {ac: 'detail', wd: key, pg})))
}
const msg = cmsApiMsg(res)
if (msg) {
if (SEARCH_FORBID_RE.test(msg)) throw new Error('该源不支持关键词搜索：' + msg)
throw new Error('站点返回错误：' + msg)
}
return {list: cmsNormList(res.list), ...cmsPageMeta(res, pg)}
}
if (operation === 'detail') {
const ids = args[0]
const vodId = txt(Array.isArray(ids) ? ids[0] : ids)
if (!vodId) throw new Error('缺少影片 id')
let res: any
if (tplDetail) {
const url = cmsTplUrl(tplDetail, 'ids', vodId)
if (!url) throw new Error('自定义详情模板无效：' + tplDetail)
res = coerce(await getJson(url))
} else {
res = coerce(await getJson(cmsWithParams(checkBase(), {ac: 'detail', ids: vodId})))
}
const msg = cmsApiMsg(res)
if (msg) throw new Error('站点返回错误：' + msg)
let lst = res.list
if (lst && typeof lst === 'object' && !Array.isArray(lst)) lst = [lst]
if (!Array.isArray(lst) || !lst.length) {
throw new Error('未找到该影片（可能已下架或被站点限制）')
}
const item = {...lst[0]}
if (!txt(item.vod_name)) item.vod_name = '未命名影片'
if (!txt(item.vod_id)) item.vod_id = vodId
return {list: [item]}
}
if (operation === 'play') {
let raw = txt(args[1]) || txt(args[0])
if (raw.indexOf('$') >= 0) raw = raw.slice(raw.indexOf('$') + 1).trim()
if (!raw) throw new Error('该集没有播放地址（可能需换线路或源已失效）')
const {url, page} = await resolvePlayUrl(raw, 0)
const hdr: Record<string, string> = {}
if (txt(meta.url)) hdr.Referer = originOf(meta.url)
if (page) hdr.Referer = originOf(page)
const ua = headers()['User-Agent']
if (ua) hdr['User-Agent'] = ua
return {url, header: hdr, parse: 0}
}
throw new Error('CMS 源不支持操作：' + operation)
}
