# 聚合影视 · 源开发流程（v2.1.0 壳源分离版 · 含额度直连优化）

> 适用：给本仓库的「聚合影视 · 壳（juhe-shell）」开发一个新的远程数据源（一个源 = 一个单文件 ES Module JS，可部署为 Cloudflare Pages Functions 或 Worker），部署后在壳里导入即可用。
> 配套工具：`tools/source_check.mjs`（源自检脚本）；最小模板：`sources/demo.js`。

---

## 0. 总览

```
  浏览器
    │  页面 / 源管理：访问壳域名 https://<你的壳域名>.pages.dev
    │  列表 / 详情 / 播放 / 封面：直连源 Worker（失败时回退壳网关 /s/<id>/...）
    │  视频分片：直连源站 CDN（m3u8 子清单 / AES key 仍走源 Worker）
    ▼
┌────────────────────────────── 壳（Pages _worker.js）──────────────────────────────┐
│ /                 前端页面（注入源清单；远程源地址/封面为源站绝对地址）             │
│ /api/sources/*    源管理：import / remove / refresh（存 KV 绑定 SOURCES）           │
│ /s/<id>/<path>    兼容/回退网关：转发给远程源 Worker，保留给直连失败或旧源兜底      │
│ /category /detail /play /search /go/* ?src=<id>   直连失败时回退的数据接口转发     │
└──────────────────────────────────────────────────────────────────────────────────┘
    │  浏览器直连源 Worker（源响应必须带 Access-Control-Allow-Origin: *）
    ▼
┌── 源（Pages：https://juhe-src-<id>.pages.dev / Worker：https://xxx.workers.dev）──┐
│ GET /source.json   源清单 manifest（壳导入时读取并校验）                    │
│ GET /health        {ok:true}                                                │
│ GET /stats /home /category /detail /play /search /go/<id>.<集>.m3u8        │
│ 自定义路由（manifest.routes 声明，如 /img、/proxy、/hg/proxy …）            │
│ m3u8 里分片直连源站 CDN；仅子清单 / AES key / http 分片走 /proxy 代理       │
└─────────────────────────────────────────────────────────────────────────────┘
```

关键约定：

- 源清单 `manifest.api = 1`，`manifest.id` 需匹配 `^[a-z0-9][a-z0-9_-]{1,23}$`。
- 源文件 `sources/<id>.js` **本身就是完整入口**（`export default { manifest, handlers, routes, fetch }`），不需要再构建，直接部署成 Worker 或 Pages Functions（仓库提供两种部署方案，见第 7 节：方案 A = Pages Functions，方案 B = Worker）。
- 源里返回给前端的**自引用地址**（图片代理、代理播放地址、m3u8 分片/key、302 Location）可以写带 `/` 的相对 `routes` 路径或源自身绝对地址：v2.1.0 起浏览器**直连源 Worker**，前端/壳会把这些相对路径按源站地址补全为绝对地址（`absRemoteData` / `rewriteRemoteUrl`）；相对路径必须位于 `manifest.routes` 白名单内。壳的 `/s/<id>/...` 同源网关仅作兼容与回退。
- 源响应必须带 `Access-Control-Allow-Origin: *`（示例源自带）：JSON、`/play`、m3u8、`/img`、`/proxy` 响应都需要，否则浏览器直连会被跨域拦截。

---

## 1. 前置准备

| 项 | 要求 |
| --- | --- |
| Node.js | 18+（建议 22，内置 fetch/Request/Response） |
| Cloudflare 账号 | 免费版即可；部署源（Pages Functions 或 Worker）用 `npx wrangler login` 或 Dashboard 手动创建；仅用方案 A 手动拖拽时只需浏览器 |
| 代码位置 | 在 `聚合影视-空壳/` 或 `聚合影视-壳源分离/` 目录下操作，源文件放在 `sources/<id>.js` |
| 模板 | 复制 `sources/demo.js` 改名开始改；参考现有源：`yeshe.js`（HTML 解析+自动寻址）、`cg51.js`（m3u8 代理+多线路）、`hsck.js`（多线路池） |

---

## 2. 第一步：分析目标站（取数设计）

先只回答四个问题，写在纸面上再写代码：

