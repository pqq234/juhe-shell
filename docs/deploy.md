# 部署指南

本文覆盖：构建壳、部署到 Cloudflare Pages、绑定 KV、部署源（Pages Functions / Worker 两种方案）、导入与验证、更新与排错。

---

## 0. 前置条件

- 一个 Cloudflare 账号（Pages 免费计划即可，KV 免费额度足够存源列表）
- 本地 Node.js ≥ 18（仅构建与自检需要，不装任何 npm 依赖）
- 可选：`wrangler`（`npx wrangler` 即可，或 Dashboard 网页操作）

```bash
git clone https://github.com/pqq234/juhe-shell.git
cd juhe-shell
node build.mjs
# [build] _worker.js 已生成：约 470 KB，内置源 0 个（）
```

> `_worker.js` 是唯一需要上传到 Pages 的文件，已被 `.gitignore` 忽略，每次改壳或改内置源后重新执行 `node build.mjs`。

---

## 1. 部署壳（Cloudflare Pages）

### 方式 A：wrangler 命令行

```bash
npx wrangler login
npx wrangler pages deploy . --project-name=juhe-shell
```

首次部署按提示创建项目；成功后输出 `https://juhe-shell.pages.dev`（或你项目名对应的域名）。

### 方式 B：Dashboard 直接上传

1. 执行 `node build.mjs`，确认项目根目录有 `_worker.js`、`index.html`。
2. 打开 Cloudflare Dashboard → **Workers & Pages → 创建 → Pages → 直接上传**。
3. 项目名填 `juhe-shell`（可自定义），把整个项目目录拖进去 → 部署。

### 首次打开验证

打开 `https://<your-shell>.pages.dev`，应是空壳引导页：底部/中间显示「还没有数据源」和「＋ 导入源」。顶栏「换源」显示空壳状态。

```bash
curl https://<your-shell>.pages.dev/health
# {"ok":true,"name":"聚合影视-壳","version":"2.1.0","builtin":0,"kv":false}
```

此时 `kv:false` 正常，下一步绑定 KV。

---

## 2. 绑定 KV（导入源长期保存）

1. Dashboard → **Storage & Databases → KV**（或 Workers & Pages → KV）→ 创建一个 namespace，例如 `juhe-sources`。
2. 回到你的 Pages 项目 → **Settings → Bindings → 添加 → KV namespace**：
   - **变量名（Variable name）** 填 `SOURCES`（必须完全一致）
   - **KV namespace** 选择刚创建的命名空间
3. 保存后进入 **Deployments**，对最新部署点 **Retry deployment**（让绑定生效）。
4. 再验证：

```bash
curl https://<your-shell>.pages.dev/health
# {"ok":true,"name":"聚合影视-壳","version":"2.1.0","builtin":0,"kv":true}
```

`"kv":true` 即生效。之后在页面导入的源会写入 KV key `sources_state`，重新部署、换节点、清缓存都不会丢。

> 如果 `wrangler.toml` 管理 Pages 项目，也可以在配置里声明：
>
> ```toml
> name = "juhe-shell"
> pages_build_output_dir = "."
> compatibility_date = "2026-01-01"
>
> [[kv_namespaces]]
> binding = "SOURCES"
> id = "<你的 KV namespace id>"
> ```
>
> 再 `npx wrangler pages deploy . --project-name=juhe-shell`。注意不要把含真实 id 的配置文件提交进公开仓库。

---

## 3. 可选环境变量

在 Pages 项目 → **Settings → Variables and Secrets** 中添加（修改后需重新部署）：

| 名称 | 示例 | 说明 |
| --- | --- | --- |
| `ADMIN_TOKEN` | 一串随机长口令 | 设置后导入/移除/刷新需要口令：页面弹层底部「管理口令」、请求头 `x-admin-token: <口令>`、或 body `token` 字段。公开部署强烈建议设置。 |
| `SOURCE_PACKS` | `https://a.workers.dev,https://b.workers.dev` | 预置远程源/订阅，多个用逗号或空格分隔；支持源 Worker 地址、源包 JSON URL、订阅合集 JSON URL。随壳启动加载，页面不可移除。 |
| `ALLOW_PRIVATE_SOURCES` | `1` | 仅本机调试：允许导入 `127.0.0.1` / 内网地址的源。线上不要设置。 |

---

## 4. 部署源（两种方案）

源就是一个单文件 ES Module。下面用示例源演示，**两种方案任选其一，效果等价**：

- **方案 A：Pages Functions**（推荐）→ `https://juhe-src-<id>.pages.dev`（无需自备子域，国内一般可直连）
- **方案 B：Worker** → `https://juhe-src-<id>.<你的子域>.workers.dev`

### 方案 A：Pages Functions（推荐）

#### A-1：wrangler 命令

