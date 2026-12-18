"""lxml.etree 兼容层：HTML 解析 + 常用 XPath 子集。"""
import re

from bs4 import BeautifulSoup, NavigableString, Tag

_ATTR_STEP = '@'
_TEXT_STEP = 'text()'


# ---------------------------------------------------------------------------
# 解析 / 序列化
# ---------------------------------------------------------------------------
def HTML(text, parser=None, **kwargs):
    soup = BeautifulSoup(_as_text(text))
    for child in soup.contents:
        if isinstance(child, Tag) and child.name == 'html':
            return child
    return soup


def fromstring(text, parser=None, base_url=None, **kwargs):
    soup = BeautifulSoup(_as_text(text))
    for child in soup.contents:
        if isinstance(child, Tag):
            return child
    return soup


def XML(text, parser=None, **kwargs):
    return HTML(text)


def tostring(element, encoding=None, pretty_print=False, method=None, **kwargs):
    if element is None:
        return b'' if encoding not in (None, 'unicode') else ''
    text = element._html() if isinstance(element, Tag) else str(element)
    if encoding in (None, 'unicode'):
        return text
    return text.encode(encoding, 'replace')


def _as_text(text):
    if isinstance(text, bytes):
        for enc in ('utf-8', 'gb18030', 'big5', 'latin-1'):
            try:
                return text.decode(enc)
            except Exception:
                continue
        return text.decode('utf-8', 'replace')
    return text or ''


def Element(tag, attrib=None, **extra):
    return Tag(tag, list((attrib or {}).items()) + list(extra.items()))


def SubElement(parent, tag, attrib=None, **extra):
    node = Element(tag, attrib, **extra)
    node.parent = parent
    parent.contents.append(node)
    return node


class ElementTree:
    def __init__(self, element=None, file=None):
        self._root = element

    def getroot(self):
        return self._root

    def write(self, *args, **kwargs):
        pass


class HTMLParser:
    def __init__(self, *args, **kwargs):
        pass


class XMLParser:
    def __init__(self, *args, **kwargs):
        pass


def parse(source, parser=None, **kwargs):
    if hasattr(source, 'read'):
        data = source.read()
    else:
        with open(source, 'rb') as f:
            data = f.read()
    return ElementTree(HTML(data))


# ---------------------------------------------------------------------------
# XPath
# ---------------------------------------------------------------------------
def _root_of(node):
    while getattr(node, 'parent', None) is not None:
        node = node.parent
    return node


def _tag_attr(node, name):
    value = node.get(name)
    if isinstance(value, list):
        return ' '.join(value)
    return '' if value is None else str(value)


def _top_split(expr, sep):
    parts = []
    buf = []
    depth = 0
    quote = ''
    i = 0
    while i < len(expr):
        ch = expr[i]
        if quote:
            buf.append(ch)
            if ch == quote:
                quote = ''
            i += 1
            continue
        if ch in ('"', "'"):
            quote = ch
            buf.append(ch)
            i += 1
            continue
        if ch in '([':
            depth += 1
        elif ch in ')]':
            depth = max(0, depth - 1)
        if depth == 0 and expr.startswith(sep, i):
            parts.append(''.join(buf))
            buf = []
            i += len(sep)
            continue
        buf.append(ch)
        i += 1
    parts.append(''.join(buf))
    return parts


def _split_steps(expr):
    """返回 [(axis, step), ...]，axis 为 '//'、'/'、'.//'、'./' 或 ''（首个）。"""
    steps = []
    buf = []
    depth = 0
    quote = ''
    axis = ''
    i = 0
    n = len(expr)
    while i < n:
        ch = expr[i]
        if quote:
            buf.append(ch)
            if ch == quote:
                quote = ''
            i += 1
            continue
        if ch in ('"', "'"):
            quote = ch
            buf.append(ch)
            i += 1
            continue
        if ch in '([':
            depth += 1
        elif ch in ')]':
            depth = max(0, depth - 1)
        if depth == 0 and ch == '/':
            nxt = expr[i + 1] if i + 1 < n else ''
            if buf or steps:
                steps.append((axis, ''.join(buf)))
                buf = []
            axis = '//' if nxt == '/' else '/'
            i += 2 if nxt == '/' else 1
            continue
        buf.append(ch)
        i += 1
    if buf:
        first_axis = '' if not steps else axis
        steps.append((first_axis, ''.join(buf)))
    return steps


