/**
 * 聚合影视 · 壳（Shell）v2.0.0 —— 壳源分离版
 * ======================================================================
 * 壳只做四件事：
 *   1) 提供前端页面（内置红果风 SPA），并把「源清单」注入页面
 *   2) 源管理：内置源（BUILTIN_SOURCES）+ 导入的远程源（/api/sources/import|remove|refresh）
 *      · 持久化优先用 KV 绑定 SOURCES；未绑定时退化为进程内存（同一 isolate 内有效）
 *      · 也可用环境变量 SOURCE_PACKS 预置远程源/订阅（逗号或空格分隔的 URL）
 *      · 可选环境变量 ADMIN_TOKEN：设置后导入/移除/刷新需带 x-admin-token 或 token
 *   3) 分发：/home /category /detail /play /go/<id>.<集>.m3u8 /search /stats?src=<id>
 *      · 内置源：进程内直接调用 sources/<id>.js 导出的 handlers
 *      · 导入源：反向代理到其远程 Worker 地址（浏览器侧 URL 由远程源按自身 origin 生成）
 *   4) 内置源的专属路由（由各源清单 routes 声明，壳按清单自动注册）
 *      由各源清单里的 routes 自动注册，壳不写死任何源逻辑
 * ----------------------------------------------------------------------
 * 源包协议（api=1）：见 sources/demo.js、sources/tutorial.js 与 docs/source-protocol.md
 *   manifest: { api,id,name,short,desc,version,author,imgProxy,routes,types,sorts,ranks,secs }
 *   handlers: { stats,home,category,detail,play,go,search }，统一签名 (url, env, ctx) => Response
 *   routes  : { "/xxx": (url, env, ctx) => Response }
 *   fetch   : 独立 Worker 入口，GET /source.json 返回 manifest
 * ======================================================================
 */

/*__BUILTIN_SOURCES__*/

/*__FRONTEND_HTML__*/

const SHELL_VERSION = "2.0.0";
const SOURCE_API_VERSION = 1;
const DEFAULT_SRC = "demo";
const SRC_ALIAS = {};
const ID_RE = /^[a-z0-9][a-z0-9_-]{1,23}$/;
const REMOTE_TTL = 5 * 60 * 1000;
const KV_KEY = "sources_state";

const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    },
  });
}

function timeoutSignal(ms) {
  try { return AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined; } catch (e) { return undefined; }
}

/* ============================================================
 * 基础工具（手写健壮版 + 通用 m3u8 重写，各源模块仍保留自己的实现）
 * ============================================================ */

function detectMime(b) {
  if (!b || b.length < 12) return "";
  if (b[0] === 0xFF && b[1] === 0xD8) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return "";
}

const HLS_JS_VERSION = "1.6.19";
const HLS_JS_URLS = [
  "https://cdn.jsdelivr.net/npm/hls.js@1.6.19/dist/hls.min.js",
  "https://unpkg.com/hls.js@1.6.19/dist/hls.min.js",
  "https://cdn.bootcdn.net/ajax/libs/hls.js/1.6.19/hls.min.js",
];
const HLS_JS_HEADERS = {
  "Content-Type": "application/javascript; charset=utf-8",
  "Cache-Control": "public, max-age=31536000, immutable",
  "Access-Control-Allow-Origin": "*",
};
let hlsJsCache = "";
async function handleHls(request, ctx) {
  const cache = (typeof caches !== "undefined" && caches && caches.default) ? caches.default : null;
  const cacheKey = new Request(new URL("/hls.js?v=" + HLS_JS_VERSION, request.url).toString(), { method: "GET" });
  if (cache) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) return hit;
    } catch (e) {}
  }
  if (hlsJsCache) {
    return new Response(hlsJsCache, { headers: HLS_JS_HEADERS });
  }
  for (const u of HLS_JS_URLS) {
    try {
      const r = await fetch(u, { headers: { "User-Agent": UA }, signal: timeoutSignal(10000) });
      if (!r.ok) continue;
      const js = await r.text();
      if (js.length < 50000 || !js.includes(HLS_JS_VERSION) || !js.includes("MANIFEST_PARSED")) continue;
      hlsJsCache = js;
      const res = new Response(js, { headers: HLS_JS_HEADERS });
      if (cache && ctx && typeof ctx.waitUntil === "function") {
        try { ctx.waitUntil(cache.put(cacheKey, res.clone())); } catch (e) {}
      }
      return res;
    } catch (e) {}
  }
  return new Response("// hls.js load failed", { status: 502, headers: { "Content-Type": "application/javascript; charset=utf-8" } });
}

