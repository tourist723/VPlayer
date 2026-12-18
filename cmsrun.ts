// ============ 苹果CMS 前端运行器（原生 fetch 通道） ============
// 与 runtime.py 的 _CmsSpider 同口径：同样的请求 URL、同样的归一化、
// 同样的错误文案。区别只在网络通道——这里由注入的 fetchFn 发请求
// （宿主原生 fetch，URLSession 浏览器级 TLS 指纹），Python urllib 的
// 指纹会被不少站点掐连接/握手超时。Python 源不走这里，保持现状。
//
// 错误分两类：
// - CmsFallbackError：网络层失败（连不上/超时/HTTP 403·429·5xx/非 JSON
//   挑战页），调用方应回退 Python 通道再试一次；
// - 普通 Error：站点明确返回的业务错误（msg、搜索禁用、影片不存在等），
//   换通道结果一样，不回退，避免双倍请求。

import {expandCmsSources, parseUrlParts, parseQueryPairs, buildQuery} from './cms'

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
const TPL_ALIASES: Record<string, string[]> = {
  wd: ['wd', 'key', 'keyword', 'keywords', 'search', 'name'],
  ids: ['ids', 'id', 'vid', 'vod_id'],
}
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