1. **列表从哪来**：分类页 URL 规律（如 `/filter/{type}-{sort}-{pg}.html`）或 JSON 接口；列表项在 HTML/JSON 里的字段 → 映射为 `vod_id / vod_name / vod_pic / vod_remarks`。
2. **参数怎么映射**：壳前端只传 `type`、`sort`、`pg`、`tid`（固定 `duanju`）。把前端约定值映射到源站值，建议统一用旧版约定：`type` ∈ `6/3/4/1`、`sort` ∈ `hits/time/score`（`manifest.types` / `manifest.sorts` 声明给前端显示）。
3. **详情怎么拿**：`id` 用什么（源站视频 id / 路径）；详情页里剧名、封面、简介、分集列表在哪；分集播放标识（`playId`）怎么拼。
4. **播放怎么出**：`/play?id=<playId>` 最终要拿到 m3u8/直链。常见三种情况：
   - 直链 m3u8 可直接播 → `url` 返回绝对地址即可；
   - m3u8 需要特定 Referer/UA，或分片带鉴权/跨域 → 源里加代理路由，`url` 返回 `/proxy?url=<编码后的地址>`（需在 `routes` 里注册 `/proxy`），或直接返回 `/proxy?...` 形式的 m3u8 代理入口；
   - m3u8 内容是 AES-128 加密、分片是相对路径 → 代理里把 m3u8 文本重写为 v2.1.0 直连模式：**https 视频分片直连源站 CDN**，仅 `.m3u8` 子清单、`#EXT-X-KEY`、非 https 的 `#EXT-X-MAP`、http 明文分片改写成 `/proxy?url=...`（参考 `sources/tutorial.js` 的 `rewriteM3u8Text` 与第 5.2 节）。

其它要提前考虑的点：

- **站点漂移**：源站域名经常换，参考 `yeshe.js` 的 `discoverOrigins + ensureOrigin + probeOrigin`（自动寻址 + 缓存 TTL + 失败换线）；多线路池参考 `hsck.js`。
- **请求头**：源站通常校验 `User-Agent`、`Referer`；统一封装 `fetchText(url, ms, accept)`（超时用 `AbortSignal.timeout`）。
- **编码**：HTML 实体（`&amp;`、`&#x...;`）与转义 `\/` 要处理；参考 `yeshe.js` 的 `decodeHtml / htmlText`。
- **容错**：单个上游失败返回合理空数据或 502 JSON，不要让 Worker 抛未捕获异常（`__FETCH` 里统一 try/catch）。

---

## 3. 第二步：新建源文件 `sources/<id>.js`

```bash
# 在项目根目录执行
cp sources/demo.js sources/mysrc.js
```

### 3.1 改 manifest

```js
const __MANIFEST = {
  api: 1,
  id: "mysrc",                 // 2-24 位小写字母/数字/-/_，不能与壳内置源 id 冲突
  name: "我的源",              // ≤40 字
  short: "我的",               // ≤8 字（换源按钮显示）
  desc: "一句话描述",          // ≤140 字
  version: "1.0.0",
  author: "你的名字",
  builtin: false,              // 远程源固定 false
  imgProxy: "/img?url={url}",  // 图片回退代理模板；相对路径必须在 routes 里注册
  routes: ["/img", "/proxy"],  // 源自己的专属路由（必须以 / 开头）
  types:  [ { v: "6", label: "全部" }, { v: "1", label: "短剧" } ],
  sorts:  [ { v: "hits", label: "最热" }, { v: "time", label: "最新" } ],
  ranks:  [ { v: "hits", label: "热榜", tip: "按热度排序" } ],
  secs:   [                        // 首页栏目：key 只能 hot / fresh / top（前端按这三个 key 取数）
    { key: "hot",   title: "热播", sort: "hits", type: "6" },
    { key: "fresh", title: "最新", sort: "time", type: "6" },
    { key: "top",   title: "短剧", sort: "hits", type: "1" },
  ],
};
```

壳会对清单做默认值兜底（`normalizeManifest`）：`imgProxy` 缺省 `/proxy?url={url}`；`routes` 只保留以 `/` 开头的项；`types/sorts/ranks/secs` 空则回退默认项。字段超长会被截断，`id` 不合法会直接导入失败。

### 3.2 四个固定工具函数（照抄 demo）

```js
function __JSON(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
  });
}
function timeoutSignal(ms) { return AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined; }
function absUrl(u, origin) { try { return new URL(u, origin).href; } catch (e) { return u || ""; } }
function decodeHtml(s) { return String(s || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); }
```

---

## 4. 第三步：实现标准接口（`__HANDLERS`）

所有 handler 签名统一：`async (url, env, ctx) => Response`，`url` 是 `URL` 对象（`url.searchParams.get(...)` 取参）。**每个接口都必须带回 CORS 头**（用 `__JSON`）。

