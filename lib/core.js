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
 *   - toolDefinitions 6 个工具定义（宿主静态注册）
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
function __esc(s){ s = String(s); var o=''; for (var i=0;i<s.length;i++){ var c=s.charAt(i); var code=s.charCodeAt(i);
  if (c==='\\') o+='\\\\'; else if (c==='"') o+='\\"'; else if (c==='\n') o+='\\n'; else if (c==='\r') o+='\\r'; else if (c==='\t') o+='\\t';
  else if (code<32) o+='\\u'+('0000'+code.toString(16)).slice(-4); else o+=c; } return '"'+o+'"'; }
function __json(v){ if (v===null||v===undefined) return 'null'; var t=typeof v;
  if (t==='number') return isFinite(v)?String(v):'null'; if (t==='boolean') return v?'true':'false';
  if (t==='string') return __esc(v);
  if (v instanceof Array){ var a=[]; for (var i=0;i<v.length;i++) a.push(__json(v[i])); return '['+a.join(',')+']'; }
  if (t==='object'){ var p=[]; for (var k in v){ if (v.hasOwnProperty(k)) p.push(__esc(k)+':'+__json(v[k])); } return '{'+p.join(',')+'}'; }
  return __esc(String(v)); }
`;

function fwd(p) { return String(p).replace(/\\/g, '/'); }

// AE / PR 共用：执行用户代码，把结果写进文件（File 对象，ES3 安全），可选 app.quit()
function buildFileWrapper(userCode, resultFile, quit) {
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
  try {
    var __f = new File(${JSON.stringify(fwd(resultFile))});
    __f.encoding = 'UTF-8';
    if (__f.open('w')) { __f.write(__json(__out)); __f.close(); }
  } catch (e2) {}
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
  const jsxPath = tmpFile('jsx');
  const outPath = tmpFile('json');
  const wrapper = buildFileWrapper(code, outPath, quit);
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

// ---------------------------------------------------------------- PR (pymiere via python runner)
export async function prRun(opts = {}) {
  const cfg = readConfig();
  const apps = detectApps(cfg);
  const code = String(opts.code || '').trim();
  if (!code) return { ok: false, error: '缺少 code' };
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
];
