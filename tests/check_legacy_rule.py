"""离线校验「老站源 → website_v2 规则」链：不需要 iOS、不需要联网。

覆盖两层：
  1. v2 引擎按映射产出的规则解析搜索页 / 详情页 / 选集；
  2. runtime.py 识别 website_v2 JSON 并把结构化 episodes 转成 TVBox 选集串。

用法：python tests/check_legacy_rule.py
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

# 与 cms.ts legacyToRule() 逐字段等价。
RULE = {
    'schema': 'any.website-source/v2',
    'type': 'website_v2',
    'name': '测试站源',
    'siteURL': 'https://example.com',
    'categories': [],
    'search': {
        'url': 'https://example.com/search?wd={keyword:url}',
        'method': 'GET',
        'response': 'html',
        'itemSelector': "//ul[@class='v_list']/li",
        'title': {'selector': './div/a[1]/text()', 'attribute': 'text'},
        'id': {'selector': './div/a[1]/@href', 'attribute': 'href',
               'transforms': [{'type': 'absoluteURL'}]},
        'cover': {'selector': './div/a[1]/@data-bg', 'attribute': 'src',
                  'transforms': [{'type': 'absoluteURL'}]},
        'remark': {'selector': './span/text()', 'attribute': 'text'},
    },
    'detail': {
        'url': '{detailURL}',
        'method': 'GET',
        'response': 'html',
        'title': {'selector': '//h1//text()', 'attribute': 'text'},
    },
    'playback': {
        'episodeGroupSelector': "//div[@class='play_list']",
        'episodeGroupName': '//h2/text()',  # 映射输出的是选择器字符串
        'episodeName': {'selector': './/ul/li/a/text()', 'attribute': 'text'},
        'episodeURL': {'selector': './/ul/li/a/@href', 'attribute': 'href',
                       'transforms': [{'type': 'absoluteURL'}]},
        'headers': {'User-Agent': 'UA-TEST', 'Referer': 'https://example.com/'},
    },
}

SEARCH_HTML = """
<html><body><ul class="v_list">
<li><div><a href="/v/1.html" data-bg="/p/1.jpg">剧名一</a></div><span>更新至10集</span></li>
<li><div><a href="/v/2.html" data-bg="/p/2.jpg">剧名二</a></div><span>完结</span></li>
</ul></body></html>
"""

DETAIL_HTML = """
<html><body><h1>剧名一</h1>
<div class="play_list"><h2>线路一</h2><ul>
<li><a href="/play/1.m3u8">第1集</a></li>
<li><a href="/play/2.m3u8">第2集</a></li>
</ul></div></body></html>
"""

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


def fake_fetch(url, method='GET', headers=None, data=None, timeout=15, px=0):
    text = SEARCH_HTML if '/search?' in url else DETAIL_HTML
    return v2_source._Resp(text.encode('utf-8'), 200, {})


def _search():
    old = v2_source._net_fetch
    v2_source._net_fetch = fake_fetch
    try:
        s = v2_source.V2Source(RULE, 'legacy-test')
        r = s.searchContent('示例')
        items = r['list']
        must(len(items) == 2, '搜索应返回 2 条，实际 %d' % len(items))
        must(items[0]['vod_name'] == '剧名一', '标题 XPath 未命中：%r' % items[0])
        must(items[0]['vod_id'] == 'https://example.com/v/1.html', 'id 未绝对化：%r' % items[0])
        must(items[0]['vod_pic'] == 'https://example.com/p/1.jpg', '封面未绝对化：%r' % items[0])
        must(items[0]['vod_remarks'] == '更新至10集', '备注未命中：%r' % items[0])
    finally:
        v2_source._net_fetch = old


def _detail():
    old = v2_source._net_fetch
    v2_source._net_fetch = fake_fetch
    try:
        s = v2_source.V2Source(RULE, 'legacy-test')
        d = s.detailContent(['https://example.com/v/1.html'])
        must(d.get('vod_name') == '剧名一', '详情标题未命中：%r' % d.get('vod_name'))
        eps = d.get('episodes') or []
        must(len(eps) == 1, '应解析出 1 条线路，实际 %d' % len(eps))
        must(eps[0]['line'] == '线路一', '线路名 XPath 未命中：%r' % eps[0])
        must(len(eps[0]['episodes']) == 2, '应有 2 集，实际 %d' % len(eps[0]['episodes']))
        must(eps[0]['episodes'][0]['name'] == '第1集', '集名 XPath 未命中')
        must(eps[0]['episodes'][0]['url'] == 'https://example.com/play/1.m3u8', '集地址未绝对化')
    finally:
        v2_source._net_fetch = old


def _drawer():
    """分集抽屉（1-20 / 全集）不能算剧集：实测 85 集的剧会多出 5 个点不开的条目。"""
    html = """<html><body><h1>剧名一</h1>
