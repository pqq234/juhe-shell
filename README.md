# 聚合影视 · 壳（juhe-shell）

> 壳源分离的 Cloudflare Pages 影视聚合框架：**空壳部署 + 页面导入远程源 Worker + KV 长期保存 + 同源网关代理**。
> 仓库只包含「壳 + 协议文档 + 示例源 + 工具」，**不内置任何第三方站点采集源**。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## 特性

- **空壳，0 内置源**：默认打包产物不含任何源；首次打开是引导页「还没有数据源」，导入源后才加载内容。
- **远程源（一个源 = 一个独立 Worker）**：源是完整的 ES Module Worker（`export default { manifest, handlers, routes, fetch }`），复制整份代码到 Cloudflare Worker 即可部署，无需构建。
- **页面管理源**：顶栏「换源 → ＋ 导入源」，支持粘贴源 Worker 地址、源包 JSON、订阅合集 JSON、本地 `.json` 文件；源条目右侧 `✕` 可移除。
- **KV 长期保存**：绑定 KV 命名空间（变量名 `SOURCES`）后，导入/移除的源写入 `sources_state`，重新部署或换节点不丢失。
- **同源网关**：`/s/<id>/...` 代理远程源并改写其中的 `imgProxy`、图片地址、m3u8 分片/密钥 URI 和 302 `Location`，浏览器全程只访问壳域名。
- **可选口令**：设置 `ADMIN_TOKEN` 后，导入/移除/刷新需要管理口令。
- **可选内置源**：把源放进 `sources/` 并写入 `sources/index.json`，`node build.mjs` 即可打成内置源单文件 `_worker.js`。
- **示例源 + 自检脚本**：`sources/demo.js`（零依赖最小模板）、`sources/tutorial.js`（源开发教程成品）、`tools/source_check.mjs`（15 项一键自检）。

---

## 架构

```
浏览器
  │  只访问壳域名  https://<your-shell>.pages.dev
  ▼
┌──────────────────── 壳（Cloudflare Pages，单文件 _worker.js）────────────────────┐
│  /                     前端 SPA（注入当前源清单）                                  │
│  /api/sources*         源管理（导入 / 移除 / 刷新，KV SOURCES 持久化）              │
│  /s/<id>/...           同源网关：代理远程源并改写 URL / m3u8 / 302                 │
│  /home /category ...   标准数据接口 ?src=<id>（内置源进程内调用，远程源转发）       │
│  /health /hls.js       健康检查、播放器依赖                                        │
└──────────────────────────────────────┬──────────────────────────────────────────┘
                                       │ 反向代理 / 源网关
                                       ▼
                源 Worker（https://<name>.<subdomain>.workers.dev）
                  GET /source.json  → manifest（壳据此校验并登记）
                  /home /category /detail /play /search /go/... /stats
                  /img /proxy 等自定义 routes
```

细节见 [docs/architecture.md](docs/architecture.md)。

---

## 目录结构

```
juhe-shell/
├─ index.html                  占位页（Pages 路由用；真正页面由 _worker.js 输出）
├─ build.mjs                   打包脚本：shell/ + sources/index.json → _worker.js
├─ shell/
│  ├─ worker.template.js       壳模板（源管理 API、KV 持久化、网关、反代）
│  └─ frontend.html            前端 SPA（竖向沉浸播放器、换源弹层、空壳引导页）
├─ sources/
│  ├─ index.json               内置源清单（默认 {"api":1,"sources":[]}，即空壳）
│  ├─ demo.js                  最小示例源（零外部依赖，部署即可导入体验）
│  └─ tutorial.js              《源开发教程》配套成品源（含缓存、代理、兜底）
├─ packs/
│  ├─ example-source.json      单源描述包示例
│  └─ example-subscription.json 订阅合集示例
├─ tools/
│  └─ source_check.mjs         源自检脚本（--file 本地检查 / 直接检查远程 Worker）
├─ docs/
│  ├─ architecture.md          架构与请求流程
│  ├─ source-protocol.md       源协议 api=1 规范
│  ├─ source-workflow.md       源开发流程（从 0 到上线）
│  ├─ source-tutorial.md       源开发教程（零基础实操版）
│  └─ deploy.md                部署与常见问题
└─ package.json                脚本：npm run build / npm run check
```

> `_worker.js` 是构建产物，已在 `.gitignore` 忽略，需要时执行 `node build.mjs` 生成。

---

## 快速开始

### 1. 构建并部署空壳（Cloudflare Pages）

