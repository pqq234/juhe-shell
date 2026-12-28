# 安全策略

## 报告漏洞

如果你发现安全问题（例如：壳的源管理接口鉴权绕过、同源网关 SSRF/任意地址转发、XSS、KV 数据被未授权修改等），请**不要直接开公开 Issue**。

请通过 GitHub 仓库的 **Security → Report a vulnerability** 私下提交，或通过仓库所有者 `pqq234` 的 GitHub 主页所列联系方式反馈。请在报告里尽量包含：

- 受影响的版本/文件与复现步骤
- 影响范围（是否需要已设置 `ADMIN_TOKEN`、是否依赖某个源 Worker）
- 建议的修复思路（可选）

收到后会尽快确认并修复；修复发布后再公开致谢。

## 部署安全建议

- 公开部署壳时务必设置 `ADMIN_TOKEN`，防止任何人调用 `/api/sources/import|remove|refresh` 修改你的源列表。
- `ALLOW_PRIVATE_SOURCES=1` 只用于本机调试，线上不要开启，避免导入指向内网地址的源。
- 不要将 Cloudflare API Token、KV namespace ID、Account ID、`ADMIN_TOKEN` 或包含个人域名的配置提交到仓库；`_worker.js` 属于构建产物已被 `.gitignore` 忽略。
- 导入的源 Worker 运行在 Cloudflare 边缘，壳会在服务端请求它声明的地址，请只导入你信任的源。
- 本项目不附带任何第三方采集源；请自行确保所接入的数据源合法合规。

## 支持版本

仅对最新发布的次版本提供安全修复。