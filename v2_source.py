"""website_v2 声明式源引擎（any.website-source/v2 / generic_web）。

把声明式规则跑起来：search / detail / playback 三段，外加分页、transform、
episodeAction 等字段语义。老站源条目经 cms.ts 映射成 website_v2 规则后，
也由本模块执行。

面向 Scripting 的三处适配（其余字段语义、分页、transform、episodeAction
均保持不变）：
  1. 网络：不依赖 base.net.net_fetch，改走 shims/requests.request；
     runtime.py 已把代理设置推进 _netcore，因此自动/直连/代理三态照旧生效。
  2. 渲染：iOS 沙盒没有 Chromium，去掉 JS 渲染兜底（全部降级为静态 HTML）。
  3. 选择器：引擎只吃 CSS；老站源映射出来的是 XPath，
     这里对以 // .// ./ 开头的选择器走 bs4 Tag.xpath（shims/lxml/etree.py）。
"""
import base64
import html as _html_mod
import json
import re
import urllib.parse

try:
    from bs4 import BeautifulSoup
    HAVE_BS4 = True
except ImportError:  # pragma: no cover
    BeautifulSoup = None
    HAVE_BS4 = False

# lxml shim 通过给 bs4.Tag 挂 xpath 方法提供 XPath 子集；必须 import 触发挂载。
try:  # pragma: no cover
    import lxml.etree as _lxml_etree  # noqa: F401
except ImportError:
    _lxml_etree = None


# ================= 网络（Scripting 适配） =================

class _Resp:
    def __init__(self, data, status=200, headers=None):
        self.data = data
        self.status = status
        self.headers = headers or {}


def _net_fetch(url, method='GET', headers=None, data=None, timeout=15, px=0):
    """与 runtime 的 net_fetch 保持同一签名；返回对象用 .data/.status/.headers。"""
    try:
        import requests as _req
    except ImportError:
        _req = None
    if _req is None:  # 兜底：裸 urllib，仅 shim 不可用时
        req = urllib.request.Request(url, data=data, headers=headers or {}, method=(method or 'GET').upper())
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return _Resp(resp.read(), getattr(resp, 'status', 200), dict(resp.headers))
    resp = _req.request((method or 'GET').upper(), url, headers=headers or {}, data=data, timeout=timeout)
    content = resp.content
    if isinstance(content, str):
        content = content.encode('utf-8', 'replace')
    return _Resp(content, getattr(resp, 'status_code', 200), getattr(resp, 'headers', {}) or {})


# ================= 选择器（CSS + XPath） =================

def _is_xpath(selector):
    s = str(selector or '').strip()
    return s.startswith(('//', './/', './', '/'))


def _make_soup(text):
    """构造 BeautifulSoup；RSS / Atom 必须按 XML 规则解析。

    HTML 解析器把 <link>/<meta>/<img> 当空元素，RSS 里 <link>URL</link>
    的文本会掉到父节点外面，`//item/link/text()` 恒为空。有的站源
    「搜索走 RSS」因此拿不到详情地址：vod_id 回落成标题，
    点进详情就是拿标题当 URL 请求 → 必然失败 → 前端「详情为空」。
    """
    head = (text or '').lstrip()[:200].lower()
    if head.startswith(('<?xml', '<rss', '<feed', '<urlset')):
        try:
            return BeautifulSoup(text, 'xml')
        except Exception:
            pass  # 无 lxml 时退回 HTML 解析器（本项目的 shims 已内置 XML 模式）
    return BeautifulSoup(text, 'html.parser')


def _select_nodes(node, selector):
    """CSS 走 node.select()；老站源规则的 XPath 走 node.xpath()。"""
    if not selector:
        return [node]
    if _is_xpath(selector):
        try:
            return node.xpath(selector) or []
        except Exception:
            return []
    try:
        return node.select(selector) or []
    except Exception:
        return []


# ================= URL 模板渲染 =================

def _py_repl(replacement):
    """把 JS 风格反向引用 $1 / ${name} 转成 Python \\g<1>。"""
    if not replacement:
        return replacement or ''
    return re.sub(r'\$\{?(\w+)\}?', lambda m: r'\g<%s>' % m.group(1), replacement)


def _regex_placeholder_sub(value, pattern, replacement):
    if not pattern:
        return value
    repl = _py_repl(replacement)
    try:
        if re.search(pattern, value):
            return re.sub(pattern, repl, value)
    except re.error:
        pass
    relaxed = pattern.replace('\\.', '.')
    try:
        return re.sub(relaxed, repl, value)
    except re.error:
        return value


def urllib_quote(s, safe=''):
    return urllib.parse.quote(s, safe=safe)


def urllib_quote_plus(s):
    return urllib.parse.quote_plus(s)


def _render_url(template, **kwargs):
    """渲染 V2 源 URL / body 模板。"""
    if not template:
        return template or ''

    def replacer(m):
        key, spec = m.group(1), m.group(2) or ''
        val = kwargs.get(key, '')
        if val is None:
            val = ''
        val = str(val)
        if not spec:
            return val
        fmt, _, rest = spec[1:].partition(':')
        if fmt == 'raw':
            return val
        if fmt == 'url':
            return urllib_quote(val, '')
        if fmt == 'query':
            return urllib_quote_plus(val)
        if fmt == 'path':
            return urllib_quote(val, '/')
        if fmt == 'regex':
            pat, _, replacement = rest.partition('::')
            return _regex_placeholder_sub(val, pat, replacement)
        return val

    return re.sub(r'\{(\w+)(:[^}]*)?\}', replacer, template)


_PAGE_VAR_RE = re.compile(r'\{(?:page|pageIndex|pageSlash|pageSuffix)(?::[^}]*)?\}')


def _consumes_page_var(*templates):
    for t in templates:
        if t and _PAGE_VAR_RE.search(str(t)):
            return True
    return False


def _generic_page_urls(base_url, pg):
    parts = urllib.parse.urlsplit(base_url or '')
    if not parts.netloc:
        return []
    path = parts.path or '/'
    q = urllib.parse.parse_qsl(parts.query, keep_blank_values=True)

    def with_qs(extra):
        kept = [(k, v) for k, v in q if k not in extra]
        kept.extend(extra.items())
        return urllib.parse.urlunsplit((parts.scheme or 'https', parts.netloc, path,
                                        urllib.parse.urlencode(kept), ''))

    urls = []
    p = path if path.endswith('/') else path + '/'
    urls.append(urllib.parse.urlunsplit((parts.scheme or 'https', parts.netloc, p + 'page/%d/' % pg, parts.query, '')))
    urls.append(with_qs({'paged': pg}))
    urls.append(with_qs({'page': pg}))
    if path.endswith('.html'):
        urls.append(urllib.parse.urlunsplit((parts.scheme or 'https', parts.netloc, path[:-5] + '_%d.html' % pg, parts.query, '')))
    seen, out = set(), []
    for u in urls:
        if u not in seen:
            seen.add(u)
            out.append(u)
    return out


