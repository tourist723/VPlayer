# -*- coding: utf-8 -*-
"""内置示例源：完全离线，只演示 TVBox 源需要实现的五个方法。

为什么仓库里只留这个源：
  真实站点源的正文里带着站点域名与接口参数，随仓库公开会牵涉第三方站点的使用条款和
  内容授权。所以内置源只保留一个不指向任何真实站点的示例，真实源由使用者自己导入 ——
  导入的源只落在本机 Documents/VideoHub-Demo/sources，既不会进仓库，也不会随覆盖安装丢失。

要接自己的源：源库点「导入源」展开抽屉，选导入源文件或导入链接。
"""
from base.spider import Spider as Base

# 公开的 HLS 测试流（Big Buck Bunny，Mux 官方示例），仅用于验证播放链路。
TEST_HLS = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
HEAD = {'User-Agent': 'Mozilla/5.0'}

# 首页/搜索/详情共用一份内置数据，字段口径按 TVBox：vod_id / vod_name / vod_pic / vod_remarks。
CATEGORIES = [
    {'type_id': 'demo-movie', 'type_name': '示例电影'},
    {'type_id': 'demo-series', 'type_name': '示例剧集'},
    {'type_id': 'demo-anime', 'type_name': '示例动画'},
]

SHOWS = [
    {'vod_id': 'demo-1', 'vod_name': '示例影片 A', 'vod_pic': '', 'vod_remarks': '演示 6 集',
     'type_id': 'demo-movie', 'eps': 6},
    {'vod_id': 'demo-2', 'vod_name': '示例影片 B', 'vod_pic': '', 'vod_remarks': '演示 4 集',
     'type_id': 'demo-movie', 'eps': 4},
    {'vod_id': 'demo-3', 'vod_name': '示例剧集 C', 'vod_pic': '', 'vod_remarks': '演示 8 集',
     'type_id': 'demo-series', 'eps': 8},
    {'vod_id': 'demo-4', 'vod_name': '示例动画 D', 'vod_pic': '', 'vod_remarks': '演示 3 集',
     'type_id': 'demo-anime', 'eps': 3},
]


def _card(s):
    """列表卡片：只留列表需要的字段，详情字段不放进来。"""
    return {'vod_id': s['vod_id'], 'vod_name': s['vod_name'],
            'vod_pic': s['vod_pic'], 'vod_remarks': s['vod_remarks']}


def _play_url(s):
    """选集串按 TVBox 口径：`第N集$地址`，多线路用 $$$ 分隔（这里只给一条线路）。"""
    return '#'.join('第%d集$%s' % (i + 1, TEST_HLS) for i in range(s['eps']))


class Spider(Base):
    def getName(self):
        return '示例源（离线）'

    def homeContent(self, filter=False):
        return {'class': CATEGORIES, 'list': [_card(s) for s in SHOWS]}

    def homeVideoContent(self):
        return {'list': [_card(s) for s in SHOWS]}

    def categoryContent(self, tid, pg='1', filter=False, extend=None):
        # 单页装下全部数据：示例源不做真实翻页，返回 pagecount=1 让界面停止翻页。
        rows = [_card(s) for s in SHOWS if s['type_id'] == tid]
        if not rows:
            rows = [_card(s) for s in SHOWS]
        return {'list': rows, 'page': 1, 'pagecount': 1, 'limit': len(rows), 'total': len(rows)}

    def searchContent(self, key, quick=False, pg='1'):
        k = (key or '').strip().lower()
        rows = [_card(s) for s in SHOWS if not k or k in s['vod_name'].lower()]
        return {'list': rows, 'page': 1, 'pagecount': 1}

    def detailContent(self, ids):
        vid = str(ids[0])
        s = next((x for x in SHOWS if x['vod_id'] == vid), None)
        if not s:
            raise ValueError('示例源没有这个 ID（演示数据只有 demo-1…demo-4）')
        return {'list': [{
            'vod_id': s['vod_id'],
            'vod_name': s['vod_name'],
            'vod_pic': s['vod_pic'],
            'vod_content': '这是内置示例源的演示数据，不联网、不指向任何真实站点。'
                           '播放地址是公开的 HLS 测试流，可用来确认播放链路是否正常。',
            'vod_remarks': s['vod_remarks'],
            'vod_play_from': '示例线路',
            'vod_play_url': _play_url(s),
        }]}

    def playerContent(self, flag, id, vipFlags=None):
        # parse=0 表示直接给播放器地址；示例源不解析、不代理。
        return {'parse': 0, 'url': TEST_HLS, 'header': HEAD}
