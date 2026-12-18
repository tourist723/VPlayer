"""bs4 兼容层：基于标准库 html.parser 的最小 BeautifulSoup。

覆盖第三方源实际使用的 find/find_all/select/select_one/get_text/属性读取，
选择器支持标签、#id、.class、[attr]、[attr=val] 及 ^= $= *= ~=、后代与子代、
逗号分组、:first-child / :last-child / :nth-child / :not / :has。
"""
import re
from html.parser import HTMLParser

VOID_TAGS = {
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
    'param', 'source', 'track', 'wbr',
}
MULTI_ATTRS = {'class', 'rel', 'accept-charset', 'headers'}


class NavigableString(str):
    def __new__(cls, value, parent=None):
        obj = str.__new__(cls, value)
        obj.parent = parent
        return obj

    @property
    def text(self):
        return str(self)

    @property
    def string(self):
        return self

    def get_text(self, separator='', strip=False):
        return str(self).strip() if strip else str(self)


class Comment(NavigableString):
    pass


class Tag:
    def __init__(self, name, attrs=None, parent=None):
        self.name = (name or '').lower()
        self.attrs = {}
        for key, value in (attrs or []):
            key = key.lower()
            if key in MULTI_ATTRS and isinstance(value, str):
                self.attrs[key] = value.split()
            else:
                self.attrs[key] = value if value is not None else ''
        self.contents = []
        self.parent = parent

    # ---- 基础属性 ----
    @property
    def children(self):
        return iter([c for c in self.contents if isinstance(c, Tag)])

    @property
    def descendants(self):
        for child in self.contents:
            if isinstance(child, Tag):
                yield child
                for sub in child.descendants:
                    yield sub

    def get(self, key, default=None):
        value = self.attrs.get((key or '').lower())
        return default if value is None else value

    def __getitem__(self, key):
        return self.attrs[(key or '').lower()]

    def __setitem__(self, key, value):
        self.attrs[(key or '').lower()] = value

    def __contains__(self, key):
        return (key or '').lower() in self.attrs

    def __delitem__(self, key):
        self.attrs.pop((key or '').lower(), None)

    @property
    def text(self):
        return self.get_text()

    @property
    def string(self):
        children = self.contents
        if len(children) == 1:
            child = children[0]
            if isinstance(child, NavigableString):
                return child
            if isinstance(child, Tag):
                return child.string
        return None

    @property
    def strings(self):
        for child in self.contents:
            if isinstance(child, NavigableString):
                yield child
            elif isinstance(child, Tag):
                for text in child.strings:
                    yield text

    @property
    def stripped_strings(self):
        for text in self.strings:
            text = str(text).strip()
            if text:
                yield NavigableString(text, self)

    def get_text(self, separator='', strip=False):
        parts = []

        def walk(node):
            for child in node.contents:
                if isinstance(child, NavigableString):
                    value = str(child)
                    if strip:
                        value = value.strip()
                        if not value:
                            continue
                    parts.append(value)
                elif isinstance(child, Tag):
                    if child.name in ('script', 'style'):
                        continue
                    walk(child)

        walk(self)
        return separator.join(parts) if separator else ''.join(parts)

    @property
    def next_sibling(self):
        if not self.parent:
            return None
        siblings = self.parent.contents
        try:
            idx = siblings.index(self)
        except ValueError:
            return None
        return siblings[idx + 1] if idx + 1 < len(siblings) else None

    @property
    def previous_sibling(self):
        if not self.parent:
            return None
        siblings = self.parent.contents
        try:
            idx = siblings.index(self)
        except ValueError:
            return None
        return siblings[idx - 1] if idx > 0 else None

    @property
    def parents(self):
        node = self.parent
        while node is not None:
            yield node
            node = node.parent

    def find_parent(self, name=None):
        for node in self.parents:
            if node is not None and _match_name(node, name):
                return node
        return None

    def find_next_sibling(self, name=None):
        node = self.next_sibling
        while node is not None:
            if isinstance(node, Tag) and _match_name(node, name):
                return node
            node = node.next_sibling
        return None

    def find_previous_sibling(self, name=None):
        node = self.previous_sibling
        while node is not None:
            if isinstance(node, Tag) and _match_name(node, name):
                return node
            node = node.previous_sibling
        return None

    def find_next(self, name=None):
        node = self.next_sibling
        while node is not None:
            if isinstance(node, Tag):
                if _match_name(node, name):
                    return node
                if node.select_one(name) if isinstance(name, str) else None:
                    pass
            node = node.next_sibling
        return None

    def find_previous(self, name=None, attrs=None, **kwargs):
        # 简化：只沿前序兄弟找标签。
        return self.find_previous_sibling(name)

    # ---- 查找 ----
    def find(self, name=None, attrs=None, recursive=True, string=None, **kwargs):
        result = self.find_all(name, attrs, recursive, string=string, limit=1, **kwargs)
        return result[0] if result else None

    def find_all(self, name=None, attrs=None, recursive=True, string=None, limit=None, **kwargs):
        criteria = _build_attrs(attrs, kwargs)
        out = []

        def walk(node):
            for child in node.contents:
                if not isinstance(child, Tag):
                    continue
                if _match_tag(child, name, criteria) and _match_string(child, string):
                    out.append(child)
                    if limit and len(out) >= limit:
                        return True
                if recursive and walk(child):
                    return True
            return False

        walk(self)
        return out

    def select(self, selector):
        results = []
        seen = set()
        for group in _split_groups(selector):
            chain = _parse_chain(group)
            if not chain:
                continue
            for node in self.descendants:
                if id(node) in seen:
                    continue
                if _match_chain(node, chain, len(chain) - 1, self):
                    results.append(node)
                    seen.add(id(node))
        return results

    def select_one(self, selector):
        found = self.select(selector)
        return found[0] if found else None

    # ---- 输出 ----
    def decode(self, *args, **kwargs):
        return self._html()

    def _html(self):
        attrs = ''.join(
            ' %s="%s"' % (k, ' '.join(v) if isinstance(v, list) else v)
            for k, v in self.attrs.items()
        )
        if self.name in VOID_TAGS:
            return '<%s%s>' % (self.name, attrs)
        inner = ''.join(c._html() if isinstance(c, Tag) else str(c) for c in self.contents)
        return '<%s%s>%s</%s>' % (self.name, attrs, inner, self.name)

    def __str__(self):
        return self._html()

    def __repr__(self):
        return '<%s %s>' % (self.name, ' '.join(sorted(self.attrs)))