/* ============================================================
 * 源清单规范化 / 内置源注册
 * ============================================================ */

const UI_DEFAULTS = {
  types: [{ v: "6", label: "全部" }],
  sorts: [{ v: "hits", label: "最新" }],
  ranks: [{ v: "hits", label: "最新榜", tip: "按源站最新发布排序，每日更新" }],
  secs: [{ key: "hot", title: "最新更新", sort: "hits", type: "6" }],
};

function pickArr(v, d) { return Array.isArray(v) && v.length ? v : d; }

function normalizeManifest(raw, fallbackId) {
  const m = raw && typeof raw === "object" ? raw : {};
  const id = String(m.id || fallbackId || "").trim().toLowerCase();
  if (!ID_RE.test(id)) throw new Error("源清单 id 不合法（需为 2-24 位小写字母、数字、- 或 _）");
  return {
    api: Number(m.api) || 1,
    id,
    name: String(m.name || id).slice(0, 40),
    short: String(m.short || m.name || id).slice(0, 8),
    desc: String(m.desc || "").slice(0, 140),
    version: String(m.version || "1.0.0").slice(0, 24),
    author: String(m.author || "").slice(0, 40),
    builtin: !!m.builtin,
    imgProxy: typeof m.imgProxy === "string" && m.imgProxy ? m.imgProxy : "/proxy?url={url}",
    routes: Array.isArray(m.routes) ? m.routes.filter(x => typeof x === "string" && x.indexOf("/") === 0) : [],
    types: pickArr(m.types, UI_DEFAULTS.types),
    sorts: pickArr(m.sorts, UI_DEFAULTS.sorts),
    ranks: pickArr(m.ranks, UI_DEFAULTS.ranks),
    secs: pickArr(m.secs, UI_DEFAULTS.secs),
  };
}

const BUILTIN = [];
const BUILTIN_BY_ID = new Map();
for (const s of BUILTIN_SOURCES) {
  try {
    const manifest = normalizeManifest(s && s.manifest);
    manifest.builtin = true;
    const entry = { kind: "builtin", manifest, source: s };
    BUILTIN.push(entry);
    BUILTIN_BY_ID.set(manifest.id, entry);
  } catch (e) {
    console.log("[shell] 内置源清单无效:", e && e.message || e);
  }
}

/* 内置源专属路由表：由各源 manifest.routes 自动注册（如 /proxy、/hg/proxy、/ai/img…） */
const BUILTIN_ROUTES = new Map();
for (const entry of BUILTIN) {
  for (const r of entry.manifest.routes) BUILTIN_ROUTES.set(r, entry);
}

/* ============================================================
 * 导入源持久化：KV 绑定 SOURCES（推荐）或进程内存兜底
 * ============================================================ */

const MEM_STATE = { imported: [] };

function kvOf(env) {
  return env && env.SOURCES && typeof env.SOURCES.get === "function" && typeof env.SOURCES.put === "function" ? env.SOURCES : null;
}

async function loadImported(env) {
  const k = kvOf(env);
  if (!k) return MEM_STATE.imported.slice();
  try {
    const data = await k.get(KV_KEY, "json");
    if (data && Array.isArray(data.imported)) return data.imported;
  } catch (e) {
    console.log("[shell] 读取 KV 失败:", e && e.message || e);
  }
  return [];
}

async function saveImported(env, list) {
  const clean = list.map(r => ({ id: r.id, url: r.url, manifest: r.manifest, addedAt: r.addedAt || Date.now() }));
  const k = kvOf(env);
  if (!k) { MEM_STATE.imported = clean; return "memory"; }
  await k.put(KV_KEY, JSON.stringify({ imported: clean, updatedAt: Date.now() }));
  return "kv";
}

