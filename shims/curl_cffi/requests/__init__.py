"""curl_cffi.requests 兼容层。

多数源只用 `requests.Session(impersonate=...)` 和 `session.get/post`，
内置 Session 会忽略未知参数，因此这里直接复用 requests 兼容实现。
"""
from requests import (  # noqa: F401
    ConnectionError,
    Request,
    RequestException,
    Response,
    Session,
    Timeout,
    delete,
    exceptions,
    get,
    head,
    options,
    patch,
    post,
    put,
    request,
    session,
)


class AsyncSession(Session):
    pass