def _looks_like_xml(markup):
    """RSS/Atom/sitemap 这类 XML 不能按 HTML 的 void 标签规则解析。"""
    head = (markup or '').lstrip()[:200].lower()
    if head.startswith('<?xml'):
        return True
    for tag in ('<rss', '<feed', '<urlset', '<sitemapindex'):
        if head.startswith(tag):
            return True
    return False


class BeautifulSoup(Tag):
    def __init__(self, markup='', features=None, builder=None, parse_only=None,
                 from_encoding=None, exclude_encodings=None, **kwargs):
        super().__init__('[document]', parent=None)
        # features 传 'xml' / 'lxml-xml' 或内容本身就是 XML 时，按 XML 规则解析：
        # HTML 里 <link>/<meta> 等是空元素，XML 里 <link>url</link> 有文本内容。
        # 不区分的话 <link> 会自成空节点，RSS 的 //item/link/text() 恒为空。
        feat = str(features or '')
        xml_mode = 'xml' in feat.lower() or _looks_like_xml(markup)
        builder = _TreeBuilder(self, xml_mode=xml_mode)
        try:
            builder.feed(markup or '')
            builder.close()
        except Exception:
            pass
        self.is_xml = xml_mode

    @property
    def title(self):
        return self.find('title')

    def new_tag(self, name, attrs=None):
        return Tag(name, attrs)


class _TreeBuilder(HTMLParser):
    def __init__(self, root, xml_mode=False):
        super().__init__(convert_charrefs=True)
        self.root = root
        self.stack = [root]
        self.xml_mode = xml_mode

    def handle_starttag(self, tag, attrs):
        node = Tag(tag, attrs, self.stack[-1])
        self.stack[-1].contents.append(node)
        # XML 没有空元素约定：<link>x</link> 必须保留为带文本的节点。
        if self.xml_mode or tag.lower() not in VOID_TAGS:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        node = Tag(tag, attrs, self.stack[-1])
        self.stack[-1].contents.append(node)

    def handle_endtag(self, tag):
        tag = tag.lower()
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].name == tag:
                del self.stack[i:]
                return

    def handle_data(self, data):
        if data:
            self.stack[-1].contents.append(NavigableString(data, self.stack[-1]))

    def handle_comment(self, data):
        self.stack[-1].contents.append(Comment(data, self.stack[-1]))

    def unknown_decl(self, data):
        # <![CDATA[...]]>：HTMLParser 默认丢弃；RSS/Atom 用它包简介正文。
        s = str(data or '')
        if s.startswith('CDATA['):
            body = s[6:]
            if body.endswith(']]'):
                body = body[:-2]
            self.handle_data(body)


