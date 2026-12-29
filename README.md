# 聚合影视 · 壳（juhe-shell）

> 壳源分离的 Cloudflare Pages 影视聚合框架：**空壳部署 + 页面导入远程源 Worker + KV 长期保存 + 远程源直连（同源网关兜底）+ m3u8 分片直连**。
> 仓库只包含「壳 + 协议文档 + 示例源 + 工具」，**不内置任何第三方站点采集源**。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## 在线预览（先看效果）

不用部署，直接打开就能看：

- **GitHub Pages 在线版**：<https://pqq234.github.io/juhe-shell/preview.html>（根地址 <https://pqq234.github.io/juhe-shell/> 会自动跳转）
- **仓库内单文件**：[docs/preview.html](docs/preview.html)，下载后双击也能离线打开

预览内嵌了完整壳前端和 `demo` 示例源，可以实际操作：空壳导入源、换源、移除源回空壳、重新导入、首页 / 分类 / 详情 / 搜索、竖屏播放（播放统一走公开测试流）。页面里的源列表状态存在浏览器 `localStorage`，仅用于演示，不代表线上 KV 行为。

---

## 特性

- **空壳，0 内置源**：默认打包产物不含任何源；首次打开是引导页「还没有数据源」，导入源后才加载内容。
- **远程源（一个源 = 一个独立 Worker）**：源是完整的 ES Module Worker（`export default { manifest, handlers, routes, fetch }`），复制整份代码到 Cloudflare Worker 即可部署，无需构建。
- **页面管理源**：顶栏「换源 → ＋ 导入源」，支持粘贴源 Worker 地址、源包 JSON、订阅合集 JSON、本地 `.json` 文件；源条目右侧 `✕` 可移除。
- **KV 长期保存**：绑定 KV 命名空间（变量名 `SOURCES`）后，导入/移除的源写入 `sources_state`，重新部署或换节点不丢失。
- **远程源直连 + 网关兜底**：已导入的远程源由浏览器直连源 Worker（列表/分类/详情/播放/封面），壳只负责页面与源管理；直连失败时自动回退壳的 `/s/<id>/...` 同源网关。
- **额度优化（m3u8 分片直连）**：https 视频分片由播放器直连源站 CDN，只有 m3u8 子清单、AES 密钥和非 https 分片继续走源 Worker 代理；一个源 = 一个 Worker 的调用量从「每片一次」降到「每集 2~3 次」，KV 也只在打开页面/改源时读取。详见 [docs/quota-optimization.md](docs/quota-optimization.md)。
- **可选口令**：设置 `ADMIN_TOKEN` 后，导入/移除/刷新需要管理口令。
- **可选内置源**：把源放进 `sources/` 并写入 `sources/index.json`，`node build.mjs` 即可打成内置源单文件 `_worker.js`。
- **示例源 + 自检脚本**：`sources/demo.js`（零依赖最小模板）、`sources/tutorial.js`（源开发教程成品）、`tools/source_check.mjs`（16 项一键自检）。

---

## 架构

