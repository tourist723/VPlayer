"""回归校验：第三方订阅里出现过的老站源字段形态（站点名与域名已替换为示例）。

不需要 iOS、不需要联网。覆盖三个实测出来的根因：
  1. deriveItemSelector 产出 `//div/a/..` 容器时，字段相对化必须产出 `./a/...`，
     否则在容器 div 上求值为空 → 搜索 0 条；
  2. searchid 是详情 URL 模板（http.../#.html）时不能当 XPath；websearchurl 为空的
     「仅详情站」要生成 searchable:false 的 v2 规则而不是被丢弃；
  3. 封面 XPath 写死 @data-original 时，fallbacks 应能从 data-src/src 取到；
  4. runtime 的 searchMany 能一次进程批量搜索多个 .json 源。

用法：python tests/check_legacy_shapes.py
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHIMS = os.path.join(ROOT, 'shims')
for p in (SHIMS, ROOT):
    if p not in sys.path:
        sys.path.insert(0, p)

import v2_source  # noqa: E402
import legacy_exec  # noqa: E402
from bs4 import BeautifulSoup  # noqa: E402
import lxml.etree  # noqa: E402,F401

results = []


def check(name, fn):
    try:
        fn()
        results.append((name, True, ''))
    except Exception as e:
        results.append((name, False, '%s: %s' % (type(e).__name__, e)))


def must(cond, msg):
    if not cond:
        raise AssertionError(msg)


# ---- 订阅条目形态（结构照抄，站点名与域名换成示例）----
SAMPLE_SEARCH_ENTRY = {
    'name': '示例影视',
    'searchUrl': 'https://www.example.org',
    'searchUA': 'Mozilla/5.0 (Linux; Android 12) Mobile Safari/537.36',
    'playUA': 'Mozilla/5.0 (Linux; Android 12) Mobile Safari/537.36',
    'websearchurl': 'https://www.example.org/search/-------------.html?wd=',
    'searchname': '//div[@class=&&&module-card-item-title&&&]/a/strong/text()',
    'searchid': '//div[@class=&&&module-card-item-title&&&]/a/@href',
    'searchpic': '//img[@class=&&&lazy lazyload&&&]/@data-original',
    'searchstarr': '//div[@class=&&&module-item-note&&&]/text()',
    'detaillist': "//div[@class='myui-content__list']",
    'detailxl': "//div[@class='myui-panel__head']/h3/text()",
    'detailjs': '//a/span/text()',
    'detailjsurl': '//a/@href',
}
SAMPLE_DETAIL_ONLY_ENTRY = {
    'name': '示例云播',
    'searchUrl': 'https://www.example.net',
    'websearchurl': '',
    'searchname': '',
    'searchid': 'https://www.example.net/vod/detail/id/#.html',
    'detaillist': "//ul[@class='myui-content__list']",
    'detailxl': "//div/h3/text()",
    'detailjs': '//li/a/text()',
    'detailjsurl': '//li/a/@href',
}

SEARCH_HTML = '''<html><body>
<div class="module-card-item-title"><a href="/vod/123.html"><strong>示例影片</strong></a>
  <img class="lazy lazyload" data-original="/img/1.jpg"></div>
<div class="module-card-item-title"><a href="/vod/456.html"><strong>庆余年</strong></a>
  <img class="lazy lazyload" data-original="/img/2.jpg"></div>
</body></html>'''


def _rel_xpath_fix():
    """原生执行器的 relXPath 必须剥掉 /a/.. 整段，产出 ./a/... 而不是 .//div..."""
    item = legacy_exec._derive_item_selector({
        'pic': SAMPLE_SEARCH_ENTRY['searchpic'],
        'id': SAMPLE_SEARCH_ENTRY['searchid'],
        'name': SAMPLE_SEARCH_ENTRY['searchname'],
    })
    must(item.endswith('/a/..'), '容器推导异常：%r' % item)
    rel_title = legacy_exec._rel_xpath(SAMPLE_SEARCH_ENTRY['searchname'], item)
    rel_id = legacy_exec._rel_xpath(SAMPLE_SEARCH_ENTRY['searchid'], item)
    must(rel_title == './a/strong/text()', '标题相对路径错误：%r' % rel_title)
    must(rel_id == './a/@href', 'ID 相对路径错误：%r' % rel_id)