/* ============================================================
 * 远程源发现与校验
 * ============================================================ */

function guardSourceUrl(raw, env) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch (e) { throw new Error("源地址格式不正确：" + String(raw || "")); }
  if (!/^https?:$/.test(u.protocol)) throw new Error("只支持 http/https 源地址");
  if (u.username || u.password) throw new Error("源地址不支持携带账号密码");
  if (!(env && env.ALLOW_PRIVATE_SOURCES === "1")) {
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (h === "localhost" || h === "0.0.0.0" || h === "::1" || h === "::" || /\.local$/.test(h) ||
        /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
        /^169\.254\./.test(h) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)) {
      throw new Error("源地址不能指向本机或内网（本机调试可设环境变量 ALLOW_PRIVATE_SOURCES=1）");
    }
  }
  return u.toString().replace(/\/+$/, "");
}

async function fetchSourceJson(url) {
  let r;
  try {
    r = await fetch(url, { headers: { "User-Agent": UA, "Accept": "application/json,*/*" }, redirect: "follow", signal: timeoutSignal(8000) });
  } catch (e) {
    throw new Error("无法访问 " + url + "：" + (e && e.message || e));
  }
  if (!r.ok) throw new Error("访问 " + url + " 返回 HTTP " + r.status);
  const txt = await r.text();
  if (txt.length > 512 * 1024) throw new Error("源清单响应过大（>512KB）");
  try { return JSON.parse(txt); } catch (e) { throw new Error("源清单不是合法 JSON：" + url); }
}

/* 从地址发现源：支持 源Worker 根地址 / 直接指向 .json 的地址 / 订阅合集 / 源包 JSON */
async function discoverSource(rawUrl, env, depth) {
  depth = depth || 0;
  if (depth > 3) throw new Error("源包嵌套过深");
  const base = guardSourceUrl(rawUrl, env);
  const u = new URL(base);
  let json;
  let sourceBase;
  if (/\.js$/i.test(u.pathname)) {
    throw new Error("这是源包代码文件（.js），不能直接当源地址：请先把该文件整份部署为 Cloudflare Worker，再填写 Worker 地址（如 https://xxx.workers.dev）");
  }
  if (/\.json$/i.test(u.pathname)) {
    json = await fetchSourceJson(base);
    sourceBase = base.slice(0, base.lastIndexOf("/"));
  } else {
    let lastErr = null;
    for (const t of [base + "/source.json", base + "/manifest.json"]) {
      try { json = await fetchSourceJson(t); sourceBase = base; break; } catch (e) { lastErr = e; }
    }
    if (!json) throw lastErr || new Error("未能读取源清单（" + base + "/source.json）");
  }
  return await interpretDescriptor(json, sourceBase, env, depth);
}

async function interpretDescriptor(json, sourceBase, env, depth) {
  depth = depth || 0;
  if (!json || typeof json !== "object") throw new Error("源包内容不是 JSON 对象");
  if (Array.isArray(json)) json = { sources: json };
  /* 订阅合集：{ "sources": [ "url" | {url,...} | 源包对象 ] } */
  if (Array.isArray(json.sources)) {
    const out = [];
    const errs = [];
    for (const item of json.sources) {
      try {
        if (typeof item === "string") out.push(...await discoverSource(item, env, depth + 1));
        else if (item && typeof item === "object") out.push(...await interpretDescriptor(item, sourceBase, env, depth + 1));
      } catch (e) { errs.push(String(e && e.message || e)); }
    }
    if (!out.length) throw new Error("订阅里没有可用源" + (errs.length ? "：" + errs[0] : ""));
    return out;
  }
  /* 描述型源包：{ url: "https://源Worker", id?, name?, short?, desc?, manifest? } */
  if (typeof json.url === "string" && json.url && !json.handlers) {
    const recs = await discoverSource(json.url, env, depth + 1);
    const rec = recs[0];
    const mm = Object.assign({}, rec.manifest);
    for (const k of ["id", "name", "short", "desc", "version", "author"]) {
      if (typeof json[k] === "string" && json[k]) mm[k] = json[k];
    }
    if (json.manifest && typeof json.manifest === "object") Object.assign(mm, json.manifest);
    mm.builtin = false;
    return [{ id: String(mm.id).toLowerCase(), url: rec.url, manifest: normalizeManifest(mm) }];
  }
  /* 清单本体：来自 /source.json 或内嵌在源包里 */
  const m = json.manifest && typeof json.manifest === "object" ? Object.assign({}, json.manifest) : Object.assign({}, json);
  if (!m.id || !m.name) throw new Error("源包缺少 id / name，也不是可访问的源 Worker 地址");
  m.builtin = false;
  return [{ id: String(m.id).toLowerCase(), url: String(sourceBase || "").replace(/\/+$/, ""), manifest: normalizeManifest(m) }];
}

