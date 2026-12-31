/**
 * @local/adobe — 核心逻辑（宿主侧，运行于 DSH 的 Node 进程，Windows）。
 *
 * 提供：
 *   - detectApps()   扫描 Adobe 安装目录，识别 AE / PS / PR 与版本
 *   - aeRun()        After Effects 一次性执行任意 ExtendScript（无 UI）
 *   - aeRender()     调用 aerender.exe 渲染 (可走 OM/RS 模板)
 *   - psRun()        通过 COM(DoJavaScript) 在 Photoshop 里执行 ExtendScript
 *   - prRun()        通过 pymiere 在 Premiere Pro 里执行 ExtendScript
 *   - adobeStatus()  汇总探测结果
 *   - toolDefinitions 20 个工具定义（宿主静态注册）
 *
 * 设计约束：
 *   - 纯 ESM、零外部依赖（只用 node: 内置模块），能被宿主直接 import。
 *   - ExtendScript 是 ES3，没有原生 JSON。所有 JSX 包装里内联 __esc/__json 序列化器。
 *   - 任何一次调用都返回结构化对象 { ok, ... }，失败带 error，绝不抛到宿主。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HELPERS, buildActionCode, buildStepsCode, validateAction, listActions, getAction, ACTIONS } from './actions.js';
import { buildPrActionCode, buildPrStepsCode, validatePrAction, listPrActions, getPrAction, PR_ACTIONS } from './pr-actions.js';
import { replicateAction, replicateList } from './replicate.js';
import { gpuStatus, hwRemux, findFfmpeg } from './gpu.js';
import { interopPlan, buildPsd2Ae, buildAe2Pr, buildPr2Ae } from './interop.js';
import { genrePreset, listGenres } from './genre-presets.js';
import { aeQcRun } from './qc.js';
import { nativeAction, NATIVE_ACTIONS } from './native.js';
import { cepAction } from './cep.js';
import { sourceAction, SOURCE_ACTIONS } from './source.js';
import { directorAction, DIRECTOR_ACTIONS } from './director.js';
import { adobeGuide, buildAdobeIndex, boundaryHintsFor, BOUNDARIES, OUT_OF_SCOPE } from './guide.js';
import {
  buildPsActionCode, buildPsStepsCode, validatePsAction, listPsActions, getPsAction, PS_ACTIONS,
} from './ps-actions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PLUGIN_DIR = path.resolve(__dirname, '..');
export const STATE_DIR = path.join(PLUGIN_DIR, 'state');
export const TMP_DIR = path.join(PLUGIN_DIR, 'tmp');
export const LOG_DIR = path.join(PLUGIN_DIR, 'logs');
export const SCRIPTS_DIR = path.join(PLUGIN_DIR, 'scripts');
const CONFIG_FILE = path.join(STATE_DIR, 'config.json');

// ---------------------------------------------------------------- 日志
function ensureDirs() {
  for (const d of [STATE_DIR, TMP_DIR, LOG_DIR]) { try { fs.mkdirSync(d, { recursive: true }); } catch { /* ignore */ } }
}
export function log(tag, msg) {
  try {
    ensureDirs();
    const line = `${new Date().toISOString()} [${tag}] ${msg}\n`;
    fs.appendFileSync(path.join(LOG_DIR, 'adobe.log'), line);
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------- 配置
const DEFAULTS = {
  searchRoots: ['D:\\Program Files\\Adobe', 'C:\\Program Files\\Adobe', 'C:\\Program Files (x86)\\Adobe'],
  aeTimeoutMs: 180000,
  psTimeoutMs: 180000,
  prTimeoutMs: 180000,
  renderTimeoutMs: 3600000,
  apps: {}, // 手动覆盖: { ae:{exe,aerender,version}, ps:{exe,version}, pr:{exe,version} }
};

export function readConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    const cfg = JSON.parse(raw);
    return { ...DEFAULTS, ...cfg, apps: { ...DEFAULTS.apps, ...(cfg.apps || {}) } };
  } catch { return { ...DEFAULTS }; }
}
export function saveConfig(patch) {
  ensureDirs();
  const cur = readConfig();
  const next = { ...cur, ...patch, apps: { ...cur.apps, ...(patch.apps || {}) } };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

// ---------------------------------------------------------------- 进程执行
function runProcess(exe, args, { timeoutMs = 180000, cwd = TMP_DIR, env = {} } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let stderr = '';
    let child;
    const done = (r) => { if (settled) return; settled = true; resolve(r); };
    try {
      child = spawn(exe, args, {
        cwd,
        windowsHide: true,
        env: { ...process.env, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      return done({ ok: false, code: -1, stdout, stderr, error: String((e && e.message) || e) });
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      done({ ok: false, code: -2, stdout, stderr, error: `timeout after ${timeoutMs}ms`, timedOut: true });
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d.toString(); if (stdout.length > 8 * 1024 * 1024) stdout = stdout.slice(-4 * 1024 * 1024); });
    child.stderr.on('data', (d) => { stderr += d.toString(); if (stderr.length > 8 * 1024 * 1024) stderr = stderr.slice(-4 * 1024 * 1024); });
    child.on('error', (e) => { clearTimeout(timer); done({ ok: false, code: -1, stdout, stderr, error: String((e && e.message) || e) }); });
    child.on('close', (code) => { clearTimeout(timer); done({ ok: code === 0, code, stdout, stderr }); });
  });
}

// ---------------------------------------------------------------- 探测
function findSubDir(root, re) {
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) {
    if (e.isDirectory() && re.test(e.name)) return path.join(root, e.name);
  }
  return null;
}
function fileExists(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }

export function detectApps(cfg = readConfig()) {
  const result = { ae: null, ps: null, pr: null, scannedRoots: [], platform: process.platform };
  // 手动覆盖优先
  if (cfg.apps && cfg.apps.ae && cfg.apps.ae.exe && fileExists(cfg.apps.ae.exe)) result.ae = { ...cfg.apps.ae, source: 'config' };
  if (cfg.apps && cfg.apps.ps && cfg.apps.ps.exe && fileExists(cfg.apps.ps.exe)) result.ps = { ...cfg.apps.ps, source: 'config' };
  if (cfg.apps && cfg.apps.pr && cfg.apps.pr.exe && fileExists(cfg.apps.pr.exe)) result.pr = { ...cfg.apps.pr, source: 'config' };

  const roots = Array.isArray(cfg.searchRoots) ? cfg.searchRoots : DEFAULTS.searchRoots;
  for (const root of roots) {
    let exists = false; try { exists = fs.statSync(root).isDirectory(); } catch { /* ignore */ }
    result.scannedRoots.push({ root, exists });
    if (!exists) continue;

    if (!result.ae) {
      const dir = findSubDir(root, /after\s*effects/i);
      if (dir) {
        const exe = path.join(dir, 'Support Files', 'AfterFX.exe');
        const aerender = path.join(dir, 'Support Files', 'aerender.exe');
        if (fileExists(exe)) {
          const m = dir.match(/(19|20)\d{2}/);
          result.ae = { exe, aerender: fileExists(aerender) ? aerender : null, version: m ? Number(m[0]) : null, dir, source: 'scan' };
        }
      }
    }
    if (!result.ps) {
      const dir = findSubDir(root, /photoshop/i);
      if (dir) {
        const exe = path.join(dir, 'Photoshop.exe');
        if (fileExists(exe)) {
          const m = dir.match(/(19|20)\d{2}/);
          result.ps = { exe, version: m ? Number(m[0]) : null, dir, source: 'scan' };
        }
      }
    }
    if (!result.pr) {
      const dir = findSubDir(root, /premiere\s*pro/i);
      if (dir) {
        const exe = path.join(dir, 'Adobe Premiere Pro.exe');
        if (fileExists(exe)) {
          const m = dir.match(/(19|20)\d{2}/);
          result.pr = { exe, version: m ? Number(m[0]) : null, dir, source: 'scan' };
        }
      }
    }
  }
  result.ok = true;
  return result;
}

// ---------------------------------------------------------------- ExtendScript 序列化器（ES3，无 JSON）
const ES3_JSON = String.raw`
// 注意：这里全部用 charCodeAt 数字比较，不用 '\' 这类字面量。
// 实测（2026-12-28，Premiere 26.5.1 + pymiere）：PR 的 ExtendScript 里
//   String.fromCharCode(92) === '\\'  →  false（字面量被桥多解了一层转义）
// 于是「反斜杠分支永不命中」，任何含 Windows 路径的结果都会写出非法 JSON，
// node 侧解析失败后报成「未回传结果」，整条 PR 动作库对路径类返回值静默失效。
// 数字比较在两个宿主（AE / PR）上都成立，且与转义层数无关。
function __esc(s){ s = String(s); var o=''; var BS=String.fromCharCode(92); var Q=String.fromCharCode(34);
  for (var i=0;i<s.length;i++){ var code=s.charCodeAt(i);
  if (code===92) o+=BS+BS;
  else if (code===34) o+=BS+Q;
  else if (code===10) o+=BS+'n';
  else if (code===13) o+=BS+'r';
  else if (code===9) o+=BS+'t';
  else if (code<32) o+=BS+'u'+('0000'+code.toString(16)).slice(-4);
  else o+=s.charAt(i); }
  return Q+o+Q; }
function __json(v){ if (v===null||v===undefined) return 'null'; var t=typeof v;
  if (t==='number') return isFinite(v)?String(v):'null'; if (t==='boolean') return v?'true':'false';
  if (t==='string') return __esc(v);
  if (v instanceof Array){ var a=[]; for (var i=0;i<v.length;i++) a.push(__json(v[i])); return '['+a.join(',')+']'; }
  if (t==='object'){ var p=[]; for (var k in v){ if (v.hasOwnProperty(k)) p.push(__esc(k)+':'+__json(v[k])); } return '{'+p.join(',')+'}'; }
  return __esc(String(v)); }
`;