```
浏览器
  │  页面 / 源管理：访问壳域名 https://<your-shell>.pages.dev
  │  列表 / 分类 / 详情 / 播放 / 封面：直连源域名（失败回退壳 /s/<id>/...）
  │  视频分片：直连源站 CDN（m3u8 子清单 / AES key 仍走源 Worker）
  ▼
┌──────────────────── 壳（Cloudflare Pages，单文件 _worker.js）────────────────────┐
│  /                     前端 SPA（注入当前源清单，远程源 imgProxy 为源站绝对地址）  │
│  /api/sources*         源管理（导入 / 移除 / 刷新，KV SOURCES 持久化）              │
│  /s/<id>/...           同源网关（兼容 / 直连失败回退；v2.0.0 的默认通道）           │
│  /home /category ...   标准数据接口 ?src=<id>（直连失败时回退转发远程源）           │
│  /health /hls.js       健康检查、播放器依赖                                        │
└──────────────────────────────────────┬──────────────────────────────────────────┘
                                       │ 各源统一约定：响应带 CORS *
                                       ▼
                源（两种部署方案任选，需浏览器可直连：推荐 pages.dev）
                  A：Pages Functions  https://juhe-src-<id>.pages.dev
                  B：Worker           https://juhe-src-<id>.<subdomain>.workers.dev
                  GET /source.json  → manifest（壳据此校验并登记）
                  /home /category /detail /play /search /go/... /stats
                  /img /proxy 等自定义 routes（m3u8/key 代理，分片直连源站）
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
│  ├─ index.html               GitHub Pages 入口（跳转到 preview.html）
│  ├─ preview.html             在线预览单文件（壳前端 + demo 示例源快照）
│  ├─ architecture.md          架构与请求流程
│  ├─ source-protocol.md       源协议 api=1 规范
│  ├─ source-workflow.md       源开发流程（从 0 到上线）
│  ├─ source-tutorial.md       源开发教程（零基础实操版）
│  ├─ quota-optimization.md    额度优化方案（远程源直连 + 分片直连）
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
# {"ok":true,"name":"聚合影视-壳","version":"2.1.0","builtin":0,"kv":true}
```

`"kv":true` 表示持久化已生效；`kv:false` 说明 KV 没绑上或没重新部署。

### 3. 部署一个示例源（两种方案任选）

源的同一份单文件 JS 可以部署成 **Pages Functions（方案 A，推荐）** 或 **Worker（方案 B）**，效果等价；方案 A 的 `*.pages.dev` 地址国内一般可直连、无需自备子域。

**方案 A：Pages Functions（地址 `https://juhe-src-<id>.pages.dev`）**

- 命令行：
```bash
mkdir -p deploy_src_demo/dist && cp sources/demo.js deploy_src_demo/dist/_worker.js
cat > deploy_src_demo/wrangler.toml <<'EOF'
name = "juhe-src-demo"
pages_build_output_dir = "./dist"
compatibility_date = "2026-01-01"
EOF
npx wrangler pages project create juhe-src-demo --production-branch=main   # 仅首次
cd deploy_src_demo && npx wrangler pages deploy --project-name=juhe-src-demo --branch=main --commit-dirty=true
```
- 或控制台手动拖拽：准备只含 `_worker.js` 的文件夹（`sources/demo.js` 改名放根目录）→ Dashboard → **Workers & Pages → 创建 → Pages → 拖拽上传（Direct Upload）** → 项目名 `juhe-src-demo` → 拖入文件夹 → 部署。

**方案 B：Worker（地址 `https://juhe-src-demo.<你的子域>.workers.dev`）**

- 命令行：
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
- 或控制台：Workers & Pages → 创建 → Worker → 编辑代码 → 把 `sources/demo.js` 整份粘贴 → 部署。

部署后浏览器打开 `https://<部署地址>/source.json` 能看到清单 JSON 即成功。两种方案的详细步骤与对比见 [docs/deploy.md](docs/deploy.md) 第 4 节 / [docs/source-workflow.md](docs/source-workflow.md) 第 7 节。

### 4. 在壳里导入

打开壳站点 → 点「＋ 导入源」→ 粘贴源根地址（方案 A：`https://juhe-src-<id>.pages.dev`；方案 B：`https://juhe-src-<id>.<子域>.workers.dev`）→ 点「导入源」。成功后自动切到新源，引导页消失。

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

## 不绑定 KV 会怎样？

不绑定 KV 时壳**仍然能正常导入、切换、播放源**，但导入列表只保存在当前 Worker 实例的内存里，属于一次性状态，不能长期保存。

**具体表现**

