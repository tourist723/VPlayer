"""HTTP 兼容层核心：只用标准库实现 requests 的常用行为。

iOS 嵌入式 Python 不带 requests/urllib3，而 TVBox 生态的 .py 源几乎都依赖
requests 的 Session/Response 语义。这里提供一份最小但行为对齐的实现：
参数合并、Cookie 保持、gzip/deflate 解压、编码猜测、重定向开关、跳过 SSL 校验。
"""
import base64
import gzip
import http.client
import json as _json
import re
import socket
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zlib

DEFAULT_TIMEOUT = 15
DEFAULT_UA = (
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) '
    'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
)

# ---------------------------------------------------------------------------
# 全局代理 + 网络诊断（直连优先策略）
#   auto   先直连，超时/403/451/5xx 时换代理重试；按 host 缓存决策
#   direct 只直连
#   proxy  只走代理（代理不通时直接报错，不会退回直连）
# runtime 在加载源文件之前调用 set_global_proxy，所有 .py 源共享。
#
# 核心策略：
#   1. 直连优先：未知 host 第一跳永远直连
#   2. host 缓存：直连成功记 "direct"，代理成功记 "proxy"，TTL 180s
#   3. 缓存采信：已记 "proxy" 的 host 后续代理优先，不再白等直连探测
#   4. 直连规则：环回/局域网/127.0.0.1 一律硬直连（不走代理）
# ---------------------------------------------------------------------------
import threading as _threading

_GLOBAL_PROXY = {'url': '', 'mode': 'auto'}
_NETLOG = []
_LAST_BODY = {'text': '', 'url': '', 'status': 0}  # 最近一次响应体前 500 字符
_HOST_POLICY = {}      # hostname -> (value, ts)，value="direct"|"proxy"
_POLICY_TTL = 7 * 24 * 3600  # host 决策有效期（秒）：标记落盘后跨启动保留一周
_LOCK = _threading.Lock()
# 全源搜索专用：单请求超时封顶 + 不做逐跳换腿。
# 批量搜索时几百个源各占一条线程，任何一个源自己写 timeout=20 都会把整批
# 拖到 20s 以上；而「直连 8s + 代理 15s」两跳更是把死源的成本翻倍。
# 这两项只由 runtime.py 的 searchMany 在进程内临时打开，其它调用不受影响。
_TIMEOUT_CAP = None
_SINGLE_LEG = False


def set_timeout_cap(sec=None):
    """把本进程内所有请求的单次超时压到 sec 秒以内（None 取消）。"""
    global _TIMEOUT_CAP
    try:
        _TIMEOUT_CAP = float(sec) if sec and float(sec) > 0 else None
    except (TypeError, ValueError):
        _TIMEOUT_CAP = None


def set_single_leg(flag=False):
    """True = 只走第一跳出口，失败不换腿（批量搜索由整源重试兜底）。"""
    global _SINGLE_LEG
    _SINGLE_LEG = bool(flag)


def set_global_proxy(url='', mode='auto'):
    url = str(url or '').strip()
    mode = str(mode or 'auto').lower()
    if mode not in ('auto', 'direct', 'proxy'):
        mode = 'auto'
    changed = (_GLOBAL_PROXY['url'] != url or _GLOBAL_PROXY['mode'] != mode)
    _GLOBAL_PROXY['url'] = url
    _GLOBAL_PROXY['mode'] = mode
    # 只有代理设置真的变了才清内存缓存；每次调用都清会让「按站点标记」永远留不住。
    # 落盘的标记不清：标记错了也有另一条腿兜底，成功后会改记。
    if changed:
        with _LOCK:
            _HOST_POLICY.clear()
            _POLICY_LOADED[0] = False
    # 有的源绕过 requests 直接用 urllib.request.urlopen，装全局 opener 一起吃到代理。
    try:
        if url and mode == 'proxy':
            handler = urllib.request.ProxyHandler({'http': url, 'https': url})
        else:
            handler = urllib.request.ProxyHandler({})
        urllib.request.install_opener(urllib.request.build_opener(handler))
    except Exception:
        pass


