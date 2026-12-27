# -*- coding: utf-8 -*-
"""离线校验 .py 插件生态兼容层：不联网、不含真实站点。

用法：python tests/check_pyplugin_compat.py
覆盖：base.htmlParser.jsoup（pdfh/pd/pdfa/pdfl/JSON 规则）、
jsonpath/json5/cachetools/jinja2 shim、base.spider 新增工具
（html/regStr/cleanText/setExtendInfo/action/localProxy）、
runtime 窄签名参数对位（search 两参 / category 三参）、
以及一个自造 demo 插件夹具经 vhsession 真实加载路径跑通五接口。
demo 插件只解析内嵌的 example.com 假页面，不发任何网络请求。
"""
import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'shims'))
sys.path.insert(0, ROOT)

HTML = (
    '<html><body>'
    '<div class="sheader"><h1>示例标题</h1></div>'
    '<div class="poster"><img data-src="/pic/a.jpg" src="/pic/placeholder.jpg"></div>'
    '<ul class="list">'
    '<li class="item"><a href="/vod/1.html" title="影片甲">影片甲</a><span class="note">HD</span></li>'
    '<li class="item"><a href="/vod/2.html" title="影片乙">影片乙</a><span class="note">更新至2集</span></li>'
    '</ul></body></html>'
)

# 自造 demo 插件：按插件生态常见写法 —— base.spider + base.htmlParser +
# jsonpath/json5、只覆盖 setExtendInfo 收配置、search 两参、category 三参。
DEMO_PLUGIN = '''
# -*- coding: utf-8 -*-
import json5
import jsonpath
from base.htmlParser import jsoup
from base.spider import Spider as BaseSpider

PAGE = """<html><body><ul class="list">
<li class="item"><a href="/vod/1.html">影片甲</a></li>
<li class="item"><a href="/vod/2.html">影片乙</a></li>
</ul></body></html>"""


class Spider(BaseSpider):
    host = 'https://example.com'

    def setExtendInfo(self, extend=''):
        self.ext_cfg = json5.loads(extend or '{}')

    def getName(self):
        return 'demo-plugin'

    def homeContent(self, filter=False):
        return {'class': [{'type_id': 'movie', 'type_name': '电影'}],
                'filters': {}, 'list': self._rows()}

    def _rows(self):
        jsp = jsoup(self.host)
        rows = []
        for item in jsp.pdfa(PAGE, 'li.item'):
            rows.append({'vod_id': jsp.pd(item, 'a&&href'),
                         'vod_name': jsp.pdfh(item, 'a&&Text')})
        return rows

    def categoryContent(self, tid, pg, extend):
        # 三参形态：extend 是筛选 dict，不是 filter 布尔。
        return {'list': self._rows(), 'page': int(pg), 'pagecount': 1,
                'limit': 20, 'total': 2, 'extend_seen': extend}

    def searchContent(self, key, pg):
        # 两参形态：pg 是页码，不是 quick。
        data = {'list': [{'title': '影片甲'}, {'title': '影片乙'}]}
        titles = jsonpath.jsonpath(data, '$.list[*].title') or []
        rows = [{'vod_id': '/vod/%d.html' % (i + 1), 'vod_name': t}
                for i, t in enumerate(titles) if key in t]
        return {'list': rows, 'page': int(pg), 'pagecount': 1}

    def detailContent(self, ids):
        return {'list': [{'vod_id': ids[0], 'vod_name': '影片甲',
                          'vod_play_from': '示例线路',
                          'vod_play_url': '第1集$https://example.com/1.m3u8'}]}

    def playerContent(self, flag, id, vipFlags=None):
        return {'parse': 0, 'url': id, 'header': {}}
'''


_RUNTIME = None