def _parse_with_fixed_rel():
    """用修复后的相对路径，v2 引擎应能从示例 HTML 解析出 2 条。"""
    soup = BeautifulSoup(SEARCH_HTML, 'html.parser')
    item = "//div[@class=&&&module-card-item-title&&&]/a/.."
    rule = {
        'itemSelector': item,
        'title': {'selector': './a/strong/text()', 'attribute': 'text'},
        'id': {'selector': './a/@href', 'attribute': 'href',
               'transforms': [{'type': 'absoluteURL'}]},
        'cover': {'selector': './/img[@class=&&&lazy lazyload&&&]/@data-original',
                  'attribute': 'src', 'transforms': [{'type': 'absoluteURL'}]},
    }
    items = v2_source._parse_items_html(soup, rule, 'https://www.example.org')
    must(len(items) == 2, '应解析 2 条，实际 %d' % len(items))
    must(items[0]['vod_name'] == '示例影片' and items[0]['vod_id'].endswith('/vod/123.html'),
         '字段提取错误：%r' % items[0])
    must(items[0]['vod_pic'] == 'https://www.example.org/img/1.jpg',
         '封面未绝对化：%r' % items[0])


def _cms_rules_via_node():
    """用仓库里的 cms.ts 跑映射：可搜源有 XPath 字段，仅详情站 searchable 为空且无垃圾字段。"""
    cms = os.path.join(ROOT, 'cms.ts')
    tmp = tempfile.mkdtemp()
    try:
        # cms.ts 已合并 CMS 运行器（含 TS 类型标注），须以 .ts 扩展名让 Node strip-types 解析
        shutil.copy(cms, os.path.join(tmp, 'cms_test.ts'))
        js = r"""
import { legacyToRule, isLegacySource } from './cms_test.ts'
const searchEntry = %s
const detailEntry = %s
const out = {
  searchRecognized: isLegacySource(searchEntry),
  detailRecognized: isLegacySource(detailEntry),
  searchRule: legacyToRule(searchEntry, {name:'示例影视'}),
  detailRule: legacyToRule(detailEntry, {name:'云播'}),
}
console.log('RESULT=' + JSON.stringify(out))
""" % (json.dumps(SAMPLE_SEARCH_ENTRY, ensure_ascii=False),
       json.dumps(SAMPLE_DETAIL_ONLY_ENTRY, ensure_ascii=False))
        with open(os.path.join(tmp, 'run.mjs'), 'w', encoding='utf-8') as f:
            f.write(js)
        proc = subprocess.run(['node', os.path.join(tmp, 'run.mjs')], cwd=tmp,
                              capture_output=True, text=True, timeout=30)
        lines = [l for l in proc.stdout.split('\n') if l.startswith('RESULT=')]
        must(lines, 'node 映射失败：%r %r' % (proc.stdout[-300:], proc.stderr[-300:]))
        out = json.loads(lines[0][len('RESULT='):])
        must(out['searchRecognized'] is True, '可搜站未被识别')
        must(out['detailRecognized'] is True, '仅详情站未被识别（1/3 订阅会丢）')
        sr = out['searchRule']
        must(sr and sr['search']['url'].endswith('{keyword:url}'), '可搜站搜索 URL 异常')
        must(sr['search']['title']['selector'].startswith('./a/'),
             '可搜站标题相对路径未修复：%r' % sr['search']['title'])
        # 封面多属性兜底：站点把 data-original 换成 data-src / src 时仍能取到。
        cover = sr['search'].get('cover') or {}
        must(cover.get('fallbacks'), '封面缺少多属性兜底')
        attrs = [f.get('attribute') for f in cover['fallbacks']]
        must('src' in attrs, '封面兜底未含 src：%r' % attrs)
        dr = out['detailRule']
        must(dr and dr['search']['url'] == '', '仅详情站不应有搜索 URL')
        # 关键回归：详情 URL 模板不能被塞进 rules 当 XPath
        for k in ('title', 'id', 'cover'):
            fld = dr['search'].get(k)
            if fld:
                must(not str(fld.get('selector', '')).startswith('http'),
                     '详情 URL 模板被当 XPath：%s=%r' % (k, fld))
        must(dr['playback'].get('episodeGroupSelector'), '仅详情站详情选集规则丢失')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _cover_fallback_exec():
    """封面主选择器取空时，fallbacks 应取到 data-src / src 并绝对化。"""
    # 页面 img 只有 src，没有订阅里写死的 data-original。
    html = '<div class="item"><a href="/v/1.html">剧名</a><img src="/p/1.jpg"></div>'
    soup = BeautifulSoup(html, 'html.parser')
    item = soup.xpath("//div[@class='item']")[0]
    cover = {
        'selector': './img/@data-original',
        'attribute': 'src',
        'transforms': [{'type': 'absoluteURL'}],
        'fallbacks': [
            {'selector': './img/@data-src', 'attribute': 'src'},
            {'selector': './img/@src', 'attribute': 'src'},
            {'selector': './/img/@src', 'attribute': 'src'},
        ],
    }
    val = v2_source._extract_field(item, cover, 'https://example.com')
    must(val == 'https://example.com/p/1.jpg', '封面兜底未生效：%r' % val)