def _host_of(url):
    """从 URL 提取 hostname（小写）。"""
    try:
        return (urllib.parse.urlparse(url).hostname or '').lower()
    except Exception:
        return ''


_POLICY_PATH = ['']
_POLICY_LOADED = [False]
_POLICY_SAVED_AT = [0.0]


def set_policy_path(path):
    """设置按站点策略的落盘文件（App 根目录持久存档旁）。"""
    path = str(path or '').strip()
    if path and path != _POLICY_PATH[0]:
        _POLICY_PATH[0] = path
        _POLICY_LOADED[0] = False


def _policy_load_locked():
    if _POLICY_LOADED[0] or not _POLICY_PATH[0]:
        return
    _POLICY_LOADED[0] = True
    try:
        import json as _json
        import time
        with open(_POLICY_PATH[0], 'r', encoding='utf-8') as f:
            data = _json.load(f)
        now = time.time()
        if isinstance(data, dict):
            for host, item in data.items():
                if isinstance(item, (list, tuple)) and len(item) == 2 and item[0] in ('direct', 'proxy'):
                    if now - float(item[1]) <= _POLICY_TTL:
                        _HOST_POLICY.setdefault(str(host), (item[0], float(item[1])))
    except Exception:
        pass


def _policy_save_locked():
    if not _POLICY_PATH[0]:
        return
    import time
    now = time.time()
    if now - _POLICY_SAVED_AT[0] < 2:
        return
    _POLICY_SAVED_AT[0] = now
    try:
        import json as _json
        import os
        items = sorted(_HOST_POLICY.items(), key=lambda kv: kv[1][1], reverse=True)[:2000]
        os.makedirs(os.path.dirname(_POLICY_PATH[0]), exist_ok=True)
        tmp = _POLICY_PATH[0] + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            _json.dump({h: [v, ts] for h, (v, ts) in items}, f)
        os.replace(tmp, _POLICY_PATH[0])
    except Exception:
        pass


def _policy_set(host, value):
    """记录某 host 的出站决策（"direct" | "proxy"），带时间戳并落盘。"""
    import time
    if not host:
        return
    with _LOCK:
        _policy_load_locked()
        old = _HOST_POLICY.get(host)
        _HOST_POLICY[host] = (value, time.time())
        if not old or old[0] != value:
            _POLICY_SAVED_AT[0] = 0.0  # 决策变了立刻落盘
        _policy_save_locked()


def _policy_get(host):
    """读取某 host 的出站决策；超过 TTL 视为未知。"""
    import time
    if not host:
        return None
    with _LOCK:
        _policy_load_locked()
        item = _HOST_POLICY.get(host)
    if not item:
        return None
    value, ts = item
    if time.time() - ts > _POLICY_TTL:
        with _LOCK:
            if _HOST_POLICY.get(host) is item:
                _HOST_POLICY.pop(host, None)
        return None
    return value


def net_log(limit=6):
    """最近几次请求的 (方法 地址 -> 状态)。空列表常因被墙/403，用于向用户解释原因。"""
    return list(_NETLOG[-limit:])


def last_body():
    """最近一次 HTTP 响应的简要信息：状态码、URL、前 300 字符。"""
    return dict(_LAST_BODY)


def _log_net(method, url, status, size=0):
    try:
        _NETLOG.append('%s %s -> %s（%s 字节）' % (method, str(url)[:110], status, size))
        if len(_NETLOG) > 30:
            del _NETLOG[:-30]
    except Exception:
        pass


# ---------------------------------------------------------------------------
# 异常：对齐 requests.exceptions 的常用类
# ---------------------------------------------------------------------------
class RequestException(IOError):
    def __init__(self, *args, **kwargs):
        self.response = kwargs.pop('response', None)
        self.request = kwargs.pop('request', None)
        super().__init__(*args)


class HTTPError(RequestException):
    pass


class ConnectionError(RequestException):
    pass


class Timeout(RequestException):
    pass


class ConnectTimeout(Timeout, ConnectionError):
    pass


class ReadTimeout(Timeout):
    pass


class SSLError(ConnectionError):
    pass