```bash
node build.mjs
# 生成 _worker.js（0 内置源）

# 方式 A：命令行部署
npx wrangler pages deploy . --project-name=juhe-shell

# 方式 B：把当前目录（含 _worker.js）拖进
# Cloudflare Dashboard → Workers & Pages → 创建 → Pages → 直接上传
```

部署后打开 `https://<your-shell>.pages.dev`，应看到引导页「还没有数据源」+「＋ 导入源」。

### 2. 绑定 KV，让导入的源长期保存（强烈建议）

Cloudflare Dashboard → Workers & Pages → 你的 Pages 项目 → **Settings → Bindings → 添加 KV namespace**：

- 变量名（Binding name）：`SOURCES`
- KV namespace：新建或选择已有命名空间

保存后在 **Deployments** 里 Retry 一次部署。访问：

```bash
curl https://<your-shell>.pages.dev/health
# {"ok":true,"name":"聚合影视-壳","version":"2.0.0","builtin":0,"kv":true}
```

`"kv":true` 表示持久化已生效；`kv:false` 说明 KV 没绑上或没重新部署。

### 3. 部署一个示例源 Worker

Dashboard → Workers & Pages → 创建 → Worker → 编辑代码 → 把 `sources/demo.js` **整份**粘贴进去 → 部署，得到一个 `https://<name>.<subdomain>.workers.dev` 地址。浏览器打开该地址能看到 `source.json` 即成功。

或用 wrangler：

```bash
mkdir -p my-source && cp sources/demo.js my-source/worker.js
cat > my-source/wrangler.toml <<'EOF'
name = "juhe-src-demo"
main = "worker.js"
compatibility_date = "2026-01-01"
workers_dev = true
EOF
cd my-source && npx wrangler deploy
```

### 4. 在壳里导入

打开壳站点 → 点「＋ 导入源」→ 粘贴源 Worker 根地址 → 点「导入源」。成功后自动切到新源，引导页消失。

也可以用接口：

```bash
SHELL=https://<your-shell>.pages.dev
curl -X POST "$SHELL/api/sources/import" \
  -H 'content-type: application/json' \
  -d '{"url":"https://your-source.workers.dev"}'

curl "$SHELL/api/sources"          # 查看所有源
curl -X POST "$SHELL/api/sources/refresh" -H 'content-type: application/json' -d '{}'
curl -X POST "$SHELL/api/sources/remove"  -H 'content-type: application/json' -d '{"id":"demo"}'
```

如果设置了 `ADMIN_TOKEN`，请求需带 `x-admin-token: <口令>`，或在 body 里放 `"token":"<口令>"`。

---

## 环境变量 / 绑定

| 名称 | 类型 | 作用 |
| --- | --- | --- |
| `SOURCES` | KV 绑定 | 持久化保存导入的源（key `sources_state`）。**长期保存必选**；未绑定时只在当前 Worker 实例内存中保留，重启/换节点会丢。 |
| `SOURCE_PACKS` | 环境变量 | 预置远程源/订阅：多个 URL 用逗号或空格分隔，支持源 Worker 地址、`.json` 源包、订阅合集 JSON 的 URL。随壳启动加载，页面不可移除。 |
| `ADMIN_TOKEN` | 环境变量 | 设置后 `/api/sources/import`、`/remove`、`/refresh` 需要管理口令（`x-admin-token` 头、`?token=` 或 body `token`）。 |
| `ALLOW_PRIVATE_SOURCES` | 环境变量 | 仅本机调试用：设为 `1` 时允许导入 `127.0.0.1` / 内网地址的源，线上不要开启。 |

---

## 源管理 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/sources` | 返回 `{api, list, default, kv, packs, hasToken}` |
| POST | `/api/sources/import` | body `{"url":"https://..."}` 或 `{"pack":{...}}`；返回 `{success, imported, skipped, store, list}` |
| POST | `/api/sources/remove` | body `{"id":"demo"}`；内置源与 `SOURCE_PACKS` 预置源不可移除 |
| POST | `/api/sources/refresh` | body `{}`；重新拉取所有导入源的 `source.json` 并更新清单 |
| GET | `/sources` | 当前源清单（同 `/api/sources` 的简版） |
| GET | `/s/<id>/<path>` | 同源网关：转发到该源 Worker 的 `<path>`，并改写响应中的源自身地址 |
| GET | `/health` | 壳健康检查（含 `builtin`、`kv`、`version`） |

