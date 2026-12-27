"""TVBox / FongMi 风格 Spider 基类（面向第三方 .py 源）。

网络层优先使用 shims/requests（runtime.py 会把 shims/ 注入 sys.path）；
没有 requests 时退回标准库 urllib，保证基类本身零依赖也能启动。
"""
import json as _json
import re
import urllib.parse
import urllib.request

try:
    import requests as _requests
    HAVE_REQUESTS = True
except Exception:  # pragma: no cover
    _requests = None
    HAVE_REQUESTS = False

try:
    from pyquery import PyQuery as _PyQuery
except Exception:  # pragma: no cover
    _PyQuery = None


class _CompatStub(str):
    """未知属性的万能兜底：空串语义、可调用、可链式取属性。

    大量源会把基类未定义的成员当字符串或字典使用；直接 AttributeError 会让
    整个源在加载/解析阶段崩掉，这里用空串占位保持流程继续。
    """

    def __new__(cls, *args, **kwargs):
        return str.__new__(cls, '')

    def __call__(self, *args, **kwargs):
        return ''

    def __bool__(self):
        return False

    def __int__(self):
        return 0

    def __float__(self):
        return 0.0

    def __iter__(self):
        return iter(())

    def __contains__(self, item):
        return False

    def __len__(self):
        return 0

    def __getitem__(self, key):
        if isinstance(key, (int, slice)):
            try:
                return str.__getitem__(self, key)
            except Exception:
                return ''
        return None

    def __setitem__(self, key, value):
        pass

    def __getattr__(self, name):
        if name.startswith('__') and name.endswith('__'):
            raise AttributeError(name)
        return _CompatStub()

    def __add__(self, other):
        return '' + str(other)

    def __radd__(self, other):
        return str(other) + ''

    def __eq__(self, other):
        if isinstance(other, _CompatStub):
            return True
        if isinstance(other, str):
            return str.__eq__(self, other)
        return NotImplemented

    def __ne__(self, other):
        result = self.__eq__(other)
        if result is NotImplemented:
            return result
        return not result

    __hash__ = str.__hash__

    def get(self, key, default=None):
        return default

    def keys(self):
        return ()

    def items(self):
        return ()

    def values(self):
        return ()


# ---------------------------------------------------------------------------
# 无 requests 时的极简降级响应/会话
# ---------------------------------------------------------------------------
class _FallbackResponse:
    def __init__(self, status=200, headers=None, content=b'', url=''):
        self.status_code = status
        self.ok = 200 <= status < 400
        self.headers = dict(headers or {})
        self.content = content or b''
        self.url = url
        self.reason = ''
        self.encoding = 'utf-8'
        self.cookies = _FallbackCookies()
        self.history = []
        self.elapsed = None

    @property
    def text(self):
        return self.content.decode(self.encoding or 'utf-8', 'replace')

    def json(self):
        return _json.loads(self.text)

    def raise_for_status(self):
        if not self.ok:
            raise RuntimeError('HTTP %s' % self.status_code)

    def iter_content(self, chunk_size=65536, **kwargs):
        for i in range(0, len(self.content), chunk_size):
            yield self.content[i:i + chunk_size]

    def close(self):
        pass

    def __bool__(self):
        return True

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class _FallbackCookies:
    def __init__(self):
        self._c = {}

    def get(self, key, default=None):
        return self._c.get(key, default)

    def get_dict(self):
        return dict(self._c)

    def set(self, key, value, **kwargs):
        self._c[key] = value

    def update(self, other):
        try:
            self._c.update(dict(other or {}))
        except Exception:
            pass

    def items(self):
        return self._c.items()

    def __iter__(self):
        return iter(self._c)