- 导入接口会返回 `"store": "memory"`（绑了 KV 时是 `"store": "kv"`），并在 `notice` 里提示重启或换节点会丢失。
- 当前实例存活期间：换源、首页、分类、详情、播放、搜索都正常。
- 一旦发生下面任一情况，内存里的导入记录就没了，壳回到空壳引导页（或只剩内置源 / `SOURCE_PACKS` 预置源）：
  - Pages 重新部署（Retry deployment、重新上传）或 Worker 重新部署
  - 实例闲置被回收后冷启动
  - 请求被调度到另一个边缘节点/另一个实例（可能出现刷新一下有源、再刷新又变空壳）
  - 同一账号下多个访问地域/多个实例之间，各自看到的内存状态也不一致
- 浏览器本地只记住“上次选中哪个源 id”等页面状态，不保存源列表，恢复不了；需要重新导入。
- 已部署的远程源 Worker 本身不受影响，源还在线，只是壳忘了它。
- 内置源（`sources/index.json` 打包进 `_worker.js`）和 `SOURCE_PACKS` 环境变量预置源不依赖 KV，不受影响。

**怎么确认有没有绑 KV**

访问下面任一地址，看返回里的 `kv` 字段：

```bash
curl https://<your-shell>.pages.dev/health
# {"ok":true,"name":"聚合影视-壳","version":"2.1.0","builtin":0,"kv":true}

curl https://<your-shell>.pages.dev/api/sources
# {"api":1,"list":[...],"default":"...","kv":true,"packs":false,"hasToken":false}
```

- `"kv": true`：已绑定，导入源长期保存。
- `"kv": false`：没绑定或绑定后没有重新部署，当前只是内存临时保存。

**绑定方法**

1. Cloudflare Dashboard → Workers & Pages → 你的 Pages 项目 → **Settings → Bindings → 添加 → KV namespace**。
2. 变量名必须填 **`SOURCES`**（大小写完全一致），KV namespace 新建或选择已有。
3. 保存后到 **Deployments** 里 Retry 一次部署（或重新上传一次），再访问 `/health` 确认 `"kv":true`。
4. 重新导入一次源，之后导入/移除会写入 KV 的 `sources_state` 键，重新部署和换节点都不会丢。

> 如果是把 `_worker.js` 当普通 Worker 部署，则在 Worker 的 **Settings → Bindings** 里添加 KV namespace，变量名同样是 `SOURCES`，保存后重新部署。
> KV 免费额度：读 10 万次/天、写/删 1000 次/天、存储 1 GB。v2.1.0 起远程源直连，壳只在打开页面（注入源清单）、`/api/sources` 和直连失败回退时各读一次 KV——一次浏览/播放通常只产生 1 次读取；导入/移除/刷新才写入（每次 1 次），几乎不消耗写额度。详见 [docs/quota-optimization.md](docs/quota-optimization.md)。

**实在不想绑 KV 的替代方案**

- 用环境变量 `SOURCE_PACKS` 预置源地址（改配置即生效，页面不可移除）。
- 把源内置进壳（见下一节的「内置源」）。
- 以上都不适合“在页面里随时增删源”的场景；要保留页面导入的源，还是绑定 `SOURCES` KV。

---

## 源管理 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/sources` | 返回 `{api, list, default, kv, packs, hasToken}` |
| POST | `/api/sources/import` | body `{"url":"https://..."}` 或 `{"pack":{...}}`；返回 `{success, imported, skipped, store, list}` |
| POST | `/api/sources/remove` | body `{"id":"demo"}`；内置源与 `SOURCE_PACKS` 预置源不可移除 |
| POST | `/api/sources/refresh` | body `{}`；重新拉取所有导入源的 `source.json` 并更新清单 |
| GET | `/sources` | 当前源清单（同 `/api/sources` 的简版） |
| GET | `/s/<id>/<path>` | 同源网关（兼容/回退）：转发到该源 Worker 的 `<path>`，把相对 `routes` 地址补成源站绝对地址 |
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