def _search_many_exec():
    """一次进程批量搜索多个 .json v2 源，验证 searchMany 通路。"""
    with tempfile.TemporaryDirectory() as tmp:
        for fn in ('runtime.py', 'vhsession.py', 'v2_source.py', 'legacy_exec.py'):
            shutil.copy(os.path.join(ROOT, fn), os.path.join(tmp, fn))
        shutil.copytree(os.path.join(ROOT, 'shims'), os.path.join(tmp, 'shims'))
        shutil.copytree(os.path.join(ROOT, 'base'), os.path.join(tmp, 'base'))
        sources = os.path.join(tmp, 'sources')
        os.makedirs(sources)
        rule = {
            'schema': 'any.website-source/v2', 'type': 'website_v2', 'name': '批量测试源',
            'siteURL': 'https://example.com', 'search': {
                'url': 'https://example.com/search?wd={keyword:url}', 'method': 'GET',
                'response': 'html', 'itemSelector': "//ul[@class='v_list']/li",
                'title': {'selector': './div/a/text()', 'attribute': 'text'},
                'id': {'selector': './div/a/@href', 'attribute': 'href'},
            },
        }
        paths = []
        for i in range(3):
            p = os.path.join(sources, 'src%d.json' % i)
            # 三份规则必须内容不同：runtime 按内容指纹去重，完全相同的三份会被判成
            # 「与 src0.json 内容相同」而跳过，这条用例就变成在测去重而不是批量搜索。
            one = dict(rule)
            one['name'] = '批量测试源%d' % i
            one['siteURL'] = 'https://example.com/%d' % i
            with open(p, 'w', encoding='utf-8') as f:
                json.dump(one, f, ensure_ascii=False)
            paths.append(p)
        payload = {
            'sourcePath': '', 'operation': 'searchMany',
            'args': [paths, '示例影片'], 'concurrency': 3,
            'http': {'ua': '', 'referer': ''},
        }
        env = dict(os.environ)
        env['SCRIPTING_QUERY_PARAMETERS'] = json.dumps({'payload': json.dumps(payload)})
        proc = subprocess.run([sys.executable, os.path.join(tmp, 'runtime.py')],
                              cwd=tmp, env=env, capture_output=True, text=True, timeout=90)
        lines = [l for l in proc.stdout.split('\n') if l.startswith('VH_RESULT=')]
        must(lines, 'searchMany 未输出 VH_RESULT：%r %r'
             % (proc.stdout[-400:], proc.stderr[-400:]))
        out = json.loads(lines[-1][len('VH_RESULT='):])
        must(out.get('ok') is True, 'searchMany 执行失败：%r' % out)
        rs = out['data']['results']
        must(len(rs) == 3 and all(r.get('ok') for r in rs), '批量结果异常：%r' % rs)


