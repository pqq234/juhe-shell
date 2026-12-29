# 架构说明

## 一、设计目标

把「聚合影视」拆成两个独立部分，各自部署、独立更新：

| 部分 | 运行位置 | 职责 |
| --- | --- | --- |
| **壳（Shell）** | Cloudflare Pages，单文件 `_worker.js` | 前端页面、源清单管理、KV 持久化、请求分发（远程源直连）+ 同源网关兜底 |
| **源（Source）** | 每个源一个独立 Cloudflare Worker | 对接自己的上游数据，按 `api=1` 协议返回标准 JSON / 播放地址 / 图片与流代理 |

壳与源之间只有两条契约：

1. **清单契约**：壳读取 `<源地址>/source.json` 得到 `manifest`（id、名称、选项组、`imgProxy`、`routes`）。
2. **接口契约**：源按 `api=1` 协议提供 `/home` `/category` `/detail` `/play` `/search` `/go/*` `/stats` 及 `routes`；v2.1.0 起浏览器默认直连源 Worker（源需带 CORS `*`），壳只在直连失败时回退转发，`/s/<id>/...` 网关仅作兼容/回退。

因此壳可以保持「空壳」：没有任何内置源时也能部署，用户在页面里导入源 Worker 地址即可使用。

---

## 二、文件组成

```
build.mjs                 把 shell/worker.template.js 里的两个占位符替换为
                          - BUILTIN_SOURCES（来自 sources/index.json → sources/*.js）
                          - INDEX_HTML（shell/frontend.html 注入当前源清单占位符）
shell/worker.template.js  壳 Worker 入口：工具函数、清单规范化、源管理 API、KV、网关、分发
shell/frontend.html       前端 SPA：样式、播放器、懒加载模块、换源弹层、空壳引导页
sources/index.json        内置源清单，默认空数组（空壳）
sources/demo.js           示例源：零依赖演示数据 + 公开测试流
sources/tutorial.js       教程成品源：缓存、上游解析、/img 与 /proxy 资源代理、失败兜底
tools/source_check.mjs    源协议自检（--file 起本地临时服务，或直接测远程 Worker）
```

构建产物 `_worker.js` 是唯一需要上传到 Cloudflare Pages 的文件；其余是源码与文档。

---

## 三、请求流程

### 1. 页面加载

```
GET /
  → resolveAll(env)：内置源 + SOURCE_PACKS 预置源 + KV/内存中的导入源
  → 把公开清单 JSON 注入 INDEX_HTML 的 /*__SOURCES__*/[] 占位符
  → 返回 HTML
```

前端拿到 `SOURCES` 后渲染首屏：有源进入推荐页；无源显示空壳引导页「还没有数据源 / ＋ 导入源」。

### 2. 源管理（`/api/sources*`）

```
POST /api/sources/import
  → 校验 ADMIN_TOKEN（若已设置）
  → 解析入参：
       {"url": "..."}       读取 <url>/source.json（或 /manifest.json）→ normalizeManifest
       {"pack": {...}}      单源描述包 / 订阅合集 / 内嵌清单
       地址以 .js 结尾      直接报错，提示先部署为 Worker
  → 内置源 id 冲突则跳过；同 id 覆盖旧记录
  → saveImported()：KV SOURCES 存在则写 key "sources_state"，否则写进程内存
  → 返回 {success, imported, skipped, store, source, list}
```

- `remove`：禁止移除内置源和 `SOURCE_PACKS` 预置源；从存储中删掉对应 `id`。
- `refresh`：逐个重新拉取导入源的 `source.json` 更新 `manifest`，失败的保留旧记录并列入 `failed`。
- 持久化层 `loadImported(env)` 读取顺序：KV（`SOURCES`）→ 进程内存（无 KV 时）。

### 3. 标准数据接口（`?src=<id>`）

```
GET /home?src=demo
  → resolveAll(env) 得到 map<id, entry>
  → sid 缺省取 DEFAULT_SRC（demo），不存在则回落到首个可用源
  → entry.kind === "builtin"：直接调用源模块导出的 handler（同进程）
  → entry.kind === "remote" ：proxyRemote(entry, path, url, request)
       把请求转发到 entry.url + path（保留查询串，去掉 src 参数）
```

没有任何可用源时返回 `503 {"error":"没有可用的数据源"}`。

### 4. 远程源直连（v2.1.0 默认）与同源网关（兼容/回退）

v2.1.0 起把默认链路从「浏览器 → 壳 → 源」改成「浏览器 → 源」，壳只承担页面、源管理与失败回退：

```
浏览器 ── 页面 /api/sources ──▶ 壳（KV 读取仅发生在这里或回退时）
浏览器 ── /home /category /detail /play /search /stats、封面 imgProxy ──▶ 源 Worker（直连，1 次调用）
浏览器 ── m3u8 子清单 / AES key ──▶ 源 Worker /proxy?url=...
浏览器 ── https 视频分片 ──▶ 源站 CDN（不经过任何 Worker）
浏览器 ── 直连失败时 ──▶ 壳 /home?src=...（proxyRemote 转发）或 /s/<id>/...（网关）
```

