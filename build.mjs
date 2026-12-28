#!/usr/bin/env node
/**
 * 聚合影视 · 壳源分离版 —— 打包脚本
 * 把 sources/*.js（源包）与 shell/（壳模板 + 前端页面）合并为可直接部署的单文件 _worker.js
 *
 * 用法：node build.mjs
 *   - 输出：_worker.js（Cloudflare Pages 直接上传 / Workers 粘贴均可）
 *   - 单独改动某个源时：只需编辑 sources/<id>.js 后重新 node build.mjs，或在站内导入远程源 Worker
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const template = read("shell/worker.template.js");
let frontend = read("shell/frontend.html");
const index = JSON.parse(read("sources/index.json"));
const ids = (index.sources || []).map((s) => s.id).filter(Boolean);
if (!Array.isArray(index.sources)) throw new Error("sources/index.json 缺少 sources 数组（空壳写 [] 即可）");

if (!frontend.includes("/*__SOURCES__*/[]")) throw new Error("shell/frontend.html 缺少 /*__SOURCES__*/[] 占位符");
if (!template.includes("/*__FRONTEND_HTML__*/")) throw new Error("shell/worker.template.js 缺少 /*__FRONTEND_HTML__*/ 占位符");
if (!template.includes("/*__BUILTIN_SOURCES__*/")) throw new Error("shell/worker.template.js 缺少 /*__BUILTIN_SOURCES__*/ 占位符");

/* 每个源包是完整 ES 模块（export default {...}）；内置时包进 IIFE，把 export default 换成 return */
const parts = ids.map((id) => {
  const file = "sources/" + id + ".js";
  let code = read(file);
  const marker = "\nexport default {";
  const at = code.lastIndexOf(marker);
  if (at < 0) throw new Error(file + " 缺少 export default { ... }");
  code = code.slice(0, at) + "\nreturn {" + code.slice(at + marker.length);
  return "/* ===== 内置源包 " + file + " ===== */\n(() => {\n" + code + "\n})(),";
});

const builtinBlock = "const BUILTIN_SOURCES = [\n" + parts.join("\n") + "\n];";
if (!ids.length) console.log("[build] sources/index.json 为空 → 生成空壳（0 个内置源）");
/* 页面字符串统一走 JSON.stringify；把 < 转义成 \u003c，避免脚本/标签闭合问题 */
const htmlLiteral = "const INDEX_HTML = " + JSON.stringify(frontend).replace(/</g, "\\u003c") + ";";

let out = template.replace("/*__BUILTIN_SOURCES__*/", () => builtinBlock);
out = out.replace("/*__FRONTEND_HTML__*/", () => htmlLiteral);

fs.writeFileSync(path.join(ROOT, "_worker.js"), out, "utf8");
console.log("[build] _worker.js 已生成：" + (out.length / 1024).toFixed(1) + " KB，内置源 " + ids.length + " 个（" + ids.join("、") + "）");