def _item_ids(items):
    out = []
    for it in items or []:
        if isinstance(it, dict):
            out.append(str(it.get('vod_id') or it.get('id') or ''))
    return out


# ================= Transforms =================

def _decode_html(value):
    return _html_mod.unescape(value)


def _url_decode(value):
    try:
        return urllib.parse.unquote(value)
    except Exception:
        return value


def _apply_transforms(value, transforms, base_url=''):
    if value is None:
        value = ''
    if not isinstance(value, str):
        value = str(value)
    if not transforms:
        return value
    for t in transforms:
        if not isinstance(t, dict):
            continue
        ttype = t.get('type', '')
        if ttype == 'absoluteURL':
            value = _to_absolute_url(value, base_url)
        elif ttype == 'collapseWhitespace':
            value = re.sub(r'\s+', ' ', value).strip()
        elif ttype == 'trim':
            value = value.strip()
        elif ttype == 'prefix':
            value = t.get('prefix', t.get('value', '')) + value
        elif ttype == 'suffix':
            value = value + t.get('suffix', t.get('value', ''))
        elif ttype in ('regexExtract', 'regex'):
            value = _regex_extract(value, t.get('pattern', ''), t.get('group', t.get('regexGroup')))
        elif ttype in ('regexReplace', 'replace'):
            pattern = t.get('pattern', t.get('from', ''))
            replacement = _py_repl(t.get('replacement', t.get('to', '')))
            if pattern:
                try:
                    value = re.sub(pattern, replacement, value)
                except re.error:
                    pass
        elif ttype == 'stripHTML':
            value = re.sub(r'<[^>]+>', '', value)
        elif ttype == 'decodeHtml':
            value = _decode_html(value)
        elif ttype in ('urlDecode', 'unquote'):
            value = _url_decode(value)
        elif ttype in ('urlEncode', 'encodeURL'):
            value = urllib_quote(value, '')
        elif ttype in ('base64Decode', 'atob'):
            try:
                value = base64.b64decode(value + '=' * (-len(value) % 4)).decode('utf-8', 'replace')
            except Exception:
                pass
        elif ttype == 'lowercase':
            value = value.lower()
        elif ttype == 'uppercase':
            value = value.upper()
        elif ttype == 'substring':
            start = int(t.get('start', 0))
            end = t.get('end')
            value = value[start:int(end)] if end is not None else value[start:]
    return value


def _regex_extract(value, pattern, group=None):
    if not pattern:
        return value
    try:
        m = re.search(pattern, value)
    except re.error:
        return value
    if not m:
        return value
    if group is not None:
        try:
            return m.group(int(group)) or ''
        except Exception:
            pass
    return m.group(1) if m.groups() else m.group(0)


def _to_absolute_url(url, base_url):
    if not url:
        return url
    url = url.strip()
    if url.startswith(('http://', 'https://')):
        return url
    if url.startswith('//'):
        return 'https:' + url
    if url.startswith(('data:', 'blob:', 'javascript:', 'mailto:', '#')):
        return url
    if not base_url:
        return url
    try:
        return urllib.parse.urljoin(base_url, url)
    except Exception:
        return url


# ================= 字段提取 =================

def _as_field(fdef):
    """允许字段直接写成 selector 字符串；归一成字段定义对象。"""
    if isinstance(fdef, str):
        return {'selector': fdef, 'attribute': 'text'}
    if isinstance(fdef, dict):
        return fdef
    return {}


def _get_attribute(element, attr):
    if attr in ('text', 'textContent', 'innerText'):
        return element.get_text() if hasattr(element, 'get_text') else str(element)
    if attr in ('html', 'innerHTML'):
        return str(element)
    val = element.get(attr) if hasattr(element, 'get') else None
    if val is None:
        return ''
    if isinstance(val, list):
        return ' '.join(val)
    return val


def _value_from_element(el, fdef, base_url):
    fdef = _as_field(fdef)
    selector = fdef.get('selector', '')
    node = el
    if selector:
        found = _select_nodes(el, selector)
        if not found:
            return None
        node = found[0]
        # XPath 直接取到字符串（/@href、/text()）——已经是最终值。
        if isinstance(node, str):
            val = node
            rx = fdef.get('regex')
            if rx:
                m = re.search(rx, val) if not isinstance(rx, re.Pattern) else rx.search(val)
                if not m:
                    return None
                val = m.group(1) if m.groups() else m.group(0)
            return _apply_transforms(val, fdef.get('transforms', []), base_url)
    attr = fdef.get('attribute')
    if attr is None:
        attr = 'html' if fdef.get('regex') else 'text'
    val = _get_attribute(node, attr) or ''
    rx = fdef.get('regex')
    if rx:
        try:
            m = re.search(rx, val)
        except re.error:
            m = None
        if not m:
            return None
        g = fdef.get('regexGroup')
        if g is not None:
            try:
                val = m.group(int(g)) or ''
            except Exception:
                val = m.group(1) if m.groups() else m.group(0)
        else:
            val = m.group(1) if m.groups() else m.group(0)
    return _apply_transforms(val, fdef.get('transforms', []), base_url)


def _extract_values(node, field_def, base_url=''):
    """同一字段在容器上取多值（.//ul/li/a/text() 与 /@href）。"""
    fdef = _as_field(field_def)
    if not fdef:
        return []
    selector = fdef.get('selector', '')
    found = _select_nodes(node, selector)
    out = []
    for item in found:
        if isinstance(item, str):
            val = item
        else:
            attr = fdef.get('attribute')
            if attr is None:
                attr = 'html' if fdef.get('regex') else 'text'
            val = _get_attribute(item, attr)
        val = _apply_transforms(val, fdef.get('transforms', []), base_url)
        if val:
            out.append(val)
    return out


def _extract_field(element, field_def, base_url=''):
    fdef = _as_field(field_def)
    if not fdef:
        return ''
    main_tr = fdef.get('transforms') or []
    val = _value_from_element(element, fdef, base_url)
    if val is None or val == '':
        for fb in (fdef.get('fallbacks') or []):
            fb_def = _as_field(fb)
            if not fb_def:
                continue
            if not fb_def.get('transforms') and main_tr:
                fb_def = dict(fb_def)
                fb_def['transforms'] = main_tr
            fb_val = _value_from_element(element, fb_def, base_url)
            if fb_val:
                return fb_val
    return val or ''