```bash
mkdir -p deploy_src_demo/dist && cp sources/demo.js deploy_src_demo/dist/_worker.js
cat > deploy_src_demo/wrangler.toml <<'EOF'
name = "juhe-src-demo"
pages_build_output_dir = "./dist"
compatibility_date = "2026-01-01"
EOF
npx wrangler pages project create juhe-src-demo --production-branch=main   # 仅首次
cd deploy_src_demo && npx wrangler pages deploy --project-name=juhe-src-demo --branch=main --commit-dirty=true
# 得到：https://juhe-src-demo.pages.dev
```

#### A-2：Dashboard 手动拖拽

1. 本地准备一个只含 `_worker.js` 的文件夹 `juhe-src-demo/`：把 `sources/demo.js` 整份复制进去改名为 `_worker.js`（必须在文件夹根目录，不要套 `dist/`；文件夹或 zip 都可以）。
2. Dashboard → **Workers & Pages → 创建 → Pages → 拖拽上传 / 上传资产（Direct Upload）**。
3. 项目名填 `juhe-src-demo`，拖入文件夹 → **部署站点**。得到 `https://juhe-src-demo.pages.dev`。
4. 以后更新：项目 → **创建新部署** → 选 Production → 重拖最新文件夹 → 保存并部署。

> 控制台拖拽只支持 `_worker.js` 单文件，不支持 `functions/` 文件夹；Direct Upload 项目不能改成 Git 集成。

### 方案 B：Worker

#### B-1：wrangler 部署

```bash
mkdir -p workers/demo && cp sources/demo.js workers/demo/worker.js
cat > workers/demo/wrangler.toml <<'EOF'
name = "juhe-src-demo"
main = "worker.js"
compatibility_date = "2026-01-01"
workers_dev = true
EOF
cd workers/demo && npx wrangler deploy
# 得到：https://juhe-src-demo.<你的子域>.workers.dev
```

#### B-2：Dashboard 粘贴

1. Dashboard → **Workers & Pages → 创建 → Worker**，起名如 `juhe-src-demo`。
2. 点「编辑代码」，删掉模板代码，把 `sources/demo.js` **整份**粘贴进去 → 部署。
3. 地址为 `https://juhe-src-demo.<你的子域>.workers.dev`。

（`deploy_src_demo/`、`workers/` 可自行加入 `.gitignore` 或只保留源文件在 `sources/`，不必把临时目录提交进仓库。）

### 部署后验证

- 打开 `https://<部署地址>/source.json`，能看到 `{"api":1,"id":"demo",...}` 即成功；
- 打开 `https://<部署地址>/health` 应返回 `{"ok":true,"id":"demo",...}`；
- 新建的 `*.pages.dev` 子域解析可能要等几分钟才在本地网络生效（公共 DNS 能解析即可）。

### 上线前自检

```bash
node tools/source_check.mjs --file sources/demo.js           # 部署前本地自检
node tools/source_check.mjs https://juhe-src-demo.pages.dev  # 方案 A 部署后线上自检
node tools/source_check.mjs https://juhe-src-demo.<你的子域>.workers.dev  # 方案 B 部署后线上自检
```

---

## 5. 在壳里导入源

页面方式：打开壳 → 点「＋ 导入源」→ 粘贴源根地址（方案 A 形如 `https://juhe-src-demo.pages.dev`，方案 B 形如 `https://juhe-src-demo.<你的子域>.workers.dev`）→ 点「导入源」。成功后自动切到新源，引导页消失；换源下拉里出现带「导入」徽标的源，右侧 `✕` 可移除。

接口方式：

```bash
SHELL=https://<your-shell>.pages.dev
TOKEN=你的ADMIN_TOKEN（未设置可去掉 -H）

curl -X POST "$SHELL/api/sources/import" \
  -H 'content-type: application/json' -H "x-admin-token: $TOKEN" \
  -d '{"url":"https://juhe-src-demo.pages.dev"}'

curl "$SHELL/api/sources"
curl -X POST "$SHELL/api/sources/remove" -H 'content-type: application/json' -H "x-admin-token: $TOKEN" -d '{"id":"demo"}'
```

也可以导入示例源包/订阅：

```bash
curl -X POST "$SHELL/api/sources/import" \
  -H 'content-type: application/json' \
  --data-binary @packs/example-source.json
```

（使用前把示例包里的 `url` 换成你真实的源 Worker 地址。）

---

## 6. 更新

- **只改某几个源**：按所用方案重新部署该源即可（方案 A：`wrangler pages deploy` 或控制台「创建新部署」重拖；方案 B：`wrangler deploy` 或控制台重部署），壳不用动（如果改了 `manifest` 字段，进壳「换源」里刷新或调用 `/api/sources/refresh`）。
- **改壳/前端**：修改 `shell/` 下文件 → `node build.mjs` → 重新部署 Pages。
- **源增删（远程源）**：页面「＋ 导入源」/ `✕` 移除，无需重新部署壳；数据在 KV `sources_state` 里。
- **增加内置源（可选）**：把源文件放进 `sources/<id>.js`，在 `sources/index.json` 的 `sources` 数组加 `{ "id": "<id>" }`，`node build.mjs` 后重新部署 Pages。
- **从 v2.0.0 升级到 v2.1.0（额度优化）**：① 重新 `node build.mjs` 并部署壳（有 KV 绑定的目录记得带 `wrangler.toml` 或 Dashboard 已绑 `SOURCES`）；② 用 v2.1.0 源模板（分片直连）更新并重新部署各远程源；③ 不需要重新导入源、不需要清 KV，`/health` 的 `version` 应为 `2.1.0`。壳与源可分别升级、互不阻塞（旧源配新壳仍可用，只是分片不享受直连）。完整步骤与验证见 [quota-optimization.md](quota-optimization.md)。

