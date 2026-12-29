# 聚合影视 · 源开发教程（v2.0.0 壳源分离版 · 零基础实操）

> 读完这份教程，你能独立做出一个**可导入壳、能看列表/详情/选集/播放/搜索、可长期保存在 KV** 的远程数据源。
>
> 配套文件（都在本仓库里）：
> - `sources/tutorial.js`：本教程的**完整成品示例源**，一边看文档一边对照它
> - `sources/demo.js`：最小模板（零上游依赖）
> - `tools/source_check.mjs`：一条命令本地自检源文件
>
> 原理和接口速查见 [docs/source-workflow.md](source-workflow.md)；本教程只讲「**怎么做**」。

---

## 第一课：先搞懂一个「源」到底是什么

聚合影视 v2 是「壳 + 源」分离结构：

- **壳**（`_worker.js`，部署在 `<你的壳域名>.pages.dev` 这类 Pages 上）：只有页面、源管理、分发和网关，不带数据。
- **源**（你自己写的单文件 JS，可以部署成 **Cloudflare Pages Functions** 或 **Cloudflare Worker**，两种方案任选）：负责去目标站抓数据，按固定协议返回 JSON / 图片 / 视频流。
- 用户在壳里「换源 → ＋ 导入源」填的是**源根地址**（方案 A：`https://juhe-src-xxx.pages.dev`；方案 B：`https://juhe-src-xxx.xxx.workers.dev`）。

一次完整播放经过的路径：

```
浏览器
  │ 1. 请求壳的页面（壳只返回页面与源清单）
  │ 2. 列表 / 分类 / 详情 / 播放 / 封面：浏览器直接请求源 Worker
  │    https://源Worker/category?... 等（失败时自动回退壳转发接口 /s/<id>/...）
  ▼
源 Worker（你的代码）
  │ 3. 收到 /category /detail /play /search，或 /proxy?url=...、/img?url=...
  │ 4. 源 Worker 抓目标站 → 返回 JSON / m3u8 / 图片
  │ 5. m3u8 里 https 视频分片直连源站 CDN；子清单 / AES key / 非 https 分片
  │    仍走源 /proxy?url=...
  ▼
目标站（网页 / 接口 / CDN）
```

所以你写一个源只需要关心两件事：

1. **把目标站数据变成壳认识的字段**（`vod_id / vod_name / vod_pic / vod_play_url / play.url` …）
2. **把图片和播放流转出来**（`/img`、`/proxy` 两个代理路由，以及 302 的 `/go`）

---

## 第二课：准备环境

1. **Node.js 18+**（建议 22）。终端执行 `node -v` 确认。
2. **准备一份完整项目目录**（二选一）：
   - 解压 `聚合影视-空壳-v2.0.0.zip`（本教程以它为准，里面 `sources/` 下已有 7 个源 + `demo.js` + `tutorial.js`）
   - 或者用 `聚合影视-空壳/`
3. **wrangler 登录**（用命令部署源时需要，纯控制台手动部署可跳过）：
   ```bash
   npx wrangler --version
   npx wrangler whoami
   ```
   没登录就执行 `npx wrangler login`，浏览器点 Allow。
4. 记住你自己的源部署名规范：`juhe-src-<id>`（如 `juhe-src-tutorial`）。
   - 方案 A（Pages Functions）：地址 `https://juhe-src-<id>.pages.dev`（推荐，无需自备子域，国内一般可直连）
   - 方案 B（Worker）：地址 `https://juhe-src-<id>.<你的子域>.workers.dev`

---

## 第三课：先用现成的 `demo.js` 走通一遍闭环（5 分钟）

写自己的源之前，先体验一遍「源文件 → 部署 → 导入壳 → 能播」，后面所有排错都心里有数。

```bash
cd 聚合影视-空壳

# 1) 本地自检 demo 源（不用部署）
node tools/source_check.mjs --file sources/demo.js
# 期望结尾：=== 结果：通过 15 项，警告 0 项，失败 0 项 ===
```

```bash
# 2) 部署成一个独立源（两种方案任选，推荐方案 A：Pages Functions）
# 方案 A-1：wrangler 命令
mkdir -p deploy_src_demo/dist && cp sources/demo.js deploy_src_demo/dist/_worker.js
cat > deploy_src_demo/wrangler.toml <<'EOF'
name = "juhe-src-demo"
pages_build_output_dir = "./dist"
compatibility_date = "2026-12-28"
EOF
npx wrangler pages project create juhe-src-demo --production-branch=main   # 仅首次
cd deploy_src_demo && npx wrangler pages deploy --project-name=juhe-src-demo --branch=main --commit-dirty=true
# 输出会给出 https://juhe-src-demo.pages.dev

# 方案 A-2：控制台拖拽 —— 文件夹里只放一个 _worker.js（= sources/demo.js 改名），
#   Dashboard → Workers & Pages → 创建 → Pages → 拖拽上传（Direct Upload）→ 项目名 juhe-src-demo → 部署

# 方案 B（Worker）：在 deploy_src_demo/ 里放 worker.js + wrangler.toml（name/main/compatibility_date/workers_dev）后
#   npx wrangler deploy   → 得到 https://juhe-src-demo.<子域>.workers.dev
```

