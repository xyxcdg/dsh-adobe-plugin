/**
 * Host half of @local/adobe.
 *
 * 两个入口，同一份逻辑（lib/core.js）：
 *   ① 工具入口 —— 给 agent 注册 19 个工具：
 *      adobe_status / adobe_ae_script / adobe_ae_render / adobe_ae_qc / adobe_ae_action / adobe_ae_inspect /
 *      adobe_ps_script / adobe_pr_script / adobe_pr_action / adobe_ps_action / adobe_replicate / adobe_run /
 *      adobe_gpu / adobe_interop / adobe_genre / adobe_native / adobe_cep / adobe_source / adobe_director
 *   ② HTTP 入口 —— 挂在 Harness webServer 的同源前缀路由（默认 /adobe，见 lib/http.js）：
 *      本机任何程序都能用同一套能力，不必经过会话。
 *
 * 纯 ESM，无宿主 UI 依赖；所有挂载都先探测再调，失败只降级，绝不抛出。
 */
import {
  toolDefinitions as adobeToolDefs,
  log,
} from './lib/core.js';
import { handleHttp, httpConfig, logHttpMounted } from './lib/http.js';

const warn = (tag, e) => { try { console.warn('[adobe]', tag, (e && e.message) || e); } catch { /* ignore */ } };

// 挂载工具：局部隔离失败，绝不因激活失败拖垮宿主
function mountTools(ctx) {
  try {
    if (!ctx || typeof ctx.inject !== 'function') { warn('ctx.inject 不可用，跳过'); return; }
    ctx.inject(['tools'], (scope) => {
      try {
        if (!scope || typeof scope.effect !== 'function') { try { mountInto(scope); } catch (e) { warn('直接执行失败', e); } return; }
        scope.effect(() => { try { mountInto(scope); } catch (e) { warn('effect 内失败', e); } });
      } catch (e) { warn('mount 失败', e); }
    });
  } catch (e) { warn('inject 失败', e); }
}

function mountInto(scope) {
  for (const def of adobeToolDefs) scope.effect(() => scope.tools.register(def));
  log('tools-registered', adobeToolDefs.map((d) => d.name).join(','));
}

// 挂载 HTTP 路由：与 qqbot-panel 同款「探测 + 降级」写法
function mountHttp(ctx) {
  try {
    if (!ctx || typeof ctx.inject !== 'function') { warn('ctx.inject 不可用，跳过 http', ''); return; }
    ctx.inject(['webServer'], (scope) => {
      try {
        const cfg = httpConfig();
        if (cfg.enabled === false) { log('http-disabled', 'config.http.enabled=false'); return; }
        const run = () => {
          try {
            const path = String(cfg.path || '/adobe');
            const auth = ['anonymous', 'required', 'deny'].includes(cfg.auth) ? cfg.auth : 'anonymous';
            const dispose = scope.webServer.register({
              kind: 'prefix',
              path,
              auth,
              handler: (req, res) => {
                handleHttp(req, res).catch((error) => {
                  try {
                    res.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
                    res.end(JSON.stringify({ ok: false, message: String((error && error.message) || error) }));
                  } catch { /* response already gone */ }
                });
              },
            });
            logHttpMounted(path + ' auth=' + auth);
            return dispose;
          } catch (e) { warn('webServer.register 失败（已降级）', e); return null; }
        };
        if (scope && typeof scope.effect === 'function') scope.effect(run);
        else run();
      } catch (e) { warn('http mount 失败（已降级）', e); }
    });
  } catch (e) { warn('http inject 失败（已降级）', e); }
}

export function apply(ctx) {
  mountTools(ctx);
  mountHttp(ctx);
}