| 接口 | 前端/壳怎么调 | 必须返回（示例） | 说明 |
| --- | --- | --- | --- |
| `GET /source.json`（或 `/manifest.json`、`/manifest`、`/`） | 壳导入时拉清单 | `__MANIFEST` 本体 | 必须存在，壳优先读 `/source.json` |
| `GET /health` | 监控/自检 | `{ ok:true, id, version, time }` | 200 |
| `OPTIONS *` | 预检 | 204/200 + `Access-Control-Allow-Origin: *` | `__FETCH` 最前面处理 |
| `GET /stats` | 自检/调试 | `{ total, pages }` | 可选但建议实现 |
| `GET /home` | 协议要求（自检/兼容） | `{ hot:[], fresh:[], top:[], page, pagecount, total, top_cats }` | ⚠️ 前端首页实际**不调用 `/home`**，而是按 `manifest.secs` 的每一项调用 `/category`（见下行） |
| `GET /category?tid=duanju&pg=1&sort=hits&type=6` | 前端首页三栏 + 分类页 + 榜单页 | `{ list:[卡片…], page, pagecount, total, top? }` | **最重要的列表接口**；`sort/type` 原样透传，源自己映射；`list` 卡片至少包含 `vod_id, vod_name, vod_pic`（另建议 `vod_remarks, vod_type, type_name, vod_time/vod_update_time`） |
| `GET /detail?id=<vod_id>` | 前端详情页 / 推荐页连刷 | `{ list:[ { vod_id, vod_name, vod_pic, vod_content, vod_remarks, vod_year, vod_area, vod_actor, vod_director, vod_play_from, vod_play_url, episodes?, startIndex } ] }` | **`vod_play_url` 是选集唯一来源**：`"第1集$playId1#第2集$playId2"`（`#` 分集，`$` 前是显示名、后是 `playId`；`playId` 内不要出现 `#` 和 `$`） |
| `GET /play?id=<playId>` | 前端播放时 | `{ url, episodes?, header?, playId?, id?, ep? }` | `url` 必须非空：m3u8/直链绝对地址，或指向自己路由的相对地址（如 `/proxy?url=...`，须在 `routes` 里） |
| `GET /search?wd=<关键词>&pg=1` | 前端搜索 | `{ list:[卡片…], page, pagecount, total }` | 无结果返回 `list: []` 即可 |
| `GET /go/<playId>.m3u8`（壳透传原始 `/go/...` 路径） | 宿主桥接播放（App 内嵌 WebView） | 302 → 真实播放地址（`Location`），或直接返回 m3u8 | Location 可写相对或绝对地址（浏览器直连源站；直连失败经壳回退时会补成源站绝对地址）；网页播放器走 `/play`，此接口做上更完整 |

### 4.1 推荐响应结构（照抄改字段）

```js
const __HANDLERS = {
  stats: async () => __JSON({ total: 0, pages: 1 }),

  home: async (url, env, ctx) => {
    // 可直接复用 category 的结果组装 hot/fresh/top；前端首页实际按 secs 调 /category
    const hot = [];
    const fresh = [];
    const top = [];
    return __JSON({ hot, fresh, top, page: 1, pagecount: 1, total: hot.length, top_cats: [{ type_id: "duanju", type_name: "短剧" }] });
  },

  category: async (url, env, ctx) => {
    const type = String(url.searchParams.get("type") || "6");
    const sort = String(url.searchParams.get("sort") || "hits");
    const pg = Math.max(1, parseInt(url.searchParams.get("pg") || "1", 10) || 1);
    // TODO: 按 type/sort/pg 抓源站列表，映射成卡片
    const list = [];
    return __JSON({ list, page: pg, pagecount: 1, total: list.length, top: [{ type_id: "duanju", type_name: "短剧" }] });
  },

  detail: async (url, env, ctx) => {
    const id = String(url.searchParams.get("id") || "");
    // TODO: 抓详情页，得到标题/封面/简介/分集
    const episodes = []; // [{ name: "第1集", playId: "vid.1" }]
    const vod_play_url = episodes.map(e => e.name + "$" + e.playId).join("#");
    return __JSON({ list: [{ vod_id: id, vod_name: "", vod_pic: "", vod_content: "", vod_play_url, episodes, startIndex: 0 }], hot: [] });
  },

  play: async (url, env, ctx) => {
    const playId = String(url.searchParams.get("id") || "");
    // TODO: 由 playId 解析真实播放地址；需要代理时返回 "/proxy?url=" + encodeURIComponent(realUrl)
    const realUrl = "";
    return __JSON({ playId, url: realUrl, header: {} });
  },

  search: async (url, env, ctx) => {
    const wd = String(url.searchParams.get("wd") || "").trim();
    const pg = Math.max(1, parseInt(url.searchParams.get("pg") || "1", 10) || 1);
    // TODO: 源站搜索，映射卡片
    return __JSON({ list: [], page: pg, pagecount: 1, total: 0 });
  },

  go: async (url, env, ctx) => {
    // 由 url.pathname 里的 playId 解析真实地址
    return new Response(null, { status: 302, headers: { Location: "", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
  },
};
```

> 说明：上面 `/home` 只是为了骨架完整，实际写成调用 `category` 或直接组装 `{hot,fresh,top}` 都行（`secs` 里的 sort/type 组合有三组时，最好返回三组对应数据）。

---

## 5. 第四步：实现代理路由（`__ROUTES`）

`__ROUTES` 是 `{ "/路径": async (url, env, ctx) => Response }`；`manifest.routes` 里要列出所有自定义路径：v2.1.0 起前端只把**命中 `manifest.routes`** 的相对路径按源站地址补全（内置源由壳注册根路由），不在 routes 里的相对路径会 404。