3. 打开壳站点（如 https://<你的壳域名>.pages.dev）→ 顶栏「换源」→「＋ 导入源」→ 粘贴上面的地址（`https://juhe-src-demo.pages.dev` 或 Worker 地址）→ 点导入。
4. 导入成功后页面自动切到「演示源」，首页能看到 6 张演示卡片；点一张 → 进详情 → 选集 → 能播测试流（`test-streams.mux.dev`）。

> 如果本机打不开 `workers.dev` 域名（常见 DNS 污染）：**导入不受影响**（壳在 Cloudflare 边缘拉 `/source.json` 校验），但 v2.1.0 起浏览器默认直连源 Worker——数据接口直连失败会自动回退壳 `/s/<id>/...` 转发，而播放地址里的源域名不可达会播不了，所以**源优先用方案 A 的 `pages.dev` 地址**。本机 `node tools/source_check.mjs https://...workers.dev` 可能报 fetch failed，此时改用 `pages.dev` 地址自检，或 `--file` 模式自检即可。

---

## 第四课：做一个属于自己的源（逐层拆解 `tutorial.js`）

`tutorial.js` 的完整代码在配套文件里，结构就是 5 层：

| 层 | 代码位置 | 作用 | 接真实站点时要改吗 |
| --- | --- | --- | --- |
| ① 清单 | `__MANIFEST` | 源的名片：id、名称、分类/排序/首页栏目、`imgProxy`、`routes` | 改 id/name/types/sorts/secs 等 |
| ② 抓取解析层 | `fetchListFromUpstream` / `fetchDetailFromUpstream` / `resolvePlayFromUpstream` | 去目标站取数据并解析 | **主要改这里** |
| ③ 协议适配层 | `__HANDLERS` | 把解析结果整理成壳认识的 JSON 字段 | 少量改（字段映射） |
| ④ 资源代理层 | `__ROUTES` 的 `/img`、`/proxy` | 代理图片；改写 m3u8 为「https 分片直连、子清单/AES key/非 https 分片代理」 | 一般只改请求头/Referer/是否解密 |
| ⑤ 入口 | `__FETCH` + `export default` | 路由分发、CORS、错误兜底 | 不改 |

### 4.1 第一步：建文件、改清单 `manifest`

```bash
cp sources/tutorial.js sources/mysrc.js
```

打开 `sources/mysrc.js`，改 `__MANIFEST`：

```js
const __MANIFEST = {
  api: 1,
  id: "mysrc",                 // ⚠️ 2-24 位小写字母/数字/-/_；壳里同 id 会覆盖旧源
  name: "我的源",               // ≤40 字
  short: "我的",                // ≤8 字（换源按钮上显示）
  desc: "一句话介绍",           // ≤140 字
  version: "1.0.0",
  author: "you",
  builtin: false,
  imgProxy: "/img?url={url}",  // 图片回退代理：前端加载封面失败时用，{url} 是占位符
  routes: ["/img", "/proxy"],  // ⚠️ 自定义路由白名单：代理路径必须写进来
  types: [                     // 分类下拉
    { v: "6", label: "全部" },
    { v: "1", label: "短剧" },
    { v: "2", label: "纪录片" },
  ],
  sorts: [                     // 排序下拉
    { v: "hits", label: "最热" },
    { v: "time", label: "最新" },
  ],
  ranks: [{ v: "hits", label: "热榜", tip: "按热度排序" }],
  secs: [                      // 首页三栏：key 只能 hot / fresh / top
    { key: "hot", title: "热播", sort: "hits", type: "6" },
    { key: "fresh", title: "最新", sort: "time", type: "6" },
    { key: "top", title: "短剧", sort: "hits", type: "1" },
  ],
};
```

必记规则（违反了会导入失败或前端不显示）：

- `id` 不合法 → 导入时报「源清单 id 不合法」
- `imgProxy` 写了 `/img?url={url}`，但 `routes` 里没 `"/img"` → 图片代理地址不会被壳改写 → 裂图
- `secs` 的 `key` 非 `hot/fresh/top` → 该栏目首页不显示
- `types[].v` / `sorts[].v` 会原样传给 `/category`，你在 `fetchListFromUpstream` 里要把它们翻译成目标站的值

### 4.2 第二步：写抓取解析层（接真实站点的核心）

`tutorial.js` 里演示用本地 `CATALOG` 数组模拟源站，所以三个函数是本地逻辑。接真实站点时，**只改这三个函数**，让它们返回同样的结构即可。

#### (1) 列表：`fetchListFromUpstream(type, sort, pg)`

先决定怎么找数据：打开目标站列表页 → F12 开发者工具 Network（筛选 Fetch/XHR）看有没有 JSON 接口；没有就 View Source / Elements 看 HTML 结构。

**情况 A：目标站有 JSON 接口**