/* ============================================================
 * 源注册表：内置 + KV/内存导入 + 环境变量 SOURCE_PACKS
 * ============================================================ */

let ENV_PACK_CACHE = { key: "", at: 0, list: [] };

async function getEnvPacks(env) {
  const raw = String((env && env.SOURCE_PACKS) || "").trim();
  if (!raw) return [];
  if (ENV_PACK_CACHE.key === raw && Date.now() - ENV_PACK_CACHE.at < REMOTE_TTL) return ENV_PACK_CACHE.list;
  const out = [];
  for (const u of raw.split(/[\s,]+/).filter(Boolean)) {
    try {
      const recs = await discoverSource(u, env);
      for (const r of recs) out.push({ id: r.id, url: r.url, manifest: r.manifest, addedAt: 0 });
    } catch (e) {
      console.log("[shell] SOURCE_PACKS 加载失败:", u, e && e.message || e);
    }
  }
  ENV_PACK_CACHE = { key: raw, at: Date.now(), list: out };
  return out;
}

async function resolveAll(env) {
  const map = new Map();
  for (const e of BUILTIN) map.set(e.manifest.id, e);
  const importedList = await loadImported(env);
  for (const rec of importedList) {
    try {
      if (!rec || !rec.id || !rec.url) continue;
      if (BUILTIN_BY_ID.has(String(rec.id).toLowerCase())) continue;
      const manifest = normalizeManifest(rec.manifest, rec.id);
      if (BUILTIN_BY_ID.has(manifest.id)) continue;
      map.set(manifest.id, { kind: "imported", manifest, url: String(rec.url).replace(/\/+$/, ""), addedAt: rec.addedAt || 0 });
    } catch (e) {}
  }
  const envPacks = await getEnvPacks(env);
  for (const rec of envPacks) {
    try {
      if (BUILTIN_BY_ID.has(rec.id) || map.has(rec.id)) continue;
      const manifest = normalizeManifest(rec.manifest, rec.id);
      if (map.has(manifest.id)) continue;
      map.set(manifest.id, { kind: "env", manifest, url: String(rec.url).replace(/\/+$/, ""), addedAt: 0 });
    } catch (e) {}
  }
  return map;
}

/* 返回给前端 / API 的公开描述（远程源的相对 imgProxy 自动补成绝对地址） */
/* ---------- 远程源同源化：把远程 Worker 自引用的地址改写为壳网关 /s/<id>/... ----------
 * 远程源部署在 *.workers.dev 等域名上时，浏览器直连这些域名可能不可达；壳在返回
 * JSON / m3u8 / 302 时把「指向远程源自身」的 URL 统一改写为同源网关路径，浏览器只访问壳域名。 */
