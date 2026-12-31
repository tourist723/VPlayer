#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""开源前隐私体检（CI 门禁）：扫**已跟踪文件**里的本机痕迹、真实站点与凭据形态。

口径（本项目的清洗约定）：
  · 必清：本机绝对路径、Windows / macOS 用户名、真实站点域名、真实源名、
          源库规模数字、真实局域网地址、密钥与令牌、私有工程的内部路径与模块名、
          第三方社区渠道名、开发期版本号；
  · 保留：通用示例（`example.com`、`127.0.0.1`、`192.168.1.100`、`<盘>:\\VideoHub-Demo`）。
  · 文件名也在检查范围内：路径里不许出现私有工程名、旧模块名或第三方项目名。

设计取舍：
  1) 这是**关键词黑名单**，不是万能的。新增的泄漏形态要往 PATTERNS 里补，
     每次补都要顺手复核 ALLOW —— 过长的白名单会把真泄漏一起滤掉。
  2) **真实站点名一律不进仓库**（仓库卫生铁律）。这类名单属于「本机口径」，
     用 `--extra` 指向仓库外的一行一条正则文件（该文件不入库），
     默认只跑通用规则，避免体检工具自己变成泄漏源。

用法：
    python tools/scan_privacy.py [目录]            # 默认扫本仓库已跟踪文件
    python tools/scan_privacy.py --all             # 扫工作区全部文本文件（清洗前摸底）
    python tools/scan_privacy.py --extra D:\\private\\privacy-extra.txt
