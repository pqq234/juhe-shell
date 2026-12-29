#!/usr/bin/env node
/**
 * 聚合影视 · 远程源自检脚本（源协议 api=1）
 * ------------------------------------------------------------------
 * 用法一（检查已部署的源，Pages Functions / Worker 均可）：
 *   node tools/source_check.mjs https://juhe-src-xxx.pages.dev
 *   node tools/source_check.mjs https://your-source.<subdomain>.workers.dev
 * 用法二（本地起临时服务，检查 sources/<id>.js 源文件，不需要部署）：
 *   node tools/source_check.mjs --file sources/demo.js
 *
 * 检查内容：source.json 清单合法性、CORS（OPTIONS + GET，浏览器直连需要）、/health、/stats、/home、/category、
 * /detail（含 vod_play_url 解析）、/play（播放地址与 m3u8 形态，含分片是否直连 CDN 的额度检查）、/search、/go。
 * 退出码 0 = 无失败项；1 = 有失败项。
 */
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ID_RE = /^[a-z0-9][a-z0-9_-]{1,23}$/;
let pass = 0, warn = 0, fail = 0;
const ok = (m) => { pass++; console.log("  [OK]   " + m); };
const wn = (m) => { warn++; console.log("  [WARN] " + m); };
const bad = (m) => { fail++; console.log("  [FAIL] " + m); };

async function get(url, opts = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(opts.timeout || 15000), headers: opts.headers || {} });
    const ct = r.headers.get("content-type") || "";
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) {}
    return { ok: r.ok, status: r.status, ct, text, json, ms: Date.now() - t0, headers: r.headers, location: r.headers.get("location") || "" };
  } catch (e) {
    return { ok: false, status: 0, ct: "", text: "", json: null, ms: Date.now() - t0, headers: new Headers(), location: "", err: String(e && e.message || e) };
  }
}

function parseEpisodes(playUrl) {
  if (!playUrl) return [];
  return String(playUrl).split("#").map(part => {
    const i = part.indexOf("$");
    if (i < 0) return null;
    return { name: part.slice(0, i).trim(), playId: part.slice(i + 1).trim() };
  }).filter(x => x && x.playId);
}

