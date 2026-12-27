# -*- coding: utf-8 -*-
"""base.htmlParser：.py 插件生态的 jsoup 取值器兼容层。

大量 TVBox/FongMi 风格 .py 插件写 `from base.htmlParser import jsoup`，
这是仅次于 base.spider 的公共依赖；缺了它插件在 import 阶段就整源失败。
这里按插件实际用法实现子集（宿主层适配，不改插件代码）：

    jsp = jsoup(base_url)                 # base_url 供 pd 拼相对地址
    jsp.pdfh(html, '.sheader&&h1&&Text')  # && 分段：选择器链 + Text/html/属性
    jsp.pd(html, '.poster&&img&&src')     # 同 pdfh，但结果按 URL 拼绝对地址
    jsp.pdfa(html, 'article.item')        # 返回命中元素的外层 HTML 字符串列表，
                                          # 插件再对每条 pdfh(it, 'a&&Text')
    jsp.pdfh(data, '$.list[0].title')     # data 为 dict/list 或规则以 $ 开头走 JSON

选择器段支持 CSS 子集（走 shims/bs4 的 select）与 :eq(n)/:first/:last；
属性段支持 href/src/data-* 等，`data-src||src` 表示依次取第一个非空属性。
取不到一律返回 ''（pdfa 返回 []），不抛错 —— 插件普遍按空值走兜底分支。
"""
import re
import urllib.parse

try:
    from bs4 import BeautifulSoup, Tag
except Exception:  # pragma: no cover - 没有 bs4 shim 时降级为空实现
    BeautifulSoup = None
    Tag = ()

# 末段是这些名字时按属性取值；data-*/aria-* 同理。其余单词按选择器处理
# （如 '.box&&h1' 取 h1 文本），避免把标签名误当属性。
_ATTRS = frozenset((
    'href', 'src', 'title', 'alt', 'value', 'id', 'class', 'name', 'type',
    'poster', 'background', 'action', 'data', 'content', 'style',
))


def _is_attr(segment):
    seg = segment.strip()
    return seg in _ATTRS or seg.startswith(('data-', 'aria-')) or '||' in seg


def _soup_of(html):
    if BeautifulSoup is None:
        return None
    if isinstance(html, Tag):
        return html
    if isinstance(html, (bytes, bytearray)):
        html = bytes(html).decode('utf-8', 'replace')
    return BeautifulSoup(str(html or ''), 'html.parser')


def _select(node, selector):
    """在 node 下按一段选择器取元素列表；处理 :eq/:first/:last 后缀。"""
    selector = (selector or '').strip()
    if not selector:
        return [node] if node is not None else []
    index = None
    m = re.search(r':eq\((-?\d+)\)\s*$', selector)
    if m:
        index = int(m.group(1))
        selector = selector[:m.start()].strip()
    elif selector.endswith(':first'):
        index, selector = 0, selector[:-6].strip()
    elif selector.endswith(':last'):
        index, selector = -1, selector[:-5].strip()
    if not selector:
        found = [node] if node is not None else []
    else:
        try:
            found = list(node.select(selector))
        except Exception:
            found = []
    if index is not None:
        if -len(found) <= index < len(found):
            return [found[index]]
        return []
    return found


def _chain(html, segments):
    """沿选择器段逐级下钻，返回命中的元素列表。"""
    node = _soup_of(html)
    if node is None:
        return []
    nodes = [node]
    for segment in segments:
        nxt = []
        for current in nodes:
            nxt.extend(_select(current, segment))
        nodes = nxt
        if not nodes:
            break
    return nodes


def _attr_value(node, segment):
    # 'data-src||src'：依次取第一个非空属性（懒加载图常见写法）。
    for name in segment.split('||'):
        name = name.strip()
        try:
            value = node.get(name)
        except Exception:
            value = None
        if isinstance(value, (list, tuple)):
            value = ' '.join(str(v) for v in value)
        if value:
            return str(value).strip()
    return ''


