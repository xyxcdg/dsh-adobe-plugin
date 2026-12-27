/**
 * lib/http.js —— @local/adobe 的 HTTP 面（挂在 Harness webServer 上，同源、不开新端口）
 *
 * 为什么要有这一层：
 *   插件原先只有「宿主工具」一种入口——只有 agent 在会话里能调。
 *   允许 http 路由后，本机任何程序（curl / 脚本 / 面板 / 别的 agent）都能用同一套能力，
 *   不必经过会话。
 *
 * 设计约束（与 qqbot-panel 同款）：
 *   - 全部能力先探测再调，任何失败只降级（少一条路由），绝不抛出——抛出会让宿主判
 *     「required plugin did not activate」直接起不来。
 *   - POST 要带 `x-adobe: 1`，防别的网页用表单跨站改东西；可选 token 再加一道。
 *   - 路由前缀与鉴权策略都在 state/config.json 的 http 段里（默认 /adobe、anonymous）。
 */
import { adobeStatus, readConfig, log } from './core.js';
import { listActions } from './actions.js';
import { listPrActions } from './pr-actions.js';
import { rulesPayload } from './rules.js';
import { listGenres } from './genre-presets.js';

export const DEFAULT_HTTP = {
  enabled: true,
  path: '/adobe',
  auth: 'anonymous', // anonymous | required | deny
  token: '',
  requireHeader: true,
};

export function httpConfig() {
  let cfg = {};
  try { cfg = readConfig() || {}; } catch { cfg = {}; }
  const h = (cfg && cfg.http && typeof cfg.http === 'object') ? cfg.http : {};
  return { ...DEFAULT_HTTP, ...h };
}

function sendJson(res, status, payload) {
  try {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    });
    res.end(JSON.stringify(payload));
  } catch { /* response already gone */ }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk.toString();
      if (raw.length > 400000) { reject(new Error('body too large')); req.destroy(); }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

// 工具执行器：复用宿主工具的定义，不另写一套逻辑（同一份行为，两个入口）。
let TOOL_MAP = null;
async function toolMap() {
  if (TOOL_MAP) return TOOL_MAP;
  const { toolDefinitions } = await import('./core.js');
  TOOL_MAP = new Map((toolDefinitions || []).map((d) => [d.name, d]));
  return TOOL_MAP;
}

async function routeList() {
  const tools = await toolMap();
  return {
    ok: true,
    plugin: '@local/adobe',
    version: 2,
    endpoints: [
      'GET  /adobe',
      'GET  /adobe/status?deep=1',
      'GET  /adobe/actions',
      'GET  /adobe/rules',
      'GET  /adobe/tools',
      'POST /adobe/tool   {name, args}   (header: x-adobe: 1)',
    ],
    tools: [...tools.keys()],
  };
}

export async function handleHttp(req, res) {
  const cfg = httpConfig();
  let pathname = '/';
  try { pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname; } catch { pathname = req.url || '/'; }
  const prefix = String(cfg.path || '/adobe').replace(/\/+$/, '');
  let route = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : pathname;
  if (!route) route = '/';
  if (route.length > 1) route = route.replace(/\/+$/, '');

  // token 闸（配了才生效）
  if (cfg.token) {
    const got = String(req.headers['x-adobe-token'] || '');
    if (got !== String(cfg.token)) { sendJson(res, 401, { ok: false, message: 'bad x-adobe-token' }); return; }
  }

  if (route === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
    sendJson(res, 200, await routeList());
    return;
  }

  if (route === '/status' && req.method === 'GET') {
    let deep = false;
    try { deep = new URL(req.url || '/', 'http://127.0.0.1').searchParams.get('deep') === '1'; } catch { deep = false; }
    sendJson(res, 200, await adobeStatus(deep));
    return;
  }

  if (route === '/actions' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, ae: listActions(), pr: listPrActions(), genres: listGenres() });
    return;
  }

  if (route === '/rules' && req.method === 'GET') {
    sendJson(res, 200, rulesPayload());
    return;
  }

  if (route === '/tools' && req.method === 'GET') {
    const tools = await toolMap();
    sendJson(res, 200, {
      ok: true,
      count: tools.size,
      tools: [...tools.values()].map((d) => ({ name: d.name, description: d.description })),
    });
    return;
  }

  if (route === '/tool' && req.method === 'POST') {
    if (cfg.requireHeader !== false && String(req.headers['x-adobe'] || '') !== '1') {
      sendJson(res, 403, { ok: false, message: '缺少 X-Adobe 头（防跨站写入）' });
      return;
    }
    let body;
    try { body = await readBody(req); } catch (e) {
      sendJson(res, 400, { ok: false, message: 'bad json: ' + String((e && e.message) || e) });
      return;
    }
    const name = String(body.name || '');
    const tools = await toolMap();
    const def = tools.get(name);
    if (!def) { sendJson(res, 404, { ok: false, message: `未知工具: ${name}`, tools: [...tools.keys()] }); return; }
    try {
      const out = await def.execute(body.args && typeof body.args === 'object' ? body.args : {});
      sendJson(res, 200, { ok: true, tool: name, output: out });
    } catch (e) {
      sendJson(res, 500, { ok: false, tool: name, message: String((e && e.message) || e) });
    }
    return;
  }

  sendJson(res, 404, { ok: false, message: 'not found: ' + pathname });
}

export function logHttpMounted(path) {
  log('http-registered', String(path));
}