def _extract_cover(element, field_def, base_url=''):
    """封面专用兜底：条目容器内取不到时，向祖先提升一层再试。

    订阅里常见结构是 `li > div.thumb > a[data-original]` 加
    `li > div.detail > h3 > a`。deriveItemSelector 只会把容器推到标题的父节点
    （div.detail），封面的 XPath 在该容器内部根本不存在 —— 结果就是整站缩略图
    全空（用户反馈的「搜索结果没有封面」）。只在容器内完全取不到时才上溯一层，
    避免误拾邻居条目的封面。
    """
    fdef = _as_field(field_def)
    if not fdef:
        return ''
    val = _extract_field(element, fdef, base_url)
    if val:
        return val
    fbs = fdef.get('fallbacks') or []
    if not fbs:
        return ''
    main_tr = fdef.get('transforms') or []
    # 上溯最多 3 层：常见是 h3(title) → div.detail → li（li 内才是 div.thumb）。
    anc = getattr(element, 'parent', None)
    for _ in range(3):
        if anc is None or not hasattr(anc, 'xpath'):
            break
        for fb in fbs:
            fb_def = _as_field(fb)
            if not fb_def:
                continue
            if not fb_def.get('transforms') and main_tr:
                fb_def = dict(fb_def)
                fb_def['transforms'] = main_tr
            fb_val = _value_from_element(anc, fb_def, base_url)
            if fb_val:
                return fb_val
        anc = getattr(anc, 'parent', None)
    return ''


# ================= JSON 字段 =================

def _json_get(data, path):
    if not path:
        return data
    cur = data
    for part in str(path).split('.'):
        if cur is None:
            return None
        m = re.match(r'^(\w*)\[(-?\d+)\]$', part)
        if m:
            key, idx = m.group(1), int(m.group(2))
            if key:
                cur = cur.get(key) if isinstance(cur, dict) else None
            if isinstance(cur, list) and -len(cur) <= idx < len(cur):
                cur = cur[idx]
            else:
                return None
        elif isinstance(cur, dict):
            cur = cur.get(part)
        elif isinstance(cur, list):
            if part.lstrip('-').isdigit():
                idx = int(part)
                cur = cur[idx] if -len(cur) <= idx < len(cur) else None
            else:
                proj = [item[part] for item in cur if isinstance(item, dict) and part in item]
                cur = proj or None
        else:
            return None
    return cur


def _extract_json_field(item, fdef, base_url=''):
    fdef = _as_field(fdef)
    if not fdef:
        return ''
    val = None
    path = fdef.get('path')
    if path:
        val = _json_get(item, path)
    elif fdef.get('regex'):
        val = item if isinstance(item, str) else None
    if val is None:
        for fb in (fdef.get('fallbacks') or []):
            fb = _as_field(fb)
            fb_path = fb.get('path')
            if fb_path:
                val = _json_get(item, fb_path)
                if val is not None:
                    break
    if val is None:
        return ''
    if not isinstance(val, str):
        val = str(val)
    if fdef.get('regex'):
        val = _regex_extract(val, fdef['regex'], fdef.get('regexGroup'))
    return _apply_transforms(val, fdef.get('transforms', []), base_url)


# ================= 列表 / 详情 =================

def _remark_def(section_def):
    return _as_field(section_def.get('remark') or section_def.get('remarks') or {})


def _summary_def(section_def):
    return _as_field(section_def.get('summary') or section_def.get('description') or {})


_RES_HREF_RE = re.compile(r'\.(css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|mp4|m3u8|js|json)(\?|$)', re.I)


def _looks_like_placeholder(items):
    if not items:
        return True
    named = counted = 0
    for it in items:
        href = ''
        try:
            href = (it.get('href') or '').strip() if hasattr(it, 'get') else ''
        except Exception:
            href = ''
        if href and _RES_HREF_RE.search(href):
            continue
        counted += 1
        try:
            txt = it.get_text(strip=True)
        except Exception:
            txt = ''
        if txt:
            named += 1
            continue
        try:
            img = it.find('img') if hasattr(it, 'find') else None
            alt = (img or {}).get('alt') if img is not None else None
        except Exception:
            alt = None
        if (alt or '').strip():
            named += 1
    if counted == 0:
        return True
    return named * 2 < counted


def _select_items(soup, item_selector):
    items = []
    if item_selector:
        try:
            items = _select_nodes(soup, item_selector)
        except Exception:
            items = []
    # XPath（老站源）不做 CSS 占位兜底：它的容器本身就是规则声明的精确语义。
    if _is_xpath(item_selector):
        return items
    if items and not _looks_like_placeholder(items):
        return items
    try:
        loose = []
        for a in soup.find_all('a', href=True):
            href = (a.get('href') or '').strip()
            if not href or href == '/' or href == '#':
                continue
            if href.lower().startswith('javascript:'):
                continue
            if _RES_HREF_RE.search(href):
                continue
            loose.append(a)
        return loose
    except Exception:
        return []


def _dedupe_by_id(entries):
    best, order = {}, []
    for e in entries:
        vid = e.get('vod_id') or ''
        if not vid:
            order.append(e)
            continue
        score = (1 if (e.get('vod_name') or '').strip() else 0) * 4 \
            + (1 if (e.get('vod_pic') or '').strip() else 0) * 2 \
            + (1 if (e.get('vod_remarks') or '').strip() else 0)
        if vid not in best:
            best[vid] = (score, e)
            order.append(vid)
        elif score > best[vid][0]:
            best[vid] = (score, e)
    return [best[k][1] if isinstance(k, str) else k for k in order]


def _parse_items_html(soup, section_def, base_url):
    if not HAVE_BS4:
        return []
    items = _select_items(soup, section_def.get('itemSelector', ''))
    result = []
    for item in items:
        if not hasattr(item, 'get_text'):
            continue  # XPath 取到字符串时不是条目容器
        vod_id = _extract_field(item, section_def.get('id', {}), base_url)
        title = _extract_field(item, section_def.get('title', {}), base_url)
        cover = _extract_cover(item, section_def.get('cover', {}), base_url)
        remark = _extract_field(item, _remark_def(section_def), base_url)
        if not vod_id and not title:
            continue
        result.append({'vod_id': vod_id or title, 'vod_name': title,
                       'vod_pic': cover, 'vod_remarks': remark})
    return _dedupe_by_id(result)


def _parse_items_json(data, section_def, base_url):
    item_path = section_def.get('listPath') or section_def.get('itemPath') or section_def.get('itemsPath') or 'list'
    items = _json_get(data, item_path)
    if not isinstance(items, list):
        items = data if isinstance(data, list) else []
    result = []
    for item in items:
        if not isinstance(item, dict):
            continue
        vod_id = _extract_json_field(item, section_def.get('id', {}), base_url)
        title = _extract_json_field(item, section_def.get('title', {}), base_url)
        cover = _extract_json_field(item, section_def.get('cover', {}), base_url)
        remark = _extract_json_field(item, _remark_def(section_def), base_url)
        if not vod_id and not title:
            continue
        result.append({'vod_id': vod_id or title, 'vod_name': title,
                       'vod_pic': cover, 'vod_remarks': remark})
    return result


