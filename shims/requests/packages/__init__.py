"""requests.packages 兼容层。

源里常见 `from requests.packages.urllib3.util.retry import Retry` 与
`requests.packages.urllib3.disable_warnings(...)`。这里把 urllib3 及其子模块
注册到 sys.modules，让这些深层导入落到 shims/urllib3。
"""
import sys

import urllib3
from urllib3 import exceptions, poolmanager, response, util
from urllib3.util import retry, ssl_, timeout

__all__ = ['urllib3']

for _name, _mod in (
    ('urllib3', urllib3),
    ('urllib3.exceptions', exceptions),
    ('urllib3.poolmanager', poolmanager),
    ('urllib3.response', response),
    ('urllib3.util', util),
    ('urllib3.util.retry', retry),
    ('urllib3.util.ssl_', ssl_),
    ('urllib3.util.timeout', timeout),
):
    sys.modules[__name__ + '.' + _name] = _mod
