/**
 * 聚合影视 · 源开发教程配套示例源（id: tutorial）
 * ------------------------------------------------------------------
 * 这是《源开发教程》的完整成品，把一个源拆成 5 层来写：
 *   ① __MANIFEST       源的名片：壳导入时读 /source.json，也是前端选项/栏目来源
 *   ② 抓取解析层         fetchListFromUpstream / fetchDetailFromUpstream / resolvePlayFromUpstream
 *                        —— 接真实源站时只改这三个函数（演示用本地示例数据兜底）
 *   ③ 协议适配层         __HANDLERS：/stats /home /category /detail /play /search /go
 *   ④ 资源代理层         __ROUTES：/img（封面回退代理）、/proxy（m3u8 改写：https 分片直连源站，仅子清单/AES key/非 https 分片代理）
 *   ⑤ Worker 入口        __FETCH：CORS、/source.json、/health、接口分发、404、统一异常
 *
 * 部署（两种方案任选，效果等价，推荐方案 A）：
 *   A. Pages Functions：整份复制为 dist/_worker.js + wrangler.toml（name/pages_build_output_dir）后
 *      npx wrangler pages deploy；或文件夹只放 _worker.js 在控制台 Pages 拖拽上传
 *   B. Worker：整份复制为 worker.js + wrangler.toml（name/main/compatibility_date/workers_dev）后 wrangler deploy
 * 自检：node tools/source_check.mjs --file sources/tutorial.js
 * 导入：壳里「换源 → ＋ 导入源」粘贴源根地址（pages.dev 或 workers.dev）
 */

/* ========== 公共小工具 ========== */

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

/* 真实源站域名：抓页面/图片/视频时用；演示数据不依赖它 */
const UPSTREAM_ORIGIN = "https://your-site.example.com";
const MEDIA_REFERER = UPSTREAM_ORIGIN + "/";
const TIMEOUT_MS = 12000;

function __JSON(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    },
  });
}

function timeoutSignal(ms) {
  try { return AbortSignal.timeout(ms); } catch (e) { return undefined; }
}

function absUrl(u, base) {
  try { return new URL(u, base).href; } catch (e) { return u || ""; }
}

