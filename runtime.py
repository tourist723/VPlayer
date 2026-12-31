import os,sys,json,re,contextlib,io,importlib.util,concurrent.futures,threading,time,zlib
import urllib.request,urllib.parse,urllib.error,ssl
ROOT=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,ROOT)
# 本次请求的 nonce：Shell 子进程把它原样带回，前端据此确认「拿回来的确实是这批的结果」。
# 覆盖安装后反复出现的「返回字段 checked,bad,roots / text」就是子进程读到了上一次
# 调用留在环境变量里的 payload —— 传参改走 --req= 文件后，这个字段用来兜底校验。
_REQ_NONCE=''
# 第三方源普遍 import requests/urllib3/bs4 等；iOS 嵌入式 Python 没有这些包，
# 先把 shims/ 放到 sys.path 最前，必须在加载源文件之前生效。
SHIMS=os.path.join(ROOT,'shims')
if os.path.isdir(SHIMS) and SHIMS not in sys.path:
    sys.path.insert(0,SHIMS)
                # 只在源真正重写了 homeVideoContent 时才回退：基类实现会转发回
                # homeContent，白拉一次网络请求（也会让有状态源重复计数）。
try:
    import vhsession
except Exception:
    # 手机上漏传 vhsession.py 时也能跑，只是没有跨调用缓存。
    vhsession=None

# ---- 结果序列化的兜底 ------------------------------------------------------
# 源把异常对象/Response 直接塞进返回值时，一次 json.dumps 失败就会让**整批**
# 源的结果全部丢掉。真机日志里就有一条：
#   48× Error: 源执行出错：TypeError: Object of type SSLError is not JSON serializable
# ——一个源返回里带了个 SSLError 实例，整批源一起被判失败。
# 这里给 dumps 一个兜底：认不出的对象一律转成字符串，宁可丢一个字段，
# 也不能丢整批结果。
def _json_default(o):
                    # 打印最近一次响应体，帮助诊断站点是否返回了空列表/反爬页面。
    try:
        return str(o)
    except Exception:
        return '<unserializable %s>'%type(o).__name__


def _dump(obj):
    return json.dumps(obj,ensure_ascii=False,default=_json_default)

# ============ 调用适配（按签名截断参数 / 结果归一） ============
# 部分源的方法签名比 TVBox 约定窄
# （实测有的源 def homeContent(self) 不收 filter），无条件透传 → TypeError 整个源不可用。
# 按签名可接受的位置参数个数截断（有 *args/**kwargs 的不动）。
def _invoke_adapt(fn,args):
    """按函数签名截断参数，避免 TypeError。"""
    # 从 request 提取 host 查缓存
    try:
        import inspect
        sig=inspect.signature(fn)
        params=list(sig.parameters.values())
        has_varargs=any(p.kind==p.VAR_POSITIONAL for p in params)
        has_kwargs=any(p.kind==p.VAR_KEYWORD for p in params)
        if has_varargs or has_kwargs:
            return fn(*args)  # 接受任意参数，直接调
        # 只收位置参数 + 默认参数，截断到能接受的数量。
        max_pos=len([p for p in params if p.kind in (p.POSITIONAL_ONLY,p.POSITIONAL_OR_KEYWORD)])
        # self 不算（方法已绑定）。
        if params and params[0].name=='self':
            max_pos-=1
        # 窄签名不只是少收参数，参数含义也可能错位：插件生态里 searchContent
        # 有 (key, pg) 两参形态（宿主传 [key, quick, pg]，直接截断会把
        # quick=False 当页码），categoryContent 有 (tid, pg, extend) 三参
        # 形态（截断会把 filter 当 extend）。按参数名对位重排后再截断。
        names=[p.name for p in params if p.kind in (p.POSITIONAL_ONLY,p.POSITIONAL_OR_KEYWORD)]
        if names and names[0]=='self':names=names[1:]
        if len(args)==3 and len(names)==2 and names[1] in ('pg','page','p'):
            args=[args[0],args[2]]
        elif len(args)==3 and len(names)==3 and names[1] in ('pg','page','p') and names[2]=='quick':
            args=[args[0],args[2],args[1]]
        elif len(args)==4 and len(names)==3 and names[2] in ('extend','ext','filter_extend'):
            args=[args[0],args[1],args[3]]
        if len(args)>max_pos:
            args=args[:max_pos]
        # 无法解析签名（内置函数等），直接调。
        return fn(*args)
    except (ValueError,TypeError):
        # 无法解析签名（内置函数等），直接调。
        return fn(*args)

def _coerce_dict(res):
    """把源返回值规整为 dict：str 先试 JSON 解析；其它类型按空处理。"""
    if isinstance(res,dict):
        return res
    if isinstance(res,str):
        try:
            parsed=json.loads(res)
            if isinstance(parsed,dict):return parsed
        except Exception:
            # 并发路径不认的源（自定义 Spider 继承方式、模块级特殊写法等）
            # 退回原路径，由它抛同样的错，错误文案保持原样。
            pass
    return {}

def _normalize_list(items):
    """归一化列表：确保是 list，空则返回 []。"""
    if not items:return []
    if isinstance(items,list):return items
    return [items] if isinstance(items,dict) else []

def _normalize_detail(data):
    """把各引擎的详情返回值统一成 TVBox 口径 {'list':[详情]}。

    · 苹果CMS 与 .py 源本来就是 {'list':[...]} → 原样返回；
    · website_v2 引擎（老站源映射而来）返回的是「扁平详情对象」
      （vod_id/vod_name/episodes…），必须在这里包一层 list；
    · 少数源直接返回 list 或单个详情对象，一并归一。

    早先只补了 vod_play_from/vod_play_url 没包 list，前端
    data.list[0] 恒为 undefined —— 全源搜索点进详情就报「详情为空」，
    而 Python 侧明明已经解析出标题和几十集。
    返回 (归一后的 dict, 诊断信息)。
    """
    if isinstance(data,list):
        items=[x for x in data if isinstance(x,dict)]
        return {'list':items},('' if items else '详情返回了空列表')
    if not isinstance(data,dict):
        return {'list':[]},'详情返回类型异常：'+(type(data).__name__ if data is not None else 'None')
    lst=data.get('list')
    if isinstance(lst,list):
        return data,''
    if isinstance(lst,dict):
        out=dict(data);out['list']=[lst];return out,''
    # 扁平详情：认得出是详情才包（影片名 / 非空选集 / 播放地址任一）。
    has_ep=isinstance(data.get('episodes'),list) and len(data['episodes'])>0
    if _txt(data.get('vod_name')) or has_ep or _txt(data.get('vod_play_url')):
        return {'list':[data]},''
    return {'list':[]},'详情解析为空：HTTP 已返回，但标题与选集选择器都没命中（站点结构可能已变）'

# ============ 代理策略（三态简化实现） ============
# 三态（auto / direct / proxy）：
#   auto   先直连，超时/403/5xx 时换代理重试（国内站快，被墙站自动走代理）
#   direct 只直连
#   proxy  只走代理
# 默认 auto：没配代理地址时等价于 direct，配了才换腿。
_PROXY_CONFIG={'url':'','mode':'auto','per_source':{}}

def _apply_proxy_config(http_cfg):
    """从 payload 的 http 配置里读取代理设置。"""
    if not isinstance(http_cfg,dict):return
    mode=str(http_cfg.get('proxyMode') or 'auto').lower()
    if mode not in ('auto','direct','proxy'):mode='auto'
    _PROXY_CONFIG['mode']=mode
    _PROXY_CONFIG['url']=str(http_cfg.get('proxyUrl') or '').strip()
    per=http_cfg.get('proxyPerSource')
    if isinstance(per,dict):_PROXY_CONFIG['per_source']=per
    pp=str(http_cfg.get('policyPath') or '').strip()
    if pp:
        try:
            import _netcore
            _netcore.set_policy_path(pp)
        except Exception:
            pass

def _effective_mode(sid=''):
    """某个源最终用哪种代理策略：按源覆盖 > 全局。"""
    if sid:
        v=_PROXY_CONFIG['per_source'].get(sid)
        if v is True:return 'proxy'
        if v is False:return 'direct'
        if isinstance(v,str) and v in ('auto','direct','proxy'):return v
    return _PROXY_CONFIG['mode']

def _push_proxy_to_shims(sid=''):
    """把代理设置推给 shims/_netcore，让 requests/urllib 的 .py 源统一生效。"""
    try:
        import _netcore
        _netcore.set_global_proxy(_PROXY_CONFIG['url'],_effective_mode(sid))
    except Exception:
        pass


def _build_opener(proxy_url=None):
    """按指定出口构建 opener。proxy_url=None 表示强制直连。"""
    handlers=[]
    if proxy_url:
        handlers.append(urllib.request.ProxyHandler({'http':proxy_url,'https':proxy_url}))
    else:
        handlers.append(urllib.request.ProxyHandler({}))  # 强制不使用环境代理
    # iOS 嵌入式 Python 的 SSL 可能证书不全，放宽验证。
    ctx=ssl.create_default_context()
    ctx.check_hostname=False
    ctx.verify_mode=ssl.CERT_NONE
    handlers.append(urllib.request.HTTPSHandler(context=ctx))
    return urllib.request.build_opener(*handlers)
def load_direct(path,extend):
    spec=importlib.util.spec_from_file_location('vh_source',path)
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    spider=module.Spider()
    # 与 vhsession 同口径：init(extend) + 子类覆盖的 setExtendInfo 补调。
    if vhsession is not None:
        vhsession.init_spider(spider,extend)
    elif hasattr(spider,'init'):
        spider.init(extend)
    return spider,False

# 允许加载源的目录白名单。默认只有项目 sources/；前端会把「持久源目录」
# （App 级 Documents/VPlayer/sources）通过 payload.allowDirs 传进来 ——
# 覆盖安装后源文件搬家了，但这里若不认新目录，就会把所有源都拒掉，
# 用户看到的是「源库显示上百个源，一搜全部失败」。
_EXTRA_SRC_ROOTS=[]

def _set_extra_roots(roots):
    global _EXTRA_SRC_ROOTS
    _EXTRA_SRC_ROOTS=[os.path.realpath(str(r)) for r in (roots or []) if r]

def _src_allowed(path):
    """路径是否落在允许的源目录内（逐层比较，避免 ../ 穿越）。"""
    p=os.path.realpath(path)
    roots=[os.path.realpath(os.path.join(ROOT,'sources'))]+list(_EXTRA_SRC_ROOTS)
    for root in roots:
        try:
            rel=os.path.normcase(os.path.relpath(p,root))
        except ValueError:
            # Windows 跨盘符 relpath 会抛错；iOS 是同挂载点，这里只是让本地测试能跑。
            continue
        if not rel.startswith('..') and not os.path.isabs(rel):
            return True
    return False

def load_spider_for(path,http=None,extend=''):
    """按路径加载任意源（.py/.json），供单源与批量搜索共用。"""
    http=http or {}
    path=os.path.realpath(path)
    if not _src_allowed(path) or not path.endswith(('.py','.json')):
        raise ValueError('源文件不在允许的源目录（.py 或 .json）：'+path)
    if path.endswith('.json'):
        with open(path,'r',encoding='utf-8') as f:cfg=json.load(f)
                # website_v2 规则（老站源由 cms.ts 映射成此形态）
                # → 声明式引擎执行。
        if isinstance(cfg,dict) and (cfg.get('schema')=='any.website-source/v2' or cfg.get('type') in ('website_v2','generic_web')):
            import v2_source
            return v2_source.V2Source(cfg,os.path.splitext(os.path.basename(path))[0]),False
        if isinstance(cfg,dict) and cfg.get('zhanyuan') and isinstance(cfg['zhanyuan'],dict):
            import legacy_exec
            return legacy_exec.LegacySpider(cfg['zhanyuan'],name=os.path.splitext(os.path.basename(path))[0]),False
        fallback=os.path.splitext(os.path.basename(path))[0]
        metas=_expand_metas(cfg,fallback)
        if not metas:raise ValueError('未解析出可用源')
        return _CmsSpider(metas[0],cfg),False
    if vhsession is not None:
        spider,reused=vhsession.get_spider(path,extend or '')
    else:
        spider,reused=load_direct(path,extend or '')
    return spider,reused

# ---- 批量搜索的并发加载路径 ------------------------------------------------
# 真机日志把「整批通 0」钉在了加载阶段：
#   超时构成（共 487 个）：search 3 / load 371 / 未开始 113
# 也就是说 76% 的失败源根本没走到搜索请求。原因不在网络、不在算法，而在
# vhsession.get_spider 里那把全局 _load_lock —— 它把一批源的加载彻底
# 串行化了：单个源加载 p50 1.6s、最慢 15.5s（订阅源的模块级就要联网），
# 累加就是日志里的「加载合计 141.36s」，而整批预算只有 16–28s，
# 队尾三十多个源还没轮上就被判「单源预算 12s 内未返回」。
# 那把锁原本是防「并发 exec 时改 sys.modules 里的 base 包」，而这件事只在
# base 包需要重挂（_base_root()!=_ROOT）时才发生。所以这里：
#   1) 先把 base 包引好（此后 _drop_base() 的前置条件不成立，没有那个竞争了）；
#   2) 各线程独立 exec 自己的源，不再排队 —— spider.init() 的网络等待这才真重叠；
#   3) 任何一步出岔子都退回 vhsession.get_spider（原路径，带锁带缓存），
#      错误文案与行为与串行路径完全一致。
# vhsession.py 一个字节都不改；批大小 48、并发 48、预算、判重也都不动。
_FAST_LOCK=threading.Lock()
_FAST_READY=[0]        # 0=未试 1=可用 -1=不可用（整批退回串行）
_FAST_CACHE={}
_FAST_CACHE_MAX=96
_FAST_HITS=[0]         # 本批走并发加载的源数：写进批次统计，日志里可核对


def _fast_load_ready():
    if _FAST_READY[0]:
        return _FAST_READY[0]==1
    with _FAST_LOCK:
        if _FAST_READY[0]:
            return _FAST_READY[0]==1
        try:
            # base 包一次引好：之后 vhsession.get_spider 里的 _drop_base() 不会被
            # 触发，并发 exec 就没有「别的线程把 base 删掉」这个竞争。
            import base.spider  # noqa: F401
            if vhsession is not None and vhsession._base_root()!=vhsession._ROOT:
                vhsession._drop_base()
                import base.spider  # noqa: F401
            _FAST_READY[0]=1
        except Exception:
            _FAST_READY[0]=-1
        return _FAST_READY[0]==1


def _load_spider_parallel(path):
    """与 get_spider 同流程，但不持全局加载锁（批量搜索专用，只用于 .py 源）。"""
    v=vhsession
    mtime=os.path.getmtime(path)
    hit=_FAST_CACHE.get(path)
    if hit and hit[0]==mtime:
        return hit[1],True
    module=v._exec_source_file(path)
    cls=v._spider_class_of(module)
    if cls is None:
        raise ValueError('源文件里没找到 Spider 类（也没有实现任何内容方法的类）')
    spider=cls()
    v.init_spider(spider,'')
    spider._vh_base_url=v._base_url_of(spider)
    if len(_FAST_CACHE)>=_FAST_CACHE_MAX:
        try:
            _FAST_CACHE.pop(next(iter(_FAST_CACHE)))
        except Exception:
            pass
    _FAST_CACHE[path]=(mtime,spider)
    return spider,False


