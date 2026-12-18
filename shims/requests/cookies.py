from _netcore import (  # noqa: F401
    CookieJar,
    PreparedRequest,
    Request,
    Response,
    Session,
)


class RequestsCookieJar(CookieJar):
    pass


def cookiejar_from_dict(cookie_dict, cookiejar=None, overwrite=True):
    jar = cookiejar if cookiejar is not None else RequestsCookieJar()
    if cookie_dict:
        jar.update(cookie_dict)
    return jar


def dict_from_cookiejar(cj):
    return cj.get_dict() if hasattr(cj, 'get_dict') else dict(cj or {})


def merge_cookies(cookiejar, cookies):
    jar = cookiejar if cookiejar is not None else RequestsCookieJar()
    jar.update(cookies)
    return jar
