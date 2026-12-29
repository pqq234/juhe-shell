# 额度优化方案（v2.1.0 · 远程源直连 + m3u8 分片直连）

> 适用版本：壳 `v2.1.0`（`SHELL_VERSION = "2.1.0"`）起。
> 目标：在**不改变任何对外功能**的前提下，把 Cloudflare 免费额度里最容易触顶的两项——**Pages Functions / Workers 请求数**和 **KV 读取次数**——压到最低。

---

## 1. 为什么原来费额度

v2.0.0 的默认链路是「浏览器 → 壳 → 源 → 上游」：

```
浏览器 ── /s/<id>/play ──▶ 壳（Pages Functions，1 次请求）──▶ 源 Worker（1 次请求）──▶ 上游
浏览器 ── /s/<id>/proxy?url=xxx.m3u8 ──▶ 壳（1 次）──▶ 源（1 次）
浏览器 ── 每个 .ts 分片 / 每个 AES key ──▶ 壳（1 次）──▶ 源（1 次）
浏览器 ── 每张封面 /s/<id>/img?url=... ──▶ 壳（1 次）──▶ 源（1 次）
```

按 Cloudflare 免费计划的口径（个人账号，账号级统计）：

| 项 | 免费额度 | 说明 |
| --- | --- | --- |
| Pages Functions 请求 | 100,000 次/天 | 壳与所有 `juhe-src-*` 源**共享**账号额度；UTC 0 点（北京时间 08:00）重置；超限返回 Error 1027 |
| Workers 请求 | 100,000 次/天 | 与上一条同属账号级调用量口径，需一并控制 |
| KV 读取 | 100,000 次/天 | 壳 `loadImported()` 每次 `SOURCES.get()` 计 1 次 |
| KV 写入 | 1,000 次/天 | 仅导入 / 移除 / 刷新源时发生 |
| 子请求（subrequest） | 50 次/次调用 | 源代理一次只 fetch 一个上游，正常 |
| CPU 时间 | 10 ms/次调用 | 纯转发/字符串改写足够用 |

老链路里：**一集 100 个分片 = 壳 100 次 + 源 100 次 = 200 次调用**；每个接口、每张封面、每个 key 又各自多一跳壳。

---

## 2. 改了什么（总览）

| # | 改动 | 位置 | 效果 |
| --- | --- | --- | --- |
| 1 | **远程源直连**：页面注入的源清单里 `url` 保留源地址、`imgProxy` 补成源站绝对地址；前端 `api()` 直接 `fetch(src.url + path + qs)`，网络失败/5xx 回退壳 `/home?src=...` 转发 | `shell/worker.template.js`、`shell/frontend.html` | 列表 / 分类 / 详情 / 播放 / 搜索：每次请求少一跳壳（2 次调用 → 1 次） |
| 2 | **远程地址绝对化**：`rewriteRemoteUrl()` / `rewriteM3u8()` 不再把源地址改写成 `/s/<id>/...`，只把相对 `routes` 路径补成 `源站绝对地址`；`proxyRemote()` 继续保留（输出的也是绝对地址） | `shell/worker.template.js` | 播放地址、封面、key 都直接指向源域名；`/s/<id>/...` 仅作兼容/回退 |
| 3 | **前端相对地址补全**：新增 `absRemoteData(base, val)`，把源返回 JSON 里以 `/` 开头的相对路径（如 `/ai/img?u=...`、`/proxy?url=...`、`/ai/play.m3u8?...`）按源地址补全 | `shell/frontend.html` | 直连源 Worker 时封面/播放不 404 |
| 4 | **m3u8 分片直连（源模板）**：`rewriteM3u8` 里 **https 视频分片直连源站 CDN**；仅 `.m3u8` 子清单、`#EXT-X-KEY`（AES 密钥）、`#EXT-X-MAP` 非 https 与 http 明文分片继续走源内 `/proxy?url=...` | 各远程源 `rewriteM3u8`、`sources/tutorial.js` 的 `rewriteM3u8Text` | 一集 100 个分片：**200 次调用 → 2~3 次**（m3u8 入口 + 1 个 key） |
| 5 | **AI 型源**：`aiRewritePlaylist` 分片直连、仅 `#EXT-X-KEY` 与子清单代理；`aiPlayUrlFor` 的 https mp4 直连 | 远程源（如 `ai`） | Range 请求不再逐个经过 Worker |
| 6 | **KV 读取下降**：`loadImported()` 不再在每个接口/网关请求里调用，壳只在页面打开、`/api/sources`、回退网关时读 KV | `shell/worker.template.js`（自然结果） | 单次浏览通常 1 次 KV 读 |
| 7 | **兼容保留**：`/s/<id>/<rest>` 网关、壳的 `/home /category ...` 转发接口、内置源模式全部保留 | `shell/worker.template.js` | 旧源配新壳仍能工作（只是分片仍走代理，不享受第 4 条） |

