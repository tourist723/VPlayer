// CMS 前端运行器离线校验：注入假 fetch，不联网。
// 用法：node tests/check_cmsrun.mjs
// 宿主按无扩展名解析相对导入；Node 需要扩展名，测试时临时改写一份再导入。
import {readFileSync, writeFileSync} from 'node:fs'
const src = readFileSync(new URL('../cmsrun.ts', import.meta.url), 'utf8').replace("from './cms'", "from './cms.ts'")
writeFileSync(new URL('../.cmsrun_test_tmp.ts', import.meta.url), src)
const {cmsMetaFromBody, cmsWithParams, cmsTplUrl, cmsNormCategories, cmsNormList,
  cmsPageMeta, cmsApiMsg, cmsRequest, isCmsFallback} = await import('../.cmsrun_test_tmp.ts')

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

const META = {name: '示例站', url: 'https://api.example.com/api.php/provide/vod'}

check('落盘包装形态认出 CMS meta', () => {
  const body = JSON.stringify({sources: [{name: '示例站', type: 'cms',
    url: 'https://api.example.com/api.php/provide/vod', headers: {'User-Agent': 'UA-X'},
    cmsSearch: '', cmsDetail: '', cmsSearchOnly: false}]})
  const meta = cmsMetaFromBody(body, '示例站')
  must(meta, '应认出 meta')
  eq(meta.url, 'https://api.example.com/api.php/provide/vod', '基地址')
  eq(meta.headers['User-Agent'], 'UA-X', 'UA 保留')
})

check('v2 规则 / 老站源 / 陌生 JSON 不认成 CMS', () => {
  eq(cmsMetaFromBody(JSON.stringify({schema: 'any.website-source/v2', siteURL: 'https://www.example.com'}), 'x'), null, 'v2')
  eq(cmsMetaFromBody(JSON.stringify({zhanyuan: {websearchurl: 'https://www.example.com/s?wd='}}), 'x'), null, '老站源')
  eq(cmsMetaFromBody('{"foo":1}', 'x'), null, '陌生 JSON')
  eq(cmsMetaFromBody('not json', 'x'), null, '非 JSON')
})

check('模板 meta 保留 cmsSearch/cmsDetail/cmsSearchOnly', () => {
  const body = JSON.stringify({sources: [{name: '模板站', type: 'cms',
    url: 'https://api.example.com/api.php/provide/vod',
    cmsSearch: 'https://api.example.com/search.php?wd={wd}&pg={pg}',
    cmsDetail: 'https://api.example.com/detail.php?ids={ids}',
    cmsSearchOnly: true}]})
  const meta = cmsMetaFromBody(body, '模板站')
  eq(meta.cmsSearchOnly, true, 'searchOnly')
  must(meta.cmsSearch.includes('{wd}'), '搜索模板保留')
})

check('cmsWithParams 追加并剔除同名参数、保留 token', () => {
  eq(cmsWithParams('https://api.example.com/api.php/provide/vod?token=abc&ac=old',
    {ac: 'list', pg: 1}),
    'https://api.example.com/api.php/provide/vod?token=abc&ac=list&pg=1', '拼参')
  eq(cmsWithParams(META.url, {ac: 'detail', wd: '示例 剧', pg: 2}),
    'https://api.example.com/api.php/provide/vod?ac=detail&wd=' + encodeURIComponent('示例 剧') + '&pg=2', '中文编码')
})

check('cmsTplUrl 占位符与空值参数两种写法', () => {
  eq(cmsTplUrl('https://api.example.com/search.php?wd={wd}&pg={pg}', 'wd', 'a b', 3),
    'https://api.example.com/search.php?wd=a%20b&pg=3', '占位符')
  eq(cmsTplUrl('https://api.example.com/iyf.php?wd=', 'wd', '示例', 1),
    'https://api.example.com/iyf.php?wd=' + encodeURIComponent('示例'), '空值参数')
  eq(cmsTplUrl('https://api.example.com/detail.php?id=', 'ids', '42'),
    'https://api.example.com/detail.php?id=42', '别名 id')
  eq(cmsTplUrl('https://api.example.com/search.php?wd={unknown}', 'wd', 'x'), '', '未知占位符拒收')
})

