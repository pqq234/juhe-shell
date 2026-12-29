# 源协议（api = 1）

一个「源」就是一个可独立部署的 Cloudflare Worker，同时也是本地可以 `import` 的 ES Module。它既可以作为**远程源**被壳导入，也可以复制进 `sources/<id>.js` 并写入 `sources/index.json` 打成**内置源**。

最小完整实现见 [`sources/demo.js`](../sources/demo.js)；完整教程见 [source-tutorial.md](source-tutorial.md) 与 [source-workflow.md](source-workflow.md)。

---

## 1. 模块导出

```js
export default {
  manifest,   // 对象：源清单
  handlers,   // 对象：标准数据接口
  routes,     // 对象：自定义路由（图片/播放代理等）
  fetch,      // 函数：(request, env, ctx) => Response | Promise<Response>，独立部署时的 Worker 入口
};
```

`export default {` 必须使用这个精确写法（`build.mjs` 打包内置源时按该字符串定位替换）。

---

## 2. manifest 清单

`GET /source.json`（也兼容 `/manifest.json`、`/manifest`）返回 `manifest`。字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `api` | number | 否 | 协议版本，固定 `1`（缺省按 1 处理） |
| `id` | string | **是** | 源唯一标识：`^[a-z0-9][a-z0-9_-]{1,23}$`（2–24 位小写字母、数字、`-`、`_`，字母或数字开头）。壳导入时校验；与内置/id 冲突时导入被跳过。 |
| `name` | string | **是** | 显示名（最长 40 字符） |
| `short` | string | 否 | 短名（≤ 8 字符，缺省取 `name` 或 `id`） |
| `desc` | string | 否 | 简介（≤ 140 字符） |
| `version` | string | 否 | 源版本，如 `"1.0.0"` |
| `author` | string | 否 | 作者 |
| `imgProxy` | string | 否 | 图片回退代理模板，缺省 `"/proxy?url={url}"`。远程源可写相对 `routes` 路径（壳补成源站绝对地址 `https://<源地址>/img?url={url}`）或绝对地址。 |
| `routes` | string[] | 否 | 自定义路由路径数组，必须以 `/` 开头，如 `["/img", "/proxy"]`。仅根路径（不含查询串）匹配。 |
| `types` | `{v,label}[]` | 否 | 分类筛选项；缺省回退壳内置默认值 |
| `sorts` | `{v,label}[]` | 否 | 排序项 |
| `ranks` | `{v,label,tip?}[]` | 否 | 榜单标签 |
| `secs` | `{key,title,sort,type}[]` | 否 | 推荐页分区：`key` 对应 `/home` 返回里的数组字段名，`sort`/`type` 用于加载更多 |

示例：

```json
{
  "api": 1,
  "id": "demo",
  "name": "演示源",
  "short": "演示",
  "desc": "壳源分离示例源",
  "version": "1.0.0",
  "author": "juhe-shell",
  "imgProxy": "/img?url={url}",
  "routes": ["/img"],
  "types": [{ "v": "6", "label": "全部" }, { "v": "1", "label": "短剧" }],
  "sorts": [{ "v": "hits", "label": "最热" }, { "v": "time", "label": "最新" }],
  "ranks": [{ "v": "hits", "label": "热榜", "tip": "说明文字" }],
  "secs": [{ "key": "hot", "title": "热播", "sort": "hits", "type": "6" }]
}
```

---

## 3. 标准接口

所有 handler 统一签名：

```js
(url: URL, env: object, ctx: object) => Response | Promise<Response>
```

响应统一带 `Content-Type: application/json; charset=utf-8`、`Access-Control-Allow-Origin: *`、`Cache-Control: no-store`（或按需缓存）。

| 路径 | 查询参数 | 返回形状 | 说明 |
| --- | --- | --- | --- |
| `GET /stats` | — | `{ total, pages? }` | 总数统计（可选实现） |
| `GET /home` | —（可带 `src`，壳转发时去掉） | `{ hot:[Card], fresh:[Card], top:[Card], page, pagecount, total, top_cats:[{type_id,type_name}] }` | 推荐页各分区，字段名与 `manifest.secs[].key` 对应 |
| `GET /category` | `tid`（分类 id，可能为空）、`pg`（页码，从 1 开始）、`sort`（如 `hits`/`time`）、`type`（如 `6`/`1`） | `{ list:[Card], page, pagecount, total, top?:[{type_id,type_name}] }` | 分类/筛选列表 |
| `GET /detail` | `id`（即 `vod_id`） | `{ list:[Detail], hot?:[Card] }` | 详情；播放器优先读 `list[0]` |
| `GET /play` | `id=<playId>`（可带 `ep`） | `{ id?, ep?, playId?, url, episodes?:[{name,playId,url?}], header?:{} }` | 解析播放地址；`url` 可为外部绝对地址，也可为源内 `routes` 相对路径（如 `/proxy?url=...`） |
| `GET /search` | `wd`（关键词）、`pg`（页码） | `{ list:[Card], page, pagecount, total }` | 搜索 |
| `GET /go/<playId>.m3u8` | — | `302 Location` 或 m3u8 文本 | 宿主桥接/直链跳转；建议 302 到实际播放地址 |

