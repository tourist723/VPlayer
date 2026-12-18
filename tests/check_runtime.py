"""离线校验 runtime.py 的桥协议：不需要 iOS、不需要联网。

用法：python tests/check_runtime.py
做法：把 runtime.py + vhsession.py + base/ 复制到临时目录，塞入桩源，再用真实入口跑。
会话复用需要在同一个解释器里连跑两次，所以单独起一个 runpy 驱动。
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

STUB = '''from base.spider import Spider as Base


class Spider(Base):
    n = 0

    def homeContent(self, filter=False):
        Spider.n += 1
        self.n = Spider.n
        print('stub home called')
        ua = (getattr(self, 'http', {}) or {}).get('User-Agent', '')
        return {'class': [{'type_id': '1', 'type_name': '分类'}], 'n': self.n, 'ua': ua}

    def categoryContent(self, tid, pg='1', filter=False, extend=None):
        return {'list': [{'vod_id': tid, 'vod_name': 'page-' + str(pg)}], 'page': int(pg), 'pagecount': 3}

    def searchContent(self, key, quick=False, pg='1'):
        return {'list': [{'vod_id': key, 'vod_name': key}], 'page': int(pg), 'pagecount': 2}

    def detailContent(self, ids):
        return {'list': [{'vod_id': ids[0], 'vod_play_from': '线路A$$$线路B',
                          'vod_play_url': '第1集$http://a.example/1.m3u8#第2集$http://a.example/2.m3u8$$$第1集$http://b.example/1.m3u8'}]}

    def playerContent(self, flag, id, vipFlags=None):
        print('resolve ' + flag)
        return {'parse': 0, 'url': id, 'header': {'Referer': 'http://example.test/'}}
'''

BROKEN = 'def oops(:\n    pass\n'

# 慢源：批量搜索必须按「单源预算」判死，不能被它拖住整批。
SLOW = '''import time
from base.spider import Spider as Base


class Spider(Base):
    def searchContent(self, key, quick=False, pg='1'):
        time.sleep(6)
        return {'list': [{'vod_id': 'slow', 'vod_name': key}]}
'''

SHIM_STUB = '''import requests, urllib3
from base.spider import Spider as Base


class Spider(Base):
    def homeContent(self, filter=False):
        return {'class': [], 'list': [], 'requests': requests.__version__,
                'urllib3': urllib3.__version__}
'''

DRIVER = '''import contextlib, io, json, os, runpy


def call(payload):
    os.environ['SCRIPTING_QUERY_PARAMETERS'] = json.dumps({'payload': json.dumps(payload)})
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        runpy.run_path(os.path.join(os.getcwd(), 'runtime.py'), run_name='__main__')
    line = [l for l in buf.getvalue().split('\\n') if l.startswith('VH_RESULT=')][-1]
    return json.loads(line[len('VH_RESULT='):])


payload = {'sourcePath': os.path.join(os.getcwd(), 'sources', 'stub.py'), 'operation': 'home', 'args': [False]}
a = call(payload)
b = call(payload)
print('SESSION=' + json.dumps({'n1': a['data']['n'], 'n2': b['data']['n'],
                               'reused1': a.get('reused'), 'reused2': b.get('reused')}))
'''


def build_root(tmp):
    shutil.copy(os.path.join(ROOT, 'runtime.py'), os.path.join(tmp, 'runtime.py'))
    shutil.copy(os.path.join(ROOT, 'vhsession.py'), os.path.join(tmp, 'vhsession.py'))
    shutil.copytree(os.path.join(ROOT, 'base'), os.path.join(tmp, 'base'))
    shutil.copytree(os.path.join(ROOT, 'shims'), os.path.join(tmp, 'shims'))
    src = os.path.join(tmp, 'sources')
    os.makedirs(src)
    with open(os.path.join(src, 'stub.py'), 'w', encoding='utf-8') as f:
        f.write(STUB)
    with open(os.path.join(src, 'broken.py'), 'w', encoding='utf-8') as f:
        f.write(BROKEN)
    with open(os.path.join(src, 'slow.py'), 'w', encoding='utf-8') as f:
        f.write(SLOW)
    with open(os.path.join(src, 'note.txt'), 'w', encoding='utf-8') as f:
        f.write('not python')
    with open(os.path.join(src, 'shimstub.py'), 'w', encoding='utf-8') as f:
        f.write(SHIM_STUB)
    with open(os.path.join(tmp, 'driver.py'), 'w', encoding='utf-8') as f:
        f.write(DRIVER)
    return tmp


def run(root, source_rel, operation, args, http=None, extra=None):
    payload = {'sourcePath': os.path.join(root, source_rel), 'operation': operation, 'args': args,
               'http': http or {'ua': '', 'referer': ''}}
    if extra:
        payload.update(extra)
    env = dict(os.environ)
    env['SCRIPTING_QUERY_PARAMETERS'] = json.dumps({'payload': json.dumps(payload)})
    proc = subprocess.run([sys.executable, os.path.join(root, 'runtime.py')],
                          cwd=root, env=env, capture_output=True, text=True, timeout=60)
    lines = [l for l in proc.stdout.split('\n') if l.startswith('VH_RESULT=')]
    if not lines:
        raise AssertionError('未输出 VH_RESULT：stdout=%r stderr=%r' % (proc.stdout[-400:], proc.stderr[-400:]))
    return json.loads(lines[-1][len('VH_RESULT='):])


def run_many(root, paths, key, concurrency=4, budget=None, live=None):
    payload = {'sourcePath': '', 'operation': 'searchMany', 'args': [paths, key],
               'concurrency': concurrency, 'http': {'ua': '', 'referer': ''}}
    if budget is not None:
        payload['budget'] = budget
    if live is not None:
        payload['live'] = live
    env = dict(os.environ)
    env['SCRIPTING_QUERY_PARAMETERS'] = json.dumps({'payload': json.dumps(payload)})
    proc = subprocess.run([sys.executable, os.path.join(root, 'runtime.py')],
                          cwd=root, env=env, capture_output=True, text=True, timeout=60)
    lines = [l for l in proc.stdout.split('\n') if l.startswith('VH_RESULT=')]
    if not lines:
        raise AssertionError('未输出 VH_RESULT：stdout=%r stderr=%r' % (proc.stdout[-400:], proc.stderr[-400:]))
    return json.loads(lines[-1][len('VH_RESULT='):])


def run_session(root):
    proc = subprocess.run([sys.executable, os.path.join(root, 'driver.py')],
                          cwd=root, env=dict(os.environ), capture_output=True, text=True, timeout=90)
    lines = [l for l in proc.stdout.split('\n') if l.startswith('SESSION=')]
    if not lines:
        raise AssertionError('会话驱动未输出：stdout=%r stderr=%r' % (proc.stdout[-400:], proc.stderr[-400:]))
    return json.loads(lines[-1][len('SESSION='):])


def main():
    failures = []
    checks = []

    def check(name, fn):
        try:
            fn()
            checks.append((name, True, ''))
        except Exception as e:  # noqa: BLE001
            checks.append((name, False, str(e)))
            failures.append(name)

    with tempfile.TemporaryDirectory() as tmp:
        root = build_root(tmp)

        def home():
            out = run(root, 'sources/stub.py', 'home', [False])
            assert out['ok'] is True, out
            assert len(out['data']['class']) == 1, out['data']
            assert 'stub home called' in out['logs'], out['logs']
            assert out.get('reused') is False, out

        def page_passthrough():
            out = run(root, 'sources/stub.py', 'category', ['1', '2', False, {}])
            assert out['data']['page'] == 2, out['data']
            assert out['data']['list'][0]['vod_name'] == 'page-2', out['data']
            assert out['data']['pagecount'] == 3, out['data']

        def search_page():
            out = run(root, 'sources/stub.py', 'search', ['示例', False, '2'])
            assert out['data']['page'] == 2, out['data']
            assert out['data']['pagecount'] == 2, out['data']

        def detail_play():
            out = run(root, 'sources/stub.py', 'detail', [['42']])
            v = out['data']['list'][0]
            assert v['vod_play_from'] == '线路A$$$线路B', v
            assert v['vod_play_url'].count('#') == 1, v
            out = run(root, 'sources/stub.py', 'play', ['线路A', 'http://a.example/1.m3u8', []])
            assert out['data']['parse'] == 0 and out['data']['url'] == 'http://a.example/1.m3u8', out['data']
            assert out['data']['header']['Referer'] == 'http://example.test/', out['data']

        def custom_headers():
            out = run(root, 'sources/stub.py', 'home', [False], {'ua': 'TestAgent/1.0', 'referer': ''})
            assert out['data']['ua'] == 'TestAgent/1.0', out['data']

        def shims_injected():
            out = run(root, 'sources/shimstub.py', 'home', [False])
            assert out['ok'] is True, out
            assert out['data']['requests'], out['data']
            assert out['data']['urllib3'], out['data']

        def session_reuse():
            got = run_session(root)
            assert got['n1'] == 1, got
            assert got['n2'] == 2, got
            assert got['reused1'] is False and got['reused2'] is True, got

        def fallback_without_session():
            sub = os.path.join(tmp, 'nosession')
            os.makedirs(sub)
            shutil.copy(os.path.join(ROOT, 'runtime.py'), os.path.join(sub, 'runtime.py'))
            shutil.copytree(os.path.join(ROOT, 'base'), os.path.join(sub, 'base'))
            os.makedirs(os.path.join(sub, 'sources'))
            shutil.copy(os.path.join(root, 'sources', 'stub.py'), os.path.join(sub, 'sources', 'stub.py'))
            out = run(sub, 'sources/stub.py', 'home', [False])
            assert out['ok'] is True, out
            assert out.get('reused') is False, out

        def reject_traversal():
            out = run(root, 'sources/../runtime.py', 'home', [False])
            assert out['ok'] is False, out
            assert '不在允许的源目录' in out['error'], out['error']

        def allow_extra_dirs():
            # 早先把导入的源搬到 App 级 Documents，白名单不认新目录 → 全部源被拒，
            # 界面上却显示「全部失败」。allowDirs 必须能放行持久源目录。
            vault = os.path.join(tmp, 'vault')
            os.makedirs(vault)
            shutil.copy(os.path.join(root, 'sources', 'stub.py'), os.path.join(vault, 'stub.py'))
            outside = os.path.join(vault, 'stub.py')
            blocked = run(root, outside, 'home', [False])
            assert blocked['ok'] is False, blocked
            assert '不在允许的源目录' in blocked['error'], blocked['error']
            ok = run(root, outside, 'home', [False], extra={'allowDirs': [vault]})
            assert ok['ok'] is True, ok
            assert ok['data']['class'], ok['data']
            # 越界仍要拒绝：allowDirs 之外的同级目录不能借道读进来。
            sibling = os.path.join(tmp, 'other', 'stub.py')
            os.makedirs(os.path.dirname(sibling))
            shutil.copy(os.path.join(root, 'sources', 'stub.py'), sibling)
            bad = run(root, sibling, 'home', [False], extra={'allowDirs': [vault]})
            assert bad['ok'] is False, bad

        def check_sources_report():
            vault = os.path.join(tmp, 'vault2')
            os.makedirs(vault)
            good = os.path.join(root, 'sources', 'stub.py')
            missing = os.path.join(vault, 'gone.py')
            out = run(root, '', 'checkSources', [[good, missing]], extra={'allowDirs': [vault]})
            assert out['ok'] is True, out
            data = out['data']
            assert data['checked'] == 2, data
            assert len(data['bad']) == 1, data['bad']
            assert data['bad'][0]['reason'] == '文件不存在', data['bad']
            assert len(data['roots']) >= 2, data['roots']

        def reject_non_py():
            out = run(root, 'sources/note.txt', 'home', [False])
            assert out['ok'] is False, out

        def reject_unknown_operation():
            out = run(root, 'sources/stub.py', 'unknown', [])
            assert out['ok'] is False, out
            assert 'KeyError' in out['error'], out['error']

        def report_source_crash():
            out = run(root, 'sources/broken.py', 'home', [False])
            assert out['ok'] is False, out
            assert 'SyntaxError' in out['error'], out['error']

        def search_many_deadline():
            import time as _t
            t0 = _t.time()
            out = run_many(root, [os.path.join(root, 'sources', 'stub.py'),
                                  os.path.join(root, 'sources', 'slow.py')], '示例', 4, 2)
            cost = _t.time() - t0
            assert out['ok'] is True, out
            items = out['data']['results']
            assert len(items) == 2, items
            assert items[0]['ok'] is True, items
            # 慢源到点即判死，不再等它 6 秒睡完。
            assert items[1]['ok'] is False, items
            assert 'TimeoutError' in items[1]['error'] or 'EarlyCutoff' in items[1]['error'], items
            assert cost < 6, '单源预算没生效，整批耗时 %.1fs' % cost

        def live_stream():
            """流式通道：每完成一个源就落一行，先完成的源不用等整批。"""
            out = run_many(root, [os.path.join(root, 'sources', 'stub.py'),
                                  os.path.join(root, 'sources', 'slow.py')], '示例', 4, 2,
                           live='t_stream')
            assert out['ok'] is True, out
            live_file = os.path.join(root, '.vh_live_t_stream.jsonl')
            assert os.path.isfile(live_file), '未生成流式文件'
            with open(live_file, 'r', encoding='utf-8') as fh:
                rows = [json.loads(l) for l in fh if l.strip()]
            assert rows, '流式文件为空'
            # 阶段标记要在最前面（真机超时后靠它判断卡在哪一步）。
            assert rows[0].get('t') == 'start', rows[:2]
            marks = [r['t'] for r in rows if 't' in r]
            assert 'threads' in marks and 'done' in marks, marks
            # 快源要先落盘：等整批结束再写就等于没流式。
            hits = [r for r in rows if 'i' in r]
            assert any(r['i'] == 0 and r['r']['ok'] is True for r in hits), rows

        def live_path_guard():
            """短名只允许安全字符，且永远落在 runtime.py 所在目录。"""
            sys.path.insert(0, root)
            import runtime as R
            assert R._live_path('') is None
            p = R._live_path('a1_-Z')
            assert p and os.path.dirname(os.path.abspath(p)) == os.path.abspath(root), p
            assert os.path.basename(p) == '.vh_live_a1_-Z.jsonl', p
            sneaky = R._live_path('../x')
            assert sneaky is None or os.path.basename(sneaky) == '.vh_live_..x.jsonl', sneaky

        def live_abs_path_and_probe():
            """绝对路径只认 `.vh_live_*.jsonl`，liveProbe 只写标记不加载源。"""
            sys.path.insert(0, root)
            import runtime as R
            outside = os.path.join(root, 'live')
            os.makedirs(outside, exist_ok=True)
            want = os.path.join(outside, '.vh_live_b0_1.jsonl')
            assert R._live_path(want) == want, R._live_path(want)
            # 不许被写成任意文件：名字不符合约定一律拒绝。
            assert R._live_path(os.path.join(outside, 'evil.jsonl')) is None
            assert R._live_path(os.path.join(outside, '.vh_live_x.txt')) is None
            # 真的写一次：两条标记
            with open(want, 'w', encoding='utf-8') as fh:
                fh.write('')
            R._live_mark(want, 'start', probe=1)
            R._live_mark(want, 'done', probe=1)
            rows = [json.loads(l) for l in open(want, encoding='utf-8') if l.strip()]
            assert [r.get('t') for r in rows] == ['start', 'done'], rows

        def thread_fail_fast():
            """线程一个都起不来时必须立刻整批返回，不许干等到预算用完（真机上是 40s 超时）。"""
            import time as _t
            sys.path.insert(0, root)
            import runtime as R
            real = R.threading.Thread.start

            def boom(self):
                raise RuntimeError("can't start new thread")

            R.threading.Thread.start = boom
            try:
                t0 = _t.time()
                res = R._batch_search_deadline(
                    [os.path.join(root, 'sources', 'stub.py')] * 3, '示例', {}, 4, 12, None)
                cost = _t.time() - t0
            finally:
                R.threading.Thread.start = real
            assert len(res) == 3, res
            assert all(r['ok'] is False and 'ThreadError' in r['error'] for r in res), res
            # 预算是 12s：必须秒级返回，不能把整批拖到预算上限。
            assert cost < 3, '线程起不来时没有快速失败，耗时 %.1fs' % cost

        def bom_tolerant():
            """源文件中间夹零宽字符/重复 BOM 时仍要能加载。

            真机日志里有个源每批都失败：invalid character '\\ufeff' —— 文件头的
            BOM 有 utf-8-sig 兜着，夹在中间的那个没人管，整源报废。
            """
            bad = os.path.join(root, 'sources', 'bom.py')
            body = STUB.replace('class Spider', '\ufeff\nclass Spider', 1)
            with open(bad, 'w', encoding='utf-8') as f:
                f.write('\ufeff' + body)   # 文件头再叠一个，模拟重复 BOM
            out = run(root, 'sources/bom.py', 'home', [False])
            assert out['ok'] is True, out
            assert len(out['data']['class']) == 1, out['data']
            # 诊断要能报出「清洗过哪个源」，否则用户永远不知道那个坏源好了。
            out2 = run_many(root, [bad], '示例', 1)
            assert out2['ok'] is True, out2
            stats = out2['data'].get('stats') or {}
            assert any(str(x).startswith('bom.py') for x in (stats.get('sanitized') or [])), stats
            # 白名单式正则永远漏字符：真机上那个源每批都挂在同一个文件上，
            # 报的字符不在 [\ufeff\u200b\u200c\u200d\u2060] 里。改成按 Unicode
            # 类别剔除之后，软连字符(U+00AD)、双向控制符(U+202E) 也要能救回来。
            zw = os.path.join(root, 'sources', 'zw.py')
            body2 = STUB.replace('class Spider',
                                 chr(0xAD) + '\n' + chr(0x202E) + 'class Spider', 1)
            with open(zw, 'w', encoding='utf-8') as f:
                f.write(body2)
            out3 = run_many(root, [zw], '示例', 1)
            assert out3['ok'] is True, out3
            assert (out3['data'].get('stats') or {}).get('ok') == 1, out3['data'].get('stats')
            assert any(str(x).startswith('zw.py') for x in ((out3['data'].get('stats') or {}).get('sanitized') or [])), out3
            # 全角冒号 U+FF1A：真机报的就是它。标点不是不可见字符，剔不掉，
            # 只能 NFKC 归一成 ASCII 冒号 —— 否则这个源永远挂在每一批里。
            fw = os.path.join(root, 'sources', 'fw.py')
            body3 = STUB + chr(10) + 'FULLWIDTH = {1' + chr(0xFF1A) + '2}' + chr(10)
            with open(fw, 'w', encoding='utf-8') as f:
                f.write(body3)
            out4 = run_many(root, [fw], '示例', 1)
            assert out4['ok'] is True, out4
            assert (out4['data'].get('stats') or {}).get('ok') == 1, out4['data'].get('stats')
            assert any(str(x).startswith('fw.py') for x in ((out4['data'].get('stats') or {}).get('sanitized') or [])), out4

        def compile_guard_any_filename():
            """不管是谁编译、用什么文件名，都要能救回来。

            真机的 SyntaxError 里文件名是纯文件名
            （`(import_1797...)`），而不是 searchMany 传的全路径 ——
            说明那次 compile 不是 _exec_source_file 发起的。
            所以清洗挂在 builtins.compile 上，而不是只挂在按文件加载那条路。
            """
            code = (
                "import sys; sys.path.insert(0, %r); import vhsession; "
                "c = compile('x = {1' + chr(0xFF1A) + '2}', 'import_a.py', 'exec'); "
                "g = {}; exec(c, g); "
                "print('VALUE', g['x'], vhsession.sanitized_sources())"
            ) % root
            out = subprocess.run([sys.executable, '-c', code], capture_output=True, text=True)
            assert out.returncode == 0, out.stderr[-400:]
            assert 'VALUE {1: 2}' in out.stdout, out.stdout
            assert 'import_a.py' in out.stdout, out.stdout
            # importlib 的 source_to_code 传进来的是 bytes：关口只认 str 时
            # 这条路整条漏掉 —— 真机那个源正是「自己用 importlib 加载兄弟文件」，
            # 报错行号 12，和这里构造的行号一致。
            nl = chr(10)
            sib = nl * 11 + 'class Spider' + chr(0xFF1A) + nl + '    def searchContent(self)' + chr(0xFF1A) + nl + '        return 1' + nl
            code2 = (
                "import sys; sys.path.insert(0, %r); import vhsession; "
                "src = (%r).encode('utf-8'); "
                "c = compile(src, 'sib.py', 'exec'); "
                "g = {}; exec(c, g); "
                "print('BYTES', 'Spider' in g, vhsession.sanitized_sources())"
            ) % (root, sib)
            out2 = subprocess.run([sys.executable, '-c', code2], capture_output=True, text=True)
            assert out2.returncode == 0, out2.stderr[-400:]
            assert 'BYTES True' in out2.stdout, out2.stdout
            assert 'sib.py@12' in out2.stdout, out2.stdout

        def dup_content_skipped():
            """同一个源文件被复制成多份：只搜一次，并在统计里报出来。

            真机十几批、每批「首败」都是同一个文件名 + 同一个路径哈希，
            可按路径/文件名去重全是 0 —— 副本的写法各不相同，字符串判据追不上。
            文件内容的 crc 不会骗人：内容相同必然行为相同。
            """
            a = os.path.join(root, 'sources', 'copy_a.py')
            b = os.path.join(root, 'sources', 'copy_b.py')
            shutil.copy(os.path.join(ROOT, 'sources', 'demo.py'), a)
            shutil.copy(os.path.join(ROOT, 'sources', 'demo.py'), b)
            out = run_many(root, [a, b], '测试', 2)
            assert out['ok'] is True, out
            st = out['data'].get('stats') or {}
            assert st.get('dup') == 1, st
            assert st.get('ok') == 1, st
            assert st.get('dupSample'), st

        def fail_kinds():
            """失败构成要能分开「网络不行」和「源自己坏」—— 只报「通 N 个」永远分不清。"""
            bad = os.path.join(root, 'sources', 'boom.py')
            with open(bad, 'w', encoding='utf-8') as f:
                f.write('class Spider' + chr(0xFF1A) + chr(10) + '    pass' + chr(10))
            out = run_many(root, [bad], '测试', 1)
            st = out['data'].get('stats') or {}
            assert st.get('ok') == 0, st
            assert (st.get('kinds') or {}).get('源', 0) >= 1, st
            # 首败哈希必须是**内容**的 crc：以前算的是路径字符串的 crc，
            # 两份内容一样、路径不同的副本会显示成两个哈希，恰好盖住「同一份源」。
            import zlib
            body = open(bad, 'rb').read()
            want = ('%08x' % (zlib.crc32(body) & 0xffffffff))[:6]
            got = (st.get('bad') or [{}])[0].get('h')
            assert got == want, (got, want)

        def demo_source():
            """内置示例源必须能在真实 runtime 下跑通 home / detail / play（离线、不联网）。"""
            shutil.copy(os.path.join(ROOT, 'sources', 'demo.py'),
                        os.path.join(root, 'sources', 'demo.py'))
            out = run(root, 'sources/demo.py', 'home', [False])
            assert out['ok'] is True, out
            data = out['data']
            assert len(data.get('class') or []) == 3, data
            assert len(data.get('list') or []) == 4, data
            out = run(root, 'sources/demo.py', 'detail', [['demo-1']])
            assert out['ok'] is True, out
            v = (out['data'].get('list') or [{}])[0]
            assert v.get('vod_play_url', '').count('#') == 5, v
            # 播放地址是公开测试流，不指向任何真实站点。
            assert 'test-streams.mux.dev' in v['vod_play_url'], v
            out = run(root, 'sources/demo.py', 'play', ['示例线路', 'ignored', []])
            assert out['ok'] is True and out['data']['parse'] == 0, out
            assert 'test-streams.mux.dev' in out['data']['url'], out['data']

        check('home 返回数据并捕获 print 日志', home)
        check('category 透传页码与 pagecount', page_passthrough)
        check('search 透传页码', search_page)
        check('detail 多线路与 play 取流', detail_play)
        check('请求头注入到源', custom_headers)
        check('第三方源 shims 注入 sys.path', shims_injected)
        check('同进程复用源实例', session_reuse)
        check('缺 vhsession.py 时自动降级', fallback_without_session)
        check('拒绝 sources 目录越界', reject_traversal)
        check('允许持久源目录（allowDirs）且不放行同级目录', allow_extra_dirs)
        check('源文件自检列出读不到的文件', check_sources_report)
        check('拒绝非 .py 源', reject_non_py)
        check('未知动作返回结构化错误', reject_unknown_operation)
        check('源语法错误被结构化上报', report_source_crash)

        def parallel_load():
            """整批源的加载必须并发，否则整批预算会被「排队」吃光。

            真机日志（09:12:20）把「整批通 0」钉死在加载阶段：
            超时构成 487 个里 load 371 / 未开始 113 / search 仅 3 —— 76% 的失败源
            根本没走到搜索请求。根因是 vhsession.get_spider 里那把全局加载锁把
            一批源的加载串行化：单源 p50 1.6s、最慢 15.5s，累加 141s，
            而整批预算只有 16-28s，队尾三十多个源还在排队就被判超时。
            这里用 6 个「模块级 sleep 0.5s」的源验证：串行要 3s 以上，并发应近似 0.5s。
            """
            import time as _t
            sys.path.insert(0, root)
            import runtime as R
            body = ('import time\nfrom base.spider import Spider as Base\n'
                    'time.sleep(0.5)\n\n'
                    'SRC_NO = %d\n\n\n'
                    'class Spider(Base):\n'
                    '    def searchContent(self, key, quick=False, pg="1"):\n'
                    '        return {"list": [{"vod_id": key, "vod_name": key}]}\n')
            paths = []
            for i in range(6):
                p = os.path.join(root, 'sources', 'slowload%d.py' % i)
                with open(p, 'w', encoding='utf-8') as f:
                    # 内容必须各不相同：同内容会被 crc 判重跳过，测不到加载。
                    f.write(body % i)
                paths.append(p)
            t0 = _t.time()
            res = R._batch_search_deadline(paths, '示例', {}, 6, 20, None)
            cost = _t.time() - t0
            assert all(r and r['ok'] for r in res), res
            assert cost < 2.0, '6 个 0.5s 的源用了 %.1fs：加载仍被串行化' % cost
            assert (R._BATCH_STATS or {}).get('par') == 6, R._BATCH_STATS

        def unserializable_data():
            """源把异常对象塞进返回值时，不能连累整批结果。

            真机日志：48× Error: 源执行出错：TypeError: Object of type
            SSLError is not JSON serializable —— 一个源的返回里带了个 SSLError
            实例，整批的结果 dump 失败，整批源一起被判失败。
            """
            p = os.path.join(root, 'sources', 'objerr.py')
            with open(p, 'w', encoding='utf-8') as f:
                f.write('from base.spider import Spider as Base\n\n\n'
                        'class Spider(Base):\n'
                        '    def searchContent(self, key, quick=False, pg="1"):\n'
                        '        return {"list": [{"vod_id": key, "vod_name": key}], "raw": object()}\n')
            out = run_many(root, [os.path.join(root, 'sources', 'stub.py'), p], '示例', 2)
            assert out['ok'] is True, out
            res = (out.get('data') or {}).get('results') or []
            assert len(res) == 2, res
            assert any(r.get('ok') for r in res), res

        check('批量搜索按单源预算判死（慢源不拖整批）', search_many_deadline)
        check('批量搜索的源加载并发（不再排在全局锁后面）', parallel_load)
        check('源返回不可序列化对象时不拖垮整批', unserializable_data)
        check('流式通道逐源落盘', live_stream)
        check('流式短名限制在脚本目录', live_path_guard)
        check('流式绝对路径只认 .vh_live_*.jsonl', live_abs_path_and_probe)
        check('线程起不来时整批快速失败', thread_fail_fast)
        check('源文件夹杂零宽/BOM/全角标点仍能加载', bom_tolerant)
        check('编译关口：任意文件名/任意来源都能清洗', compile_guard_any_filename)
        check('同内容副本只搜一次', dup_content_skipped)
        check('失败构成按 网络/源 分桶', fail_kinds)
        check('内置示例源可跑通 home / detail / play', demo_source)

    width = max(len(n) for n, _, _ in checks)
    for name, ok, err in checks:
        print(('PASS ' if ok else 'FAIL ') + name.ljust(width) + ('' if ok else '  -> ' + err))
    print('---')
    print('%d/%d 通过' % (len(checks) - len(failures), len(checks)))
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