壳里的改写规则（`publicSource` / `rewriteRemoteUrl` / `rewriteM3u8`）：

| 位置 | v2.1.0 行为 |
| --- | --- |
| `publicSource()` 的远程 `imgProxy` | 相对路径（如 `/img?url={url}`）补成源站绝对地址 `entry.url + imgProxy` |
| `rewriteRemoteUrl(entry, raw)` | 不再把 `entry.url` / 同源 origin 改写成 `/s/<id>/...`；以 `/` 开头且命中 `manifest.routes` 的相对路径 → `entry.url + raw`；外部地址原样返回 |
| `rewriteM3u8(entry, text)` | 保留源站绝对地址；仅把以 `/` 开头的相对行与 `URI="/..."` 经 `rewriteRemoteUrl` 补成源站绝对地址 |
| `proxyRemote()`（直连失败回退 + `/s/<id>/...` 网关） | JSON 走 `rewriteRemoteValue()`、m3u8 走 `rewriteM3u8()`、302 `Location` 走 `rewriteRemoteUrl()`；输出的都是源站绝对地址；其它二进制原样流式透传 |
| 前端 `api()` / `absRemoteData()` | 远程源直接 `fetch(src.url + path + qs)`；返回 JSON 里以 `/` 开头的相对路径按 `src.url` 补全；网络失败/5xx 回退壳转发接口 |

`/s/<id>/<rest>` 网关代码与行为保留不变（仍会把请求转发给 `entry.url + rest` 并保留 CORS 头），但默认链路不再经过它：可手动访问排错、兼容旧客户端/旧源。

内置源的 `routes` 仍由壳在根路径按清单声明注册（`BUILTIN_ROUTES`），不经过 `/s/<id>/` 网关。

> 额度收益：一次数据请求从壳+源 2 次调用降为源 1 次；分片直连 CDN 后 0 次调用；KV 读取仅在页面打开（注入源清单）、`/api/sources`、回退时发生。完整方案见 [quota-optimization.md](quota-optimization.md)。

---

## 四、源注册表模型

`resolveAll(env)` 返回 `Map<id, Entry>`，Entry 形如：

```js
{
  kind: "builtin" | "remote" | "env",
  url: "https://demo.xxx.workers.dev",   // 仅远程源
  manifest: { api, id, name, short, desc, version, author, builtin, imgProxy, routes, types, sorts, ranks, secs }
}
```

优先级与来源：

1. **内置源**：随 `sources/index.json` 打进 `_worker.js`，`id` 冲突时导入会被拒绝。
2. **环境变量 `SOURCE_PACKS`**：逗号/空格分隔的 URL 列表，支持源 Worker、源包 JSON、订阅合集，启动时解析并缓存，页面不可移除。
3. **页面导入源**：KV `SOURCES` 的 key `sources_state` 持久化；无 KV 时退回进程内存（重启/换节点丢失）。
4. 远程源清单有 5 分钟内存缓存（`REMOTE_TTL`），`refresh` 会主动重拉并更新持久化记录。

`publicSource(entry)` 是发给前端的脱敏视图：只暴露 id、名称、描述、版本、作者、来源类型、url、改写后的 imgProxy、选项组，不暴露 KV 存储细节。

---

## 五、前端结构

`shell/frontend.html` 是单文件 SPA，按功能分为若干懒加载块（动态 `import()` 或内联模块）：

- 顶栏：站点名、换源下拉（带「导入」徽标、移除 `✕`）、搜索。
- 推荐页 / 分类列表页 / 搜索页 / 详情页 / 播放页。
- 竖向沉浸播放器：hls.js 播放 m3u8（`/hls.js` 代理并多 CDN 回退）、选集侧栏、清屏、连刷。
- 源管理弹层：粘贴 URL / JSON，本地 `.json` 文件导入，管理口令输入框。
- 空壳引导页：`SOURCES.length === 0` 时展示「还没有数据源」+「＋ 导入源」。

前端所有数据请求都走 `/s/...` 或 `?src=<id>`，不直接访问源 Worker 域名。

---

## 六、安全边界

- 壳的边缘请求只访问：`/api/sources/import` 传入的 `url`、`SOURCE_PACKS` 列表；`guardSourceUrl()` 会拒绝非 http(s)、带用户名密码、以及（未开 `ALLOW_PRIVATE_SOURCES` 时的）本地/内网地址。
- 远程源代理只转发到已登记的 `entry.url`，不提供任意 URL 代理入口。
- `ADMIN_TOKEN` 只保护写操作（导入/移除/刷新）；读接口保持公开以便页面访问。
- 管理接口不返回任何 Token；KV 中只保存源清单与地址，不保存用户数据。
- 壳本身不内置、不分发任何第三方站点采集源；`demo.js` 只返回演示数据与公开测试流。