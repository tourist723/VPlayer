"""老站源原生执行器（legacy 条目）。

不转 website_v2 规则，直接用订阅里的字段（websearchurl / searchname /
searchid / searchpic / searchstarr / detaillist / detailxl / detailjs /
detailjsurl）做搜索 / 详情 / 播放。新导入的条目会在导入时映射成
website_v2 规则；这里只为兼容更早落盘的 {zhanyuan: {...}} 文件。

依赖 shims/lxml/etree.py（XPath 子集 shim）。
"""
import json
import os
import re
import urllib.parse
import urllib.request

# ── 必须先 import lxml.etree，触发 Tag.xpath = xpath 挂载（bs4 Tag 继承） ──
import lxml.etree as _lx  # noqa: F401

from bs4 import BeautifulSoup, Tag

DEFAULT_UA = (
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) '
    'AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
)


def _str(v):
    if v is None:
        return ''
    return str(v).strip()


def _element_path(xp):
    """去掉末尾的 /text() 或 /@attr，留下元素路径（用于推导列表项容器）。"""
    s = _str(xp)
    s = re.sub(r'/text\(\)\s*$', '', s)
    s = re.sub(r'/@[A-Za-z_][\w:.-]*\s*$', '', s)
    return s.strip()


def _derive_item_selector(fields):
    """从 searchpic/searchid/searchname 推导「一条搜索结果」的容器 XPath。

    容器推导：
      · pic 路径里有 /li → 截到 li 作为容器
      · 否则用 id 或 name 的父节点（//... → .../..）
    """
    pic = _element_path(fields.get('pic'))
    if pic:
        at = re.search(r'/li\b', pic)
        if at:
            return pic[:at.end()]
    idp = _element_path(fields.get('id'))
    if idp.startswith('//'):
        return idp + '/..'
    name = _element_path(fields.get('name'))
    if name.startswith('//'):
        return name + '/..'
    return ''


def _rel_xpath(sel, item_sel):
    """把整页上的绝对 XPath 改成「相对列表项」求值。

    相对化规则：
      · 以 itemSelector 开头 → 取剩余部分加 .
      · //… → .//…（在后代里找）
    """
    s = _str(sel)
    if not s:
        return ''
    bases = [item_sel]
    # deriveItemSelector 常产出以 /.. 结尾的容器（//div[...]/a/..），
    # 而字段是 //div[...]/a/strong/text() —— 前缀是 /a/ 而非 /a/..；
    # 只按原样比前缀会生成 .//div[...]/a/strong/text()，在 div 上恒为空。
    if item_sel and re.search(r'/\.\.$', item_sel):
        bases.append(re.sub(r'/[^/]+/\.\.$', '', item_sel))
    for base in bases:
        if base and s.startswith(base):
            rest = s[len(base):]
            return '.' + rest if rest else '.'
    if s.startswith('//'):
        return '.' + s
    return s


def _search_template(raw):
    """搜索地址模板：websearchurl 末尾追加编码后的关键词。

    """
    s = _str(raw)
    if not s:
        return ''
    # 已经带占位符就原样用
    if re.search(r'\{(?:keyword|wd|q|k|word)[^}]*\}', s, re.I):
        return s
    if re.search(r'[=?&]$', s):
        return s + '{keyword:url}'
    if '?' in s:
        return s + '&wd={keyword:url}'
    return s + '?wd={keyword:url}'


def _site_root(entry):
    """站点根（用于 Referer / 详情相对地址补全）。"""
    direct = _str(entry.get('searchUrl') or entry.get('searchurl'))
    if re.match(r'^https?://', direct, re.I):
        try:
            return urllib.parse.urlparse(direct).scheme + '://' + urllib.parse.urlparse(direct).netloc
        except Exception:
            pass
    try:
        u = urllib.parse.urlparse(_str(entry.get('websearchurl')))
        return u.scheme + '://' + u.netloc
    except Exception:
        return ''


def _is_legacy_entry(entry):
    """判断一个 JSON 对象是否是老站源条目。"""
    if not entry or not isinstance(entry, dict):
        return False
    # 有 searchurl/detailurl/api 的交给 CMS 通道
    if entry.get('searchurl') or entry.get('detailurl') or entry.get('api'):
        return False
    w = _str(entry.get('websearchurl'))
    if not w:
        return False
    return (
        isinstance(entry.get('searchname'), str)
        or isinstance(entry.get('searchid'), str)
        or isinstance(entry.get('detaillist'), str)
    )


