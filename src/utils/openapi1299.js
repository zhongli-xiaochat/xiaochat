/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* fix1299 OpenAPI 全路由导出:遍历 Express 路由栈(app._router.stack),
   逐层解挂载前缀(layer.regexp/keys),拼出真实完整路径。
   旧实现 walk 时 prefix 恒传 '' 且不解挂载层,导出路径全是相对片段、互相覆盖。
   覆盖:全部 app.use 挂载的 Router + app 直挂路由;静态文件/Socket.IO 非 HTTP 路由不在内。
   正则路径/数组路径如实计入 x-skipped,不冒充。 */
function mountPrefix(layer) {
  if (layer.path && typeof layer.path === 'string') return layer.path === '/' ? '' : layer.path;
  const src = layer.regexp && layer.regexp.source;
  if (!src) return '';
  /* Express4 path-to-regexp 源形如 ^\\/admin\\/api\\/?(?=\\/|$)、
     参数挂载 ^\\/tree(?:\\/([^/]+?))\\/?(?=\\/|$) keys=[{name:'code'}] */
  let p = src.replace(/^\^/, '').replace(/\\(.)/g, '$1');
  p = p.replace(/(?:\/\?|\?|\/)?\(\?=\/\|\$\)$/, '').replace(/\/\?$/, '');
  const keys = layer.keys || [];
  let ki = 0;
  p = p.replace(/\(\?:\/\(\[\^\/\]\+\?\)\)\??/g,
    () => '/:' + ((keys[ki++] || {}).name || 'param'));
  p = p.replace(/\(\?:[^)]*\)\??/g, '');
  return p === '/' ? '' : p;
}
function toOpenApiPath(p) {
  let out = String(p || '/')
    .replace(/:([A-Za-z0-9_]+)\?/g, '{$1}')
    .replace(/:([A-Za-z0-9_]+)(?:\([^)]*\))?/g, '{$1}')
    .replace(/\*/g, '{wildcard}');
  if (!out.startsWith('/')) out = '/' + out;
  out = out.replace(/\/{2,}/g, '/');
  if (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1);
  return out;
}
function buildOpenApi(app, info = {}) {
  const paths = {};
  let routeCount = 0, skipped = 0;
  const walk = (stack, prefix) => {
    for (const layer of stack || []) {
      if (layer.route) {
        const rawPaths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        for (const rp of rawPaths) {
          if (typeof rp !== 'string') { skipped++; continue; }
          const full = toOpenApiPath(prefix + (rp === '/' ? '' : rp) || '/');
          const params = [...full.matchAll(/\{([^}]+)\}/g)].map(m => ({
            name: m[1], in: 'path', required: true, schema: { type: 'string' },
          }));
          paths[full] = paths[full] || {};
          for (const m of Object.keys(layer.route.methods || {})) {
            if (m === '_all') continue;
            routeCount++;
            const seg = full.split('/').filter(Boolean);
            paths[full][m] = {
              summary: m.toUpperCase() + ' ' + full,
              operationId: (m + '_' + full.replace(/[^A-Za-z0-9]+/g, '_')).replace(/_+$/, ''),
              tags: [seg[0] === 'admin' ? 'admin/' + (seg[2] || 'api') : (seg[1] || seg[0] || 'root')],
              ...(params.length ? { parameters: params } : {}),
              responses: { 200: { description: 'ok' } },
            };
          }
        }
      } else if (layer.handle && (Array.isArray(layer.handle.stack)
          || (layer.handle.__xcOriginal && Array.isArray(layer.handle.__xcOriginal.stack)))) {
        /* 兼容 server.js async 包装层(__xcOriginal 指向原 Router) */
        walk(layer.handle.stack || layer.handle.__xcOriginal.stack, prefix + mountPrefix(layer));
      }
    }
  };
  const stack = (app && app._router && app._router.stack) || (app && app.router && app.router.stack) || [];
  walk(stack, '');
  return {
    openapi: '3.0.0',
    info: { title: info.title || '小聊 API', version: info.version || '0.0.0',
      description: `由 Express 路由栈实时遍历生成,共 ${routeCount} 条路由/${Object.keys(paths).length} 个路径`
        + (skipped ? `;${skipped} 条正则路径无法表达已跳过` : '') + '。静态文件与 Socket.IO 事件不在内。' },
    paths,
    'x-route-count': routeCount,
    'x-path-count': Object.keys(paths).length,
    'x-skipped-regex-routes': skipped,
  };
}
module.exports = { buildOpenApi, mountPrefix, toOpenApiPath };