```js
async function fetchListFromUpstream(type, sort, pg) {
  // 把前端的统一值翻译成源站的参数（按实际接口改）
  const typeMap = { "6": "all", "1": "duanju", "2": "jilu" };     // 分类
  const sortMap = { "hits": "hot", "time": "new", "score": "score" }; // 排序
  const qs = new URLSearchParams({
    category: typeMap[type] || "all",
    order: sortMap[sort] || "hot",
    page: String(pg),
    size: "20",
  });
  const r = await fetch(UPSTREAM_ORIGIN + "/api/list?" + qs.toString(), {
    headers: { "User-Agent": UA, "Accept": "application/json", "Referer": MEDIA_REFERER + "/" },
    signal: timeoutSignal(TIMEOUT_MS),
  });
  if (!r.ok) throw new Error("源站列表 HTTP " + r.status);
  const data = await r.json(); // 结构按实际返回改
  const rows = data.list || data.data || [];
  return {
    items: rows.map((x) => ({
      id: String(x.vod_id || x.id),
      name: x.vod_name || x.name || "",
      pic: absUrl(x.vod_pic || x.cover || "", UPSTREAM_ORIGIN),
      remarks: x.vod_remarks || x.remarks || "",
      type: type,
      typeName: x.vod_type || x.type_name || "",
    })),
    total: Number(data.total || rows.length),
    page: pg,
    pagecount: Math.max(1, Number(data.pagecount || data.pages || 1)),
  };
}
```

**情况 B：目标站只有 HTML 页面**

```js
async function fetchListFromUpstream(type, sort, pg) {
  const url = UPSTREAM_ORIGIN + "/list/" + type + "-" + sort + "-" + pg + ".html";
  const r = await fetch(url, {
    headers: { "User-Agent": UA, "Accept": "text/html,*/*", "Referer": MEDIA_REFERER + "/" },
    signal: timeoutSignal(TIMEOUT_MS),
  });
  if (!r.ok) throw new Error("源站列表 HTTP " + r.status);
  const html = await r.text();
  const items = [];
  // 例：卡片形如 <a href="/vod/123.html" title="剧名"><img data-src="/img/1.jpg"><span class="remarks">全12集</span></a>
  const re = /<a[^>]+href="(\/vod\/(\d+)\.html)"[^>]*title="([^"]+)"[\s\S]*?<img[^>]+(?:data-src|src)="([^"]+)"[\s\S]*?<span[^>]*class="[^"]*remarks[^"]*"[^>]*>([^<]*)<\/span>/g;
  let m;
  while ((m = re.exec(html)) && items.length < 30) {
    items.push({
      id: m[2],
      name: decodeHtml(m[3]),
      pic: absUrl(m[4], UPSTREAM_ORIGIN),
      remarks: decodeHtml(m[5] || "").trim(),
      type: type,
      typeName: "",
    });
  }
  // 页码：从分页条提取，如 <a href=".../list/6-hits-3.html">尾页</a>；提取不到就按 1 页
  const pm = html.match(/list\/[^"']*-(\d+)\.html[^>]*>\s*尾页/) || html.match(/尾页[^0-9]*(\d+)/);
  const pagecount = pm ? Math.max(pg, parseInt(pm[1], 10) || pg) : pg;
  return { items, total: items.length * pagecount, page: pg, pagecount };
}
```

> 写 HTML 正则/字符串解析前，先把页面保存到本地，用 Node 反复试到能稳定切出卡片；参考现成源 `sources/yeshe.js`（HTML 解析最全）、`sources/hsck.js`（多线路 + 解析）。

#### (2) 详情：`fetchDetailFromUpstream(id)`

要返回：

```js
{
  id, name, pic, content, remarks, year, area, actor, director,
  episodes: [ { name: "第1集", playId: "123-1" }, ... ]
}
```

真实抓法示例：

```js
async function fetchDetailFromUpstream(id) {
  const r = await fetch(UPSTREAM_ORIGIN + "/vod/" + encodeURIComponent(id) + ".html", {
    headers: { "User-Agent": UA, "Referer": MEDIA_REFERER + "/" },
    signal: timeoutSignal(TIMEOUT_MS),
  });
  if (!r.ok) throw new Error("源站详情 HTTP " + r.status);
  const html = await r.text();

  // 标题、封面、简介：按真实 HTML 的标签/class 取
  const name = decodeHtml((html.match(/<h1[^>]*>([^<]+)<\/h1>/) || [])[1] || "");
  const pic = absUrl((html.match(/<img[^>]+class="pic"[^>]+src="([^"]+)"/) || html.match(/poster="([^"]+)"/) || [])[1] || "", UPSTREAM_ORIGIN);
  const content = decodeHtml((html.match(/<div[^>]+class="[^"]*(?:desc|intro|content)[^"]*"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || "").replace(/<[^>]+>/g, "").trim();

  // 分集：假设页面里有 <a data-vid="123-1">第1集</a> 或 JSON 剧本，按实际情况改
  const episodes = [];
  const re = /<a[^>]+data-vid="([^"]+)"[^>]*>([^<]+)<\/a>/g;
  let m;
  while ((m = re.exec(html))) {
    episodes.push({ name: decodeHtml(m[2]).trim() || ("第" + (episodes.length + 1) + "集"), playId: m[1] });
  }
  return { id, name, pic, content, remarks: "", year: "", area: "", actor: "", director: "", episodes };
}
```

> `playId` 是你自己定义的分集标识（源站播放页 id、URL 片段、`vid-集数` 都行），只要**不含 `#` 和 `$`**，并且 `/play?id=<playId>` 能据此换出 m3u8。详情无分集时前端没有选集入口，一定要保证至少 1 集。

#### (3) 播放：`resolvePlayFromUpstream(playId)`

返回 `{ m3u8, referer }`：