# ---------------------------------------------------------------------------
# 匹配工具
# ---------------------------------------------------------------------------
def _match_name(node, name):
    if name is None or name is True:
        return True
    if isinstance(name, str):
        return node.name == name.lower()
    if isinstance(name, (list, tuple, set)):
        return node.name in [str(n).lower() for n in name]
    if hasattr(name, 'search'):
        return bool(name.search(node.name))
    if callable(name):
        return bool(name(node))
    return False


def _build_attrs(attrs, kwargs):
    criteria = {}
    if attrs:
        if hasattr(attrs, 'items'):
            criteria.update(attrs)
        else:
            for k, v in attrs:
                criteria[k] = v
    criteria.update(kwargs)
    return criteria


def _attr_value(node, key):
    key = key.lower()
    if key == 'class_':
        key = 'class'
    value = node.attrs.get(key)
    if isinstance(value, list):
        return value
    return value


def _match_tag(node, name, criteria):
    if not _match_name(node, name):
        return False
    for key, expected in criteria.items():
        if key == 'string':
            continue
        actual = _attr_value(node, key)
        # 真 bs4 里 find_all('a', href=True) 表示「有这个属性」，
        # 不是「属性值等于 True」。不少第三方源依赖这个写法。
        if expected is True:
            if actual is None:
                return False
            continue
        if expected is False:
            if actual is not None:
                return False
            continue
        if actual is None:
            return False
        if isinstance(expected, list):
            values = actual if isinstance(actual, list) else [actual]
            if not any(str(e) in values for e in expected):
                return False
        elif hasattr(expected, 'search'):
            if isinstance(actual, list):
                if not any(expected.search(v) for v in actual):
                    return False
            elif not expected.search(str(actual)):
                return False
        elif callable(expected):
            if not expected(actual):
                return False
        elif isinstance(actual, list):
            if str(expected) not in actual:
                return False
        elif str(actual) != str(expected):
            return False
    return True


def _match_string(node, string):
    if string is None:
        return True
    text = node.get_text()
    if hasattr(string, 'search'):
        return bool(string.search(text))
    if callable(string):
        return bool(string(text))
    return text == str(string)


# ---------------------------------------------------------------------------
# CSS 选择器
# ---------------------------------------------------------------------------
def _split_groups(selector):
    groups = []
    buf = []
    depth = 0
    quote = ''
    for ch in selector:
        if quote:
            buf.append(ch)
            if ch == quote:
                quote = ''
            continue
        if ch in ('"', "'"):
            quote = ch
            buf.append(ch)
        elif ch in '[(':
            depth += 1
            buf.append(ch)
        elif ch in '])':
            depth = max(0, depth - 1)
            buf.append(ch)
        elif ch == ',' and depth == 0:
            groups.append(''.join(buf).strip())
            buf = []
        else:
            buf.append(ch)
    if ''.join(buf).strip():
        groups.append(''.join(buf).strip())
    return groups


class _Compound:
    __slots__ = ('tag', 'ids', 'classes', 'attrs', 'pseudos', 'combinator')

    def __init__(self):
        self.tag = None
        self.ids = []
        self.classes = []
        self.attrs = []          # (key, op, value)
        self.pseudos = []        # (name, arg)
        self.combinator = ' '


PART_RE = re.compile(r'''
    \s*([>+~]?)\s*             # 组合符
    ((?:
        \*|[a-zA-Z][\w:-]*     # 标签
      | \#[\w\-]+              # id
      | \.[\w\-]+              # class
      | \[[^\]]*\]             # 属性
      | :[a-zA-Z\-]+(?:\([^)]*\))?
    )+)
''', re.X)


def _parse_chain(group):
    """把 '.a > b.c' 解析为 [_Compound(...), ...]，每个 compound 带与前一节点的组合符。"""
    chain = []
    pos = 0
    length = len(group)
    pending = ' '
    while pos < length:
        m = PART_RE.match(group, pos)
        if not m:
            pos += 1
            continue
        comb = m.group(1) or ' '
        body = m.group(2)
        comp = _parse_compound(body)
        comp.combinator = comb if chain else ' '
        chain.append(comp)
        pos = m.end()
        pending = ' '
    return chain