---

## 3. 改造后的请求对比

以「打开一次首页 → 点开一集（100 个分片、AES-128 加密、1 个 key）」为例：

| 阶段 | v2.0.0 默认链路 | v2.1.0 直连链路 |
| --- | --- | --- |
| 打开壳页面 `/` | 壳 1 次（KV 读 1 次） | 壳 1 次（KV 读 1 次） |
| `/api/sources`（进源管理时） | 壳 1 次 | 壳 1 次 |
| 首页 3 栏 `/category` | 壳 3 + 源 3 = 6 次 | 源 3 次 |
| 详情 `/detail` | 壳 1 + 源 1 = 2 次 | 源 1 次 |
| 播放 `/play` | 壳 1 + 源 1 = 2 次 | 源 1 次 |
| m3u8 文本 `/proxy?url=...m3u8` | 壳 1 + 源 1 = 2 次 | 源 1 次 |
| 100 个 `.ts` 分片 | 壳 100 + 源 100 = 200 次 | **0 次**（CDN 直连） |
| 1 个 AES key | 壳 1 + 源 1 = 2 次 | 源 1 次 |
| 20 张封面（回退 `imgProxy`） | 壳 20 + 源 20 = 40 次 | 源 20 次（首屏直链正常时 0 次） |
| **合计（约）** | **≈ 255 次调用** | **≈ 28 次调用** |

> 注：账号级请求额度是壳与源**共享**的，所以「把请求从壳挪到源」本身不会减少账号总量；真正让总量大幅下降的是**分片直连 CDN**（第 4 条）和**去掉壳→源双跳**（第 1 条）。

KV 读取实测口径（同一命名空间，个人自用规模）：

| 日期 | 读取 | 写入 | 列表 |
| --- | --- | --- | --- |
| 优化前（v2.0.0 默认链路） | 约 3,000 ~ 3,500 次/天（基本等于壳当天请求数） | 约 10 次/天 | 0~1 |
| 优化后（v2.1.0） | ≈ 页面打开次数 + 源管理打开次数 + 回退次数 | 仅导入/移除/刷新时 +1 | 极少 |

免费额度读取 10 万/天，按每天 1,000 次页面打开估算也只占 1%。

---

## 4. 源模板怎么写（未来新源照这个来）

### 4.1 m3u8 改写函数（`sources/tutorial.js` 的 `rewriteM3u8Text`）

```js
/**
 * v2.1.0 直连模板：https 视频分片直连源站 CDN（不消耗 Worker 请求），
 * 仅 .m3u8 子清单、#EXT-X-KEY（AES 密钥）、非 https 的 #EXT-X-MAP、http 明文分片走源内 /proxy 代理。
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
```

在 `/proxy` 路由里调用时把请求自身的 origin 传进去：

```js
const rewritten = rewriteM3u8Text(txt, t.toString(), url.origin);
```

### 4.2 为什么只代理这几类

| m3u8 行 | 处理 | 原因 |
| --- | --- | --- |
| 普通 `.ts` / `.m4s` https 分片 | **直连源站 CDN** | 占请求量 99%，播放器（hls.js）直接向 CDN 拉分片即可，不经过任何 Worker |
| `.m3u8` 子清单 / 主清单 | 走 `/proxy?url=` | 还需要再改写里面的分片，必须拿回文本 |
| `#EXT-X-KEY` 的 `URI="..."` | 走 `/proxy?url=` | 密钥常常要求源站的 Referer/UA 才给；一个视频通常 1 个 key，代价极低 |
| `#EXT-X-MAP` 的 `URI="..."` | https 直连，否则代理 | init 分片和普通分片一样，能直连就直连 |
| http 明文分片 | 走 `/proxy?url=` | 壳/源是 https 页面，http 分片会被浏览器按混合内容拦截 |

### 4.3 什么情况分片仍要走代理

如果**源站 CDN 校验 Referer/User-Agent**、或者分片带一次性鉴权头、或者分片是 http，那分片就不能直连。此时把分片分支改回代理即可：

```js
return proxyFor(abs); // 全部分片走源 Worker 代理（旧行为，费额度）
```

判定方法：先按默认直连模板部署，然后浏览器/`curl` 直接请求 m3u8 里第一条 `.ts` 地址——返回 200 且 `Content-Type: video/mp2t` 就可以直连；返回 403/404 才需要改回代理。

### 4.4 其它硬性要求

- 所有 JSON、m3u8、`/img`、`/proxy` 响应都要带 `Access-Control-Allow-Origin: *`（浏览器现在直接请求源 Worker）。
- 源部署优先选 **Pages Functions（`https://juhe-src-<id>.pages.dev`）**：国内一般可直连；`*.workers.dev` 在部分网络会被阻断，直连失效时数据接口能回退壳代理，但播放地址里的源域名不可达会播不了。
- `manifest.imgProxy` 继续写相对路径 `"/img?url={url}"` 并在 `manifest.routes` 注册 `/img`；壳会自动补成 `https://<源地址>/img?url={url}`。
- `manifest.routes` 必须包含所有自定义路由；前端会把相对播放/封面路径按源地址补全。