```js
async function resolvePlayFromUpstream(playId) {
  // 例：playId 形如 "123-1"（视频 id-第几集），去抓对应播放页或接口
  const [vid, ep] = String(playId).split("-");
  const r = await fetch(UPSTREAM_ORIGIN + "/play/" + vid + "-" + ep + ".html", {
    headers: { "User-Agent": UA, "Referer": MEDIA_REFERER + "/" },
    signal: timeoutSignal(TIMEOUT_MS),
  });
  if (!r.ok) throw new Error("源站播放页 HTTP " + r.status);
  const html = await r.text();
  // 很多站点把播放信息放在 <script>var player_aaaa = {...}</script> 里
  const m = /player_aaaa\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/.exec(html);
  let real = "";
  if (m) {
    try {
      const obj = JSON.parse(m[1]);
      real = obj.url || "";
      if (String(obj.encrypt) === "1") real = unescape(real);
      else if (String(obj.encrypt) === "2") real = unescape(atob(real));
    } catch (e) {}
  }
  if (!real) throw new Error("详情未解析到播放地址");
  if (real.indexOf("//") !== 0 && real.indexOf("http") !== 0) real = absUrl(real, UPSTREAM_ORIGIN);
  return { m3u8: real, referer: UPSTREAM_ORIGIN + "/" };
}
```

`/play` handler 里把结果拼成自己的代理地址返回：`"/proxy?url=" + encodeURIComponent(got.m3u8)`；这样即使目标站校验 Referer 或 m3u8 里是相对路径，也由你的 `/proxy` 统一处理。v2.1.0 起 `/proxy` 里的 m3u8 改写会把 https 视频分片直接输出为源站 CDN 地址（分片直连，不消耗 Worker 请求），只有子清单、AES key、非 https 分片继续走 `/proxy?url=...`。

### 4.3 第三步：确认协议适配层返回格式（`__HANDLERS`）

`tutorial.js` 的 `__HANDLERS` 已经写好所有适配，**保持返回字段不变**即可。关键点对照：

| 接口 | 前端实际读取的字段 | 注意事项 |
| --- | --- | --- |
| `/category` | `list`、`page`、`pagecount`、`total` | 卡片至少含 `vod_id, vod_name, vod_pic`；可选 `vod_remarks, vod_type, type_name`；首页三栏和分类/榜单页都调用它 |
| `/detail` | `list[0]` 里的 `vod_name/vod_pic/vod_content/vod_remarks/vod_year/...` 和 **`vod_play_url`** | 前端只用 `vod_play_url` 解析选集（`第1集$playId#第2集$playId`），必须拼对 |
| `/play` | `url`（还可带 `header`） | `url` 走自己的 `/proxy?url=...` 或直链绝对地址 |
| `/search` | `list`、`page`、`pagecount` | 支持 `wd`、`pg` 参数 |
| `/home` | `hot / fresh / top` | 协议要求存在（自检用）；前端首页实际逐项调 `/category` |
| `/stats` | `total / pages` | 建议实现，方便自检/监控 |
| `/go/<playId>.m3u8` | 302 `Location` 或直接 m3u8 | 宿主 App 桥接播放用；网页版走 `/play` |

`__HANDLERS.detail` 里注意：

```js
vod_play_url: d.episodes.map((e) => e.name + "$" + e.playId).join("#"),
```

### 4.4 第四步：理解资源代理层（`__ROUTES`）

**`/img`（图片代理）要点**

- 只接受 `http/https`（以及演示里的 `data:`）；别把非图片内容当图片返回；
- 带上 `User-Agent` 和 `Referer`（很多图床/源站防盗链）；
- 上游 `Content-Type` 不是 `image/*` 时按 URL 后缀兜底；返回 `Cache-Control: public, max-age=86400`；
- 如果是加密图片（AES/XOR 密文），先解密再按文件魔数修正 MIME（参考原版 `picDecrypt + detectMime`、`sources/hlbdy.js` / `sources/cg51.js` 的 `handleImageProxy`）。

**`/proxy`（播放代理）要点**

- 上游返回 m3u8（Content-Type 含 `mpegurl` 或路径以 `.m3u8` 结尾）→ 取文本 → 逐行改写（`tutorial.js` 的 `rewriteM3u8Text(text, baseUrl, origin)` 已按 v2.1.0 直连模板实现）：
  - 普通 https 视频分片行 → **保持绝对地址直连源站 CDN**（不消耗 Worker 请求，这是额度优化的关键）；
  - `.m3u8` 子清单行 / http 明文分片行 → `origin + "/proxy?url=" + encodeURIComponent(abs)`；
  - `#EXT-X-KEY` 的 `URI="..."` → `origin + "/proxy?url=" + encodeURIComponent(abs)`（AES key 常校验 Referer/UA）；
  - `#EXT-X-MAP` 的 `URI="..."` → https 直连，否则代理；