function decodeHtml(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/* ========== ① 源清单 manifest ========== */

const __MANIFEST = {
  api: 1,
  id: "tutorial",            // 2-24 位小写字母/数字/-/_
  name: "教程源",             // ≤40 字
  short: "教程",              // ≤8 字，换源按钮文案
  desc: "源开发教程配套示例：列表/详情/播放/搜索/代理全链路",
  version: "1.0.0",
  author: "tutorial",
  builtin: false,
  imgProxy: "/img?url={url}", // 图片回退代理模板（相对路径必须出现在 routes 里）
  routes: ["/img", "/proxy"], // 自定义路由白名单
  types: [
    { v: "6", label: "全部" },
    { v: "1", label: "短剧" },
    { v: "2", label: "纪录片" },
  ],
  sorts: [
    { v: "hits", label: "最热" },
    { v: "time", label: "最新" },
  ],
  ranks: [{ v: "hits", label: "热榜", tip: "按热度排序" }],
  secs: [
    // 首页三栏：key 只能是 hot / fresh / top，前端按 key 取三组数据
    { key: "hot", title: "热播", sort: "hits", type: "6" },
    { key: "fresh", title: "最新", sort: "time", type: "6" },
    { key: "top", title: "短剧", sort: "hits", type: "1" },
  ],
};

/* ========== 演示用“源站数据”（接真实站点后可整段删掉） ========== */

const DEMO_STREAM = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8";

const CATALOG = [
  { id: "t1", name: "教程短剧 · 第一季", type: "1", typeName: "短剧", eps: 3, hot: 98, updated: 20261228, color: "#c2410c" },
  { id: "t2", name: "教程短剧 · 第二季", type: "1", typeName: "短剧", eps: 2, hot: 86, updated: 20261227, color: "#1d4ed8" },
  { id: "t3", name: "教程短剧 · 番外", type: "1", typeName: "短剧", eps: 2, hot: 75, updated: 20261226, color: "#047857" },
  { id: "t4", name: "教程纪录片 · 城市", type: "2", typeName: "纪录片", eps: 1, hot: 70, updated: 20261225, color: "#6d28d9" },
  { id: "t5", name: "教程纪录片 · 山川", type: "2", typeName: "纪录片", eps: 1, hot: 60, updated: 20261224, color: "#be123c" },
  { id: "t6", name: "教程短剧 · 特别篇", type: "1", typeName: "短剧", eps: 2, hot: 92, updated: 20261228, color: "#0369a1" },
];
const PAGE_SIZE = 4;

function demoPoster(text, color) {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="300" height="420" fill="' +
    color +
    '"/><text x="150" y="215" fill="#fff" font-size="24" font-weight="700" text-anchor="middle">' +
    text +
    "</text></svg>";
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

function demoEpisodes(it) {
  const arr = [];
  for (let i = 1; i <= it.eps; i++) {
    arr.push({ name: "第" + i + "集", playId: it.id + "." + i });
  }
  return arr;
}

/* ========== ② 抓取解析层（接真实源站时只改这三个函数） ========== */

/**
 * 抓列表 → 返回 { items:[{ id, name, pic, remarks, type, typeName }], total, page, pagecount }
 * 真实写法示例（JSON 接口）：
 *   const r = await fetch(UPSTREAM_ORIGIN + "/api/list?type=" + type + "&sort=" + sort + "&page=" + pg, {
 *     headers: { "User-Agent": UA, "Accept": "application/json", "Referer": MEDIA_REFERER },
 *     signal: timeoutSignal(TIMEOUT_MS),
 *   });
 *   if (!r.ok) throw new Error("源站列表 HTTP " + r.status);
 *   const data = await r.json();
 *   return { items: (data.list || []).map(x => ({ id: String(x.vod_id), name: x.vod_name, pic: x.vod_pic, remarks: x.vod_remarks, type: String(x.type_id), typeName: x.type_name })), total: data.total || 0, page: pg, pagecount: data.pagecount || 1 };
 * 若源站是 HTML：用 await r.text() 取下页面后正则/字符串切卡片（参考 sources/yeshe.js 的 parseListHtml）。
 */
async function fetchListFromUpstream(type, sort, pg) {
  // 演示：本地 CATALOG 模拟源站列表；type "6" 为全部
  let rows = CATALOG.slice();
  if (type && type !== "6") rows = rows.filter((x) => x.type === type);
  rows.sort((a, b) => (sort === "time" ? b.updated - a.updated : b.hot - a.hot));
  const total = rows.length;
  const pagecount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const start = (pg - 1) * PAGE_SIZE;
  const items = rows.slice(start, start + PAGE_SIZE).map((x) => ({
    id: x.id,
    name: x.name,
    pic: demoPoster(x.typeName, x.color),
    remarks: "全" + x.eps + "集",
    type: x.type,
    typeName: x.typeName,
  }));
  return { items, total, page: pg, pagecount };
}

/**
 * 抓详情 → 返回 { id, name, pic, content, remarks, year, area, actor, director, episodes:[{ name, playId }] }
 * 真实写法示例（HTML 详情页）：
 *   const r = await fetch(UPSTREAM_ORIGIN + "/vod/detail/" + id + ".html", { headers: { "User-Agent": UA }, signal: timeoutSignal(TIMEOUT_MS) });
 *   const html = await r.text();
 *   // 从 html 里解析标题/封面/简介与分集播放标识，拼成 episodes
 */
async function fetchDetailFromUpstream(id) {
  const it = CATALOG.find((x) => x.id === id);
  if (!it) return null;
  return {
    id: it.id,
    name: it.name,
    pic: demoPoster(it.typeName, it.color),
    content: "这是《源开发教程》示例源返回的详情数据：覆盖 列表 → 详情 → 选集 → 播放 全链路。",
    remarks: "全" + it.eps + "集",
    year: "2026",
    area: "大陆",
    actor: "教程演员",
    director: "教程导演",
    episodes: demoEpisodes(it),
  };
}

/**
 * 解析播放 → 返回 { m3u8, referer }
 * playId 就是 vod_play_url 里 $ 后面的那串（如 t1.2 表示 t1 第 2 集）。
 * 真实写法示例：
 *   const r = await fetch(UPSTREAM_ORIGIN + "/play/" + id + ".html", { headers: { "User-Agent": UA, "Referer": MEDIA_REFERER }, signal: timeoutSignal(TIMEOUT_MS) });
 *   const html = await r.text();
 *   const m = /player_aaaa\s*=\s*(\{[\s\S]*?\})/.exec(html);
 *   const realUrl = JSON.parse(m[1]).url; // 可能是 "https://cdn.xxx/xxx/index.m3u8"
 *   return { m3u8: realUrl, referer: UPSTREAM_ORIGIN + "/" };
 */
async function resolvePlayFromUpstream(playId) {
  const id = String(playId || "").split(".")[0];
  const it = CATALOG.find((x) => x.id === id) || CATALOG[0];
  return { m3u8: DEMO_STREAM, referer: MEDIA_REFERER };
}

/* ========== ③ 协议适配层：壳前端约定的标准接口 ========== */

function toCard(x) {
  return {
    vod_id: x.id,
    vod_name: x.name,
    vod_pic: x.pic,
    vod_remarks: x.remarks,
    vod_type: x.typeName,
    type_name: x.typeName,
  };
}

const __HANDLERS = {
  stats: async (url, env, ctx) => {
    let total = 0;
    try { total = (await fetchListFromUpstream("6", "hits", 1)).total; } catch (e) {}
    return __JSON({ total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) });
  },

  // 协议要求 /home 可用；前端首页实际是按 manifest.secs 逐项请求 /category
  home: async (url, env, ctx) => {
    const [a, b, c] = await Promise.all([
      fetchListFromUpstream("6", "hits", 1),
      fetchListFromUpstream("6", "time", 1),
      fetchListFromUpstream("1", "hits", 1),
    ]);
    return __JSON({
      hot: a.items.map(toCard),
      fresh: b.items.map(toCard),
      top: c.items.map(toCard),
      page: 1,
      pagecount: a.pagecount,
      total: a.total,
      top_cats: [{ type_id: "duanju", type_name: "短剧" }],
    });
  },

  // 前端传入：tid=duanju（固定）、pg、sort=hits|time|score、type=6|3|4|1（或自定义）
  category: async (url, env, ctx) => {
    const type = String(url.searchParams.get("type") || "6");
    const sort = String(url.searchParams.get("sort") || "hits");
    const pg = Math.max(1, parseInt(url.searchParams.get("pg") || "1", 10) || 1);
    const data = await fetchListFromUpstream(type, sort, pg);
    return __JSON({
      list: data.items.map(toCard),
      page: data.page,
      pagecount: data.pagecount,
      total: data.total,
      top: [{ type_id: "duanju", type_name: "短剧" }],
    });
  },

  // 前端读 data.list[0]，选集靠 vod_play_url（"第1集$t1.1#第2集$t1.2"）
  detail: async (url, env, ctx) => {
    const id = String(url.searchParams.get("id") || "");
    const d = await fetchDetailFromUpstream(id);
    if (!d) return __JSON({ error: "未找到视频：" + id, list: [] }, 404);
    const vod = {
      vod_id: d.id,
      vod_name: d.name,
      vod_pic: d.pic,
      vod_content: d.content,
      vod_remarks: d.remarks,
      vod_year: d.year,
      vod_area: d.area,
      vod_actor: d.actor,
      vod_director: d.director,
      vod_play_from: __MANIFEST.id,
      vod_play_url: d.episodes.map((e) => e.name + "$" + e.playId).join("#"),
      episodes: d.episodes.map((e) => ({ name: e.name, playId: e.playId, url: "/play?id=" + encodeURIComponent(e.playId) })),
      startIndex: 0,
    };
    return __JSON({ list: [vod], hot: [] });
  },

  // 返回 { url }：前端拿到后直接喂给 hls.js / video；走自己的 /proxy 以便改写 m3u8 与补 Referer
  play: async (url, env, ctx) => {
    const playId = String(url.searchParams.get("id") || "");
    const got = await resolvePlayFromUpstream(playId);
    if (!got || !got.m3u8) return __JSON({ error: "未解析到播放地址", playId }, 404);
    return __JSON({
      id: playId,
      playId,
      url: "/proxy?url=" + encodeURIComponent(got.m3u8),
      header: { referer: got.referer || MEDIA_REFERER },
    });
  },

  // 宿主桥接用：/go/<playId>.m3u8
  go: async (url, env, ctx) => {
    let playId = "";
    try {
      playId = decodeURIComponent(url.pathname.replace(/^\/go\//, "").replace(/\.m3u8$/i, ""));
    } catch (e) {}
    const got = await resolvePlayFromUpstream(playId);
    if (!got || !got.m3u8) return __JSON({ error: "not found" }, 404);
    return new Response(null, {
      status: 302,
      headers: {
        Location: "/proxy?url=" + encodeURIComponent(got.m3u8),
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      },
    });
  },

  search: async (url, env, ctx) => {
    const wd = String(url.searchParams.get("wd") || "").trim().toLowerCase();
    const pg = Math.max(1, parseInt(url.searchParams.get("pg") || "1", 10) || 1);
    const all = await fetchListFromUpstream("6", "hits", 1);
    // 演示：在本地 CATALOG 上做包含匹配（真实源应调用源站搜索接口）
    const hit = CATALOG.filter((x) => !wd || x.name.toLowerCase().includes(wd));
    const total = hit.length;
    const pagecount = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const start = (pg - 1) * PAGE_SIZE;
    const items = hit.slice(start, start + PAGE_SIZE).map((x) => ({
      id: x.id,
      name: x.name,
      pic: demoPoster(x.typeName, x.color),
      remarks: "全" + x.eps + "集",
      type: x.type,
      typeName: x.typeName,
    }));
    void all;
    return __JSON({ list: items.map(toCard), page: pg, pagecount, total });
  },
};

/* ========== ④ 资源代理层：图片 /img 与播放入口 /proxy ========== */

/** 把 m3u8 里的分片行、#EXT-X-KEY 的 URI 补成绝对地址（相对路径能正确解析） */
/**
 * v2.1.0 直连模板：https 视频分片直连源站 CDN（不消耗 Worker 请求额度），
 * 仅 .m3u8 子清单、#EXT-X-KEY（AES 密钥）、非 https 的 #EXT-X-MAP、http 明文分片改走源内 /proxy 代理。
 * 若源站 CDN 校验 Referer/UA 导致分片不能直连，把分片分支改成 return proxyFor(abs);
 */
function rewriteM3u8Text(text, baseUrl, origin) {
  const PREFIX = "/proxy?url=";
  const proxyFor = (abs) => origin + PREFIX + encodeURIComponent(abs);
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.charAt(0) === "#") {
        if (/^#EXT-X-KEY/i.test(t)) {
          return line.replace(/URI="([^"]+)"/g, function (m, u) {
            return 'URI="' + proxyFor(absUrl(decodeHtml(u), baseUrl)) + '"';
          });
        }
        if (/^#EXT-X-MAP/i.test(t)) {
          return line.replace(/URI="([^"]+)"/g, function (m, u) {
            const abs = absUrl(decodeHtml(u), baseUrl);
            return 'URI="' + (/^https:/i.test(abs) ? abs : proxyFor(abs)) + '"';
          });
        }
        return line;
      }
      const abs = absUrl(t, baseUrl);
      if (/\.m3u8(?:$|[?#])/i.test(abs) || !/^https:/i.test(abs)) return proxyFor(abs);
      return abs;
    })
    .join("\n");
}