退出码：0 = 未命中；1 = 命中；2 = 参数或环境错误。
"""
import argparse
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# (名字, 正则, 说明)
PATTERNS = [
    # ---- 本机痕迹（与本机/开发者身份绑定，任何情况下都不该出现）----
    ("用户名路径", re.compile(r"[A-Za-z]:[\\/]{1,4}Users[\\/]{1,4}(?!preview[\\/]|<|%|`|\.|u[\\/])[A-Za-z0-9._-]+"),
     "暴露本机 Windows 用户名"),
    ("用户主目录", re.compile(r"/Users/(?!<|\$|example|shared)[A-Za-z0-9._-]+/"),
     "暴露本机 macOS 用户名"),
    ("开发工具目录", re.compile(r"\.(?:workbuddy|trae|cursor|claude)[\\/]"),
     "开发工具链目录（不属于本产品）"),
    ("真实安装路径", re.compile(r"[Pp]rogram\s+File(?![s])"), "本机安装目录名（不是 Program Files）"),
    ("真实安装目录", re.compile(r"[A-Za-z]:[\\/]{1,4}[Vv]ideohub[\\/]{1,4}(?!Data|data|_|Sources|sources)[A-Za-z]"),
     "本机安装目录"),
    ("开发盘路径", re.compile(r"[A-Za-z]:[\\/]{1,4}(?:Hub|Downloads|Desktop|Documents|Code|Projects)[\\/]"),
     "本机开发/下载目录"),

    # ---- 私有工程与第三方渠道（注释里最容易漏的一类）----
    ("私有工程路径", re.compile(r"VideoHub[\s/]+(?:dist|apps|src|services|lib|base)/"),
     "引用了私有工程的内部路径"),
    ("私有模块名", re.compile(r"\b(?:dy-zhanyuan|ws2|cms-import|spider_runner)\.(?:js|py)\b"),
     "引用了私有工程的文件名"),
    # 不带扩展名也会漏：注释里单独写模块名同样要拦。
    ("私有模块名裸写", re.compile(r"\b(?:spider_runner|_find_spider_class|dy-zhanyuan|ws2|cms-import)\b"),
     "引用了私有工程的模块名（不带扩展名）"),
    # 「移植自 / 复刻自 某项目」直接暴露代码来历。
    ("项目移植表述", re.compile(r"(?:移植|复刻|对齐|参考)\s*(?:自\s*)?(?:tourist723/)?VideoHub(?!-Demo)"),
     "注释/文档写明代码来自别的工程"),
    ("社区渠道名", re.compile(r"\bdy\s*社区|订阅广场|社区订阅|源社区"), "第三方社区/渠道名"),
    # 调试注释里顺手写的真实源站名/线路名/别家脚本名/代理软件名（探针曾漏判）。
    ("真实源站名", re.compile(r"\u516b\u6212|\u9ad8\u6e05\u0074\u0074|\u72ec\u64ad\u5e93|\u91d1\u9e70\u8d44\u6e90|\u4eba\u4eba\u5f71\u89c6|\u9ed1\u6843|\u5c0f\u679c\u5f71\u89c6"), "注释/文档写了真实源站或别家脚本名"),
    ("代理软件名", re.compile(r"(?i)\bcla" + r"sh(?:\s*mi)?\b"), "写明了使用者具体的代理软件"),
    ("真机时间戳", re.compile(r"真机\s*\d{1,2}:\d{2}"), "注释里带真机调试的具体时刻"),
    # ---- 本轮新增面：直播聚合 / 音源 / 网盘分享 / 社区渠道 ----
    # 直播只兼容用户自带订阅，聚合项目名与地址一律不进仓库（地址另由域名规则拦）。
    ("直播聚合项目", re.compile(r"(?i)iptv-org|burningc4|chinese-iptv|freetv|iptv-web|wangjiayun"), "写明了第三方直播聚合项目"),
    ("社区渠道扩展", re.compile(r"(?i)\btelegram\b|t\.me/|TG\s*群|\u9b54\u8681"), "第三方社区/群组渠道名"),
    ("音源名", re.compile(r"(?i)\u661f\u6d77\u97f3\u6e90|fish\s*\u97f3\u6e90|lx-music|\u843d\u96ea\u97f3\u6e90"), "写明了具体第三方音源"),
    # 音乐模块已并入 VPlayer，旧独立脚本名在 UI/注释/文档里一律不许再出现。
    ("旧音乐脚本名", re.compile(r"(?i)\u97f3\u60a6|\u0079\u0069\u006e\u0079\u0075\u0065"), "已并入 VPlayer 的旧音乐脚本名痕迹"),
    # 网盘协议域名可保留，真实分享 ID（长串）不可；测试夹具用短 ID。
    ("网盘分享链接", re.compile(r"mypikpak\.(?:com|net)/s/[A-Za-z0-9_-]{10,}"), "真实网盘分享链接"),
    ("磁链", re.compile(r"magnet:\?xt=urn:btih:[0-9a-fA-F]{40}"), "真实磁力链接（顺序夹具除外）"),
    # ---- 个人标识与凭据赋值 ----
    ("邮箱", re.compile(r"[A-Za-z0-9._%+-]+@(?!example\.|[A-Za-z0-9.-]+\.(?:test|example|invalid)\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}"), "个人邮箱地址"),
    ("手机号", re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)"), "个人手机号"),
    ("UUID", re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"), "设备/会话 UUID"),
    ("令牌赋值", re.compile(r"(?i)bearer\s+[A-Za-z0-9._-]{16,}|(?:refresh|access|captcha)_token\s*[:=]\s*['\"][A-Za-z0-9._-]{12,}"), "令牌字面值"),
    # ---- 日志 / 截图 / 迭代痕迹 ----
    ("日志时刻", re.compile(r"真机日志\s*[（(]\s*\d{1,2}:\d{2}"), "注释里带诊断日志的具体时刻"),
    ("截图文件名", re.compile(r"IMG_\d{3,}|photo-[0-9A-Fa-f-]{8,}"), "截图文件名痕迹"),
    ("迭代编号", re.compile(r"原型\s*\d+|测试\s*\d{2,}"), "开发期迭代编号"),
    # ---- 真人口径规模（频道数/搜索进度同源库规模口径）----
    ("频道规模", re.compile(r"\b\d{3,}\s*个?(?:频道|直播源)"), "描述真实直播频道规模"),
    ("搜索进度实数", re.compile(r"全源搜索\s*\d+\s*/\s*\d+"), "真实全源搜索进度数字"),

    # ---- 开发期版本号（会暴露迭代历史）----
    # 首版 1.0.0 与 shim 的 __version__ 在 ALLOW 里放行。
    ("开发版本号", re.compile(r"(?<![\d.])(?:0\.[0-9]{1,2}|1\.[1-9][0-9]*)\.[0-9]{1,2}(?![\d.])"),
     "开发期版本号（暴露迭代历史）"),
    # 192.168.0/1.x 是文档与测试里的通用示例网段；其余网段视为真实地址。
    # 10.x / 172.16-31 是 RFC1918，夹具里大量使用，不纳入黑名单（误报会把门禁变成噪音）。
    ("局域网地址", re.compile(r"\b192\.168\.(?!0\.|1\.)\d{1,3}\.\d{1,3}\b"), "非示例网段的真实局域网地址"),

    # ---- 真实站点（域名形态；示例域名在 ALLOW 里放行）----
    ("HTTP 域名", re.compile(r"https?://[A-Za-z0-9.-]+"), "真实站点地址（示例域名除外）"),

    # ---- 真人口径的规模数字（等效于泄漏源库清单规模）----
    # 「一次导入 10 个源」这类假设性小数字不是泄漏，只报 >= 20 的
    ("源库规模", re.compile(r"\b(?:2\d|[3-9]\d|\d{3,4})\s*个(?:已注册)?(?:py|v2)?源"), "描述真实源库数量"),
    ("源库规模2", re.compile(r"已注册源[^，。]{0,6}\d{2,4}|\d{2,4}\s*个已注册"), "描述真实源库数量"),

    # ---- 凭据形态（哪怕示例也阻断提交）----
    ("私钥", re.compile(r"-----BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY-----"), "私钥正文"),
    ("GitHub 令牌", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}"), "GitHub 访问令牌"),
    ("通用 API Key", re.compile(r"\bsk-[A-Za-z0-9]{20,}"), "API Key 形态"),
]

# 允许的域名（通用示例 / 必要引用，不是真实站点）
ALLOW_DOMAINS = [
    "example.com", "example.org", "example.net", "example.edu",
    "localhost", "127.0.0.1", "0.0.0.0", "::1",
    # 公开的 HLS 测试流（Big Buck Bunny，内置示例源用它验证播放链路）
    "test-streams.mux.dev",
    # 仓库地址、文档规范等必要引用
    "github.com", "raw.githubusercontent.com", "docs.qq.com", "scripting.fun",
    # 公开出口 IP 查询服务（只取 IP 做路线哈希，不上传任何用户数据）
    "api.ipify.org", "ifconfig.me", "icanhazip.com",
    "w3.org", "schemas.android.com", "schemas.apple.com", "schemas.microsoft.com",
    # PikPak 分享解析的公开服务域名（功能区协议端点，非用户分享链接）
    "mypikpak.com", "mypikpak.net",
    # 音乐搜索的公开平台接口域名（只搜歌名/歌手，播放地址由用户导入的音源解析）
    "music.163.com", "163cn.tv", "search.kuwo.cn", "img1.kuwo.cn", "c.y.qq.com",
    "y.qq.com", "y.gtimg.cn", "songsearch.kugou.com", "www.kugou.com",
    "jadeite.migu.cn", "music.migu.cn", "app.c.nf.migu.cn", "d.musicapp.migu.cn", "antiserver.kuwo.cn",
    "hotword.kuwo.cn", "lyrics.kugou.com",
    "wapi.kuwo.cn", "kbangserver.kuwo.cn", "nplserver.kuwo.cn",
    "mobilecdn.kugou.com", "qpic.y.qq.com",
]

# 允许的「占位写法」：文档里说明规则的例子，不是可访问地址
PLACEHOLDER_HOSTS = {"host", "hostname", "xx", "xxx", "...", "…", "a", "b", "c", "url", "domain", "ip"}

_ALLOWED_TLDS = (".example", ".test", ".invalid", ".localhost")


def _allowed_host(host):
    if not host:
        return True  # 解析不出主机名的（畸形串、纯占位写法）视为占位
    h = host.lower().strip(".")
    if not h:
        return True
    if h in PLACEHOLDER_HOSTS:
        return True
    if h.rsplit(".", 1)[-1:] and h.endswith(_ALLOWED_TLDS):
        return True
    for d in ALLOW_DOMAINS:
        if h == d or h.endswith("." + d):
            return True
    return False


# 允许的路径形态（产品约定/通用示例），命中这些就不报
ALLOW = [
    re.compile(r"C:[\\/]{1,4}Program Files"),
    re.compile(r"C:[\\/]{1,4}Users[\\/]{1,4}(?:preview|<)"),
    re.compile(r"%LOCALAPPDATA%|%APPDATA%|%TEMP%|%USERPROFILE%"),
    re.compile(r"<盘>|<数据盘>"),
    re.compile(r"D:[\\/]{1,4}Apps"),
    # 「每批 24 个源」这类代码常量不是源库规模
    re.compile(r"(?:每批|每次|一块|一个块)\s*\d+\s*个源"),
    # shim 对外声明的 __version__ 要与真实库对齐，不是开发期版本号
    re.compile(r"__version__"),
    # 当前正式发布版本号（定版后同步更新此行），不是开发期版本号
    re.compile(r"1\.(?:1\.[01]|2\.[01]|3\.[01])"),
    # CI 锁定的第三方工具版本（esbuild 解析检查），不是本项目迭代号
    re.compile(r"esbuild@\d+\.\d+\.\d+"),
    # 磁链顺序夹具（0123…/89ab…）是形态测试，不是真实资源
    re.compile(r"btih:(?:0123456789abcdef|89abcdef0123456789)"),
]

# 允许名单只对「路径 / 域名」类规则生效（凭据与用户名一律照报）
ALLOW_RULES = {"真实安装路径", "真实安装目录", "开发盘路径", "HTTP 域名", "局域网地址", "源库规模", "开发版本号", "磁链"}

# 文件名同样要体检：私有工程名、旧模块名、第三方项目名都不该出现在路径里。
NAME_PATTERNS = [
    ("旧模块名", re.compile(r"zhanyuan", re.I), "文件名里还带着旧模块名"),
    ("私有工程名", re.compile(r"videohub-scripting", re.I), "文件名里还带着私有工程名"),
    ("第三方项目名", re.compile(r"hmtomato|wanyuan|iptv-org|burningc4|freetv|telegram", re.I), "文件名里带着第三方项目名"),
    ("旧音乐脚本名", re.compile(r"\u97f3\u60a6|\u0079\u0069\u006e\u0079\u0075\u0065", re.I), "文件名里带着已并入 VPlayer 的旧音乐脚本名"),
    ("截图文件名", re.compile(r"IMG_\d{3,}|photo-[0-9A-Fa-f-]{8,}", re.I), "文件名是截图原名"),
]

TEXT_EXT = (".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".json", ".md", ".html", ".css",
            ".yml", ".yaml", ".txt", ".sh", ".bat", ".ps1", ".spec", ".nsi", ".conf",
            ".psm1", ".xml", ".toml", ".ini", ".csv")

# 这些文件本身就是「说明白哪些能写」的白名单，扫描时跳过其规则表部分即可，
# 但整文件跳过会漏掉真实痕迹，所以只跳过它的 PATTERNS/ALLOW 定义行。
SELF = os.path.join("tools", "scan_privacy.py")


def _host_of(url):
    """从 URL 里取主机名；取不到的（占位写法、带非 ASCII 的畸形串）返回空串。"""
    m = re.match(r"https?://([^/\s?#]*)", url or "")
    if not m:
        return ""
    h = m.group(1)
    if "@" in h:
        h = h.rsplit("@", 1)[-1]
    h = h.split(":")[0]
    if not re.fullmatch(r"[A-Za-z0-9.-]+", h or ""):
        return ""
    return h


def tracked_files(root):
    out = subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True)
    if out.returncode != 0:
        raise RuntimeError("git ls-files 失败（不是 git 仓库？）：%s" % out.stderr.decode("utf-8", "replace"))
    return [x.decode("utf-8", "replace") for x in out.stdout.split(b"\0") if x]


def walk_files(root):
    skip = {".git", "node_modules", "__pycache__", ".venv", ".private", ".screenshots", ".workbuddy"}
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in skip]
        for name in filenames:
            p = os.path.join(dirpath, name)
            rel = os.path.relpath(p, root)
            if os.path.splitext(name)[1].lower() in TEXT_EXT:
                yield rel


def extra_patterns(path):
    """仓库外补充名单：一行一条正则（# 开头为注释）。"""
    pats = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            s = line.strip()
            if not s or s.startswith("#"):
                continue
            pats.append(("补充规则", re.compile(s), "仓库外补充名单：%s" % os.path.basename(path)))
    return pats