- 分片 `.ts`、密钥 `.key` 等二进制直接 `new Response(r.body, ...)` 透传，别整段读进内存；
- 如果源站 CDN 校验 Referer/UA，分片不能直连，就把分片分支改成 `origin + "/proxy?url=" + encodeURIComponent(abs)`（全部分片走代理，能播但会按分片消耗 Worker 请求额度）；
- **源站直连与地址补全规则（v2.1.0）**：浏览器默认直连源 Worker，所以源响应要带 `Access-Control-Allow-Origin: *`。源返回的 `imgProxy`、JSON 字符串、m3u8 文本、302 Location 里：
  - 写 `"/proxy?url=..."`、`"/img?url=..."`（相对路径 + 在 `manifest.routes` 里）→ 前端/壳补成 `https://<源地址>/proxy?...`，最稳；
  - 写 `https://你的worker.pages.dev/proxy?...`（绝对自身地址）→ 原样保留；
  - 写成相对路径但不在 `routes` 里 → 不补全 → 浏览器请求到错误路径 → 404；
  - m3u8 文本里的**裸相对分片路径**（如 `0001.ts`）不会自动补全 → 必须由你的源在 `/proxy` 里转成绝对地址；
  - `/s/<id>/...` 壳同源网关仍保留（兼容/回退），但默认链路不再经过它。

> **写源必看：壳页面是全局 `no-referrer`，直连 CDN 的地址要按「不带 Referer」验收**
>
> v2.1.0 的壳页面在 `<head>` 里加了一行 `<meta name="referrer" content="no-referrer">`：浏览器从壳页面发出的**所有**请求（`fetch`、`<video>`、hls.js 的 XHR、图片、iframe）都不带 `Referer` 头，也不把壳域名 `juhe-empty.pages.dev` 传给第三方。写源时按下面几条处理：
>
> 1. **走本源 Worker `/proxy`、`/img` 的请求不受影响**：上游要的 `Referer` / `User-Agent` 必须由你在源 Worker 的 `fetch` 里设置（`headers: { "Referer": "https://源站/", "User-Agent": UA }`），不要依赖浏览器带过来。
> 2. **返回直连第三方 CDN 的 m3u8 / mp4 / 分片时，必须测「不带 Referer」**：浏览器直连时没有 Referer，如果 CDN 强制要求非空 Referer 才给 200/206，这个地址在网页里就会 403/失败。这种地址应改回本源 `/proxy?url=...` 代理（能播，但会消耗 Worker 请求），不要直接返回 CDN 直链。
> 3. **验收命令不要用壳域名 Referer 当标准**：
>    ```bash
>    # 线上浏览器的真实行为：不带 Referer
>    curl.exe -sS -o NUL -w "%{http_code} %{content_type}\n" "<直连地址>"
>    # 对照：带壳域名 Referer（很多 CDN 会直接 403，不能拿这个结果判断线上可用）
>    curl.exe -sS -o NUL -w "%{http_code} %{content_type}\n" -H "Referer: https://juhe-empty.pages.dev/" "<直连地址>"
>    ```
>    顺便确认响应带 `Access-Control-Allow-Origin: *`；m3u8 抽第一条分片按同样方式测（例如 fkbae 的 BunnyCDN 对带壳域名 Referer 的分片返回 403，不带 Referer 返回 206，所以分片可以直连）。
> 4. `/play` 返回的 `header.referer` 只对支持自定义请求头的播放器（部分 App/TVBox）有意义；网页版 hls.js 直连分片时不会带 Referer，别指望靠 `header.referer` 解决直链防盗链。
> 5. **同一源可能有多套播放器/格式，别只测第一条**：例如 fkbae 老文章内嵌 `snstr.php`（只有 mp4）、新文章内嵌 `snstrhls.php`（只有 m3u8），抓错接口会拿到 404 死链。解析播放地址时按条目内容选择对应接口，并在 `/play` 里对拿到的媒体地址做一次 `Range: bytes=0-0` 探活（失败就换下一个候选）；测试时至少跨几页抽样。

### 4.5 第五步：入口 `__FETCH`（不用改，知道顺序即可）

```
OPTIONS → 204 + CORS
/ 或 /source.json 或 /manifest.json 或 /manifest → 返回 __MANIFEST
/health → {ok:true,id,version}
/stats /home /category /detail /play /search /go/* → __HANDLERS
__ROUTES 里的路径（/img /proxy） → 代理
其它 → 404 JSON
任何异常 → 500 JSON（不要让 Worker 直接崩）
```

### 4.6 第六步：本地自检

改完 `sources/mysrc.js` 后：

```bash
node tools/source_check.mjs --file sources/mysrc.js
```

它会用临时本地服务加载你的源文件并跑 9 组检查（清单合法性、CORS、`/health`、`/stats`、`/home`、`/category`、`/detail` 与 `vod_play_url`、`/play` 与 m3u8 形态、`/search`、`/go`）。

`tutorial.js` 的实测输出（核心项全过，新增 CORS/分片直连检查）：

```
1) 源清单 /source.json   [OK] id=tutorial
2) CORS 与 /health      [OK] OPTIONS 预检可用，CORS=*
3) /stats               [OK] total=6 pages=2
4) /home                [OK] hot=4 fresh=4 top=4
5) /category            [OK] 返回 4 条，page=1 pagecount=2 total=6
6) /detail              [OK] vod_play_url 解析出 3 集，首集 playId=t1.1
7) /play                [OK] 返回 /proxy?url=...（命中 routes，前端直连时会补成 源地址 + /proxy?url=...）
8) /search              [OK] 返回 4 条
9) /go/<playId>.m3u8    [OK] 302 → /proxy?url=...
=== 结果：通过 14 项，警告 0 项，失败 0 项 ===
```

**WARN 怎么处理**：按提示逐条看——常见的有 `imgProxy 相对路径未在 routes`、`secs key 不是 hot/fresh/top`、`m3u8 分片是相对路径`、`/go 未返回 302 或 m3u8`。都是建议项，但修掉更稳。