### 5.1 图片代理（必需，供 `imgProxy` 使用）

```js
const __ROUTES = {
  "/img": async (url, env, ctx) => {
    const target = url.searchParams.get("url") || "";
    if (!/^https?:\/\//i.test(target)) return new Response("", { status: 400 });
    const r = await fetch(target, {
      headers: { "User-Agent": UA, "Referer": new URL(target).origin + "/" },
      signal: timeoutSignal(12000),
    });
    if (!r.ok) return new Response("", { status: r.status });
    return new Response(r.body, {
      status: 200,
      headers: {
        "Content-Type": r.headers.get("content-type") || "image/jpeg",
        "Cache-Control": "public, max-age=86400",
        "Access-Control-Allow-Origin": "*",
      },
    });
  },
};
```

- 前端图片加载失败时会自动回退到 `manifest.imgProxy`（`{url}` 占位符替换为 encodeURIComponent 后的原图 URL）；v2.1.0 起远程源的 `imgProxy` 由壳补成源站绝对地址（`https://<源地址>/img?url={url}`），浏览器直连源 Worker。
- `data:` 图片原样返回（见 `demo.js` 的 `/img`）。

### 5.2 播放代理（m3u8/分片/密钥）

两种常见实现，按源站情况选：

**A. 只代理原始流（最简单）**：`play` 返回绝对播放地址；若源站有防盗链，则 `play` 返回 `/proxy?url=<encodeURIComponent(真实m3u8)>`，`/proxy` 直接 `fetch` 目标返回（保留 Range 支持分片）：

```js
"/proxy": async (url, env, ctx) => {
  const target = url.searchParams.get("url") || "";
  if (!/^https?:\/\//i.test(target)) return new Response("Bad url", { status: 400 });
  const r = await fetch(target, { headers: { "User-Agent": UA, "Referer": new URL(target).origin + "/" }, redirect: "follow", signal: timeoutSignal(20000) });
  const h = new Headers();
  const ct = r.headers.get("content-type") || "";
  if (ct) h.set("Content-Type", ct);
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Cache-Control", "no-store");
  return new Response(r.body, { status: r.status, headers: h });
},
```

**B. 代理并改写 m3u8（v2.1.0 推荐：分片直连 + 清单/key 代理）**：在 `/proxy` 里取到 m3u8 文本后，把 https 视频分片保持为源站绝对地址（浏览器直连 CDN），只把还需要再改写的行改写成源 Worker 的 `/proxy?url=...`：

```js
function rewriteM3u8Text(text, baseUrl, origin) {
  const PREFIX = "/proxy?url=";
  const proxyFor = (abs) => origin + PREFIX + encodeURIComponent(abs);
  return String(text || "").split(/\r?\n/).map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.charAt(0) === "#") {
      if (/^#EXT-X-KEY/i.test(t)) {
        return line.replace(/URI="([^"]+)"/g, (m, u) => 'URI="' + proxyFor(absUrl(decodeHtml(u), baseUrl)) + '"');
      }
      if (/^#EXT-X-MAP/i.test(t)) {
        return line.replace(/URI="([^"]+)"/g, (m, u) => {
          const abs = absUrl(decodeHtml(u), baseUrl);
          return 'URI="' + (/^https:/i.test(abs) ? abs : proxyFor(abs)) + '"';
        });
      }
      return line;
    }
    const abs = absUrl(t, baseUrl);
    if (/\.m3u8(?:$|[?#])/i.test(abs) || !/^https:/i.test(abs)) return proxyFor(abs);
    return abs; // https 视频分片直连源站 CDN
  }).join("\n");
}
// 调用：rewriteM3u8Text(txt, t.toString(), url.origin)
```

- 分片行：https 且不是 `.m3u8` → **直连源站 CDN**（不消耗 Worker 请求）；`.m3u8` 子清单 / http 明文分片 → `origin + /proxy?url=...`；
- `#EXT-X-KEY` 的 `URI="..."` → 走 `/proxy?url=...`（AES key 常校验 Referer/UA，一集通常 1 个 key，代价极低）；
- `#EXT-X-MAP` 的 `URI="..."` → https 直连，否则代理；
- 完整模板见 `sources/tutorial.js` 的 `rewriteM3u8Text` 与 `docs/quota-optimization.md` 第 4 节。

**如果源站 CDN 校验 Referer/UA，分片不能直连**：把分片分支改成 `return proxyFor(abs);`（全部分片走源 Worker 代理，旧行为，会按分片消耗 Worker 请求额度）。