def _runtime():
    # runtime.py 末尾无条件 main()（宿主入口），直接 import 会执行一次空请求；
    # 这里去掉末行后 exec 加载，只取 _invoke_adapt 等宿主函数来测。
    global _RUNTIME
    if _RUNTIME is None:
        import types
        with open(os.path.join(ROOT, 'runtime.py'), encoding='utf-8') as f:
            src = f.read()
        assert src.rstrip().endswith('main()')
        module = types.ModuleType('runtime_under_test')
        module.__file__ = os.path.join(ROOT, 'runtime.py')
        exec(compile(src.rstrip()[:-len('main()')], module.__file__, 'exec'),
             module.__dict__)
        _RUNTIME = module
    return _RUNTIME


def main():
    checks = []

    def check(name, fn):
        try:
            fn()
            checks.append((name, True, ''))
        except Exception as e:  # noqa: BLE001
            checks.append((name, False, '%s: %s' % (type(e).__name__, e)))

    # ---------- base.htmlParser.jsoup ----------
    def jsoup_pdfh():
        from base.htmlParser import jsoup
        jsp = jsoup('https://example.com/vod/')
        assert jsp.pdfh(HTML, '.sheader&&h1&&Text') == '示例标题'
        assert jsp.pdfh(HTML, '.sheader&&h1') == '示例标题'
        assert jsp.pdfh(HTML, 'li.item:eq(1)&&a&&title') == '影片乙'
        assert jsp.pdfh(HTML, 'li.item:first&&.note&&Text') == 'HD'
        assert jsp.pdfh(HTML, '.missing&&Text') == ''
        assert '<h1>' in jsp.pdfh(HTML, '.sheader&&html')

    def jsoup_pd_pdfa():
        from base.htmlParser import jsoup
        jsp = jsoup('https://example.com/vod/')
        # pd 拼绝对地址；data-src||src 取第一个非空属性。
        assert jsp.pd(HTML, '.poster&&img&&data-src||src') == \
            'https://example.com/pic/a.jpg'
        assert jsp.pd(HTML, 'li.item&&a&&href') == 'https://example.com/vod/1.html'
        items = jsp.pdfa(HTML, 'li.item')
        assert len(items) == 2 and '影片甲' in items[0]
        assert jsp.pdfh(items[1], 'a&&Text') == '影片乙'
        rows = jsp.pdfl(HTML, 'li.item', 'a&&Text', 'a&&href')
        assert rows[0] == {'title': '影片甲', 'url': 'https://example.com/vod/1.html'}

    def jsoup_json_rule():
        from base.htmlParser import jsoup
        jsp = jsoup('')
        data = {'list': [{'title': '甲'}]}
        assert jsp.pdfh(data, '$.list[0].title') == '甲'
        assert jsp.pdfh('{"a": {"b": 3}}', '$.a.b') == '3'
        assert jsp.pdfh(data, '$.missing') == ''

    # ---------- 依赖 shim ----------
    def shim_jsonpath():
        import jsonpath
        data = {'store': {'book': [{'title': 'A', 'price': 5},
                                   {'title': 'B', 'price': 15}]}}
        assert jsonpath.jsonpath(data, '$.store.book[*].title') == ['A', 'B']
        assert jsonpath.jsonpath(data, '$..price') == [5, 15]
        assert jsonpath.jsonpath(data, '$.store.book[?(@.price > 10)].title') == ['B']
        assert jsonpath.jsonpath(data, '$.nope') is False
        from jsonpath import jsonpath as jp
        assert jp(data, '$.store.book[-1].title') == ['B']

    def shim_json5():
        import json5
        assert json5.loads("{a: 'x', b: [1, 2,], /* c */ c: undefined}") == \
            {'a': 'x', 'b': [1, 2], 'c': None}
        assert json5.loads('{"ok": 1}') == {'ok': 1}

    def shim_cachetools():
        from cachetools import TTLCache, cached
        cache = TTLCache(maxsize=2, ttl=60)
        cache['a'] = 1
        cache['b'] = 2
        cache['c'] = 3
        assert 'a' not in cache and cache['c'] == 3
        calls = []

        @cached(cache=TTLCache(maxsize=8, ttl=60))
        def double(x):
            calls.append(x)
            return x * 2

        assert double(3) == 6 and double(3) == 6 and calls == [3]

    def shim_jinja2():
        from jinja2 import Template
        tpl = Template('{% for x in items %}{{ x.name }};{% endfor %}'
                       "{% if flag %}ON{% else %}OFF{% endif %}"
                       "{{ missing|default('d') }}")
        assert tpl.render(items=[{'name': 'a'}, {'name': 'b'}], flag=True) == 'a;b;ONd'

    # ---------- base.spider 工具 ----------
    def spider_tools():
        from base.spider import Spider
        sp = Spider(t4_api='https://example.com/proxy')
        sp.setExtendInfo('{"k": 1}')
        assert sp.extend == '{"k": 1}' and sp.extendInfo == '{"k": 1}'
        root = sp.html(HTML)
        assert root.xpath('//h1/text()')[0] == '示例标题'
        assert sp.regStr(r'影片(.)', '影片甲') == '甲'
        assert sp.cleanText('<p> a\n b </p>') == 'a b'
        assert sp.action('login', 'value') == {}
        assert sp.localProxy({}) == [404, 'text/plain', '']
        sp.close()

    # ---------- runtime 窄签名对位 ----------
    def invoke_adapt_shapes():
        runtime = _runtime()
        seen = {}

        class Narrow(object):
            def searchContent(self, key, pg):
                seen['search'] = (key, pg)
                return {}

            def categoryContent(self, tid, pg, extend):
                seen['category'] = (tid, pg, extend)
                return {}

        narrow = Narrow()
        runtime._invoke_adapt(narrow.searchContent, ['甲', False, '2'])
        assert seen['search'] == ('甲', '2'), seen
        runtime._invoke_adapt(narrow.categoryContent, ['movie', '1', True, {'area': 'x'}])
        assert seen['category'] == ('movie', '1', {'area': 'x'}), seen

    # ---------- demo 插件经真实加载路径 ----------
    def demo_plugin_end_to_end():
        runtime = _runtime()
        import vhsession
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'demo_plugin.py')
            with open(path, 'w', encoding='utf-8') as f:
                f.write(DEMO_PLUGIN)
            spider, _ = vhsession.get_spider(path, "{token: 'demo'}")
            # 只覆盖 setExtendInfo 的插件也要拿到 ext 配置。
            assert spider.ext_cfg == {'token': 'demo'}, spider.ext_cfg
            home = spider.homeContent(False)
            assert home['class'][0]['type_id'] == 'movie'
            assert home['list'][0] == {'vod_id': 'https://example.com/vod/1.html',
                                       'vod_name': '影片甲'}
            cat = runtime._invoke_adapt(
                spider.categoryContent, ['movie', '1', True, {'area': 'x'}])
            assert cat['extend_seen'] == {'area': 'x'} and cat['page'] == 1
            found = runtime._invoke_adapt(spider.searchContent, ['甲', False, '1'])
            assert [r['vod_name'] for r in found['list']] == ['影片甲']
            assert found['page'] == 1
            detail = spider.detailContent(['/vod/1.html'])
            assert detail['list'][0]['vod_play_url'].endswith('1.m3u8')
            play = spider.playerContent('示例线路', 'https://example.com/1.m3u8', [])
            assert play['parse'] == 0

    for name, fn in (
        ('jsoup pdfh', jsoup_pdfh),
        ('jsoup pd/pdfa/pdfl', jsoup_pd_pdfa),
        ('jsoup JSON 规则', jsoup_json_rule),
        ('jsonpath shim', shim_jsonpath),
        ('json5 shim', shim_json5),
        ('cachetools shim', shim_cachetools),
        ('jinja2 shim', shim_jinja2),
        ('base.spider 工具', spider_tools),
        ('runtime 窄签名对位', invoke_adapt_shapes),
        ('demo 插件端到端', demo_plugin_end_to_end),
    ):
        check(name, fn)

    failed = 0
    for name, ok, err in checks:
        print('%s %s%s' % ('PASS' if ok else 'FAIL', name, (' :: ' + err) if err else ''))
        failed += 0 if ok else 1
    print('%d/%d passed' % (len(checks) - failed, len(checks)))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