def scan_names(files):
    """先扫文件名：路径里的痕迹不看内容也能一眼认出来。"""
    hits = []
    for rel in files:
        norm = rel.replace("\\", "/")
        for name, pat, why in NAME_PATTERNS:
            if pat.search(norm):
                hits.append((rel, 0, name, why, "文件名：" + os.path.basename(norm)))
                break
    return hits


def scan(root, patterns, all_files=False):
    hits = []
    files = list(walk_files(root)) if all_files else tracked_files(root)
    hits.extend(scan_names(files))
    for rel in files:
        p = os.path.join(root, rel)
        if not os.path.isfile(p):
            continue
        if os.path.splitext(rel)[1].lower() not in TEXT_EXT:
            continue
        try:
            text = open(p, encoding="utf-8", errors="ignore").read()
        except OSError:
            continue
        # 工具自身的规则表里必然写着这些正则，跳过它自己的定义段。
        self_file = rel.replace("\\", "/").endswith(SELF.replace("\\", "/"))
        for ln, line in enumerate(text.splitlines(), 1):
            if self_file and (line.strip().startswith('("') or line.strip().startswith("re.compile")):
                continue
            for name, pat, why in patterns:
                if not pat.search(line):
                    continue
                if name == "HTTP 域名":
                    # 逐个地址看主机名：只要有真实站点就报，示例/占位/公开测试流放行。
                    if all(_allowed_host(_host_of(x.group(0))) for x in pat.finditer(line)):
                        continue
                elif name in ALLOW_RULES and any(a.search(line) for a in ALLOW):
                    continue
                hits.append((rel, ln, name, why, line.strip()[:120]))
                break
    return hits