def _load_spider_any(path,http=None):
    """批量搜索用的加载：先走并发路径，不认的源退回原来那把锁。"""
    if vhsession is not None and str(path).endswith('.py') and _fast_load_ready():
        try:
            spider,reused=_load_spider_parallel(path)
            _FAST_HITS[0]+=1
            return spider,reused
        except Exception:
            # 并发路径不认的源（自定义 Spider 继承方式、模块级特殊写法等）
            # 退回原路径，由它抛同样的错，错误文案保持原样。
            pass
    return load_spider_for(path,http)

# 全源搜索的单源预算（秒）。到点即判失败：
# 到点即判失败，绝不让一个死站点拖住整批。这里用同样的口径——只是用守护线程
# 实现，因为 Python 线程没法被强杀，预算用完就把没回来的源直接记成超时，
# 进程照常输出结果退出（守护线程随进程结束）。
_SEARCH_SOURCE_BUDGET=8.0

# 流式回传：每搜完一个源就往 .vh_live_*.jsonl 追加一行，前端在 await 期间轮询增量。
# 这样「首屏出结果」不再等整批 48 源跑完，而是等最前面几个源跑完。
# 写入用全局锁：多个 worker 同时 open(append) + write，靠 O_APPEND 保证字节不交错，
# 但 JSON 行可能超过一次 write 的原子窗口，加锁最省心（每行一次，成本可忽略）。
_LIVE_LOCK=threading.Lock()

def _live_emit(live,i,item):
    """把一个源的结果追加到流式文件；任何异常都不打扰搜索本身。"""
    if not live:
        return
    try:
        rec=_dump({'i':i,'r':item})
    except Exception:
        return
    try:
        with _LIVE_LOCK:
            with open(live,'a',encoding='utf-8') as f:
                f.write(rec+'\n')
                f.flush()
    except Exception:
        pass

def _live_path(name):
    """把前端给的名字收敛成落盘路径。

    认两种形态：
    - 绝对路径（前端指定，落在 Documents/VPlayer/live 这类容器外目录）：
      basename 必须形如 `.vh_live_<安全字符>.jsonl`，免得被随手写成任意文件；
    - 短名（历史用法，落在 runtime.py 所在目录）：只为兼容旧前端保留，
      前端不再这么用 —— 往脚本容器里新建文件会触发宿主的目录监听。
    """
    s=str(name or '').strip()
    if not s:
        return None
    if os.path.isabs(s):
        d,b=os.path.split(s)
        if not b.lower().endswith('.jsonl'):
            return None
        core=b[:-5]
        if not core.startswith('.vh_live_'):
            return None
        if not d or len(core)>56:
            return None
        if not all(c.isalnum() or c in '-_.' for c in core):
            return None
        return os.path.join(d,b)
    safe=''.join(c for c in s if c.isalnum() or c in '-_.')
    if not safe or len(safe)>48:
        return None
    return os.path.join(ROOT,'.vh_live_'+safe+'.jsonl')

def _live_mark(live,kind,**kw):
    """往流式文件写一条「阶段标记」行（t 字段）。

    前端超时后读这个文件就能判断卡在哪一步：
    连 start 都没有 → 进程根本没起来（宿主队列被占）；有 start 没 threads → 卡在建线程；
    有 threads(w=0) → 线程起不来；有 threads 没结果 → 线程起了但没返回。
    """
    if not live:
        return
    rec={'t':kind,'ts':round(time.time(),3)}
    for k,v in kw.items():
        rec[k]=v
    try:
        with _LIVE_LOCK:
            with open(live,'a',encoding='utf-8') as f:
                f.write(json.dumps(rec,ensure_ascii=False)+'\n')
                f.flush()
    except Exception:
        pass


def _set_search_net_limits(cap):
    """批量搜索期间收紧网络层：单请求超时封顶 + 不逐跳换腿。"""
    try:
        import _netcore
        _netcore.set_timeout_cap(cap)
        _netcore.set_single_leg(True)
    except Exception:
        pass


# 上一批的耗时构成：前端读进诊断日志，用来判断「慢在加载 / 起线程 / 网络尾延迟」。
# 每批跑在独立子进程里，一个进程只跑一批，所以用模块级变量足够。
_BATCH_STATS = {}

# 每个源当前处在哪一步（load / search / done）。只为把「超时」拆成两类：
# 以前「卡在源加载」和「卡在搜索请求」都写成同一句「单源预算 12s 内未返回」，
# 日志里长得一模一样，于是只能猜。超时的源没有 _ms/_load 字段，只有这张表能说明它在哪。
_PHASE = {}
_PHASE_LOCK = threading.Lock()


def _phase_mark(path, ph):
    """记下某个源此刻的阶段；任何异常都不打扰搜索本身。"""
    try:
        with _PHASE_LOCK:
            _PHASE[str(path)] = (ph, time.time())
    except Exception:
        pass


