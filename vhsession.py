"""跨操作会话缓存 + .py 源加载。

runtime.py 每次调用都会重新执行，但嵌入式 Python 共享 sys.modules，
所以把 Spider 实例挂在模块级缓存里，下一次调用直接复用，保住 cookie/token/缓存。
若宿主其实换了进程（缓存为空），这里会自然降级为重建实例。
"""
import importlib.util
import os
import sys
import re
import html
import threading
import types
import unicodedata

_cache = {}
_load_lock = threading.Lock()

# 缓存上限。全源搜索每批几十个源、几百个源分十几批，而 _cache 里存的是
# 整个源模块 + Spider 实例，没有上限就会一路涨到几百份：iOS 上表现为
# 「前几批还行，后面越来越慢，最后整批一个结果都出不来」。
# 96 大于两批的量（批内复用照常命中），超出按插入顺序丢最旧的 —— 批与批之间
# 源本来就不重叠，丢掉对命中率几乎没有影响，重的只是内存。
_CACHE_MAX = 96

# 本项目的根目录：base/ 就该从这里加载。之前每个源都 _drop_base() 一次，
# 几百个源等于把 base/spider.py（500 多行 + 依赖）重新 exec 几百遍 ——
# 全源搜索里这是纯浪费。现在只在不同项目根之间切换时才清。
_ROOT = os.path.dirname(os.path.abspath(__file__))

# TVBox 内容方法名（鸭子类型判定用）。
_CONTENT_METHODS = ('homeContent', 'categoryContent', 'searchContent',
                    'detailContent', 'playerContent')


def _base_root():
    """已加载的 base 包来自哪个项目根（没加载返回空串）。"""
    mod = sys.modules.get('base')
    f = getattr(mod, '__file__', None) if mod is not None else None
    return os.path.dirname(os.path.dirname(f)) if f else ''


def _drop_base():
    # 上一次可能加载过别的项目根目录下的 base，先清掉，避免串包。
    for key in list(sys.modules):
        if key == 'base' or key.startswith('base.'):
            del sys.modules[key]


def _spider_class_of(module):
    """在模块中查找 TVBox Spider 类。

    识别策略（按优先级）：
    1. 类名恰好叫 Spider 的（最常见，直接返回）；
    2. 继承 base.spider.Spider 的类（BaseSpider 子类），名为 Spider 优先；
    3. 鸭子类型：扫描所有类，取实现内容方法最多者。

    覆盖源中常见的基类命名：Spider / BaseSpider / SpiderBase / _BaseSpider。
    """
    # 1. 类名恰好叫 Spider（不管继承谁，最常见）。
    obj = vars(module).get('Spider')
    if isinstance(obj, type):
        return obj
    # 2. 继承 base.spider.Spider 的类。
    base_cls = None
    for name, o in vars(module).items():
        if not isinstance(o, type):
            continue
        # 检查是否继承了 base.spider.Spider（通过 __mro__ 名字匹配）。
        for cls in o.__mro__:
            mod = getattr(cls, '__module__', '')
            if mod == 'base.spider' and cls.__name__ == 'Spider':
                if name == 'Spider':
                    return o
                base_cls = base_cls or o
                break
    if base_cls:
        return base_cls
    # 3. 鸭子类型：实现内容方法最多的类。
    best_cls, best_count = None, 0
    for name, o in vars(module).items():
        if not isinstance(o, type) or name.startswith('_'):
            continue
        count = sum(1 for m in _CONTENT_METHODS if callable(getattr(o, m, None)))
        if count > best_count:
            best_cls, best_count = o, count
    if best_cls and best_count > 0:
        return best_cls
    return None


def _decode_source(raw):
    """按常见编码解码源文件（订阅导入写出来的不一定都是 UTF-8）。"""
    for enc in ('utf-8-sig', 'utf-8', 'gbk', 'latin-1'):
        # 进程一启动就装上：批量搜索里任何一个线程触发编译，都在保护范围内。
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode('utf-8', 'replace')


# 零宽字符：BOM(U+FEFF)、零宽空格/连接符(U+200B..U+200D)、词连接符(U+2060)。
# 编辑器或网页复制会把它们塞进代码中间，Python 直接 SyntaxError：
# 真机上有个源每批都失败，报 invalid character '\ufeff' —— 文件开头的 BOM
# 有 utf-8-sig 兜着，夹在中间的没人管。U+FFFD 是解码失败留下的替换字符，同理。
_ZERO_WIDTH_RE = re.compile('[\ufeff\u200b\u200c\u200d\u2060]')
# 按 Unicode 类别兜底：Cf(格式符，含软连字符 U+00AD、U+180E、双向控制符)、
# Cc(控制符)、Cs/Co/Cn(私用/未分配)、Zl/Zp(行/段分隔符) 在 Python 源码里
# 一律非法。白名单式正则永远漏字符（早先就漏了真机那个），类别表不会。
_INVISIBLE_CATS = frozenset(('Cf', 'Cc', 'Cs', 'Co', 'Cn', 'Zl', 'Zp'))
_SANITIZED = []   # 本进程里编译前清洗过的源文件名（诊断页用）