function fwd(p) { return String(p).replace(/\\/g, '/'); }

// AE / PR 共用：执行用户代码，把结果写进文件（File 对象，ES3 安全），可选 app.quit()
// undoLabel 非空时把整次执行包进一个 undo group；失败先关组再尽力 undo() 回滚。
// 说明：-noui 命令行模式下 AE 未必维护撤销栈，所以 undone 只如实回报"试过且没报错"，
// 不承诺一定回滚成功；需要硬回滚请用 adobe_ae_action(dryRun) 先看，或走项目文件备份。
export function buildFileWrapper(userCode, resultFile, quit, undoLabel, opts) {
  const label = undoLabel ? JSON.stringify(String(undoLabel)) : 'null';
  const projPath = opts && opts.project ? JSON.stringify(fwd(opts.project)) : 'null';
  const saveTarget = opts && opts.save
    ? JSON.stringify(fwd(typeof opts.save === 'string' ? opts.save : String(opts.project || '')))
    : 'null';
  return `${ES3_JSON}
(function(){
  var __out = { ok: true, result: null, error: null, undone: null, project: { opened: null, saved: null } };
  function __write() {
    try {
      var __wf = new File(${JSON.stringify(fwd(resultFile))});
      __wf.encoding = 'UTF-8';
      if (__wf.open('w')) { __wf.write(__json(__out)); __wf.close(); }
    } catch (eW) {}
  }
  var __proj = ${projPath};
  if (__proj) {
    try {
      var __pf = new File(__proj);
      if (!__pf.exists) throw new Error('工程文件不存在: ' + __proj);
      app.open(__pf);
      __out.project.opened = String(app.project.file ? app.project.file.fsName : __proj);
    } catch (eO) {
      __out.ok = false;
      __out.error = '打开工程失败: ' + String((eO && eO.message) ? eO.message : eO);
      __write();
${quit ? '      try { app.quit(); } catch (eQ0) {}' : ''}
      return;
    }
  }
  var __label = ${label};
  if (__label) { try { app.beginUndoGroup(__label); } catch (eU0) {} }
  var __ok = false;
  try {
    var __r = (function(){ ${userCode}
    })();
    __out.result = __r; __ok = true;
  } catch (e) {
    __out.ok = false; __out.error = String((e && e.message) ? e.message : e);
  }
  if (__label) {
    try { app.endUndoGroup(); } catch (eU1) {}
    if (!__ok) { try { app.undo(); __out.undone = true; } catch (eU2) { __out.undone = false; } }
  }
  var __save = ${saveTarget};
  var __clean = true;
  var __res = (__out.result && __out.result.__wrapped) ? __out.result.result : __out.result;
  if (__res && typeof __res.failed === 'number' && __res.failed > 0) __clean = false;
  if (__ok && __save) {
    if (!__clean) {
      // 链里有步骤失败就别落盘：改了一半再保存等于把工程改坏
      __out.ok = false;
      __out.project.saveSkipped = '有步骤失败，已跳过保存（避免半成品落盘）';
      if (!__out.error) __out.error = '链中有步骤失败';
    } else {
      try {
        app.project.save(new File(__save));
        __out.project.saved = __save;
      } catch (eS) {
        __out.ok = false;
        __out.error = '保存工程失败: ' + String((eS && eS.message) ? eS.message : eS);
      }
    }
  }
  __write();
${quit ? '  try { app.quit(); } catch (e3) {}' : ''}
})();
`;
}

// PS：通过 photopea/COM DoJavaScript 返回最后一个表达式的字符串值
function buildReturnWrapper(userCode) {
  return `${ES3_JSON}
(function(){
  var __out = { ok: true, result: null, error: null };
  try {
    var __r = (function(){ ${userCode}
    })();
    __out.result = __r;
  } catch (e) {
    __out.ok = false; __out.error = String((e && e.message) ? e.message : e);
  }
  return __json(__out);
})();
`;
}

// ---------------------------------------------------------------- AE
let __seq = 0;
function tmpFile(ext) {
  ensureDirs();
  __seq += 1;
  return path.join(TMP_DIR, `adobe-${process.pid}-${Date.now()}-${__seq}.${ext}`);
}

export async function aeRun(opts = {}) {
  const cfg = readConfig();
  const apps = detectApps(cfg);
  if (!apps.ae) return { ok: false, error: '未检测到 After Effects（可在 config.state.apps.ae.exe 手动指定）', apps: { ae: null } };
  const code = String(opts.code || '').trim();
  if (!code) return { ok: false, error: '缺少 code' };
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : cfg.aeTimeoutMs;
  const quit = !!opts.quit;
  const undoLabel = opts.undoLabel === null ? '' : String(opts.undoLabel || 'adobe:aeRun');
  const project = typeof opts.project === 'string' && opts.project.trim() ? opts.project.trim() : null;
  const save = opts.save === true ? true : (opts.save === false || opts.save === undefined ? false : opts.save);
  const jsxPath = tmpFile('jsx');
  const outPath = tmpFile('json');
  const wrapper = buildFileWrapper(code, outPath, quit, undoLabel, { project, save });
  try { fs.writeFileSync(jsxPath, wrapper, 'utf8'); } catch (e) { return { ok: false, error: `写脚本失败: ${e.message}` }; }

  // AfterFX.exe -noui -r script.jsx 会在进程内执行并退出（-noui 无界面）
  const r = await runProcess(apps.ae.exe, ['-noui', '-r', jsxPath], { timeoutMs });
  let payload = null;
  try { payload = JSON.parse(stripBom(fs.readFileSync(outPath, 'utf8'))); } catch { /* ignore */ }
  try { fs.unlinkSync(jsxPath); } catch { /* ignore */ }
  try { fs.unlinkSync(outPath); } catch { /* ignore */ }

  const result = { ok: !!(payload && payload.ok), app: 'ae', version: apps.ae.version, ...(payload || {}) };
  if (!payload) {
    result.ok = false;
    result.error = r.ok
      ? 'AE 执行结束但没有回传结果文件（脚本可能语法错误或 -r 未被识别）'
      : `AE 进程退出码 ${r.code}: ${(r.stderr || r.error || '').slice(-800)}`;
  }
  result.process = { code: r.code, timedOut: !!r.timedOut, stdoutTail: tail(r.stdout, 1200), stderrTail: tail(r.stderr, 1200) };
  log('ae-run', `ok=${result.ok} code=${r.code}`);
  return result;
}

// ---------------------------------------------------------------- AE 高层动作库
// 宿主侧先做参数预检（未知动作/缺必填/少目标/模板丢失），再交给 AE。
// 这样 AI 写错一次只花几十毫秒，而不是等 AE 冷启动 50 秒才发现参数错。
//
// 为什么必须有 steps + project：
//   AE 每次 `-noui -r` 都是新进程 + 空工程，分步调用之间状态不保留。
//   真实工作流是「打开 .aep → 改 A → 改 B → 保存」，必须压进同一次执行；
//   steps 把一条链压进一次启动，project/save 负责接上磁盘上的真实工程。
export async function aeAction(opts = {}) {
  const project = typeof opts.project === 'string' && opts.project.trim() ? opts.project.trim() : null;
  const save = opts.saveAs ? String(opts.saveAs) : (opts.save === true ? true : false);
  const steps = Array.isArray(opts.steps) ? opts.steps : null;

  // ---- 多步串联
  if (steps && steps.length) {
    const checked = [];
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i] || {};
      const v = validateAction(st.name, st.params || {});
      if (!v.ok) {
        return { ok: false, app: 'ae', mode: 'steps', step: i + 1, action: st.name, error: v.error, availableActions: listActions().map((a) => a.name) };
      }
      checked.push({ name: st.name, params: st.params || {}, summary: v.meta.summary });
    }
    if (opts.dryRun) {
      return {
        ok: true, app: 'ae', mode: 'steps', dryRun: true, count: checked.length,
        steps: checked, project, save: !!save,
        willRun: `一次 AE 启动内顺序执行 ${checked.length} 个动作（每步独立 try，默认遇错即停）`,
      };
    }
    const code = buildStepsCode(steps, { stopOnError: opts.stopOnError !== false });
    const r = await aeRun({
      code, project, save,
      timeoutMs: opts.timeoutMs,
      quit: opts.quit,
      undoLabel: opts.noUndo ? null : (opts.undoLabel || `adobe:chain(${steps.length})`),
    });
    const failed = r && r.result && Number.isFinite(r.result.failed) ? r.result.failed : null;
    log('ae-steps', `n=${steps.length} ok=${r.ok} failed=${failed}`);
    return { ...r, mode: 'steps', count: steps.length, failedSteps: failed };
  }

  // ---- 单动作
  const name = String(opts.name || '').trim();
  const params = (opts.params && typeof opts.params === 'object') ? opts.params : {};
  const v = validateAction(name, params);
  if (!v.ok) {
    return { ok: false, app: 'ae', action: name, error: v.error, availableActions: listActions().map((a) => a.name) };
  }
  if (opts.dryRun) {
    return {
      ok: true, app: 'ae', dryRun: true, action: name,
      summary: v.meta.summary, params, project, save: !!save,
      willRun: 'AE 会以一个 undo group 执行该动作；失败时尽力 undo() 回滚',
    };
  }
  const code = buildActionCode(name, params);
  const r = await aeRun({
    code, project, save,
    timeoutMs: opts.timeoutMs,
    quit: opts.quit,
    undoLabel: opts.noUndo ? null : (opts.undoLabel || `adobe:${name}`),
  });
  // buildActionCode 返回 { __wrapped:true, result, verify }；这里把 verify 提到顶层，
  // result 还原为动作本身的结果，避免调用方看到双重嵌套。
  let outResult = r.result;
  let verify = null;
  if (outResult && outResult.__wrapped) { verify = outResult.verify; outResult = outResult.result; }
  log('ae-action', `${name} ok=${r.ok} project=${project || '-'} save=${save} changed=${verify && verify.changed}`);
  return { ...r, result: outResult, verify, action: name, params };
}