**写源必看：壳页面全局 `no-referrer`（v2.1.0）**
- 壳页面 `<head>` 带 `<meta name="referrer" content="no-referrer">`，浏览器从壳页面发出的请求（`fetch`、`<video>`、hls.js、图片）**一律不带 `Referer`**。
- 走本源 Worker `/proxy`、`/img` 的上游请求，`Referer` / `User-Agent` 必须由源 Worker 自己在 `fetch` 头里设置，不依赖浏览器。
- 返回直连第三方 CDN 的 m3u8 / mp4 / 分片前，用**不带 Referer** 的 `curl` 验收：需返回 200/206 且带 `Access-Control-Allow-Origin: *`。CDN 若强制非空 Referer 才放行，该地址不能直连，改回本源 `/proxy?url=...`。
- 不要拿带 `Referer: https://juhe-empty.pages.dev/` 的测试结果判断线上可用（不少 CDN 会把这个当外链直接 403，例如 fkbae 的 BunnyCDN；不带 Referer 反而 206）。
- 一个源可能有多种播放器/格式（如 fkbae 老文章 `snstr.php` 只有 mp4、新文章 `snstrhls.php` 只有 m3u8）：按详情内容选择端点，并在 `/play` 用 `Range: bytes=0-0` 探活、失败换下一个候选，至少跨几页抽样测试。
- `/play` 返回的 `header.referer` 只对支持自定义请求头的 App/TVBox 播放器有效；网页 hls.js 分片直连不会带 Referer。

**壳/前端地址改写规则（v2.1.0，写源时按这个对齐）**：
- 源返回的自身绝对地址（如 `https://juhe-src-xxx.pages.dev/proxy?url=...`）**原样保留**，浏览器直连源 Worker；
- 以 `/` 开头且在 `manifest.routes` 白名单内的路径，补成 `entry.url + 原路径`（前端 `absRemoteData` / 壳 `rewriteRemoteUrl` 都会补）；
- m3u8 文本：保留源站绝对地址，仅把以 `/` 开头的相对行与 `URI="/..."` 补成源站绝对地址；
- 302 Location：相对路径补成源站绝对地址；绝对地址原样保留；
- 其它外部域名（图片 CDN、视频 CDN）保持不变，浏览器直连；
- `/s/<id>/...` 同源网关仍可手动访问，作为旧源兼容与直连失败回退。

---

## 6. 第五步：本地自检与联调

### 6.1 直接跑源文件自检（无需部署）

```bash
# 在项目根目录（sources/ 的上一级）
node tools/source_check.mjs --file sources/mysrc.js
```

它会起一个临时本地 HTTP 服务加载源文件，逐项检查：`/source.json` 清单合法性（id/api/字段长度/routes 与 imgProxy 一致性/secs key）、OPTIONS CORS 与 GET `Access-Control-Allow-Origin`（浏览器直连必需）、`/health`、`/stats`、`/home`、`/category`（含换 type/sort 重试取到第一条卡片）、`/detail`（vod_play_url 能否解析出选集）、`/play`（url 形态、m3u8 是否可访问、分片是否直连 CDN 或仍经代理、key URI 是否相对路径）、`/search`、`/go`。最后输出 `通过 / 警告 / 失败` 统计，有失败时退出码 1。

### 6.2 检查已部署的源（Pages / Worker 均可）

```bash
# 方案 A（Pages）部署的地址
node tools/source_check.mjs https://juhe-src-mysrc.pages.dev
# 方案 B（Worker）部署的地址
node tools/source_check.mjs https://juhe-src-mysrc.你的子域.workers.dev
```

> 若本机网络被 DNS 污染打不开 `workers.dev`，脚本会报 fetch failed；可改用方案 A 的 `pages.dev` 地址、在能访问的机器/线上用，或只跑 `--file` 自检后直接在壳里验证。

### 6.3 wrangler 本地预览（可选）

```bash
cp sources/mysrc.js worker.js
npx wrangler dev worker.js --port 8787
# 另开终端
curl http://127.0.0.1:8787/source.json
curl "http://127.0.0.1:8787/category?type=6&sort=hits&pg=1"
```

### 6.4 与壳本机联调（可选）

壳默认拒绝导入本机/内网地址；本机调试时给壳加环境变量 `ALLOW_PRIVATE_SOURCES=1`（仅本机，线上别开），然后导入 `http://127.0.0.1:8787`（前端页面导入时可能被浏览器/网络限制，建议直接用接口）：

```bash
curl -X POST http://127.0.0.1:8788/api/sources/import \
  -H 'Content-Type: application/json' -d '{"url":"http://127.0.0.1:7878"}'
```

---

## 7. 第六步：部署为独立源（两种方案）

源文件是 `export default { manifest, handlers, routes, fetch }` 的单文件 ES Module，**同一份代码两种部署方案任选其一，效果等价**：

- **方案 A：Pages Functions**（推荐）→ 地址 `https://juhe-src-<id>.pages.dev`，不需要自备子域，国内一般可直连；
- **方案 B：Worker** → 地址 `https://juhe-src-<id>.<你的子域>.workers.dev`。

> 命名约定：源 id 为 `<id>`（= `manifest.id`），部署名统一用 `juhe-src-<id>`（Pages 项目名 / Worker 名都按这个来）。

### 方案 A：Pages Functions（地址 https://juhe-src-<id>.pages.dev）

