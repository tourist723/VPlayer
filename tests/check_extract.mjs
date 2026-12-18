// 源站链接提取纯层的离线校验：直接跑 extract.ts（Node 22 strip-types），不依赖 iOS。
// 用法：node tests/check_extract.mjs
import {extractSourceSite, cleanSiteUrl, siteHost} from '../extract.ts'

const checks = []
const check = (name, fn) => {
  try {
    fn()
    checks.push([name, true, ''])
  } catch (e) {
    checks.push([name, false, e.message])
  }
}
const eq = (actual, expected, label) => {
  if (actual !== expected) throw new Error(`${label}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}

check('CMS 落盘形态 {sources:[{url}]}：只留源站 origin，不带接口路径', () => {
  const body = JSON.stringify({sources: [{name: '示例', type: 'cms', url: 'https://api.demo.test/api.php/provide/vod?ac=list'}]})
  const hit = extractSourceSite(body, 'a.json')
  eq(hit.site, 'https://api.demo.test', 'site')
  eq(hit.host, 'api.demo.test', 'host')
  eq(hit.kind, 'cms', 'kind')
})

check('CMS 扁平条目 searchurl/detailurl', () => {
  const hit = extractSourceSite(JSON.stringify({name: 'x', searchurl: 'http://cms.demo.test/api.php/provide/vod/at/json?ac=detail&wd='}), 'b.json')
  eq(hit.site, 'http://cms.demo.test', 'site')
  eq(hit.kind, 'cms', 'kind')
})

check('website_v2 规则：siteURL 优先，只留 origin', () => {
  const body = JSON.stringify({schema: 'any.website-source/v2', siteURL: 'https://www.demo.test/', searchUrl: 'https://www.demo.test/search/{keyword}'})
  const hit = extractSourceSite(body, 'c.json')
  eq(hit.site, 'https://www.demo.test', 'site')
  eq(hit.kind, 'v2', 'kind')
})

check('老站源 {zhanyuan:{websearchurl}}：模板占位截掉', () => {
  const body = JSON.stringify({zhanyuan: {websearchurl: 'https://old.demo.test/search?wd={keyword}', searchname: '//a'}})
  const hit = extractSourceSite(body, 'd.json')
  eq(hit.site, 'https://old.demo.test', 'site')
  eq(hit.kind, 'legacy', 'kind')
})

check('.py 源：变量赋值优先于裸地址与噪声域名', () => {
  const body = [
    '# 参考 https://github.com/some/project',
    'class Spider:',
    "    def __init__(self): self.api = 'https://spider.demo.test/api.php/provide/vod'",
    "    logo = 'https://cdn.demo.test/logo.png'",
  ].join('\n')
  const hit = extractSourceSite(body, 'e.py')
  eq(hit.site, 'https://spider.demo.test', 'site')
  eq(hit.kind, 'spider', 'kind')
})

check('.js 源：host 赋值 + 模板拼接', () => {
  const body = "const host = 'https://js.demo.test'; const u = host + '/vod/search/' + wd"
  const hit = extractSourceSite(body, 'f.js')
  eq(hit.site, 'https://js.demo.test', 'site')
})

check('地址带账号密码：凭据不进结果', () => {
  eq(cleanSiteUrl('https://' + 'user:pass@vip.demo.test/api.php/provide/vod'), 'https://vip.demo.test', '去凭据')
})

check('噪声与无地址：返回 null 不猜', () => {
  eq(extractSourceSite('{"name":"只有名字"}', 'g.json'), null, '无字段')
  eq(extractSourceSite('# 纯注释 https://example.com/x', 'h.py'), null, '示例域名')
  eq(extractSourceSite('', 'i.py'), null, '空正文')
  eq(cleanSiteUrl('不是链接'), '', '非链接')
  eq(siteHost('https://a.demo.test/x'), 'a.demo.test', 'host 提取')
})

check('坏 JSON 回退代码扫描', () => {
  const hit = extractSourceSite("{坏掉的 json, api: 'https://fallback.demo.test/api.php/provide/vod'}", 'j.json')
  eq(hit.host, 'fallback.demo.test', 'host')
})

check('陌生 JSON 深挖 data/list 第一层', () => {
  const hit = extractSourceSite(JSON.stringify({data: [{name: 'x', url: 'https://deep.demo.test/api.php/provide/vod'}]}), 'k.json')
  eq(hit.host, 'deep.demo.test', 'host')
})

check('.py 无协议域名赋值', () => {
  const hit = extractSourceSite("host = 'www.bare.demo.test'\nurl = 'https://' + host", 'l.py')
  eq(hit.site, 'https://www.bare.demo.test', 'site')
})

let failed = 0
for (const [name, ok, msg] of checks) {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ' —— ' + msg}`)
  if (!ok) failed++
}
console.log('---')
console.log(`${checks.length - failed}/${checks.length} 通过`)
if (failed) process.exit(1)
