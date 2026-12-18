# NOTICE

## 关于代码来源

本项目为**独立实现**，代码由本项目作者自行编写，不包含第三方开源项目的源代码，
也不是任何项目的 fork。

部分模块沿用了作者本人其它项目的设计约定与字段语义（例如源加载与实例复用的分层方式、
代理三态的判定顺序、声明式规则的字段命名），这些内容均为作者本人作品，不涉及第三方授权义务。

## 关于协议

本项目实现的以下内容属于**公开的接口约定**，不构成对任何具体实现的复制：

- 苹果CMS v10 的 `ac=list` / `ac=detail` 参数与返回结构；
- TVBox / CatVod Spider 的类名与方法签名（`homeContent` / `categoryContent` / `detailContent` /
  `searchContent` / `playerContent`）；
- `website-source/v2` 声明式规则的字段语义（`searchUrl` / `scrape` 等）。

## 关于 `shims/`

`shims/` 是 iOS Python 沙盒下的标准库替身，为本项目手写实现，**未复制**任何第三方库的源码。

目录名与导入名沿用公开的 API 名称（`requests` / `urllib3` / `bs4` / `lxml` / `pyquery` /
`Crypto` / `curl_cffi` / `cloudscraper`），目的是让按这些库编写的源文件可以直接运行。
接口名属于事实性的 API 名称；如果你把这些 shim 当作上述库的替代品再分发，请自行确认商标与文档引用是否合规。

## 关于示例源

`sources/demo.py` 是**离线示例**：条目为虚构数据，播放地址指向公开的 HLS 测试流（Mux 的
Big Buck Bunny 示例），不含任何影视作品。

本仓库不包含任何真实站点源、站点域名或内容清单。使用者自行导入的源及其指向的内容，
其合法性与授权状态由使用者自行核实（见 [DISCLAIMER.md](DISCLAIMER.md)）。