原理：源 JS 原样作为 Pages 项目的 advanced mode 入口 `_worker.js`，不需要改动任何代码。

#### A-1：wrangler 命令行

新建一个部署目录（例如 `out/deploy_src_mysrc/`）：

```toml
# wrangler.toml
name = "juhe-src-mysrc"
pages_build_output_dir = "./dist"
compatibility_date = "2026-12-28"
```

```bash
mkdir -p dist && cp sources/mysrc.js dist/_worker.js
npx wrangler pages project create juhe-src-mysrc --production-branch=main   # 仅首次
npx wrangler pages deploy --project-name=juhe-src-mysrc --branch=main --commit-dirty=true
# 得到：https://juhe-src-mysrc.pages.dev
```

#### A-2：Dashboard 手动拖拽（不用命令行）

1. 本地准备一个只含 `_worker.js` 的文件夹（如 `juhe-src-mysrc/`），把 `sources/mysrc.js` 整份复制进去并改名为 `_worker.js`：
   ```
   juhe-src-mysrc/
   └─ _worker.js      ← 内容 = sources/mysrc.js，一字不改
   ```
   注意：`_worker.js` 必须在文件夹根目录（不要套一层 `dist/`）；可直接拖文件夹，也可打包成 zip 拖。
2. Cloudflare Dashboard → **Workers & Pages → 创建 → Pages → 拖拽上传 / 上传资产（Direct Upload / Drag and drop your files）**。
3. 项目名填 `juhe-src-mysrc`（决定最终地址 `https://juhe-src-mysrc.pages.dev`），把文件夹或 zip 拖进上传框 → **部署站点（Deploy site）**。
4. 以后更新：进该项目 → **创建新部署（Create new deployment）** → 选 **Production** → 重新拖最新文件夹 → 保存并部署。

注意：

- 控制台拖拽上传只支持 `_worker.js` 单文件，**不支持 `functions/` 文件夹**（那种必须用 wrangler）；源都是单文件，不受影响。
- Direct Upload 项目不能事后改成 Git 集成，更新就是再拖一次（或改用 wrangler 命令部署同名项目）。
- 新建的 `<项目名>.pages.dev` 子域解析偶尔要等几分钟才在本地网络生效；公共 DNS（`223.5.5.5` / `8.8.8.8`）能解析即可，用 `nslookup` / `Resolve-DnsName` 确认。

### 方案 B：Worker（地址 https://juhe-src-<id>.<你的子域>.workers.dev）

#### B-1：wrangler 命令行

新建一个部署目录（例如 `workers/mysrc/`）：

```toml
# wrangler.toml
name = "juhe-src-mysrc"
main = "worker.js"
compatibility_date = "2026-12-28"
workers_dev = true
```

```bash
cp sources/mysrc.js worker.js
npx wrangler deploy
# 得到：https://juhe-src-mysrc.<你的子域>.workers.dev
```

#### B-2：Cloudflare Dashboard 手动

Workers & Pages → 创建 → Worker → 编辑代码 → 把 `sources/mysrc.js` **整份**粘贴进去 → 部署 → 记下 `https://xxx.workers.dev`。
（不需要改任何 import/export；文件末尾已包含 `export default { manifest, handlers, routes, fetch }`。）

### 两种方案对比

| | 方案 A：Pages Functions | 方案 B：Worker |
| --- | --- | --- |
| 地址 | `https://juhe-src-<id>.pages.dev`（无需自备子域） | `https://juhe-src-<id>.<你的子域>.workers.dev` |
| 国内直接访问 | 一般可直连（推荐） | 常被 DNS 污染/阻断，本机直连和远程自检不方便 |
| 壳内使用 | 一样（浏览器直连源 Worker；不可达时回退壳网关 `/s/<id>/...`） | 一样（`workers.dev` 在部分网络不可直连，影响直连播放，优先方案 A） |
| 迭代更新 | `wrangler pages deploy ...`，或控制台「创建新部署」重拖 | `wrangler deploy`，或控制台重新粘贴部署 |
| 手动部署载体 | 拖文件夹 / zip（`_worker.js`） | 在 Worker 编辑器粘贴整份代码 |

### 部署后验证

- 浏览器或 `curl` 打开 `https://<部署地址>/source.json` 应返回清单 JSON（`{"api":1,"id":"mysrc",...}`）；
- `https://<部署地址>/health` 返回 `{"ok":true,...}`；
- 本机打不开 `workers.dev` 时，改用方案 A 的 `pages.dev` 地址验证，或只跑 `source_check --file` 后在壳里验证；
- 若是多源项目，注意每个源用不同的部署名（`juhe-src-<id>`），`manifest.id` 也不能重复（壳里同 id 会覆盖导入）。

---

## 8. 第七步：导入壳并验证全链路

### 页面操作

