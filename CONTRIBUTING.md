# 贡献指南

## 提交前必做

```bash
python tests/check_runtime.py
python tests/check_shims.py
python tests/check_legacy_rule.py
python tests/check_legacy_shapes.py
node  tests/check_workbench.mjs
node  tests/check_cms.mjs
node  tests/check_dedupe.mjs
node  tests/check_labels.mjs
node  tests/check_keepalive.mjs
node  tests/check_extract.mjs
node  tests/check_cmsrun.mjs
node  tests/check_share.mjs
node  tests/check_migrate.mjs
node  tests/check_pikpak.mjs

python tools/scan_privacy.py   # 必须 0 命中
```

测试全部离线，不需要 iOS、不需要联网。隐私体检命中就不要提交，先按输出逐条清掉。

## 三条硬规则

1. **真实站点不进仓库**。源文件、站点域名、订阅链接、音源脚本、分享链接、按实测生成的分流清单都不许提交；
   内置源只能是 `sources/demo.py` 这种离线示例。
2. **不写死本机口径**。路径用 `<盘>:\VPlayer`、`%APPDATA%` 这类占位；示例地址用 `example.com`。
3. **测试要能离线复现**。修 bug 先补一条会失败的断言，再修到绿；夹具用示例域名，别贴真实站点 HTML。

## 代码约定

- 没有构建步骤：`index.tsx` 由 Scripting 直接执行，改完用 esbuild 过一遍语法就够：

  ```bash
  npx esbuild index.tsx --bundle --external:'*' --outfile=/tmp/vp.js
  ```

- 界面文案一律放进字符串里，不要在 JSX 文本节点里直接写 `{ }` 表达式，否则首屏可能黑屏。
- 新增诊断日志用 `pushDiag()`，但**组件外函数不能调用它**（真机会抛 `ReferenceError`），
  需要把原因用返回值带出去，由组件内记日志。
- 提交信息用中文，一句话说清「改了什么、为什么」。