def _parse_step(step):
    step = step.strip()
    name = step
    predicates = []
    i = 0
    base = []
    while i < len(step):
        if step[i] == '[':
            depth = 1
            j = i + 1
            quote = ''
            while j < len(step) and depth:
                c = step[j]
                if quote:
                    if c == quote:
                        quote = ''
                elif c in ('"', "'"):
                    quote = c
                elif c == '[':
                    depth += 1
                elif c == ']':
                    depth -= 1
                j += 1
            predicates.append(step[i + 1:j - 1])
            i = j
        else:
            base.append(step[i])
            i += 1
    return ''.join(base).strip(), predicates


def _children(node):
    return [c for c in getattr(node, 'contents', []) if isinstance(c, Tag)]


def _descendants(node):
    return list(node.descendants) if isinstance(node, Tag) else []


def _match_predicate(node, pred):
    pred = pred.strip()
    if not pred:
        return True
    # 位置谓词
    if re.fullmatch(r'\d+', pred):
        return True  # 位置在外部统一处理
    if pred == 'last()':
        return True
    m = re.fullmatch(r'position\(\)\s*=\s*(\d+)', pred)
    if m:
        return True
    if pred.startswith('not(') and pred.endswith(')'):
        return not _match_predicate(node, pred[4:-1])
    if pred in ('.', 'text()'):
        return bool(node.get_text(strip=True))
    if pred == 'node()':
        return True
    # @attr
    m = re.fullmatch(r'@([\w:.\-]+)\s*(?:=\s*["\']([^"\']*)["\'])?', pred)
    if m:
        actual = _tag_attr(node, m.group(1))
        if m.group(2) is None:
            return actual != ''
        if actual == m.group(2):
            return True
        # class="a b c" 命中 class="a"：与 CSS 类选择器同义。
        # 订阅里的 &&&title&&& 精确匹配，但站点常把多个 class 写在一起。
        if m.group(1).lower() in ('class', 'rel'):
            return m.group(2) in actual.split()
        return False
    # contains(...)
    m = re.fullmatch(r'contains\(\s*([^,]+?)\s*,\s*["\']([^"\']*)["\']\s*\)', pred)
    if m:
        left = m.group(1).strip()
        value = m.group(2)
        if left.startswith('@'):
            return value in _tag_attr(node, left[1:])
        return value in node.get_text()
    # starts-with(...)
    m = re.fullmatch(r'starts-with\(\s*([^,]+?)\s*,\s*["\']([^"\']*)["\']\s*\)', pred)
    if m:
        left = m.group(1).strip()
        value = m.group(2)
        actual = _tag_attr(node, left[1:]) if left.startswith('@') else node.get_text()
        return actual.startswith(value)
    # normalize-space(...)
    m = re.fullmatch(r'normalize-space\(\s*@([\w:.\-]+)\s*\)\s*(?:=\s*["\']([^"\']*)["\'])?', pred)
    if m:
        actual = ' '.join(_tag_attr(node, m.group(1)).split())
        return actual == (m.group(2) if m.group(2) is not None else actual)
    # text()="x"
    m = re.fullmatch(r'text\(\)\s*=\s*["\']([^"\']*)["\']', pred)
    if m:
        return node.get_text().strip() == m.group(1)
    # class contains shorthand: [contains(@class, 'x')] 已在上面处理
    return True