### 数据结构

**Card（卡片）**

```json
{
  "vod_id": "d1",
  "vod_name": "演示短剧 · 一",
  "vod_pic": "https://... 或 data:image/svg+xml,...",
  "vod_remarks": "全3集",
  "vod_type": "短剧",
  "type_name": "短剧",
  "vod_update_time": "2026-12-28"
}
```

**Detail（详情，`list[0]`）**

在 Card 基础上增加：

```json
{
  "vod_content": "简介",
  "vod_actor": "演员",
  "vod_director": "导演",
  "vod_year": "2026",
  "vod_area": "大陆",
  "vod_play_from": "demo",
  "vod_play_url": "第1集$d1.1#第2集$d1.2#第3集$d1.3",
  "episodes": [{ "name": "第1集", "playId": "d1.1", "url": "/play?id=d1&ep=1" }],
  "startIndex": 0
}
```

- `vod_play_url` 是选集的核心格式：`第N集$playId` 用 `#` 连接；`playId` 原样传给 `/play?id=<playId>`。
- `episodes` 是可选的更结构化版本，前端若存在会优先使用或用于选集展示。

### /play 的 URL 形态约定（v2.1.0 直连模式）

v2.1.0 起浏览器默认**直连源 Worker**（壳只负责页面与源管理，`/s/<id>/...` 网关仅作兼容/回退），所以：

- **外部绝对地址**（`https://cdn.example.com/...m3u8`）：前端直接播放（有跨域/防盗链时请改走源内代理）。壳页面带全局 `<meta name="referrer" content="no-referrer">`，浏览器直连时不发送 `Referer`；外部直链需在**不带 Referer**时返回 200/206，若 CDN 强制要求非空 Referer 才能访问，必须改走源内 `/proxy?url=...` 代理（上游 `Referer`/`User-Agent` 由源 Worker 自己设置）。
- **源内相对路径**（`/proxy?url=...`、`/img?url=...`）：路径必须出现在 `manifest.routes` 中；前端 `absRemoteData()` / 壳 `rewriteRemoteUrl()` 会补成 `源地址 + 路径`（内置源由壳注册根路由）。
- **源 Worker 自身域名的绝对地址**：原样保留，浏览器直连源 Worker。
- 源响应（JSON、`/play`、`/proxy`、`/img`）必须带 `Access-Control-Allow-Origin: *`，否则浏览器直连会被跨域拦截。

### m3u8 与资源代理（routes）

源可以自行实现 `/proxy?url=<encoded>`：拉取上游 m3u8 后按 **v2.1.0 直连模板** 改写：

- **https 视频分片** → 保持源站绝对地址（浏览器直连 CDN，不消耗 Worker 请求额度）；
- **`.m3u8` 子清单 / http 明文分片** → `源 origin + /proxy?url=<encoded>`；
- **`#EXT-X-KEY` 的 `URI="..."`** → `源 origin + /proxy?url=<encoded>`；
- **`#EXT-X-MAP` 的 `URI="..."`** → https 直连，否则代理。

如果源站 CDN 校验 Referer/UA 导致分片不能直连，再把分片改回 `源 origin + /proxy?url=<encoded>`（旧行为，会按分片消耗 Worker 请求额度）。完整模板见 `sources/tutorial.js` 的 `rewriteM3u8Text` 与 [quota-optimization.md](quota-optimization.md)。

注意：如果 m3u8 由源 Worker 自己返回且其中是**裸相对路径**（如 `seg-1.ts`），前端不会按行补全，必须改写成绝对 URL 或 `/proxy?url=...`；`tools/source_check.mjs` 会对这种形态以及「分片仍经源代理」给出 WARN。

---

## 4. 自定义路由 `routes`

```js
const routes = {
  "/img": async (url, env, ctx) => { /* url.searchParams.get("url") */ },
  "/proxy": async (url, env, ctx) => { /* 代理 m3u8/分片/key */ },
};
```