class ProxyError(ConnectionError):
    pass


class TooManyRedirects(RequestException):
    pass


class InvalidURL(RequestException, ValueError):
    pass


class MissingSchema(RequestException, ValueError):
    pass


class ChunkedEncodingError(RequestException):
    pass


class ContentDecodingError(RequestException):
    pass


class StreamConsumedError(RequestException):
    pass


class URLRequired(RequestException):
    pass


class RetryError(RequestException):
    pass


# ---------------------------------------------------------------------------
# 容器
# ---------------------------------------------------------------------------
class CaseInsensitiveDict(dict):
    """键大小写不敏感的字典（requests.structures.CaseInsensitiveDict 常用子集）。"""

    def __init__(self, data=None, **kwargs):
        super().__init__()
        if data is not None:
            self.update(data)
        if kwargs:
            self.update(kwargs)

    @staticmethod
    def _k(key):
        return str(key).lower()

    def __setitem__(self, key, value):
        super().__setitem__(self._k(key), value)

    def __getitem__(self, key):
        return super().__getitem__(self._k(key))

    def __delitem__(self, key):
        return super().__delitem__(self._k(key))

    def __contains__(self, key):
        return super().__contains__(self._k(key))

    def get(self, key, default=None):
        return super().get(self._k(key), default)

    def pop(self, key, *args):
        return super().pop(self._k(key), *args)

    def setdefault(self, key, default=None):
        return super().setdefault(self._k(key), default)

    def update(self, data=None, **kwargs):
        if data is not None:
            items = data.items() if hasattr(data, 'items') else data
            for k, v in items:
                self[k] = v
        for k, v in kwargs.items():
            self[k] = v

    def copy(self):
        return CaseInsensitiveDict(self)


class CookieJar:
    """Set-Cookie 的最小封装，兼容 requests.cookies.RequestsCookieJar 常用接口。"""

    def __init__(self, init=None):
        self._c = {}
        if init is not None:
            self.update(init)

    def set(self, name, value, **kwargs):
        self._c[str(name)] = str(value)

    def get(self, name, default=None):
        return self._c.get(str(name), default)

    def get_dict(self):
        return dict(self._c)

    def update(self, other):
        if other is None:
            return
        if isinstance(other, CookieJar):
            self._c.update(other._c)
        elif isinstance(other, dict):
            self._c.update({str(k): str(v) for k, v in other.items()})
        else:
            try:
                self._c.update(dict(other))
            except Exception:
                pass

    def update_from_headers(self, headers):
        for raw in _header_values(headers, 'set-cookie'):
            self._parse_set_cookie(raw)

    def _parse_set_cookie(self, raw):
        first = str(raw).split(';', 1)[0]
        if '=' not in first:
            return
        name, _, value = first.partition('=')
        name, value = name.strip(), value.strip()
        if name:
            self._c[name] = value

    def clear(self):
        self._c.clear()

    def copy(self):
        return CookieJar(self._c)

    def items(self):
        return self._c.items()

    def keys(self):
        return self._c.keys()

    def values(self):
        return self._c.values()

    def __iter__(self):
        return iter(self._c)

    def __len__(self):
        return len(self._c)

    def __contains__(self, key):
        return str(key) in self._c

    def __getitem__(self, key):
        return self._c[str(key)]

    def __setitem__(self, key, value):
        self._c[str(key)] = str(value)

    def __bool__(self):
        return bool(self._c)

    def __repr__(self):
        return '<CookieJar %r>' % (self._c,)


def _header_values(headers, name):
    """从一个响应头对象里取出同名头的全部值（可能有多个 Set-Cookie）。"""
    if headers is None:
        return []
    try:
        if hasattr(headers, 'get_all'):
            return [v for v in (headers.get_all(name) or [])]
    except Exception:
        pass
    try:
        items = headers.items() if hasattr(headers, 'items') else []
        return [v for k, v in items if str(k).lower() == name.lower()]
    except Exception:
        return []


def _header_first(headers, name, default=''):
    vals = _header_values(headers, name)
    return vals[0] if vals else default


