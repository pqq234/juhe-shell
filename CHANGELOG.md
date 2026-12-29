# 更新日志

本项目遵循语义化版本（`MAJOR.MINOR.PATCH`），源协议版本独立记为 `manifest.api`。

## v2.1.0 — 2026-12-30

### 额度优化：远程源直连 + m3u8 分片直连

- **壳（`shell/`，`SHELL_VERSION = "2.1.0"`）**
  - 远程源直连：`publicSource()` 的远程 `imgProxy` 从 `/s/<id>/...` 改为源站绝对地址；`rewriteRemoteUrl()` / `rewriteM3u8()` 不再把源站地址改写成 `/s/<id>/...`，只把相对 `routes` 路径补成源站绝对地址；`proxyRemote()` 保留并同样输出源站绝对地址。
  - 前端 `api()`：已导入的远程源由浏览器直连源 Worker（`src.url + path + qs`），网络失败/5xx 自动回退壳转发；新增 `absRemoteData()` 把源返回 JSON 里的相对路径（封面 `vod_pic`、`imgProxy`、播放地址等）按源站基址补全。
  - 同源网关 `/s/<id>/<rest>` 与壳的转发接口保留，作为兼容/回退通道；旧源配新壳仍可工作。
  - KV 读取下降：壳只在打开页面（注入源清单）、`/api/sources` 与回退时读取 KV（v2.0.0 是每个接口/网关请求都读一次）。
- **源模板（`sources/tutorial.js`）**
  - `rewriteM3u8Text(text, baseUrl, origin)` 改为分片直连模板：https 视频分片直连源站 CDN；仅 `.m3u8` 子清单、`#EXT-X-KEY`、非 https 的 `#EXT-X-MAP` 与 http 明文分片继续走源内 `/proxy?url=...` 代理。
  - 头部注释与 `/play` 说明同步更新；`docs/preview.html` 同步内嵌新版前端。
- **工具（`tools/source_check.mjs`）**
  - 新增 GET 响应 `Access-Control-Allow-Origin` 检查（浏览器直连源 Worker 必需）。
  - `/play` 与 m3u8 检查适配直连模式：相对播放地址提示会补成源站绝对地址；分片直连外部 CDN 记 OK，分片仍指向源 Worker 代理记额度 WARN。
- **文档**
  - 新增 [docs/quota-optimization.md](docs/quota-optimization.md)：额度口径、改造点（壳/源/封面/分片/KV）、请求量前后对比、源模板写法、升级与回退步骤、验证命令。
  - 更新 `README.md`、`docs/architecture.md`、`docs/source-workflow.md`、`docs/source-tutorial.md`、`docs/source-protocol.md`、`docs/deploy.md` 中关于同源网关、`imgProxy`、m3u8 重写与 KV 读取的描述（默认远程源直连 + `/s/<id>/...` 兼容回退）。
- **工程**
  - `package.json` 版本升至 `2.1.0`。

### 文档 / 预览

  - 源部署新增两种方案：方案 A = **Pages Functions**（`*.pages.dev`，推荐；含 `wrangler pages deploy` 命令版与控制台拖拽 `_worker.js` 手动版），方案 B = Worker（`*.workers.dev`）；同一份源文件两种方案等价，实测方案 A 的 pages.dev 地址国内一般可直连。
  - `docs/source-workflow.md` 第 7 节、`docs/deploy.md` 第 4 节、`docs/source-tutorial.md`（第二课 / 第三课 / 4.7 / 4.8 / 第五课 / 速查卡 / 报错表）、`README.md` 快速开始同步改写，补充方案 A 常见问题。
  - `sources/demo.js`、`sources/tutorial.js` 头部部署说明与 `tools/source_check.mjs` 用法注释同步支持 pages.dev / workers.dev。
  - 新增 `docs/preview.html`：空壳 + `demo` 示例源的单文件交互预览，可导入/移除/重新导入源、浏览首页/分类/详情与测试流播放。
  - 新增 `docs/index.html` 跳转入口，通过 GitHub Pages 提供在线预览：<https://pqq234.github.io/juhe-shell/preview.html>。
  - README 新增「在线预览」小节与目录说明。

## v2.0.0 — 2026-12-28

首个公开版本：壳源分离框架。

- **壳（`shell/`）**
  - 空壳模式：默认 0 内置源，首屏引导页「还没有数据源」+「＋ 导入源」。
  - 源管理 API：`GET /api/sources`、`POST /api/sources/import|remove|refresh`。
  - KV 持久化：绑定 `SOURCES` 后导入源写入 KV（key `sources_state`）；支持 `SOURCE_PACKS` 预置源与 `ADMIN_TOKEN` 管理口令。
  - 同源网关 `/s/<id>/...`：代理远程源并改写 JSON / m3u8 / 分片 / 密钥 URI / 302 Location 中指向源自身 origin 的地址。
  - 标准数据接口：`/home`、`/category`、`/detail`、`/play`、`/search`、`/go/*`、`/stats`（`?src=<id>`）。
  - 内置 `hls.js` 加载兜底（多 CDN 回退）。
- **源协议 api=1**
  - 源包导出 `{ manifest, handlers, routes, fetch }`，可整份部署为 Cloudflare Worker。
  - `GET /source.json`、`/health`、`/img`、`/proxy` 等标准约定。
- **示例源与工具**
  - `sources/demo.js`：零外部依赖最小示例源。
  - `sources/tutorial.js`：《源开发教程》完整成品示例源（含缓存、资源代理、上游失败兜底）。
  - `tools/source_check.mjs`：15 项源协议自检（`--file` 本地检查 / 直接检查远程 Worker）。
- **文档**
  - `docs/architecture.md`、`docs/source-protocol.md`、`docs/deploy.md`。
  - `docs/source-workflow.md`（源开发流程）、`docs/source-tutorial.md`（源开发教程）。
- **工程**
  - `build.mjs` 打包脚本（`shell/` + `sources/index.json` → `_worker.js`），产物不入库。