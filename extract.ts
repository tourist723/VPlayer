// ============ 源站链接提取纯层 ============
// 用户导入的源文件/链接落进源库后，自动从源正文里解析出它指向的源站链接，
// 在源库列表里标出域名：同名源靠域名区分、失效源靠域名排查、过滤也能按域名搜。
// 只做纯文本/纯 JSON 解析，不发网络请求，离线可测（tests/check_extract.mjs）。
//
// 认的形态（与 runtime.py / cms.ts 的落盘口径对齐）：
//   cms    —— {sources:[{type:'cms',url}]} 或扁平 {url/api/searchurl/detailurl}
//   v2     —— website_v2 规则（siteURL / searchUrl / detailUrl 等模板）
//   legacy —— {zhanyuan:{websearchurl,…}} 老站源
//   spider —— .py / .js 源代码里写死的站点地址（变量赋值优先、api.php 特征加权）
// 提取不到返回 null，界面就不显示域名，不猜。

export type SourceSite = {site: string; host: string; kind: 'cms' | 'v2' | 'legacy' | 'spider'}

// 明显不是源站的域名：示例、文档、静态资源、代码托管、测试流。
const NOISE_HOST = /(^|\.)(example\.(com|org|net|test)|w3\.org|github\.com|githubusercontent\.com|gstatic\.com|googleapis\.com|cloudflare\.com|jsdelivr\.net|unpkg\.com|mux\.dev|scripting\.fun)$/i
const NOISE_EXT = /\.(css|js|mjs|png|jpg|jpeg|gif|svg|webp|ico|woff2?|ttf|mp4|m3u8|ts)(?:$|[?#])/i

/** 把候选地址清洗成可展示的源站链接；不像 http 地址返回 ''。 */
export function cleanSiteUrl(raw: any): string {
  let s = String(raw == null ? '' : raw).trim()
  if (!s) return ''
  // 模板占位（{keyword}、{{wd}}、%s、## 等）之后的部分不是地址本身，截掉。
  s = s.split(/[{<]/)[0].split('##')[0].trim()
  s = s.replace(/[\s'"`,;)\]}>]+$/, '')
  if (!/^https?:\/\//i.test(s)) return ''
  // 地址里带账号密码的只留主机部分展示，凭据不进界面也不进缓存。
  s = s.replace(/^(https?:\/\/)[^/@\s]+@/i, '$1')
  const m = s.match(/^(https?):\/\/([^/?#\s]+)([^?#\s]*)/i)
  if (!m) return ''
  const host = m[2].toLowerCase()
  if (!host.includes('.') && host !== 'localhost') return ''
  if (NOISE_HOST.test(host)) return ''
  const path = m[3] || ''
  if (NOISE_EXT.test(path)) return ''
  // 源站链接只留 origin：CMS 的 api.php/provide/vod 是接口地址，点开是一坨 JSON，
  // 不是源站主页（真机实测）。接口域名与站点同域时 origin 就是主页。
  return m[1].toLowerCase() + '://' + host
}

export function siteHost(site: string): string {
  const m = String(site || '').match(/^https?:\/\/([^/?#]+)/i)
  return m ? m[1].toLowerCase() : ''
}

function firstUrl(obj: any, keys: string[]): string {
  if (!obj || typeof obj !== 'object') return ''
  for (const k of keys) {
    const v = cleanSiteUrl(obj[k])
    if (v) return v
  }
  return ''
}

const CMS_KEYS = ['url', 'api', 'apiUrl', 'searchurl', 'detailurl', 'searchUrl', 'detailUrl']
const V2_KEYS = ['siteURL', 'siteUrl', 'homeUrl', 'baseUrl', 'searchUrl', 'detailUrl', 'url']
const LEGACY_KEYS = ['websearchurl', 'searchUrl', 'detailurl', 'url']

function fromJson(parsed: any): SourceSite | null {
  if (!parsed || typeof parsed !== 'object') return null
  // 落盘的 CMS 形态：{sources:[条目]}，取第一条。
  if (Array.isArray(parsed.sources) && parsed.sources.length) {
    const site = firstUrl(parsed.sources[0], CMS_KEYS)
    if (site) return {site, host: siteHost(site), kind: 'cms'}
  }
  if (parsed.zhanyuan && typeof parsed.zhanyuan === 'object') {
    const site = firstUrl(parsed.zhanyuan, LEGACY_KEYS)
    if (site) return {site, host: siteHost(site), kind: 'legacy'}
  }
  const kind = String(parsed.type ?? '')
  if (parsed.schema === 'any.website-source/v2' || kind === 'website_v2' || kind === 'generic_web') {
    const site = firstUrl(parsed, V2_KEYS)
    if (site) return {site, host: siteHost(site), kind: 'v2'}
  }
  if (kind === 'cms' || parsed.api || parsed.searchurl || parsed.detailurl) {
    const site = firstUrl(parsed, CMS_KEYS)
    if (site) return {site, host: siteHost(site), kind: 'cms'}
  }
  // 陌生 JSON 结构：浅层找一遍常见字段，再往 data/list/items 里深挖一层。
  const site = firstUrl(parsed, [...V2_KEYS, ...CMS_KEYS, 'websearchurl'])
  if (site) return {site, host: siteHost(site), kind: 'v2'}
  for (const k of ['data', 'list', 'items', 'sites', 'result']) {
    const v = parsed[k]
    const first = Array.isArray(v) ? v[0] : v
    if (first && typeof first === 'object') {
      const hit = fromJson(first)
      if (hit) return hit
    }
  }
  return null
}

/** .py / .js 源代码：给每个出现的地址打分，取最像源站的那个。 */
function fromCode(body: string): SourceSite | null {
  const scores = new Map<string, number>()
  const add = (raw: string, weight: number) => {
    const site = cleanSiteUrl(raw)
    if (!site) return
    scores.set(site, (scores.get(site) || 0) + weight)
  }
  // 变量赋值最可信：self.api = '…' / host = "…" / base_url: '…'
  const assignRe = /(?:api|host|base_?url|site_?url|domain|url|地址|站点)\s*[:=]\s*['"`](https?:\/\/[^'"`\s]{4,300})['"`]/gi
  let m: RegExpExecArray | null
  while ((m = assignRe.exec(body))) add(m[1], 10)
  // 无协议域名赋值：host = 'www.xxx.com'（运行时再拼 https://）
  const bareHostRe = /(?:api|host|base_?url|site_?url|domain)\s*[:=]\s*['"`]([a-z0-9-]+(?:\.[a-z0-9-]+)+\.[a-z]{2,})(?:\/[^'"`\s]*)?['"`]/gi
  while ((m = bareHostRe.exec(body))) add('https://' + m[1], 9)
  // 其余裸地址：api.php/provide/vod 特征最强，普通地址按出现次数计。
  const bareRe = /https?:\/\/[^\s'"`<>()\[\]{}]+/gi
  while ((m = bareRe.exec(body))) {
    const raw = m[0]
    add(raw, /api\.php|provide\/vod/i.test(raw) ? 8 : 1)
  }
  let best = ''
  let bestScore = 0
  scores.forEach((score, site) => {
    if (score > bestScore) { bestScore = score; best = site }
  })
  if (!best) return null
  return {site: best, host: siteHost(best), kind: 'spider'}
}

/** 从一份源正文提取源站链接；file 只用来判断 .json 还是代码。 */
export function extractSourceSite(body: string, file = ''): SourceSite | null {
  const text = String(body == null ? '' : body).trim()
  if (!text) return null
  if (/\.json$/i.test(file) || text.startsWith('{') || text.startsWith('[')) {
    try {
      const hit = fromJson(JSON.parse(text.replace(/^\uFEFF/, '')))
      if (hit) return hit
    } catch (e) { /* JSON 坏了就按代码文本扫，不放弃 */ }
  }
  return fromCode(text)
}