# ---------------------------------------------------------------------------
# 响应
# ---------------------------------------------------------------------------
class _Elapsed:
    def __init__(self, seconds=0.0):
        self._seconds = seconds

    @property
    def total_seconds(self):
        return self._seconds

    @property
    def microseconds(self):
        return int(self._seconds * 1000000)

    def __repr__(self):
        return '0:00:%02d' % int(self._seconds)


class Response:
    """requests.Response 的常用子集。text 延迟解码，允许先改 encoding 再取 text。"""

    def __init__(self, status_code=200, headers=None, content=b'', url='',
                 reason='', request=None):
        self.status_code = int(status_code or 0)
        self.ok = 200 <= self.status_code < 400
        self.headers = CaseInsensitiveDict()
        self.cookies = CookieJar()
        self.cookies.update_from_headers(headers)
        if headers is not None:
            try:
                items = headers.items() if hasattr(headers, 'items') else headers
                for k, v in items:
                    self.headers[k] = v
            except Exception:
                pass
        self.content = content if content is not None else b''
        self.url = url or ''
        self.reason = reason or ''
        self.request = request
        self.history = []
        self.elapsed = _Elapsed()
        self._encoding = None
        self._text = None
        self._apparent = None

    # ---- 编码 ----
    @property
    def encoding(self):
        if self._encoding:
            return self._encoding
        m = re.search(r'charset\s*=\s*["\']?([\w\-]+)', self.headers.get('content-type', ''), re.I)
        if m:
            return m.group(1)
        return self.apparent_encoding or 'utf-8'

    @encoding.setter
    def encoding(self, value):
        self._encoding = value or None
        self._text = None

    def _guess_encoding(self, data):
        if not data:
            return None
        try:
            data.decode('utf-8')
            return 'utf-8'
        except Exception:
            pass
        for enc in ('gb18030', 'big5', 'shift_jis'):
            try:
                text = data.decode(enc)
                if '\ufffd' not in text:
                    return enc
            except Exception:
                continue
        return None

    @property
    def apparent_encoding(self):
        if self._apparent is None:
            data = self.content
            if isinstance(data, str):
                self._apparent = 'utf-8'
            else:
                self._apparent = self._guess_encoding(data)
        return self._apparent

    @property
    def text(self):
        if self._text is None:
            data = self.content
            if isinstance(data, str):
                self._text = data
            else:
                enc = self.encoding or 'utf-8'
                try:
                    self._text = data.decode(enc)
                except (UnicodeDecodeError, LookupError):
                    try:
                        self._text = data.decode(enc, 'replace')
                    except Exception:
                        self._text = data.decode('utf-8', 'replace')
        return self._text

    def json(self, **kwargs):
        try:
            return _json.loads(self.text, **kwargs)
        except Exception:
            s = (self.text or '').lstrip('\ufeff \t\r\n')
            i, j = s.find('{'), s.rfind('}')
            if i == -1 or j <= i:
                i, j = s.find('['), s.rfind(']')
            if 0 <= i < j:
                return _json.loads(s[i:j + 1], **kwargs)
            raise

    def raise_for_status(self):
        if not self.ok:
            raise HTTPError('HTTP %s %s' % (self.status_code, self.reason or ''), response=self)

    def iter_content(self, chunk_size=65536, decode_unicode=False):
        data = self.content if isinstance(self.content, bytes) else str(self.content).encode('utf-8')
        if not chunk_size:
            chunk_size = 65536
        for i in range(0, len(data), chunk_size):
            piece = data[i:i + chunk_size]
            yield piece.decode(self.encoding, 'replace') if decode_unicode else piece

    def iter_lines(self, chunk_size=65536, decode_unicode=False):
        text = self.text if decode_unicode else self.content
        if not isinstance(text, str):
            text = text.decode(self.encoding or 'utf-8', 'replace')
        for line in text.splitlines():
            yield line

    def close(self):
        pass

    def __bool__(self):
        return True

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def __repr__(self):
        return '<Response [%s]>' % self.status_code