const __ROUTES = {
  // 图片代理：/img?url=<encodeURIComponent(图片地址)>
  "/img": async (url, env, ctx) => {
    const target = url.searchParams.get("url") || "";
    if (target.startsWith("data:")) {
      // data: 图片直接解码回传（demo.js 同款做法）
      const comma = target.indexOf(",");
      if (comma < 0) return new Response("Bad data url", { status: 400 });
      const meta = target.slice(5, comma);
      const body = decodeURIComponent(target.slice(comma + 1));
      return new Response(body, { headers: { "Content-Type": meta.split(";")[0] || "image/svg+xml", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" } });
    }
    let t;
    try { t = new URL(target); } catch (e) { return new Response("Bad url", { status: 400 }); }
    if (!/^https?:$/.test(t.protocol)) return new Response("Bad url", { status: 400 });
    let r;
    try {
      r = await fetch(t.toString(), {
        headers: { "User-Agent": UA, "Referer": t.origin + "/", "Accept": "image/avif,image/webp,image/*,*/*;q=0.8" },
        signal: timeoutSignal(TIMEOUT_MS),
      });
    } catch (e) {
      return new Response("Fetch error: " + e.message, { status: 502 });
    }
    if (!r.ok) return new Response("Upstream " + r.status, { status: r.status });
    const ct = r.headers.get("content-type") || "";
    const m = t.pathname.match(/\.(png|jpe?g|webp|gif)/i);
    let mime = ct;
    if (!/^image\//i.test(ct)) {
      if (m) {
        const ext = m[1].toLowerCase();
        mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "image/" + ext;
      } else mime = "application/octet-stream";
    }
    return new Response(r.body, {
      status: 200,
      headers: { "Content-Type": mime, "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" },
    });
  },

  // 播放代理：/proxy?url=<encodeURIComponent(m3u8或分片或key的地址)>
  "/proxy": async (url, env, ctx) => {
    const target = url.searchParams.get("url") || "";
    let t;
    try { t = new URL(target); } catch (e) { return new Response("Bad url", { status: 400 }); }
    if (!/^https?:$/.test(t.protocol)) return new Response("Bad url", { status: 400 });

    const reqHeaders = { "User-Agent": UA, "Referer": MEDIA_REFERER };
    const range = url.searchParams.get("_range"); // 如源站分片需要 Range，可按需透传
    if (range) reqHeaders["Range"] = range;

    let r;
    try {
      r = await fetch(t.toString(), { headers: reqHeaders, signal: timeoutSignal(20000) });
    } catch (e) {
      return new Response("Fetch error: " + e.message, { status: 502 });
    }
    if (!r.ok) return new Response("Upstream " + r.status, { status: r.status });

    const ct = r.headers.get("content-type") || "";
    if (/mpegurl/i.test(ct) || /\.m3u8$/i.test(t.pathname)) {
      const txt = await r.text();
      const rewritten = rewriteM3u8Text(txt, t.toString(), url.origin);
      return new Response(rewritten, {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-cache",
        },
      });
    }

    // 分片 / 密钥等二进制：流式透传
    let outType = ct || "application/octet-stream";
    if (/\.ts$/i.test(t.pathname)) outType = "video/mp2t";
    else if (/\.(m4s|mp4)$/i.test(t.pathname)) outType = "video/mp4";
    else if (/\.aac$/i.test(t.pathname)) outType = "audio/aac";
    else if (/\.key$/i.test(t.pathname)) outType = "application/octet-stream";
    return new Response(r.body, {
      status: 200,
      headers: {
        "Content-Type": outType,
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": /\.key$/i.test(t.pathname) ? "no-store" : "public, max-age=600",
      },
    });
  },
};

/* ========== ⑤ Worker 入口：路由分发 ========== */

async function __FETCH(request, env, ctx) {
  env = env || {};
  const url = new URL(request.url);

  if (request.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "*",
      },
    });
  }

  const path = url.pathname.replace(/\/+$/, "") || "/";

  // 源清单：壳导入时读这里；/manifest.json、/manifest、/ 也返回同一份
  if (path === "/" || path === "/source.json" || path === "/manifest.json" || path === "/manifest") {
    return __JSON(__MANIFEST);
  }
  if (path === "/health") {
    return __JSON({ ok: true, id: __MANIFEST.id, version: __MANIFEST.version, time: Date.now() });
  }

  try {
    if (path === "/stats") return await __HANDLERS.stats(url, env, ctx);
    if (path === "/home") return await __HANDLERS.home(url, env, ctx);
    if (path === "/category") return await __HANDLERS.category(url, env, ctx);
    if (path === "/detail") return await __HANDLERS.detail(url, env, ctx);
    if (path === "/play") return await __HANDLERS.play(url, env, ctx);
    if (path === "/search") return await __HANDLERS.search(url, env, ctx);
    if (path.indexOf("/go/") === 0) return await __HANDLERS.go(url, env, ctx);
    if (typeof __ROUTES[path] === "function") return await __ROUTES[path](url, env, ctx);
    return __JSON({ error: "Not Found", path: path, source: __MANIFEST.id }, 404);
  } catch (e) {
    return __JSON({ error: String((e && e.message) || e), source: __MANIFEST.id }, 500);
  }
}

export default {
  manifest: __MANIFEST,
  handlers: __HANDLERS,
  routes: __ROUTES,
  fetch: __FETCH,
};