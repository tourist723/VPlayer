// 订阅解析的离线校验：直接跑 cms.ts（Node 22 strip-types），不联网。
// 用法：node tests/check_cms.mjs
// 重点回归：一份订阅里老站源与接口源并存时，两个数组都要吃下来。
// 以前的 walk() 每个顶层分支都 return，只处理第一个命中的数组 ——
// 一份「可用源合集」最后只导进了其中一类。
import {expandCmsSources, apiSpecOf, cmsBaseFromApi, subscriptionChildren} from '../cms.ts'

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
const must = (ok, msg) => { if (!ok) throw new Error(msg) }

// 订阅里接口源的字段形态：apiyuan 用 searchurl / detailurl，没有 url / api。
const apiSite = (name, host) => ({
  name,
  searchurl: `http://${host}/api.php/provide/vod?ac=detail&wd=`,
  searchua: 'Mozilla/5.0',
  detailurl: `http://${host}/api.php/provide/vod?ac=detail&ids=`,
  detailua: 'Mozilla/5.0'
})
const legacySite = (name, site) => ({
  name,
  websearchurl: `https://${site}/s----------.html?wd=`,
  searchname: '//a[@class=&&&title&&&]/text()',
  searchid: '//a[@class=&&&title&&&]/@href',
  searchpic: '//ul[@class=&&&v_list&&&]/li/div/a[1]/@data-bg',
  searchstarr: '//span[@class=&&&desc&&&]/text()',
  detaillist: '//div[@class=&&&tab_content&&&]/ul',
  detailxl: '//div[@class=&&&card mb20&&&]/ul[@class=&&&tab_control play_from&&&]/li/text()',
  detailjs: '//li/a/text()',
  detailjsurl: '//li/a/@href'
})

check('apiyuan 与老站源并存时两个数组都展开', () => {
  const sub = {
    dyname: '合集',
    apiyuan: [apiSite('A站', 'a.example.com'), apiSite('B站', 'b.example.com'), apiSite('C站', 'c.example.com')],
    zhanyuan: [legacySite('站一', 'one.com'), legacySite('站二', 'two.com')]
  }
  const srcs = expandCmsSources(sub, '合集')
  eq(srcs.length, 5, '展开条数')
  eq(srcs.filter(s => s.type === 'cms').length, 3, 'CMS 条数')
  eq(srcs.filter(s => s.type === 'website_v2').length, 2, 'v2 条数')
  const cms = srcs.find(x => x.type === 'cms')
  eq(cms.url, 'http://a.example.com/api.php/provide/vod', 'CMS 基地址')
})

check('只有 apiyuan 的订阅也能全量展开', () => {
  const sub = {apiyuan: [apiSite('A', 'a.example.com'), apiSite('B', 'b.example.com')]}
  eq(expandCmsSources(sub, '只有接口').length, 2, '条数')
})

check('apiyuan 条目生成可搜可详情的 CMS 源', () => {
  const srcs = expandCmsSources({apiyuan: [apiSite('A', 'a.example.com')]}, 'x')
  const s = srcs[0]
  eq(s.type, 'cms', '类型')
  eq(s.url, 'http://a.example.com/api.php/provide/vod', '基地址')
  must(!s.cmsSearchOnly, 'ac=detail 链不应被判成「只搜」')
})

check('基地址提取：去掉 wd / ids 查询串', () => {
  eq(cmsBaseFromApi('http://api.example.com/api.php/provide/vod?ac=detail&wd='), 'http://api.example.com/api.php/provide/vod', 'base')
  eq(apiSpecOf(apiSite('x', 'a.example.com')).base, 'http://a.example.com/api.php/provide/vod', 'spec base')
})

check('同一基地址只留一条（订阅里重复的同站不重复导入）', () => {
  const sub = {apiyuan: [apiSite('甲', 'same.com'), apiSite('乙', 'same.com')]}
  eq(expandCmsSources(sub, 'x').length, 1, '去重后条数')
})