class _FallbackSession:
    def __init__(self):
        self.headers = {'User-Agent': 'Mozilla/5.0'}
        self.cookies = _FallbackCookies()
        self.params = {}
        self.proxies = {}
        self.verify = False

    def _open(self, method, url, data, headers, timeout):
        body = None
        if data is not None:
            body = data.encode('utf-8') if isinstance(data, str) else data
        req = urllib.request.Request(url, data=body, headers=headers or {}, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return _FallbackResponse(getattr(r, 'status', 200) or 200,
                                         dict(r.headers), r.read(), url)
        except urllib.error.HTTPError as e:
            return _FallbackResponse(e.code, dict(e.headers), e.read(), url)
        except Exception:
            return _EmptyResp()

    def request(self, method, url, params=None, data=None, headers=None, timeout=15, **kwargs):
        if params:
            url += ('&' if '?' in url else '?') + urllib.parse.urlencode(params)
        if kwargs.get('json') is not None and data is None:
            data = _json.dumps(kwargs['json'], ensure_ascii=False)
            headers = dict(headers or {})
            headers.setdefault('Content-Type', 'application/json')
        return self._open(method, url, data, headers, timeout or 15)

    def get(self, url, **kwargs):
        return self.request('GET', url, **kwargs)

    def post(self, url, data=None, json=None, **kwargs):
        if json is not None and data is None:
            data = _json.dumps(json, ensure_ascii=False)
        return self.request('POST', url, data=data, **kwargs)

    def put(self, url, data=None, **kwargs):
        return self.request('PUT', url, data=data, **kwargs)

    def delete(self, url, **kwargs):
        return self.request('DELETE', url, **kwargs)

    def head(self, url, **kwargs):
        return self.request('HEAD', url, **kwargs)

    def close(self):
        pass

    def mount(self, *args, **kwargs):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class _EmptyResp:
    """请求失败时的空响应替身：falsy，但属性可访问，避免源直接崩溃。"""

    status_code = 0
    ok = False
    reason = ''
    url = ''
    encoding = 'utf-8'
    content = b''
    text = ''
    headers = {}
    history = []
    elapsed = None

    def __init__(self):
        self.cookies = _FallbackCookies()

    def json(self, **kwargs):
        return {}

    def raise_for_status(self):
        pass

    def iter_content(self, chunk_size=65536, **kwargs):
        return iter(())

    def close(self):
        pass

    def __bool__(self):
        return False

    def __repr__(self):
        return '<_EmptyResp>'


# ---------------------------------------------------------------------------
# Spider 基类
# ---------------------------------------------------------------------------
class Spider:
    """TVBox spider 抽象基类。子类覆盖内容接口实现具体站点解析。"""

    http = {}

    def __init__(self, *args, **kwargs):
        # 插件生态的服务端形态会以 Spider(t4_api=代理地址) 构造；本工作台
        # 没有本地媒体代理，记下但不使用，getProxyUrl 仍返回空串（见下）。
        self.t4_api = kwargs.get('t4_api') or (args[0] if args else '')
        # 子类可能把这些名字定义成只读 property 或方法；只补缺省值，且不覆盖子类定义。
        for name, value in (
            ('webSite', ''),
            ('config', {}),
            ('did', ''),
            ('siteUrl', ''),
            ('extend', ''),
            ('headers', {}),
            ('session', None),
            ('_cache', None),
        ):
            try:
                if value is None:
                    continue
                if name not in self.__dict__ and not self._defined_in_subclass(name):
                    setattr(self, name, value)
            except Exception:
                pass

    def _defined_in_subclass(self, name):
        try:
            for cls in type(self).__mro__:
                if cls is Spider:
                    break
                if name in cls.__dict__:
                    return True
        except Exception:
            return False
        return False

    # ---- 网络会话 ----
    def _resolve_session(self):
        sess = None
        try:
            sess = self.session
        except Exception:
            sess = None
        if sess is not None and not isinstance(sess, _CompatStub) and hasattr(sess, 'get'):
            return sess
        fresh = _requests.Session() if HAVE_REQUESTS else _FallbackSession()
        try:
            self.__dict__['session'] = fresh
        except Exception:
            pass
        return fresh

    def _request(self, method, url, headers=None, timeout=15, **kwargs):
        sess = self._resolve_session()
        h = {}
        try:
            h.update(dict(getattr(sess, 'headers', None) or {}))
        except Exception:
            pass
        try:
            extra = self.headers
        except Exception:
            extra = None
        if isinstance(extra, dict):
            h.update(extra)
        h.update(self.merged(headers))
        # 兼容 requests.Session/httpx.Client 不吃 px 关键字。
        # 旧实现无条件传 px=，22 个此类源每次 fetch() 都 TypeError 被静默吞掉。
        kw = dict(kwargs)
        if not isinstance(sess, _FallbackSession):
            kw.pop('px', None)  # 真 requests.Session 不吃 px
        try:
            return sess.request(method, url, headers=h, timeout=timeout, **kw)
        except TypeError as e:
            # 参数签名不匹配（如源传了 verify= 但 fallback 不支持），退到最简调用。
            try:
                kw2 = {}
                if 'data' in kw:
                    kw2['data'] = kw['data']
                if 'json' in kw:
                    kw2['json'] = kw['json']
                return sess.request(method, url, headers=h, timeout=timeout, **kw2)
            except Exception:
                return _EmptyResp()
        except Exception:
            return _EmptyResp()

    def merged(self, headers=None):
        # 请求头优先级：调用方显式传入 > 工作台「请求头」设置；源自身 headers 在 _request 里先行合并。
        merged = {}
        try:
            merged.update(dict(getattr(self, 'http', None) or {}))
        except Exception:
            pass
        merged.update(headers or {})
        return merged

    def fetch(self, url, headers=None, timeout=15, **kwargs):
        """HTTP 请求，返回 requests 风格响应；失败返回空响应桩（falsy）。

        兼容 TVBox 常见的 `self.fetch(url, method='POST', data=...)` 写法。
        """
        method = str(kwargs.pop('method', 'GET') or 'GET').upper()
        return self._request(method, url, headers=headers, timeout=timeout, **kwargs)

    def post(self, url, data=None, headers=None, timeout=15, json=None, **kwargs):
        """HTTP POST，兼容 requests.Session.post 的 data/json 参数。"""
        if json is not None and data is None:
            kwargs['json'] = json
        else:
            kwargs['data'] = data
        return self._request('POST', url, headers=headers, timeout=timeout, **kwargs)

    def put(self, url, data=None, headers=None, timeout=15, **kwargs):
        kwargs['data'] = data
        return self._request('PUT', url, headers=headers, timeout=timeout, **kwargs)

    def delete(self, url, headers=None, timeout=15, **kwargs):
        return self._request('DELETE', url, headers=headers, timeout=timeout, **kwargs)

    def head(self, url, headers=None, timeout=15, **kwargs):
        return self._request('HEAD', url, headers=headers, timeout=timeout, **kwargs)

    # ---- 常用辅助 ----
    def init(self, extend=''):
        self.extend = extend
        # 插件生态里 ext 也经 setExtendInfo 注入，两个名字保持同值，
        # 子类无论读 self.extend 还是 self.extendInfo 都能拿到配置串。
        self.extendInfo = extend

    def setExtendInfo(self, extend=''):
        self.extend = extend
        self.extendInfo = extend

    def html(self, text):
        """把 HTML 文本解析成可 .xpath() 的元素（插件生态基类工具集之一）。

        优先走 shims/lxml 的 XPath 子集；没有 lxml 时退回 bs4 文档对象
        （同样挂了 xpath 方法）。解析失败返回空文档桩，不抛错。
        """
        if isinstance(text, (bytes, bytearray)):
            text = bytes(text).decode('utf-8', 'replace')
        try:
            from lxml import etree
            return etree.HTML(text or '')
        except Exception:
            pass
        try:
            from bs4 import BeautifulSoup
            return BeautifulSoup(text or '', 'html.parser')
        except Exception:
            return _CompatStub()

    def regStr(self, reg, src, group=1):
        """正则取组：插件里常见的 regStr(正则, 文本) 写法，取不到返回 ''。"""
        try:
            m = re.search(reg, src or '', re.S)
            return m.group(group) if m else ''
        except Exception:
            return ''

    def cleanText(self, text):
        """去标签 + 压缩空白，插件清洗标题/简介时常用。"""
        text = re.sub(r'<[^>]+>', ' ', str(text or ''))
        return re.sub(r'\s+', ' ', text).strip()

    def getName(self):
        return 'Spider'

    def getDependence(self):
        return []

    def log(self, msg):
        print(msg)

    def debug(self, msg):
        print(msg)

    def getDid(self):
        try:
            return self.did or 'vhsession'
        except Exception:
            return 'vhsession'

    def getProxyUrl(self, *args, **kwargs):
        # 本工作台不提供本地媒体代理：返回空串，源拼出的图片地址会失效但不崩。
        return ''

    def getProxy(self, *args, **kwargs):
        return ''

    def getpq(self, html):
        if _PyQuery is None:
            return _CompatStub()
        try:
            return _PyQuery(html)
        except Exception:
            return _CompatStub()

    def loadPic(self, url, params=None):
        try:
            r = self.fetch(url)
            if r:
                return r.content
        except Exception:
            pass
        return b''

    # ---- 缓存 ----
    def _cache_store(self):
        c = self.__dict__.get('_cache')
        if not isinstance(c, dict):
            c = {}
            try:
                self.__dict__['_cache'] = c
            except Exception:
                pass
        return c

    def getCache(self, key):
        c = self.__dict__.get('_cache')
        return c.get(key) if isinstance(c, dict) else None

    def setCache(self, key, value):
        try:
            self._cache_store()[key] = value
        except Exception:
            pass
        return True

    def delCache(self, key):
        try:
            self._cache_store().pop(key, None)
        except Exception:
            pass
        return True

    # ---- TVBox 内容接口 ----
    def homeContent(self, filter=False):
        return {'class': [], 'list': [], 'filters': {}}

    def homeVideoContent(self):
        return self.homeContent(False)

    def categoryContent(self, tid, pg='1', filter=False, extend=None):
        return {'list': [], 'page': 1, 'pagecount': 1, 'limit': 20, 'total': 0}

    def detailContent(self, ids):
        return {'list': []}

    def searchContent(self, key, quick=False, pg='1'):
        return {'list': [], 'page': 1, 'pagecount': 1}

    def searchContentPage(self, key, quick=False, pg='1'):
        return self.searchContent(key, quick, pg)

    def playerContent(self, flag, id, vipFlags=None):
        return {'parse': 0, 'url': id, 'header': {}}

    def liveContent(self, url=''):
        return {'class': [], 'list': []}

    def action(self, action='', value=None):
        # 插件生态的交互通道是 action(动作, 用户输入) 两参；本工作台暂无
        # 对应 UI 入口，基类只保证签名可调用，子类覆盖也不会因参数个数崩。
        return {}

    def isVideoFormat(self, url):
        return bool(re.search(r'\.(m3u8|mp4|flv|mkv|avi|ts|mpd|mov|wmv|webm|m4v|f4v)(\?|$)', url or '', re.I))

    def manualVideoCheck(self):
        return True

    def localProxy(self, param):
        # 生态约定返回 [状态码, content_type, 内容] 三元组；本工作台不提供
        # 本地代理服务，基类返回 404 三元组，子类覆盖的代理逻辑不会被宿主调用
        # （依赖代理封面/播放的插件会降级，见兼容评估）。
        return [404, 'text/plain', '']

    def destroy(self):
        pass

    def close(self):
        # 服务端形态回收实例时调 close()，与 destroy 同义。
        self.destroy()

    # ---- 短名别名 ----
    def home(self, filter=False):
        return self.homeContent(filter)

    def category(self, tid, pg='1', filter=False, extend=None):
        return self.categoryContent(tid, pg, filter, extend)

    def detail(self, ids):
        return self.detailContent(ids)

    def search(self, key, quick=False, pg='1'):
        return self.searchContent(key, quick, pg)

    def play(self, flag, id, vipFlags=None):
        return self.playerContent(flag, id, vipFlags)

    def __getattr__(self, name):
        if name.startswith('__') and name.endswith('__'):
            raise AttributeError(name)
        return _CompatStub()


# 源对基类名的写法五花八门，全部补齐。
BaseSpider = Spider
SpiderBase = Spider
BaseSp = Spider
_BaseSpider = Spider
_Base = Spider
_B = Spider
_BaseSpiderProtocol = Spider
BaseSpile = Spider
Response = _FallbackResponse if not HAVE_REQUESTS else _requests.Response
