/**
 * Host half of @local/adobe.
 *
 * 给 agent 注册 8 个工具（adobe_status / adobe_ae_script / adobe_ae_render /
 * adobe_ae_action / adobe_ae_inspect / adobe_ps_script / adobe_pr_script / adobe_run），
 * 并在 Harness web 服务器挂 /adobe/api/* 给客户端面板用（同源，无 CORS）。
 * 逻辑全在 ./lib/core.js，纯 ESM。
 */
import {
  adobeStatus, aeRun, aeRender, aeAction, aeInspect, psRun, prRun,
  toolDefinitions as adobeToolDefs, log,
} from './lib/core.js';
import { listActions } from './lib/actions.js';

const PREFIX = '/adobe';

function sendJson(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c.toString(); if (raw.length > 4 * 1024 * 1024) { reject(new Error('body too large')); req.destroy(); } });
    req.on('end', () => { if (!raw) return resolve({}); try { resolve(JSON.parse(raw)); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

async function handle(req, res) {
  let pathname = '/';
  try { pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname; } catch { pathname = req.url || '/'; }
  const route = pathname.startsWith(PREFIX) ? pathname.slice(PREFIX.length) || '/' : pathname;

  try {
    // ---- GET（只读）
    if (req.method === 'GET' && route === '/api/status') {
      let deep = false;
      try { deep = new URL(req.url || '/', 'http://127.0.0.1').searchParams.get('deep') === '1'; } catch { /* ignore */ }
      return sendJson(res, 200, await adobeStatus(deep));
    }
    if (req.method === 'GET' && route === '/api/ae/actions') {
      return sendJson(res, 200, { ok: true, count: listActions().length, actions: listActions() });
    }

    // ---- POST（写操作必须本地带 X-Adobe 头，挡掉任意网页跨站提交）
    const guarded = req.method === 'POST' && req.headers['x-adobe'] === '1';
    if (req.method === 'POST' && !guarded) return sendJson(res, 403, { ok: false, error: 'missing X-Adobe header' });

    if (guarded && route === '/api/ae/script') return sendJson(res, 200, await aeRun(await readBody(req)));
    if (guarded && route === '/api/ae/render') return sendJson(res, 200, await aeRender(await readBody(req)));
    if (guarded && route === '/api/ae/action') return sendJson(res, 200, await aeAction(await readBody(req)));
    if (guarded && route === '/api/ae/inspect') return sendJson(res, 200, await aeInspect(await readBody(req)));
    if (guarded && route === '/api/ps/script') return sendJson(res, 200, await psRun(await readBody(req)));
    if (guarded && route === '/api/pr/script') return sendJson(res, 200, await prRun(await readBody(req)));

    sendJson(res, 404, { ok: false, error: `no route: ${route}` });
  } catch (e) {
    log('route-fail', `${route}: ${(e && e.message) || e}`);
    sendJson(res, 500, { ok: false, error: String((e && e.message) || e) });
  }
}

// 挂载工具与 web 路由：局部隔离失败，绝不因激活失败拖垮宿主
function resilientMount(ctx, kind, build) {
  const warn = (tag, e) => { try { console.warn('[adobe]', tag, (e && e.message) || e); } catch { /* ignore */ } };
  try {
    if (!ctx || typeof ctx.inject !== 'function') { warn('ctx.inject 不可用，跳过'); return; }
    ctx.inject([kind], (scope) => {
      try {
        if (!scope || typeof scope.effect !== 'function') { try { build(scope); } catch (e) { warn('直接执行失败', e); } return; }
        scope.effect(() => { try { build(scope); } catch (e) { warn('effect 内失败', e); } });
      } catch (e) { warn('mount 失败', e); }
    });
  } catch (e) { warn('inject 失败', e); }
}

export function apply(ctx) {
  resilientMount(ctx, 'tools', (scope) => {
    for (const def of adobeToolDefs) scope.effect(() => scope.tools.register(def));
    log('tools-registered', adobeToolDefs.map((d) => d.name).join(','));
  });
  resilientMount(ctx, 'webServer', (scope) => {
    scope.effect(() => scope.webServer.register({ kind: 'prefix', path: PREFIX, handler: handle }));
    log('routes-registered', `${PREFIX}/api/*`);
  });
}
