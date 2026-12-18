import urllib.parse as _up

from _netcore import CookieJar  # noqa: F401

quote = _up.quote
quote_plus = _up.quote_plus
unquote = _up.unquote
unquote_plus = _up.unquote_plus
urlencode = _up.urlencode
urlparse = _up.urlparse
urljoin = _up.urljoin
urlsplit = _up.urlsplit
urlunparse = _up.urlunparse
parse_qs = _up.parse_qs
parse_qsl = _up.parse_qsl
unquote_unreserved = _up.unquote


def dict_from_cookiejar(cj):
    return cj.get_dict() if hasattr(cj, 'get_dict') else dict(cj or {})


def cookiejar_from_dict(cookie_dict, cookiejar=None, overwrite=True):
    jar = cookiejar if cookiejar is not None else CookieJar()
    if cookie_dict:
        jar.update(cookie_dict)
    return jar


def get_encoding_from_headers(headers):
    import re
    if not headers:
        return None
    ctype = ''
    try:
        ctype = headers.get('content-type') or headers.get('Content-Type') or ''
    except Exception:
        pass
    m = re.search(r'charset\s*=\s*["\']?([\w\-]+)', ctype, re.I)
    return m.group(1) if m else None