---

## 内置源（可选）：把源打进 `_worker.js`

内置源会直接打包进壳的 `_worker.js` 一起部署：不需要 KV、不依赖远程源 Worker、不会因重启或换节点丢失，但每次增删或修改源都要重新 `node build.mjs` 并重新部署壳。默认 `sources/index.json` 是空数组，即空壳。

### 1. 准备源文件

把符合源协议（`export default { manifest, handlers, routes, fetch }`）的源文件放到 `sources/` 下，文件名就是 `<id>.js`：

```bash
# 可以直接复制仓库自带的示例源，或换成你自己的远程源文件
cp sources/demo.js sources/mysrc.js
# 修改 sources/mysrc.js 里的 manifest.id / name / short / types / sorts / ranks / secs 与 handlers 取数逻辑
node tools/source_check.mjs --file sources/mysrc.js
```

要求：

- `manifest.id` 必须符合 `^[a-z0-9][a-z0-9_-]{1,23}$`，建议与文件名 `<id>.js` 保持一致。
- 多个内置源的 `manifest.id` 不能重复；内置源 id 被占用后，远程导入同 id 的源会被拒绝（提示「与内置源 id 冲突」）。
- 源文件里不要写个人域名、Token 等敏感信息；`.js` 源会随 `_worker.js` 一起进入公开静态文件。

### 2. 写入 `sources/index.json`

在 `sources` 数组里登记要打包的源 id（只需要 `id`，`build.mjs` 会读取 `sources/<id>.js`）：

```json
{
  "api": 1,
  "sources": [
    { "id": "demo" },
    { "id": "tutorial" },
    { "id": "mysrc" }
  ]
}
```

- 想要空壳：把 `sources` 改成 `[]`。
- 想删掉某个内置源：从数组里删掉对应 `{ "id": "..." }`，然后重新构建、部署。

### 3. 构建 `_worker.js`

```bash
node build.mjs
# 或 npm run build
# [build] _worker.js 已生成：472.0 KB，内置源 3 个（demo、tutorial、mysrc）
# 空数组时为：[build] sources/index.json 为空 → 生成空壳（0 个内置源）
```

`_worker.js` 生成在项目根目录，属于构建产物，已在 `.gitignore` 忽略，不要提交到仓库。

### 4. 重新部署

- **Pages 直接上传**：上传包含 `_worker.js` 和 `index.html` 的整个文件夹（不要只拖单个 `.js` 文件）。
- **wrangler**：`npx wrangler pages deploy . --project-name=juhe-shell`
- **普通 Worker 方式**：把生成的 `_worker.js` 整份粘贴到 Worker 编辑器入口文件并部署。

### 5. 验证

```bash
curl https://<your-shell>.pages.dev/health
# {"ok":true,"name":"聚合影视-壳","version":"2.1.0","builtin":3,"kv":true}

curl https://<your-shell>.pages.dev/api/sources
# list 中内置源带 "builtin": true

curl -X POST https://<your-shell>.pages.dev/api/sources/remove \
  -H 'content-type: application/json' -d '{"id":"mysrc"}'
# 内置源不可通过接口或页面移除，只能改 sources/index.json 后重新构建
```

### 6. 内置源、远程源、`SOURCE_PACKS` 怎么选

| 方式 | 存在哪 | 增删是否要重新部署壳 | 适合场景 |
| --- | --- | --- | --- |
| 内置源（`sources/index.json`） | `_worker.js` 文件内 | 要，改完 `node build.mjs` 并重新部署 | 固定不变的源、不想绑 KV、想开箱即用 |
| 远程源（页面导入 + KV `SOURCES`） | KV `sources_state` | 不用，页面或接口导入/移除即可 | 经常换源、多设备共用同一份源列表 |
| `SOURCE_PACKS` 环境变量 | Cloudflare 环境变量 | 要改环境变量（不必改代码） | 预置固定源、不希望被页面误删 |