> 想看 `/proxy` 实际效果（自检脚本不抓相对地址）：把 `tutorial.js` 起本地服务后访问
> `http://127.0.0.1:8931/proxy?url=https%3A%2F%2Ftest-streams.mux.dev%2Fx36xhzz%2Fx36xhzz.m3u8`
> 返回的 m3u8 中：普通 https `.ts` 分片行应保持 `https://test-streams.mux.dev/...ts` 绝对地址（直连）；`.m3u8` 子清单行应被改写为 `http://127.0.0.1:8931/proxy?url=...`（继续代理改写）。

### 4.7 第七步：部署为独立源（两种方案）

同一份 `sources/mysrc.js` 可以部署成 Pages Functions 或 Worker，**任选其一，效果等价**。

**方案 A：Pages Functions（推荐，地址 `https://juhe-src-mysrc.pages.dev`）**

在临时目录 `deploy_src_mysrc/`：

```
deploy_src_mysrc/
├─ wrangler.toml
└─ dist/
   └─ _worker.js      ← 把 sources/mysrc.js 整份复制过来改名（内容完全一致，不用改）
```

```toml
name = "juhe-src-mysrc"
pages_build_output_dir = "./dist"
compatibility_date = "2026-12-28"
```

```bash
cd deploy_src_mysrc
npx wrangler pages project create juhe-src-mysrc --production-branch=main   # 仅首次
npx wrangler pages deploy --project-name=juhe-src-mysrc --branch=main --commit-dirty=true
# 成功输出：https://juhe-src-mysrc.pages.dev
```

或者不用命令行（控制台手动拖拽）：准备一个只含 `_worker.js` 的文件夹（`sources/mysrc.js` 改名放根目录，不要套 `dist/`）→ Dashboard → **Workers & Pages → 创建 → Pages → 拖拽上传（Direct Upload）** → 项目名 `juhe-src-mysrc` → 拖入文件夹 → 部署站点。以后更新点「创建新部署 → Production」重拖一次。
（控制台拖拽只支持 `_worker.js` 单文件，不支持 `functions/` 文件夹。）

**方案 B：Worker（地址 `https://juhe-src-mysrc.<你的子域>.workers.dev`）**

```
deploy_src_mysrc/
├─ worker.js         ← 把 sources/mysrc.js 整份复制过来改名
└─ wrangler.toml
```

```toml
name = "juhe-src-mysrc"
main = "worker.js"
compatibility_date = "2026-12-28"
workers_dev = true
```

```bash
cd deploy_src_mysrc
npx wrangler deploy
# 成功输出：https://juhe-src-mysrc.<你的子域>.workers.dev
```

或者不用命令行：Cloudflare Dashboard → Workers & Pages → 创建 → Worker → 编辑代码 → 把 `sources/mysrc.js` 整份粘贴进去 → 部署。

**部署成功判定**：打开 `https://<部署地址>/source.json` 能看到 `{"api":1,"id":"mysrc",...}`；`/health` 返回 `{"ok":true,...}`。
（本机打不开 `workers.dev` 时，改用方案 A 的 `pages.dev` 地址验证，或用 `node tools/source_check.mjs https://...` 在能联网的机器验证，或直接下一步用壳验证。新建的 `pages.dev` 子域解析可能要几分钟才在本地生效。）

### 4.8 第八步：导入壳并全链路验证

**页面操作**：打开壳 → 顶栏「换源」→「＋ 导入源」→ 粘贴源地址（方案 A：`https://juhe-src-mysrc.pages.dev`；方案 B：`https://juhe-src-mysrc.<子域>.workers.dev`）→ 导入。成功后自动切换源，出现「导入」徽标，点卡片进详情/播放。

**接口操作**（把地址换成你的壳地址）：

```bash
SHELL=https://<你的壳域名>.pages.dev

# 导入（方案 A 地址；方案 B 把 url 换成 https://juhe-src-mysrc.<子域>.workers.dev）
curl -s -X POST $SHELL/api/sources/import -H 'Content-Type: application/json' \
  -d '{"url":"https://juhe-src-mysrc.pages.dev"}'

# 列出所有源（远程源 url 与 imgProxy 应为源站绝对地址，如 https://juhe-src-mysrc.pages.dev/img?url={url}）
curl -s $SHELL/api/sources

# 1) 列表
curl -s "$SHELL/category?src=mysrc&tid=duanju&pg=1&sort=hits&type=6"
# 2) 详情（用列表里的 vod_id）
curl -s "$SHELL/detail?src=mysrc&id=<vod_id>"
# 3) 播放（用详情 vod_play_url 里的第一个 playId）
curl -s "$SHELL/play?src=mysrc&id=<playId>"
# 4) 取返回 url（应形如 https://juhe-src-mysrc.pages.dev/proxy?url=...），请求它应返回 200 + mpegurl
# 5) 若走回退/兼容网关则为 https://<壳>/s/mysrc/proxy?url=...（壳会转发到源站）；
#    m3u8 里的分片应直接是 https://<源站CDN>/...ts，AES key URI 应指向源站 /proxy?url=...，请求都返回 200
# 6) 源域名浏览器/curl 直接请求 JSON 时应带 Access-Control-Allow-Origin: *
```

