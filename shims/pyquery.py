"""pyquery 兼容层：基于 bs4 兼容 DOM 的链式查询。"""
from bs4 import NavigableString, Tag, _match_compound, _parse_compound, _split_groups  # noqa: F401
from bs4 import BeautifulSoup

_EMPTY = object()


class PyQuery:
    def __init__(self, *args, **kwargs):
        self._nodes = []
        if not args:
            return
        obj = args[0]
        if isinstance(obj, PyQuery):
            self._nodes = list(obj._nodes)
        elif isinstance(obj, Tag):
            self._nodes = [obj]
        elif isinstance(obj, (list, tuple)):
            self._nodes = [n for n in obj if isinstance(n, Tag)]
        elif isinstance(obj, bytes):
            self._from_html(obj.decode('utf-8', 'replace'))
        elif isinstance(obj, str):
            text = obj.strip()
            if _looks_like_html(text) or 'html' in kwargs:
                self._from_html(text)
            else:
                soup = BeautifulSoup('')
                self._nodes = [soup]

    def _from_html(self, text):
        soup = BeautifulSoup(text)
        nodes = [c for c in soup.contents if isinstance(c, Tag)]
        self._nodes = nodes or []

    # ---- 调用：选择器 ----
    def __call__(self, selector='*'):
        out = []
        seen = set()
        groups = _split_groups(selector)
        for node in self._nodes:
            for group in groups:
                for found in node.select(group):
                    if id(found) not in seen:
                        seen.add(id(found))
                        out.append(found)
        return PyQuery(out)

    # ---- 集合语义 ----
    def __len__(self):
        return len(self._nodes)

    def __bool__(self):
        return bool(self._nodes)

    def __iter__(self):
        return iter(self._nodes)

    def __getitem__(self, index):
        return self._nodes[index]

    def __eq__(self, other):
        if isinstance(other, PyQuery):
            return self._nodes == other._nodes
        return NotImplemented

    def __repr__(self):
        return '<PyQuery %r>' % (self._nodes,)

    @property
    def length(self):
        return len(self._nodes)

    def size(self):
        return len(self._nodes)

    def items(self):
        for node in self._nodes:
            yield PyQuery([node])

    def each(self, func):
        for i, node in enumerate(self._nodes):
            func(i, node)
        return self

    def get(self, index=0):
        try:
            return self._nodes[index]
        except Exception:
            return None

    def eq(self, index):
        try:
            return PyQuery([self._nodes[index]])
        except Exception:
            return PyQuery([])

    # ---- 选择 ----
    def find(self, selector):
        out = []
        seen = set()
        for node in self._nodes:
            for group in _split_groups(selector):
                for found in node.select(group):
                    if id(found) not in seen:
                        seen.add(id(found))
                        out.append(found)
        return PyQuery(out)

    def children(self, selector=None):
        out = []
        for node in self._nodes:
            for child in node.contents:
                if isinstance(child, Tag):
                    if selector is None or _node_matches(child, selector):
                        out.append(child)
        return PyQuery(out)

    def parent(self, selector=None):
        out = []
        seen = set()
        for node in self._nodes:
            parent = getattr(node, 'parent', None)
            if parent is not None and id(parent) not in seen:
                if selector is None or _node_matches(parent, selector):
                    seen.add(id(parent))
                    out.append(parent)
        return PyQuery(out)

    def next(self, selector=None):
        out = []
        for node in self._nodes:
            sib = node.next_sibling
            while sib is not None and not isinstance(sib, Tag):
                sib = sib.next_sibling
            if sib is not None and (selector is None or _node_matches(sib, selector)):
                out.append(sib)
        return PyQuery(out)

    def prev(self, selector=None):
        out = []
        for node in self._nodes:
            sib = node.previous_sibling
            while sib is not None and not isinstance(sib, Tag):
                sib = sib.previous_sibling
            if sib is not None and (selector is None or _node_matches(sib, selector)):
                out.append(sib)
        return PyQuery(out)

    def siblings(self, selector=None):
        out = []
        for node in self._nodes:
            parent = getattr(node, 'parent', None)
            if parent is None:
                continue
            for child in parent.contents:
                if isinstance(child, Tag) and child is not node:
                    if selector is None or _node_matches(child, selector):
                        out.append(child)
        return PyQuery(out)

    def filter(self, selector):
        return PyQuery([n for n in self._nodes if _node_matches(n, selector)])

    def not_(self, selector):
        return PyQuery([n for n in self._nodes if not _node_matches(n, selector)])

    def is_(self, selector):
        return any(_node_matches(n, selector) for n in self._nodes)

    def has(self, selector):
        return PyQuery([n for n in self._nodes if n.select(selector)])

    # ---- 读写 ----
    def attr(self, name, value=_EMPTY):
        if value is _EMPTY:
            node = self._nodes[0] if self._nodes else None
            if node is None:
                return None
            value = node.get(name)
            if isinstance(value, list):
                return ' '.join(value)
            return value
        for node in self._nodes:
            node[name] = value
        return self

    def remove_attr(self, name):
        for node in self._nodes:
            node.attrs.pop((name or '').lower(), None)
        return self

    def text(self, value=_EMPTY):
        if value is _EMPTY:
            return ' '.join(n.get_text() for n in self._nodes)
        for node in self._nodes:
            node.contents = [NavigableString(str(value), node)]
        return self

    def html(self, value=_EMPTY):
        if value is _EMPTY:
            node = self._nodes[0] if self._nodes else None
            if node is None:
                return ''
            return ''.join(c._html() if isinstance(c, Tag) else str(c) for c in node.contents)
        soup = BeautifulSoup(str(value))
        for node in self._nodes:
            node.contents = [c for c in soup.contents]
            for c in node.contents:
                c.parent = node
        return self

    def outer_html(self):
        return self._nodes[0]._html() if self._nodes else ''

    def val(self, value=_EMPTY):
        if value is _EMPTY:
            node = self._nodes[0] if self._nodes else None
            return node.get('value') if node is not None else None
        for node in self._nodes:
            node['value'] = value
        return self

    def css(self, name=None):
        return {}

    def remove(self):
        for node in self._nodes:
            parent = getattr(node, 'parent', None)
            if parent is not None:
                try:
                    parent.contents.remove(node)
                except ValueError:
                    pass
        self._nodes = []
        return self

    def append(self, value):
        for node in self._nodes:
            _append_html(node, value, False)
        return self

    def prepend(self, value):
        for node in self._nodes:
            _append_html(node, value, True)
        return self

    def empty(self):
        for node in self._nodes:
            node.contents = []
        return self


def _append_html(node, value, front):
    if isinstance(value, PyQuery):
        additions = list(value._nodes)
    elif isinstance(value, Tag):
        additions = [value]
    else:
        soup = BeautifulSoup(str(value))
        additions = [c for c in soup.contents if isinstance(c, Tag)] or list(soup.contents)
    for item in additions:
        item.parent = node
    if front:
        node.contents[0:0] = additions
    else:
        node.contents.extend(additions)


def _looks_like_html(text):
    if not text:
        return True
    if text.startswith('<'):
        return True
    return '<' in text and '>' in text


def _node_matches(node, selector):
    for group in _split_groups(selector):
        if _match_compound(node, _parse_compound(group)):
            return True
    return False


def PyQuery_like(obj):
    return PyQuery(obj)
