"""lxml 兼容层：把 HTML 解析到 bs4 的 DOM，并提供常用 XPath 子集。"""
from . import etree, html  # noqa: F401
from .etree import (  # noqa: F401
    Element,
    ElementTree,
    HTML,
    HTMLParser,
    SubElement,
    XMLParser,
    fromstring,
    tostring,
)

__version__ = '5.2.1'
