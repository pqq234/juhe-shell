# 更新日志

本项目遵循语义化版本（`MAJOR.MINOR.PATCH`），源协议版本独立记为 `manifest.api`。

## 未发布

- **文档 / 预览**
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