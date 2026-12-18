# -*- coding: utf-8 -*-
"""Python2 urllib2 shim over Python3 urllib.
Used by FongMi sources ported from py2:
  from urllib2 import Request, urlopen, build_opener, HTTPCookieProcessor, HTTPSHandler
"""
from urllib.request import Request, build_opener, HTTPCookieProcessor, HTTPSHandler, urlopen, HTTPHandler
from urllib.error import URLError, HTTPError
__all__ = ["Request", "urlopen", "build_opener", "HTTPCookieProcessor", "HTTPSHandler", "HTTPHandler", "URLError", "HTTPError"]
