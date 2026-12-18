import json as _json


class HTTPResponse:
    """urllib3.response.HTTPResponse 的最小实现。"""

    def __init__(self, body=b'', headers=None, status=0, reason=None, url=None):
        self.data = body if body is not None else b''
        self.status = status
        self.reason = reason
        self.headers = headers or {}
        self.url = url or ''
        self._body = self.data
        self.closed = False

    def read(self, amt=None, decode_content=None, **kwargs):
        data = self._body
        self._body = b''
        return data

    def stream(self, amt=65536, decode_content=None):
        data = self._body
        for i in range(0, len(data), amt):
            yield data[i:i + amt]

    def geturl(self):
        return self.url

    def json(self):
        text = self.data
        if isinstance(text, bytes):
            text = text.decode('utf-8', 'replace')
        return _json.loads(text)

    def release_conn(self):
        pass

    def close(self):
        self.closed = True

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()
        return False
