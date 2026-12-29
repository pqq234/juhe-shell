/**
 * 聚合影视 · 示例远程源（demo）—— 用来体验「壳源分离 / 导入源」
 * ------------------------------------------------------------------
 * 部署（两种方案任选，效果等价，推荐方案 A）：
 *   A. Pages Functions：本文件整份改名 _worker.js 放进文件夹根目录 →
 *      Workers & Pages → 创建 → Pages → 拖拽上传（Direct Upload）→ 部署
 *      得到 https://<项目名>.pages.dev（也可 wrangler pages deploy，见 docs/deploy.md）
 *   B. Worker：Workers & Pages → 创建 Worker → 把本文件整份粘贴 → 部署
 *      得到一个 https://xxx.workers.dev 地址
 * 导入：打开聚合影视壳 → 顶栏「换源」→「＋ 导入源」→ 粘贴上面的源地址
 * 说明：本文件不依赖任何外部接口，返回演示数据；播放使用公开测试流
 *       （https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8）
 * ------------------------------------------------------------------
 */

const DEMO_STREAM = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8";

const __MANIFEST = {
  api: 1,
  id: "demo",
  name: "演示源",
  short: "演示",
  desc: "壳源分离示例源 · 部署为 Worker 后可被壳导入",
  version: "1.0.0",
  author: "聚合影视",
  builtin: false,
  imgProxy: "/img?url={url}",
  routes: ["/img"],
  types: [
    { v: "6", label: "全部演示" },
    { v: "1", label: "短剧" },
    { v: "2", label: "纪录片" },
  ],
  sorts: [
    { v: "hits", label: "最热" },
    { v: "time", label: "最新" },
  ],
  ranks: [
    { v: "hits", label: "演示热榜", tip: "示例数据，用于验证导入链路" },
  ],
  secs: [
    { key: "hot", title: "演示热播", sort: "hits", type: "6" },
    { key: "fresh", title: "演示最新", sort: "time", type: "6" },
    { key: "top", title: "演示短剧", sort: "hits", type: "1" },
  ],
};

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

function poster(title, color) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="300" height="420" fill="' + color + '"/><text x="150" y="215" fill="#fff" font-size="26" font-weight="700" text-anchor="middle">' + title + '</text></svg>';
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

const ITEMS = [
  { id: "d1", name: "演示短剧 · 一", type: "短剧", color: "#c2410c", eps: 3 },
  { id: "d2", name: "演示短剧 · 二", type: "短剧", color: "#1d4ed8", eps: 2 },
  { id: "d3", name: "演示短剧 · 三", type: "短剧", color: "#047857", eps: 2 },
  { id: "d4", name: "演示纪录片 · 一", type: "纪录片", color: "#6d28d9", eps: 1 },
  { id: "d5", name: "演示纪录片 · 二", type: "纪录片", color: "#be123c", eps: 1 },
  { id: "d6", name: "演示短剧 · 四", type: "短剧", color: "#0369a1", eps: 2 },
];

function card(it) {
  return {
    vod_id: it.id,
    vod_name: it.name,
    vod_pic: poster(it.type, it.color),
    vod_remarks: "全" + it.eps + "集",
    vod_type: it.type,
    type_name: it.type,
    vod_update_time: "2026-12-28",
  };
}

function episodesOf(it) {
  const arr = [];
  for (let i = 1; i <= it.eps; i++) {
    arr.push({ name: "第" + i + "集", playId: it.id + "." + i, url: "/play?id=" + it.id + "&ep=" + i });
  }
  return arr;
}