class PreparedRequest:
    def __init__(self, method='GET', url='', headers=None, body=None):
        self.method = (method or 'GET').upper()
        self.url = url or ''
        self.headers = CaseInsensitiveDict(headers or {})
        self.body = body
        self._body = body

    def prepare(self, *args, **kwargs):
        return self

    def __repr__(self):
        return '<PreparedRequest [%s]>' % self.method


class Request:
    """requests.Request 的最小实现；主要用于 Request(...).prepare().url。"""

    def __init__(self, method=None, url=None, headers=None, files=None, data=None,
                 params=None, auth=None, cookies=None, hooks=None, json=None):
        self.method = method
        self.url = url
        self.headers = headers
        self.files = files
        self.data = data
        self.params = params
        self.auth = auth
        self.cookies = cookies
        self.hooks = hooks
        self.json = json

    def prepare(self):
        url = self.url or ''
        if self.params:
            url = _merge_params(url, self.params)
        body = self.data
        if self.json is not None and body is None:
            body = _json.dumps(self.json, ensure_ascii=False).encode('utf-8')
        return PreparedRequest(self.method or 'GET', url, self.headers, body)


# ---------------------------------------------------------------------------
# 会话
# ---------------------------------------------------------------------------
class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _norm_timeout(timeout):
    # 统一收敛成秒：源常把毫秒（30000）或 (connect, read) 元组塞进来。
    if isinstance(timeout, (tuple, list)) and timeout:
        vals = [t for t in timeout if isinstance(t, (int, float)) and t > 0]
        t = max(vals) if vals else DEFAULT_TIMEOUT
    elif isinstance(timeout, (int, float)) and timeout > 0:
        if timeout > 1000:
            timeout = timeout / 1000.0
        t = min(float(timeout), 60.0)
    else:
        t = DEFAULT_TIMEOUT
    # 全源搜索期间封顶（见 set_timeout_cap）：死源快速失败，别拖累整批。
    if _TIMEOUT_CAP is not None:
        t = min(t, _TIMEOUT_CAP)
    return t


def _merge_params(url, params):
    if not params:
        return url
    try:
        parsed = urllib.parse.urlsplit(url)
        if isinstance(params, dict):
            extra = [(str(k), str(v)) for k, v in params.items() if v is not None]
        else:
            extra = [(str(k), str(v)) for k, v in params if v is not None]
        query = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
        encoded = urllib.parse.urlencode(extra + query)
        return urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path,
                                        encoded, parsed.fragment))
    except Exception:
        return url


def _encode_url(url):
    """把 URL 里的中文/空格等非 ASCII 字符转义，避免 urllib 发送时编码失败。"""
    try:
        parts = urllib.parse.urlsplit(url)
        path = urllib.parse.quote(urllib.parse.unquote(parts.path),
                                  safe="/%:@!$&'()*+,;=~-._")
        query = urllib.parse.quote(urllib.parse.unquote(parts.query),
                                   safe="=&%:@!$'()*+,;/?~-._")
        fragment = urllib.parse.quote(urllib.parse.unquote(parts.fragment), safe="%")
        return urllib.parse.urlunsplit((parts.scheme, parts.netloc, path, query, fragment))
    except Exception:
        return url


def _encode_multipart(files, data):
    boundary = '----VHScript%s' % uuid.uuid4().hex
    out = []
    if isinstance(data, dict):
        for key, value in data.items():
            out.append(('--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n'
                        % (boundary, key, value)).encode('utf-8'))
    for name, value in (files or {}).items():
        filename = name
        content = value
        ctype = 'application/octet-stream'
        if isinstance(value, (tuple, list)):
            if len(value) == 2:
                filename, content = value
            elif len(value) >= 3:
                filename, content, ctype = value[0], value[1], value[2]
        if isinstance(content, str):
            content = content.encode('utf-8')
        head = ('--%s\r\nContent-Disposition: form-data; name="%s"; filename="%s"\r\n'
                'Content-Type: %s\r\n\r\n' % (boundary, name, filename, ctype))
        out.append(head.encode('utf-8') + (content or b'') + b'\r\n')
    out.append(('--%s--\r\n' % boundary).encode('utf-8'))
    return b''.join(out), 'multipart/form-data; boundary=%s' % boundary