check('嵌套 data/list 仍能递归到底层数组', () => {
  const sub = {data: {list: [{apiyuan: [apiSite('A', 'a.example.com')]}]}}
  eq(expandCmsSources(sub, '嵌套').length, 1, '递归条数')
})

check('api_site 对象映射订阅也能展开', () => {
  const sub = {cache_time: 7200, api_site: {'a.example.com': {name: 'A站', api: 'https://a.example.com/api.php/provide/vod', detail: 'https://a.example.com'}, 'b.example.com': {name: 'B站', api: 'https://b.example.com/api.php/provide/vod', detail: 'https://b.example.com'}}}
  const srcs = expandCmsSources(sub, 'x')
  if (srcs.length !== 2) throw new Error('期望 2 个源，实际 ' + srcs.length)
})

check('站点合集：sites type 0/1 收、type 3 跳过、跨分组重复去重', () => {
  const sub = {
    sites: [
      {key: 'a', name: '甲站', type: 1, api: 'https://a.example.com/api.php/provide/vod'},
      {key: 'b', name: '乙站', type: 0, api: 'https://b.example.com/api.php/provide/vod'},
      {key: 'c', name: '丙站', type: 3, api: 'csp_SomeSpider'}
    ],
    groups: [{name: '精选', sites: [
      {name: '甲站别名', type: 1, api: 'https://a.example.com/api.php/provide/vod'},
      {name: '丁站', type: 1, apiUrl: 'https://d.example.com/api.php/provide/vod'}
    ]}]
  }
  const srcs = expandCmsSources(sub, '合集')
  eq(srcs.length, 3, '展开条数（甲乙丁，丙跳过、甲去重）')
})

check('站点合集：对象映射与分组映射形态', () => {
  const byName = expandCmsSources({sites: {
    '甲站': {type: 1, api: 'https://a.example.com/api.php/provide/vod'},
    '乙站': {type: 1, api: 'https://b.example.com/api.php/provide/vod'}
  }}, '合集')
  eq(byName.length, 2, 'sites 对象映射条数')
  eq(byName[0].name, '甲站', '映射键当站名')
  const byGroup = expandCmsSources({
    '电影': [{name: '甲站', type: 1, api: 'https://a.example.com/api.php/provide/vod'}],
    '剧集': [{name: '乙站', type: 1, api: 'https://b.example.com/api.php/provide/vod'}]
  }, '合集')
  eq(byGroup.length, 2, '分组映射条数')
})

check('站点合集：嵌套子合集与 sources 规则条目', () => {
  const sub = {collections: [
    {name: '子合集一', sites: [{name: '甲站', type: 1, api: 'https://a.example.com/api.php/provide/vod'}]},
    {name: '子合集二', apiyuan: [apiSite('乙站', 'b.example.com')]}
  ], sources: [
    {name: '丙站', type: 'cms', url: 'https://c.example.com/api.php/provide/vod'},
    {name: '丁站', type: 'website_v2', rule: {schema: 'any.website-source/v2', type: 'website_v2', name: '丁站', siteURL: 'https://d.example.com'}}
  ]}
  const srcs = expandCmsSources(sub, '合集')
  eq(srcs.length, 4, '展开条数')
  eq(srcs.filter(x => x.type === 'website_v2').length, 1, 'v2 规则条数')
})

check('多仓子仓字段别名与去重', () => {
  const kids = subscriptionChildren({subscriptions: [
    {name: '仓一', url: 'https://sub.example.com/one.json'},
    {name: '仓一重复', url: 'https://sub.example.com/one.json'},
    'https://sub.example.com/two.json'
  ]})
  eq(kids.length, 2, '子仓数')
})


let failed = 0
for (const [name, ok, err] of checks) {
  if (ok) console.log(`PASS ${name}`)
  else { failed++; console.log(`FAIL ${name}  -> ${err}`) }
}
console.log(`\n${checks.length - failed}/${checks.length} 通过`)
process.exit(failed ? 1 : 0)
