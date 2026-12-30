# 贡献指南

## 提交前必做

```bash
for t in tests/*.mjs; do echo "== $t"; node "$t"; done
for t in tests/*.py; do echo "== $t"; python3 "$t"; done
python3 tools/scan_privacy.py --all   # 全工作区，必须 0 命中
for f in *.ts *.tsx; do npx --yes esbuild@0.28.2 "$f" --loader:.tsx=tsx --loader:.ts=ts --outfile=/dev/null; done
npx --yes esbuild@0.28.2 index.tsx --bundle --external:scripting --loader:.tsx=tsx --loader:.ts=ts --outfile=/dev/null
```

测试全部离线，不需要 iOS、不需要联网。隐私体检命中就不要提交，先按输出逐条清掉。

## 三条硬规则

1. **真实站点不进仓库**。源文件、站点域名、订阅链接、音源脚本、分享链接、按实测生成的分流清单都不许提交；
   内置源只能是 `sources/demo.py` 这种离线示例。
2. **不写死本机口径**。路径用 `<盘>:\VPlayer`、`%APPDATA%` 这类占位；示例地址用 `example.com`。
3. **测试要能离线复现**。修 bug 先补一条会失败的断言，再修到绿；夹具用示例域名，别贴真实站点 HTML。

## 代码约定

- 没有构建步骤：`index.tsx` 由 Scripting 直接执行；改完跑上面全量离线测试、
  隐私扫描与 esbuild 逐文件解析 + 入口 bundle，不拿真机导入当第一道编译检查。
- 根目录 TS 文件固定 9 个、import 只走模块边界白名单（见
  `tests/check_compile_guard.mjs`）：新公共能力先落 `share.ts` 纯函数 +
  离线测试，物理拆新文件须先过编译守卫与 bundle 验证。

- 界面文案一律放进字符串里，不要在 JSX 文本节点里直接写 `{ }` 表达式，否则首屏可能黑屏。
- 新增诊断日志用 `pushDiag()`，但**组件外函数不能调用它**（真机会抛 `ReferenceError`），
  需要把原因用返回值带出去，由组件内记日志。
- 提交信息用中文，一句话说清「改了什么、为什么」。