1. 打开壳（如 https://<你的壳域名>.pages.dev）→ 顶栏「换源」→「＋ 导入源」→ 粘贴源地址（Pages 的 `https://juhe-src-<id>.pages.dev` 或 Worker 的 `https://juhe-src-<id>.<子域>.workers.dev` 均可）→ 导入。
2. 导入成功会自动切到新源并出现「导入」徽标；点开任意卡片应能进详情、选集、播放。
3. 长期保存依赖壳绑定 KV：变量名 `SOURCES`（这个空壳已绑定 `juhe-sources`）。

### 接口操作（等价）

```bash
# 导入（同 id 再次导入 = 更新清单与地址）
# 方案 A 地址：https://juhe-src-mysrc.pages.dev；方案 B 地址：https://juhe-src-mysrc.<你的子域>.workers.dev
curl -X POST https://<你的壳域名>.pages.dev/api/sources/import \
  -H 'Content-Type: application/json' -d '{"url":"https://juhe-src-mysrc.pages.dev"}'

# 查看已导入源（含改写后的 imgProxy 等）
curl https://<你的壳域名>.pages.dev/api/sources

# 源更新后刷新所有导入源的清单（重新拉取 /source.json）
curl -X POST https://<你的壳域名>.pages.dev/api/sources/refresh \
  -H 'Content-Type: application/json' -d '{}'

# 移除
curl -X POST https://<你的壳域名>.pages.dev/api/sources/remove \
  -H 'Content-Type: application/json' -d '{"id":"mysrc"}'
```

### 全链路验证（把 `mysrc` 换成你的 id）

```bash
# 1) 列表
curl "https://<你的壳域名>.pages.dev/category?src=mysrc&tid=duanju&pg=1&sort=hits&type=6"
# 2) 详情（用上面的 vod_id）
curl "https://<你的壳域名>.pages.dev/detail?src=mysrc&id=<vod_id>"
# 3) 播放（用 vod_play_url 里第一条 playId）
curl "https://<你的壳域名>.pages.dev/play?src=mysrc&id=<playId>"
# 4) 拿返回的 url：应为源站绝对地址（如 https://juhe-src-mysrc.pages.dev/proxy?url=... 或 CDN 直链；
#    若源返回相对路由，前端直连时会补成 源地址 + 路由）
# 5) 取 m3u8 并抽查首条分片：应直连 CDN 绝对地址（不消耗 Worker 请求）；
#    若有 AES，key URI 应指向源站 /proxy?url=...；两者都应返回 200
```

导入后壳的 `/api/sources` 里该源 `imgProxy` 应形如 `https://juhe-src-mysrc.pages.dev/img?url={url}`（源里写的是 `/img?url={url}` 时，v2.1.0 起补成源站绝对地址；`/s/mysrc/img?url={url}` 仅出现在旧版壳回退模式）。

---

## 9. 第八步：迭代、更新与删除

| 改了什么 | 需要做什么 |
| --- | --- |
| 只改 handler 逻辑 / 代理逻辑 / 解析规则 | 按部署方案重新部署即可（A：`wrangler pages deploy` 或控制台「创建新部署」重拖；B：`wrangler deploy` 或控制台重部署），壳里的源清单没变，马上生效 |
| 改了 `manifest`（name/short/types/sorts/ranks/secs/imgProxy/routes/version） | 重新部署源后，在壳里执行 `POST /api/sources/refresh`（或重新导入同地址/同 id，或在换源列表重导），否则壳 KV 里仍是旧清单 |
| 改了 `manifest.id` | 视为新源：导入新地址；旧 id 条目在壳里点 ✕ 删掉 |
| 源换了地址（如 Worker ↔ Pages、换域名） | 用新地址重新导入（同 id 覆盖），或删除旧条目再导入；旧部署可留着不影响 |
| 不再使用 | 壳「换源」列表该源右侧 `✕`，或 `POST /api/sources/remove {"id":"..."}` |

> 壳的 KV（key `sources_state`）只保存源地址与清单快照，不保存源数据；真实数据每次由远程源（Pages Functions 或 Worker）实时/缓存返回。

---

## 10. 现有 7 个源可参考的模式

| 源文件 | 类型 | 可借鉴的做法 |
| --- | --- | --- |
| `sources/demo.js` | 最小模板 | 零依赖、全部接口、`/img` data: 图片、`/go` 302 |
| `sources/yeshe.js` | HTML 站解析 | 自动寻址（`discoverOrigins/ensureOrigin`）、HTML 解析、m3u8 重写 |
| `sources/huangguo.js` | 接口+代理 | `/hg/proxy` 转发 m3u8/分片/key，保留原始流 |
| `sources/ai.js` | 加密接口 | `/ai/img`、`/ai/play.m3u8?d=`、`/ai/key`、`/ai/seg` 全链路同源代理 |
| `sources/hsck.js` | 多线路池 | 线路失败自动切换、缓存线路、302/代理 |
| `sources/cg51.js` | 动态线路 | 远程获取最新线路、`/cg51/proxy` 与 `/cg51/img` |
| `sources/hlbdy.js` / `sources/mrds.js` | 图集/专栏类 | 详情接口保留 `vod_play_url`（可能为占位单集）确保前端不报错 |