const __HANDLERS = {
  stats: async (url, env, ctx) => __JSON({ total: ITEMS.length, pages: 1 }),

  home: async (url, env, ctx) => {
    return __JSON({
      hot: ITEMS.map(card),
      fresh: ITEMS.slice().reverse().map(card),
      top: ITEMS.slice(0, 3).map(card),
      page: 1,
      pagecount: 1,
      total: ITEMS.length,
      top_cats: [{ type_id: "duanju", type_name: "短剧" }],
    });
  },

  category: async (url, env, ctx) => {
    const t = String(url.searchParams.get("type") || "6");
    let list = ITEMS.slice();
    if (t === "1") list = list.filter(x => x.type === "短剧");
    else if (t === "2") list = list.filter(x => x.type === "纪录片");
    return __JSON({
      list: list.map(card),
      page: 1,
      pagecount: 1,
      total: list.length,
      top: [{ type_id: "duanju", type_name: "短剧" }],
    });
  },

  detail: async (url, env, ctx) => {
    const id = String(url.searchParams.get("id") || "d1");
    const it = ITEMS.find(x => x.id === id) || ITEMS[0];
    const detail = Object.assign(card(it), {
      vod_content: "这是壳源分离示例源返回的演示详情，用来验证：导入源 → 首页 → 详情 → 选集 → 播放 全链路。",
      vod_actor: "演示演员",
      vod_director: "演示导演",
      vod_year: "2026",
      vod_area: "大陆",
      vod_play_from: "demo",
      vod_play_url: episodesOf(it).map(e => e.name + "$" + e.playId).join("#"),
      episodes: episodesOf(it),
      startIndex: 0,
    });
    // 壳的通用详情页读取 data.list[0] 与 vod_play_url（"第1集$playId#第2集$playId"）
    return __JSON({ list: [detail], hot: [] });
  },

  play: async (url, env, ctx) => {
    const id = String(url.searchParams.get("id") || "d1").split(".")[0];
    const ep = String(url.searchParams.get("ep") || "1");
    const it = ITEMS.find(x => x.id === id) || ITEMS[0];
    return __JSON({
      id: it.id,
      ep: ep,
      playId: it.id + "." + ep,
      url: DEMO_STREAM,
      episodes: episodesOf(it),
      header: {},
    });
  },

  go: async (url, env, ctx) => {
    return new Response(null, { status: 302, headers: { "Location": DEMO_STREAM, "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
  },

  search: async (url, env, ctx) => {
    const wd = String(url.searchParams.get("wd") || "").trim();
    const list = wd ? ITEMS.filter(x => x.name.includes(wd)) : ITEMS.slice();
    return __JSON({ list: list.map(card), page: 1, pagecount: 1, total: list.length });
  },
};

const __ROUTES = {
  "/img": async (url, env, ctx) => {
    const target = url.searchParams.get("url") || "";
    if (target.startsWith("data:")) {
      const comma = target.indexOf(",");
      const meta = target.slice(5, comma);
      const body = decodeURIComponent(target.slice(comma + 1));
      return new Response(body, { headers: { "Content-Type": meta.split(";")[0] || "image/svg+xml", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" } });
    }
    return new Response("", { status: 404 });
  },
  "/live.m3u8": async () => new Response("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\n" + DEMO_STREAM + "\n#EXT-X-ENDLIST\n", {
    headers: { "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8", "Access-Control-Allow-Origin": "*" },
  }),
};

async function __FETCH(request, env, ctx) {
  env = env || {};
  const url = new URL(request.url);
  if (request.method === "OPTIONS") {
    return new Response(null, { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "*" } });
  }
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path === "/" || path === "/source.json" || path === "/manifest.json" || path === "/manifest") return __JSON(__MANIFEST);
  if (path === "/health") return __JSON({ ok: true, id: __MANIFEST.id, version: __MANIFEST.version, time: Date.now() });
  try {
    if (path === "/stats") return await __HANDLERS.stats(url, env, ctx);
    if (path === "/home") return await __HANDLERS.home(url, env, ctx);
    if (path === "/category") return await __HANDLERS.category(url, env, ctx);
    if (path === "/detail") return await __HANDLERS.detail(url, env, ctx);
    if (path === "/play") return await __HANDLERS.play(url, env, ctx);
    if (path === "/search") return await __HANDLERS.search(url, env, ctx);
    if (path.indexOf("/go/") === 0) return await __HANDLERS.go(url, env, ctx);
    if (__ROUTES[path]) return await __ROUTES[path](url, env, ctx);
    return __JSON({ error: "Not Found", path: path, source: __MANIFEST.id }, 404);
  } catch (e) {
    return __JSON({ error: String(e && e.message || e), source: __MANIFEST.id }, 500);
  }
}

export default {
  manifest: __MANIFEST,
  handlers: __HANDLERS,
  routes: __ROUTES,
  fetch: __FETCH,
};