def _delimiter_and_class():
    """&&& 定界符要还原成引号，多值 class 也要命中（否则谓词失效匹配全部同类标签）。"""
    html = '''<ul><li class="active clearfix">
<div class="thumb"><a href="/vod/20406.html" data-original="/img/1.jpg"></a></div>
<div class="detail"><h3 class="title"><a href="/vod/20406.html">爱情保卫战</a></h3></div></li></ul>'''
    soup = BeautifulSoup(html, 'html.parser')
    # 订阅原文就是 &&&title&&&；还原失败时谓词退化成 True，会匹配页面上所有 h3。
    nodes = soup.xpath('//h3[@class=&&&title&&&]/a/..')
    must(len(nodes) == 1, '&&& 定界符未还原，命中 %d 个 h3' % len(nodes))
    # 多值 class：class="module-items scroll-content" 也要命中 class="scroll-content"
    html2 = '<div class="module-items scroll-content"></div>'
    soup2 = BeautifulSoup(html2, 'html.parser')
    must(len(soup2.xpath('//div[@class=&&&scroll-content&&&]')) == 1, '多值 class 未命中')


def _rss_link_xml():
    """RSS 的 <link> 不能被当 HTML 空元素：否则 //item/link/text() 恒空。"""
    rss = ('<?xml version="1.0" encoding="UTF-8" ?><rss version="2.0"><channel>'
           '<item><title>爱情保卫战2026 第1期</title>'
           '<link>https://www.example.com/voddetail/7620.html</link>'
           '<author>赵川</author></item></channel></rss>')
    soup = v2_source._make_soup(rss)
    items = soup.xpath('//item')
    must(len(items) == 1, 'RSS 未解析出 item')
    links = items[0].xpath('./link/text()')
    must(links and links[0].startswith('https://'), 'RSS link 丢失：%r' % links)
    titles = items[0].xpath('./title/text()')
    must(titles and '爱情保卫战' in titles[0], 'RSS title 丢失：%r' % titles)


def _episode_fallback_playlist():
    """选集容器失效时按播放页链接分组，不能把站内导航当剧集。"""
    html = '''<div class="nav"><a href="/">首页</a><a href="/list/1.html">电影</a>
<a href="/vodsearch/abc-------------.html">搜索</a></div>
<div class="module-play-list-content">
<a href="/vodplay/7620-1-1.html"><span>第1期</span></a>
<a href="/vodplay/7620-1-2.html"><span>第2期</span></a>
</div>'''
    soup = BeautifulSoup(html, 'html.parser')
    groups = v2_source._episode_fallback(soup, 'https://www.example.com/voddetail/7620.html')
    must(groups, '选集兜底未命中播放列表')
    eps = groups[0]['episodes']
    must(len(eps) == 2, '选集兜底条数异常：%r' % eps)
    must(all('/vodplay/' in e['url'] for e in eps), '兜底抓到了非播放链接：%r' % eps)
    must(not any(e['url'].rstrip('/') == 'https://www.example.com' for e in eps),
         '兜底把首页当成了剧集')


check('relXPath 剥除 /a/.. 产出 ./a/...', _rel_xpath_fix)
check('修复后相对路径解析样例搜索 HTML 命中 2 条', _parse_with_fixed_rel)
check('cms.ts 映射：仅详情站保留 + 无垃圾 XPath 字段', _cms_rules_via_node)
check('封面多属性兜底（data-src/src）生效并绝对化', _cover_fallback_exec)
check('runtime searchMany 一次进程批量搜索', _search_many_exec)
check('&&& 定界符还原与多值 class 匹配', _delimiter_and_class)
check('RSS <link> 按 XML 解析（不再被当空元素）', _rss_link_xml)
check('选集容器失效时按播放页链接兜底分组', _episode_fallback_playlist)

failed = 0
for name, ok, err in results:
    if not ok:
        failed += 1
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  -> ' + err))
print('---')
print('%d/%d 通过' % (len(results) - failed, len(results)))
sys.exit(1 if failed else 0)