// 环境变量注入：把 JS 值转成 ES3 安全字面量（U+2028/2029 在 ES3 里是行终止符）
function es3Literal(v) {
  return JSON.stringify(v === undefined ? null : v)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// 只读检查：把合成/图层/关键属性/关键帧/效果 dump 回来。纯读，包 undo 无意义。
export async function aeInspect(opts = {}) {
  const inspectFile = path.join(__dirname, 'inspect.jsx');
  if (!fileExists(inspectFile)) return { ok: false, app: 'ae', error: `缺少 inspect.jsx: ${inspectFile}` };
  const params = {
    comp: opts.comp,
    depth: Number(opts.depth) > 0 ? Number(opts.depth) : 2,
    maxLayers: Number(opts.maxLayers) > 0 ? Number(opts.maxLayers) : 60,
    props: Array.isArray(opts.props) ? opts.props : undefined,
    keyframes: opts.keyframes === false ? false : true,
  };
  const body = fs.readFileSync(inspectFile, 'utf8');
  const code = `${HELPERS}
var __P = ${es3Literal(params)};
return (function(){
${body}
})();
`;
  const project = typeof opts.project === 'string' && opts.project.trim() ? opts.project.trim() : null;
  const r = await aeRun({ code, project, timeoutMs: opts.timeoutMs, undoLabel: null });
  log('ae-inspect', `ok=${r.ok} comp=${params.comp || '(active)'}`);
  return { ...r, action: 'comp.inspect', params };
}


// ---------------------------------------------------------------- PS (COM via PowerShell runner)
export async function psRun(opts = {}) {
  const cfg = readConfig();
  const apps = detectApps(cfg);
  if (!apps.ps) return { ok: false, error: '未检测到 Photoshop' };
  const code = String(opts.code || '').trim();
  if (!code) return { ok: false, error: '缺少 code' };
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : cfg.psTimeoutMs;
  const quit = !!opts.quit;
  const runner = path.join(SCRIPTS_DIR, 'ps-runner.ps1');
  if (!fileExists(runner)) return { ok: false, error: `缺少 PS 运行器: ${runner}` };
  const jsxPath = tmpFile('jsx');
  const outPath = tmpFile('json');
  try { fs.writeFileSync(jsxPath, buildReturnWrapper(code), 'utf8'); } catch (e) { return { ok: false, error: `写脚本失败: ${e.message}` }; }

  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', runner, '-JsxPath', jsxPath, '-OutPath', outPath];
  if (quit) args.push('-Quit');
  const r = await runProcess('powershell.exe', args, { timeoutMs });
  let payload = null;
  try { payload = JSON.parse(stripBom(fs.readFileSync(outPath, 'utf8'))); } catch { /* ignore */ }
  try { fs.unlinkSync(jsxPath); } catch { /* ignore */ }
  try { fs.unlinkSync(outPath); } catch { /* ignore */ }

  const result = { ok: !!(payload && payload.ok), app: 'ps', version: apps.ps.version, ...(payload || {}) };
  if (!payload) {
    result.ok = false;
    result.error = `PS 运行器未回传结果（退出码 ${r.code}）: ${(r.stderr || r.error || '').slice(-800)}`;
  }
  result.process = { code: r.code, timedOut: !!r.timedOut, stdoutTail: tail(r.stdout, 1200), stderrTail: tail(r.stderr, 1200) };
  log('ps-run', `ok=${result.ok} code=${r.code}`);
  return result;
}

// ------------------------------------------------- PS 高层动作（注册表 + COM 执行）
export async function psAction(opts = {}) {
  const steps = Array.isArray(opts.steps) ? opts.steps : null;

  // ---- 多步串联
  if (steps && steps.length) {
    const checked = [];
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i] || {};
      const v = validatePsAction(st.name, st.params || {});
      if (!v.ok) {
        return { ok: false, app: 'ps', mode: 'steps', step: i + 1, action: st.name, error: v.error, availableActions: listPsActions().map((a) => a.name) };
      }
      checked.push({ name: st.name, params: st.params || {}, summary: v.meta.summary });
    }
    if (opts.dryRun) {
      return {
        ok: true, app: 'ps', mode: 'steps', dryRun: true, count: checked.length,
        steps: checked,
        willRun: `一次 Photoshop 执行内顺序执行 ${checked.length} 个动作（每步独立 try，默认遇错即停）`,
      };
    }
    const code = buildPsStepsCode(steps, { stopOnError: opts.stopOnError !== false });
    const r = await psRun({ code, timeoutMs: opts.timeoutMs, quit: opts.quit });
    const failed = r && r.result && Number.isFinite(r.result.failed) ? r.result.failed : null;
    log('ps-steps', `n=${steps.length} ok=${r.ok} failed=${failed}`);
    return { ...r, mode: 'steps', count: steps.length, failedSteps: failed };
  }

  // ---- 单动作
  const name = String(opts.name || '').trim();
  const params = (opts.params && typeof opts.params === 'object') ? opts.params : {};
  const v = validatePsAction(name, params);
  if (!v.ok) {
    return { ok: false, app: 'ps', action: name, error: v.error, availableActions: listPsActions().map((a) => a.name) };
  }
  if (opts.dryRun) {
    return {
      ok: true, app: 'ps', dryRun: true, action: name,
      summary: v.meta.summary, params,
      willRun: 'Photoshop 会在当前活动文档上执行该动作（每步独立 try，失败条目如实回报）',
    };
  }
  const code = buildPsActionCode(name, params);
  const r = await psRun({ code, timeoutMs: opts.timeoutMs, quit: opts.quit });
  const actionOk = (r && r.result && typeof r.result.ok === 'boolean') ? r.result.ok : null;
  log('ps-action', `${name} ok=${r.ok} actionOk=${actionOk}`);
  return { ...r, action: name, actionOk };
}

// ---------------------------------------------------------------- PR (pymiere via python runner)
export async function prRun(opts = {}) {
  const cfg = readConfig();
  const apps = detectApps(cfg);
  const code = String(opts.code || '').trim();
  if (!code) return { ok: false, error: '缺少 code' };
  // PR 没运行就没有 CEP 桥：先确保桥可用（autoStart:false 可关掉）
  const ensured = await ensurePrRunning({ autoStart: opts.autoStart, waitMs: opts.startWaitMs });
  if (!ensured.ok) {
    return { ok: false, app: 'pr', stage: 'ensure-pr', error: ensured.error, hint: ensured.hint, lastProbe: ensured.lastProbe };
  }
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : cfg.prTimeoutMs;
  const runner = path.join(SCRIPTS_DIR, 'pr-runner.py');
  if (!fileExists(runner)) return { ok: false, error: `缺少 PR 运行器: ${runner}` };
  const jsxPath = tmpFile('jsx');
  const outPath = tmpFile('json');
  try { fs.writeFileSync(jsxPath, buildFileWrapper(code, outPath, false), 'utf8'); } catch (e) { return { ok: false, error: `写脚本失败: ${e.message}` }; }

  const py = opts.python || 'python';
  const r = await runProcess(py, [runner, '--jsx', jsxPath, '--out', outPath], { timeoutMs });
  let payload = null;
  try { payload = JSON.parse(stripBom(fs.readFileSync(outPath, 'utf8'))); } catch { /* ignore */ }
  try { fs.unlinkSync(jsxPath); } catch { /* ignore */ }
  try { fs.unlinkSync(outPath); } catch { /* ignore */ }

  const result = { ok: !!(payload && payload.ok), app: 'pr', version: apps.pr ? apps.pr.version : null, ...(payload || {}) };
  if (!payload) {
    const hint = (r.stderr || '').match(/pymiere|ModuleNotFound|Premiere/i)
      ? '（需要 pymiere：python -m pip install pymiere 并运行 python -c "import pymiere; pymiere.install()"，且 PR 正在运行）'
      : '';
    result.ok = false;
    result.error = `PR 运行器未回传结果（退出码 ${r.code}）${hint}: ${(r.stderr || r.error || '').slice(-800)}`;
  }
  result.process = { code: r.code, timedOut: !!r.timedOut, stdoutTail: tail(r.stdout, 1200), stderrTail: tail(r.stderr, 1200) };
  log('pr-run', `ok=${result.ok} code=${r.code}`);
  return result;
}