**长期保存**：壳已绑定 KV（变量 `SOURCES`），导入即写 KV；换设备/重新部署后仍在。如果 `/health` 里 `"kv":false`，到 Cloudflare Pages 项目 Settings → Bindings 绑定 KV 命名空间，变量名 `SOURCES`，再 Retry deployment。

---

## 第五课：把示例源改成真实源——6 步实操清单

1. **定站点入口**：记下 `https://目标站`，填进 `UPSTREAM_ORIGIN`。
2. **抓列表**：浏览器打开目标站分类页 → Network 找接口或看 HTML 卡片 → 改 `fetchListFromUpstream`；把前端 `type/sort` 映射表写在函数开头（`typeMap / sortMap`）。
3. **抓详情**：打开一部片子的详情页 → 找标题/封面/简介/分集标识 → 改 `fetchDetailFromUpstream`，返回 `episodes:[{name, playId}]`。
4. **抓播放**：打开一集播放页 → 找 m3u8 地址（常藏在 `player_aaaa` JSON、`<video>`、或某个 `/api/play` 接口）→ 改 `resolvePlayFromUpstream`，返回 `{ m3u8, referer }`；若 m3u8 需鉴权，把 `Referer/User-Agent` 填进 `/proxy` 的 `reqHeaders`。
5. **改清单**：`id/name/short/desc`，把 `types` / `sorts` / `secs` 改成目标站真实分类与排序。
6. **自检 → 部署 → 导入 → 验证**（第四课 4.6–4.8 四步；改完按所用部署方案重新部署源：方案 A 重新 `wrangler pages deploy` 或控制台「创建新部署」重拖；方案 B 重新 `wrangler deploy`。只改逻辑时壳里不用动）。

> 如果源站经常换域名：不要写死 `UPSTREAM_ORIGIN`，在抓取前先做「自动寻址 + 缓存 10 分钟 + 失败换下一条线路」。照搬 `sources/yeshe.js` 的 `discoverOrigins / ensureOrigin / probeOrigin` 或 `sources/hsck.js` 的线路池即可。

---

## 第六课：进阶技巧（做到就知道）

| 场景 | 做法 | 参考源 |
| --- | --- | --- |
| 源站换域名/多线路 | `discoverOrigins()` 从公告/仓库页取候选 → 并发探测 → 取第一条可用，缓存 10 分钟；请求异常标坏冷却 90s 换下一条 | `yeshe.js`、`hsck.js`、`cg51.js` |
| 上游是 SPA / API 域名藏在 JS 里 | 抓入口 HTML → 找 `/assets/index-*.js` → 正则取 `baseURL` → 探测接口确认可用 | `ai.js` |
| 列表/详情重复请求 | 内存 Map 缓存 30–300 秒（`{ at, data }`），失败不清缓存/强制刷新 | 各源都有 |
| 图片是加密图（AES/XOR） | 取到二进制先解密，再按文件头魔数（`FFD8` / `8950` / `GIF8` / `RIFF`）判断 MIME | `hlbdy.js`、`cg51.js` |
| m3u8 是 AES-128 加密 | 只把 `#EXT-X-KEY` 的 `URI="/key?..."` 改写成自己的 `/proxy?url=...`；https 视频分片直连源站 CDN 省额度 | `tutorial.js` 的 `rewriteM3u8Text`、`huangguo.js`、`ai.js` |
| 分片也要 Referer（不能直连） | 把 `rewriteM3u8Text` 里分片分支改成 `origin + "/proxy?url=" + encodeURIComponent(abs)`；能直连时保持绝对地址最省额度 | `tutorial.js` 注释 |
| 防止解析报错把 Worker 打崩 | 每个 handler 里 `try/catch` 返回空列表/404 JSON；`__FETCH` 外层兜底 500 JSON | `tutorial.js` |
| 多线路/多分类名 | `types` 直接写源站 slug（如 `24hcg`、`wpcz`），在 `fetchListFromUpstream` 里判断 | `hlbdy.js`、`cg51.js` |

---