def sanitized_sources():
    """本进程清洗过的源（用于诊断日志：让用户知道那个「一直失败」的源修好了）。"""
    return list(_SANITIZED)


def _scrub_invisible(text):
    """剔除不可见字符（保留 \\n \\t 与普通空格）。"""
    out = []
    for ch in text:
        if ch in '\n\t ':
            out.append(ch)
            continue
        try:
            if unicodedata.category(ch) in _INVISIBLE_CATS:
                continue
        except Exception:
            pass
        out.append(ch)
    return ''.join(out)


def _normalize_spaces(text):
    """把非 ASCII 空白（NBSP、全角空格等）统一成普通空格，换行/制表符保留。"""
    out = []
    for ch in text:
        if ch in '\n\t ':
            out.append(ch)
            continue
        out.append(' ' if ch.isspace() else ch)
    return ''.join(out)


def _nfkc(text):
    """全角标点/字母/数字归一：'：'(U+FF1A) → ':'，'（' → '('。

    真机那个源报的是 invalid character '：' (U+FF1A) —— 全角冒号是标点(Po)，
    不是不可见字符，按类别剔不掉。NFKC 把它换成 ASCII 冒号，源就能编译。
    放在最后一轮：它会改动字符串里的全角字符，只在前几轮都失败后才试。
    """
    return unicodedata.normalize('NFKC', text)


def _sanitize_rounds(text):
    """依次给出「越来越狠」的清洗结果；只在编译失败后才用。

    正常的源一个字都不碰（调用点在 except 里），所以宁可多给几轮：
    真机上那个源每批都挂，从零宽字符一路报到全角冒号。
    """
    seen = [text]
    for make in (
        lambda t: _ZERO_WIDTH_RE.sub('', t).replace('\ufffd', ''),
        _scrub_invisible,
        lambda t: _normalize_spaces(_scrub_invisible(t)),
        _nfkc,
        lambda t: _normalize_spaces(_nfkc(_scrub_invisible(t))),
    ):
        try:
            cand = make(text)
        except Exception:
            continue
        if cand not in seen:
            seen.append(cand)
            yield cand


def _compile_source(text, filename):
    """编译源码文本；失败时按顺序尝试几种清洗，任一轮成功即用。

    只在第一次编译失败后才清洗：正常的源仍按原文逐字执行，不做任何改写
    （零宽字符可能出现在字符串里，无条件剔除会悄悄改掉源的行为）。
    全部轮次都失败时抛**最初那个**错误，报错位置仍指向原文。
    """
    try:
        return compile(text, filename, 'exec')
    except SyntaxError as first:
        for cand in _sanitize_rounds(text):
            try:
                code = compile(cand, filename, 'exec')
            except SyntaxError:
                continue
            try:
                _SANITIZED.append(os.path.basename(str(filename)))
            except Exception:
                pass
            return code
        raise first


# 编译关口的兜底钩子：真机上那个「每批都挂在同一个文件」的源，报的
# SyntaxError 里文件名是**纯文件名**（不是我们传的全路径），说明那次 compile
# 不是 _exec_source_file 发起的 —— 可能是源自己在加载同目录的兄弟文件。
# 与其猜是谁编译的，不如把 builtins.compile 包一层：任何 str 源码编译失败，
# 都按同一套清洗再试一次。只影响「本来就会抛 SyntaxError」的编译，正常代码零变化。
def install_compile_guard():
    import builtins
    if getattr(builtins, '_vh_guard', False):
        return
    orig = builtins.compile

    def patched(source, filename='<string>', mode='exec', flags=0, dont_inherit=False, optimize=-1):
        try:
            return orig(source, filename, mode, flags, dont_inherit, optimize)
        except SyntaxError as first:
            # importlib 的 SourceLoader.source_to_code 传进来的是 **bytes**，
            # 而这里原来只认 str：于是「源自己用 importlib 加载兄弟文件」那条路
            # 完全没被保护，真机上那个全角冒号的源就是这么每批都挂的。
            text = source
            if isinstance(text, (bytes, bytearray)):
                for enc in ('utf-8-sig', 'utf-8', 'gbk', 'latin-1'):
                    try:
                        text = bytes(text).decode(enc)
                        break
                    except UnicodeDecodeError:
                        continue
            if not isinstance(text, str):
                raise
            for cand in _sanitize_rounds(text):
                try:
                    code = orig(cand, filename, mode, flags, dont_inherit, optimize)
                except SyntaxError:
                    continue
                try:
                    ln = getattr(first, 'lineno', 0) or 0
                    _SANITIZED.append(os.path.basename(str(filename)) + ('@%d' % ln if ln else ''))
                except Exception:
                    pass
                return code
            raise first

    builtins.compile = patched
    builtins._vh_guard = True