> 内置源的自定义 `routes`（如 `/img`、`/proxy`）由壳在根路径按清单注册，浏览路径是 `https://<壳>/img` 而不是 `/s/<id>/img`；远程源的同一路由在 v2.1.0 起直接访问源域名 `https://<源>/img`（壳返回源站绝对地址），`/s/<id>/img` 同源网关仅作兼容与回退。更多细节见 [docs/deploy.md](docs/deploy.md) 与 [docs/architecture.md](docs/architecture.md)。

---

## 远程源直连与兼容网关

v2.1.0 起，壳不再把远程源地址改写成 `/s/<id>/...`，默认由浏览器**直连源 Worker**：

- 页面注入的源清单里，远程源 `url` 原样保留，`imgProxy` 补成源站绝对地址（如 `https://juhe-src-xxx.pages.dev/img?url={url}`）；
- 前端 `api()` 对远程源直接请求 `源地址 + /home|/category|/detail|/play|/search|/stats`，并用 `absRemoteData()` 把返回 JSON 里以 `/` 开头的相对路径（封面、播放地址等）按源地址补全；网络失败或 5xx 自动回退壳的 `/home?src=...` 转发；
- 壳的 `proxyRemote()` / `rewriteM3u8()` 继续保留，但输出的是**源站绝对地址**（相对 `routes` 路径补成 `源地址 + 路径`），所以即使走回退，浏览器后续仍直连源 Worker；
- `/s/<id>/<rest>` 同源网关保持不变，可手动访问、排错或作为旧源兼容入口；
- 源里的 https m3u8 分片请按 [docs/quota-optimization.md](docs/quota-optimization.md) 的模板直接输出 CDN 地址，只有子清单 / AES 密钥 / 非 https 分片走源内代理。

这样一次数据请求从「壳 1 次 + 源 1 次」变成只打源 1 次；封面只打源 1 次；分片直连 CDN 后不再消耗任何 Worker 请求。额度口径与实测见 [docs/quota-optimization.md](docs/quota-optimization.md)。

> 前提：源域名能被浏览器直连且响应带 `Access-Control-Allow-Origin: *`。`*.pages.dev` 一般可用；`*.workers.dev` 在部分网络会被阻断——此时数据接口能自动回退壳代理，但播放地址里的源域名仍需可达，建议源统一用 Pages Functions（方案 A）部署。

---

## 常见问题

**导入后过一阵或重新部署就没了？**
没绑 KV。原因与绑定方法见 [不绑定 KV 会怎样？](#不绑定-kv-会怎样)，按里面的步骤绑定 `SOURCES` 后再导入一次。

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

**为什么封面/播放地址是 `https://juhe-src-xx.pages.dev/...` 而不是壳域名？**
v2.1.0 的「远程源直连」优化：浏览器直接访问源 Worker，壳只负责页面与源管理，用来省掉壳→源的双跳请求。源响应带 `Access-Control-Allow-Origin: *`，跨域正常。若源域名不可达，把源改为 Pages Functions（`*.pages.dev`）部署即可。

**升级到 v2.1.0 后怎么确认优化生效？**
打开浏览器 Network 面板：列表/详情/播放请求的域名应是源域名（`*.pages.dev`），m3u8 里的分片应是 CDN 域名而不是 `*.pages.dev`。若 m3u8 分片仍是源域名或 `/proxy?url=...`，说明该源还是旧版改写，按 [docs/quota-optimization.md](docs/quota-optimization.md) 第 4 节更新源模板并重新部署。

**怎么算额度消耗变少了？**
一次页面打开只产生 1 次壳的 KV 读取；每个接口只打源 1 次；一集播放的分片直连 CDN 不计数，仅剩 m3u8 入口 + AES key 约 2~3 次源调用。详细对比见 [docs/quota-optimization.md](docs/quota-optimization.md)。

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