---

## 11. 常见报错与排查

| 现象 | 原因 / 处理 |
| --- | --- |
| 导入报「未能读取源清单（https://.../source.json）」 | 源未部署好、`fetch` 没处理 `/source.json`、路径/地址错、或源站被 Cloudflare 拦截；先在浏览器直接打开 `<源地址>/source.json` 验证 |
| 导入报「源清单 id 不合法」 | `manifest.id` 不是 2–24 位小写字母/数字/`-`/`_`，改后重新部署再导入 |
| 导入报「这是源包代码文件（.js）」 | 不能填 `.js` 地址；把 `sources/<id>.js` 部署成 Pages Functions 或 Worker 后填其根地址 |
| 方案 A 新建的 `juhe-src-<id>.pages.dev` 本机打不开（无法解析域名） | 新 Pages 子域 DNS 还没在本地生效或有负缓存：等几分钟 / 换公共 DNS（`223.5.5.5`、`8.8.8.8`）验证；壳服务端照常可导入 |
| 方案 A 控制台拖拽后访问 404 / 页面空白 | 上传的文件夹里 `_worker.js` 位置不对（必须在拖入文件夹的根目录、文件名带下画线）；或误传了 `functions/` 文件夹（控制台拖拽不支持，改用单文件或 wrangler） |
| 导入成功但首页空白/无内容 | `manifest.secs` 的 `key` 不是 `hot/fresh/top`，或 `/category` 对 `sort/type` 映射后返回空；先单独调 `/category?type=6&sort=hits&pg=1` |
| 首页有内容但详情无选集 | `detail.list[0].vod_play_url` 缺失或格式不对（必须 `名称$playId#名称$playId`） |
| 点击播放无反应/一直加载 | `/play` 返回的 `url` 为空或 404；若返回 `/proxy?...`，检查 `routes` 是否包含 `/proxy`、`/proxy` 是否实现 |
| 封面裂图 | 源返回的 `vod_pic` 外链在浏览器被拦：把 `imgProxy` 指向已实现的 `/img?url={url}` 路由（并加入 `routes`），前端加载失败会自动改走图片代理 |
| 网页播放 403 / 分片 404 | 源站校验 Referer/UA；或 m3u8 内分片/key 是裸相对路径未改写；直连模板下若分片直连被 CDN 拦，把分片改回 `/proxy?url=...` 走源内代理（参考 5.2 的 B 节） |
| 浏览器能开壳但播放/封面请求 workers.dev 失败 | 源返回了指向自身 Worker 的绝对地址且壳没改写到：确认源返回的地址前缀等于壳保存的源地址 origin；或直接在源里返回 `/proxy?...` 相对路由（需在 `routes` 中） |
| 改了 manifest 壳里没变化 | 壳 KV 缓存了导入时的清单快照：`POST /api/sources/refresh` 或删掉重导 |
| 重启壳后导入源消失 | 壳没绑 KV（`/health` 里 `"kv":false`）：绑定 KV 变量名 `SOURCES` 后重新部署，再导入一次 |

---

## 12. 发布前验收清单

- [ ] `node tools/source_check.mjs --file sources/<id>.js` 无 FAIL（WARN 已逐条确认）
- [ ] `GET /source.json`、`GET /health`、`OPTIONS` 正常，`/health` 返回 `ok:true`
- [ ] `/category` 三种 `sort` × 至少一个 `type` 有数据或合理空列表，卡片字段齐全
- [ ] `/detail` 的 `vod_play_url` 能解析出分集，`/play` 返回的 `url` 可拉到 m3u8
- [ ] m3u8 内 https 分片直连源站 CDN 返回 200 且 `Content-Type` 合理（仍走 `/proxy?url=...` 或 `/s/<id>/...` 说明额度优化未生效）；AES key（若有）经源 `/proxy?url=...` 返回 200 的 16 字节
- [ ] 直连 CDN 的 m3u8 / mp4 / 分片在**不带 Referer**时返回 200/206 且带 `Access-Control-Allow-Origin: *`（壳页面全局 `no-referrer`）；带 `Referer: https://juhe-empty.pages.dev/` 的测试结果不作准
- [ ] 至少跨 2–3 页抽样多条内容验证 `/play` 地址不是死链（同源可能老条目只有 mp4、新条目只有 m3u8），并在源里对媒体地址做 `Range: bytes=0-0` 探活
- [ ] 源响应的 JSON、`/play`、`/proxy`、`/img` 都带 `Access-Control-Allow-Origin: *`（浏览器直连必需）
- [ ] 在壳里导入成功，换源列表出现该源，实际点播可播放
- [ ] 壳 `/health` 的 `kv:true`，刷新页面/重新部署后源仍在（KV 持久化生效）