# 进程一启动就装上：批量搜索里任何一个线程触发编译，都在保护范围内。
try:
    install_compile_guard()
except Exception:
    pass


def _load_module_from_code(code_text, mod_name, filename=None):
    """从源码文本加载模块（BOM/零宽字符容错）。"""
    text = code_text
    if isinstance(text, bytes):
        text = _decode_source(text)
    text = text.lstrip('\ufeff').strip()
    module = types.ModuleType(mod_name)
    if filename:
        module.__file__ = filename
    exec(_compile_source(text, filename or mod_name), module.__dict__)
    return module


def _exec_source_file(path):
    """按文件加载源模块：解码 → 编译（容错）→ exec。

    以前直接用 importlib 的 spec.loader.exec_module，它会自己读文件、只认文件
    开头的 BOM，中间夹一个 U+FEFF 就整源报废。这里自己读，走同一套容错。
    """
    with open(path, 'rb') as f:
        text = _decode_source(f.read())
    module = types.ModuleType('vh_source')
    module.__file__ = path
    exec(_compile_source(text, path), module.__dict__)
    return module



def _base_url_of(inst):
    """源自报的站点根。

    spider 的 detail/player 可能返回相对地址（如 /play/xxx.html），
    需要拼成绝对地址。依次尝试常见属性名；部分源把这些名字定义成
    property 且内部会抛错，所以逐个 try。值统一剥掉尾斜杠。
    """
    for name in ('host', 'siteUrl', 'webSite', 'apiURL', 'site'):
        try:
            v = getattr(inst, name, None)
            if callable(v):
                try:
                    v = v()
                except Exception:
                    continue
            if isinstance(v, str) and v.strip():
                return v.strip().rstrip('/')
        except Exception:
            continue
    return ''


def init_spider(spider, extend=''):
    """初始化源实例：init(extend) 为主，setExtendInfo 为辅。

    插件生态里 ext（站点配置串）有两种注入写法：覆盖 init(extend)，
    或只覆盖 setExtendInfo(extend) 等宿主调用。只调 init 会让后者
    拿不到配置（表现为分类空白/接口参数缺失），所以两个都送：
    先 init，再在子类确实覆盖了 setExtendInfo 时补调一次。
    init 的抛错口径与原加载路径一致（TypeError 时退到无参 init，
    其余异常照常上抛）；setExtendInfo 补调失败不阻断加载。
    """
    if hasattr(spider, 'init'):
        try:
            spider.init(extend)
        except TypeError:
            spider.init()
    setter = getattr(spider, 'setExtendInfo', None)
    if callable(setter):
        # 基类自带的 setExtendInfo 与 init 同值，无需重复调；
        # 只有子类覆盖过的才补调（按 __func__ 是否为基类实现判断）。
        try:
            from base.spider import Spider as _BaseSpider
            overridden = getattr(setter, '__func__', setter) is not _BaseSpider.setExtendInfo
        except Exception:
            overridden = True
        if overridden:
            try:
                setter(extend)
            except Exception:
                pass
    return spider


def get_spider(path, extend=''):
    """返回 (spider, reused)。源文件 mtime 变化时会重建。

    对源文件的几处容错：
    - BOM/零宽字符容错
    - 按内容方法找 Spider 类（不只是 module.Spider）
    - base_url 回退（相对地址拼绝对）
    """
    mtime = os.path.getmtime(path)
    entry = _cache.get(path)
    if entry and entry['mtime'] == mtime:
        return entry['spider'], True
    # 批量搜索是 20+ 线程同时进来：并发 exec 同一个源模块、并且同时改 sys.modules
    # 里的 base 包，会出现「import 到一半被别的线程删掉」的诡异错误。
    # 这里串行化加载（模块 exec 本身很快，真正的耗时在网络阶段）。
    with _load_lock:
        entry = _cache.get(path)   # 等锁期间可能已被别的线程加载好
        if entry and entry['mtime'] == mtime:
            return entry['spider'], True
        if _base_root() != _ROOT:
            _drop_base()
        module = _exec_source_file(path)
        # 不只是 module.Spider：按内容方法找 Spider 类。
        spider_cls = _spider_class_of(module)
        if spider_cls is None:
            raise ValueError('源文件里没找到 Spider 类（也没有实现任何内容方法的类）')
        spider = spider_cls()
        init_spider(spider, extend)
        # 挂 base_url 供 playerContent 相对地址拼绝对用。
        spider._vh_base_url = _base_url_of(spider)
        _cache[path] = {'mtime': mtime, 'spider': spider, 'module': module}
        if len(_cache) > _CACHE_MAX:
            for _k in list(_cache.keys())[:len(_cache) - _CACHE_MAX]:
                _cache.pop(_k, None)
        return spider, False