def _fetch_html(url, timeout=15, ua=None, referer=None):
    """抓取页面 HTML。

    ★ 所有源统一走 shims/requests（底层 = _netcore.Session），
      这样 runtime.py 的 _push_proxy_to_shims() 推进的全局代理设置才能生效。
      早期版本用裸 urllib.request.build_opener()，完全绕过代理系统，
      被墙站点直连必然 URLError/TimeoutError——这就是「不管开没开代理都失败」的根因。
    """
    headers = {'User-Agent': ua or DEFAULT_UA, 'Accept': 'text/html,*/*'}
    if referer:
        headers['Referer'] = referer
    try:
        import requests as _req
    except Exception:
        _req = None
    if _req is not None:
        try:
            resp = _req.get(url, headers=headers, timeout=timeout)
            code = getattr(resp, 'status_code', 0) or 0
            if code >= 400:
                raise ValueError('站点返回 HTTP %d' % code)
            raw = resp.content
            if isinstance(raw, str):
                raw = raw.encode('utf-8', 'replace')
        except ValueError:
            raise
        except Exception as e:
            raise ValueError('抓取失败：%s' % type(e).__name__)
    else:
        # 兜底：裸 urllib（仅 requests shim 不可用时）。
        req = urllib.request.Request(url, headers=headers)
        opener = urllib.request.build_opener()
        try:
            resp = opener.open(req, timeout=timeout)
            raw = resp.read()
        except urllib.error.HTTPError as e:
            raise ValueError('站点返回 HTTP %d' % e.code)
        except Exception as e:
            raise ValueError('抓取失败：%s' % type(e).__name__)
    for enc in ('utf-8', 'gbk', 'gb18030', 'gb2312', 'big5', 'latin-1'):
        try:
            return raw.decode(enc)
        except Exception:
            continue
    return raw.decode('utf-8', 'replace')


def _abs_url(href, base):
    """相对链接补全为绝对 URL。"""
    href = _str(href)
    if not href:
        return ''
    if re.match(r'^https?://', href, re.I):
        return href
    if href.startswith('//'):
        return 'https:' + href
    if not base:
        return href
    return urllib.parse.urljoin(base, href)


def _eval_attr_or_text(node, xpath_expr):
    """在元素上跑 XPath，返回字符串列表。

    lxml shim 的 /@attr 返回 raw strings（不是属性节点），必须处理 isinstance str。
    """
    if not isinstance(node, Tag):
        return []
    results = node.xpath(xpath_expr)
    if not results:
        return []
    out = []
    for r in results:
        if isinstance(r, str):
            out.append(r.strip())
        elif isinstance(r, Tag):
            out.append(r.get_text(strip=True))
        else:
            out.append(str(r).strip())
    return [x for x in out if x]