def _parse_detail_html(soup, detail_def, base_url):
    return {
        'vod_id': _extract_field(soup, detail_def.get('id', {}), base_url),
        'vod_name': _extract_field(soup, detail_def.get('title', {}), base_url),
        'vod_pic': _extract_field(soup, detail_def.get('cover', {}), base_url),
        'vod_content': _extract_field(soup, _summary_def(detail_def), base_url),
        'vod_remarks': _extract_field(soup, _remark_def(detail_def), base_url),
    }


def _parse_detail_json(data, detail_def, base_url):
    return {
        'vod_id': _extract_json_field(data, detail_def.get('id', {}), base_url),
        'vod_name': _extract_json_field(data, detail_def.get('title', {}), base_url),
        'vod_pic': _extract_json_field(data, detail_def.get('cover', {}), base_url),
        'vod_content': _extract_json_field(data, _summary_def(detail_def), base_url),
        'vod_remarks': _extract_json_field(data, _remark_def(detail_def), base_url),
    }


# ================= 播放地址 =================

def _js_unescape(u):
    if not u:
        return u
    return (u.replace('\\/', '/').replace('\\u002F', '/').replace('\\u002f', '/')
             .replace('&amp;', '&'))


_STATIC_EXT_RE = re.compile(
    r'\.(?:js|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot)(?:[?#]|$)|'
    r'/(?:js|css|static|assets|gtag)/|googletagmanager|google-analytics', re.I)
_PLAY_HREF_RE = re.compile(
    r'(?:/vodplay[/\-]|/play[/\-]|/vplay[/\-]|/video/play|/vod/play|'
    r'-\d+-\d+\.html|_\d+_\d+\.html)', re.I)

# 站点自带的「分集抽屉」不是剧集。详情页常有一个 1-20 / 21-40 / 全集 的
# 分页抽屉，和剧集按钮放在同一个容器里：episodeSelector 一把抓下来，85 集的
# 剧就变成「80 集 + 5 个点开播不了的抽屉项」（实测反馈）。这里按名字形态剔掉。
_DRAWER_RANGE_RE = re.compile(r'^第?\s*\d{1,4}\s*[-–—~至]\s*\d{1,4}\s*[集话]?$')
_DRAWER_WORD_RE = re.compile(
    r'^(?:全集|全部剧集|完整版|展开|收起|展开全部|收起全部|更多|'
    r'上一页|下一页|首页|尾页|上一组|下一组|正序|倒序|排序|默认排序)$')


def _is_drawer_name(name):
    """判断一个选集名是不是「分集抽屉 / 控制项」。"""
    n = re.sub(r'\s+', '', str(name or ''))
    if not n:
        return False
    if _DRAWER_RANGE_RE.match(n):
        return True
    return bool(_DRAWER_WORD_RE.match(n))


def _filter_episodes(episodes):
    """剔掉分集抽屉与控制项，并去掉同名的同一链接。

    只在「名字形态」和「名字+地址完全重复」两个维度动手，不按数量猜：
    有站点确实只有 2 集，也有站点让「HD / 国语」两条名字指向同一个播放页，
    都不能一刀切。
    """
    out = []
    for line in episodes or []:
        if not isinstance(line, dict):
            continue
        eps = []
        seen = set()
        for ep in line.get('episodes') or []:
            if not isinstance(ep, dict):
                continue
            nm = str(ep.get('name') or '').strip()
            url = str(ep.get('url') or '').strip()
            if _is_drawer_name(nm):
                continue
            # 只在「名字 + 地址都一样」时才算重复：有的站一集分「HD/国语」两条
            # 都指向同一个播放页，名字不同就该都留下。
            key = (nm + '\x00' + url) if (nm or url) else ''
            if key and key in seen:
                continue
            if key:
                seen.add(key)
            eps.append(ep)
        if eps:
            kept = dict(line)
            kept['episodes'] = eps
            out.append(kept)
    return out


def _episode_fallback(soup, base_url):
    """订阅选集容器失效时的通用兜底：按「像播放页的链接」聚合分组。

    有的站点的 detaillist 会随改版失效：原来指向选集列表的容器，
    改版后指向了首页推荐位。
    容器匹配为空时，旧逻辑会退回全页扫 `.//a`，把站内导航（首页/电影/剧集）
    当成剧集下发 —— 用户点进去必然播不了。

    这里改成：只认 href 形如播放页的链接（/vodplay/、/play/、-1-1.html…），
    同一父容器内的算同一条线路，少于 2 集的分组直接丢弃。宁可少猜，也不
    给用户一堆点不开的导航条目。
    """
    if not HAVE_BS4:
        return []
    try:
        anchors = soup.find_all('a', href=True)
    except Exception:
        return []
    groups = {}
    order = []
    for a in anchors:
        href = (a.get('href') or '').strip()
        if not href or href.startswith(('#', 'javascript:')):
            continue
        if _STATIC_EXT_RE.search(href) or not _PLAY_HREF_RE.search(href):
            continue
        parent = getattr(a, 'parent', None)
        key = id(parent) if parent is not None else id(soup)
        if key not in groups:
            groups[key] = []
            order.append(key)
        groups[key].append(a)
    out = []
    for key in order:
        links = groups[key]
        if len(links) < 2:
            continue
        eps = []
        for a in links:
            url = _js_unescape(_to_absolute_url(a.get('href'), base_url))
            if not url:
                continue
            name = a.get_text(strip=True) or (a.get('title') or '')
            eps.append({'name': name or ('第%d集' % (len(eps) + 1)), 'url': url})
        if eps:
            out.append({'line': '线路%d' % (len(out) + 1), 'episodes': eps})
    return out


def _collect_media_candidates(text, base_url):
    found = []
    scan = (text or '').replace('\\u002F', '/').replace('\\u002f', '/').replace('\\/', '/')

    def add(raw):
        if not raw:
            return
        s = _js_unescape(str(raw).strip())
        if not re.match(r'^https?://', s, re.I):
            s = _to_absolute_url(s, base_url)
        # 页面上 src= 指向的 js/css/图片不是播放地址（曾把统计脚本
        # googletagmanager.js 当成唯一「剧集」下发）。
        if _STATIC_EXT_RE.search(s):
            return
        # 只认媒体直链：src/url 里出现的播放器页、广告位（如 ?uid= 跳转）
        # 交给 AVPlayer 只会黑屏，返回空让上层明确报错更好。
        if not re.search(r'\.(?:m3u8|mpd|mp4|flv|webm|ts)(?:[?#]|$)', s, re.I) \
                and '/hls/' not in s.lower():
            return
        if re.match(r'^https?://', s, re.I):
            found.append(s)

    for m in re.finditer(r'''(?:src|data-src|data-url|data-video|data-hls|data-m3u8|data-play|data-original)\s*=\s*["']([^"']{8,})["']''', scan, re.I):
        add(m.group(1))
    for m in re.finditer(r'''(?:^|[\s,{["'])(?:url|src|playUrl|playurl|videoUrl|m3u8|file|hls)\s*[:=]\s*["']([^"']{8,})["']''', scan, re.I):
        add(m.group(1))
    for m in re.finditer(r'https?://[^\s"\'<>\\]+?\.(?:m3u8|mpd|mp4|flv|webm|ts)(?:\?[^\s"\'<>\\]*)?', scan, re.I):
        add(m.group(0))

    def rank(u):
        for i, ext in enumerate(('m3u8', 'mpd', 'mp4', 'flv', 'webm', 'ts')):
            if re.search(r'\.' + ext + r'(\?|$)', u, re.I):
                return i
        return 9

    uniq = list(dict.fromkeys(found))
    uniq.sort(key=rank)
    return uniq