def _decompress(data, headers):
    if not data:
        return data
    enc = (_header_first(headers, 'content-encoding') or '').lower()
    if not enc:
        return data
    try:
        if 'gzip' in enc:
            return gzip.decompress(data)
        if 'deflate' in enc:
            try:
                return zlib.decompress(data)
            except Exception:
                return zlib.decompress(data, -zlib.MAX_WBITS)
    except Exception:
        return data
    return data


class Session:
    """requests.Session 的常用子集。"""

    def __init__(self, *args, **kwargs):
        self.headers = CaseInsensitiveDict({
            'User-Agent': DEFAULT_UA,
            'Accept': '*/*',
            'Accept-Encoding': 'gzip, deflate',
            'Connection': 'keep-alive',
        })
        self.cookies = CookieJar()
        self.params = {}
        self.proxies = {}
        self.auth = None
        self.verify = False       # 兼容优先：默认不校验证书（源普遍传 verify=False）
        self.trust_env = True
        self.max_redirects = 30
        self._closed = False
        if kwargs.get('headers'):
            self.headers.update(kwargs['headers'])

    # ---- 兼容接口 ----
    def mount(self, *args, **kwargs):
        pass

    def close(self):
        self._closed = True

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()
        return False

    def prepare_request(self, request):
        return request.prepare()

    def send(self, request, **kwargs):
        method = getattr(request, 'method', 'GET')
        url = getattr(request, 'url', '')
        headers = getattr(request, 'headers', None)
        body = getattr(request, 'body', None)
        return self.request(method, url, headers=headers, data=body, **kwargs)

    # ---- 真正发请求 ----
    def request(self, method, url, params=None, data=None, headers=None, cookies=None,
                files=None, auth=None, timeout=None, allow_redirects=True, proxies=None,
                verify=None, stream=None, json=None, **kwargs):
        method = (method or 'GET').upper()
        url = str(url or '').strip()
        if url.startswith('//'):
            url = 'https:' + url
        if not re.match(r'^[a-zA-Z][a-zA-Z0-9+.\-]*://', url):
            raise MissingSchema('Invalid URL %r: No schema supplied' % url)

        h = CaseInsensitiveDict(self.headers)
        if headers:
            h.update(headers)
        jar = CookieJar(self.cookies)
        if cookies:
            jar.update(cookies)
        if jar:
            existing = h.get('Cookie') or h.get('cookie') or ''
            extra = '; '.join('%s=%s' % (k, v) for k, v in jar.items())
            h['Cookie'] = (existing + '; ' + extra) if existing else extra

        merged_params = dict(self.params or {})
        if params:
            merged_params.update(params)
        url = _merge_params(url, merged_params)
        url = _encode_url(url)

        auth = auth if auth is not None else self.auth
        if isinstance(auth, (tuple, list)) and len(auth) == 2:
            token = base64.b64encode(('%s:%s' % (auth[0], auth[1])).encode('utf-8')).decode('ascii')
            h.setdefault('Authorization', 'Basic ' + token)

        body = None
        ctype = None
        if files:
            body, ctype = _encode_multipart(files, data)
        elif json is not None and data is None:
            body = _json.dumps(json, ensure_ascii=False).encode('utf-8')
            ctype = 'application/json'
        elif data is not None:
            if isinstance(data, dict):
                body = urllib.parse.urlencode(data, doseq=True).encode('utf-8')
                ctype = 'application/x-www-form-urlencoded'
            elif isinstance(data, (list, tuple)):
                body = urllib.parse.urlencode(data, doseq=True).encode('utf-8')
                ctype = 'application/x-www-form-urlencoded'
            elif isinstance(data, str):
                body = data.encode('utf-8')
                stripped = data.lstrip()
                if stripped.startswith('{') or stripped.startswith('['):
                    ctype = 'application/json'
            else:
                body = data
        if ctype:
            h.setdefault('Content-Type', ctype)

        timeout = _norm_timeout(timeout)
        if verify is None:
            verify = self.verify

        proxy_map = {}
        if self.trust_env:
            try:
                proxy_map = urllib.request.getproxies() or {}
            except Exception:
                proxy_map = {}
        if self.proxies:
            proxy_map.update(self.proxies)
        if proxies:
            proxy_map.update(proxies)
        scheme = 'https' if url.lower().startswith('https') else 'http'
        proxy = proxy_map.get(scheme) or proxy_map.get('all') or None

        # 换腿策略：
        #   1. 源自己传的 proxies 优先；
        #   2. 全局代理设置决定默认出口顺序；
        #   3. 按 host 缓存决策：直连成功记 direct，代理成功记 proxy，TTL 180s。
        # 只对读取型方法换腿，避免 POST 副作用被执行两遍。
        retry_leg = method in ('GET', 'HEAD')
        host = _host_of(url)

        # 计算出口顺序（True=代理，False=直连）
        if proxy:
            legs = [proxy]
        elif _GLOBAL_PROXY['mode'] == 'proxy' and _GLOBAL_PROXY['url']:
            legs = [_GLOBAL_PROXY['url']]
        elif _GLOBAL_PROXY['mode'] == 'direct' or not _GLOBAL_PROXY['url']:
            legs = [None]
        else:
            # auto 模式：查 host 缓存
            cached = _policy_get(host)
            if cached == 'proxy':
                # 已知直连不通 → 代理优先，直连兜底
                legs = [_GLOBAL_PROXY['url'], None]
            else:
                # 未知或已知直连 → 直连优先，代理兜底
                legs = [None, _GLOBAL_PROXY['url']]
        if not retry_leg:
            legs = legs[:1]
        # 批量搜索：逐请求换腿的收益远小于成本（每个死源白等两跳），
        # 换出口交给「整源重试」那一轮，这里只走首跳、快速失败。
        if _SINGLE_LEG:
            legs = legs[:1]
        last_err = None
        first_resp = None  # 403/5xx：所有腿都失败时回传第一条，便于上层判断
        for idx, leg in enumerate(legs):
            has_next = idx < len(legs) - 1
            # 直连这一跳且后面还有代理兜底时，缩短超时快速失败
            leg_timeout = timeout
            if leg is None and has_next:
                leg_timeout = min(timeout, 8)
            try:
                resp = self._do_request_once(
                    method, url, h, jar, body, leg_timeout, verify,
                    leg, allow_redirects, merged_params, scheme)
            except (Timeout, ConnectionError) as e:
                _log_net(method, url, ('代理' if leg else '') + type(e).__name__, 0)
                last_err = e
                if has_next:
                    continue
                raise
            status = resp.status_code
            _log_net(method, url, status, len(getattr(resp, 'content', b'') or b''))
            # 只有 <400 才写出站记忆（4xx/5xx 不钉死 host）
            if status < 400:
                _policy_set(host, 'proxy' if leg else 'direct')
            if has_next and (status in (403, 451) or status >= 500):
                first_resp = first_resp if first_resp is not None else resp
                continue  # 换下一条腿（代理/直连）再试
            return resp
        if first_resp is not None:
            return first_resp
        if last_err is not None:
            raise last_err
        raise ConnectionError('请求失败：未知错误')

    def _do_request_once(self, method, url, h, jar, body, timeout, verify,
                         proxy, allow_redirects, merged_params, scheme):
        """单次请求实现（不换腿），返回 Response 对象。"""
        handlers = []
        if proxy:
            handlers.append(urllib.request.ProxyHandler({'http': proxy, 'https': proxy}))
        else:
            handlers.append(urllib.request.ProxyHandler({}))
        if not allow_redirects:
            handlers.append(_NoRedirect())
        if not verify:
            handlers.append(urllib.request.HTTPSHandler(context=ssl._create_unverified_context()))
        opener = urllib.request.build_opener(*handlers)

        req = urllib.request.Request(url, data=body, headers={k: v for k, v in h.items() if v is not None},
                                     method=method)
        started = time.time()
        status = 200
        reason = ''
        out_headers = None
        final_url = url
        try:
            raw_resp = opener.open(req, timeout=timeout)
            try:
                content = raw_resp.read()
            finally:
                out_headers = raw_resp.headers
                status = getattr(raw_resp, 'status', 200) or 200
                reason = getattr(raw_resp, 'reason', '') or ''
                try:
                    final_url = raw_resp.geturl()
                except Exception:
                    pass
                raw_resp.close()
        except urllib.error.HTTPError as e:
            try:
                content = e.read()
            except Exception:
                content = b''
            out_headers = e.headers
            status = e.code
            reason = getattr(e, 'reason', '') or ''
            try:
                final_url = e.geturl()
            except Exception:
                pass
            try:
                e.close()
            except Exception:
                pass
        except (socket.timeout, TimeoutError) as e:
            raise Timeout('请求超时：%s' % e)
        except urllib.error.URLError as e:
            why = getattr(e, 'reason', e)
            if isinstance(why, (socket.timeout, TimeoutError)):
                raise Timeout('请求超时：%s' % why)
            if isinstance(why, ssl.SSLError):
                raise SSLError('SSL 错误：%s' % why)
            raise ConnectionError('连接失败：%s' % why)
        except ssl.SSLError as e:
            raise SSLError('SSL 错误：%s' % e)
        except http.client.HTTPException as e:
            raise ChunkedEncodingError('HTTP 协议错误：%s' % e)
        except Exception as e:
            raise ConnectionError('请求失败：%s' % e)

        content = _decompress(content or b'', out_headers)
        resp = Response(status, out_headers, content, final_url, reason)
        resp.elapsed = _Elapsed(max(0.0, time.time() - started))
        self.cookies.update(resp.cookies)
        # 诊断：缓存最近一次响应体（前 500 字符），供 runtime 在空列表时打印。
        try:
            _LAST_BODY['text'] = resp.text[:500] if resp.text else ''
            _LAST_BODY['url'] = final_url or url
            _LAST_BODY['status'] = status
        except Exception:
            pass
        return resp

    def get(self, url, **kwargs):
        return self.request('GET', url, **kwargs)

    def post(self, url, data=None, json=None, **kwargs):
        return self.request('POST', url, data=data, json=json, **kwargs)

    def put(self, url, data=None, json=None, **kwargs):
        return self.request('PUT', url, data=data, json=json, **kwargs)

    def delete(self, url, **kwargs):
        return self.request('DELETE', url, **kwargs)

    def head(self, url, **kwargs):
        return self.request('HEAD', url, **kwargs)

    def patch(self, url, data=None, json=None, **kwargs):
        return self.request('PATCH', url, data=data, json=json, **kwargs)

    def options(self, url, **kwargs):
        return self.request('OPTIONS', url, **kwargs)

    def __repr__(self):
        return '<Session>'