// ---------------------------------------------------------------- PR 高层动作库
// 与 aeAction 同构：宿主侧先预检（未知动作/缺必填/模板丢失），再交给已在运行的 Premiere。
// 区别：PR 没有“每次调用都是空工程”的问题——JSX 直接作用在用户当前打开的项目上，
// 所以不需要 project/save，只需要把步骤压进一次 pymiere 执行（一次调用一个 undo 组）。
export async function prAction(opts = {}) {
  const steps = Array.isArray(opts.steps) ? opts.steps : null;

  // ---- 多步串联
  if (steps && steps.length) {
    const checked = [];
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i] || {};
      const v = validatePrAction(st.name, st.params || {});
      if (!v.ok) {
        return { ok: false, app: 'pr', mode: 'steps', step: i + 1, action: st.name, error: v.error, availableActions: listPrActions().map((a) => a.name) };
      }
      checked.push({ name: st.name, params: st.params || {}, summary: v.meta.summary });
    }
    if (opts.dryRun) {
      return {
        ok: true, app: 'pr', mode: 'steps', dryRun: true, count: checked.length,
        steps: checked,
        willRun: `一次 Premiere 执行内顺序执行 ${checked.length} 个动作（每步独立 try，默认遇错即停）`,
      };
    }
    const code = buildPrStepsCode(steps, { stopOnError: opts.stopOnError !== false });
    const r = await prRun({ code, timeoutMs: opts.timeoutMs, python: opts.python });
    const failed = r && r.result && Number.isFinite(r.result.failed) ? r.result.failed : null;
    log('pr-steps', `n=${steps.length} ok=${r.ok} failed=${failed}`);
    return { ...r, mode: 'steps', count: steps.length, failedSteps: failed };
  }

  // ---- 单动作
  const name = String(opts.name || '').trim();
  const params = (opts.params && typeof opts.params === 'object') ? opts.params : {};
  const v = validatePrAction(name, params);
  if (!v.ok) {
    return { ok: false, app: 'pr', action: name, error: v.error, availableActions: listPrActions().map((a) => a.name) };
  }
  if (opts.dryRun) {
    return {
      ok: true, app: 'pr', dryRun: true, action: name,
      summary: v.meta.summary, params,
      willRun: 'Premiere 会在当前活动序列上执行该动作（每步独立 try，失败条目如实回报）',
    };
  }
  const code = buildPrActionCode(name, params);
  const r = await prRun({ code, timeoutMs: opts.timeoutMs, python: opts.python });
  log('pr-action', `${name} ok=${r.ok}`);
  return { ...r, action: name, params };
}

// ---------------------------------------------------------------- AE render (aerender.exe CLI)
export async function aeRender(opts = {}) {
  const cfg = readConfig();
  const apps = detectApps(cfg);
  if (!apps.ae) return { ok: false, error: '未检测到 After Effects' };
  if (!apps.ae.aerender) return { ok: false, error: '未找到 aerender.exe' };
  const project = String(opts.project || '').trim();
  if (!project || !fileExists(project)) return { ok: false, error: `工程文件不存在: ${project}` };
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : cfg.renderTimeoutMs;

  const a = ['-project', project];
  if (opts.comp) a.push('-comp', String(opts.comp));
  else if (opts.compIndex != null) a.push('-compIndex', String(opts.compIndex));
  if (opts.output) a.push('-output', String(opts.output));
  if (opts.startFrame != null) a.push('-s', String(opts.startFrame));
  if (opts.endFrame != null) a.push('-e', String(opts.endFrame));
  if (opts.frameStep != null) a.push('-increment', String(opts.frameStep));
  if (opts.omTemplate) a.push('-OMtemplate', String(opts.omTemplate));
  if (opts.rsTemplate) a.push('-RStemplate', String(opts.rsTemplate));
  if (opts.continueRender) a.push('-continueOnMissingFootage');

  const r = await runProcess(apps.ae.aerender, a, { timeoutMs });
  const result = {
    ok: r.ok,
    app: 'ae', version: apps.ae.version, mode: 'render',
    args: a,
    process: { code: r.code, timedOut: !!r.timedOut, stdoutTail: tail(r.stdout, 2000), stderrTail: tail(r.stderr, 2000) },
  };
  if (!r.ok) result.error = `aerender 退出码 ${r.code}${r.timedOut ? '（超时）' : ''}`;
  log('ae-render', `ok=${r.ok} code=${r.code} project=${project}`);
  return result;
}

// ---------------------------------------------------------------- qc（渲染→抽帧→打分→归因闭环）
export async function aeQc(opts = {}) {
  const videoIn = typeof opts.video === 'string' && opts.video.trim() ? opts.video.trim() : null;
  const cfg = readConfig();
  const apps = detectApps(cfg);
  // 直接质检已有成片时不需要 AE（也就不该因为没装 AE 而挡住验收别人的片）
  if (!videoIn) {
    if (!apps.ae) return { ok: false, error: '未检测到 After Effects（只质检已有成片请传 video）' };
    if (!apps.ae.aerender) return { ok: false, error: '未找到 aerender.exe（只质检已有成片请传 video）' };
  }
  ensureDirs();
  return aeQcRun(opts, {
    aerender: apps.ae ? apps.ae.aerender : null,
    aeVersion: apps.ae ? apps.ae.version : null,
    runProcess,
    tmpDir: TMP_DIR,
    log,
    fileExists,
    ensureDirs,
  });
}

// ---------------------------------------------------------------- status
export async function adobeStatus(deep) {
  const cfg = readConfig();
  const apps = detectApps(cfg);
  const out = {
    ok: true,
    platform: process.platform,
    config: { searchRoots: cfg.searchRoots, apps: cfg.apps, aeTimeoutMs: cfg.aeTimeoutMs, psTimeoutMs: cfg.psTimeoutMs, prTimeoutMs: cfg.prTimeoutMs, renderTimeoutMs: cfg.renderTimeoutMs },
    apps: {
      ae: apps.ae ? { found: true, version: apps.ae.version, exe: apps.ae.exe, aerender: apps.ae.aerender, source: apps.ae.source } : { found: false },
      ps: apps.ps ? { found: true, version: apps.ps.version, exe: apps.ps.exe, source: apps.ps.source } : { found: false },
      pr: apps.pr ? { found: true, version: apps.pr.version, exe: apps.pr.exe, source: apps.pr.source } : { found: false },
    },
    scannedRoots: apps.scannedRoots,
  };
  if (deep) {
    // 轻量存活探测：版本号（PS/PR exe 只读文件信息代价高，这里只确认文件存在与可执行大小）
    out.deep = {};
    for (const k of ['ae', 'ps', 'pr']) {
      const app = apps[k];
      if (app && app.exe) {
        try { const st = fs.statSync(app.exe); out.deep[k] = { exeSizeBytes: st.size, mtime: st.mtime.toISOString() }; } catch { out.deep[k] = { error: 'stat failed' }; }
      }
    }
  }
  return out;
}

// ------------------------------------------- PR 冷启动：没运行就没有 CEP 桥
// 这是「agent 能自己掌握 PR」的关键一环：以前 PR 必须人先打开，否则所有 pr.* 动作
// 都只会返回「未回传结果」。现在先拉起、再等桥就绪、再执行。
let __prReadyAt = 0;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function prBridgeProbe(timeoutMs = 30000) {
  const runner = path.join(SCRIPTS_DIR, 'pr-runner.py');
  if (!fileExists(runner)) return { ok: false, error: '缺少 PR 运行器: ' + runner };
  const outPath = tmpFile('json');
  const r = await runProcess('python', [runner, '--probe', '--out', outPath], { timeoutMs });
  let payload = null;
  try { payload = JSON.parse(stripBom(fs.readFileSync(outPath, 'utf8'))); } catch { /* ignore */ }
  try { fs.unlinkSync(outPath); } catch { /* ignore */ }
  if (!payload) return { ok: false, error: '探针未回传结果', stderrTail: tail(r.stderr, 400) };
  return payload;
}

/**
 * 确保 Premiere 正在运行且 pymiere 桥可用。
 * @param {object} opts { waitMs, autoStart, timeoutMs }
 */