async function check(base) {
  base = String(base).replace(/\/+$/, "");
  console.log("\n=== 检查源：" + base + " ===\n");

  /* 1. 清单 */
  console.log("1) 源清单 /source.json");
  let mr = await get(base + "/source.json");
  if (!mr.ok || !mr.json) mr = await get(base + "/manifest.json");
  if ((!mr.ok || !mr.json) && mr.status !== 0) {
    const hr = await get(base + "/health");
    if (hr.json && hr.json.id) wn("/source.json 不可用，壳导入时会失败；请确认 fetch 已处理 /source.json（或 /manifest.json、/）");
  }
  let manifest = mr.json && mr.json.manifest && typeof mr.json.manifest === "object" ? mr.json.manifest : mr.json;
  if (!manifest || typeof manifest !== "object") {
    bad("读不到源清单（" + (mr.err || ("HTTP " + mr.status)) + "）");
    return;
  }
  ok("source.json 可读（" + mr.ms + "ms），id=" + manifest.id + "，name=" + manifest.name);
  if (Number(manifest.api) !== 1) wn("manifest.api 建议为 1（当前 " + manifest.api + "）");
  if (!ID_RE.test(String(manifest.id || ""))) bad("manifest.id 不合法（需 2-24 位小写字母/数字/-/_）");
  else ok("manifest.id 合法：" + manifest.id);
  if (!manifest.name) bad("manifest.name 缺失");
  if (String(manifest.short || "").length > 8) wn("manifest.short 超过 8 字，换源按钮会截断");
  if (String(manifest.desc || "").length > 140) wn("manifest.desc 超过 140 字，会被截断");
  const routes = Array.isArray(manifest.routes) ? manifest.routes : [];
  if (!routes.length) wn("manifest.routes 为空：自建代理/图片路由（如 /img、/proxy）不会进入壳的改写白名单");
  const imgProxy = String(manifest.imgProxy || "");
  if (imgProxy.charAt(0) === "/" && imgProxy.charAt(1) !== "/") {
    const p = imgProxy.split(/[?#]/)[0];
    if (!routes.includes(p)) wn("imgProxy 指向相对路径 " + p + "，但 manifest.routes 未包含它（内置模式会 404；远程模式前端/壳不会把未命中 routes 的相对路径补成源站绝对地址）");
    else ok("imgProxy 相对路径已在 routes 注册：" + p);
  }
  for (const k of ["types", "sorts", "ranks", "secs"]) {
    if (!Array.isArray(manifest[k]) || !manifest[k].length) wn("manifest." + k + " 为空，前端会回退默认选项");
  }
  const secKeys = (manifest.secs || []).map(s => s && s.key);
  if (secKeys.some(k => !["hot", "fresh", "top"].includes(k))) {
    wn("manifest.secs 的 key 建议只用 hot / fresh / top（前端首页按这三个 key 取三个栏目数据，其他 key 的栏目不会显示）：当前 " + JSON.stringify(secKeys));
  }

  /* 2. CORS / health */
  console.log("2) CORS 与 /health");
  const opt = await get(base + "/", { headers: { "Origin": "https://example.pages.dev" } });
  const optReq = await fetch(base + "/", { method: "OPTIONS", signal: AbortSignal.timeout(10000) }).catch(() => null);
  if (optReq && (optReq.status === 200 || optReq.status === 204) && optReq.headers.get("access-control-allow-origin")) ok("OPTIONS 预检可用，CORS=" + optReq.headers.get("access-control-allow-origin"));
  else wn("OPTIONS 预检未返回 204/200 或缺少 Access-Control-Allow-Origin（或当前网络不可达）");
  const acao = (mr.headers && (mr.headers.get("access-control-allow-origin") || "")) || h.headers.get("access-control-allow-origin") || "";
  if (acao === "*" || /^https?:\/\//i.test(acao)) ok("GET 响应带 Access-Control-Allow-Origin=" + acao + "（浏览器直连源 Worker 需要）");
  else wn("GET 响应缺少 Access-Control-Allow-Origin（v2.1.0 起浏览器直连源 Worker，JSON / /play / routes 响应都需带 *）");
  const h = await get(base + "/health");
  if (h.ok && h.json && h.json.ok === true) ok("/health 返回 ok:true（" + h.ms + "ms）");
  else bad("/health 未返回 {ok:true}（" + (h.err || ("HTTP " + h.status)) + "）");

  /* 3. /stats */
  console.log("3) /stats");
  const st = await get(base + "/stats");
  if (st.ok && st.json && typeof st.json === "object" && ("total" in st.json || "pages" in st.json)) ok("/stats 返回 total=" + st.json.total + " pages=" + st.json.pages);
  else wn("/stats 未返回 {total,pages}（前端不强依赖，但建议实现）");

  /* 4. /home */
  console.log("4) /home");
  const home = await get(base + "/home");
  if (home.ok && home.json && (Array.isArray(home.json.hot) || Array.isArray(home.json.fresh) || Array.isArray(home.json.top))) {
    ok("/home 返回 hot=" + ((home.json.hot || []).length) + " fresh=" + ((home.json.fresh || []).length) + " top=" + ((home.json.top || []).length));
  } else wn("/home 缺少 hot/fresh/top 数组（前端首页实际调用 /category，但协议要求 /home 可用）");

  /* 5. /category */
  console.log("5) /category");
  const types = Array.isArray(manifest.types) && manifest.types.length ? manifest.types : [{ v: "6" }];
  const sorts = Array.isArray(manifest.sorts) && manifest.sorts.length ? manifest.sorts : [{ v: "hits" }];
  const catParams = new URLSearchParams({ tid: "duanju", pg: "1", sort: String(sorts[0].v), type: String(types[0].v) });
  const cat = await get(base + "/category?" + catParams.toString());
  let sample = null;
  if (cat.ok && cat.json && Array.isArray(cat.json.list)) {
    if (!cat.json.list.length) {
      // 换下一组 type/sort 再试一次
      for (const t of types.slice(0, 4)) {
        for (const s of sorts.slice(0, 3)) {
          const c2 = await get(base + "/category?" + new URLSearchParams({ tid: "duanju", pg: "1", sort: String(s.v), type: String(t.v) }).toString());
          if (c2.json && Array.isArray(c2.json.list) && c2.json.list.length) { sample = c2.json.list[0]; break; }
        }
        if (sample) break;
      }
      if (sample) ok("/category 返回列表（首组 type/sort 为空，换其他组合取到数据）");
      else wn("/category 返回 list 为空数组（源站改版或无数据；检查分类参数映射）");
    } else {
      sample = cat.json.list[0];
      ok("/category 返回 " + cat.json.list.length + " 条，page=" + cat.json.page + " pagecount=" + cat.json.pagecount + " total=" + cat.json.total);
    }
    if (sample) {
      const miss = ["vod_id", "vod_name", "vod_pic"].filter(k => !(k in sample));
      if (miss.length) bad("卡片缺少字段：" + miss.join("、"));
      else ok("卡片字段齐全：vod_id=" + sample.vod_id + " / " + sample.vod_name);
    }
  } else bad("/category 未返回合法 JSON 或缺少 list 数组（" + (cat.err || ("HTTP " + cat.status)) + "）");

  if (!sample) { console.log("\n未取到卡片样本，跳过 /detail /play /search /go。"); return; }

  /* 6. /detail */
  console.log("6) /detail");
  const det = await get(base + "/detail?id=" + encodeURIComponent(String(sample.vod_id)));
  let d0 = null, eps = [];
  if (det.ok && det.json && Array.isArray(det.json.list) && det.json.list[0]) {
    d0 = det.json.list[0];
    eps = parseEpisodes(d0.vod_play_url);
    if (!eps.length) bad("detail.list[0].vod_play_url 解析不出选集（格式应为「第1集$playId#第2集$playId」）");
    else ok("detail 返回剧集《" + (d0.vod_name || "") + "》，vod_play_url 解析出 " + eps.length + " 集，首集 playId=" + eps[0].playId);
    if (!d0.vod_pic) wn("detail 缺少 vod_pic");
  } else bad("/detail 未返回 list[0]（" + (det.err || ("HTTP " + det.status)) + "）");

  /* 7. /play + m3u8 */
  console.log("7) /play 与播放地址");
  if (eps.length) {
    const pl = await get(base + "/play?id=" + encodeURIComponent(eps[0].playId));
    if (pl.ok && pl.json && typeof pl.json.url === "string" && pl.json.url) {
      const u = pl.json.url;
      ok("/play 返回 url=" + u.slice(0, 110) + (u.length > 110 ? "…" : ""));
      const shape = u.charAt(0) === "/" && u.charAt(1) !== "/" ? "relative" : /^https?:\/\//i.test(u) ? "absolute" : "other";
      let sourceHost = "";
      try { sourceHost = new URL(base).host; } catch (e) {}
      let playHost = "";
      if (shape === "absolute") { try { playHost = new URL(u).host; } catch (e) {} }
      if (shape === "relative") {
        const p = u.split(/[?#]/)[0];
        if (routes.some(r => p === r || p.indexOf(r + "/") === 0)) ok("相对播放地址命中 routes：" + p + "（前端直连源站时会补成 源地址 + " + u + "）");
        else wn("相对播放地址 " + p + " 不在 manifest.routes 里，前端不会补全，浏览器会请求壳根路径而 404；建议返回绝对地址或把该路径加进 routes");
      } else if (shape === "absolute") {
        if (sourceHost && playHost === sourceHost) ok("播放地址指向源 Worker 自身（" + playHost + "），浏览器将直连源站");
      }
      // 取 m3u8 首段文本：v2.1.0 直连模式下重点检查分片是否直连 CDN（仍走源 Worker 代理会按分片消耗额度）
      if (shape === "absolute") {
        const m = await get(u, { timeout: 15000 });
        if (!m.ok) {
          wn("本地/节点直取播放地址失败（" + (m.err || ("HTTP " + m.status)) + "）；若地址在源 Worker 域名上且本机不可达可忽略，导入壳后由浏览器/壳边缘抓取");
        } else {
          const head = m.text.slice(0, 200);
          if (head.indexOf("#EXTM3U") >= 0) {
            ok("播放地址是可访问的 m3u8（" + m.ms + "ms，ct=" + m.ct.slice(0, 40) + "）");
            const lines = m.text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            const segs = lines.filter(l => l.charAt(0) !== "#");
            const isSourceUrl = (x) => {
              if (x.charAt(0) === "/" && x.charAt(1) !== "/") return true;
              if (/^https?:\/\//i.test(x) && sourceHost) { try { return new URL(x).host === sourceHost; } catch (e) { return false; } }
              return false;
            };
            const firstSeg = segs[0] || "";
            if (firstSeg && !/^(https?:)?\/\//i.test(firstSeg) && firstSeg.charAt(0) !== "/" && !firstSeg.startsWith("data:")) {
              if (sourceHost && playHost === sourceHost) wn("m3u8 分片是裸相对路径（" + firstSeg.slice(0, 50) + "）：m3u8 由源 Worker 返回时浏览器会拼到源域名下，请在源里改写成绝对 URL 或 /proxy?url=... 形式");
              else ok("外部 m3u8 的相对分片由浏览器按 m3u8 地址正常解析：" + firstSeg.slice(0, 70));
            } else if (firstSeg && isSourceUrl(firstSeg)) {
              wn("m3u8 分片仍经源 Worker 代理（" + firstSeg.slice(0, 70) + "）：每个分片都会消耗一次 Worker 请求额度；v2.1.0 推荐 https 分片直连源站，仅子清单/AES key/非 https 分片代理（模板见 sources/tutorial.js 的 rewriteM3u8Text）");
            } else if (firstSeg) {
              ok("m3u8 分片直连外部 CDN（不消耗 Worker 请求）：" + firstSeg.slice(0, 90));
            }
            if (segs.length > 1) {
              const proxied = segs.filter(isSourceUrl).length;
              if (proxied) wn("共 " + segs.length + " 个分片中有 " + proxied + " 个仍走代理/源 Worker，可改为直连以省额度");
            }
            const keyLine = lines.find(l => l.indexOf("#EXT-X-KEY") === 0 && /URI=/.test(l));
            if (keyLine) {
              const km = /URI="([^"]+)"/.exec(keyLine);
              if (km && km[1] && !/^(https?:)?\/\//i.test(km[1]) && km[1].charAt(0) !== "/") {
                wn("m3u8 的 AES key URI 为相对路径（" + km[1].slice(0, 60) + "），请在源里改写成绝对 URL / 代理地址");
              } else if (km) ok("m3u8 含加密分片，key URI=" + km[1].slice(0, 90));
            }
          } else if (m.ct.indexOf("mpegurl") >= 0 || /\.m3u8/i.test(u)) {
            wn("播放地址标记为 m3u8 但内容不是 #EXTM3U（前 40 字：" + m.text.slice(0, 40).replace(/\s+/g, " ") + "）");
          } else {
            ok("播放地址可访问（HTTP " + m.status + "，ct=" + (m.ct || "?").slice(0, 40) + "，非 m3u8，按直链处理）");
          }
        }
      }
    } else bad("/play 未返回非空 url（" + (pl.err || ("HTTP " + pl.status + " " + pl.text.slice(0, 80))) + "）");
  }

  /* 8. /search */
  console.log("8) /search");
  const kw = String(sample.vod_name || "的").replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, "").slice(0, 2) || "的";
  const sr = await get(base + "/search?wd=" + encodeURIComponent(kw) + "&pg=1");
  if (sr.ok && sr.json && Array.isArray(sr.json.list)) ok("/search?wd=" + kw + " 返回 " + sr.json.list.length + " 条");
  else wn("/search 未返回合法 {list}（" + (sr.err || ("HTTP " + sr.status)) + "）");

  /* 9. /go/ */
  console.log("9) /go/<playId>.m3u8");
  if (eps.length) {
    const go = await get(base + "/go/" + encodeURIComponent(eps[0].playId) + ".m3u8");
    if (go.status === 301 || go.status === 302 || go.status === 307 || go.status === 308) {
      if (go.location) ok("/go 302 → " + go.location.slice(0, 100));
      else wn("/go 返回 3xx 但缺少 Location");
    } else if (go.ok && (go.ct.indexOf("mpegurl") >= 0 || go.text.indexOf("#EXTM3U") >= 0)) {
      ok("/go 直接返回 m3u8 文本");
    } else wn("/go 未返回 302 或 m3u8（HTTP " + go.status + "）；网页播放器走 /play，宿主桥接会用到 /go，建议实现");
  }
}

async function serveFile(file) {
  const abs = path.resolve(file);
  const mod = await import(pathToFileURL(abs).href + "?t=" + Date.now());
  const src = mod.default || mod;
  if (!src || typeof src.fetch !== "function") throw new Error("文件没有 export default { fetch }：" + abs);
  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host || "127.0.0.1";
      const request = new Request("http://" + host + req.url, { method: req.method, headers: req.headers });
      const response = await src.fetch(request, {}, {});
      res.statusCode = response.status;
      response.headers.forEach((v, k) => { try { res.setHeader(k, v); } catch (e) {} });
      const buf = Buffer.from(await response.arrayBuffer());
      res.end(buf);
    } catch (e) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: String(e && e.message || e) }));
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  return { server, base: "http://127.0.0.1:" + server.address().port };
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.length) {
    console.log("用法：\n  node tools/source_check.mjs <源Worker地址>\n  node tools/source_check.mjs --file sources/demo.js");
    process.exit(2);
  }
  if (args[0] === "--file") {
    const file = args[1] || "sources/demo.js";
    const { server, base } = await serveFile(file);
    try { await check(base); } finally { server.close(); }
  } else {
    await check(args[0]);
  }
  console.log("\n=== 结果：通过 " + pass + " 项，警告 " + warn + " 项，失败 " + fail + " 项 ===");
  if (warn) console.log("提示：WARN 多为协议建议项或本机网络受限导致，按提示修一下更稳。");
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error("自检脚本异常：" + (e && e.stack || e)); process.exit(1); });