---

## 5. 升级步骤（从 v2.0.0 升到 v2.1.0）

1. **升级壳**
   ```bash
   node build.mjs                     # 生成含 v2.1.0 前端与模板的 _worker.js
   npx wrangler pages deploy . --project-name=<你的壳项目>   # 或控制台重新上传
   ```
   - 如使用 KV 绑定，请确保部署目录里有带 `[[kv_namespaces]]` 的 `wrangler.toml`（或 Dashboard 里已绑定 `SOURCES`），否则会丢绑定。
   - 验证：`curl https://<壳>/health` 返回 `"version":"2.1.0"`。
2. **升级各远程源**（把优化模板应用到每个源的 `rewriteM3u8` / `rewriteM3u8Text`）
   - 用新版 `sources/tutorial.js` 模板重写各源 m3u8 改写函数（见第 4 节）。
   - 重新部署：`npx wrangler pages deploy --project-name=juhe-src-<id> --branch=main --commit-dirty=true`（或 Worker 方案 `wrangler deploy`）。
   - 壳里不需要重新导入源、不需要清 KV。
3. **验证**
   ```bash
   # 壳版本
   curl -s https://<壳>/health
   # 源清单里的地址应为源站绝对地址
   curl -s https://<壳>/api/sources
   # 直接请求源：详情 + 播放
   curl -s https://juhe-src-<id>.pages.dev/play?id=<playId>&src=<id>
   # 拿返回的 url 抓 m3u8，检查分片行：应是 https://<CDN>/xxx.ts，而不是 .../proxy?url=...
   curl -s "<play返回的url>"
   ```
4. **可选**：`node tools/source_check.mjs https://juhe-src-<id>.pages.dev` 看分片直连检查是否通过（见第 6 节）。

---

## 6. `tools/source_check.mjs` 新增的额度提示

- 检查 `GET` 响应是否带 `Access-Control-Allow-Origin`（缺了浏览器直连会跨域失败）。
- `/play` 返回相对 routes 路径时提示「前端直连源站会补成 源地址 + 路径」。
- 抓到 m3u8 后：
  - 分片是外部 https 域名（CDN）→ `[OK] m3u8 分片直连外部 CDN（不消耗 Worker 请求）`；
  - 分片仍指向源 Worker 代理（`/proxy?url=` 或源域名）→ `[WARN] 仍经源 Worker 代理，会按分片消耗额度`，并给出直连模板位置；
  - 分片是裸相对路径 → `[WARN]` 要求改写成绝对 URL 或 `/proxy?url=...`。

---

## 7. 影响与回退

**行为变化**

- 浏览器 Network 里，列表/详情/播放/封面请求的域名会变成 `https://juhe-src-<id>.pages.dev`（源域名），不再是壳域名。
- 播放 m3u8 里分片地址是源站 CDN 域名（或源站自己），只有 m3u8 子清单、AES key、http 分片还是 `https://juhe-src-<id>.pages.dev/proxy?url=...`。
- `/s/<id>/...` 网关依然可用（手动访问、排错、旧客户端兼容），但默认链路不再经过它。

**风险点与处理**

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 页面能开但列表/封面空白 | 源域名浏览器不可达（如 `workers.dev` 被阻断）或源未返回 CORS 头 | 换 Pages Functions 部署 `*.pages.dev`；给源响应加 `Access-Control-Allow-Origin: *` |
| 播放一直转圈 | 播放地址指向的源域名不可达 | 同上；或临时把壳降回 v2.1.0 之前的 `_worker.js`（v2.0.0 默认走网关） |
| 分片 403/404 | 源站 CDN 校验 Referer/UA | 把该源 `rewriteM3u8` 改回全部分片 `proxyFor(abs)` 走代理 |
| 旧源（未改分片）配新壳 | 兼容 | 能正常用（数据直连已生效），只是分片仍由旧源代理，不省分片请求；按第 4 节改源即可 |

**回退方式**

- 壳回退：重新部署 v2.0.0 的 `shell/worker.template.js` + `shell/frontend.html` 生成的 `_worker.js`（本仓库 git 历史 `v2.0.0` tag/提交可直接检出构建）。
- 单个源回退：重新部署上一版源 `_worker.js` 即可，壳与源独立部署互不影响。

---

## 8. 一句话总结

- **壳只做页面与源管理**，接口/封面/播放直连源 Worker；
- **源只代理清单与 AES key**，视频分片直连源站 CDN；
- **KV 只在打开页面和改源时读**；
- `/s/<id>/...` 与旧源保持兼容，出问题可随时退回。