class LegacySpider:
    """老站源执行器，满足 TVBox searchContent/detailContent/playerContent 接口。

    调用方式：
      · 搜索列表：itemSelector = searchpic 的元素路径（不推导容器）
      · 多值字段：name/id/pic/remark 直接在 item 上取（extractFieldAll 语义）
      · 详情标题：按字段规则取，不硬取 h1
      · 选集分组：detaillist 选容器，detailjs/detailjsurl 多值字段按位配对
    """

    def __init__(self, entry, name='站源'):
        self._entry = entry or {}
        self.name = _str(entry.get('name')) or name
        self._root = _site_root(self._entry)
        self._ua = _str(entry.get('searchUA') or entry.get('playUA') or DEFAULT_UA)
        self._play_ua = _str(entry.get('playUA') or self._ua)

        # 搜索字段
        self._search_url_tpl = _search_template(entry.get('websearchurl'))
        # itemSelector = deriveItemSelector(pic/id/name)
        pic_raw = _str(entry.get('searchpic'))
        fields = {
            'name': _str(entry.get('searchname')),
            'id': _str(entry.get('searchid')),
            'pic': pic_raw,
            'remark': _str(entry.get('searchstarr')),
        }
        self._item_sel = _derive_item_selector(fields)
        # 多值字段：绝对 XPath → 相对 item 的 XPath
        self._name_xp = _rel_xpath(fields['name'], self._item_sel)
        self._id_xp = _rel_xpath(fields['id'], self._item_sel)
        self._pic_xp = _rel_xpath(fields['pic'], self._item_sel)
        self._remark_xp = _rel_xpath(fields['remark'], self._item_sel)

        # 详情/播放字段
        self._group_sel = _str(entry.get('detaillist'))
        # 相对 grp 容器的 XPath
        self._group_name = _rel_xpath(_str(entry.get('detailxl')), self._group_sel)
        self._ep_name_xp = _rel_xpath(_str(entry.get('detailjs')), self._group_sel)
        self._ep_url_xp = _rel_xpath(_str(entry.get('detailjsurl')), self._group_sel)
        # 详情标题字段（按 detail.title 取，不硬取 h1）
        self._detail_title_xp = _str(entry.get('detailtitle'))

    # ── 搜索 ──────────────────────────────────────────────
    def searchContent(self, keyword=''):
        kw = _str(keyword)
        if not kw:
            return {'list': []}
        url = self._search_url_tpl.replace('{keyword:url}', urllib.parse.quote(kw))
        html = _fetch_html(url, ua=self._ua, referer=self._root + '/' if self._root else None)
        doc = BeautifulSoup(html, 'html.parser')

        # itemSelector 直接选容器（不推导）
        item_sel = self._item_sel
        if not item_sel:
            return {'list': []}

        items = doc.xpath(item_sel) if isinstance(doc, Tag) else []
        if not items:
            for child in doc.contents:
                if isinstance(child, Tag):
                    items = child.xpath(item_sel)
                    break

        results = []
        for item in items:
            if not isinstance(item, Tag):
                continue
            # 多值字段直接在 item 上取
            name = self._first_text(item, self._name_xp)
            if not name:
                continue
            href = self._first_attr(item, self._id_xp)
            pic = self._first_attr(item, self._pic_xp)
            remark = self._first_text(item, self._remark_xp)
            results.append({
                'vod_id': _abs_url(href, self._root + '/' if self._root else ''),
                'vod_name': name,
                'vod_pic': _abs_url(pic, self._root + '/' if self._root else ''),
                'vod_remarks': remark,
            })
        return {'list': results}

    def _first_text(self, item, xpath_expr):
        vals = _eval_attr_or_text(item, xpath_expr)
        return vals[0] if vals else ''

    def _first_attr(self, item, xpath_expr, attr_name=None):
        """先试 XPath 直接取 /@attr；如果没有，再用 CSS 兜底取属性。"""
        vals = _eval_attr_or_text(item, xpath_expr)
        if vals:
            return vals[0]
        # 兜底：xpath_expr 是 //a/@href 这种，shim 已处理。但如果是 .//a 这种，
        # 我们就从元素上直接找 <a> 的 href。
        if not xpath_expr or not xpath_expr.startswith('.'):
            return ''
        # 尝试在 item 里找所有 a 标签，取第一个的 href
        anchors = item.find_all('a')
        for a in anchors:
            h = a.get('href')
            if h:
                return h
        return ''

    # ── 详情 ──────────────────────────────────────────────
    def detailContent(self, url=''):
        url = _str(url)
        if not url:
            return {'list': []}
        html = _fetch_html(url, ua=self._ua, referer=self._root + '/' if self._root else None)
        doc = BeautifulSoup(html, 'html.parser')

        # 详情标题按字段规则取（detailtitle），不硬取 h1
        title = ''
        if self._detail_title_xp:
            for child in doc.contents:
                if isinstance(child, Tag):
                    vals = _eval_attr_or_text(child, self._detail_title_xp)
                    if vals:
                        title = vals[0]
                    break
        # 兜底：取第一个 h1
        if not title:
            for child in doc.contents:
                if isinstance(child, Tag):
                    h1s = child.xpath('//h1//text()')
                    if h1s:
                        title = h1s[0].strip()
                    break

        # 播放线路分组
        group_sel = self._group_sel
        if not group_sel:
            return {'list': [{'vod_id': url, 'vod_name': title, 'vod_play_from': '', 'vod_play_url': ''}]}

        groups = doc.xpath(group_sel) if isinstance(doc, Tag) else []
        if not groups:
            for child in doc.contents:
                if isinstance(child, Tag):
                    groups = child.xpath(group_sel)
                    break

        play_froms = []
        play_urls = []
        for gi, grp in enumerate(groups):
            if not isinstance(grp, Tag):
                continue
            # 线路名
            gname = ''
            if self._group_name:
                gvals = _eval_attr_or_text(grp, self._group_name)
                if gvals:
                    gname = gvals[0]
            if not gname:
                gname = '线路' + str(gi + 1)

            # 每集：多值字段直接在 grp 容器上取
            eps = []
            if self._ep_name_xp:
                names = _eval_attr_or_text(grp, self._ep_name_xp)
            else:
                names = []
            if self._ep_url_xp:
                hrefs = _eval_attr_or_text(grp, self._ep_url_xp)
            else:
                hrefs = []
            # 兜底：如果 XPath 没取到，找 grp 下所有 <a>
            if not names or not hrefs:
                anchors = grp.find_all('a')
                names = [a.get_text(strip=True) for a in anchors if a.get_text(strip=True)]
                hrefs = [a.get('href', '') for a in anchors if a.get('href')]

            for ei in range(max(len(names), len(hrefs))):
                en = names[ei] if ei < len(names) else ('第' + str(ei + 1) + '集')
                eu = hrefs[ei] if ei < len(hrefs) else ''
                eu = _abs_url(eu, url)
                eps.append(en + '$' + eu)

            play_froms.append(gname)
            play_urls.append('#'.join(eps))

        return {
            'list': [{
                'vod_id': url,
                'vod_name': title,
                'vod_pic': '',
                'vod_remarks': '',
                'vod_play_from': '$$$'.join(play_froms),
                'vod_play_url': '$$$'.join(play_urls),
            }]
        }

    # ── 播放 ──────────────────────────────────────────────
    def playerContent(self, flag='', url=''):
        url = _str(url)
        if not url:
            return {'url': '', 'header': {}}
        # 站源的播放地址就是详情页提取的 href（已是绝对 URL），直接返回
        headers = {'User-Agent': self._play_ua}
        if self._root:
            headers['Referer'] = self._root + '/'
        return {'url': url, 'header': headers}