def _batch_search_deadline(paths,key,http,conc,budget,live=None):
    """并发跑一批源的搜索，到 budget 秒截止；未返回的源记超时。

    对比旧实现（ThreadPoolExecutor + ex.map）：map 会等**整批最慢的那个**，
    而 ThreadPoolExecutor 在解释器退出时还会 join 所有线程 —— 一个卡在
    socket 上的源能把整次全源搜索拖到分钟级。这里换成自管守护线程 + 硬截止，
    同时把并发从 16 提到 24（纯 I/O 等待，线程多一点不占 CPU）。

    live（文件路径）非空时，每完成一个源立刻追加一行结果：前端不必等整批结束，
    攒够几个源就能先渲染首屏（这是首屏更快的主要来源之一）。
    """
    n=len(paths)
    if not n:
        return []
    try:
        _PHASE.clear()
    except Exception:
        pass
    try:
        _FAST_HITS[0]=0
    except Exception:
        pass
    results=[None]*n
    # 同内容去重：同一个源文件被复制成好几份（不同目录、不同文件名）时只搜一次。
    # 前面几版都在比「路径/文件名」的字符串，真机上那三种重复全是 0，可每批的
    # 首败都是同一个文件 —— 说明副本的写法各不相同，字符串判据永远追不上。
    # 文件内容的 crc 是唯一不会骗人的判据：内容相同 = 行为相同 = 搜一次就够。
    _dup={}
    # 每个源**内容**的 crc32。诊断里的「首败哈希」以前算的是路径字符串的 crc：
    # 两份内容完全一样、路径不同的副本会得到两个不同的哈希，恰好把「它们是同一份
    # 源」这个最关键的事实盖住。内容 crc 才是那个不会骗人的判据。
    _crc={}
    dup_n=0
    dup_sample=''
    try:
        for _i,_p in enumerate(paths):
            try:
                with open(_p,'rb') as _f:
                    _b=_f.read()
            except Exception:
                continue
            _k=(len(_b),zlib.crc32(_b)&0xffffffff)
            _crc[_i]=_k[1]
            if _k in _dup:
                results[_i]={'ok':False,'error':'Dup: 与 '+os.path.basename(paths[_dup[_k]])+' 内容相同，已跳过'}
                dup_n+=1
                if not dup_sample:
                    dup_sample=os.path.basename(_p)+'='+os.path.basename(paths[_dup[_k]])
                continue
            _dup[_k]=_i
    except Exception:
        dup_n=0
    cursor=[0]
    lock=threading.Lock()
    t_root=time.time()
    deadline=t_root+max(3.0,budget)
    workers=max(1,min(int(conc or 6),n,48))

    def worker():
        while True:
            with lock:
                if cursor[0]>=n or time.time()>deadline:
                    return
                i=cursor[0]
                cursor[0]+=1
            # 已被「同内容」判定跳过的源不必再跑（结果已经写好），
            # 否则线程会把那条 Dup 结果覆盖掉，等于白搜一遍副本。
            if results[i] is not None:
                continue
            try:
                results[i]=_batch_search_one(paths[i],key,http)
            except Exception as e:  # 兜底：_batch_search_one 自己已捕获
                results[i]={'ok':False,'error':type(e).__name__+': '+str(e)}
            # 结果一出来就走流式通道；写盘失败不影响这次搜索（前端最后仍会拿到整批）。
            _live_emit(live,i,results[i])

    threads=[]
    started=0
    failed=0
    # 上一批提前收尾放弃的守护线程还在跑（socket 超时内），尾批常只起得来几个线程。
    # 起不满时短暂等旧线程释放再补起，最多等 2 秒，避免尾批被线程饥饿拖长。
    _retry_until=time.time()+2.0
    while started<workers:
        t=threading.Thread(target=worker,name='vh-search-%d'%started)
        t.daemon=True   # 关键：预算用完时不等这些线程，进程直接退出
        try:
            t.start()
        except RuntimeError:
            # iOS 的 CPython 线程数是硬上限。早先让这个异常冒泡到 main，
            # 整批源一起判死；这里只记录，能起几个用几个。
            failed+=1
            if time.time()>=_retry_until:
                break
            time.sleep(0.25)
            continue
        threads.append(t)
        started+=1
    failed=workers-started
    spread_ms=(time.time()-t_root)*1000.0

    def _collect_stats():
        global _BATCH_STATS
        rows=[]
        for i,r in enumerate(results):
            if not isinstance(r,dict):
                continue
            rows.append((i,int(r.get('_ms') or 0),int(r.get('_load') or 0),bool(r.get('ok')),str(r.get('error') or '')))
        load_s=sum(x[2] for x in rows)/1000.0
        slow=sorted(rows,key=lambda x:-x[1])[:3]
        bad=[x for x in rows if not x[3]][:3]
        # 耗时分布：一批 10s、最慢 9.8s，不代表整批都在干活 —— 也可能
        # 大部分源 1s 就完事、只剩几个慢源在拖。p50 与「快源计数」一分开，
        # 「吞吐不够」和「陪尾部空等」才分得清（早先就是在这上面判断错的）。
        # 失败构成：一批只通几个时，要分清是「网络整体不行」还是「源自己坏」。
        # 只会看「通 N 个」永远分不清这两种，也就没法决定是降并发还是摘源。
        kinds={}
        for (i,ms,ld,ok,e) in rows:
            if ok:
                continue
            k=_err_kind(e)
            kinds[k]=kinds.get(k,0)+1
        ms_sorted=sorted(x[1] for x in rows)
        p50=ms_sorted[len(ms_sorted)//2] if ms_sorted else 0
        fast=sum(1 for x in ms_sorted if x<2000)
        # 超时构成：这批被判「单源预算内未返回」的源，当时停在加载还是停在请求。
        # 停在加载 = 源的模块级代码在 import 时就要联网（很多订阅源拉 config）；
        # 停在请求 = 搜索接口本身没回来。两者要做的事完全不同，必须分开记。
        tp={}
        tpSample={}
        # 一个都起不来：立刻整批返回「线程起不来」，绝不串行硬跑 ——
        # 串行会让一批源等到预算上限的几倍，前端只会看到超时。
        for i in range(n):
            r=results[i]
            if not isinstance(r,dict) or r.get('ok'):
                continue
            if '单源预算' not in str(r.get('error') or ''):
                continue
            ph,ts=(_PHASE.get(str(paths[i])) or ('未开始',t_root))
            tp[ph]=tp.get(ph,0)+1
            if ph not in tpSample:
                tpSample[ph]={'f':os.path.basename(paths[i]),'s':int(time.time()-ts)}
        _BATCH_STATS={
            'n':n,
            'threads':{'want':workers,'got':started,'fail':failed},
            'startMs':int(spread_ms),
            'loadS':round(load_s,2),
            'spanMs':int((time.time()-t_root)*1000),
            'p50Ms':int(p50),
            'fast':fast,
            # 本批按内容判重跳过了几个源（真机「每批同一个首败」的最终判据）。
            'dup':dup_n,
            'dupSample':dup_sample,
            'slow':[{'f':os.path.basename(paths[i]),'ms':ms,'loadMs':ld} for (i,ms,ld,ok,e) in slow],
            # i 是本批内的序号：真机出现过「每批首败都是同一个文件名」，
            # 有它就分得清是「同一批槽位被重复搜」还是「同名不同副本」。
            # p 给末两段路径：同名但目录不同 = 整份源包被复制了多份；
            # 连路径都一模一样 = 同一份源被搜了多遍（去重没拦住）。
            'bad':[{'f':os.path.basename(paths[i]),'i':i,'p':'/'.join(str(paths[i]).replace('\\','/').split('/')[-2:]),
                # h = 内容 crc32 前 6 位：跨批对比「是不是同一份内容」靠它。
                # 读不到文件时才退回路径 crc（那说明文件本身有问题，另当别论）。
                'h':(('%08x'%_crc[i]) if i in _crc else ('%08x'%zlib.crc32(str(paths[i]).encode('utf-8','replace'))))[:6],
                # pc = 路径字符串的 crc：同一条路径被搜了多遍时它才相同，
                # 与内容哈希一起看，「同一份内容多份副本」和「同一个文件被搜多次」才分得开。
                'pc':('%08x'%zlib.crc32(str(paths[i]).encode('utf-8','replace')))[:6],
                # 完整路径原样回给前端：前端拿它去查「这条路径这一轮出现了几次」，
                # 查得到次数才算真的证明「同一个文件被搜了多遍」。
                'fp':str(paths[i]),'err':e[:90]} for (i,ms,ld,ok,e) in bad],
            'ok':sum(1 for x in rows if x[3]),
            'kinds':kinds,
            # 超时拆分（加载 / 请求 / 未开始）与每个阶段的样例：定位「整批 0 通」用。
            'timeoutPhase':tp,
            'timeoutSample':tpSample,
            # 本批有多少个源走了并发加载（不再排在 _load_lock 后面）。
            # 与 n 一比就知道并发加载是否生效：0 说明整批退回了串行。
            'par':_FAST_HITS[0],
            # 编译前清洗过零宽字符的源：那个「每批都挂在同一个文件上」的源如果在这里，
            # 说明它已经能跑，不用再当坏源追。
            'sanitized':(vhsession.sanitized_sources() if vhsession is not None else []),
        }
        return _BATCH_STATS
    # 起线程这一步就要留痕：真机上「整批 40s 全灭」多半卡在这里（start 阻塞
    # 或线程起不来），有这一行就能和「网络慢」区分开。
    _live_mark(live,'threads',want=workers,got=started,fail=failed)
    if not started:
        # 一个都起不来：立刻整批返回「线程起不来」，绝不串行硬跑 ——
        # 串行会让一批源等到预算上限的几倍，前端只会看到超时。
        for i in range(n):
            results[i]={'ok':False,'error':'ThreadError: 线程起不来（0/%d）'%workers}
            _live_emit(live,i,results[i])
        _collect_stats()
        return results
    # 提前收尾：p50 约 1s、35/48 在 2s 内完成，整批却要等满预算（9+4=13s）
    # 只为等最后几个慢源。完成率 >=85% 且 2s 无新完成，或完成率 >=60% 且
    # 3.5s 无新完成，就把剩余记超时返回——慢源即使搜通播放也大概率卡。
    last_done=-1
    last_progress=time.time()
    early=False
    while time.time()<deadline:
        done=sum(1 for x in results if x is not None)
        if done>=n:
            break
        if done!=last_done:
            last_done=done
            last_progress=time.time()
        idle=time.time()-last_progress
        if done>=max(1,int(n*0.85)) and idle>1.2:
            early=True
            break
        if done>=max(1,int(n*0.7)) and idle>2.0:
            early=True
            break
        time.sleep(0.1)
    left=0
    for i in range(n):
        if results[i] is None:
            left+=1
            # 提前收尾放弃与真超时分开记：前者是主动取舍，后者是源真慢，
            # 混在一起就分不清合并部数波动该不该放宽阈值。
            results[i]={'ok':False,'error':('EarlyCutoff: 提前收尾放弃' if early else 'TimeoutError: 单源预算 %ds 内未返回'%int(_SEARCH_SOURCE_BUDGET))}
    if left:
        try:
            sys.stderr.write('[diag] 批量搜索：%d 个源超出预算被跳过\n'%left)
        except Exception:
            pass
    _live_mark(live,'done',ok=sum(1 for r in results if r and r.get('ok')),timeout=left)
    _collect_stats()
    return results


_KIND_NET=('URLError','HTTPError','ConnectionError','ConnectionResetError','SSLError','gaierror','socket','RemoteDisconnected','Timeout')
_KIND_SRC=('SyntaxError','IndentationError','ImportError','ModuleNotFoundError','AttributeError','TypeError','NameError','KeyError','ValueError')
# 本地预算到点生成的文案是「TimeoutError: 单源预算 …」，必须以整句前缀匹配；
# 只写 'Timeout:' 会漏掉它，_err_kind 再按 'Timeout' 归到网络 —— 代理明明是通的，
# 日志却说「网络 48」，真机上就是这么被误判的。
_KIND_BUDGET=('TimeoutError: 单源预算','Timeout:','ThreadError','Dup:','EarlyCutoff:')


def _err_kind(e):
    """把失败归成「网络 / 源 / 预算 / 其它」四类，供批次日志一眼定性。"""
    t = str(e or '')
    for k in _KIND_BUDGET:
        if t.startswith(k):
            return '预算' if k != 'Dup:' else '重复'
    name = t.split(':', 1)[0].strip()
    for k in _KIND_NET:
        if name.startswith(k) or k in name:
            return '网络'
    for k in _KIND_SRC:
        if name.startswith(k) or k in name:
            return '源'
    return '其它'


def _fmt_exc(e):
    """异常转一行诊断文本。

    SyntaxError 的 str() 会把文件名拼在尾巴上，前端截 56 字就只剩路径，
    真正的错因（invalid character '：' (U+FF1A)）反而看不见。
    这里只取 msg + 行号：既看得见字符码位，也看得见在文件第几行。
    """
    if isinstance(e,SyntaxError) and getattr(e,'msg',None):
        loc=''
        try:
            if e.lineno:loc=' @line %d'%e.lineno
        except Exception:
            pass
        return 'SyntaxError: '+str(e.msg)+loc
    return type(e).__name__+': '+str(e)


def _batch_search_one(path,key,http):
    """批量搜索的单源执行：加载→search→归一化，任何异常都结构化返回。

    结果里带 _ms（本源总耗时）与 _load（加载耗时）。真机上一批固定 10s、
    并发翻倍也不变，只有把「加载」和「网络」拆开才看得出是谁占的。
    """
    t0=time.time()
    t_load=t0
    _phase_mark(path,'load')
    try:
        # 代理在 searchMany 入口按全局初始化一次；这里不能逐源改全局 shim 代理，
        # 否则并发线程互相覆盖。per-source 策略由源自己的 http/headers 决定。
        spider,_reused=_load_spider_any(path,http)
        t_load=time.time()
        headers={}
        if (http or {}).get('ua'):headers['User-Agent']=http['ua']
        if (http or {}).get('referer'):headers['Referer']=http['referer']
        if headers:spider.http=headers
        _phase_mark(path,'search')
        data=_invoke_adapt(getattr(spider,'searchContent'),[key,False,'1'])
            # str 返回值先试 JSON 解析。
        data=_coerce_dict(data)
            # 确保 list 字段一定是 list。
        if 'list' in data and not isinstance(data['list'],list):
            data['list']=_normalize_list(data.get('list'))
        out={'ok':True,'data':data}
    except Exception as e:
        t_load=t_load if t_load>t0 else time.time()
        out={'ok':False,'error':_fmt_exc(e)}
    _phase_mark(path,'done')
    out['_ms']=int((time.time()-t0)*1000)
    out['_load']=int((max(t0,t_load)-t0)*1000)
    return out

# PikPak TS 缓存换封装：PikPak 转码/原画实际是 MPEG-TS（hevc/h264+aac），
# AVPlayer 本地文件与 HEVC-TS HLS 都播不了，remux 成 MP4 后播放。
import struct as _struct_mod
struct = _struct_mod

def _box(typ, payload):
    return struct.pack(">I", len(payload) + 8) + typ + payload

def _fullbox(typ, version, flags, payload):
    return _box(typ, bytes([version]) + flags.to_bytes(3, "big") + payload)

class _SampleStore(object):
    # 大文件样本数十万级：1MB 写缓冲 + 顺序写不 seek，避免逐样本
    # 跨文件系统往返把转封装拖慢（旧版每样本 seek+write）。
    def __init__(self, tmp_path):
        self.fh = open(tmp_path, "w+b", buffering=1024 * 1024)
        self.pos = 0

    def add(self, data):
        self.fh.write(data)
        ref = (self.pos, len(data))
        self.pos += len(data)
        return ref

    def close(self):
        self.fh.close()

def _avc_dimensions(sps):
    # 最小 SPS 解析取宽高（Exp-Golomb），失败返回 0,0
    try:
        rbsp = bytearray()
        i = 0
        while i < len(sps):
            if i + 2 < len(sps) and sps[i] == 0 and sps[i + 1] == 0 and sps[i + 2] == 3:
                rbsp += b"\x00\x00"
                i += 3
            else:
                rbsp.append(sps[i])
                i += 1
        bits = [0]

        def u(n):
            v = 0
            for _ in range(n):
                byte = rbsp[bits[0] // 8]
                v = (v << 1) | ((byte >> (7 - bits[0] % 8)) & 1)
                bits[0] += 1
            return v

        def ue():
            zeros = 0
            while u(1) == 0:
                zeros += 1
            return (1 << zeros) - 1 + (u(zeros) if zeros else 0)

        def se():
            v = ue()
            return (v + 1) // 2 if v % 2 else -(v // 2)

        u(8)  # forbidden+nal type
        profile = u(8); u(8); u(8)
        ue()  # sps id
        if profile in (100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135):
            chroma = ue()
            if chroma == 3:
                u(1)
            ue(); ue(); u(1)
            if u(1):
                scaling = 8 if chroma != 3 else 12
                for idx in range(scaling):
                    if u(1):
                        size = 16 if idx < 6 else 64
                        last = nxt = 8
                        for _ in range(size):
                            if nxt:
                                nxt = (last + se() + 256) % 256
                            last = nxt if nxt else last
        ue()  # log2_max_frame_num
        poc = ue()
        if poc == 0:
            ue()
        elif poc == 1:
            u(1); se(); se(); n = ue()
            for _ in range(n):
                se()
        ue()  # max_num_ref_frames
        u(1)  # gaps
        width_mbs = ue() + 1
        height_map = ue() + 1
        frame_mbs_only = u(1)
        if not frame_mbs_only:
            u(1)
        u(1)  # direct_8x8
        crop = [0, 0, 0, 0]
        if u(1):
            crop = [ue(), ue(), ue(), ue()]
        width = width_mbs * 16 - (crop[0] + crop[1]) * 2
        height = (2 - frame_mbs_only) * height_map * 16 - (crop[2] + crop[3]) * 2
        return width, height
    except Exception:
        return 0, 0

def _hevc_sps_info(sps):
    # 返回 (width,height,chroma_format_idc)，失败 (0,0,1)
    try:
        rbsp = bytearray(); i = 2
        while i < len(sps):
            if i + 2 < len(sps) and sps[i] == 0 and sps[i+1] == 0 and sps[i+2] == 3:
                rbsp += b"\x00\x00"; i += 3
            else:
                rbsp.append(sps[i]); i += 1
        bits = [0]
        def u(n):
            v = 0
            for _ in range(n):
                v = (v << 1) | ((rbsp[bits[0]//8] >> (7 - bits[0]%8)) & 1); bits[0] += 1
            return v
        def ue():
            z = 0
            while u(1) == 0: z += 1
            return (1 << z) - 1 + (u(z) if z else 0)
        u(4); max_sub = u(3); u(1)
        u(8); u(32); u(48); u(8)
        prof_present = []; level_present = []
        for _ in range(max_sub):
            prof_present.append(u(1)); level_present.append(u(1))
        if 0 < max_sub < 8: u(2 * (8 - max_sub))
        for i in range(max_sub):
            if prof_present[i]: u(8); u(32); u(48)
            if level_present[i]: u(8)
        ue()
        chroma = ue()
        separate = u(1) if chroma == 3 else 0
        width = ue(); height = ue()
        if u(1):
            left = ue(); right = ue(); top = ue(); bottom = ue()
            sub_w, sub_h = (2,2) if chroma == 1 else (2,1) if chroma == 2 else (1,1)
            if chroma == 0 or separate: sub_w, sub_h = 1, 1
            width -= (left + right) * sub_w; height -= (top + bottom) * sub_h
        return width, height, chroma
    except Exception:
        return 0, 0, 1

def _esds(asc):
    def desc(tag, payload):
        return bytes([tag, len(payload)]) + payload
    dec_config = desc(0x04, bytes([0x40, 0x15]) + b"\x00\x00\x00" +
                      struct.pack(">I", 128000) + struct.pack(">I", 128000) +
                      desc(0x05, asc))
    sl = desc(0x06, b"\x02")
    return _fullbox(b"esds", 0, 0, desc(0x03, struct.pack(">H", 1) + b"\x00" + dec_config + sl))

def _mux_mp4(tracks, store, out_path, progress=None):
    """tracks: [{kind,codec,width,height,avcC,asc,channels,sampleRate,
    samples:[(dts_ms,pts_ms,(off,len),keyframe)]}]，样本已在 store 临时文件。"""
    # 样本时间戳统一 90kHz 刻度（TS 原始值）；共同基准扣除，保留音视频起始偏移。
    # 旧版截断到毫秒 + 每轨各自扣基准：stts delta 抖动、A/V 起点错位，
    # AVPlayer seek 时音画同步反复校正，表现为拖动卡顿。
    for track in tracks:
        track["samples"].sort(key=lambda s: s[0])
    bases = [min(s[0] for s in t["samples"]) for t in tracks if t["samples"]]
    base = min(bases) if bases else 0
    for track in tracks:
        track["samples"] = [(d - base, p - base, ref, k) for d, p, ref, k in track["samples"]]
    duration_ms = 0
    for track in tracks:
        if track["samples"]:
            duration_ms = max(duration_ms, int(round(track["samples"][-1][1] / 90.0)) + 40)
    # seek 优化：样本按 1 秒窗口分 chunk，mdat 内音视频 chunk 按时间交错排布。
    # 旧版每样本一个 chunk（co64 数万条）且按 demux 顺序落盘，拖动时
    # AVPlayer 要在碎片化偏移表里跳读，表现为进度条卡顿。
    layout = []  # (window, track_idx, chunk_samples)
    for ti, track in enumerate(tracks):
        chunks = []
        for s in track["samples"]:
            window = s[0] // 45000  # 0.5 秒窗口交错
            if chunks and chunks[-1][0] == window:
                chunks[-1][1].append(s)
            else:
                chunks.append((window, [s]))
        track["chunks"] = chunks
        for window, cs in chunks:
            layout.append((window, ti, cs))
    layout.sort(key=lambda x: (x[0], x[1]))
    rel = 0
    chunk_offsets = {}
    for window, ti, cs in layout:
        chunk_offsets[(ti, window)] = rel
        rel += sum(s[2][1] for s in cs)
    mdat_size = rel

    def build_moov(mdat_start):
        mvhd = _fullbox(b"mvhd", 0, 0,
                        struct.pack(">IIII", 0, 0, 1000, duration_ms) +
                        struct.pack(">I", 0x00010000) + struct.pack(">H", 0x0100) +
                        b"\x00\x00" + b"\x00" * 8 +
                        struct.pack(">9I", 0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000) +
                        b"\x00" * 24 + struct.pack(">I", len(tracks) + 1))
        traks = b""
        for ti, track in enumerate(tracks):
            samples = track["samples"]
            is_video = track["kind"] == "video"
            timescale = 90000 if is_video else int(track.get("sampleRate") or 44100)
            def ts(ticks):
                return int(round(ticks * timescale / 90000.0))
            track_dur = ts(samples[-1][0]) + (ts(samples[-1][0] - samples[-2][0]) if len(samples) > 1 else ts(40)) if samples else 0
            width = int(track.get("width") or 0)
            height = int(track.get("height") or 0)
            tkhd = _fullbox(b"tkhd", 0, 7,
                            struct.pack(">II", 0, 0) + struct.pack(">I", ti + 1) +
                            struct.pack(">I", 0) + struct.pack(">I", duration_ms) +
                            b"\x00" * 8 + struct.pack(">hhhh", 0, 0, 0x0100 if not is_video else 0, 0) +
                            struct.pack(">9I", 0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000) +
                            struct.pack(">II", width << 16, height << 16))
            mdhd = _fullbox(b"mdhd", 0, 0,
                            struct.pack(">IIII", 0, 0, timescale, track_dur) +
                            struct.pack(">HH", 0x55C4, 0))
            hdlr = _fullbox(b"hdlr", 0, 0,
                            struct.pack(">I", 0) + (b"vide" if is_video else b"soun") +
                            b"\x00" * 12 + (b"VideoHandler\x00" if is_video else b"SoundHandler\x00"))
            if is_video:
                media_header = _fullbox(b"vmhd", 0, 1, struct.pack(">HHHH", 0, 0, 0, 0))
                cfg = track.get("hvcC") or track.get("avcC") or b""
                entry = (b"\x00" * 6 + struct.pack(">H", 1) + b"\x00" * 16 +
                         struct.pack(">HH", width, height) +
                         struct.pack(">II", 0x00480000, 0x00480000) +
                         struct.pack(">I", 0) + struct.pack(">H", 1) +
                         b"\x00" * 32 + struct.pack(">Hh", 0x18, -1) +
                         _box(b"hvcC" if track.get("hvcC") else b"avcC", cfg))
                stsd = _fullbox(b"stsd", 0, 0, struct.pack(">I", 1) +
                                _box(b"hvc1" if track.get("hvcC") else b"avc1", entry))
            else:
                media_header = _fullbox(b"smhd", 0, 0, struct.pack(">HH", 0, 0))
                entry = (b"\x00" * 6 + struct.pack(">H", 1) + b"\x00" * 8 +
                         struct.pack(">HH", int(track.get("channels") or 2), 16) +
                         b"\x00\x00\x00\x00" +
                         struct.pack(">I", int(track.get("sampleRate") or 44100) << 16) +
                         _esds(track.get("asc") or b"\x12\x10"))
                stsd = _fullbox(b"stsd", 0, 0, struct.pack(">I", 1) + _box(b"mp4a", entry))
            # stts / ctts
            stts_entries = []
            for i, s in enumerate(samples):
                if i + 1 < len(samples):
                    delta = max(1, ts(samples[i + 1][0]) - ts(s[0]))
                    if not is_video and abs(delta - 1024) <= 64:
                        delta = 1024  # AAC 每帧恒 1024 采样，消除刻度换算抖动
                else:
                    delta = stts_entries[-1][1] if stts_entries else ts(3600)
                if stts_entries and stts_entries[-1][1] == delta:
                    stts_entries[-1][0] += 1
                else:
                    stts_entries.append([1, delta])
            stts = _fullbox(b"stts", 0, 0, struct.pack(">I", len(stts_entries)) +
                            b"".join(struct.pack(">II", c, d) for c, d in stts_entries))
            ctts = b""
            offsets = [max(0, ts(s[1]) - ts(s[0])) for s in samples]
            if any(offsets):
                entries = []
                for off in offsets:
                    if entries and entries[-1][1] == off:
                        entries[-1][0] += 1
                    else:
                        entries.append([1, off])
                ctts = _fullbox(b"ctts", 0, 0, struct.pack(">I", len(entries)) +
                                b"".join(struct.pack(">II", c, o) for c, o in entries))
            stss = b""
            if is_video:
                keys = [i + 1 for i, s in enumerate(samples) if s[3]]
                if keys and len(keys) < len(samples):
                    stss = _fullbox(b"stss", 0, 0, struct.pack(">I", len(keys)) +
                                    struct.pack(">%dI" % len(keys), *keys))
            chunks = track.get("chunks") or [(0, samples)]
            stsc_entries = []
            for ci, (window, cs) in enumerate(chunks):
                if stsc_entries and stsc_entries[-1][1] == len(cs):
                    continue
                stsc_entries.append([ci + 1, len(cs)])
            stsc = _fullbox(b"stsc", 0, 0, struct.pack(">I", len(stsc_entries)) +
                            b"".join(struct.pack(">III", c, n, 1) for c, n in stsc_entries))
            # 样本表批量打包：逐条 struct.pack 在数十万样本时是纯 CPU 浪费。
            stsz = _fullbox(b"stsz", 0, 0, struct.pack(">II", 0, len(samples)) +
                            struct.pack(">%dI" % len(samples),
                                        *[s[2][1] for s in samples]))
            stco = _fullbox(b"co64", 0, 0, struct.pack(">I", len(chunks)) +
                            struct.pack(">%dQ" % len(chunks),
                                        *[mdat_start + chunk_offsets[(ti, w)]
                                          for w, cs in chunks]))
            dinf = _box(b"dinf", _box(b"dref", struct.pack(">I", 0) + struct.pack(">I", 1) +
                                      _fullbox(b"url ", 0, 1, b"")))
            stbl = _box(b"stbl", stsd + stts + ctts + stss + stsc + stsz + stco)
            minf = _box(b"minf", media_header + dinf + stbl)
            mdia = _box(b"mdia", mdhd + hdlr + minf)
            edts = b""
            if samples:
                cto0 = max(0, ts(samples[0][1]) - ts(samples[0][0]))
                if cto0:
                    elst = _fullbox(b"elst", 0, 0, struct.pack(">I", 1) +
                                    struct.pack(">I i h h", duration_ms, cto0, 1, 0))
                    edts = _box(b"edts", elst)
            traks += _box(b"trak", tkhd + edts + mdia)
        return _box(b"moov", mvhd + traks)

    brand = b"hvc1" if any(t.get("hvcC") for t in tracks) else b"avc1"
    ftyp = _box(b"ftyp", b"isom" + struct.pack(">I", 0x200) + b"isomiso2" + brand + b"mp41")
    moov = build_moov(0)
    mdat_header = 16  # 64 位 size
    mdat_start = len(ftyp) + len(moov) + mdat_header
    moov = build_moov(mdat_start)
    store.fh.flush()
    copied = 0
    with open(out_path, "wb", buffering=1024 * 1024) as out:
        out.write(ftyp)
        out.write(moov)
        out.write(struct.pack(">I", 1) + b"mdat" + struct.pack(">Q", mdat_size + mdat_header))
        for window, ti, cs in layout:
            for s in cs:
                store.fh.seek(s[2][0])
                remaining = s[2][1]
                while remaining > 0:
                    data = store.fh.read(min(1024 * 1024, remaining))
                    if not data:
                        break
                    out.write(data)
                    remaining -= len(data)
                copied += s[2][1]
                if progress and mdat_size > 0:
                    progress(min(1.0, copied / float(mdat_size)))
    return os.path.getsize(out_path)

def _nal_starts(data):
    # find 跳扫起始码：旧版逐字节 Python 循环扫每个视频样本，
    # 大文件（GB 级）光扫描就是分钟级，是转封装慢的主因之一。
    starts = []
    i = data.find(b"\x00\x00\x01")
    while i >= 0:
        if i > 0 and data[i - 1] == 0:
            starts.append((i - 1, 4))
        else:
            starts.append((i, 3))
        i = data.find(b"\x00\x00\x01", i + 3)
    return starts

def _annexb_to_avcc(data):
    """Annex-B -> AVCC 长度前缀，顺带抽 SPS/PPS。返回 (avcc_data, sps, pps, keyframe)"""
    nals = []
    starts = _nal_starts(data)
    sps = pps = None
    keyframe = False
    for idx, (pos, sc_len) in enumerate(starts):
        end = starts[idx + 1][0] if idx + 1 < len(starts) else len(data)
        nal = data[pos + sc_len:end]
        if not nal:
            continue
        nal_type = nal[0] & 0x1F
        if nal_type == 7:
            sps = nal
        elif nal_type == 8:
            pps = nal
        elif nal_type == 5:
            keyframe = True
        if nal_type in (6, 7, 8, 9):  # SEI/SPS/PPS/AUD 不进样本
            continue
        nals.append(nal)
    out = b"".join(struct.pack(">I", len(n)) + n for n in nals)
    return out, sps, pps, keyframe

def _make_avcc(sps, pps):
    return (bytes([1, sps[1], sps[2], sps[3], 0xFF, 0xE1]) +
            struct.pack(">H", len(sps)) + sps +
            bytes([1]) + struct.pack(">H", len(pps)) + pps)

def _demux_ts(path, store, progress=None):
    pmt_pid = None
    streams = {}  # pid -> {kind,codec,buffer,pts,dts}
    tracks = {}
    # 流式分块读：旧版整文件读进内存，GB 级大文件内存爆/被系统杀，
    # 表现为转封装失败或桥无返回。块长取 188 的整数倍保包对齐。
    total = os.path.getsize(path)
    done = [0]
    def flush(pid):
        st = streams.get(pid)
        if not st or not st["buffer"]:
            return
        payload = bytes(st["buffer"])
        st["buffer"] = bytearray()
        track = tracks.setdefault(pid, {"kind": st["kind"], "codec": st["codec"], "samples": []})
        if st["codec"] == "h264":
            avcc, sps, pps, key = _annexb_to_avcc(payload)
            if sps and pps and not track.get("avcC"):
                track["avcC"] = _make_avcc(sps, pps)
                track["width"], track["height"] = _avc_dimensions(sps)
            if avcc:
                track["samples"].append((st["dts"], st["pts"], store.add(avcc), key))
        elif st["codec"] == "hevc":
            data, vps, sps, pps, key = _annexb_hevc(payload)
            if vps and sps and pps and not track.get("hvcC"):
                track["hvcC"] = _make_hvcc(vps, sps, pps)
                track["width"], track["height"], track["chroma"] = _hevc_sps_info(sps)
            if data:
                track["samples"].append((st["dts"], st["pts"], store.add(data), key))
        elif st["codec"] == "aac":
            # ADTS 帧逐个拆
            pos = 0
            pts = st["pts"]
            while pos + 7 <= len(payload):
                if payload[pos] != 0xFF or (payload[pos + 1] & 0xF0) != 0xF0:
                    pos += 1
                    continue
                frame_len = ((payload[pos + 3] & 0x03) << 11) | (payload[pos + 4] << 3) | (payload[pos + 5] >> 5)
                if frame_len < 7 or pos + frame_len > len(payload):
                    break
                profile = (payload[pos + 2] >> 6) + 1
                sr_index = (payload[pos + 2] >> 2) & 0x0F
                channels = ((payload[pos + 2] & 0x01) << 2) | (payload[pos + 3] >> 6)
                rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050,
                         16000, 12000, 11025, 8000, 7350]
                if not track.get("asc"):
                    asc_bits = (profile << 11) | (sr_index << 7) | (channels << 3)
                    track["asc"] = struct.pack(">H", asc_bits)
                    track["sampleRate"] = rates[sr_index] if sr_index < len(rates) else 44100
                    track["channels"] = channels or 2
                header_len = 7 if (payload[pos + 1] & 0x01) else 9
                frame = payload[pos + header_len:pos + frame_len]
                # AAC 每帧 1024 采样，换算成 90kHz 刻度累加（旧版毫秒截断累积漂移）
                dur_ticks = int(round(1024 * 90000 / (track.get("sampleRate") or 44100)))
                track["samples"].append((pts, pts, store.add(frame), True))
                pts += dur_ticks
                pos += frame_len
    def packets():
        carry = b""
        with open(path, "rb", buffering=1024 * 1024) as fh:
            while True:
                chunk = fh.read(188 * 16384)
                if not chunk:
                    break
                buf = carry + chunk
                usable = len(buf) - (len(buf) % 188)
                carry = buf[usable:]
                done[0] += usable
                if progress and total > 0:
                    progress(min(1.0, done[0] / float(total)))
                for off in range(0, usable, 188):
                    yield buf[off:off + 188]
    for pkt in packets():
        if pkt[0] != 0x47:
            continue
        pid = ((pkt[1] & 0x1F) << 8) | pkt[2]
        pusi = bool(pkt[1] & 0x40)
        adapt = (pkt[3] >> 4) & 0x3
        pos = 4
        if adapt in (2, 3):
            pos += 1 + pkt[4]
        if adapt == 2 or pos >= 188:
            continue
        payload = pkt[pos:]
        if pid == 0 and pusi and payload:
            pointer = payload[0]
            table = payload[1 + pointer:]
            if len(table) >= 12 and table[0] == 0x00:
                section_len = ((table[1] & 0x0F) << 8) | table[2]
                p = 8
                while p + 4 <= min(len(table), 3 + section_len - 4):
                    prog = (table[p] << 8) | table[p + 1]
                    if prog:
                        pmt_pid = ((table[p + 2] & 0x1F) << 8) | table[p + 3]
                    p += 4
            continue
        if pmt_pid is not None and pid == pmt_pid and pusi and payload:
            pointer = payload[0]
            table = payload[1 + pointer:]
            if len(table) >= 12 and table[0] == 0x02:
                section_len = ((table[1] & 0x0F) << 8) | table[2]
                prog_info_len = ((table[10] & 0x0F) << 8) | table[11]
                p = 12 + prog_info_len
                end = min(len(table), 3 + section_len - 4)
                type_map = {0x1B: ("video", "h264"), 0x24: ("video", "hevc"), 0x0F: ("audio", "aac"), 0x11: ("audio", "aac")}
                while p + 5 <= end:
                    stype = table[p]
                    epid = ((table[p + 1] & 0x1F) << 8) | table[p + 2]
                    es_info_len = ((table[p + 3] & 0x0F) << 8) | table[p + 4]
                    if stype in type_map and epid not in streams:
                        kind, codec = type_map[stype]
                        streams[epid] = {"kind": kind, "codec": codec,
                                         "buffer": bytearray(), "pts": 0, "dts": 0}
                    p += 5 + es_info_len
            continue
        st = streams.get(pid)
        if not st:
            continue
        if pusi:
            flush(pid)
            # PES 头
            if payload[:3] == b"\x00\x00\x01" and len(payload) >= 14:
                flags = payload[7]
                header_len = payload[8]
                pts = dts = None
                def parse_ts(b):
                    return (((b[0] >> 1) & 0x07) << 30) | (b[1] << 22) | \
                           (((b[2] >> 1) & 0x7F) << 15) | (b[3] << 7) | ((b[4] >> 1) & 0x7F)
                if flags & 0x80 and len(payload) >= 14:
                    pts = parse_ts(payload[9:14])  # 保留 90kHz 原始刻度，不截断到毫秒
                    dts = pts
                if flags & 0x40 and len(payload) >= 19:
                    dts = parse_ts(payload[14:19])
                st["pts"] = pts if pts is not None else st["pts"]
                st["dts"] = dts if dts is not None else st["pts"]
                st["buffer"] = bytearray(payload[9 + header_len:])
            else:
                st["buffer"] = bytearray(payload)
        else:
            st["buffer"] += payload
    for pid in list(streams):
        flush(pid)
    return [t for t in tracks.values() if t["samples"]]

def _annexb_hevc(data):
    nals = []
    starts = _nal_starts(data)
    vps = sps = pps = None
    keyframe = False
    for idx, (pos, sc_len) in enumerate(starts):
        end = starts[idx + 1][0] if idx + 1 < len(starts) else len(data)
        nal = data[pos + sc_len:end]
        if len(nal) < 2:
            continue
        nal_type = (nal[0] >> 1) & 0x3F
        if nal_type == 32:
            vps = nal
        elif nal_type == 33:
            sps = nal
        elif nal_type == 34:
            pps = nal
        elif nal_type in (19, 20, 21):
            keyframe = True
        if nal_type in (32, 33, 34, 35, 39, 40):
            continue
        nals.append(nal)
    out = b"".join(struct.pack(">I", len(n)) + n for n in nals)
    return out, vps, sps, pps, keyframe


def _make_hvcc(vps, sps, pps):
    # profile_tier_level 必须取 RBSP（去除 emulation prevention 00 00 03），
    # 原始 NAL 直接截取会让 compatibility/constraint/level 全部错位。
    rbsp = bytearray(); i = 2
    while i < len(sps):
        if i + 2 < len(sps) and sps[i] == 0 and sps[i+1] == 0 and sps[i+2] == 3:
            rbsp += b"\x00\x00"; i += 3
        else:
            rbsp.append(sps[i]); i += 1
    ptl = bytes(rbsp[1:13]) if len(rbsp) >= 13 else b"\x01\x60\x00\x00\x00\x90\x00\x00\x00\x00\x00\x00"
    head = bytes([1, ptl[0]]) + ptl[1:5] + ptl[5:11] + bytes([ptl[11]])
    tail = struct.pack(">H", 0xF000) + bytes([0xFC, 0xFC | (_hevc_sps_info(sps)[2] & 3), 0xF8, 0xF8, 0, 0, 0x0F, 3])
    arrays = b""
    for nal_type, nal in ((32, vps), (33, sps), (34, pps)):
        arrays += bytes([0x80 | nal_type]) + struct.pack(">H", 1) + struct.pack(">H", len(nal)) + nal
    return head + tail + arrays


def remux_ts_to_mp4(src_path, out_path):
    tmp_path = out_path + ".samples.tmp"
    store = _SampleStore(tmp_path)
    # 进度文件：前端轮询显示转封装百分比（大文件分钟级，无进度像卡死）。
    # 节流到百分比变化才写；失败/完成都删，源文件始终保留待重试。
    prog_path = out_path + ".remux.progress"
    last_pct = [-1]
    def report(frac):
        pct = int(frac * 100)
        if pct != last_pct[0]:
            last_pct[0] = pct
            try:
                with open(prog_path, "w") as pf:
                    pf.write(str(pct))
            except OSError:
                pass
    try:
        tracks = _demux_ts(src_path, store,
                           progress=lambda f: report(f * 0.7))
        video = [t for t in tracks if t["kind"] == "video"]
        if not video or not (video[0].get("avcC") or video[0].get("hvcC")):
            # 失败不留半成品 remux 产物在缓存目录（删除/孤儿清理的残骸来源）
            if out_path != src_path:
                try:
                    os.remove(out_path)
                except OSError:
                    pass
            return {"ok": False, "error": "TS 里没抽到可播视频轨"}
        tracks.sort(key=lambda t: 0 if t["kind"] == "video" else 1)
        size = _mux_mp4(tracks, store, out_path,
                        progress=lambda f: report(0.7 + f * 0.3))
        duration = 0
        for t in tracks:
            if t["samples"]:
                duration = max(duration, t["samples"][-1][1] / 90000.0)
        v = video[0]
        audio = [t for t in tracks if t["kind"] == "audio"]
        def track_dur(t):
            return round((t["samples"][-1][1] - t["samples"][0][1]) / 90000.0, 1) if t["samples"] else 0
        return {"ok": True, "size": size, "duration": duration,
                "codecs": [t["codec"] for t in tracks],
                "width": int(v.get("width") or 0), "height": int(v.get("height") or 0),
                "videoFrames": len(v["samples"]), "videoDuration": track_dur(v),
                "audioDuration": track_dur(audio[0]) if audio else 0}
    except Exception as exc:
        if out_path != src_path:
            try:
                os.remove(out_path)
            except OSError:
                pass
        return {"ok": False, "error": "TS 换封装失败：%s" % str(exc)[:160]}
    finally:
        store.close()
        for leftover in (tmp_path, prog_path):
            try:
                os.remove(leftover)
            except OSError:
                pass



def _parse_mp4_tracks(path):
    # 只读 moov 盒：旧版整文件读内存，seek 修复大文件同样爆内存。
    # stco/co64 里是绝对文件偏移，作为数值保留不受影响。
    data = b""
    with open(path, "rb") as fh:
        file_size = os.fstat(fh.fileno()).st_size
        pos = 0
        while pos + 8 <= file_size:
            fh.seek(pos)
            head = fh.read(16)
            if len(head) < 8:
                break
            size = struct.unpack(">I", head[0:4])[0]
            typ = head[4:8]
            header = 8
            if size == 1:
                size = struct.unpack(">Q", head[8:16])[0]; header = 16
            elif size == 0:
                size = file_size - pos
            if size < header or pos + size > file_size:
                break
            if typ == b"moov":
                fh.seek(pos + header)
                data = fh.read(size - header)
                break
            pos += size
    if not data:
        raise ValueError("无 moov")
    def boxes(buf, start, end):
        pos = start
        while pos + 8 <= end:
            size = struct.unpack(">I", buf[pos:pos+4])[0]
            typ = buf[pos+4:pos+8]
            header = 8
            if size == 1:
                size = struct.unpack(">Q", buf[pos+8:pos+16])[0]; header = 16
            elif size == 0:
                size = end - pos
            if size < header or pos + size > end:
                break
            yield typ, pos + header, pos + size
            pos += size
    def find(buf, start, end, typ):
        for t, a, b in boxes(buf, start, end):
            if t == typ:
                return a, b
        return None
    tracks = []
    for typ, a, b in boxes(data, 0, len(data)):
        if typ != b"trak":
            continue
        mdia = find(data, a, b, b"mdia")
        if not mdia:
            continue
        mdhd = find(data, mdia[0], mdia[1], b"mdhd")
        timescale = struct.unpack(">I", data[mdhd[0]+12:mdhd[0]+16])[0] if mdhd else 1000
        hdlr = find(data, mdia[0], mdia[1], b"hdlr")
        handler = data[hdlr[0]+8:hdlr[0]+12] if hdlr else b""
        minf = find(data, mdia[0], mdia[1], b"minf")
        stbl = find(data, minf[0], minf[1], b"stbl") if minf else None
        if not stbl:
            continue
        def entries(name, fmt):
            box = find(data, stbl[0], stbl[1], name)
            if not box:
                return []
            count = struct.unpack(">I", data[box[0]+4:box[0]+8])[0]
            width = struct.calcsize(fmt)
            return [struct.unpack(fmt, data[box[0]+8+i*width:box[0]+8+(i+1)*width])
                    for i in range(count)]
        stts = entries(b"stts", ">II")
        ctts = entries(b"ctts", ">II")
        stsc = entries(b"stsc", ">III")
        stss = [e[0] for e in entries(b"stss", ">I")]
        stsz_box = find(data, stbl[0], stbl[1], b"stsz")
        sizes = []
        if stsz_box:
            count = struct.unpack(">I", data[stsz_box[0]+8:stsz_box[0]+12])[0]
            sizes = [struct.unpack(">I", data[stsz_box[0]+12+i*4:stsz_box[0]+16+i*4])[0]
                     for i in range(count)]
        offsets = [e[0] for e in entries(b"stco", ">I")] or [e[0] for e in entries(b"co64", ">Q")]
        # 展开每样本文件偏移
        sample_offsets = []
        idx = 0
        for ci, chunk_off in enumerate(offsets):
            per = 1
            for first, n, _desc in stsc:
                if first <= ci + 1:
                    per = n
            pos = chunk_off
            for _ in range(per):
                if idx >= len(sizes):
                    break
                sample_offsets.append(pos)
                pos += sizes[idx]
                idx += 1
        dts_list, t = [], 0
        for count, delta in stts:
            for _ in range(count):
                dts_list.append(t); t += delta
        cto_list = []
        for count, off in ctts:
            cto_list.extend([off] * count)
        def ticks(v):
            return int(round(v * 90000.0 / timescale)) if timescale else v
        samples = []
        for i in range(min(len(sizes), len(sample_offsets), len(dts_list))):
            dts = ticks(dts_list[i])
            pts = dts + (ticks(cto_list[i]) if i < len(cto_list) else 0)
            key = (i + 1 in stss) if stss else True
            samples.append((dts, pts, (sample_offsets[i], sizes[i]), key))
        # stsd 配置
        stsd = find(data, stbl[0], stbl[1], b"stsd")
        track = {"kind": "video" if handler == b"vide" else "audio",
                 "codec": "", "samples": samples, "width": 0, "height": 0}
        if stsd:
            entry_start = stsd[0] + 8
            entry_type = data[entry_start+4:entry_start+8]
            entry_size = struct.unpack(">I", data[entry_start:entry_start+4])[0]
            entry = data[entry_start:entry_start+entry_size]
            if track["kind"] == "video":
                track["width"] = struct.unpack(">H", entry[32:34])[0]
                track["height"] = struct.unpack(">H", entry[34:36])[0]
                for cfg_name, key in ((b"avcC", "avcC"), (b"hvcC", "hvcC")):
                    at = entry.find(cfg_name)
                    if at >= 0:
                        cfg_size = struct.unpack(">I", entry[at-4:at])[0]
                        track[key] = entry[at+4:at-4+cfg_size]
                        track["codec"] = "h264" if key == "avcC" else "hevc"
            else:
                track["codec"] = "aac"
                track["channels"] = struct.unpack(">H", entry[24:26])[0] or 2
                track["sampleRate"] = struct.unpack(">I", entry[32:36])[0] >> 16 or 44100
                at = entry.find(b"\x05")
                # esds 内 AudioSpecificConfig：找 0x05 描述符
                esds_at = entry.find(b"esds")
                if esds_at >= 0:
                    seg = entry[esds_at+4:]
                    for j in range(len(seg) - 2):
                        if seg[j] == 0x05 and seg[j+1] >= 2:
                            track["asc"] = seg[j+2:j+2+seg[j+1]]
                            break
        tracks.append(track)
    return [t for t in tracks if t["samples"]]

def repair_mp4_seek(path):
    """已缓存 remux 文件重排 chunk 布局（moov 前置保持），原地替换。"""
    try:
        tracks = _parse_mp4_tracks(path)
        if not tracks:
            return {"ok": False, "error": "无可修复轨道"}
        class Store(object):
            pass
        store = Store()
        store.fh = open(path, "rb")
        store.pos = sum(s[2][1] for t in tracks for s in t["samples"])
        out = path + ".seekfix.mp4"
        try:
            size = _mux_mp4(tracks, store, out)
        finally:
            store.fh.close()
        os.replace(out, path)
        return {"ok": True, "size": size}
    except Exception as exc:
        # 失败不留 .seekfix.mp4 半成品（原文件未被替换，仍可播）
        try:
            os.remove(path + ".seekfix.mp4")
        except OSError:
            pass
        return {"ok": False, "error": "seek 修复失败：%s" % str(exc)[:160]}


def main():
    global _REQ_NONCE
    logs=io.StringIO()
    # 全 payload nonce：每个结果都带回本次 nonce，前端据此确认
    # 「拿回来的确实是这次调用的结果」，串话一律按协议异常丢弃。
    # 定义在 try 外：req 解析失败的 except 路径也要能发结果。
    def _emit(result):
        result['nonce']=_REQ_NONCE
        print('VH_RESULT='+_dump(result))
    try:
        # --req=<文件>：参数随命令行传，读完即删。Shell.run 的 queryParameters
        # 在本机会被上一次 Python 调用的环境变量串味（自检 / 抓取的 payload 被
        # 下一批搜索继承），所以搜索通道必须显式指定本次的请求文件。
        reqfile=''
        for arg in sys.argv[1:]:
            if arg.startswith('--req='):
                reqfile=arg[6:]
                break
        if reqfile:
            with open(reqfile,'r',encoding='utf-8') as f:
                req=json.loads(f.read())
            try:
                os.unlink(reqfile)
            except Exception:
                pass
        else:
            query=json.loads(os.environ.get('SCRIPTING_QUERY_PARAMETERS','{}'))
            req=json.loads(query['payload'])
        _REQ_NONCE=str(req.get('nonce') or '')
        # 前端每次调用都带上「持久源目录」，批量与单源加载都按它放行。
        _set_extra_roots(req.get('allowDirs') or [])
        # 特殊操作：fetchUrl——不加载源文件，直接抓取 URL 内容返回文本。
        # 用于订阅页面 / 订阅 JSON 抓取（抓取与展开阶段都由前端调用）。
        if req.get('operation')=='fetchUrl':
            url=req['args'][0]
            timeout_sec=float(req.get('timeout') or 15)
            ua=(req.get('http') or {}).get('ua') or DEFAULT_UA
            result={'ok':True,'data':{'text':_fetch_text(url,timeout_sec,ua)},'logs':'','reused':False}
            _emit(result)
            return
        # 后台保活小窗素材落盘：视频以 base64 文本随仓库分发（文本快照进不了二进制），
        # 前端把 .b64 写到 App 根目录后调这里解码成 .mp4。两条路径都必须落在
        # allowDirs 白名单内，且只认 .b64 -> .mp4 这一种形态，不做通用文件写。
        if req.get('operation')=='materializeKeepalive':
            import base64 as _b64
            src=os.path.realpath(str(req['args'][0]))
            dst=os.path.realpath(str(req['args'][1]))
            if not (_src_allowed(src) and _src_allowed(dst)
                    and src.endswith('.b64') and dst.endswith('.mp4')):
                raise ValueError('路径不合法')
            with open(src,'r',encoding='utf-8') as f:
                raw=_b64.b64decode(f.read())
            with open(dst,'wb') as f:
                f.write(raw)
            result={'ok':True,'data':{'size':len(raw)},'logs':'','reused':False}
            _emit(result)
            return
        if req.get('operation')=='remuxTsCache':
            p=os.path.realpath(str(req['args'][0]))
            if not _src_allowed(p):
                raise ValueError('路径不合法')
            out=p+'.remux.mp4'
            r=remux_ts_to_mp4(p,out)
            if r.get('ok'):
                r['path']=out
            result={'ok':True,'data':r,'logs':'','reused':False,'nonce':_REQ_NONCE}
            _emit(result)
            return
        if req.get('operation')=='repairMp4Seek':
            p=os.path.realpath(str(req['args'][0]))
            if not _src_allowed(p):
                raise ValueError('路径不合法')
            r=repair_mp4_seek(p)
            result={'ok':True,'data':r,'logs':'','reused':False,'nonce':_REQ_NONCE}
            _emit(result)
            return
        # PikPak 缓存校验：大小、文件头、moov 时长与轨道编码（路径限 allowDirs）。
        # PikPak 缓存文件校验（短调用）：stat 实际大小 + MP4 顶层盒子走查找 moov，
        # 返回文件头 64 字节 hex 供前端做容器魔数探针。路径必须落在 allowDirs 内。
        if req.get('operation')=='verifyCacheFile':
            p=os.path.realpath(str(req['args'][0]))
            if not _src_allowed(p):
                raise ValueError('路径不合法')
            size=os.path.getsize(p) if os.path.isfile(p) else 0
            head=b''; has_moov=False; has_ftyp=False; duration=0; tracks=[]; boxes=[0]
            def _dur(b):
                if len(b)<20:
                    return 0
                v=b[0]; ts_at=20 if v==1 else 12; dur_at=24 if v==1 else 16
                if len(b)<dur_at+4:
                    return 0
                ts=int.from_bytes(b[ts_at:ts_at+4],'big')
                if ts<=0:
                    return 0
                dur=int.from_bytes(b[dur_at:dur_at+4],'big')
                if v==1:
                    if len(b)<32:
                        return 0
                    dur=dur*4294967296+int.from_bytes(b[28:32],'big')
                return dur/ts
            if size>0:
                with open(p,'rb') as fh:
                    head=fh.read(64)
                    def _walk(start,end,depth,track):
                        nonlocal has_moov,has_ftyp,duration
                        off=start
                        while off+8<=end and boxes[0]<1024 and depth<=8:
                            boxes[0]+=1
                            fh.seek(off); hdr=fh.read(16)
                            if len(hdr)<8:
                                return
                            box_size=int.from_bytes(hdr[0:4],'big'); box_type=hdr[4:8]; head_len=8
                            if box_size==1:
                                if len(hdr)<16 or int.from_bytes(hdr[8:12],'big')>0:
                                    return
                                box_size=int.from_bytes(hdr[12:16],'big'); head_len=16
                            elif box_size==0:
                                box_size=end-off
                            if box_size<head_len or off+box_size>end+8:
                                return
                            body=off+head_len; box_end=min(end,off+box_size)
                            if box_type in (b'ftyp',b'styp'):
                                has_ftyp=True
                            if box_type in (b'moov',b'moof'):
                                has_moov=True
                            if box_type in (b'mvhd',b'mdhd'):
                                fh.seek(body); val=_dur(fh.read(32))
                                if box_type==b'mvhd':
                                    duration=val
                                elif track is not None:
                                    track['duration']=val
                            elif box_type==b'hdlr' and track is not None:
                                fh.seek(body); b=fh.read(12)
                                if len(b)>=12:
                                    track['handler']=b[8:12].decode('latin1')
                            elif box_type==b'stsd' and track is not None:
                                fh.seek(body); b=fh.read(16)
                                if len(b)>=16 and int.from_bytes(b[4:8],'big')>0:
                                    track['codec']=b[12:16].decode('latin1')
                            if box_type in (b'moov',b'trak',b'mdia',b'minf',b'stbl',b'edts',b'dinf',b'udta',b'meta'):
                                child=track
                                if box_type==b'trak':
                                    child={'handler':'','codec':'','duration':0}; tracks.append(child)
                                _walk(body+(4 if box_type==b'meta' else 0),box_end,depth+1,child)
                            off+=box_size
                    _walk(0,size,0,None)
            if not duration and tracks:
                duration=max((t.get('duration') or 0) for t in tracks)
            codecs=[t['codec'] for t in tracks if t.get('codec')]
            is_ts=len(head)>=1 and head[0]==0x47
            result={'ok':True,'data':{'size':size,'headHex':head.hex(),'hasMoov':has_moov,
                'hasFtyp':has_ftyp,'duration':duration,'codecs':codecs,'tracks':tracks,
                'container':'ts' if is_ts else ''},'logs':'','reused':False,'nonce':_REQ_NONCE}
            _emit(result)
            return
        # 源文件自检：确认每个源「读得到」。覆盖安装后源可能搬家或权限变化，
        # 用户只看到「一搜全失败」；这个操作把真实原因（不在白名单 / 不存在 / 打不开）直接列出来。
        if req.get('operation')=='checkSources':
            paths=req['args'][0] or []
            bad=[]
            for item in paths:
                p=os.path.realpath(str(item))
                try:
                    if not _src_allowed(p):
                        bad.append({'path':p,'reason':'不在允许的源目录'})
                    elif not os.path.isfile(p):
                        bad.append({'path':p,'reason':'文件不存在'})
                    else:
                        with open(p,'rb') as fh:
                            fh.read(64)
                except Exception as e:
                    bad.append({'path':str(item),'reason':type(e).__name__+': '+str(e)[:90]})
            roots=[os.path.realpath(os.path.join(ROOT,'sources'))]+list(_EXTRA_SRC_ROOTS)
            result={'ok':True,'data':{'checked':len(paths),'bad':bad,'roots':roots},'logs':'','reused':False}
            _emit(result)
            return
        # 批量抓取：一次 Python 进程内并发拉多个 URL。
        # 展开几百个订阅时逐个起进程会慢到分钟级（iOS 上每次启动开销很大）。
        if req.get('operation')=='fetchMany':
            urls=req['args'][0] or []
            timeout_sec=float(req.get('timeout') or 12)
            conc=int(req.get('concurrency') or 12)
            ua=(req.get('http') or {}).get('ua') or DEFAULT_UA
            def one(u):
                try:return [_fetch_text(u,timeout_sec,ua),None]
                except Exception as e:return [None,type(e).__name__+': '+str(e)]
            if urls:
                with concurrent.futures.ThreadPoolExecutor(max_workers=max(1,min(conc,16))) as ex:
                    pairs=list(ex.map(one,urls))
            else:
                pairs=[]
            result={'ok':True,'data':{'texts':[p[0] for p in pairs],'errors':[p[1] for p in pairs]},'logs':'','reused':False}
            _emit(result)
            return
        # 线程盘点：解释器是跨 runFile 存活，上一批的守护线程若还卡在 socket 上，
        # 下一次调用建线程就会跟它们抢 iOS 的线程名额。前端靠这个操作决定「等多久
        # 再开下一批」。
        if req.get('operation')=='threadStats':
            alive=[t.name for t in threading.enumerate()]
            result={'ok':True,'data':{'active':len(alive),
                                      'search':sum(1 for n in alive if n.startswith('vh-search')),
                                      'names':alive[:20]},'logs':'','reused':False}
            _emit(result)
            return
        # 流式通道自检：只往指定文件写两条阶段标记，不加载任何源、不发任何请求。
        # 真机上「整批 40s 通 0」到底是写盘惹的祸，还是搜索/线程本身，靠这一下分开。
        if req.get('operation')=='liveProbe':
            p=_live_path(req.get('live'))
            written=False
            err=''
            try:
                if not p:
                    raise ValueError('路径不合法：'+str(req.get('live'))[:120])
                with open(p,'w',encoding='utf-8') as f:
                    f.write('')
                _live_mark(p,'start',probe=1)
                _live_mark(p,'done',probe=1)
                written=True
            except Exception as e:
                err=type(e).__name__+': '+str(e)[:160]
            result={'ok':True,'data':{'path':p or '','written':written,'error':err},'logs':'','reused':False}
            _emit(result)
            return
        # 批量搜索：一次 Python 进程内加载多源并并发搜索。
        # 全源搜索若每源各起一次 Python.runFile，上百个源要冷启动上百次（iOS 极慢）。
        # 这里把一次全源搜索收敛成少数几次进程调用；每次调用的 stdout 诊断统一收集。
        if req.get('operation')=='searchMany':
            paths=req['args'][0] or []
            key=req['args'][1] if len(req['args'])>1 else ''
            conc=int(req.get('concurrency') or 6)
            http=req.get('http') or {}
            _apply_proxy_config(http)
            _push_proxy_to_shims()  # 全局代理只推一次，避免并发线程互相覆盖
            # 全源搜索：每个源一个独立「预算」，到点即失败，
            # 绝不让某个死站点拖住整批（原版是 Promise.race + 15s）。这里用
            # 守护线程 + 总截止时间实现同样效果：预算用完直接丢弃未完成的源。
            per=float(req.get('perSourceBudget') or _SEARCH_SOURCE_BUDGET)
            waves=max(1,(len(paths)+max(1,conc)-1)//max(1,conc))
            budget=float(req.get('budget') or (waves*per+2))
            # 单请求封顶 = 预算，且不超过 8s：源自己写 timeout=20 也不生效。
            _set_search_net_limits(min(6.0,per))
            # 流式通道：前端给一个短名，这里清空同名文件再开始追加。
            # 清空必须在这里做（而不是一开始就写空文件）：本轮之前留下的同名
            # 旧行会被前端当成这一批的结果读进去。
            live=_live_path(req.get('live'))
            if live:
                try:
                    os.makedirs(os.path.dirname(live),exist_ok=True)
                    with open(live,'w',encoding='utf-8') as f:
                        f.write('')
                except Exception:
                    live=None
            # 进程活着的第一个痕迹：超时后前端读不到这行，就说明进程根本没跑起来
            # （宿主单队列被上一次调用占着），而不是搜索慢。
            _live_mark(live,'start',n=len(paths),conc=conc,budget=round(budget,1),per=round(per,1))
            buf=io.StringIO()
            with contextlib.redirect_stdout(buf):
                items=_batch_search_deadline(paths,key,http,conc,budget,live) if paths else []
            result={'ok':True,'data':{'results':items,'stats':_BATCH_STATS},'logs':buf.getvalue()[-4000:],'reused':False,'nonce':_REQ_NONCE}
            _emit(result)
            return
        # 校验落在允许的源目录内（项目 sources/ + 前端传的持久目录）。
        path=os.path.realpath(req['sourcePath'])
        if not _src_allowed(path) or not path.endswith(('.py','.json')):
            raise ValueError('源文件不在允许的源目录（.py 或 .json）：'+path)
        with contextlib.redirect_stdout(logs):
            if path.endswith('.json'):
                # .json 是苹果CMS（MacCMS）订阅/源配置，走 cms 适配层。
                with open(path,'r',encoding='utf-8') as f:
                    cfg=json.load(f)
                # website_v2 规则（老站源由 cms.ts 映射成此形态）
                # → 声明式引擎执行。
                if isinstance(cfg,dict) and (cfg.get('schema')=='any.website-source/v2' or cfg.get('type') in ('website_v2','generic_web')):
                    try:
                        import v2_source
                        spider=v2_source.V2Source(cfg,os.path.splitext(os.path.basename(path))[0])
                        reused=False
                    except Exception as e:
                        raise ValueError('website_v2 源初始化失败：%s' % e)
                # 更早版本落盘的 {zhanyuan: {...}} 继续兼容，挂原生执行器。
                elif isinstance(cfg,dict) and cfg.get('zhanyuan') and isinstance(cfg['zhanyuan'],dict):
                    try:
                        import legacy_exec
                        spider=legacy_exec.LegacySpider(cfg['zhanyuan'], name=os.path.splitext(os.path.basename(path))[0])
                        reused=False
                    except Exception as e:
                        raise ValueError('老站源初始化失败：%s' % e)
                else:
                    fallback=os.path.splitext(os.path.basename(path))[0]
                    metas=_expand_metas(cfg,fallback)
                    if not metas:
                        raise ValueError('未解析出可用源：该 JSON 不含 sources/apiyuan/sites/单个站点对象')
                    spider=_CmsSpider(metas[0],cfg)
                    reused=False
            elif vhsession is not None:
                spider,reused=vhsession.get_spider(path,req.get('extend',''))
            else:
                spider,reused=load_direct(path,req.get('extend',''))
            http=req.get('http') or {}
            _apply_proxy_config(http)  # 按源/全局代理开关
            # .py 源走 shims 里的 requests，必须把代理设置推进去才生效。
            _push_proxy_to_shims(os.path.basename(path))
            headers={}
            if http.get('ua'):headers['User-Agent']=http['ua']
            if http.get('referer'):headers['Referer']=http['referer']
            if headers:spider.http=headers
            names={'home':'homeContent','category':'categoryContent','search':'searchContent','detail':'detailContent','play':'playerContent'}
            method=names[req['operation']]
            fn=getattr(spider,method)
            # 按签名截断参数，避免窄签名源 TypeError。
            data=_invoke_adapt(fn,req.get('args',[]))
            # str 返回值先试 JSON 解析。
            data=_coerce_dict(data)
            # 确保 list 字段一定是 list。
            if 'list' in data and not isinstance(data['list'],list):
                data['list']=_normalize_list(data.get('list'))
            # v2 引擎详情返回结构化 episodes；工作台按 TVBox 口径消费
            # vod_play_from / vod_play_url，这里做边界适配（不改引擎返回值）。
            if method=='detailContent' and isinstance(data,dict) and isinstance(data.get('episodes'),list) and not data.get('vod_play_url'):
                _froms=[]
                _urls=[]
                for _line in data['episodes']:
                    if not isinstance(_line,dict):continue
                    _froms.append(_txt(_line.get('line')) or '默认')
                    _eps=[]
                    for _ep in (_line.get('episodes') or []):
                        if not isinstance(_ep,dict):continue
                        _eps.append(_txt(_ep.get('name'))+'$'+_txt(_ep.get('url')))
                    _urls.append('#'.join(_eps))
                data['vod_play_from']='$$$'.join(_froms)
                data['vod_play_url']='$$$'.join(_urls)
            # 详情统一成 TVBox 口径：v2 引擎返回扁平对象，必须包进 list，
            # 否则前端 data.list[0] 恒为 undefined（表现为「详情为空」）。
            if method=='detailContent':
                _err=''
                data,_err=_normalize_detail(data)
                if _err:
                    _why=getattr(spider,'last_error','')
                    logs.write('[diag] '+_err+('；'+_why if _why else '')+'\n')
            # 按 TVBox 规范，首页推荐列表来自
            # homeVideoContent()，homeContent() 通常只返回分类。此前只取
            # homeContent().list，导致大量规范源“有分类无内容”。
            if method=='homeContent' and isinstance(data,dict) and not data.get('list'):
                hv=getattr(spider,'homeVideoContent',None)
                # 只在源真正重写了 homeVideoContent 时才回退：基类实现会转发回
                # homeContent，白拉一次网络请求（也会让有状态源重复计数）。
                try:
                    from base.spider import Spider as _BaseSpider
                    if hv is not None and getattr(hv,'__func__',hv) is _BaseSpider.homeVideoContent:
                        hv=None
                except Exception:
                    pass
                if hv:
                    extra=None
                    for try_args in ([],['','1']):
                        try:
                            extra=_coerce_dict(_invoke_adapt(hv,try_args))
                            break
                        except TypeError:
                            continue
                        except Exception as e:
                            logs.write('[diag] homeVideoContent 失败：%s: %s\n'%(type(e).__name__,e))
                            break
                    if isinstance(extra,dict) and extra.get('list'):
                        data['list']=extra['list']
                        if extra.get('class') and not data.get('class'):
                            data['class']=extra['class']
            # 诊断：category 0 条时打印原始返回结构，方便定位。
            if method=='categoryContent':
                raw_keys=list(data.keys()) if isinstance(data,dict) else type(data).__name__
                list_len=len(data.get('list',[])) if isinstance(data,dict) else 0
                logs.write('[diag] category 返回 keys=%s list_len=%s\n'%(str(raw_keys),str(list_len)))
            # 返回 0 条时补上最近网络状态：区分「源失效」与「被墙/403 需代理」。
            if method in ('homeContent','categoryContent') and not (data.get('list') if isinstance(data,dict) else None):
                try:
                    import _netcore
                    rows=_netcore.net_log(4)
                    if rows:
                        logs.write('[diag] 未取到内容，最近请求：\n'+'\n'.join(rows)+'\n')
                    else:
                        logs.write('[diag] 未取到内容，且源没有发起任何 HTTP 请求（源内部逻辑可能已失效）\n')
                    # 打印最近一次响应体，帮助诊断站点是否返回了空列表/反爬页面。
                    try:
                        body=_netcore.last_body()
                        if body and body.get('text'):
                            snippet=body['text'][:300].replace('\n',' ').replace('\r','')
                            logs.write('[diag] 最近响应: HTTP %s %s\n%s\n'%(
                                str(body.get('status','?')), str(body.get('url',''))[:120], snippet))
                    except Exception:
                        pass
                except Exception:
                    pass
            # playerContent 的 url 可能是相对地址（如 /play/xxx.html），
            # 用源自报的 host 拼绝对地址。
            if method=='playerContent' and isinstance(data,dict):
                url=_txt(data.get('url'))
                base=getattr(spider,'_vh_base_url','')
                if url and base and not url.startswith(('http://','https://','//')):
                    data['url']=base.rstrip('/')+'/'+url.lstrip('/')
                elif url and url.startswith('//'):
                    data['url']='https:'+url
        result={'ok':True,'data':data,'logs':logs.getvalue()[-4000:],'reused':reused}
    except Exception as e:
        result={'ok':False,'error':type(e).__name__+': '+str(e),'logs':logs.getvalue()[-4000:]}
    _emit(result)

# ============ 苹果CMS v10（MacCMS）适配层 ============
# CMS 协议映射：
#   首页/分类  GET <base>?ac=list&pg=N[&t=<tid>]
#   搜索      GET <base>?ac=detail&wd=<关键词>&pg=N
#   详情      GET <base>?ac=detail&ids=<vod_id>
#   播放      选集地址多为集直链，原样下发；站内播放页才二次解析

# 归一时要剥掉的协议参数（与前端 cmsBaseFromApi 的 CMS_QUERY_KEYS 同口径）。
CMS_QUERY_KEYS=frozenset(('ac','ids','wd','pg','t','at','pagesize','page'))
DEFAULT_UA='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
TPL_ALIASES={'wd':('wd','key','keyword','keywords','search','name'),
             'ids':('ids','id','vid','vod_id')}

def _txt(v):
    return '' if v is None else str(v).strip()

def _first(*vals):
    for v in vals:
        if isinstance(v,str) and v.strip():return v.strip()
    return ''

def _decode(raw):
    # 优先 UTF-8，失败依次回退（很多小站是 GBK）。
    for enc in ('utf-8','gbk','latin-1'):
        try:return raw.decode(enc)
        except UnicodeDecodeError:continue
    return raw.decode('utf-8','replace')

def _fetch_text(url,timeout=15,ua=DEFAULT_UA):
    # URL 编码：处理中文路径（如 /dingyue/番号.json）。
    parsed=urllib.parse.urlsplit(_txt(url))
    safe_path=urllib.parse.quote(parsed.path,safe='/')
    full=urllib.parse.urlunsplit((parsed.scheme,parsed.netloc,safe_path,parsed.query,parsed.fragment))
    # Accept-Encoding: identity 避免个别 CDN 的 gzip 响应被截断（IncompleteRead）；
    # 仍截断时重试两次，最后用已读到的部分（JSON 订阅常能靠部分内容解析出大半）。
    last=None
    best_partial=b''
    for attempt in range(5):
        # 后两次换浏览器 UA 与 Connection: close，个别 CDN 对默认 UA/长连接直接断 TLS；
        # 最后一轮 https 降级 http 试一次（订阅文件无敏感数据）。
        target=full
        headers={'User-Agent':ua or DEFAULT_UA,'Accept-Encoding':'identity'}
        if attempt>=2:
            headers={'User-Agent':'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1','Accept-Encoding':'identity','Connection':'close'}
        if attempt==4 and parsed.scheme=='https':
            target=urllib.parse.urlunsplit(('http',parsed.netloc,safe_path,parsed.query,parsed.fragment))
        r=urllib.request.Request(target,headers=headers)
        try:
            body=_open_with_legs(r,timeout)
            # .json 地址返回 HTML 多半是 CDN 拦截/挑战页，换轮次重试而不是当目录页解析。
            if parsed.path.lower().endswith('.json') and body.lstrip().startswith('<') and attempt<4:
                last=ValueError('JSON 地址返回 HTML（疑似拦截页）')
                continue
            return body
        except Exception as e:
            last=e
            # 保留三次里读到最多的一份：后一次可能 0 字节就断，
            # 只留最后一次会把前面已读到的部分也丢掉。
            partial=getattr(e,'partial',None)
            if partial and len(partial)>len(best_partial):
                best_partial=partial
            if not any(x in type(e).__name__+str(e) for x in ('IncompleteRead','UNEXPECTED_EOF','EOF occurred','ConnectionReset','Connection reset','Errno 54','RemoteDisconnected')):
                raise
    if best_partial:
        return _decode(best_partial)
    raise last

def _open_with_legs(request,timeout):
    """按本进程的出口顺序请求，直连失败再换代理（与 shims/_netcore 同口径）。

    按 host 缓存决策，直连成功记 direct，代理成功记 proxy。
    """
    # 从 request 提取 host 查缓存
    try:
        host=urllib.parse.urlparse(request.full_url).hostname or ''
    except Exception:
        host=''
    try:
        import _netcore
        cached=_netcore._policy_get(host)
    except Exception:
        cached=None

    mode=_effective_mode('')
    url=_PROXY_CONFIG['url']
    legs=[]
    if mode=='proxy' and url:
        legs=[url]
    elif mode=='direct' or not url:
        legs=[None]
    else:
        # auto 模式：按 host 缓存决定顺序
        if cached=='proxy':
            legs=[url,None]  # 已知直连不通 → 代理优先
        else:
            legs=[None,url]  # 未知或已知直连 → 直连优先

    last=None
    for idx,leg in enumerate(legs):
        # 直连这一跳且后面还有代理兜底时，缩短超时快速失败
        leg_timeout=timeout
        if leg is None and idx<len(legs)-1:
            leg_timeout=min(timeout,8)
        try:
            with _build_opener(leg).open(request,timeout=leg_timeout) as resp:
                # 成功：写出站记忆
                if host:
                    try:
                        import _netcore
                        _netcore._policy_set(host,'proxy' if leg else 'direct')
                    except Exception:
                        pass
                return _decode(resp.read())
        except urllib.error.HTTPError as e:
            last=e
            if idx<len(legs)-1 and (e.code in (403,451) or e.code>=500):continue
            raise
        except Exception as e:
            last=e
            if idx<len(legs)-1:continue
            raise
    if last is not None:raise last
    raise ValueError('请求失败：没有可用出口')

# ---------------- 基地址 / 请求头归一 ----------------

def normalize_base(raw):
    """把任意「接口地址」归一成可直接拼 ac/pg 的基地址。

    例：http://api.example.com/api.php/provide/vod?ac=detail&wd= → http://api.example.com/api.php/provide/vod
    只剥协议参数，其余 query（token 之类）保留；path 里带 {cate} 模板的拒收。
    """
    s=_txt(raw).strip('\'"')
    if not s:return ''
    if '://' not in s:
        if re.match(r'^[a-z][a-z0-9+.-]*:',s,re.I):return ''
        s='http://'+s
    # 协议后多余的斜杠丢掉（订阅里常见 https:///host/ 这种笔误），
    # 与浏览器 URL 解析的规范化行为保持一致。
    s=re.sub(r'^([a-z][a-z0-9+.-]*:)/+',r'\1//',s,flags=re.I)
    try:
        sp=urllib.parse.urlsplit(s)
    except ValueError:
        return ''
    if sp.scheme not in ('http','https') or not sp.netloc:return ''
    # 主机名合法性：订阅里混着 "http://:https://xx" / "http://@名称 https://xx"
    # 这类脏地址，浏览器 URL 解析直接抛错，这里同样拒收。
    if not re.match(r'^[a-z0-9._-]+(?::\d{1,5})?$',sp.netloc.lower()):return ''
    if '{' in sp.path or '}' in sp.path:return ''
    try:
        pairs=urllib.parse.parse_qsl(sp.query,keep_blank_values=True)
    except ValueError:
        pairs=[]
    kept=[(k,v) for (k,v) in pairs
          if k.lower() not in CMS_QUERY_KEYS and '{' not in k and '}' not in k
          and '{' not in v and '}' not in v]
    return urllib.parse.urlunsplit((sp.scheme,sp.netloc.lower(),sp.path,urllib.parse.urlencode(kept),''))

def _with_params(base,params):
    """在基地址上追加协议参数（已有同名参数先剔除，避免 ac 重复）。"""
    sp=urllib.parse.urlsplit(base)
    try:
        pairs=urllib.parse.parse_qsl(sp.query,keep_blank_values=True)
    except ValueError:
        pairs=[]
    keys=set(k.lower() for k in params)
    pairs=[(k,v) for (k,v) in pairs if k.lower() not in keys]
    pairs+=[(k,str(v)) for k,v in params.items() if v is not None and str(v)!='']
    return urllib.parse.urlunsplit((sp.scheme,sp.netloc,sp.path,urllib.parse.urlencode(pairs),''))

def _has_ac(u):
    s=_txt(u)
    if not s:return False
    try:
        return 'ac' in urllib.parse.parse_qs(urllib.parse.urlsplit(s).query)
    except ValueError:
        return bool(re.search(r'[?&]ac=',s,re.I))

def _api_kind(u):
    """地址类型：ac=标准苹果CMS 协议；tpl=自定义模板（?wd= / ?ids= / 占位符）。

    判据不能只看「有没有 ac」：没有任何查询串的地址是标准基地址（桥自己拼 ac）。
    """
    s=_txt(u)
    if _has_ac(s):return 'ac'
    s2='http:'+s if s.startswith('//') else s
    try:
        q=urllib.parse.urlsplit(s2).query
    except ValueError:
        return 'tpl'
    return 'tpl' if q else 'ac'

def _tpl_swap(url,frm,to):
    """只有半套地址时，把 ?wd= 换成 ?ids=（或反过来）当另一半模板。"""
    s=_txt(url)
    if not s:return ''
    from_al=TPL_ALIASES.get(frm,(frm,))
    to_name=TPL_ALIASES.get(to,(to,))[0]
    out=s
    for a in from_al:
        out=re.sub(r'\{'+re.escape(a)+r'\}',"{"+to_name+"}",out,flags=re.I)
    if out!=s:return out
    s2='http:'+s if s.startswith('//') else s
    try:
        sp=urllib.parse.urlsplit(s2)
        pairs=urllib.parse.parse_qsl(sp.query,keep_blank_values=True)
    except ValueError:
        return ''
    hit=False
    new=[]
    for k,v in pairs:
        if not hit and _txt(v)=='' and k.lower() in from_al:
            new.append((to_name,v));hit=True
        else:
            new.append((k,v))
    if not hit:return ''
    return urllib.parse.urlunsplit((sp.scheme,sp.netloc,sp.path,urllib.parse.urlencode(new),''))

def _tpl_url(tpl,key,value,pg=1):
    """把自定义接口模板拼成可请求的 URL。

    两种写法都支持：
      1) 占位符：.../search.php?wd={wd} / .../detail.php?ids={ids}&pg={pg}
      2) 空值参数（订阅里的「官链」多为这种）：.../iyf.php?wd= → 值接在末尾
    """
    s=_txt(tpl).strip('\'"')
    if not s:return ''
    if '://' not in s:
        if re.match(r'^[a-z][a-z0-9+.-]*:',s,re.I):return ''
        s='http://'+s.lstrip('/')
    try:
        sp=urllib.parse.urlsplit(s)
    except ValueError:
        return ''
    if sp.scheme not in ('http','https') or not sp.netloc:return ''
    raw=_txt(value)
    if not raw:return ''
    quoted=urllib.parse.quote(raw,safe='')
    if '{' in s:
        out=s
        for alias in TPL_ALIASES.get(key,(key,)):
            out=re.sub(r'\{'+re.escape(alias)+r'\}',quoted,out,flags=re.I)
        out=re.sub(r'\{(?:pg|page)\}',str(int(pg or 1)),out,flags=re.I)
        if '{' in out or '}' in out:return ''
        return urllib.parse.urldefrag(out)[0]
    try:
        pairs=urllib.parse.parse_qsl(sp.query,keep_blank_values=True)
    except ValueError:
        pairs=[]
    aliases=tuple(a.lower() for a in TPL_ALIASES.get(key,(key,)))
    filled=False
    out_pairs=[]
    for k,v in pairs:
        if not filled and k.lower() in aliases and _txt(v)=='':
            out_pairs.append((k,raw));filled=True
        else:
            out_pairs.append((k,v))
    if not filled:
        # 参数名不在别名表里：退而填「最后一个空值参数」。
        for i in range(len(out_pairs)-1,-1,-1):
            if _txt(out_pairs[i][1])=='':
                out_pairs[i]=(out_pairs[i][0],raw);filled=True;break
    if not filled:out_pairs.append((key,raw))
    return urllib.parse.urlunsplit((sp.scheme,sp.netloc,sp.path,urllib.parse.urlencode(out_pairs),''))

def _mk_headers(ua,referer):
    # 只收 UA / Referer，避免把订阅里的任意字段当头发出去。
    h={}
    u=_txt(ua);r=_txt(referer)
    if u:h['User-Agent']=u
    if r:h['Referer']=r
    return h or None

def _looks_cms(raw):
    s=_txt(raw)
    if not s:return False
    if '://' not in s and not re.match(r'^[a-z][a-z0-9+.-]*:',s,re.I):
        s='http://'+s.lstrip('/')
    try:
        sp=urllib.parse.urlsplit(s)
    except ValueError:
        return False
    p=(sp.path or '').lower()
    if 'api.php' in p or 'provide/vod' in p:return True
    return _has_ac(s)

def _dy_spec(it):
    """dy 订阅条目（searchurl/detailurl）的请求规格识别。

    返回 {url, search, detail, searchOnly}；识别不出返回 None。
    三种官链变体：纯模板接口 / 双基地址 / 半套地址。
    """
    if not isinstance(it,dict):return None
    s=_first(it.get('searchurl'),it.get('searchUrl'))
    d=_first(it.get('detailurl'),it.get('detailUrl'))
    use_s=bool(s) and re.match(r'^(?:https?:)?//',s,re.I) is not None
    use_d=bool(d) and re.match(r'^(?:https?:)?//',d,re.I) is not None
    if not use_s and not use_d:return None
    s_base=normalize_base(s) if use_s else ''
    d_base=normalize_base(d) if use_d else ''
    s_kind=_api_kind(s) if (use_s and s_base) else ''
    d_kind=_api_kind(d) if (use_d and d_base) else ''
    if not s_base and not d_base:return None
    if not s_base:
        if d_kind=='tpl':
            return {'url':d_base,'search':_tpl_swap(d,'ids','wd'),'detail':d,'searchOnly':True}
        return {'url':d_base,'search':'','detail':'','searchOnly':False}
    if not d_base:
        if s_kind=='tpl':
            return {'url':s_base,'search':s,'detail':_tpl_swap(s,'wd','ids'),'searchOnly':True}
        return {'url':s_base,'search':'','detail':'','searchOnly':False}
    if s_kind=='tpl' and d_kind=='tpl':
        return {'url':s_base,'search':s,'detail':d,'searchOnly':True}
    # 优先用带 ac 的搜索基地址（支持 ac=list 与 ac=detail&wd=）；
    # 详情地址指向另一个别名时单独作为模板覆盖。
    base=s_base if s_kind=='ac' else d_base
    spec={'url':base,'search':s if s_kind=='tpl' else '','detail':d if d_kind=='tpl' else '','searchOnly':False}
    if s_kind=='ac' and d_kind=='ac' and s_base!=d_base:spec['detail']=d
    return spec

def _expand_metas(data,fallback='CMS 源'):
    """把订阅/配置展开成可直接请求的源清单（与前端 expandCmsSources 同口径）。

    识别形态：裸数组 / {apiyuan:[…]} / {sites:[…]} / {sources:[…]} / 单对象 /
    嵌套 {data|config|list}。按基地址去重。
    """
    out=[];seen=set()
    def push(name,api,ua,referer,tpl=None):
        base=normalize_base(api)
        if not base:return
        key=base.lower()
        if key in seen:return
        seen.add(key)
        m={'name':_txt(name) or fallback,'url':base}
        h=_mk_headers(ua,referer)
        if h:m['headers']=h
        if tpl:
            if tpl.get('search'):m['cmsSearch']=tpl['search']
            if tpl.get('detail'):m['cmsDetail']=tpl['detail']
            if tpl.get('searchOnly'):m['cmsSearchOnly']=True
        out.append(m)
    def restore(it):
        s=_first(it.get('cmsSearch'));d=_first(it.get('cmsDetail'))
        if not s and not d:return None
        return {'search':s,'detail':d,'searchOnly':it.get('cmsSearchOnly') is True}
    def push_dy(it,idx,multi):
        if not isinstance(it,dict):return
        spec=_dy_spec(it)
        api=(spec or {}).get('url') or _first(it.get('detailurl'),it.get('searchurl'),it.get('api'),it.get('url'))
        name=_first(it.get('name'),it.get('title')) or ((fallback+str(idx+1)) if (multi and idx is not None) else fallback)
        push(name,api,_first(it.get('detailua'),it.get('searchua'),it.get('ua')),
             _first(it.get('detailreferer'),it.get('referer')),spec)
    def push_site(it,idx,multi):
        if not isinstance(it,dict):return
        t=it.get('type')
        if t is not None and _txt(t)!='0':return
        api=_first(it.get('api'),it.get('apiUrl'),it.get('url'))
        if not api:return
        if t is None and not _looks_cms(api):return
        fb=(fallback+str(idx+1)) if (multi and idx is not None) else fallback
        push(_first(it.get('name'),it.get('title')) or fb,api,
             _first(it.get('ua'),it.get('userAgent')),_first(it.get('referer')))
    def push_own(it,idx):
        hd=it.get('headers') if isinstance(it.get('headers'),dict) else {}
        push(_first(it.get('name')) or (fallback+str(idx+1)),it.get('url'),
             _first(hd.get('User-Agent'),hd.get('user-agent')),
             _first(hd.get('Referer'),hd.get('referer')),restore(it))
    def walk(j,depth):
        if j is None or depth>3:return
        if isinstance(j,list):
            multi=len(j)>1
            for i,it in enumerate(j):
                if not isinstance(it,dict):continue
                if it.get('detailurl') or it.get('searchurl'):push_dy(it,i,multi)
                else:push_site(it,i,multi)
            return
        if not isinstance(j,dict):return
        arr=j.get('apiyuan')
        if isinstance(arr,list) and arr:
            multi=len(arr)>1
            for i,it in enumerate(arr):push_dy(it,i,multi)
            return
        arr=j.get('sites') if isinstance(j.get('sites'),list) else (j.get('site') if isinstance(j.get('site'),list) else None)
        if arr:
            multi=len(arr)>1
            for i,it in enumerate(arr):push_site(it,i,multi)
            return
        arr=j.get('sources')
        if isinstance(arr,list):
            for i,it in enumerate(arr):
                if not isinstance(it,dict):continue
                if _txt(it.get('type'))=='cms' and _first(it.get('url')):push_own(it,i)
            return
        if j.get('detailurl') or j.get('searchurl'):
            push_dy(j,None,False);return
        if j.get('api') and (j.get('type') is None or _txt(j.get('type'))=='0'):
            push_site(j,None,False);return
        if _txt(j.get('type'))=='cms' and _first(j.get('url')):
            push_own(j,None);return
        for k in ('data','config','list'):
            if isinstance(j.get(k),(dict,list)):walk(j[k],depth+1)
    walk(data,0)
    return out

# ---------------- 列表 / 详情归一 ----------------

def _pg_int(v):
    try:return max(1,int(str(v).strip()))
    except (TypeError,ValueError):return 1

def _page_meta(res,pg):
    page=_pg_int(res.get('page') or pg)
    try:total=int(res.get('total') or 0)
    except (TypeError,ValueError):total=0
    pcount=res.get('pagecount')
    if pcount is None:
        try:limit=int(res.get('limit') or 0)
        except (TypeError,ValueError):limit=0
        pcount=(int(total/limit)+1) if (total and limit) else 1
    try:pcount=int(pcount)
    except (TypeError,ValueError):pcount=1
    return page,max(1,pcount),total

def _norm_categories(cls):
    out=[]
    if isinstance(cls,dict):cls=[cls]
    if not isinstance(cls,(list,tuple)):return out
    for it in cls:
        if not isinstance(it,dict):continue
        tid=it.get('type_id',it.get('id'))
        if tid is None or _txt(tid)=='':continue
        out.append({'type_id':_txt(tid),'type_name':_txt(it.get('type_name') or it.get('name'))})
    return out

def _norm_list(lst):
    """统一成前端渲染需要的四个字段，其余字段原样保留。"""
    out=[]
    if not isinstance(lst,(list,tuple)):return out
    for it in lst:
        if not isinstance(it,dict):continue
        vid=it.get('vod_id',it.get('id'))
        if vid is None or _txt(vid)=='':continue
        item=dict(it)
        item['vod_id']=_txt(vid)
        item['vod_name']=_txt(it.get('vod_name') or it.get('name'))
        item['vod_pic']=_txt(it.get('vod_pic') or it.get('pic'))
        item['vod_remarks']=_txt(it.get('vod_remarks') or it.get('remarks'))
        out.append(item)
    return out

# 站点拒绝/出错时常见的 JSON 信封：{"code":1002,"msg":"..."}，没有 list。
_SEARCH_FORBID_RE=re.compile(r'forbid|not\s*allowed|not\s*support|unsupported|disabled?|禁止|不支持|未开放|不允许',re.I)

def _api_msg(res):
    if not isinstance(res,dict):return ''
    if res.get('list') is not None:return ''
    msg=res.get('msg')
    return _txt(msg)

# ---------------- 播放：直链判定 / 播放页二次解析 ----------------

_MEDIA_EXT_RE=re.compile(r'\.(?:m3u8|mp4|flv|ts|mkv|m4v|mov|webm|avi|mpd)(?=$|[?#&;])',re.I)
# 官方视频平台页面不含可直链播放的媒体地址，需要「官解」——这里只做识别给出准确提示。
_OFFICIAL_HOSTS=('v.qq.com','film.qq.com','m.v.qq.com','iqiyi.com','iq.com','youku.com','tudou.com',
                 'mgtv.com','bilibili.com','b23.tv','sohu.com','ixigua.com','le.com','pptv.com','1905.com','acfun.cn')
_IFRAME_RE=re.compile(r'''<iframe[^>]+src\s*=\s*["']([^"']+)["']''',re.I)
_VIDEO_SRC_RE=re.compile(r'''<(?:video|source)[^>]+src\s*=\s*["']([^"']+)["']''',re.I)
_PLAYER_FIELD_RE=re.compile(r'''(?:url|src|source|file|playUrl|videoUrl|m3u8)\s*[:=]\s*["']([^"']+)["']''',re.I)
_MEDIA_TEXT_RE=re.compile(r'''(https?://[^\s"'<>\\]+\.(?:m3u8|mp4|flv|ts|mkv|mpd)[^\s"'<>\\]*)''',re.I)

def _is_media_url(url):
    return bool(_MEDIA_EXT_RE.search(_txt(url)))

def _official_platform(url):
    try:host=(urllib.parse.urlsplit(url).hostname or '').lower()
    except ValueError:return ''
    for h in _OFFICIAL_HOSTS:
        if host==h or host.endswith('.'+h):return h
    return ''

def _pick_media_from_page(html,page_url):
    text=str(html or '').replace('\\/','/').replace('&amp;','&')
    out=[]
    for pat in (_VIDEO_SRC_RE,_PLAYER_FIELD_RE,_IFRAME_RE,_MEDIA_TEXT_RE):
        for m in pat.finditer(text):
            v=_txt(m.group(1))
            if not v:continue
            if v.startswith('//'):v='https:'+v
            full=urllib.parse.urljoin(page_url,v)
            if _is_media_url(full) and full not in out:out.append(full)
    out.sort(key=lambda u:0 if '.m3u8' in u.lower() else (1 if ('.mp4' in u.lower() or '.flv' in u.lower()) else 2))
    return out

def _origin(base):
    try:sp=urllib.parse.urlsplit(base)
    except ValueError:return ''
    return '%s://%s/'%(sp.scheme,sp.netloc)

def _resolve_play_url(spider,raw,depth=0):
    """把选集地址解析成播放器可直接加载的媒体地址。返回 (media_url,page_url)。"""
    u=_txt(raw)
    if u.startswith('//'):u='https:'+u
    if not u:raise ValueError('该集没有播放地址（可能需换线路或源已失效）')
    if _is_media_url(u):return u,''
    platform=_official_platform(u)
    if platform:
        raise ValueError('该源只提供官方平台页面（%s），需要「官解」接口才能播放；请换用该源的资源站线路'%platform)
    sp=urllib.parse.urlsplit(u)
    if sp.scheme not in ('http','https') or not sp.netloc:
        raise ValueError('该源返回的是内部播放标识「%s」，不是 http 直链（需要该站点专用解析）'%u[:48])
    html=spider._get_text(u)
    if html.lstrip()[:7].upper()=='#EXTM3U':
        return u,''
    found=_pick_media_from_page(html,u)
    if found:return found[0],u
    if depth<1:
        text=html.replace('\\/','/')
        for m in _IFRAME_RE.finditer(text):
            v=_txt(m.group(1))
            if not v:continue
            if v.startswith('//'):v='https:'+v
            full=urllib.parse.urljoin(u,v)
            if full==u:continue
            if urllib.parse.urlsplit(full).scheme not in ('http','https'):continue
            if _is_media_url(full):return full,u
            try:return _resolve_play_url(spider,full,depth+1)
            except ValueError:continue
    raise ValueError('播放页内未找到视频直链（站点可能需要登录/人机校验）：%s'%(sp.netloc or u[:60]))

# ---------------- CMS Spider（对外接口与 .py 源一致） ----------------

class _CmsSpider:
    """把一份苹果CMS 源配置包装成 Spider 接口。

    meta 字段：name / url（基地址）/ headers / cmsSearch（搜索模板）/
    cmsDetail（详情模板）/ cmsSearchOnly（纯模板接口，无 ac=list）。
    """
    def __init__(self,meta,cfg=None):
        self.meta=meta if isinstance(meta,dict) else {}
        self.cfg=cfg or {}
        self.http={}
        self.base=normalize_base(self.meta.get('url'))
        self.tpl_search=_txt(self.meta.get('cmsSearch'))
        self.tpl_detail=_txt(self.meta.get('cmsDetail'))
        self.search_only=(self.meta.get('cmsSearchOnly') is True) or (bool(self.tpl_search) and bool(self.tpl_detail))
    def _headers(self):
        h={'User-Agent':DEFAULT_UA,'Accept':'application/json, text/plain, */*'}
        raw=self.meta.get('headers')
        if isinstance(raw,dict):
            for k,v in raw.items():
                if not isinstance(k,str) or not re.match(r"^[!#$%&'*+.^_`|~0-9A-Za-z-]+$",k):continue
                if isinstance(v,(str,int,float)):
                    for hk in list(h.keys()):
                        if hk.lower()==k.lower():del h[hk]
                    h[k]=str(v)
        # 用户在「请求头」页配置的值优先级最高。
        if self.http.get('User-Agent'):h['User-Agent']=self.http['User-Agent']
        if self.http.get('Referer'):h['Referer']=self.http['Referer']
        return h
    def _get_text(self,url,timeout=15):
        r=urllib.request.Request(url,headers=self._headers())
        try:
            return _open_with_legs(r,timeout)
        except urllib.error.HTTPError as e:
            raise ValueError('站点返回 HTTP %d（%s）'%(e.code,urllib.parse.urlsplit(url).netloc))
    def _get_json(self,url,timeout=15):
        text=self._get_text(url,timeout)
        try:return json.loads(text)
        except Exception:
            raise ValueError('站点返回了非 JSON 内容（可能是错误页或人机校验）：'+_txt(text)[:120])
    def _coerce(self,j):
        if isinstance(j,dict):return j
        if isinstance(j,list):return {'list':j}
        raise ValueError('站点返回格式异常（期望 JSON 对象）')
    def _check(self,url):
        if not self.base:raise ValueError('CMS 源地址无效：'+_txt(self.meta.get('url')))
        return url
    # ---- Spider 接口 ----
    def homeContent(self,filter=None):
        pg=1
        # 纯模板接口没有 ac=list：首页给空骨架，不发请求。
        if self.search_only:return {'class':[],'list':[],'page':pg,'pagecount':0,'total':0}
        res=self._coerce(self._get_json(self._check(_with_params(self.base,{'ac':'list','pg':pg}))))
        msg=_api_msg(res)
        if msg:raise ValueError('站点返回错误：'+msg)
        page,pcount,total=_page_meta(res,pg)
        return {'class':_norm_categories(res.get('class')),'list':_norm_list(res.get('list')),
                'page':page,'pagecount':pcount,'total':total}
    def categoryContent(self,tid,pg=1,filter=False,filter_extend=None):
        tid=_txt(tid);pg=_pg_int(pg)
        if not tid:raise ValueError('缺少分类 id（tid）')
        if self.search_only:return {'list':[],'page':pg,'pagecount':0,'total':0}
        res=self._coerce(self._get_json(self._check(_with_params(self.base,{'ac':'list','pg':pg,'t':tid}))))
        msg=_api_msg(res)
        if msg:raise ValueError('站点返回错误：'+msg)
        page,pcount,total=_page_meta(res,pg)
        return {'list':_norm_list(res.get('list')),'page':page,'pagecount':pcount,'total':total}
    def searchContent(self,keyword,quick=False,pg=1):
        key=_txt(keyword);pg=_pg_int(pg)
        if not key:raise ValueError('搜索关键词为空')
        if self.tpl_search:
            url=_tpl_url(self.tpl_search,'wd',key,pg)
            if not url:raise ValueError('自定义搜索模板无效：'+self.tpl_search)
            res=self._coerce(self._get_json(url))
        else:
            res=self._coerce(self._get_json(self._check(_with_params(self.base,{'ac':'detail','wd':key,'pg':pg}))))
        msg=_api_msg(res)
        if msg:
            # 站点明确禁止关键词搜索 → 这是「源没有搜索能力」，不是「搜了没结果」。
            if _SEARCH_FORBID_RE.search(msg):raise ValueError('该源不支持关键词搜索：'+msg)
            raise ValueError('站点返回错误：'+msg)
        page,pcount,total=_page_meta(res,pg)
        return {'list':_norm_list(res.get('list')),'page':page,'pagecount':pcount,'total':total}
    def detailContent(self,ids):
        vod_id=_txt(ids[0] if isinstance(ids,(list,tuple)) and ids else ids)
        if not vod_id:raise ValueError('缺少影片 id')
        if self.tpl_detail:
            url=_tpl_url(self.tpl_detail,'ids',vod_id)
            if not url:raise ValueError('自定义详情模板无效：'+self.tpl_detail)
            res=self._coerce(self._get_json(url))
        else:
            res=self._coerce(self._get_json(self._check(_with_params(self.base,{'ac':'detail','ids':vod_id}))))
        msg=_api_msg(res)
        if msg:raise ValueError('站点返回错误：'+msg)
        lst=res.get('list')
        if isinstance(lst,dict):lst=[lst]
        if not isinstance(lst,(list,tuple)) or not lst:
            raise ValueError('未找到该影片（可能已下架或被站点限制）')
        item=dict(lst[0])
        # 保留 vod_play_from / vod_play_url 原样，前端 parseEpisodes 直接消费。
        if not _txt(item.get('vod_name')):item['vod_name']='未命名影片'
        if not _txt(item.get('vod_id')):item['vod_id']=vod_id
        return {'list':[item]}
    def playerContent(self,flag,id,vip=None):
        raw=_txt(id) or _txt(flag)
        if '$' in raw:raw=raw.split('$',1)[1].strip()
        if not raw:raise ValueError('该集没有播放地址（可能需换线路或源已失效）')
        url,page=_resolve_play_url(self,raw)
        hdr={}
        if self.base:hdr['Referer']=_origin(self.base)
        if page:hdr['Referer']=_origin(page)
        ua=self._headers().get('User-Agent')
        if ua:hdr['User-Agent']=ua
        return {'url':url,'header':hdr,'parse':0}

main()