function gatewayPrefix(entry) {
  return "/s/" + encodeURIComponent(entry.manifest.id);
}
function rewriteRemoteUrl(entry, raw) {
  if (typeof raw !== "string" || !raw) return raw;
  const base = entry.url.replace(/\/+$/, "");
  if (raw === base || raw.indexOf(base + "/") === 0 || raw.indexOf(base + "?") === 0) {
    return gatewayPrefix(entry) + raw.slice(base.length);
  }
  let origin = "";
  try { origin = new URL(entry.url).origin; } catch (e) {}
  if (origin && (raw === origin || raw.indexOf(origin + "/") === 0 || raw.indexOf(origin + "?") === 0)) {
    return gatewayPrefix(entry) + raw.slice(origin.length);
  }
  if (raw.charAt(0) === "/" && raw.charAt(1) !== "/" && raw.indexOf("/s/") !== 0) {
    const p = raw.split(/[?#]/)[0];
    const routes = (entry.manifest && entry.manifest.routes) || [];
    for (const r of routes) {
      if (p === r || p.indexOf(r + "/") === 0) return gatewayPrefix(entry) + raw;
    }
  }
  return raw;
}
function rewriteRemoteValue(entry, val) {
  if (typeof val === "string") return rewriteRemoteUrl(entry, val);
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) val[i] = rewriteRemoteValue(entry, val[i]);
    return val;
  }
  if (val && typeof val === "object") {
    for (const k in val) { if (Object.prototype.hasOwnProperty.call(val, k)) val[k] = rewriteRemoteValue(entry, val[k]); }
    return val;
  }
  return val;
}
function rewriteM3u8(entry, text) {
  const id = encodeURIComponent(entry.manifest.id);
  let origin = "";
  try { origin = new URL(entry.url).origin; } catch (e) {}
  let out = String(text || "");
  if (origin) out = out.split(origin).join("/s/" + id);
  return out.split("\n").map(function (line) {
    const t = line.trim();
    if (t && t.charAt(0) === "/" && t.indexOf("/s/") !== 0) {
      const mapped = rewriteRemoteUrl(entry, t);
      if (mapped !== t) return line.replace(t, mapped);
    }
    return line.replace(/URI="(\/[^"]+)"/g, function (m, u) { return 'URI="' + rewriteRemoteUrl(entry, u) + '"'; });
  }).join("\n");
}

function publicSource(entry) {
  const m = entry.manifest;
  let imgProxy = m.imgProxy || "/proxy?url={url}";
  if (entry.kind !== "builtin") {
    /* 远程源的图片回退代理走壳的同源网关 /s/<id>/...，浏览器只访问壳域名 */
    if (imgProxy.charAt(0) === "/") imgProxy = gatewayPrefix(entry) + imgProxy;
    else imgProxy = rewriteRemoteUrl(entry, imgProxy);
  }
  return {
    id: m.id,
    name: m.name,
    short: m.short,
    desc: m.desc,
    version: m.version,
    author: m.author,
    builtin: entry.kind === "builtin",
    remote: entry.kind !== "builtin",
    origin: entry.kind,
    url: entry.kind === "builtin" ? "" : entry.url,
    imgProxy,
    routes: m.routes,
    types: m.types,
    sorts: m.sorts,
    ranks: m.ranks,
    secs: m.secs,
  };
}

/* ============================================================
 * 分发：内置源进程内调用 / 远程源反向代理
 * ============================================================ */

async function callBuiltin(entry, pathname, url, env, ctx) {
  const h = (entry.source && entry.source.handlers) || {};
  const routes = (entry.source && entry.source.routes) || {};
  const path = pathname.replace(/\/+$/, "") || "/";
  try {
    if (path === "/stats") return await h.stats(url, env, ctx);
    if (path === "/home") return await h.home(url, env, ctx);
    if (path === "/category") return await h.category(url, env, ctx);
    if (path === "/detail") return await h.detail(url, env, ctx);
    if (path === "/play") return await h.play(url, env, ctx);
    if (path === "/search") return await h.search(url, env, ctx);
    if (path.indexOf("/go/") === 0) return await h.go(url, env, ctx);
    if (typeof routes[path] === "function") return await routes[path](url, env, ctx);
    return jsonResp({ error: "Not Found", path: path, source: entry.manifest.id }, 404);
  } catch (e) {
    console.log("[Source Error]", entry.manifest.id, e && e.stack || e);
    return jsonResp({ error: String(e && e.message || e), source: entry.manifest.id }, 500);
  }
}

