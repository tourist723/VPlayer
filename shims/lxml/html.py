"""lxml.html 兼容层。"""
from .etree import HTML, fromstring, tostring  # noqa: F401

HtmlElement = None


def document_fromstring(text, parser=None, **kwargs):
    return HTML(text)


def fragment_fromstring(text, create_parent=False, **kwargs):
    return fromstring(text)


def parse(source, **kwargs):
    from .etree import parse as _parse
    return _parse(source)