---

## 7. 排错清单

| 现象 | 原因与处理 |
| --- | --- |
| 打开首页只有引导页 | 正常，空壳还没有源。导入一个源 Worker 即可；见第 5 节。 |
| 导入后过一阵/重新部署/换设备就没了 | 没绑 KV。检查 `/health` 的 `kv` 是否为 `true`；绑定变量名必须是 `SOURCES` 并在 Deployments 里 Retry。 |
| `/health` 中 `kv:false` | KV 变量名写错、绑定在错误项目、或绑定后没有重新部署。 |
| 导入提示 `.js` 不能直接当源地址 | 先把源文件整份部署为 Worker，再填 Worker 根地址。 |
| 导入提示「未能读取源清单」 | 源 Worker 未部署成功、地址填错、或源 `fetch` 未处理 `/source.json`。先用浏览器直接访问 `<地址>/source.json` 验证。 |
| 导入提示「源清单 id 不合法」 | `manifest.id` 需 2–24 位小写字母、数字、`-`、`_`，字母或数字开头。 |
| 导入提示「与内置源 id 冲突」 | 该 id 已被壳的内置源占用；改源 `manifest.id` 重新部署。 |
| 页面能打开但源列表/详情空白 | 看源 Worker 直连接口是否返回数据：`<源地址>/home`、`<源地址>/category?tid=duanju&pg=1&sort=hits&type=6`；再用 `source_check.mjs <源地址>` 定位失败项。 |
| 图片不显示 | 源清单 `imgProxy` 指向的 `routes` 是否实现、是否列进 `manifest.routes`；v2.1.0 远程源直连 `https://<源地址>/img?url=...`（`/s/<id>/img?url=...` 为兼容回退），同时确认源域名浏览器可达且返回 `Access-Control-Allow-Origin: *`。 |
| 播放 404 / 黑屏 | 播放地址为源内相对路径时必须出现在 `manifest.routes`；m3u8 分片不能是裸相对路径；v2.1.0 默认分片直连源站 CDN，源站校验 Referer/UA 的分片改回 `/proxy?url=...` 走代理；参考 `source_check.mjs` 的 WARN。 |
| 视频跨域/防盗链失败 | v2.1.0 浏览器直连源 Worker：源所有响应加 `Access-Control-Allow-Origin: *`；源域名不可直连时优先改用 Pages Functions（`*.pages.dev`）；分片被 CDN 拦（403）时把分片改回 `/proxy?url=...` 代理。 |
| 导入报 401 / 需要管理口令 | 壳设置了 `ADMIN_TOKEN`；页面弹层底部填写口令，或接口加 `x-admin-token`。 |
| 导入时报内网地址被拒 | 线上禁止导入内网/本机地址；本机调试可临时设 `ALLOW_PRIVATE_SOURCES=1`（测完删除）。 |
| 源明明能访问但壳里报错/页面空白 | 检查源响应的 `Access-Control-Allow-Origin: *`（示例源自带；v2.1.0 浏览器直连必需）；检查源域名是否能在浏览器直连（`workers.dev` 可能被阻断，改用 `pages.dev`）；检查源是否被 Cloudflare 限流。 |
| 升级 v2.1.0 后分片仍走源代理 / 额度没降 | 源还是旧版 m3u8 改写（分片全部 `/proxy?url=...`）；按 [quota-optimization.md](quota-optimization.md) 第 4 节改源并重新部署。 |
| 改了 `sources/demo.js` 但壳里没变 | 内置源需要重新 `node build.mjs` 并部署；远程源需要重新部署对应 Worker，并在壳里刷新/重新导入。 |

---

## 8. 部署后自检命令速查

```bash
node build.mjs
node tools/source_check.mjs --file sources/demo.js
node tools/source_check.mjs --file sources/tutorial.js

SHELL=https://<your-shell>.pages.dev
curl -s "$SHELL/health"
curl -s "$SHELL/api/sources"
curl -s "$SHELL/home?src=demo" | head -c 300
curl -s "$SHELL/s/demo/source.json"

# v2.1.0 额度优化验证
curl -s https://juhe-src-demo.pages.dev/play?id=<playId>&src=demo   # url 应为源站绝对地址
curl -s -I https://juhe-src-demo.pages.dev/home | grep -i access-control   # 应含 *
```