async function proxyRemote(entry, targetPath, url, request) {
  const target = entry.url + targetPath + url.search;
  const headers = { "User-Agent": UA, "Accept": (request && request.headers.get("accept")) || "*/*" };
  const range = request && request.headers.get("range");
  if (range) headers["Range"] = range;
  let r;
  try {
    r = await fetch(target, { method: request && request.method === "HEAD" ? "HEAD" : "GET", headers, redirect: "manual", signal: timeoutSignal(25000) });
  } catch (e) {
    return jsonResp({ error: "远程源不可用：" + (e && e.message || e), source: entry.manifest.id, url: entry.url }, 502);
  }
  const h = new Headers();
  const ct = r.headers.get("content-type");
  if (ct) h.set("Content-Type", ct);
  h.set("Access-Control-Allow-Origin", "*");
  if (r.status >= 300 && r.status < 400) {
    const loc = r.headers.get("location");
    if (loc) { try { h.set("Location", rewriteRemoteUrl(entry, new URL(loc, target).toString())); } catch (e) { h.set("Location", loc); } }
    return new Response(null, { status: r.status, headers: h });
  }
  const cc = r.headers.get("cache-control");
  if (cc) h.set("Cache-Control", cc);
  const ctl = String(ct || "").toLowerCase();
  const isJson = ctl.indexOf("application/json") >= 0 || ctl.indexOf("+json") >= 0;
  const isM3u8 = ctl.indexOf("mpegurl") >= 0 || /\.m3u8$/i.test(targetPath) || /[?&](?:type|format)=m3u8/i.test(url.search);
  if (r.ok && (!request || request.method !== "HEAD")) {
    if (isJson) {
      let rawText = "";
      try { rawText = await r.text(); } catch (e) {}
      if (rawText) {
        try {
          const data = rewriteRemoteValue(entry, JSON.parse(rawText));
          h.set("Content-Type", "application/json; charset=utf-8");
          return new Response(JSON.stringify(data), { status: r.status, headers: h });
        } catch (e1) {
          return new Response(rawText, { status: r.status, headers: h });
        }
      }
    } else if (isM3u8) {
      try {
        const rawText = await r.text();
        h.set("Content-Type", ct || "application/vnd.apple.mpegurl; charset=utf-8");
        return new Response(rewriteM3u8(entry, rawText), { status: r.status, headers: h });
      } catch (e) {
        return new Response("", { status: r.status, headers: h });
      }
    }
  }
  return new Response(r.body, { status: r.status, headers: h });
}

/* ============================================================
 * 源管理 API
 * ============================================================ */

function checkAdmin(request, url, env, body) {
  const need = String((env && env.ADMIN_TOKEN) || "").trim();
  if (!need) return true;
  const got = (request.headers.get("x-admin-token") || url.searchParams.get("token") || (body && body.token) || "").trim();
  return String(got) === need;
}