- 键名必须是根相对路径（以 `/` 开头，不含查询串），并同时列进 `manifest.routes`。
- 远程源：通过 `https://<源地址>/img?...` 访问（壳/前端补全绝对地址；`https://<壳>/s/<id>/img?...` 为兼容/回退网关）；内置源：通过 `https://<壳>/img?...` 访问。
- `routes` 路径与标准接口（`/home` 等）冲突时，以标准接口优先（源内 `fetch` 分发顺序约定：`/source.json`、`/health` → 标准接口 → `routes` → 404）。

---

## 5. Worker 入口 `fetch`

独立部署为 Cloudflare Worker 时，`fetch` 的推荐行为：

1. `OPTIONS` → 204/空响应，带 `Access-Control-Allow-Origin: *`、`Access-Control-Allow-Methods: GET, POST, OPTIONS`、`Access-Control-Allow-Headers: *`。
2. `GET /`、`/source.json`、`/manifest.json`、`/manifest` → `200` + `manifest` JSON。
3. `GET /health` → `200` + `{ ok: true, id, version, time }`。
4. 标准接口 `/stats /home /category /detail /play /search /go/*` → 对应 handler。
5. `routes` 命中 → 对应处理函数。
6. 其他 → `404` + `{ error: "Not Found", path, source }`。
7. 捕获异常 → `500` + `{ error: message, source }`。

CORS 头要求所有响应都带 `Access-Control-Allow-Origin: *`：v2.1.0 起浏览器直接请求源 Worker 的 JSON、`/play`、`/proxy`、`/img`，缺 CORS 头会跨域失败（壳导入校验/刷新时也会 `fetch` 源）。

---

## 6. 源包（Source Pack）与订阅合集

除直接填 Worker 地址外，`POST /api/sources/import` 也接受 `{"pack": <json>}` 或选择本地 `.json` 文件：

### 单源描述包

```json
{
  "api": 1,
  "url": "https://your-source.workers.dev",
  "name": "我的远程源",
  "short": "远程",
  "desc": "可选描述"
}
```

壳会请求 `url` 的 `/source.json`，再用包里的 `id/name/short/desc/version/author` 覆盖清单里的同名字段（`manifest` 对象可进一步覆盖任意字段）。示例见 [`packs/example-source.json`](../packs/example-source.json)。

### 订阅合集

```json
{
  "api": 1,
  "name": "示例订阅合集",
  "sources": [
    "https://a.workers.dev",
    { "url": "https://b.workers.dev", "name": "第二个源", "short": "源二" },
    { "id": "inline", "name": "内嵌清单", "url": "https://c.workers.dev" }
  ]
}
```

数组元素可以是 URL 字符串、单源描述包对象，或直接内嵌 manifest 的对象。订阅最多嵌套 3 层。示例见 [`packs/example-subscription.json`](../packs/example-subscription.json)。

### 导入校验与错误

| 情况 | 表现 |
| --- | --- |
| 入参是 `.js` 地址 | 400：「这是源包代码文件（.js），不能直接当源地址：请先把该文件整份部署为 Cloudflare Worker，再填写 Worker 地址」 |
| 读取不到 `/source.json` / `/manifest.json` | 400：`未能读取源清单（<url>/source.json）` |
| `id` 不合法 | 跳过该源并返回 `skipped` 列表：「源清单 id 不合法（需为 2-24 位小写字母、数字、- 或 _）」 |
| `id` 与内置源冲突 | 跳过：「与内置源 id 冲突，请修改源清单的 id 后再导入」 |
| 同 `id` 重复导入 | 覆盖已有记录（更新 `url`、`manifest`、`addedAt`） |
| 未绑 KV | 导入成功但返回 `store: "memory"` 与 `notice`，提示重启/换节点会丢失 |
| 设置了 `ADMIN_TOKEN` 但未带口令 | 401：`{ success:false, error:"需要管理口令...", needToken:true }` |

---

## 7. 本地自检

```bash
node tools/source_check.mjs --file sources/demo.js
node tools/source_check.mjs --file sources/tutorial.js
node tools/source_check.mjs https://your-source.workers.dev
```

检查项：`source.json` 清单合法性、CORS、`/health`、`/stats`、`/home`、`/category`（多组 type/sort 探测）、`/detail`（`vod_play_url` 解析）、`/play`（URL 形态与 m3u8 可访问性/分片与 key URI 形态）、`/search`、`/go/<playId>.m3u8`。退出码 `0` 表示无失败项。

---

## 8. 版本演进规则

- 新增可选字段/接口：保持 `api: 1`，旧壳忽略未知字段即可。
- 不兼容改动：提升 `manifest.api`，在壳中按 `api` 分支兼容，并更新 `sources/demo.js`、`sources/tutorial.js` 与本文件。