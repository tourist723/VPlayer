from _netcore import Session

from .response import HTTPResponse


class PoolManager:
    """把 urllib3.PoolManager 的调用转给内置 HTTP 会话。"""

    def __init__(self, num_pools=10, headers=None, **kwargs):
        self.headers = headers or {}
        self._session = Session()

    def request(self, method, url, body=None, fields=None, headers=None, **kwargs):
        h = dict(self.headers)
        if headers:
            h.update(headers)
        timeout = kwargs.pop('timeout', None)
        if timeout is None:
            timeout = kwargs.pop('retries', None)
        verify = kwargs.pop('verify', None)
        try:
            resp = self._session.request(method, url, data=body, headers=h,
                                         timeout=timeout, verify=verify)
        except Exception as e:  # 与 requests 保持一致的异常类型
            raise
        return HTTPResponse(resp.content, dict(resp.headers), resp.status_code,
                            resp.reason, resp.url)

    def urlopen(self, method, url, **kwargs):
        return self.request(method, url, **kwargs)

    def clear(self):
        pass

    def connection_from_url(self, url):
        return self


class ProxyManager(PoolManager):
    def __init__(self, proxy_url=None, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.proxy_url = proxy_url