def main():
    ap = argparse.ArgumentParser(description="开源前隐私体检")
    ap.add_argument("repo", nargs="?", default=ROOT, help="目录（默认本脚本所在仓库）")
    ap.add_argument("--extra", help="仓库外补充规则文件（一行一条正则，不入库）")
    ap.add_argument("--all", action="store_true", help="扫工作区全部文本文件（默认只扫已跟踪文件）")
    args = ap.parse_args()

    root = os.path.abspath(args.repo)
    if not os.path.isdir(root):
        print("✗ 目录不存在：%s" % root)
        return 2
    patterns = list(PATTERNS)
    if args.extra:
        if not os.path.isfile(args.extra):
            print("✗ 补充规则文件不存在：%s" % args.extra)
            return 2
        patterns.extend(extra_patterns(args.extra))

    try:
        hits = scan(root, patterns, args.all)
    except RuntimeError as e:
        print("✗ %s" % e)
        return 2

    if not hits:
        print("✓ 未发现隐私痕迹（%d 条规则，%s）"
              % (len(patterns), "工作区全部文件" if args.all else "已跟踪文件"))
        return 0
    print("发现 %d 处：" % len(hits))
    cur = None
    for rel, ln, name, why, text in hits:
        if rel != cur:
            print("\n" + rel)
            cur = rel
        print("  %5d  [%s] %s" % (ln, name, text))
    return 1


if __name__ == "__main__":
    sys.exit(main())