def _parse_compound(body):
    comp = _Compound()
    i = 0
    while i < len(body):
        ch = body[i]
        if ch == '*':
            comp.tag = '*'
            i += 1
        elif ch == '#':
            m = re.match(r'#([\w\-]+)', body[i:])
            if m:
                comp.ids.append(m.group(1))
                i += m.end()
            else:
                i += 1
        elif ch == '.':
            m = re.match(r'\.([\w\-]+)', body[i:])
            if m:
                comp.classes.append(m.group(1))
                i += m.end()
            else:
                i += 1
        elif ch == '[':
            end = body.find(']', i)
            if end == -1:
                break
            comp.attrs.append(_parse_attr(body[i + 1:end]))
            i = end + 1
        elif ch == ':':
            m = re.match(r':([a-zA-Z\-]+)(?:\(([^)]*)\))?', body[i:])
            if m:
                comp.pseudos.append((m.group(1).lower(), (m.group(2) or '').strip()))
                i += m.end()
            else:
                i += 1
        else:
            m = re.match(r'[a-zA-Z][\w\-]*', body[i:])
            if m:
                comp.tag = m.group(0).lower()
                i += m.end()
            else:
                i += 1
    return comp


def _parse_attr(expr):
    m = re.match(r'([\w:\-]+)\s*(?:([\^$*~|]?=)\s*["\']?([^"\']*)["\']?)?$', expr.strip())
    if not m:
        return (expr.strip(), None, None)
    return (m.group(1).lower(), m.group(2), m.group(3))


def _match_compound(node, comp):
    if not isinstance(node, Tag):
        return False
    if comp.tag and comp.tag != '*' and node.name != comp.tag:
        # 允许命名空间写法前缀
        if not node.name.endswith(':' + comp.tag):
            return False
    for id_ in comp.ids:
        if node.get('id') != id_:
            return False
    for cls in comp.classes:
        values = node.get('class') or []
        values = values if isinstance(values, list) else str(values).split()
        if cls not in values:
            return False
    for key, op, value in comp.attrs:
        actual = node.get(key)
        if actual is None:
            return False
        actual_list = actual if isinstance(actual, list) else [actual]
        if op is None:
            continue
        text = ' '.join(str(v) for v in actual_list)
        if op == '=':
            if text != value and value not in actual_list:
                return False
        elif op == '*=':
            if value not in text:
                return False
        elif op == '^=':
            if not text.startswith(value):
                return False
        elif op == '$=':
            if not text.endswith(value):
                return False
        elif op == '~=':
            if value not in text.split():
                return False
        elif op == '|=':
            if text != value and not text.startswith(value + '-'):
                return False
    for name, arg in comp.pseudos:
        if not _match_pseudo(node, name, arg):
            return False
    return True


def _siblings(node):
    if not node.parent:
        return []
    return [c for c in node.parent.contents if isinstance(c, Tag)]


def _match_pseudo(node, name, arg):
    if name == 'first-child':
        sibs = _siblings(node)
        return bool(sibs) and sibs[0] is node
    if name == 'last-child':
        sibs = _siblings(node)
        return bool(sibs) and sibs[-1] is node
    if name in ('nth-child', 'eq'):
        sibs = _siblings(node)
        try:
            idx = sibs.index(node) + 1
            return idx == int(arg)
        except Exception:
            return False
    if name == 'not':
        try:
            return not _match_compound(node, _parse_compound(arg))
        except Exception:
            return True
    if name == 'has':
        try:
            return bool(node.select(arg))
        except Exception:
            return False
    if name == 'empty':
        return not any(isinstance(c, Tag) or str(c).strip() for c in node.contents)
    if name in ('contains', 'has-text'):
        return arg.strip('\'"') in node.get_text()
    if name == 'first':
        return True
    return True


def _match_chain(node, chain, index, root):
    if not _match_compound(node, chain[index]):
        return False
    if index == 0:
        return True
    comb = chain[index].combinator
    prev = index - 1
    if comb == '>':
        return node.parent is not None and node.parent is not root and _match_chain(node.parent, chain, prev, root)
    if comb == '+':
        sibs = _siblings(node)
        try:
            i = sibs.index(node)
        except ValueError:
            return False
        return i > 0 and _match_chain(sibs[i - 1], chain, prev, root)
    if comb == '~':
        sibs = _siblings(node)
        try:
            i = sibs.index(node)
        except ValueError:
            return False
        return any(_match_chain(s, chain, prev, root) for s in sibs[:i])
    # 后代
    parent = node.parent
    while parent is not None:
        if _match_chain(parent, chain, prev, root):
            return True
        if parent is root:
            break
        parent = parent.parent
    return False


# ---------------------------------------------------------------------------
# 便捷函数
# ---------------------------------------------------------------------------
def BeautifulStoneSoup(*args, **kwargs):
    return BeautifulSoup(*args, **kwargs)