def _extract_play_url(html, playback_def, base_url=''):
    for key in ('directURLRegex', 'secondaryURLRegex', 'playerDataRegex', 'episodeScriptRegex'):
        pattern = playback_def.get(key, '')
        if not pattern:
            continue
        for pat in (pattern, pattern.replace('\\.', '.')):
            try:
                m = re.search(pat, html)
            except re.error:
                m = None
            if m:
                url = _js_unescape(m.group(1) if m.groups() else m.group(0))
                if url:
                    return url
    # 播放页常把真实地址放在 `player_aaaa={"url":"..."}` 这类变量里（myui 模板）。
    # 只在它是媒体直链时采用：youku/qq 这类网页外链交给前端明确报
    # 「源未返回 HTTP 视频地址」，不要把它当视频丢给 AVPlayer。
    for m in re.finditer(r'(?:player_[A-Za-z0-9_]*|MacPlayer|playerData)\s*=\s*(\{.{10,4000}?\})\s*;',
                         html or '', re.S):
        try:
            obj = json.loads(m.group(1))
        except Exception:
            continue
        if not isinstance(obj, dict):
            continue
        for key in ('url', 'video', 'playUrl', 'm3u8'):
            u = obj.get(key)
            if isinstance(u, str) and re.search(r'\.(?:m3u8|mp4|flv|mpd|ts)(?:\?|$)', u, re.I):
                return _js_unescape(u)
    cands = _collect_media_candidates(html, base_url)
    return cands[0] if cands else None

def _play_url_from_json(data, playback_def):
    paths = []
    if playback_def.get('directURLPath'):
        paths.append(playback_def['directURLPath'])
    if isinstance(playback_def.get('directURLPaths'), list):
        paths.extend(playback_def['directURLPaths'])
    for p in paths:
        v = _json_get(data, p)
        if isinstance(v, str) and v.strip():
            return _js_unescape(v.strip())
    return None


def _parse_episodes_html(soup, playback_def, base_url, html=''):
    episodes = []
    group_selector = playback_def.get('episodeGroupSelector', '')
    if group_selector and HAVE_BS4:
        try:
            groups = _select_nodes(soup, group_selector)
        except Exception:
            groups = []
        group_ep_sel = playback_def.get('groupEpisodeSelector') or playback_def.get('episodeSelector', '')
        for gi, group in enumerate(groups):
            if not hasattr(group, 'get_text'):
                continue
            group_name = _extract_field(group, playback_def.get('episodeGroupName', {}), base_url) or ('播放线%d' % (gi + 1))
            container = group
            sibling_selector = playback_def.get('groupEpisodeSiblingSelector', '')
            if sibling_selector:
                try:
                    sibs = group.find_next_siblings(sibling_selector) if hasattr(group, 'find_next_siblings') else []
                except Exception:
                    sibs = []
                if sibs:
                    container = sibs[0]
            try:
                eps = _select_nodes(container, group_ep_sel) if group_ep_sel else []
            except Exception:
                eps = []
            ep_list = []
            if eps:
                for ep in eps:
                    if not hasattr(ep, 'get_text'):
                        continue
                    ep_name = _extract_field(ep, playback_def.get('episodeName', {}), base_url)
                    ep_url = _extract_field(ep, playback_def.get('episodeURL', {}), base_url)
                    if ep_url:
                        ep_list.append({'name': ep_name or ep_url, 'url': ep_url, '_node': ep})
            else:
                # 老站源映射出来的 playback 没有 groupEpisodeSelector：
                # detailjs / detailjsurl 是直接在 detaillist 容器上求值的 XPath，
                # 一次命中多个名字和多个地址，按数组下标一一配对成集。
                ep_names = _extract_values(container, playback_def.get('episodeName', {}), base_url)
                ep_urls = _extract_values(container, playback_def.get('episodeURL', {}), base_url)
                for i, ep_url in enumerate(ep_urls):
                    ep_name = ep_names[i] if i < len(ep_names) else ''
                    ep_list.append({'name': ep_name or ep_url or ('播放%d' % (i + 1)), 'url': ep_url})
            if ep_list:
                episodes.append({'line': group_name, 'episodes': ep_list})

    if not episodes:
        ep_selector = playback_def.get('episodeSelector', '')
        if ep_selector and HAVE_BS4:
            try:
                eps = _select_nodes(soup, ep_selector)
            except Exception:
                eps = []
            ep_list = []
            for ep in eps:
                if not hasattr(ep, 'get_text'):
                    continue
                ep_name = _extract_field(ep, playback_def.get('episodeName', {}), base_url)
                ep_url = _extract_field(ep, playback_def.get('episodeURL', {}), base_url)
                if ep_url:
                    ep_list.append({'name': ep_name or '播放', 'url': ep_url, '_node': ep})
            if ep_list:
                episodes.append({'line': '默认', 'episodes': ep_list})

    if not episodes:
        iframe_sel = playback_def.get('iframeSelector', '')
        if iframe_sel and HAVE_BS4:
            try:
                iframes = _select_nodes(soup, iframe_sel)
            except Exception:
                iframes = []
            ep_list = []
            for i, fr in enumerate(iframes):
                if not hasattr(fr, 'get'):
                    continue
                src = fr.get('src') or fr.get('data-src') or ''
                src = _js_unescape(_to_absolute_url(src, base_url))
                if src:
                    ep_list.append({'name': '播放%d' % (i + 1), 'url': src})
            if ep_list:
                episodes.append({'line': '默认', 'episodes': ep_list})

    if not episodes and HAVE_BS4:
        # 容器失效兜底：只认播放页链接，避免把站内导航当剧集。
        episodes = _episode_fallback(soup, base_url)

    if not episodes and html:
        play_url = _extract_play_url(html, playback_def, base_url)
        if play_url:
            episodes.append({'line': '默认', 'episodes': [{'name': '播放', 'url': _js_unescape(_to_absolute_url(play_url, base_url))}]})
    # 统一出口滤一遍：分集抽屉（1-20/21-40/全集）与重复链接都不该算作剧集。
    # 放在这里而不是各分支里，任何一条解析路径（组/单组/iframe/兜底）都受益。
    return _filter_episodes(episodes)


