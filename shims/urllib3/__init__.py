"""urllib3 兼容包：仅覆盖 .py 源实际用到的表面 API。"""
from . import exceptions, poolmanager, response, util  # noqa: F401
from .exceptions import (  # noqa: F401
    ConnectTimeoutError,
    ConnectionError,
    HTTPError,
    InsecureRequestWarning,
    MaxRetryError,
    NewConnectionError,
    ProtocolError,
    ProxyError,
    ReadTimeoutError,
    SSLError,
    TimeoutError,
)
from .poolmanager import PoolManager, ProxyManager  # noqa: F401
from .response import HTTPResponse  # noqa: F401

__version__ = '2.2.1'


def disable_warnings(category=None):
    """对齐 urllib3.disable_warnings：本实现本来就不发警告。"""
    return None


def add_stderr_logger(level=10):
    return None