`/home`、`/category`、`/detail`、`/play`、`/search`、`/go/*`、`/stats` 均通过 `?src=<id>` 指定源；缺省用默认源，找不到时回落到首个可用源。没有任何源时返回 `503 {"error":"没有可用的数据源"}`。

---

## 源包协议（api=1）速览

每个源文件导出：

```js
export default {
  manifest: { api: 1, id, name, short, desc, version, author, imgProxy, routes, types, sorts, ranks, secs },
  handlers: { stats, home, category, detail, play, search, go },
  routes:   { "/img": (url, env, ctx) => Response, ... },
  fetch:    (request, env, ctx) => Response | Promise<Response>,
};
```

独立部署为 Worker 时 `fetch` 至少处理：`GET /source.json`（返回 `manifest`）、`GET /health`、`OPTIONS` CORS、标准接口与自定义 `routes`。

- 最小模板：[sources/demo.js](sources/demo.js)
- 完整示例：[sources/tutorial.js](sources/tutorial.js)
- 规范全文：[docs/source-protocol.md](docs/source-protocol.md)

### 写一个新源

```bash
cp sources/demo.js sources/mysrc.js
# 修改 manifest.id / name / short / types / sorts / ranks / secs 与 handlers 中的取数逻辑
node tools/source_check.mjs --file sources/mysrc.js
# 本地检查通过后，整份粘贴/部署为 Cloudflare Worker，再到壳里导入 Worker 地址
```

- 开发流程：[docs/source-workflow.md](docs/source-workflow.md)
- 零基础教程：[docs/source-tutorial.md](docs/source-tutorial.md)
- 部署说明：[docs/deploy.md](docs/deploy.md)

### 可选：把源打回「内置」

编辑 `sources/index.json`：

```json
{
  "api": 1,
  "sources": [{ "id": "demo" }, { "id": "mysrc" }]
}
```

然后 `node build.mjs` 生成含内置源的 `_worker.js` 并重新部署。`sources/index.json` 为空数组时就是空壳。

---

## 同源网关做了什么

远程源返回的地址如果指向源 Worker 自身（基于 `entry.url` / 同源 origin），壳会改写成 `/s/<id>/...`：

- JSON 中的字符串字段（如 `vod_pic`、`url`、`imgProxy`、`playUrl` 等）
- m3u8 播放列表中的分片、子列表、`#EXT-X-KEY` 的 `URI="..."`
- 302 响应的 `Location`
- `imgProxy` 字段（如 `/img?url={url}`）按源前缀改写为 `/s/<id>/img?url=...`

这样浏览器只和壳域名通信，跨域、Referer、混合内容问题都收敛在壳侧。

---

## 常见问题

**导入后过一阵或重新部署就没了？**
没绑 KV。按「快速开始 · 第 2 步」绑定 `SOURCES` 后再导入一次。

**`/health` 显示 `kv:false`？**
KV 绑定变量名必须是 `SOURCES`，保存后要 Retry 一次部署才生效。

**删除源后打开还是空壳引导页？**
删掉最后一个源会回到空壳引导页，属预期行为。

**能导入 `.js` 源文件吗？**
不能直接导入 `.js`。源文件必须先部署为 Worker，然后填 Worker 根地址；壳会读取 `<地址>/source.json` 校验清单。直接填 `.js` 弹层会提示中文错误。

**为什么仓库里没有那些采集源？**
本仓库只开源壳框架、协议文档与自写示例源，不附带任何第三方站点采集源。你可以按协议接自己的合法数据源。

**导入时提示「源清单 id 不合法」？**
`manifest.id` 需为 2–24 位小写字母、数字、`-`、`_`，且以字母或数字开头。

---

## 安全与使用说明

- 设置 `ADMIN_TOKEN` 后再把壳公开，避免任何人随意导入/移除源；不要把口令写进前端或提交进仓库。
- `ALLOW_PRIVATE_SOURCES=1` 仅用于本机调试，线上保持关闭。
- 本项目仅提供聚合框架与示例演示数据（`demo.js` 使用公开测试流），不提供、不托管任何影视内容。使用者需自行确保所接入的数据源与内容合法合规并遵守相关站点条款。

---

## 贡献

欢迎提交 Issue / PR 改进壳、协议、文档或示例源，见 [CONTRIBUTING.md](CONTRIBUTING.md)。安全问题请按 [SECURITY.md](SECURITY.md) 私下反馈。

## 许可

[MIT](LICENSE) © 2026 pqq234