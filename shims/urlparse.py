# -*- coding: utf-8 -*-
"""Python2 urlparse shim: from urlparse import urlparse, urljoin, parse_qs, quote"""
from urllib.parse import (
    urlparse, urlunparse, urljoin, urldefrag,
    parse_qs, parse_qsl, quote, quote_plus, unquote, unquote_plus,
    urlencode, SplitResult,
)
__all__ = ["urlparse", "urlunparse", "urljoin", "urldefrag", "parse_qs", "parse_qsl", "quote", "quote_plus", "unquote", "unquote_plus", "urlencode", "SplitResult"]
