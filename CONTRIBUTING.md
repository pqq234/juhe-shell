# 贡献指南

感谢愿意改进 juhe-shell！提交前请先看下面几条约定。

## 开发环境

- Node.js ≥ 18（本地自检与构建用到内置 `fetch`）
- 无需安装依赖（无 npm 依赖）

## 本地验证（提交 PR 前必跑）

```bash
node build.mjs
node tools/source_check.mjs --file sources/demo.js
node tools/source_check.mjs --file sources/tutorial.js
```

三项全部通过、退出码为 0 即可（`npm run build` 与 `npm run check` 等价）。

## 提交范围

- **欢迎**：壳功能修复与体验改进、源协议文档完善、示例源与自检脚本增强、部署文档补充。
- **不要提交**：
  - `_worker.js`（构建产物，已被 `.gitignore` 忽略）
  - 真实第三方站点的采集源、抓取脚本、私有接口地址
  - 任何个人域名、Cloudflare Account ID、KV namespace ID、邮箱、Token、`.env`、`.dev.vars`
  - 与项目无关的二进制文件或大体积压缩包
- 新增或修改示例源时，必须保证本文件为可独立部署的完整 Worker 入口（含 `/source.json`、`/health`、`OPTIONS` CORS），并通过 `source_check.mjs --file` 自检。

## 代码风格

- 保持零依赖、单文件可读；源包沿用 `__MANIFEST / __HANDLERS / __ROUTES / __FETCH` 命名，便于与其他源对照。
- 用户可见的错误提示用中文，接口错误返回 JSON `{ "error": "..." }` 并带合适状态码。
- 修改壳模板（`shell/worker.template.js`）时，不要破坏 `build.mjs` 依赖的三个占位符：
  `/*__BUILTIN_SOURCES__*/`、`/*__FRONTEND_HTML__*/`、前端里的 `/*__SOURCES__*/[]`。

## 提交信息与 PR

- 提交信息建议用 `feat:` / `fix:` / `docs:` / `chore:` 前缀，一句话说明改了什么。
- PR 描述里写清楚：改了什么、为什么改、如何验证（命令与结果）。
- 涉及界面改动的，请附上桌面与手机宽度下的截图或说明。

## 协议变更

修改源协议（`manifest.api` 或接口字段）时，必须同步更新：

- `shell/worker.template.js` 的兼容处理
- `sources/demo.js` 与 `sources/tutorial.js`
- `docs/source-protocol.md` 与 `CHANGELOG.md`

不兼容变更需要提升 `api` 版本并保留旧版本读取逻辑。