<div class="play_list"><h2>线路一</h2><ul>
<li><a href="/play/1.m3u8">第49集</a></li>
<li><a href="/play/2.m3u8">第50集</a></li>
<li><a href="/play/3.m3u8">1-20</a></li>
<li><a href="/play/4.m3u8">21-40</a></li>
<li><a href="/play/5.m3u8">全集</a></li>
<li><a href="/play/1.m3u8">第49集</a></li>
</ul></div></body></html>"""

    def fetch(url, method='GET', headers=None, data=None, timeout=15, px=0):
        return v2_source._Resp(html.encode('utf-8'), 200, {})

    old = v2_source._net_fetch
    v2_source._net_fetch = fetch
    try:
        s = v2_source.V2Source(RULE, 'legacy-test')
        d = s.detailContent(['https://example.com/v/1.html'])
        eps = d.get('episodes') or []
        must(len(eps) == 1, '应仍为 1 条线路：%r' % eps)
        names = [e['name'] for e in eps[0]['episodes']]
        must(names == ['第49集', '第50集'], '抽屉项/重复链接未剔除：%r' % names)
    finally:
        v2_source._net_fetch = old


def _player():
    s = v2_source.V2Source(RULE, 'legacy-test')
    out = s.playerContent('', 'https://example.com/play/1.m3u8')
    must(out.get('url', '').endswith('.m3u8'), '直链应直接返回：%r' % out)
    must(out.get('header', {}).get('Referer') == 'https://example.com/' if 'header' in out else True,
         'header 结构异常')


def _runtime_wire():
    text = open(os.path.join(ROOT, 'runtime.py'), encoding='utf-8').read()
    must('import v2_source' in text and 'V2Source(cfg' in text, 'runtime 未挂 v2_source')
    must("cfg.get('schema')=='any.website-source/v2'" in text, 'runtime 未识别 v2 schema')
    must("data.get('episodes')" in text and "vod_play_from" in text,
         'runtime 未把结构化 episodes 转成 TVBox 选集串')


def _runtime_v2_exec():
    """真实起一次 runtime.py：读 .json v2 规则 → V2Source → TVBox 选集串。"""
    with tempfile.TemporaryDirectory() as tmp:
        for fn in ('runtime.py', 'vhsession.py', 'v2_source.py'):
            shutil.copy(os.path.join(ROOT, fn), os.path.join(tmp, fn))
        for d in ('shims', 'base'):
            shutil.copytree(os.path.join(ROOT, d), os.path.join(tmp, d))
        sources = os.path.join(tmp, 'sources')
        os.makedirs(sources)
        with open(os.path.join(sources, 'legacy.json'), 'w', encoding='utf-8') as f:
            json.dump(RULE, f, ensure_ascii=False)
        # 在解释器启动时替换网络层，整条链路不发真实请求。
        with open(os.path.join(tmp, 'sitecustomize.py'), 'w', encoding='utf-8') as f:
            f.write('import os as _os, sys as _sys\n'
                    '_sys.path.insert(0, _os.path.join(_os.path.dirname(__file__), "shims"))\n'
                    'import v2_source\n'
                    '_SEARCH = %r\n_DETAIL = %r\n'
                    'def _fake(url, method="GET", headers=None, data=None, timeout=15, px=0):\n'
                    '    return v2_source._Resp((_SEARCH if "/search?" in url else _DETAIL).encode("utf-8"), 200, {})\n'
                    'v2_source._net_fetch = _fake\n' % (SEARCH_HTML, DETAIL_HTML))
        payload = {
            'sourcePath': os.path.join(sources, 'legacy.json'),
            'operation': 'detail',
            'args': [['https://example.com/v/1.html']],
            'http': {'ua': '', 'referer': ''},
        }
        env = dict(os.environ)
        env['PYTHONPATH'] = tmp + os.pathsep + env.get('PYTHONPATH', '')
        env['SCRIPTING_QUERY_PARAMETERS'] = json.dumps({'payload': json.dumps(payload)})
        proc = subprocess.run([sys.executable, os.path.join(tmp, 'runtime.py')],
                              cwd=tmp, env=env, capture_output=True, text=True, timeout=60)
        lines = [l for l in proc.stdout.split('\n') if l.startswith('VH_RESULT=')]
        must(lines, 'runtime 未输出 VH_RESULT：stdout=%r stderr=%r'
             % (proc.stdout[-400:], proc.stderr[-400:]))
        out = json.loads(lines[-1][len('VH_RESULT='):])
        must(out.get('ok') is True, 'runtime 执行失败：%r' % out)
        data = out.get('data') or {}
        # 详情必须归一成 TVBox 口径 {'list':[详情]}：早先 v2 引擎的
        # 扁平详情没包 list，前端 data.list[0] 恒为空（表现为「详情为空」）。
        items = data.get('list') or []
        must(items, '详情未包成 list：%r' % data)
        must(items[0].get('vod_play_from') == '线路一', '线路串未生成：%r' % items[0])
        must(items[0].get('vod_play_url') == (
            '第1集$https://example.com/play/1.m3u8'
            '#第2集$https://example.com/play/2.m3u8'), '选集串未生成：%r' % items[0].get('vod_play_url'))


check('v2 引擎解析老站源搜索页（XPath + absoluteURL）', _search)
check('v2 引擎解析老站源详情选集（分组 + 相对 XPath）', _detail)
check('选集剔除分集抽屉（1-20/全集）与重复链接', _drawer)
check('v2 引擎直链播放与请求头', _player)
check('runtime 接入 website_v2 并适配 TVBox 选集串', _runtime_wire)
check('runtime 实跑 .json v2 规则产出 TVBox 选集串', _runtime_v2_exec)

failed = 0
for name, ok, err in results:
    if not ok:
        failed += 1
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  -> ' + err))
print('---')
print('%d/%d 通过' % (len(results) - failed, len(results)))
sys.exit(1 if failed else 0)
