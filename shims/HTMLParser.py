# -*- coding: utf-8 -*-
"""Python2 HTMLParser shim: from HTMLParser import HTMLParser; unescape = HTMLParser().unescape"""
try:
    from html.parser import HTMLParser as _HTMLParser
except Exception:  # pragma: no cover
    from HTMLParser import HTMLParser as _HTMLParser

class HTMLParser(_HTMLParser):
    def unescape(self, s):
        import html
        return html.unescape(s)