async function handleImport(request, env) {
  let body = {};
  try { body = await request.json(); } catch (e) { return jsonResp({ success: false, error: "请求体不是合法 JSON" }, 400); }
  if (!body || typeof body !== "object") return jsonResp({ success: false, error: "请求体格式不正确" }, 400);
  if (!checkAdmin(request, new URL(request.url), env, body)) {
    return jsonResp({ success: false, error: "需要管理口令（服务端设置了 ADMIN_TOKEN，请在弹层下方填写）", needToken: true }, 401);
  }
  let recs = [];
  try {
    if (typeof body.url === "string" && body.url.trim()) {
      recs = await discoverSource(body.url.trim(), env);
    } else if (body.pack !== undefined) {
      let pack = body.pack;
      if (typeof pack === "string") {
        try { pack = JSON.parse(pack); } catch (e) { return jsonResp({ success: false, error: "源包 JSON 解析失败：" + (e && e.message || e) }, 400); }
      }
      recs = await interpretDescriptor(pack, "", env, 0);
    } else {
      return jsonResp({ success: false, error: "请提供 url（源地址）或 pack（源包 JSON）" }, 400);
    }
  } catch (e) {
    return jsonResp({ success: false, error: String(e && e.message || e) }, 400);
  }
  if (!recs.length) return jsonResp({ success: false, error: "没有得到可导入的源" }, 400);

  const list = await loadImported(env);
  const imported = [];
  const skipped = [];
  for (const rec of recs) {
    let manifest;
    try { manifest = normalizeManifest(rec.manifest, rec.id); } catch (e) { skipped.push((rec.id || "?") + "：" + (e && e.message || e)); continue; }
    if (BUILTIN_BY_ID.has(manifest.id)) { skipped.push(manifest.id + "：与内置源 id 冲突，请修改源清单的 id 后再导入"); continue; }
    const item = { id: manifest.id, url: String(rec.url || "").replace(/\/+$/, ""), manifest, addedAt: Date.now() };
    const idx = list.findIndex(x => x.id === manifest.id);
    if (idx >= 0) list[idx] = item; else list.push(item);
    imported.push(manifest.id);
  }
  if (!imported.length) return jsonResp({ success: false, error: skipped.join("；") || "导入失败", skipped }, 400);

  const store = await saveImported(env, list);
  const map = await resolveAll(env);
  const names = imported.map(id => { const e = map.get(id); return e ? e.manifest.name + "（" + id + "）" : id; }).join("、");
  return jsonResp({
    success: true,
    imported,
    skipped,
    store,
    message: names + (store === "memory" ? "" : " · 已写入 KV"),
    notice: store === "memory" ? "未绑定 KV 命名空间 SOURCES，本次导入只保存在当前 Worker 实例的内存中（重启/换节点会丢失）；长期保存请绑定 KV 或使用环境变量 SOURCE_PACKS" : "",
    source: map.get(imported[0]) ? publicSource(map.get(imported[0])) : null,
    list: [...map.values()].map(publicSource),
  });
}

async function handleRemove(request, env) {
  let body = {};
  try { body = await request.json(); } catch (e) {}
  if (!checkAdmin(request, new URL(request.url), env, body)) {
    return jsonResp({ success: false, error: "需要管理口令（ADMIN_TOKEN）", needToken: true }, 401);
  }
  const id = String(body && body.id || "").toLowerCase();
  if (!id) return jsonResp({ success: false, error: "缺少 id" }, 400);
  if (BUILTIN_BY_ID.has(id)) return jsonResp({ success: false, error: "内置源不可移除" }, 400);
  const envPacks = await getEnvPacks(env);
  if (envPacks.some(x => x.id === id)) return jsonResp({ success: false, error: "该源由环境变量 SOURCE_PACKS 预置，需要在控制台移除对应订阅地址" }, 400);
  let list = await loadImported(env);
  const before = list.length;
  list = list.filter(x => x.id !== id);
  if (list.length === before) return jsonResp({ success: false, error: "未找到该导入源" }, 404);
  await saveImported(env, list);
  const map = await resolveAll(env);
  return jsonResp({ success: true, removed: id, list: [...map.values()].map(publicSource) });
}

async function handleRefresh(request, env) {
  let body = {};
  try { body = await request.json(); } catch (e) {}
  if (!checkAdmin(request, new URL(request.url), env, body)) {
    return jsonResp({ success: false, error: "需要管理口令（ADMIN_TOKEN）", needToken: true }, 401);
  }
  const list = await loadImported(env);
  const next = [];
  const failed = [];
  for (const rec of list) {
    try {
      const recs = await discoverSource(rec.url, env);
      const hit = recs.find(x => x.id === rec.id) || recs[0];
      if (!hit) throw new Error("远程清单为空");
      if (BUILTIN_BY_ID.has(hit.manifest.id)) throw new Error("id 与内置源冲突");
      next.push({ id: hit.manifest.id, url: hit.url, manifest: hit.manifest, addedAt: rec.addedAt || Date.now() });
    } catch (e) {
      failed.push(rec.id + "：" + (e && e.message || e));
      next.push(rec);
    }
  }
  await saveImported(env, next);
  const map = await resolveAll(env);
  return jsonResp({ success: true, updated: next.length - failed.length, failed, list: [...map.values()].map(publicSource) });
}

/* ============================================================
 * 壳入口
 * ============================================================ */