def _parse_episodes_json(data, playback_def, base_url):
    episodes = []
    list_path = playback_def.get('episodeListPath')
    if list_path:
        items = _json_get(data, list_path)
        if isinstance(items, list):
            ep_list = []
            for it in items:
                nm = _extract_json_field(it, playback_def.get('episodeName', {}), base_url)
                u = _extract_json_field(it, playback_def.get('episodeURL', {}), base_url)
                u = _js_unescape(_to_absolute_url(u, base_url))
                if u:
                    ep_list.append({'name': nm or '播放', 'url': u})
            if ep_list:
                episodes.append({'line': '默认', 'episodes': ep_list})
    return episodes


def _strip_ep_nodes(episodes):
    out = []
    for line in episodes:
        eps = [{'name': e.get('name', ''), 'url': e.get('url', '')} for e in line.get('episodes', [])]
        out.append({'line': line.get('line', '默认'), 'episodes': eps})
    return out


def _json_try(text):
    if not isinstance(text, str):
        return text if isinstance(text, (dict, list)) else None
    s = text.strip()
    if not s or s[0] not in '[{':
        return None
    try:
        return json.loads(s)
    except (ValueError, TypeError):
        return None


# ================= 配置归一化 =================

def normalize_config(config):
    if not isinstance(config, dict):
        return {}
    if config.get('type') == 'generic_web' and isinstance(config.get('webRule'), dict):
        wr = config['webRule']
        site_url = wr.get('siteUrl') or config.get('apiURL') or ''
        headers = wr.get('headers') or {}
        cats = wr.get('categories') or []
        cfg = {
            'schema': 'any.website-source/v2', 'type': 'website_v2',
            'name': config.get('name') or wr.get('name') or 'generic_web',
            'siteURL': site_url, 'siteHeaders': headers,
        }
        if wr.get('searchUrl'):
            cfg['search'] = {
                'url': wr['searchUrl'], 'method': 'GET',
                'response': 'json' if wr.get('parseMode') == 'json' else 'html',
                'listPath': wr.get('listPath', ''), 'itemSelector': wr.get('listSelector', ''),
                'id': {'path': wr.get('itemIdPath', 'id'),
                       'selector': wr.get('itemLinkSelector', 'a@href').split('@')[0]},
                'title': {'path': wr.get('itemTitlePath', 'title')},
                'cover': {'path': wr.get('itemCoverPath', 'cover')},
            }
        if wr.get('discoverUrl'):
            cfg['catalog'] = {
                'url': wr['discoverUrl'], 'method': 'GET',
                'response': 'json' if wr.get('parseMode') == 'json' else 'html',
                'listPath': wr.get('listPath', ''), 'itemSelector': wr.get('listSelector', ''),
                'id': {'path': wr.get('itemIdPath', 'id')},
                'title': {'path': wr.get('itemTitlePath', 'title')},
                'cover': {'path': wr.get('itemCoverPath', 'cover')},
            }
        if wr.get('detailUrl'):
            cfg['detail'] = {
                'url': wr['detailUrl'], 'method': 'GET', 'response': 'json',
                'id': {'path': 'data.id'}, 'title': {'path': 'data.t'}, 'cover': {'path': 'data.cover'},
                'summary': {'path': 'data.summary', 'fallbacks': [{'path': 'data.sub'}]},
            }
        play = {}
        if wr.get('videoUrlRegex'):
            play['directURLRegex'] = wr['videoUrlRegex']
        if wr.get('episodeListPath'):
            play['episodeListPath'] = wr['episodeListPath']
            play['episodeName'] = {'path': wr.get('episodeTitlePath', 'title')}
            play['episodeURL'] = {'path': wr.get('episodeLinkPath', 'playUrl')}
        cfg['playback'] = play
        cfg['categories'] = [{'id': c.get('id'), 'name': c.get('name')} for c in cats if isinstance(c, dict)]
        config = cfg
    if 'siteHeaders' not in config and isinstance(config.get('headers'), dict):
        config['siteHeaders'] = config['headers']
    return config


# ================= V2Source =================