class BaseAdapter:
    def __init__(self, *args, **kwargs):
        pass

    def send(self, request, **kwargs):
        return Session().send(request, **kwargs)

    def close(self):
        pass


class HTTPAdapter(BaseAdapter):
    def __init__(self, pool_connections=10, pool_maxsize=10, max_retries=0,
                 pool_block=False, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.max_retries = max_retries
        self.pool_connections = pool_connections
        self.pool_maxsize = pool_maxsize


# ---------------------------------------------------------------------------
# 模块级便捷函数（requests.get / requests.post ...）
# ---------------------------------------------------------------------------
def request(method, url, **kwargs):
    with Session() as s:
        return s.request(method, url, **kwargs)


def get(url, **kwargs):
    return request('GET', url, **kwargs)


def post(url, data=None, json=None, **kwargs):
    return request('POST', url, data=data, json=json, **kwargs)


def put(url, data=None, json=None, **kwargs):
    return request('PUT', url, data=data, json=json, **kwargs)


def delete(url, **kwargs):
    return request('DELETE', url, **kwargs)


def head(url, **kwargs):
    return request('HEAD', url, **kwargs)


def patch(url, data=None, json=None, **kwargs):
    return request('PATCH', url, data=data, json=json, **kwargs)


def options(url, **kwargs):
    return request('OPTIONS', url, **kwargs)


def session():
    return Session()