export default {
  async fetch(request, env, ctx) {
    env = env || {};
    ctx = ctx || {};
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "*",
        },
      });
    }

    try {
      /* ---------- 1) 页面 ---------- */
      if (path === "/" || path === "/index.html") {
        const map = await resolveAll(env);
        const list = [...map.values()].map(publicSource);
        const html = INDEX_HTML.replace("/*__SOURCES__*/[]", () => JSON.stringify(list).replace(/</g, "\\u003c"));
        return new Response(html, {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" },
        });
      }
      if (path === "/hls.js") return await handleHls(request, ctx);
      if (path === "/health") {
        return jsonResp({ ok: true, name: "聚合影视-壳", version: SHELL_VERSION, builtin: BUILTIN.length, kv: !!kvOf(env) });
      }

      /* ---------- 2) 源管理 API ---------- */
      if (path === "/api/sources" && request.method === "GET") {
        const map = await resolveAll(env);
        return jsonResp({
          api: SOURCE_API_VERSION,
          list: [...map.values()].map(publicSource),
          default: DEFAULT_SRC,
          kv: !!kvOf(env),
          packs: !!String(env.SOURCE_PACKS || "").trim(),
          hasToken: !!String(env.ADMIN_TOKEN || "").trim(),
        });
      }
      if (path === "/api/sources/import" && request.method === "POST") return await handleImport(request, env);
      if (path === "/api/sources/remove" && request.method === "POST") return await handleRemove(request, env);
      if (path === "/api/sources/refresh" && request.method === "POST") return await handleRefresh(request, env);
      if (path === "/sources") {
        const map = await resolveAll(env);
        return jsonResp({ api: SOURCE_API_VERSION, list: [...map.values()].map(publicSource), default: DEFAULT_SRC });
      }

      /* ---------- 3) 源网关 /s/<id>/<rest> ---------- */
      if (path.indexOf("/s/") === 0) {
        const restAll = path.slice(3);
        const slash = restAll.indexOf("/");
        const sid = (slash >= 0 ? restAll.slice(0, slash) : restAll).toLowerCase();
        const sub = slash >= 0 ? restAll.slice(slash) : "/";
        const map = await resolveAll(env);
        const entry = map.get(SRC_ALIAS[sid] || sid);
        if (!entry) return jsonResp({ error: "未找到数据源：" + sid }, 404);
        if (entry.kind !== "builtin") return await proxyRemote(entry, sub, url, request);
        if (sub === "/" || sub === "/source.json" || sub === "/manifest.json" || sub === "/manifest") {
          return jsonResp(publicSource(entry));
        }
        return await callBuiltin(entry, sub, new URL(sub + url.search, url.origin), env, ctx);
      }

      /* ---------- 4) 内置源专属路由（/proxy、/hg/proxy、/ai/*、/mrds/proxy…） ---------- */
      const cleanPath = path.replace(/\/+$/, "") || "/";
      const routeEntry = BUILTIN_ROUTES.get(cleanPath);
      if (routeEntry) return await callBuiltin(routeEntry, cleanPath, url, env, ctx);

      /* ---------- 5) 标准数据接口（?src=<id>，缺省使用默认源/首个可用源；导入源自动转发到远程 Worker） ---------- */
      const isDataApi = path === "/stats" || path === "/home" || path === "/category" || path === "/detail" ||
        path === "/play" || path === "/search" || path.indexOf("/go/") === 0;
      if (isDataApi) {
        let sid = String(url.searchParams.get("src") || DEFAULT_SRC).toLowerCase();
        sid = SRC_ALIAS[sid] || sid;
        const map = await resolveAll(env);
        let entry = map.get(sid);
        if (!entry) entry = BUILTIN_BY_ID.get(DEFAULT_SRC) || map.values().next().value;
        if (!entry) return jsonResp({ error: "没有可用的数据源" }, 503);
        if (entry.kind !== "builtin") return await proxyRemote(entry, path, url, request);
        return await callBuiltin(entry, path, url, env, ctx);
      }

      if (env && env.ASSETS) return env.ASSETS.fetch(request);
      return jsonResp({ error: "Not Found", path: path }, 404);
    } catch (e) {
      console.log("[Shell Error]", e && e.stack || e);
      return jsonResp({ error: String(e && e.message || e) }, 500);
    }
  },
};