class V2Source:
    """V2 源包装类，提供统一 TVBox Spider 接口。"""

    def __init__(self, config, source_id=''):
        config = normalize_config(config)
        self.config = config
        self.id = source_id or config.get('name', 'v2source')
        self.name = config.get('name', self.id)
        self.site_url = config.get('siteURL', '')
        self.site_headers = dict(config.get('siteHeaders', {}) or {})
        self.media_headers = config.get('mediaHeaders', {}) or {}
        self.image_headers = config.get('imageHeaders', {}) or {}
        self.action_headers = config.get('actionHeaders', {}) or {}
        self.categories = config.get('categories', []) or []
        self.catalog_def = config.get('catalog', {}) or {}
        self.search_def = config.get('search', {}) or {}
        self.detail_def = config.get('detail', {}) or {}
        self.playback_def = config.get('playback', {}) or {}
        self.playback_mode = config.get('playbackMode', 'native')
        # 最近一次详情失败的原因，由 runtime 写进 [diag] 日志（前端据此提示）。
        self.last_error = ''
        self._pg_mode = {}
        self._pg_first = {}
        self._pg_tpl = {}
        self._pg_base = {}

    # ---- HTTP ----

    def _headers_for(self, section_def=None, extra=None):
        merged = dict(self.site_headers)
        if section_def:
            sh = section_def.get('headers')
            if isinstance(sh, dict):
                merged.update(sh)
        if extra:
            merged.update({k: v for k, v in extra.items() if v is not None})
        return merged

    def _fetch_text(self, url, method='GET', headers=None, data=None, timeout=15):
        method = (method or 'GET').upper()
        body = data
        hdrs = dict(headers or {})
        if body is not None and isinstance(body, str):
            if not any(k.lower() == 'content-type' for k in hdrs):
                stripped = body.lstrip()
                if stripped.startswith('{') or stripped.startswith('['):
                    hdrs['Content-Type'] = 'application/json'
                elif '=' in body and '&' in body:
                    hdrs['Content-Type'] = 'application/x-www-form-urlencoded'
            body = body.encode('utf-8')
        resp = _net_fetch(url, method=method, headers=hdrs, data=body, timeout=timeout)
        d = resp.data
        if isinstance(d, bytes):
            for enc in ('utf-8', 'gbk', 'gb18030'):
                try:
                    return d.decode(enc)
                except UnicodeDecodeError:
                    continue
            return d.decode('utf-8', 'replace')
        return str(d)

    def _run_section(self, section_def, vars_):
        timeout = section_def.get('timeoutSeconds', 15) or 15
        method = section_def.get('method', 'GET')
        url = _render_url(section_def.get('url', ''), **vars_)
        if not url:
            raise ValueError('规则缺少 url')
        body_tpl = section_def.get('body')
        body = _render_url(body_tpl, **vars_) if body_tpl else None
        headers = self._headers_for(section_def)
        text = self._fetch_text(url, method=method, headers=headers, data=body, timeout=timeout)
        return text, url

    def _parse_section(self, text, section_def, base_url, is_detail=False):
        response_type = section_def.get('response', 'html')
        if response_type == 'json':
            try:
                data = json.loads(text)
            except (ValueError, TypeError):
                data = {}
            if is_detail:
                return _parse_detail_json(data, section_def, base_url), data
            return _parse_items_json(data, section_def, base_url), data
        if not HAVE_BS4:
            return ({} if is_detail else []), None
        soup = _make_soup(text)
        if is_detail:
            return _parse_detail_html(soup, section_def, base_url), soup
        return _parse_items_html(soup, section_def, base_url), soup

    # ---- TVBox 接口 ----

    def init(self, extend=''):
        pass

    def homeContent(self, filter=False):
        classes = []
        for c in self.categories:
            if isinstance(c, dict):
                classes.append({'type_id': str(c.get('id', c.get('type_id', ''))),
                                'type_name': c.get('name', c.get('type_name', ''))})
            else:
                classes.append({'type_id': str(c), 'type_name': str(c)})
        return {'class': classes, 'list': [], 'filters': {}}

    def categoryContent(self, tid, pg=1, filter=None, extend=None):
        try:
            pg = int(pg)
        except (ValueError, TypeError):
            pg = 1
        empty = {'list': [], 'page': pg, 'pagecount': 0, 'limit': 0, 'total': 0}
        if not self.catalog_def.get('url'):
            return empty
        key = 'catalog:%s' % tid
        vars_ = {'category': tid, 'page': pg, 'pageIndex': pg, 'id': str(tid),
                 'pageSlash': ('/%d' % pg) if pg > 1 else '',
                 'pageSuffix': ('_%d' % pg) if pg > 1 else ''}
        if _consumes_page_var(self.catalog_def.get('url'), self.catalog_def.get('body')):
            self._pg_mode[key] = 'template'
            try:
                text, url = self._run_section(self.catalog_def, vars_)
            except Exception:
                return empty
            items, data = self._parse_section(text, self.catalog_def, url)
            if pg == 1:
                self._pg_first[key] = _item_ids(items)
                self._pg_base[key] = url
            pagecount = self._pagecount(text, data, self.catalog_def, pg)
            return {'list': items, 'page': pg, 'pagecount': pagecount,
                    'limit': len(items), 'total': len(items)}

        mode = self._pg_mode.get(key)
        if mode == 'none':
            return {'list': [], 'page': pg, 'pagecount': 1, 'limit': 0, 'total': 0}
        if key not in self._pg_base or key not in self._pg_first:
            try:
                text1, url1 = self._run_section(
                    self.catalog_def,
                    {'category': tid, 'page': 1, 'pageIndex': 1, 'id': str(tid),
                     'pageSlash': '', 'pageSuffix': ''})
            except Exception:
                return empty
            items1, _d1 = self._parse_section(text1, self.catalog_def, url1)
            self._pg_base[key] = url1
            self._pg_first[key] = _item_ids(items1)
            if pg == 1:
                return {'list': items1, 'page': 1, 'pagecount': 1,
                        'limit': len(items1), 'total': len(items1)}
        base_url = self._pg_base.get(key) or ''
        first_ids = self._pg_first.get(key) or []
        cands = _generic_page_urls(base_url, pg)
        known = self._pg_tpl.get(key)
        candidates = ([cands[known]] + [c for j, c in enumerate(cands) if j != known]) \
            if isinstance(known, int) and 0 <= known < len(cands) else cands
        any_ok = False
        for idx, cand in enumerate(candidates):
            items, ok = self._try_generic_page(self.catalog_def, cand, pg)
            if not ok:
                continue
            any_ok = True
            ids = _item_ids(items)
            if items and ids != first_ids:
                self._pg_tpl[key] = cands.index(cand) if cand in cands else 0
                self._pg_mode[key] = 'generic'
                return {'list': items, 'page': pg, 'pagecount': pg + 1,
                        'limit': len(items), 'total': len(items)}
        if any_ok:
            self._pg_mode[key] = 'none'
            return {'list': [], 'page': pg, 'pagecount': 1, 'limit': 0, 'total': 0}
        return {'list': [], 'page': pg, 'pagecount': pg, 'limit': 0, 'total': 0}

    def _try_generic_page(self, section_def, url, pg):
        method = (section_def.get('method') or 'GET').upper()
        if method != 'GET' or section_def.get('body'):
            return None, False
        timeout = section_def.get('timeoutSeconds', 15) or 15
        try:
            text = self._fetch_text(url, method='GET',
                                    headers=self._headers_for(section_def), timeout=timeout)
        except Exception:
            return None, False
        if not text:
            return None, False
        items, _data = self._parse_section(text, section_def, url)
        return items, True

    def _pagecount(self, text, data, section_def, pg):
        pc_path = section_def.get('pagecountPath') or section_def.get('totalPagePath')
        if pc_path and data is not None:
            v = _json_get(data, pc_path)
            try:
                return max(int(v), pg)
            except (TypeError, ValueError):
                pass
        if text:
            nums = []
            for m in re.finditer(r'''(?:page|p|/)[=/]?(\d{1,4})["'/]''', text, re.I):
                try:
                    nums.append(int(m.group(1)))
                except ValueError:
                    pass
            for m in re.finditer(r"""data-(?:max|page|total)[=:"']\s*(\d{1,4})""", text, re.I):
                try:
                    nums.append(int(m.group(1)))
                except ValueError:
                    pass
            nums = [n for n in nums if 0 < n <= 9999]
            if nums and max(nums) > pg:
                return max(nums)
        return pg + 1

    def detailContent(self, ids):
        if not ids:
            return {}
        detail_url = ids[0] if isinstance(ids, (list, tuple)) else ids
        vars_ = {'detailURL': detail_url, 'detailUrl': detail_url, 'id': detail_url}
        self.last_error = ''
        try:
            text, url = self._run_section(self.detail_def, vars_)
        except Exception as e:
            self.last_error = '详情抓取失败：%s: %s' % (type(e).__name__, e)
            return {}
        detail, data = self._parse_section(text, self.detail_def, url, is_detail=True)
        if not isinstance(detail, dict):
            detail = {}
        episodes = []
        if isinstance(data, (dict, list)):
            episodes = _parse_episodes_json(data, self.playback_def, url)
        if not episodes and HAVE_BS4:
            soup = _make_soup(text)
            episodes = _parse_episodes_html(soup, self.playback_def, url, text)
        if episodes and self.playback_def.get('episodeAction'):
            episodes = self._apply_episode_action(episodes, text, url, detail_url)
        else:
            episodes = _strip_ep_nodes(episodes)
        detail['vod_id'] = detail.get('vod_id') or detail_url
        detail['vod_play_url'] = ''
        detail['episodes'] = episodes
        if not detail.get('vod_name') and not episodes:
            self.last_error = '详情页已抓取但解析为空：%s' % url
        return detail

    def _find_ep_node(self, soup, play_url):
        if soup is None or not play_url:
            return None
        sel = self.playback_def.get('episodeSelector', '') or 'a'
        attr = _as_field(self.playback_def.get('episodeURL')).get('attribute') or 'href'
        try:
            nodes = _select_nodes(soup, sel)
        except Exception:
            return None
        for node in nodes:
            if hasattr(node, 'get') and ((node.get(attr) or '') == play_url or (node.get('href') or '') == play_url):
                return node
        return None

    def _apply_episode_action(self, episodes, page_text, page_url, detail_url):
        action = self.playback_def.get('episodeAction') or {}
        soup = _make_soup(page_text) if HAVE_BS4 else None
        out = []
        for line in episodes:
            new_eps = []
            for ep in line.get('episodes', []):
                play_url = ep.get('url', '')
                node = ep.get('_node') or self._find_ep_node(soup, play_url)
                resolved = self._resolve_episode_action(action, play_url, node, soup, page_text, page_url, detail_url)
                new_eps.append({'name': ep.get('name', ''), 'url': resolved or play_url, 'playURL': play_url})
            out.append({'line': line.get('line', '默认'), 'episodes': new_eps})
        return out

    def _resolve_episode_action(self, action, play_url, node, soup, page_text, page_url, detail_url):
        vars_ = {'detailURL': detail_url, 'playURL': play_url, 'id': play_url}
        for name, attr in (action.get('attributes') or {}).items():
            vars_[name] = (node.get(attr) or '') if (node is not None and hasattr(node, 'get')) else ''
        page_json = _json_try(page_text)
        for name, fdef in (action.get('fields') or {}).items():
            fdef = _as_field(fdef)
            if not fdef:
                continue
            if fdef.get('path') and page_json is not None:
                vars_[name] = _extract_json_field(page_json, fdef)
            elif soup is not None:
                vars_[name] = _extract_field(soup, fdef, page_url)
            else:
                vars_[name] = ''
        url = _render_url(action.get('url', ''), **vars_)
        if not url:
            return None
        body = _render_url(action.get('body', ''), **vars_) if action.get('body') else None
        headers = dict(self.site_headers)
        headers.update(self.action_headers)
        for k, v in (action.get('headers') or {}).items():
            headers[k] = _render_url(v, **vars_)
        timeout = action.get('timeoutSeconds', 15) or 15
        try:
            text = self._fetch_text(url, method=action.get('method', 'GET'), headers=headers,
                                    data=body, timeout=timeout)
        except Exception:
            return None
        return self._extract_action_result(text, action, url)

    def _extract_action_result(self, text, action, url):
        if action.get('responseURLRegex'):
            m = re.search(action['responseURLRegex'], text)
            if m:
                return _js_unescape(m.group(1) if m.groups() else m.group(0))
            return None
        data = _json_try(text)
        if data is not None:
            path = action.get('responseURLPath', '')
            val = _json_get(data, path) if path else None
            if isinstance(val, list) and val:
                val = val[0]
            if isinstance(val, dict):
                val = val.get('url') or val.get('playUrl') or ''
            if isinstance(val, str) and val.strip():
                val = _js_unescape(val.strip())
                if not re.match(r'^https?://', val, re.I):
                    host = _json_get(data, action.get('responseURLHostPath', '')) if action.get('responseURLHostPath') else None
                    if isinstance(host, str) and host:
                        val = _to_absolute_url(val, _to_absolute_url(host, url))
                    else:
                        val = _to_absolute_url(val, url)
                for t in (action.get('responseTransforms') or []):
                    val = _apply_transforms(val, [t], url)
                return val
        play = _extract_play_url(text, {'directURLRegex': r'https?://[^"\'\s<>]+\.(?:m3u8|mp4)[^"\'\s<>]*'}, url)
        return _js_unescape(play) if play else None

    def searchContent(self, key, pg=1, quick=False):
        try:
            pg = int(pg)
        except (ValueError, TypeError):
            pg = 1
        if not self.search_def.get('url'):
            # 仅详情站（无 websearchurl）：明确标记不可搜，桥侧据此跳过，
            # 与早期实现同口径：searchable===false 记为不可搜并跳过。
            return {'list': [], 'page': pg, 'pagecount': 0, 'limit': 0, 'total': 0,
                    'searchable': False}
        vars_ = {'keyword': key, 'k': key, 'page': pg, 'pageIndex': pg,
                 'pageSlash': ('/%d' % pg) if pg > 1 else '',
                 'pageSuffix': ('_%d' % pg) if pg > 1 else '', 'id': key}
        try:
            text, url = self._run_section(self.search_def, vars_)
        except Exception:
            return {'list': [], 'page': pg, 'pagecount': 0, 'limit': 0, 'total': 0}
        items, data = self._parse_section(text, self.search_def, url)
        return {'list': items, 'page': pg,
                'pagecount': self._pagecount(text, data, self.search_def, pg),
                'limit': len(items), 'total': len(items)}

    def playerContent(self, flag, id, vipFlags=None):
        if not id:
            return {'parse': 0, 'url': ''}
        # 老站源选集 href 多数就是可播地址（m3u8/mp4），直接交给播放器。
        if self.isVideoFormat(id):
            return {'parse': 0, 'url': _js_unescape(id)}
        url = id
        try:
            text = self._fetch_text(url, headers=self._media_or_site_headers(url), timeout=20)
        except Exception:
            return {'parse': 0, 'url': ''}
        action = self.playback_def.get('episodeAction')
        if action:
            resolved = self._resolve_episode_action(action, id, None, None, text, url, url)
            if resolved:
                return {'parse': 0, 'url': _js_unescape(_to_absolute_url(resolved, url)),
                        'header': dict(self.media_headers)}
        data = _json_try(text)
        if data is not None:
            got = _play_url_from_json(data, self.playback_def)
            if got:
                return {'parse': 0, 'url': _js_unescape(_to_absolute_url(got, url)),
                        'header': dict(self.media_headers)}
        play_url = _extract_play_url(text, self.playback_def, url)
        if play_url:
            return {'parse': 0, 'url': _js_unescape(_to_absolute_url(play_url, url)),
                    'header': dict(self.media_headers)}
        # 老站源选集 href 多数就是可播地址（m3u8/mp4），直接交给播放器。
        if self.isVideoFormat(id):
            return {'parse': 0, 'url': _js_unescape(id), 'header': dict(self.media_headers)}
        return {'parse': 0, 'url': ''}

    def _media_or_site_headers(self, url):
        h = dict(self.site_headers)
        if self.media_headers:
            h.update(self.media_headers)
        return h

    def isVideoFormat(self, url):
        return bool(re.search(r'\.(m3u8|mp4|mkv|avi|flv|mov|wmv|webm|mpd|ts)(\?|$)', url or '', re.I))

    def manualVideoCheck(self):
        return True

    def localProxy(self, url):
        return b''


def register_v2_from_json(code, name=None):
    config = json.loads(code)
    return V2Source(config, name or config.get('name', 'v2source'))
