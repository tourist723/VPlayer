"""requests 兼容包：面向 TVBox .py 源，仅依赖标准库。

部署时由 runtime.py 把 shims/ 插入 sys.path，`import requests` 即命中这里。
"""
from _netcore import (  # noqa: F401
    CaseInsensitiveDict,
    CookieJar,
    HTTPError,
    Request,
    RequestException,
    Response,
    Session,
    Timeout,
    ConnectionError,
    SSLError,
    ProxyError,
    TooManyRedirects,
    InvalidURL,
    MissingSchema,
    URLRequired,
    ChunkedEncodingError,
    ContentDecodingError,
    PreparedRequest,
    delete,
    get,
    head,
    options,
    patch,
    post,
    put,
    request,
    session,
)
from . import adapters, cookies, exceptions, models, structures, utils  # noqa: F401
from . import packages  # noqa: F401

__version__ = '2.32.0'
__title__ = 'requests'
__author__ = 'VideoHub-Demo shim'

# 常见短名
cookies_jar = CookieJar