def _json_value(data, rule):
    """JSON 规则取值：优先用 shims/jsonpath，没有时退到点分路径。"""
    if isinstance(data, str):
        try:
            import json as _json
            data = _json.loads(data)
        except Exception:
            return ''
    try:
        import jsonpath as _jp
        found = _jp.jsonpath(data, rule)
        if found:
            value = found[0]
            return '' if value is None else str(value)
        return ''
    except Exception:
        pass
    cur = data
    for part in re.split(r'\.|\[|\]', rule.lstrip('$')):
        if not part:
            continue
        part = part.strip('\'"')
        if isinstance(cur, dict):
            cur = cur.get(part)
        elif isinstance(cur, (list, tuple)) and part.isdigit():
            idx = int(part)
            cur = cur[idx] if idx < len(cur) else None
        else:
            return ''
        if cur is None:
            return ''
    return str(cur)


class jsoup(object):
    """与插件生态同名的取值器；构造参数是页面 base_url（可空）。"""

    def __init__(self, base_url=''):
        self.base_url = str(base_url or '')

    # ---- 内部：规则拆段 ----
    def _split(self, rule):
        return [seg.strip() for seg in str(rule or '').split('&&')]

    def _is_json_rule(self, html, rule):
        return isinstance(html, (dict, list)) or str(rule or '').strip().startswith('$')

    def pdfh(self, html, rule, base_url=''):
        """取第一个命中的文本/属性/html，取不到返回 ''。"""
        if self._is_json_rule(html, rule):
            return _json_value(html, str(rule).strip())
        segments = self._split(rule)
        if not segments or segments == ['']:
            return ''
        last = segments[-1]
        if last.lower() in ('text', 'html') or _is_attr(last):
            nodes = _chain(html, segments[:-1])
            if not nodes:
                return ''
            node = nodes[0]
            if last.lower() == 'text':
                try:
                    return node.get_text().strip()
                except Exception:
                    return ''
            if last.lower() == 'html':
                try:
                    return ''.join(str(c) for c in node.contents).strip()
                except Exception:
                    return str(node)
            return _attr_value(node, last)
        # 末段是选择器：取其文本（如 '.box&&h1'）。
        nodes = _chain(html, segments)
        if not nodes:
            return ''
        try:
            return nodes[0].get_text().strip()
        except Exception:
            return ''

    def pd(self, html, rule, base_url=''):
        """同 pdfh，但把结果当 URL 相对 base_url 拼成绝对地址。"""
        value = self.pdfh(html, rule, base_url)
        if not value:
            return ''
        base = base_url or self.base_url
        if base and not value.startswith(('http://', 'https://', 'data:', 'magnet:')):
            return urllib.parse.urljoin(base, value)
        if value.startswith('//'):
            return 'https:' + value
        return value

    def pdfa(self, html, rule):
        """取全部命中元素的外层 HTML 字符串列表（插件再逐条 pdfh）。"""
        if self._is_json_rule(html, rule):
            try:
                import jsonpath as _jp
                found = _jp.jsonpath(html, str(rule).strip())
                return list(found) if found else []
            except Exception:
                return []
        segments = self._split(rule)
        # 末段若是 Text/属性，pdfa 语义下忽略它，只按选择器段取元素。
        if segments and (segments[-1].lower() in ('text', 'html') or _is_attr(segments[-1])):
            segments = segments[:-1]
        return [str(node) for node in _chain(html, segments)]

    def pdfl(self, html, list_rule, text_rule, url_rule, url_key='url'):
        """整列表批量取值：返回 [{'title':..., url_key:...}, ...]。"""
        out = []
        for item in self.pdfa(html, list_rule):
            title = self.pdfh(item, text_rule)
            url = self.pd(item, url_rule)
            if title or url:
                out.append({'title': title, url_key: url})
        return out


# 个别插件按大写名导入，一并补齐。
Jsoup = jsoup
HtmlParser = jsoup