## 第七课：常见报错速查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 导入报「未能读取源清单」 | Worker 未部署好 / `__FETCH` 没处理 `/source.json` / 地址不能访问 | 浏览器直开 `<worker>/source.json`；本机被墙就让壳在边缘拉取 |
| 导入报「源清单 id 不合法」 | id 不符合 `^[a-z0-9][a-z0-9_-]{1,23}$` | 改 manifest.id 后重新部署再导 |
| 导入报「这是源包代码文件（.js）」 | 在导入框里填了 `.js` 文件地址 | 先把 `.js` 部署成 Worker，填 Worker 根地址 |
| 换源列表有源但首页空白 | `secs` 的 key 错 / `/category` 映射后返回空 | 直接调 `/category?src=mysrc&type=6&sort=hits&pg=1` 看 JSON；检查 `typeMap/sortMap` |
| 详情进得去但没有选集 | `/detail` 的 `vod_play_url` 缺失或格式错 | 必须 `名称$playId#名称$playId`；自检第 6 项会报 FAIL |
| 点播放一直转圈 / 报错 | `/play` 返回 url 空或 404 | 直接调 `/play?src=mysrc&id=<playId>`；若返回 `/proxy?...`，确认 `routes` 含 `/proxy` 且代理能 200 |
| 封面裂图 | imgProxy 没实现/不在 routes / 源站防盗链 / 加密图 | 用 `<worker>/img?url=<图片>` 直接测；补 Referer；加密图先解密 |
| 播放 403 / 分片 404 | 缺 Referer/UA，或 m3u8 相对分片未改写，或直连分片被源站 CDN 拦截 | 按 4.4 检查 `/proxy` 返回的 m3u8 每一行：分片应为绝对地址（直连）或 `/proxy?url=...`；被 CDN 拦截的分片改回代理 |
| 详情/直连能播，连刷却一直转圈或报 `net::ERR_FAILED` | 返回的是直连 CDN 地址，但该 CDN 对带壳域名 Referer 返回 403；或该条目的 m3u8 是死链（如 fkbae 老文章只存在 mp4） | 直连接口按「不带 Referer」的 `curl` 结果验收（见 4.4 的 no-referrer 提示）；若 CDN 要求非空 Referer 就改走本源 `/proxy`；按条目选对播放器接口并对媒体地址做 `Range: bytes=0-0` 探活 |
| 页面/封面/播放跨域失败（CORS） | 源响应缺 `Access-Control-Allow-Origin: *`，或源域名浏览器不可直连 | 源所有响应加 CORS `*`；源改用 Pages Functions（`*.pages.dev`）部署；`source_check` 第 2 项会检查 |
| 升级后分片仍走源代理、额度没降 | 源还是旧版 `rewriteM3u8Text`（全部分片 `/proxy?url=`） | 用 v2.1.0 模板改写并重新部署源，见 `docs/quota-optimization.md` |
| 改了 manifest 壳里没变 | 壳 KV 存的是导入时的清单快照 | `curl -s -X POST $SHELL/api/sources/refresh -H 'Content-Type: application/json' -d '{}'` 或删除后重导 |
| 换浏览器/换设备源没了 | 壳没绑 KV（`/health` 里 `kv:false`） | 绑 KV 变量 `SOURCES` 后重新部署 |
| 本机 curl workers.dev 超时 | 本机网络 DNS 污染，不是源的问题 | 改用方案 A 的 `pages.dev` 地址；用壳域名验证；或 `source_check --file` |
| 方案 A 新建的 `juhe-src-<id>.pages.dev` 无法解析 | 新子域 DNS 还没在本地生效/有负缓存 | 等几分钟，或换公共 DNS（`223.5.5.5`/`8.8.8.8`）验证；壳服务端导入不受影响 |
| 方案 A 拖拽后访问 404 / 空白 | `_worker.js` 不在拖入文件夹的根目录，或误传了 `functions/` 文件夹 | 文件夹根目录只放 `_worker.js`（= 源文件改名）再拖；`functions/` 只能用 wrangler 部署 |

---

## 第八课：速查卡

```bash
# 自检源文件
node tools/source_check.mjs --file sources/<id>.js
# 自检已部署源（方案 A：pages.dev / 方案 B：workers.dev）
node tools/source_check.mjs https://juhe-src-<id>.pages.dev
node tools/source_check.mjs https://juhe-src-<id>.<子域>.workers.dev
# 部署源（方案 A：Pages Functions；dist/_worker.js + wrangler.toml）
npx wrangler pages deploy --project-name=juhe-src-<id> --branch=main --commit-dirty=true
# 部署源（方案 B：Worker；worker.js + wrangler.toml）
npx wrangler deploy
# 壳侧接口
POST /api/sources/import   {"url":"https://..."}   导入/更新
POST /api/sources/remove   {"id":"..."}            删除
POST /api/sources/refresh  {}                      重新拉取所有导入源的清单
GET  /api/sources                                  源列表（含改写后的 imgProxy）
GET  /s/<id>/<path>                                同源网关（兼容/回退；v2.1.0 默认浏览器直连源 Worker）
GET  /category /detail /play /search /go/*?src=<id>  数据接口
```

| manifest 字段 | 限制 / 说明 |
| --- | --- |
| `api` | 固定 `1` |
| `id` | `^[a-z0-9][a-z0-9_-]{1,23}$`，不能与壳内置源重复 |
| `name` / `short` / `desc` | ≤40 / ≤8 / ≤140 字 |
| `imgProxy` | 推荐 `"/img?url={url}"`，并把 `/img` 放进 `routes`；远程源由壳补成 `https://<源地址>/img?url={url}` |
| `routes` | 必须以 `/` 开头的自定义路径数组（`/img`、`/proxy`…） |
| `types` / `sorts` | `[{ v, label }]`，`v` 原样传给你的 `/category` |
| `ranks` | `[{ v, label, tip }]` |
| `secs` | `[{ key:"hot|fresh|top", title, sort, type }]`，最多 3 项（对应首页三栏） |

---

## 课后练习

1. **改数据**：把 `tutorial.js` 的 `CATALOG` 加 2 条，改 `PAGE_SIZE = 2`，自检确认 `pagecount = 4`。
2. **改代理**：让教程源的 `/play` 直接返回公开测试流绝对地址（不走 `/proxy`），再对比壳 `/play` 返回的地址有何不同（提示：壳会原样保留外部域名）。
3. **接一个真实源**：挑一个短剧站，按第五课 6 步改 `mysrc.js`，通过 `source_check --file`（无 FAIL）后按方案 A 或 B 部署，在壳里导入并实际播放。