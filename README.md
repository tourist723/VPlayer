# VPlayer

**1.0.5** · 在 iPhone / iPad 的 [Scripting](https://scripting.fun) 里运行一个影视源播放应用：导入 `.py` / `.json` 源，
浏览、搜索、选集、原生播放，全程不需要电脑和服务器。

- 运行环境：iOS + Scripting（嵌入式 Python 3）
- 许可：MIT（见 [LICENSE](LICENSE)）
- 本仓库是公开演示仓库，只包含演示代码；实际在用的源与配置都只留在你自己的手机上

> **本项目不提供、不托管、不分发任何影视内容，也不内置任何真实站点源。**
> 内置源是一个完全离线的示例源；真实源由使用者自行导入，只保存在本机。
> 使用前请先读 [DISCLAIMER.md](DISCLAIMER.md)。

## 这个项目是什么

一层**协议兼容层**加一套自己写的界面：把 TVBox / 苹果CMS / `website_v2` 这类公开的源定义跑起来，
在 iPhone 上直接看、直接换源，不用装 TVBox、不用架服务器、不用连电脑。

它**不是**内容平台：没有片库、没有订阅推荐、没有账号体系，也不带任何站点清单。

## 能做什么

- 导入 `.py` / `.js` / `.json` 源文件；一份订阅或站点合集里的多个站点会展开成多个源
  （含嵌套子合集、对象映射、分组映射等常见合集形态，重复站点自动去重）。
- 导入订阅链接：苹果CMS 直链、单份 `website_v2` 规则、订阅/合集地址，支持一次贴多行。
- 直播：导入 `.m3u` / `.txt` 直播源（文件或链接，合集里带的直播引用也会自动进来），
  频道按分组展示、可搜索、可收藏，多线路自动选活线也可手动切换，系统播放器播放，支持画中画与切后台自动进。
- 首页分类浏览、单源搜索、全源并发搜索；同一部片子跨源命中时合并成一张卡，详情页里可换源。
- 多线路选集、原生播放、倍速、自动下一集、按剧集续播；播放优先起播，起播后再预缓冲，
  并行预热播放连接。剧集分页按设备自适应：手机每页 48 集，iPad 每页 96 集、每行更多；
  搜索结果同样按屏幕宽度排布（手机双列、iPad 多列，每页 32 部）。
- 源库置顶：★ 标住的源在全源搜索里先搜，源站列表里也排最前。
- 搜索历史与追剧：搜过的词成排展示、点词直接全源搜索，可一键清除；详情页与播放器里
  可收藏追剧，记住上次播放的集数与线路，首页「追剧」段整条可点、直达详情并定位到上次那集。
- 选源与测试：搜索区「选源」抽屉就地换源，「测试」拉当前源首页内容（有内容进结果页，
  只有分类进分类页）。
- 源站链接：源导入落库后自动从正文解析源站链接，源库「源链接」抽屉集中列出
  （同一站点自动去重，点链接用系统浏览器打开主页）；可收藏站点、粘贴链接收藏，
  清单可分类导出/导入（我的收藏 / 脚本源站），导入的无对应源站点置顶并带「!」提醒。
- 后台保活：全源搜索与导入链接时优先用系统后台音频保活，不可用时自动改用
  静音小窗（画中画）保活，切后台/熄屏任务继续（固定自动，无需设置）。
- 混合网络通道：CMS 源走宿主原生 fetch（浏览器级 TLS 指纹，连通性更好），
  网络层失败自动回退 Python 通道；Python 源保持原执行方式。订阅抓取等自有请求同理。
- 源标记按网络出口隔离；流量分流交给系统 TUN，脚本内不设代理。
- 源库工具与诊断：展开「全部源」后自检当前源、检查源文件是否齐全可读；设置页看诊断日志与失败原因。

不做的：不内置真实源、不做内容检索之外的分发、不支持 JAR / spider 驱动的源
（只实现 `type=0/1` 苹果CMS v10、`website_v2` 与老站源规则）。

## 安装

[一键导入到 Scripting](https://scripting.fun/import_scripts?urls=%5B%22https%3A%2F%2Fgithub.com%2Ftourist723%2FVPlayer%22%5D)

点上面的链接可直接导入到 Scripting；本仓库已按 Scripting 官方发布规范打 `scripting-script` topic，会被官方发现索引自动收录（第三方条目）。

### 远程脚本（推荐，自动更新）

1. iPhone 安装 [Scripting](https://scripting.fun)。
2. 在 Scripting 的脚本设置里添加远程脚本源，地址填本仓库：
   `https://github.com/tourist723/VPlayer`
3. Scripting 会从仓库默认分支拉取脚本（根目录 `script.json` + `index.tsx`），
   并按远程源的自动更新间隔同步新版本；导入的源存在 App 根目录，更新脚本不会丢失。

### 手动安装

1. 把 `index.tsx`、`script.json` 及同目录的 `.ts` / `.py` / `shims/` / `sources/` 一起放进 Scripting 的脚本目录
   （或直接装发布包 `VPlayer-1.0.5.zip`）。
2. 点脚本图标运行。首次启动会把内置示例源写进 `文件 App → Scripting → VPlayer → sources`。
3. 要接自己的源：源库点「导入源」展开抽屉，选导入源文件或导入链接（链接填好后点「确认」）。导入的源只在你手机上，不进仓库，也不会因为覆盖安装丢失。

## 使用说明

- **导入源**：源库「导入源」选文件或填链接；订阅/合集自动展开，直播引用进「直播」。
- **搜索播放**：搜当前源，或全源搜索合并同名剧；点剧名选源站、选集播放，播放中可换源续播。长任务自动后台保活。
- **历史与追剧**：搜索历史点词复搜、「清除」清空；收藏的剧在首页「追剧」段，点开定位到上次播放的集。
- **直播**：「直播」导入 `.m3u` / `.txt` 文件或链接，点频道播放，多线路可切换。
- **源链接**：自动解析各源的源站链接，可收藏、导入/导出清单。
- **源库工具**：自检、检查、去重、重置、全删在「全部源」展开后；分享源库打包全部源发给对方导入。
- **排查**：看设置页诊断日志；源连不上先检查系统代理。

## 代理

iOS 上代理只有 TUN 模式：开启后全部流量在系统层被接管分流，脚本内再设代理地址没有意义，所以本脚本不提供代理设置。直连/代理的区分靠代理软件自己的规则（仓库里的 `proxy-rules.conf` 是规则骨架模板，不含真实站点清单）。源的连通标记按网络出口分开记，开关代理互不污染。

## 代码结构

| 文件 | 职责 |
| --- | --- |
| `index.tsx` | 应用 UI：首页 / 源库 / 直播 / 设置四个 Tab（诊断日志、关于与使用说明在设置页），阶段互斥渲染 |
| `live.ts` | 直播源解析纯层（M3U / TXT 频道表 / JSON 频道数组），不发网络请求 |
| `bridge.ts` | JS ↔ 嵌入式 Python 桥：注入 UA / Referer，深拷贝返回值 |
| `cms.ts` | 订阅解析纯层（老站源 / 接口源 / 苹果CMS），不发网络请求 |
| `cmsrun.ts` | CMS 前端运行器：与 Python `_CmsSpider` 同口径，经原生 fetch 发请求 |
| `dedupe.ts` | 源去重：名称归一、内容指纹、add / replace / skip 规划 |
| `labels.ts` | 选集标签规范化（剧集名 / 线路名纯函数） |
| `keepalive.ts` | 后台保活决策纯层（音频保活 / 小窗保活 / 关闭） |
| `keepalive_asset.ts` | 小窗保活循环视频（base64 内嵌，首次启用时落盘） |
| `extract.ts` | 源站链接提取纯层（从源正文解析源站域名） |
| `migrate.ts` | 旧名迁移决策纯层（旧数据目录并入 `Documents/VPlayer`、Storage 键更名的搬移计划） |
| `runtime.py` | 源加载与协议调度，识别 `.py` / `.json` / `website_v2`，含诊断日志 |
| `vhsession.py` | 同进程内按 mtime 复用源实例，保住 cookie / token / 缓存 |
| `v2_source.py` | `website_v2` 声明式规则引擎（CSS + XPath） |
| `legacy_exec.py` | 老站源原生执行器（兼容更早落盘的条目） |
| `base/spider.py` | TVBox Spider 基类与网络辅助 |
| `shims/` | iOS 沙盒下的标准库兼容层（requests / bs4 / lxml / Crypto 等） |
| `sources/demo.py` | 内置示例源：离线虚构条目 + 公开 HLS 测试流 |
| `tools/scan_privacy.py` | 发布前隐私体检（本机路径 / 真实域名 / 规模数字 / 凭据） |
| `tests/` | 离线自检，不依赖 iOS、不联网 |

## 本地校验

全部离线，不需要 iPhone、不需要联网：

```bash
python tests/check_runtime.py
python tests/check_shims.py
python tests/check_legacy_rule.py
python tests/check_legacy_shapes.py
node  tests/check_workbench.mjs
node  tests/check_cms.mjs
node  tests/check_live.mjs
node  tests/check_dedupe.mjs
node  tests/check_labels.mjs
node  tests/check_keepalive.mjs
node  tests/check_extract.mjs
node  tests/check_cmsrun.mjs
node  tests/check_share.mjs
node  tests/check_migrate.mjs

python tools/scan_privacy.py    # 发布前体检，必须 0 命中
```

## 隐私与数据

- 仓库里没有真实站点源、站点域名、分流清单，也没有个人路径、账号或凭据。
- 运行时数据只在本机：源文件在 `文件 App → Scripting → VPlayer → sources`，源库条目 / 续播 / 源标记
  在 Scripting 的 Storage。
  源正文只存本地存档目录，不往 Storage 里备份副本；旧版本遗留的备份键会在启动时清理。
  直播频道表在 `Documents/VPlayer/livetv/`，同样不进 iCloud。
- 覆盖安装脚本不会删掉 `Documents/VPlayer`，源文件还在；导入的源的权威副本只存这一处，
  不往脚本容器（iCloud 项下）拷副本。Python 读的是临时目录里的运行副本
  （本机沙盒、不进 iCloud，系统回收后自动从存档重新同步）。旧版本留在脚本容器里的
  导入源会在启动时迁入存档并删掉。
- 旧版本的数据目录会在首次启动时自动迁入 `Documents/VPlayer`（只补缺、不覆盖，失败保留重试），源库与配置不丢。
- 没有远端接口、没有埋点、没有崩溃上报。卸载脚本 + 删掉该目录，数据即清空。

## 免责声明

本项目只做**协议解析与播放**，不提供任何影视内容，也不附带源清单。

- 用什么源、源从哪来、看什么内容，由使用者自行决定并自行承担合规责任。
- 请遵守你所在地区的法律与各站点条款；不要拿它做批量抓取、绕过付费或二次分发。
- 按 MIT「照原样」提供，不附带任何担保；因第三方源产生的纠纷与本项目作者无关。

完整条款见 [DISCLAIMER.md](DISCLAIMER.md)。

## 许可

MIT，见 [LICENSE](LICENSE)。第三方接口与协议说明见 [NOTICE.md](NOTICE.md)。
