# 架构说明

## 一、设计目标

把「聚合影视」拆成两个独立部分，各自部署、独立更新：

| 部分 | 运行位置 | 职责 |
| --- | --- | --- |
| **壳（Shell）** | Cloudflare Pages，单文件 `_worker.js` | 前端页面、源清单管理、KV 持久化、请求分发、同源网关代理 |
| **源（Source）** | 每个源一个独立 Cloudflare Worker | 对接自己的上游数据，按 `api=1` 协议返回标准 JSON / 播放地址 / 图片与流代理 |

壳与源之间只有两条契约：

1. **清单契约**：壳读取 `<源地址>/source.json` 得到 `manifest`（id、名称、选项组、`imgProxy`、`routes`）。
2. **接口契约**：壳把 `/home` `/category` `/detail` `/play` `/search` `/go/*` `/stats` 及 `routes` 转发给源，源返回规定形状的数据。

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

### 4. 同源网关（`/s/<id>/<rest>`）

远程源可能返回指向自己域名的地址（图片、m3u8、分片、密钥、302 跳转）。如果浏览器直接访问源域名，会带来跨域、Referer 校验、混合内容等问题。壳用网关把它统一收敛到壳域名：

```
浏览器 → https://<shell>/s/demo/img?url=...
              │
              ▼
         远程源 Worker  https://demo.xxx.workers.dev/img?url=...
              │
              ▼
         proxyRemote() 按响应类型改写后返回
```

`proxyRemote()` 的改写规则：

| 响应类型 | 改写内容 |
| --- | --- |
| `application/json` | 递归遍历 JSON，把指向源自身 origin（`entry.url`）的绝对 URL 改成 `/s/<id>/...`；把相对路径形式的源内路由（`/img?url=`、`/proxy?url=` 等，且以 `{url}` 占位或匹配 `routes`）前加 `/s/<id>` |
| `application/vnd.apple.mpegurl` / `audio/mpegurl` / 文本中含 `#EXTM3U` | 逐行改写分片、子播放列表的绝对 URL；改写 `#EXT-X-KEY` / `#EXT-X-MAP` 的 `URI="..."`；相对路径基于请求 URL 解析 |
| 3xx 跳转 | 若 `Location` 指向源自身 origin 或相对路径，改写为 `/s/<id>/...` |
| 其他（二进制图片、TS 分片等） | 原样流式返回，保留状态码与关键响应头 |

`publicSource()` 还会把远程源的 `imgProxy` 从 `/img?url={url}` 改写成 `/s/<id>/img?url={url}`，前端拿到的就是同源地址。

内置源的 `routes` 则由壳在根路径按清单声明注册（`BUILTIN_ROUTES`），不经过 `/s/<id>/` 网关。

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