check('归一化：分类 / 列表 / 分页 / 错误信封', () => {
  const cats = cmsNormCategories([{type_id: 1, type_name: '电影'}, {id: '2', name: '剧集'}, {type_name: '无id'}])
  eq(cats.length, 2, '分类条数')
  eq(cats[0].type_id, '1', 'type_id 转字符串')
  const list = cmsNormList([{vod_id: 9, vod_name: '片', vod_pic: 'p', vod_remarks: 'HD', extra: 1},
    {id: '10', name: '片2'}, {vod_name: '无id'}])
  eq(list.length, 2, '列表条数')
  eq(list[0].extra, 1, '其余字段保留')
  eq(list[1].vod_name, '片2', 'name 兜底')
  const pm = cmsPageMeta({page: '2', pagecount: '5', total: '99'}, 1)
  eq(pm.page, 2, 'page'); eq(pm.pagecount, 5, 'pagecount'); eq(pm.total, 99, 'total')
  eq(cmsPageMeta({total: 95, limit: 20}, 1).pagecount, 5, 'limit 推算页数')
  eq(cmsApiMsg({code: 1002, msg: '禁止搜索'}), '禁止搜索', '错误信封')
  eq(cmsApiMsg({list: [], msg: 'ok'}), '', '有 list 不认 msg')
})

const fakeFetch = (handler) => async (url, headers, timeoutMs) => handler(url, headers, timeoutMs)

await checkAsync('home/category/search/detail 与 Python 同形态', async () => {
  const seen = []
  const fetchFn = fakeFetch((url) => {
    seen.push(url)
    if (url.includes('ac=list') && !url.includes('t=')) {
      return {status: 200, url, text: JSON.stringify({class: [{type_id: 1, type_name: '电影'}],
        list: [{vod_id: 7, vod_name: '示例片', vod_pic: '', vod_remarks: '更新至1集'}],
        page: 1, pagecount: 3, total: 50})}
    }
    if (url.includes('ac=list')) {
      return {status: 200, url, text: JSON.stringify({list: [], page: 2, pagecount: 3, total: 50})}
    }
    if (url.includes('wd=')) {
      return {status: 200, url, text: JSON.stringify({list: [{vod_id: '7', vod_name: '示例片'}], page: 1, pagecount: 1, total: 1})}
    }
    return {status: 200, url, text: JSON.stringify({list: [{vod_id: 7, vod_name: '示例片',
      vod_play_from: '线路1', vod_play_url: '第1集$https://cdn.example.com/a.m3u8'}]})}
  })
  const home = await cmsRequest(META, 'home', [false], fetchFn)
  eq(home.class[0].type_name, '电影', 'home 分类')
  eq(home.list[0].vod_id, '7', 'home 列表 id 字符串')
  eq(home.pagecount, 3, 'home 页数')
  const cat = await cmsRequest(META, 'category', ['1', '2', false, {}], fetchFn)
  eq(cat.page, 2, 'category 页码')
  must(seen.some(u => u.includes('ac=list') && u.includes('t=1') && u.includes('pg=2')), 'category URL')
  const search = await cmsRequest(META, 'search', ['示例', false, '1'], fetchFn)
  eq(search.list.length, 1, 'search 结果')
  must(seen.some(u => u.includes('ac=detail') && u.includes('wd=')), 'search URL')
  const detail = await cmsRequest(META, 'detail', [['7']], fetchFn)
  eq(detail.list[0].vod_play_from, '线路1', 'detail 线路保留')
  must(seen.some(u => u.includes('ac=detail') && u.includes('ids=7')), 'detail URL')
})

await checkAsync('searchOnly 首页给空骨架不发请求', async () => {
  let called = 0
  const meta = {...META, cmsSearch: 'https://api.example.com/s.php?wd={wd}',
    cmsDetail: 'https://api.example.com/d.php?ids={ids}', cmsSearchOnly: true}
  const home = await cmsRequest(meta, 'home', [false], fakeFetch(() => { called++; return {status: 200, url: '', text: '{}'} }))
  eq(home.list.length, 0, '空列表')
  eq(called, 0, '不发请求')
})

