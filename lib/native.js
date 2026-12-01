/**
 * lib/native.js — 「原生素材剪辑」入口（纯 Node，不需要启动任何 Adobe 应用）
 *
 * 定位：Adobe 层（AE/PR/PS）吃两类素材——①一手原始素材（动画原片帧 / 漫画原页 /
 * 游戏 CV / 影视源）；②经授权的他人剪辑成品（licensed / authorized_derivative）。
 * 未授权的二次加工成品仍判 suspect/rejected。这里给这一层四个动作：
 *   probe  给单个文件出技术规格（ffprobe/Pillow）
 *   verify 判定一个或多个文件是「原生(raw) / 已授权(licensed) / 可疑(suspect) / 已加工(rejected)」，可解释、可回读
 *   scan   扫描素材池，出原始性+授权体检清单与汇总
 *   plan   生成「原生剪辑配方」——beat 网格→切点，可直接喂 pr.seq.autocut / pr.seq.place
 *
 * 授权是显式声明维度（不从像素推断）：verify/scan 传 license=<授权清单json> 或 allowEdited=true
 * 即把文件判为 licensed，并在结果 license:{authorized,matched,note} 留痕。
 *
 * 底层调用 tools/raw-audit/raw_audit.py（python + numpy + Pillow + ffprobe）。
 * 结果对象统一带 ok 字段；失败不抛，交给调用方按 ok 判断。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = path.resolve(__dirname, '..');
const PY_SCRIPT = path.join(PLUGIN_DIR, 'tools', 'raw-audit', 'raw_audit.py');

function findPython() {
  const cands = [
    process.env.PYTHON,
    'C:\\Users\\33848\\AppData\\Local\\Programs\\Python\\Python311\\python.exe',
    'python',
    'python3',
  ].filter(Boolean);
  for (const c of cands) {
    try {
      const r = spawnSync(c, ['--version'], { encoding: 'utf8', timeout: 15000 });
      if (r && r.status === 0) return { exe: c, version: (r.stdout || r.stderr || '').trim() };
    } catch { /* try next */ }
  }
  return null;
}

function runPy(args, timeoutMs = 120000) {
  if (!fs.existsSync(PY_SCRIPT)) {
    return { ok: false, error: 'raw_audit.py 不存在: ' + PY_SCRIPT };
  }
  const py = findPython();
  if (!py) return { ok: false, error: '未找到可用的 python（可设环境变量 PYTHON）' };
  const r = spawnSync(py.exe, [PY_SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (r.error) return { ok: false, error: String(r.error.message || r.error) };
  const out = (r.stdout || '').trim();
  if (!out) {
    return { ok: false, error: 'python 无输出', stderr: (r.stderr || '').slice(-400) };
  }
  // 取最后一行 JSON（脚本正常只打一行；防止意外混入警告）
  const lines = out.split(/\r?\n/).filter(Boolean);
  let parsed = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try { parsed = JSON.parse(lines[i]); break; } catch { /* keep trying */ }
  }
  if (parsed == null) {
    return { ok: false, error: 'python 输出无法解析为 JSON', raw: out.slice(-400) };
  }
  return parsed;
}

function _str(v) { return v == null ? '' : String(v); }

// 授权维度：把 license(清单路径) / allowEdited(true) / authNote(说明) 拼进 argv（verify、scan 共用）
function _pushAuthArgv(argv, a) {
  if (a.license) argv.push('--license', _str(a.license));
  if (a.allowEdited) argv.push('--allow-edited');
  if (a.authNote) argv.push('--auth-note', _str(a.authNote));
  return argv;
}

/**
 * nativeAction({ action, target, paths, dir, bpm, offset, duration, beatStep, sources, strict, recursive, max })
 */
export function nativeAction(args) {
  const a = args || {};
  const act = _str(a.action || 'probe').toLowerCase();
  if (!fs.existsSync(PY_SCRIPT)) {
    return { ok: false, error: '底层脚本缺失: ' + PY_SCRIPT };
  }
  if (act === 'probe') {
    const target = _str(a.target || (Array.isArray(a.paths) ? a.paths[0] : a.paths));
    if (!target) return { ok: false, error: 'probe 需要 target(文件路径)' };
    return runPy(['probe', target]);
  }
  if (act === 'verify') {
    let files = [];
    if (Array.isArray(a.paths)) files = a.paths.map(_str).filter(Boolean);
    else if (typeof a.paths === 'string') files = [a.paths];
    if (a.target) files.push(_str(a.target));
    files = files.filter(Boolean);
    if (!files.length) return { ok: false, error: 'verify 需要 target 或 paths（至少一个文件）' };
    const argv = ['verify', ...files];
    if (a.strict) argv.push('--strict');
    _pushAuthArgv(argv, a);
    return runPy(argv);
  }
  if (act === 'scan') {
    const dir = _str(a.dir || a.target);
    if (!dir) return { ok: false, error: 'scan 需要 dir(目录)' };
    const argv = ['scan', dir];
    if (a.strict) argv.push('--strict');
    if (a.recursive) argv.push('--recursive');
    if (a.max != null) argv.push('--max', _str(a.max));
    _pushAuthArgv(argv, a);
    return runPy(argv, 300000);
  }
  if (act === 'plan') {
    if (a.bpm == null || a.duration == null) {
      return { ok: false, error: 'plan 需要 bpm 与 duration' };
    }
    const argv = ['plan', '--bpm', _str(a.bpm), '--duration', _str(a.duration)];
    if (a.offset != null) argv.push('--offset', _str(a.offset));
    if (a.beatStep != null) argv.push('--beat-step', _str(a.beatStep));
    if (a.sources) {
      const s = Array.isArray(a.sources) ? a.sources.join(',') : _str(a.sources);
      argv.push('--sources', s);
    }
    return runPy(argv);
  }
  return { ok: false, error: `未知 action: ${act}（应为 probe|scan|verify|plan）` };
}

export function nativeHelp() {
  return [
    'adobe_native —— 原生素材审计与原生剪辑配方（不启动 Adobe）',
    '  action=probe  target=<文件>                       单文件技术规格',
    '  action=verify target=<文件> | paths=[...] [strict] 判定 raw/licensed/suspect/rejected，可解释',
    '  action=scan   dir=<目录> [strict] [recursive] [max] 素材池原始性+授权体检',
    '  action=plan   bpm=<BPM> duration=<秒> [offset] [beatStep] [sources=a,b]  原生剪辑切点配方',
    '授权（显式声明，不从像素推断）：verify/scan 加 license=<授权清单json> 或 allowEdited=true；authNote="说明"',
    '  授权清单 json 支持 {"note":"...","files":[{"path":"...","note":"..."}|{"sha256":"...","note":"..."}]} 或 [{path|sha256,...}]',
    '判级：score=100-Σpenalty；>=85 raw / >=60 suspect / <60 rejected（strict 档 92/80）；授权命中→licensed',
  ].join('\n');
}

export const NATIVE_ACTIONS = ['probe', 'scan', 'verify', 'plan'];