def _apply_predicates(nodes, predicates):
    for pred in predicates:
        p = pred.strip()
        if re.fullmatch(r'\d+', p):
            idx = int(p) - 1
            nodes = [nodes[idx]] if 0 <= idx < len(nodes) else []
        elif p == 'last()':
            nodes = [nodes[-1]] if nodes else []
        else:
            nodes = [n for n in nodes if _match_predicate(n, p)]
    return nodes


def _select_step(context, axis, step):
    """返回元素列表；若 step 是 @attr / text()，返回字符串列表。"""
    name, predicates = _parse_step(step)
    if name in ('', '.'):
        return list(context)
    if name == '..':
        return [n.parent for n in context if getattr(n, 'parent', None) is not None]
    if name == _TEXT_STEP:
        values = []
        for node in context:
            for child in getattr(node, 'contents', []):
                if isinstance(child, NavigableString):
                    values.append(str(child))
        return values
    if name.startswith('@'):
        attr = name[1:]
        return [_tag_attr(node, attr) for node in context if _tag_attr(node, attr) != '']

    want = name.lower()
    picked = []
    for node in context:
        pool = _descendants(node) if axis == '//' else _children(node)
        for child in pool:
            if want == '*' or child.name == want:
                picked.append(child)
            elif want.endswith(':') is False and child.name.endswith(':' + want):
                picked.append(child)
    return _apply_predicates(picked, predicates)


def _normalize_delims(expr):
    """把订阅里的 &&& 定界符还原成单引号。

    订阅里的 JSON 源，选择器写成
    `//div[@class=&&&title&&&]`：&&& 是作者为了避免 JSON 里出现引号
    而约定的定界符。不还原的话谓词解析会失败，而 _match_predicate 对
    无法识别的谓词返回 True —— 于是 `[@class='x']` 退化成「匹配所有同名
    标签」，选集容器会命中整页所有 div，抓回一堆导航链接当剧集。
    """
    if '&&&' not in expr:
        return expr
    return re.sub(r'&&&(.*?)&&&',
                  lambda m: "'" + m.group(1).replace("'", '') + "'", expr)


def xpath(self, expr, namespaces=None, **kwargs):
    """在 bs4 Tag 上执行常用 XPath 子集。"""
    if not isinstance(expr, str):
        return []
    expr = _normalize_delims(expr)
    results = []
    for group in _top_split(expr, '|'):
        group = group.strip()
        if not group:
            continue
        # 去掉外层括号
        while group.startswith('(') and group.endswith(')'):
            group = group[1:-1].strip()
        nodes = _eval_group(self, group)
        results.extend(nodes)
    return results


def _eval_group(start, expr):
    relative_desc = expr.startswith('.//')
    if relative_desc:
        expr = expr[1:]
    absolute = (not relative_desc) and (expr.startswith('//') or expr.startswith('/'))
    base = _root_of(start) if absolute else start
    steps = _split_steps(expr)
    context = [base]
    values = None
    for idx, (axis, step) in enumerate(steps):
        if not step.strip():
            continue
        if idx == 0:
            # 第一步：没有显式轴时按子节点处理；'.' 表示当前节点。
            axis = '//' if expr.startswith('//') else '/'
            if step.strip() == '.':
                axis = ''
        values = _select_step(context, axis, step)
        if not values:
            return []
        if isinstance(values[0], str):
            if idx != len(steps) - 1:
                return []
            return values
        context = values
    return context if values is None or not values or not isinstance(values[0], str) else values


# 让所有 lxml 解析出来的 Tag（也就是 bs4 Tag）都带 xpath。
Tag.xpath = xpath


def text_content(self):
    return self.get_text()


Tag.text_content = text_content
Tag.getparent = lambda self: getattr(self, 'parent', None)
Tag.getchildren = lambda self: _children(self)
Tag.iter = lambda self, tag=None: [n for n in ([self] + _descendants(self)) if tag in (None, '*') or n.name == tag]
Tag.itertext = lambda self: list(self.strings)


# lxml.etree._Element 别名（部分源用它做 isinstance 判断）
_Element = Tag
