class HTTPError(Exception):
    pass


class HTTPWarning(Warning):
    pass


class SecurityWarning(HTTPWarning):
    pass


class InsecureRequestWarning(SecurityWarning):
    pass


class InsecurePlatformWarning(SecurityWarning):
    pass


class ConnectionError(HTTPError):
    pass


class NewConnectionError(ConnectionError):
    def __init__(self, conn=None, message=''):
        self.conn = conn
        super().__init__(message or str(conn))


class TimeoutError(HTTPError):
    pass


class ReadTimeoutError(TimeoutError):
    pass


class ConnectTimeoutError(TimeoutError):
    pass


class ProxyError(HTTPError):
    pass


class SSLError(HTTPError):
    pass


class ProtocolError(HTTPError):
    pass


class MaxRetryError(HTTPError):
    def __init__(self, pool=None, url=None, reason=None, *args):
        self.pool = pool
        self.url = url
        self.reason = reason
        super().__init__(reason or '')


class LocationValueError(ValueError, HTTPError):
    pass


class LocationParseError(LocationValueError):
    pass


class DecodeError(HTTPError):
    pass


class EmptyPoolError(HTTPError):
    pass


class ClosedPoolError(HTTPError):
    pass


class ResponseError(HTTPError):
    pass