export async function ensurePrRunning(opts = {}) {
  const cfg = readConfig();
  const apps = detectApps(cfg);
  if (!apps.pr) return { ok: false, error: '未检测到 Premiere Pro 安装（adobe_status 可看扫描根）' };
  const autoStart = opts.autoStart !== false;
  const waitMs = Number(opts.waitMs) > 0 ? Number(opts.waitMs) : 180000;
  const perProbeMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 45000;

  // 30 秒内已确认过就复用，避免每步都探一次（探针本身要连 COM 桥，有开销）
  if (Date.now() - __prReadyAt < 30000) {
    return { ok: true, cached: true, version: apps.pr.version };
  }

  const first = await prBridgeProbe(perProbeMs);
  if (first.ok) {
    __prReadyAt = Date.now();
    return { ok: true, already: true, version: apps.pr.version, probe: first };
  }

  if (!autoStart) {
    return {
      ok: false,
      stage: 'probe',
      error: first.error || 'PR 未运行或桥未就绪（autoStart:false，未尝试拉起）',
      hint: '去掉 autoStart:false，或手动打开 Premiere Pro 后重试',
    };
  }

  // 拉起。PR 是 GUI 应用，必须可见启动（会亮窗口），这是唯一会亮窗口的一步。
  //
  // 必须用 WMI Win32_Process.Create，不能用 spawn：
  //   spawn 出来的 Premiere 是本进程的子孙，任何按进程树等待/收尾的调用方（harness、
  //   CI、带超时的脚本）都会一直等它退出 —— 实测把一条 20 秒的冒烟拖成 600 秒超时，
  //   然后整棵树被杀（连带把刚起来的 Premiere 杀掉，白等一轮）。
  //   WMI 创建出的进程父进程是 WmiPrvSE，与本进程树无关，调用方发完就走。
  let launchRc = null;
  try {
    const exePs = "'" + String(apps.pr.exe).replace(/'/g, "''") + "'";
    const psCmd = 'Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=' + exePs + '} | Select-Object -ExpandProperty ReturnValue';
    const lr = await runProcess('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psCmd], { timeoutMs: 45000 });
    launchRc = String(lr.stdout || '').trim();
    if (launchRc !== '0') {
      return {
        ok: false, stage: 'spawn',
        error: 'WMI 启动 Premiere 失败（Win32_Process.Create 返回 ' + (launchRc || '空') + '）',
        process: { code: lr.code, stderrTail: tail(lr.stderr, 400) },
      };
    }
  } catch (e) {
    return { ok: false, stage: 'spawn', error: '启动 Premiere 失败: ' + ((e && e.message) || e) };
  }
  log('pr-ensure', 'spawned ' + apps.pr.exe);

  const t0 = Date.now();
  let last = first;
  while (Date.now() - t0 < waitMs) {
    await sleep(5000);
    last = await prBridgeProbe(perProbeMs);
    if (last.ok) {
      __prReadyAt = Date.now();
      return { ok: true, started: true, waitedMs: Date.now() - t0, version: apps.pr.version, probe: last };
    }
  }
  return {
    ok: false,
    stage: 'wait-bridge',
    error: `PR 进程已启动，但 ${Math.round(waitMs / 1000)}s 内 pymiere 桥未就绪`,
    lastProbe: last,
    hint: '桥未就绪常见原因：①pymiere 未 install（python -m pymiere install）②PR 版本与 pymiere 不匹配 ③PR 还在加载项目/首次启动向导卡住',
  };
}

// ---------------------------------------------------------------- 能力全景
export async function adobeGuideAction(opts = {}) {
  const cfg = readConfig();
  const apps = detectApps(cfg);
  const toolNames = toolDefinitions.map((t) => t.name);
  let psCount = null;
  try { psCount = listPsActions().length; } catch { /* ignore */ }
  const payload = adobeGuide({
    apps: {
      ae: apps.ae ? { found: true, version: apps.ae.version, exe: apps.ae.exe } : { found: false },
      ps: apps.ps ? { found: true, version: apps.ps.version, exe: apps.ps.exe } : { found: false },
      pr: apps.pr ? { found: true, version: apps.pr.version, exe: apps.pr.exe } : { found: false },
    },
    toolNames,
    counts: { ae: ACTIONS.length, pr: PR_ACTIONS.length, ps: psCount },
    detail: opts.detail,
    app: opts.app,
  });
  if (payload && payload.ok && opts.action === 'boundaries') {
    return { ok: true, action: 'boundaries', app: opts.app || 'all', boundaries: payload.boundaries };
  }
  if (opts.action === 'index') {
    // v1.16：只读检索索引（动作/边界/流派/工具名），离线可用，不启动 Adobe、不写盘
    let psList = [];
    let genreList = [];
    try { psList = listPsActions(); } catch { /* ignore */ }
    try { genreList = listGenres(); } catch { /* ignore */ }
    return buildAdobeIndex({
      ae: listActions(),
      pr: listPrActions(),
      ps: psList,
      genres: genreList,
      boundaries: BOUNDARIES,
      tools: toolNames,
    }, { app: opts.app, query: opts.query, limit: opts.limit, detail: opts.detail });
  }
  if (payload && payload.ok && Array.isArray(opts.actionsFor)) {
    // 顺带把指定 app 的动作清单带上（省一次往返）
    const want = opts.actionsFor;
    const out = {};
    if (want.includes('ae')) out.ae = listActions().map((a) => ({ name: a.name, summary: a.summary }));
    if (want.includes('pr')) out.pr = listPrActions().map((a) => ({ name: a.name, summary: a.summary }));
    if (want.includes('ps')) out.ps = listPsActions().map((a) => ({ name: a.name, summary: a.summary }));
    payload.actions = out;
  }
  return payload;
}

// ---------------------------------------------------------------- 工具定义
function stripBom(s) { return s && s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s; }
function tail(s, n) { s = String(s || ''); return s.length > n ? '…' + s.slice(-n) : s; }
function asText(v) { return typeof v === 'string' ? v : JSON.stringify(v, null, 2); }
async function guarded(label, fn) {
  try { return asText(await fn()); } catch (e) { log(label + '-fail', String((e && e.message) || e)); return asText({ ok: false, error: String((e && e.message) || e) }); }
}
const TEXT_OUTPUT = { schema: { type: 'string' }, render: (args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };

export const toolDefinitions = [
  {
    name: 'adobe_status',
    description: '探测本机已安装的 Adobe 应用（After Effects / Photoshop / Premiere Pro）及其版本与可执行路径。deep=true 时附带 exe 大小/时间等存活证据。',
    parameters: { type: 'object', properties: { deep: { type: 'boolean', description: '是否做深度探测' } }, additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('status', () => adobeStatus(!!(args && args.deep))),
  },
  {
    name: 'adobe_ae_script',
    description: '在 After Effects 中以无界面方式一次性执行任意 ExtendScript(JSX)。代码体作为函数体，用 return 返回结果（会被序列化回传）。适合批量合成/图层/属性/渲染队列等自动化。',
    parameters: { type: 'object', properties: { code: { type: 'string', description: 'ExtendScript 代码（函数体，最后 return 一个可序列化值）' }, timeoutMs: { type: 'number' }, quit: { type: 'boolean', description: '执行完是否退出 AE' } }, required: ['code'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('ae-script', () => aeRun(args || {})),
  },
  {
    name: 'adobe_ae_render',
    description: '用 aerender.exe 命令行渲染 After Effects 工程。可指定合成名/索引、输出路径、帧区间、帧步长、OM/RS 模板。',
    parameters: { type: 'object', properties: { project: { type: 'string' }, comp: { type: 'string' }, compIndex: { type: 'number' }, output: { type: 'string' }, startFrame: { type: 'number' }, endFrame: { type: 'number' }, frameStep: { type: 'number' }, omTemplate: { type: 'string' }, rsTemplate: { type: 'string' }, continueRender: { type: 'boolean' }, timeoutMs: { type: 'number' } }, required: ['project'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('ae-render', () => aeRender(args || {})),
  },
  {
    name: 'adobe_ae_qc',
    description: '渲染 → 抽帧 → 打分 → 归因 的闭环质检（P0-1）。两种用法：①给 project 现渲；②给 video 直接质检已有成片（不启动 AE）。用 ffmpeg 做图像级分析并返回结构化报告：黑帧、冻帧（带逐帧差分复核，能区分「真死帧」与「静态背景+局部小动作」这类 freezedetect 误报）、整体亮度、亮度跳变、饱和度、底部字幕带（亮度+边缘密度，粗代理非 OCR）、逐帧运动画像（motion：差分均值/最大/活跃帧比例）、可选 ROI 局部动作。自动从逐帧差分里检测运动峰（analysis.events：眨眼/口型这类动作的峰时刻与帧号），默认按峰自动抽帧标本（artifacts.samples 中 auto:true，含 pre/approach/peak/release/peak2/post）——不靠人猜时间点；也可传 samples 指定时间点带标签抽帧。issues 按 high/medium/low 分级，附联系表与等距抽样帧。报告含 source.sha256 + 字节数作为交付证据。',
    parameters: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '.aep 工程绝对路径（与 video 二选一；给了 video 就跳过渲染）' },
        video: { type: 'string', description: '已有成片绝对路径：直接质检，不启动 AE' },
        comp: { type: 'string', description: '合成名（与 compIndex 二选一）' },
        compIndex: { type: 'number', description: '合成索引（1 起）' },
        startFrame: { type: 'number', description: '起始帧' },
        endFrame: { type: 'number', description: '结束帧' },
        frameStep: { type: 'number', description: '帧步长' },
        omTemplate: { type: 'string', description: '输出模块模板名，默认「无损」' },
        roi: {
          type: 'object',
          description: '局部动作 ROI（归一化 0~1，左上角起点）：静态背景里只关心脸上那块动不动时用，例 {x:0.25,y:0.15,w:0.5,h:0.4}',
          properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
          required: ['x', 'y', 'w', 'h'],
        },
        samples: {
          type: 'array',
          description: '指定时间点抽帧（秒），可带标签，图上会打标。静态镜头的成败在中间帧（眨眼的半闭帧），等距抽样必错过。注意：时间点是猜的，60fps 下眨眼只隔几帧，猜不准会抽到同一状态的帧；优先用默认的 autoSamples 自动峰检测抽帧。',
          items: {
            anyOf: [
              { type: 'number' },
              { type: 'object', properties: { t: { type: 'number' }, label: { type: 'string' } }, required: ['t'] },
            ],
          },
        },
        autoSamples: { type: 'boolean', description: '按运动峰自动抽帧（默认 true）：从逐帧差分序列里检测峰（height=median+3*MAD、prominence、minGap=0.1s），每个事件自动取 pre/approach/peak/release/peak2/post 帧并打标，覆盖半闭这类过渡帧。传 false 关闭。' },
        timeoutMs: { type: 'number', description: '渲染超时毫秒（默认 3600000）' },
      },
      required: [],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('ae-qc', () => aeQc(args || {})),
  },
  {
    name: 'adobe_ae_action',
    description: `After Effects 高层动作（不用自己写 ExtendScript）。共 ${ACTIONS.length} 个动作：`
      + ACTIONS.map((a) => `${a.name}`).join(' / ')
      + '。每个动作都会以一个 undo group 执行，失败时尽力回滚；先用 dryRun=true 可校验参数而不启动 AE。'
      + ' 必填与目标规则：除 comp.create 外都要指定 comp（合成名或 id），并用 layers:[名字或index] 或 all:true 明确作用范围（无界面模式没有选中图层，不会替你猜）。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', enum: ACTIONS.map((a) => a.name), description: '动作名（用 steps 时可省略）' },
        params: { type: 'object', description: '动作参数对象；各动作可用字段见 adobe_ae_action 的说明或 listActions()', additionalProperties: true },
        steps: {
          type: 'array',
          description: '多动作串联：[{name, params}, ...]，一次 AE 启动内顺序执行（AE 每次调用都是空工程，分步调用状态不保留，所以链必须一次跑完）',
          items: {
            type: 'object',
            properties: { name: { type: 'string', enum: ACTIONS.map((a) => a.name) }, params: { type: 'object', additionalProperties: true } },
            required: ['name'],
            additionalProperties: false,
          },
        },
        stopOnError: { type: 'boolean', description: 'steps 模式下遇错是否停止后续（默认 true）' },
        project: { type: 'string', description: '要打开的 .aep 工程绝对路径；不传则用 AE 当前空工程（改动不会落盘）' },
        save: { type: 'boolean', description: 'true=改动保存回 project 路径（默认不保存，改动只在内存里）' },
        saveAs: { type: 'string', description: '另存为该路径（优先生效于 save）' },
        dryRun: { type: 'boolean', description: '只校验参数并返回将执行什么，不启动 AE' },
        timeoutMs: { type: 'number' },
        quit: { type: 'boolean', description: '执行完是否退出 AE' },
        noUndo: { type: 'boolean', description: '不包 undo group（默认包，失败尽力回滚）' },
        undoLabel: { type: 'string', description: '自定义撤销步骤名' },
      },
      required: [],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('ae-action', () => aeAction(args || {})),
  },
  {
    name: 'adobe_ae_inspect',
    description: '只读检查 After Effects 合成结构：返回合成尺寸/时长/帧率/标记、每层类型/出入点/源素材/文本内容/关键属性值/关键帧时间/（depth=3 时）效果与蒙版。改任何东西之前先用它确认现状。',
    parameters: {
      type: 'object',
      properties: {
        comp: { type: 'string', description: '合成名或 id；省略则用当前活动合成' },
        depth: { type: 'number', description: '1=层基本信息 2=+属性/文本(默认) 3=+效果/蒙版' },
        maxLayers: { type: 'number', description: '最多返回多少层，默认 60' },
        props: { type: 'array', items: { type: 'string' }, description: '要检查的属性名，默认 Position/Scale/Rotation/Opacity/Anchor Point' },
        keyframes: { type: 'boolean', description: '是否返回关键帧时间，默认 true' },
        timeoutMs: { type: 'number' },
      },
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('ae-inspect', () => aeInspect(args || {})),
  },
  {
    name: 'adobe_ps_script',
    description: '在 Photoshop 中通过 COM(DoJavaScript) 执行任意 ExtendScript(JSX)，返回最后一个表达式的结果。适合批量修图/图层/导出/动作。',
    parameters: { type: 'object', properties: { code: { type: 'string', description: 'ExtendScript 代码（函数体，最后 return 一个可序列化值）' }, timeoutMs: { type: 'number' }, quit: { type: 'boolean' } }, required: ['code'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('ps-script', () => psRun(args || {})),
  },
  {
    name: 'adobe_pr_script',
    description: '在 Premiere Pro 中通过 pymiere 执行 ExtendScript(JSX)。需要 pymiere 已安装并 PR 正在运行。',
    parameters: { type: 'object', properties: { code: { type: 'string' }, timeoutMs: { type: 'number' }, python: { type: 'string', description: 'python 解释器路径（默认 python）' } }, required: ['code'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('pr-script', () => prRun(args || {})),
  },
  {
    name: 'adobe_pr_action',
    description: `Premiere Pro 高层动作（不用自己写 ExtendScript，也不需要 pymiere 手写脚本）。共 ${PR_ACTIONS.length} 个动作：`
      + PR_ACTIONS.map((a) => `${a.name}`).join(' / ')
      + '。执行体跑在“已在运行的 Premiere”里（通过 pymiere），直接作用于当前打开的活动序列；'
      + '每步独立 try，版本敏感能力（转场/razor）会把成功与失败逐条如实回报，绝不整段抛出。'
      + '先用 dryRun=true 可校验参数而不启动 Premiere。注意：pr.project.info / pr.seq.info / pr.clip.inspect 是只读检视，改任何东西之前先跑它们确认现状；'
      + '片段层面的改法与 AE 图层对齐（不透明度/位置/缩放/旋转/锚点、任意参数打关键帧、加效果），改完都以回读值为准。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', enum: PR_ACTIONS.map((a) => a.name), description: '动作名（用 steps 时可省略）' },
        params: { type: 'object', description: '动作参数对象；各动作可用字段见 listPrActions()', additionalProperties: true },
        steps: {
          type: 'array',
          description: '多动作串联：[{name, params}, ...]，一次 Premiere 执行内顺序执行',
          items: {
            type: 'object',
            properties: { name: { type: 'string', enum: PR_ACTIONS.map((a) => a.name) }, params: { type: 'object', additionalProperties: true } },
            required: ['name'],
            additionalProperties: false,
          },
        },
        stopOnError: { type: 'boolean', description: 'steps 模式下遇错是否停止后续（默认 true）' },
        dryRun: { type: 'boolean', description: '只校验参数并返回将执行什么，不启动 Premiere' },
        timeoutMs: { type: 'number' },
        python: { type: 'string', description: 'python 解释器路径（默认 python）' },
      },
      required: [],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('pr-action', () => prAction(args || {})),
  },
  {
    name: 'adobe_ps_action',
    description: `Photoshop 高层动作（不用自己写 ExtendScript）。共 ${PS_ACTIONS.length} 个动作：`
      + PS_ACTIONS.map((a) => a.name).join(' / ')
      + '。执行体跑在「已在运行的 Photoshop」里（COM DoJavaScript），直接作用于当前活动文档；'
      + '每个动作都会回读自己实际改了什么（尺寸/图层/字节数/选区边界），失败条目逐条如实回报。'
      + '注意：改文档是破坏性的（缩放/裁剪/调色直接改像素），要保留原图请先 ps.export.psd 另存。'
      + '先用 dryRun=true 可校验参数而不启动 Photoshop；改任何东西之前先跑 ps.doc.info / ps.layer.list 看现状。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', enum: PS_ACTIONS.map((a) => a.name), description: '动作名（用 steps 时可省略）' },
        params: { type: 'object', description: '动作参数对象；各动作可用字段见 listPsActions()', additionalProperties: true },
        steps: {
          type: 'array',
          description: '多动作串联：[{name, params}, ...]，一次 Photoshop 执行内顺序执行',
          items: {
            type: 'object',
            properties: { name: { type: 'string', enum: PS_ACTIONS.map((a) => a.name) }, params: { type: 'object', additionalProperties: true } },
            required: ['name'],
            additionalProperties: false,
          },
        },
        stopOnError: { type: 'boolean', description: 'steps 模式下遇错是否停止后续（默认 true）' },
        dryRun: { type: 'boolean', description: '只校验参数并返回将执行什么，不启动 Photoshop' },
        timeoutMs: { type: 'number' },
        quit: { type: 'boolean', description: '执行完是否退出 Photoshop（默认不退出）' },
      },
      required: [],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('ps-action', () => psAction(args || {})),
  },
  {
    name: 'adobe_replicate',
    description: '复刻(replicate)引擎：把一条成片反向量化成「手法档案」，再 1:1 复刻其节奏并落成可复用模板。'
      + 'action=analyze（视频→档案：切点密度/镜长分布/频闪/卡点命中/色彩弧/逐镜时间线）、'
      + 'rebuild（档案+素材池→AE 构建 JSX+时间线计划）、save（档案→持久模板 state/replicate-templates/<id>/）、list（列模板）。'
      + 'analyze 依赖本机 ffmpeg/ffprobe 与 python；rebuild 生成的是可直接在 AE 里跑的独立构建脚本。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['analyze', 'rebuild', 'save', 'list'], description: '要执行的操作' },
        video: { type: 'string', description: 'analyze：要分析的成片绝对路径' },
        out: { type: 'string', description: 'analyze：档案 JSON 输出路径（省略写 tmp/）' },
        th: { type: 'number', description: 'analyze：切点检测阈值 0-1，默认 0.20（越大越少切点）' },
        label: { type: 'string', description: '档案标签/模板名（默认取文件名）' },
        profile: { type: 'object', description: 'rebuild/save：手法档案对象（与 profilePath 二选一）', additionalProperties: true },
        profilePath: { type: 'string', description: 'rebuild/save：档案 JSON 文件路径' },
        clipsDir: { type: 'string', description: 'rebuild：素材视频目录（按文件名排序循环铺镜）' },
        compName: { type: 'string', description: 'rebuild：目标合成名' },
        width: { type: 'number' }, height: { type: 'number' }, fps: { type: 'number' }, duration: { type: 'number' },
        texts: { type: 'array', items: { type: 'string' }, description: 'rebuild：底部「」字幕循环文本（省略则不加字幕）' },
        flashes: { type: 'boolean', description: 'rebuild：是否加白闪转场（默认 true，取档案 flash_times）' },
        grade: { type: 'boolean', description: 'rebuild：是否加 Vibrance 调色调整层（默认 true）' },
        vibrance: { type: 'number', description: 'rebuild：Vibrance 强度，默认 25' },
        outDir: { type: 'string', description: 'rebuild：产物目录（默认 tmp/）' },
        templateId: { type: 'string', description: 'save：模板 id（默认取 label+时间戳）' },
        copyJsx: { type: 'string', description: 'save：同时把某个 build.jsx 拷进模板目录' },
        python: { type: 'string', description: 'analyze：python 解释器路径（默认自动探测）' },
        timeoutMs: { type: 'number' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('replicate', () => replicateAction(args || {})),
  },
  {
    name: 'adobe_run',
    description: '统一入口：app=ae|ps|pr，在对应 Adobe 应用里执行 ExtendScript。等价于调用对应的 adobe_<app>_script。',
    parameters: { type: 'object', properties: { app: { type: 'string', enum: ['ae', 'ps', 'pr'] }, code: { type: 'string' }, timeoutMs: { type: 'number' }, quit: { type: 'boolean' } }, required: ['app', 'code'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('run', async () => {
      const app = args && args.app;
      if (app === 'ae') return aeRun(args);
      if (app === 'ps') return psRun(args);
      if (app === 'pr') return prRun(args);
      return { ok: false, error: `未知 app: ${app}（应为 ae|ps|pr）` };
    }),
  },
  {
    name: 'adobe_gpu',
    description: 'GPU/硬件加速层：探测本机显卡与 ffmpeg 的 NVENC 编码支持（action=status），或用 NVENC 硬件编码把 AE 无损 AVI 转成分发用 mp4（action=remux，支持 source 级 delogo 去水印与缩放）。无 NVENC 时自动回落 libx264/libx265。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'remux'], description: 'status=探测；remux=硬件转码' },
        input: { type: 'string', description: 'remux 输入文件（AE 无损 AVI / mp4）' },
        output: { type: 'string', description: 'remux 输出 mp4 路径' },
        encoder: { type: 'string', enum: ['h264', 'hevc', 'av1'], description: '目标编码器（默认 h264）' },
        quality: { type: 'number', description: 'CQ 质量（越小越好，默认 h264=19 / hevc=21）' },
        delogo: { type: 'object', description: '{x,y,w,h} 去水印矩形（源分辨率坐标）', additionalProperties: true },
        scale: { type: 'string', description: 'ffmpeg 缩放串，如 "1920:1080" 或 "iw*0.5:ih*0.5"' },
      },
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('gpu', async () => {
      const a = args || {};
      const act = a.action || 'status';
      if (act === 'status') return gpuStatus();
      if (act === 'remux') return hwRemux(a);
      return { ok: false, error: `未知 action: ${act}（应为 status|remux）` };
    }),
  },
  {
    name: 'adobe_interop',
    description: 'Adobe 跨程序联动（AE↔PR↔PS）。action=plan 返回能力矩阵；psd2ae=把 PSD 按「合成-裁剪图层」导入 AE（最可靠的非渲染联动）；ae2pr=把 AE 渲染的中间件 mp4 导入 PR 并建序列；pr2ae=把文件/序列导入 AE。Dynamic Link 无脚本接口，故以渲染中间件替代。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['plan', 'psd2ae', 'ae2pr', 'pr2ae'] },
        psdPath: { type: 'string', description: 'psd2ae 的 PSD 路径' },
        mediaPath: { type: 'string', description: 'ae2pr / pr2ae 的中间件或文件路径' },
        seqName: { type: 'string', description: 'ae2pr 生成的 PR 序列名' },
        project: { type: 'string', description: '目标 .aep 工程（psd2ae / pr2ae 时可选）' },
        save: { type: 'boolean', description: 'psd2ae / pr2ae 后是否保存工程' },
      },
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('interop', async () => {
      const a = args || {};
      const act = a.action || 'plan';
      if (act === 'plan') return interopPlan();
      if (act === 'psd2ae') {
        const isx = buildPsd2Ae(a.psdPath);
        if (!isx) return { ok: false, error: '需要 psdPath' };
        return aeRun({ code: isx, project: a.project, save: !!a.save });
      }
      if (act === 'ae2pr') {
        const isx = buildAe2Pr(a.mediaPath, { seqName: a.seqName });
        if (!isx) return { ok: false, error: '需要 mediaPath' };
        return prRun({ code: isx });
      }
      if (act === 'pr2ae') {
        const isx = buildPr2Ae(a.mediaPath);
        if (!isx) return { ok: false, error: '需要 mediaPath' };
        return aeRun({ code: isx, project: a.project, save: !!a.save });
      }
      return { ok: false, error: `未知 action: ${act}（应为 plan|psd2ae|ae2pr|pr2ae）` };
    }),
  },
  {
    name: 'adobe_genre',
    description: `类型片导演预设（AI 剪辑师分流派配方）。action=list 列可用流派；action=preset 给 genre+comp(+intensity 0-1) 返回多维度 recipe、可直接执行的 plan（steps 已过参数校验、作用 all:true，换成真实 comp 即可喂 adobe_ae_action）、需补参的 manual 步骤与验收 checks。流派：${listGenres().map((g) => g.id).join(' / ')}。`,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'preset'] },
        genre: { type: 'string', description: 'ad(广告创意) | red_promo(红色宣传) | tragedy(悲剧崩溃)' },
        comp: { type: 'string', description: '目标合成名（会填入 plan）' },
        intensity: { type: 'number', description: '强度 0-1（默认 0.7，缩放调色/运镜幅度）' },
      },
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('genre', async () => {
      const a = args || {};
      const act = a.action || 'list';
      if (act === 'list') return { ok: true, genres: listGenres() };
      return genrePreset(a);
    }),
  },
  {
    name: 'adobe_native',
    description:
      '原生素材审计与原生剪辑配方（纯 Node+ffprobe，不启动 Adobe）。Adobe 层吃两类素材：①一手原始素材（动画原片帧/漫画原页/游戏CV/影视源）；②经授权的他人剪辑成品（licensed/authorized_derivative）；未授权的二次加工成品仍判 suspect/rejected。'
      + `action=${NATIVE_ACTIONS.join('|')}。`
      + 'probe：单文件技术规格；scan：目录原始性+授权体检（汇总 raw/licensed/suspect/rejected）；'
      + 'verify：判定一个或多个文件是原生/已授权/可疑/已加工成品，输出可解释扣分项（水印/角标、烧伤字幕、多格拼接、静止系、冻帧、白边相框等）；'
      + 'plan：按 BPM 生成 beat 网格切点，可直接喂 pr.seq.autocut / pr.seq.place。'
      + '授权为显式声明维度（不从像素推断）：verify/scan 传 license=授权清单json 或 allowEdited=true 即判 licensed 并在 license:{authorized,matched,note} 留痕。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: NATIVE_ACTIONS, description: 'probe | scan | verify | plan' },
        target: { type: 'string', description: '单文件路径（probe/verify）或目录（scan 可用 target 代替 dir）' },
        paths: { type: 'array', items: { type: 'string' }, description: 'verify 的多个文件路径' },
        dir: { type: 'string', description: 'scan 的素材目录' },
        strict: { type: 'boolean', description: 'strict 档：raw>=92 / rejected<80（更严）' },
        recursive: { type: 'boolean', description: 'scan 是否递归子目录' },
        max: { type: 'number', description: 'scan 最多检查文件数（默认 200）' },
        license: { type: 'string', description: '授权清单 json 路径（verify/scan）：命中即判 licensed（支持 path 或 sha256 匹配）' },
        allowEdited: { type: 'boolean', description: 'verify/scan：全局声明该批为已授权成品，直接判 licensed' },
        authNote: { type: 'string', description: 'verify/scan：授权说明（写入 license.note 留痕）' },
        bpm: { type: 'number', description: 'plan：BPM' },
        offset: { type: 'number', description: 'plan：首拍偏移秒（默认 0）' },
        duration: { type: 'number', description: 'plan：总时长秒' },
        beatStep: { type: 'number', description: 'plan：几拍一刀（默认 2）' },
        sources: { type: 'array', items: { type: 'string' }, description: 'plan：源素材列表，按序轮转铺镜' },
      },
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('native', async () => nativeAction(args)),
  },
  {
    name: 'adobe_cep',
    description:
      '在 Adobe 里安装/管理扩展（CEP 面板插件，出现在 AE/PS/PR 的「窗口 > 扩展」菜单）。'
      + 'action=list：列出用户与系统 CEP 扩展（解析 CSXS/manifest.xml）；status：CEP 调试开关现状；'
      + 'debug：apply=true 打开 HKCU 下 CSXS.6-13 的 PlayerDebugMode（装未签名扩展必须）；'
      + 'scaffold：生成最小可用 CEP 面板骨架（manifest.xml + index.html + host.jsx）；'
      + 'install：把本地目录或 .zip 装进用户 CEP 扩展目录（校验 manifest、同名自动备份可回滚）；'
      + 'uninstall：移到 state/cep-backups（apply=true 才执行）；restore：从备份还原。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'status', 'debug', 'scaffold', 'install', 'uninstall', 'restore'], description: '操作类型' },
        source: { type: 'string', description: 'install：扩展目录或 .zip 路径' },
        id: { type: 'string', description: '扩展 id（bundleId，如 com.dsh.adobepanel）' },
        name: { type: 'string', description: 'scaffold：面板标题' },
        version: { type: 'string', description: 'scaffold：版本号' },
        menu: { type: 'string', description: 'scaffold：菜单名' },
        hosts: { type: 'array', items: { type: 'string' }, description: 'scaffold：宿主列表，如 ["AEFT","PHXS","PPRO"]' },
        size: { type: 'array', items: { type: 'number' }, description: 'scaffold：面板尺寸 [宽,高]' },
        outDir: { type: 'string', description: 'scaffold：输出目录（默认用户 CEP 扩展目录/id）' },
        backup: { type: 'string', description: 'restore：备份目录名或绝对路径' },
        apply: { type: 'boolean', description: 'debug/uninstall/install：false 时只预演' },
      },
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('cep', () => cepAction(args || {})),
  },
  {
    name: 'adobe_source',
    description:
      '素材价值认定与用法决策（不顺手拿个视频就剪）。action=guide：素材够格标准（gold/usable/weak/reject + 选段规则）；'
      + 'probe：单文件技术规格与初判；value：素材池扫描 + 价值分（画质/码率/分辨率，带理由与 verdict）；'
      + 'measure：BGM 能量峰与「高潮之后段」+ 台词轨区间（ffmpeg/ffprobe + Python numpy）；'
      + 'align：台词落点与 BGM 段的时间对齐，给入点建议（如片尾台词落在 BGM 能量峰之后）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: SOURCE_ACTIONS, description: '操作类型' },
        file: { type: 'string', description: 'probe/value/measure/align：单个文件路径' },
        dir: { type: 'string', description: 'value：扫描目录' },
        bgm: { type: 'string', description: 'measure/align：BGM 文件（音频或视频）' },
        line: { type: 'string', description: 'measure/align：台词轨（音频或字幕 srt）' },
        breathSec: { type: 'number', description: 'align：台词前留的呼吸秒数（默认 0.5）' },
        max: { type: 'number', description: 'value：最多扫描文件数（默认 80）' },
      },
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('source', () => sourceAction(args || {})),
  },
  {
    name: 'adobe_director',
    description:
      '像一个人在剪：剪辑构思与取舍（不机械铺素材）。action=brief：从一句想法展开剪辑构思（情绪弧起承转合 + 时长预算 + 必须找的镜头清单 + 音频方案 + 禁忌）；'
      + 'pick：对候选素材取舍（入选/备选/淘汰 + 每条理由 + 情绪弧缺口检查）；'
      + 'assemble：把选定镜头排成 EDL 时间线（每镜 in/out/作用/转场，有 BGM 时把高潮镜对齐能量峰之后、尾镜留白）；'
      + 'critique：像审片挑毛病（等长切片、尾镜不留白、素材重复、缺段、高潮早于能量峰、切点盖台词）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: DIRECTOR_ACTIONS, description: '操作类型' },
        idea: { type: 'string', description: 'brief：一句想法' },
        targetDuration: { type: 'number', description: 'brief：目标时长秒' },
        candidates: { type: 'array', items: { type: 'object' }, description: 'pick：候选 [{path,inSec,outSec,desc,tags,quality,watermark,burnedSubs}]' },
        needs: { type: 'array', items: { type: 'object' }, description: 'pick：需要的角色段 [{role,tags}]' },
        picks: { type: 'array', items: { type: 'object' }, description: 'assemble：选定的镜头 [{path,inSec,outSec,role,targetDur,desc}]' },
        bgm: { type: 'string', description: 'assemble：BGM 路径（可选，用来对齐能量峰）' },
        line: { type: 'string', description: 'assemble：台词轨（可选）' },
        peakOffsetSec: { type: 'number', description: 'assemble：高潮切点相对能量峰的后移（默认 0.15）' },
        targetDurationSec: { type: 'number', description: 'assemble：目标总时长秒（有 BGM 时默认取 BGM 时长）' },
        breathSec: { type: 'number', description: 'assemble/align：台词入点在高潮段起点后的呼吸秒（默认 0.5）' },
        shots: { type: 'array', items: { type: 'object' }, description: 'critique：镜头 [{source,durSec,role,timelineStart,index}]' },
        bgmPeakSec: { type: 'number', description: 'critique：能量峰秒' },
        lineStartSec: { type: 'number', description: 'critique：台词首现秒' },
      },
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('director', () => directorAction(args || {})),
  },
  {
    name: 'adobe_guide',
    description:
      'Adobe 能力全景与边界（agent 不读 README 也能掌握）。action=overview：本机 AE/PS/PR 安装版本 + 每个软件的角色与它能干什么 + 动作数量 + 推荐流水线 + 已知硬边界（每条带 verified 标记）；'
      + 'action=boundaries：只返回硬边界清单（做不成的事，别猜）；'
      + 'action=ensure：确保 Premiere 正在运行且 pymiere 桥就绪（PR 没运行时自动拉起并轮询到桥可用，这是 pr.* 动作能跑的前提）；'
      + 'action=index：只读检索索引（按 app/query/limit 查 AE/PR/PS 动作名、参数键、必需参数、硬边界与流派，不启动任何 Adobe 应用、不写盘）。'
      + 'detail:"full" 返回边界全文；app 可只看 ae/ps/pr 其中一个；actionsFor:["ae","ps","pr"] 顺带带回动作清单。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['overview', 'boundaries', 'ensure', 'index'], description: 'overview=能力全景（默认）；boundaries=只看硬边界；ensure=确保 PR 在运行且桥可用；index=只读检索索引' },
        detail: { type: 'string', enum: ['brief', 'full'], description: 'overview：brief（默认）或 full（边界带完整说明）' },
        app: { type: 'string', enum: ['ae', 'ps', 'pr'], description: '只看某个软件' },
        actionsFor: { type: 'array', items: { type: 'string' }, description: 'overview：顺带返回这些 app 的动作清单，如 ["ae","ps"]' },
        waitMs: { type: 'number', description: 'ensure：等桥就绪的最长毫秒（默认 180000）' },
        autoStart: { type: 'boolean', description: 'ensure：false=不自动拉起，只探测' },
        query: { type: 'string', description: 'index：按关键词过滤（动作名/说明/参数名/边界文本）' },
        limit: { type: 'number', description: 'index：最多返回多少条动作，默认 50，上限 200' },
      },
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args) => guarded('guide', async () => {
      const a = args || {};
      if (a.action === 'ensure') {
        return ensurePrRunning({ waitMs: a.waitMs, autoStart: a.autoStart });
      }
      return adobeGuideAction(a);
    }),
  },
];