await checkAsync('业务错误不回退：站点 msg / 搜索禁用 / 影片不存在', async () => {
  const forbid = fakeFetch((url) => ({status: 200, url, text: JSON.stringify({code: 1002, msg: '该接口禁止关键词搜索'})}))
  try {
    await cmsRequest(META, 'search', ['x', false, '1'], forbid)
    throw new Error('应抛错')
  } catch (e) {
    must(!isCmsFallback(e), '搜索禁用不回退')
    must(e.message.includes('不支持关键词搜索'), '搜索禁用文案')
  }
  const empty = fakeFetch((url) => ({status: 200, url, text: JSON.stringify({list: []})}))
  try {
    await cmsRequest(META, 'detail', [['9']], empty)
    throw new Error('应抛错')
  } catch (e) {
    must(!isCmsFallback(e), '影片不存在不回退')
  }
})

await checkAsync('网络层失败标回退：连不上 / HTTP 403 / 非 JSON', async () => {
  const cases = [
    fakeFetch(() => { throw new Error('The network connection was lost') }),
    fakeFetch((url) => ({status: 403, url, text: 'Forbidden'})),
    fakeFetch((url) => ({status: 200, url, text: '<html>人机校验</html>'})),
  ]
  for (const fetchFn of cases) {
    try {
      await cmsRequest(META, 'home', [false], fetchFn)
      throw new Error('应抛错')
    } catch (e) {
      must(isCmsFallback(e), '应标回退：' + e.message)
    }
  }
  // HTTP 404 是业务问题，不回退
  try {
    await cmsRequest(META, 'home', [false], fakeFetch((url) => ({status: 404, url, text: 'nf'})))
    throw new Error('应抛错')
  } catch (e) {
    must(!isCmsFallback(e), '404 不回退')
  }
})

await checkAsync('play：直链 / 播放页二次解析 / 官方平台提示', async () => {
  const direct = await cmsRequest(META, 'play', ['线路1', '第1集$https://cdn.example.com/a.m3u8', []],
    fakeFetch(() => { throw new Error('不该发请求') }))
  eq(direct.url, 'https://cdn.example.com/a.m3u8', '直链')
  eq(direct.header.Referer, 'https://api.example.com/', 'Referer 源站 origin')
  const page = await cmsRequest(META, 'play', ['线路1', 'https://www.example.com/play/1.html', []],
    fakeFetch((url) => ({status: 200, url, text: '<video src="/v/b.m3u8"></video>'})))
  eq(page.url, 'https://www.example.com/v/b.m3u8', '播放页解析相对地址')
  eq(page.header.Referer, 'https://www.example.com/', 'Referer 播放页 origin')
  try {
    await cmsRequest(META, 'play', ['x', 'https://' + 'v.qq' + '.com/x/cover/abc.html', []],
      fakeFetch(() => { throw new Error('不该发请求') }))
    throw new Error('应抛错')
  } catch (e) {
    must(e.message.includes('官解'), '官方平台提示')
    must(!isCmsFallback(e), '官方平台不回退')
  }
})

await checkAsync('请求头：meta headers 与用户配置优先级', async () => {
  let got = null
  const meta = {...META, headers: {'User-Agent': 'UA-META', Referer: 'https://ref.example.com/'}}
  await cmsRequest(meta, 'home', [false],
    fakeFetch((url, headers) => { got = headers; return {status: 200, url, text: '{"class":[],"list":[]}'} }),
    {ua: 'UA-USER'})
  eq(got['User-Agent'], 'UA-USER', '用户 UA 优先')
  eq(got.Referer, 'https://ref.example.com/', 'meta Referer 保留')
})

let fail = 0
for (const [name, ok, msg] of checks) {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + msg))
  if (!ok) fail++
}
console.log('---')
console.log(String(checks.length - fail) + '/' + String(checks.length) + ' 通过')
if (fail) process.exit(1)
