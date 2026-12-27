// lib/replicate.js —— 复刻(replicate)引擎：把一条成片反向量化成「手法档案」，再 1:1 复刻节奏、并落成可复用模板。
// 三个动作：
//   analyze  视频 → 手法档案(rhythm/audio/color/beatAlign/technique/shotPlan)
//   rebuild  档案 + 素材池 → AE 构建脚本(build.jsx) + 时间线计划(plan.json)
//   save     档案(+构建脚本) → 持久模板 state/replicate-templates/<id>/
// 纯 Node，无第三方依赖；ffmpeg/ffprobe/python 走环境变量或已知兜底路径。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PLUGIN_DIR = path.dirname(HERE);
export const SCRIPTS_DIR = path.join(PLUGIN_DIR, 'scripts');
export const STATE_DIR = path.join(PLUGIN_DIR, 'state');
export const TEMPLATES_DIR = path.join(STATE_DIR, 'replicate-templates');
export const TMP_DIR = path.join(PLUGIN_DIR, 'tmp');
const ANALYZER = path.join(SCRIPTS_DIR, 'replicate-analyze.py');

const VIDEO_EXT = ['.mp4', '.mov', '.m4v', '.mkv', '.avi', '.webm', '.mxf', '.wmv'];

function ensureDir(d) { try { fs.mkdirSync(d, { recursive: true }); } catch { /* ignore */ } }
function fileExists(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }
function dirExists(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// ---- 工具链定位（环境变量优先，其次已知安装路径，最后 PATH）
export function resolveTool(kind) {
  const envKey = kind === 'ffmpeg' ? 'FFMPEG_BIN' : kind === 'ffprobe' ? 'FFPROBE_BIN' : 'PYTHON_BIN';
  if (process.env[envKey] && fileExists(process.env[envKey])) return process.env[envKey];
  const candidates = kind === 'python'
    ? [
        'C:\\Users\\33848\\AppData\\Local\\Programs\\Python\\Python311\\python.exe',
        'C:\\Users\\33848\\AppData\\Local\\Programs\\Python\\Python312\\python.exe',
        'python3', 'python',
      ]
    : [
        `C:\\Tools\\ffmpeg\\bin\\${kind}.exe`,
        `${kind}`, 
      ];
  for (const c of candidates) {
    if (c.includes('\\') || c.includes('/')) { if (fileExists(c)) return c; }
    else return c; // PATH 兜底，交给系统解析
  }
  return kind;
}

function run(exe, args, { timeoutMs = 300000, env, cwd } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(exe, args, { cwd, env: env ? { ...process.env, ...env } : process.env, windowsHide: true });
    } catch (e) {
      return resolve({ code: -1, stdout: '', stderr: String(e && e.message || e), timedOut: false });
    }
    let out = '', err = '', done = false, timedOut = false;
    const to = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch { /* ignore */ } }, timeoutMs);
    child.stdout.on('data', (b) => { out += b.toString('utf8'); });
    child.stderr.on('data', (b) => { err += b.toString('utf8'); });
    child.on('error', (e) => { if (done) return; done = true; clearTimeout(to); resolve({ code: -1, stdout: out, stderr: String(e && e.message || e), timedOut }); });
    child.on('close', (code) => { if (done) return; done = true; clearTimeout(to); resolve({ code, stdout: out, stderr: err, timedOut }); });
  });
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

// ---------------------------------------------------------------- analyze
export async function replicateAnalyze(opts = {}) {
  const video = String(opts.video || '').trim();
  if (!video) return { ok: false, error: '缺少 video（要分析的成片绝对路径）' };
  if (!fileExists(video)) return { ok: false, error: `视频不存在: ${video}` };
  if (!fileExists(ANALYZER)) return { ok: false, error: `缺少分析器: ${ANALYZER}` };
  ensureDir(TMP_DIR);
  const th = Number(opts.th) > 0 ? Number(opts.th) : 0.20;
  const outPath = opts.out && String(opts.out).trim()
    ? path.resolve(String(opts.out))
    : path.join(TMP_DIR, `replicate-${stamp()}.json`);
  ensureDir(path.dirname(outPath));
  const py = opts.python || resolveTool('python');
  const env = { FFMPEG_BIN: resolveTool('ffmpeg'), FFPROBE_BIN: resolveTool('ffprobe') };
  const args = [ANALYZER, '--video', video, '--out', outPath, '--th', String(th)];
  if (opts.label) args.push('--label', String(opts.label));
  const r = await run(py, args, { timeoutMs: Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 600000, env });
  const profile = readJson(outPath);
  if (!profile || profile.ERROR) {
    return { ok: false, error: `分析失败（退出码 ${r.code}）: ${(r.stderr || r.stdout || '').slice(-900)}`, out: outPath };
  }
  return {
    ok: true, mode: 'analyze', out: outPath,
    summary: {
      label: profile.label, dur: profile.media.duration, res: `${profile.media.width}x${profile.media.height}`,
      fps: profile.media.fps, n_cuts: profile.cuts.count,
      cpm20: profile.rhythm.cpm['0.20'], bpm: (profile.audio || {}).bpm,
      pace: profile.technique.paceLabel, style: profile.technique.editStyle,
      beatHit: (profile.beatAlign || {}).hitRatio,
    },
    profile,
  };
}

// ---------------------------------------------------------------- clip pool
function listClips(dir) {
  if (!dir || !dirExists(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fileExists(full) && VIDEO_EXT.includes(path.extname(name).toLowerCase())) out.push(full);
  }
  out.sort((a, b) => a.localeCompare(b));
  return out;
}

// ---------------------------------------------------------------- build JSX
function _pstr(s) { return JSON.stringify(String(s)); }

// 生成一个 ES3 安全、可被 AE 直接运行的构建脚本。
function buildJsx({ compName, width, height, fps, duration, plan, clips, opts }) {
  const L = [];
  L.push('// Auto-generated by dsh-adobe-plugin replicate rebuild');
  L.push('var __rep_log = [];');
  L.push(`var __COMP = ${_pstr(compName)};`);
  L.push(`var __W = ${width}, __H = ${height}, __FPS = ${fps}, __DUR = ${duration};`);
  L.push(`var __CLIPS = ${JSON.stringify(clips)};`);
  L.push(`var __PLAN = ${JSON.stringify(plan)};`);
  L.push(`var __OPTS = ${JSON.stringify(opts)};`);
  L.push(`
function __mkComp() {
  var c = null;
  for (var i = 1; i <= app.project.numItems; i++) {
    var it = app.project.item(i);
    if (it instanceof CompItem && it.name === __COMP) { c = it; break; }
  }
  if (!c) c = app.project.items.addComp(__COMP, __W, __H, 1.0, __DUR, __FPS);
  return c;
}
function __importClip(file) {
  var io = new ImportOptions(new File(file));
  var it = null;
  try { it = app.project.importFile(io); } catch (e) { return null; }
  return it;
}
var comp = __mkComp();
var items = [];
for (var ci = 0; ci < __CLIPS.length; ci++) {
  var it = __importClip(__CLIPS[ci]);
  if (it) items.push(it);
}
if (items.length === 0) { __rep_log.push('NO_CLIPS'); }
// 按镜头计划铺时间线：每镜 start/dur，源内取点错开
for (var s = 0; s < __PLAN.length; s++) {
  var sh = __PLAN[s];
  if (!items.length) break;
  var item = items[s % items.length];
  var srcDur = item.duration;
  var dur = sh.dur;
  if (dur > srcDur) dur = srcDur;
  var srcOff = 0;
  if (srcDur > dur) {
    var rng = srcDur - dur;
    srcOff = (sh.index * 0.7) % rng;
    if (srcOff < 0) srcOff = 0;
  }
  var lay = comp.layers.add(item);
  lay.name = 'shot_' + (sh.index + 1);
  lay.startTime = sh.start - srcOff;
  lay.inPoint = sh.start;
  lay.outPoint = sh.start + dur;
  __rep_log.push('shot ' + (sh.index + 1) + ' @' + Math.round(sh.start * 1000) / 1000 + ' dur ' + Math.round(dur * 1000) / 1000);
}
// 白闪转场：每个闪光点一帧白场，叠在最上层
if (__OPTS.flashes && __OPTS.flashTimes && __OPTS.flashTimes.length) {
  for (var f = 0; f < __OPTS.flashTimes.length; f++) {
    var ft = __OPTS.flashTimes[f];
    var fl = comp.layers.addSolid([1, 1, 1], 'flash_' + (f + 1), __W, __H, 1.0);
    fl.startTime = 0; fl.inPoint = ft; fl.outPoint = ft + 0.034;
    fl.moveToBeginning();
  }
  __rep_log.push('flashes ' + __OPTS.flashTimes.length);
}
// 底部「」字幕：按镜头边界循环文本
if (__OPTS.texts && __OPTS.texts.length) {
  for (var t = 0; t < __PLAN.length; t++) {
    var tx = __PLAN[t];
    var s0 = tx.start, e0 = tx.end;
    var txt = __OPTS.texts[t % __OPTS.texts.length];
    var tl = comp.layers.addText('「' + txt + '」');
    var doc = tl.property('ADBE Text Properties').property('ADBE Text Document').value;
    doc.font = 'MicrosoftYaHei';
    doc.fontSize = Math.max(24, Math.round(__H * 0.045));
    doc.applyFill = true;
    doc.fillColor = [1, 1, 1];
    doc.applyStroke = true;
    doc.strokeColor = [0, 0, 0];
    doc.strokeWidth = 3;
    doc.strokeOverFill = true;
    doc.justify = ParagraphJustification.CENTER_JUSTIFY;
    tl.property('ADBE Text Properties').property('ADBE Text Document').setValue(doc);
    tl.startTime = 0; tl.inPoint = s0; tl.outPoint = e0;
    var ap = tl.property('ADBE Transform Group').property('ADBE Anchor Point');
    ap.setValue([__W / 2, __H * 0.86]);
    tl.property('ADBE Transform Group').property('ADBE Position').setValue([__W / 2, __H * 0.86]);
  }
  __rep_log.push('captions ' + __PLAN.length);
}
// 调色：一个调整层加 Vibrance（规范化饱和度路线）
if (__OPTS.grade) {
  var adj = comp.layers.addSolid([0.5, 0.5, 0.5], 'grade', __W, __H, 1.0);
  adj.adjustmentLayer = true;
  adj.startTime = 0; adj.inPoint = 0; adj.outPoint = comp.duration;
  try {
    var fx = adj.property('ADBE Effect Parade').addProperty('ADBE Vibrance');
    if (fx) { try { fx.property(2).setValue(__OPTS.vibrance || 25); } catch (e1) {} }
    __rep_log.push('grade vibrance');
  } catch (e2) { __rep_log.push('grade fail'); }
}
__rep_log.push('DONE shots=' + __PLAN.length + ' comps=' + app.project.numItems);
__rep_log.join('\\n');
`);
  return L.join('\n');
}

// ---------------------------------------------------------------- rebuild
export async function replicateRebuild(opts = {}) {
  const profile = opts.profile && typeof opts.profile === 'object' ? opts.profile : (opts.profilePath ? readJson(String(opts.profilePath)) : null);
  if (!profile) return { ok: false, error: '缺少 profile（手法档案对象）或 profilePath' };
  if (!profile.shotPlan || !profile.shotPlan.length) return { ok: false, error: 'profile 缺少 shotPlan，请先用 analyze 生成' };

  const clipsDir = opts.clipsDir ? path.resolve(String(opts.clipsDir)) : null;
  const clips = listClips(clipsDir);
  if (clipsDir && clips.length === 0) return { ok: false, error: `素材目录里没有可用视频: ${clipsDir}` };

  const compName = String(opts.compName || `复刻_${(profile.label || 'clip').replace(/\.[^.]+$/, '')}_${stamp()}`);
  const width = Number(opts.width) > 0 ? Number(opts.width) : (profile.media && profile.media.width) || 1920;
  const height = Number(opts.height) > 0 ? Number(opts.height) : (profile.media && profile.media.height) || 1080;
  // 默认规格 1920x1080 / 60fps（老爹 2026-12-27 定）；profile 自带帧率时优先用 profile 的
  const fps = Number(opts.fps) > 0 ? Number(opts.fps) : (profile.media && profile.media.fps) || 60;
  const duration = Number(opts.duration) > 0 ? Number(opts.duration) : (profile.media && profile.media.duration) || 30;

  const plan = profile.shotPlan.map((s) => ({ index: s.index, start: s.start, end: s.end, dur: s.dur }));
  const flashTimes = (opts.flashes === false || !profile.color) ? [] : (profile.color.flash_times || []).slice(0, 60);
  const jopts = {
    flashes: opts.flashes !== false,
    flashTimes,
    texts: Array.isArray(opts.texts) ? opts.texts : [],
    grade: opts.grade !== false,
    vibrance: Number(opts.vibrance) > 0 ? Number(opts.vibrance) : 25,
  };

  const jsx = buildJsx({ compName, width, height, fps, duration, plan, clips: clips.length ? clips : [path.join(clipsDir || '<CLIP_DIR>', '<clip>.mp4')], opts: jopts });

  const outDir = opts.outDir ? path.resolve(String(opts.outDir)) : TMP_DIR;
  ensureDir(outDir);
  const base = `replicate_build_${stamp()}`;
  const jsxPath = path.join(outDir, `${base}.jsx`);
  const planPath = path.join(outDir, `${base}.plan.json`);
  fs.writeFileSync(jsxPath, jsx, 'utf8');
  const shotPlanFull = { compName, width, height, fps, duration, clips, opts: jopts, plan };
  fs.writeFileSync(planPath, JSON.stringify(shotPlanFull, null, 1), 'utf8');

  return {
    ok: true, mode: 'rebuild',
    compName, width, height, fps, duration,
    shots: plan.length, clips: clips.length,
    jsx: jsxPath, plan: planPath,
    hint: clips.length
      ? '用 adobe_run/app=ae 运行该 jsx，或在本机 in-place 运行：AfterFX.exe -r <jsx>（先打开目标工程）'
      : '素材目录为空：jsx 里用占位路径，填入实际素材后再跑',
  };
}

// ---------------------------------------------------------------- save / list
export async function replicateSave(opts = {}) {
  const profile = opts.profile && typeof opts.profile === 'object' ? opts.profile : (opts.profilePath ? readJson(String(opts.profilePath)) : null);
  if (!profile) return { ok: false, error: '缺少 profile 或 profilePath' };
  const base = (opts.templateId || profile.label || 'template').replace(/\.[^.]+$/, '');
  const id = String(base).replace(/[^\w\u4e00-\u9fa5.-]+/g, '_').slice(0, 60) + '_' + stamp();
  const dir = path.join(TEMPLATES_DIR, id);
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(profile, null, 1), 'utf8');

  const t = profile.technique || {};
  const r = profile.rhythm || {};
  const readme = [
    `# 复刻模板 ${id}`,
    '',
    `- 来源: ${profile.label || ''}  ${profile.source || ''}`,
    `- 时长 ${(profile.media || {}).duration}s 分辨率 ${(profile.media || {}).width}x${(profile.media || {}).height} @${(profile.media || {}).fps}fps`,
    `- 节奏: cpm@0.2=${(r.cpm || {})['0.20']}  切点 ${r.n_cuts}  中位镜长 ${(r.intervals || {}).median}s  频闪占比 ${((r.strobe || {}).ratio || 0) * 100}%`,
    `- 音频: BPM ${(profile.audio || {}).bpm}  卡点命中率 ${((profile.beatAlign || {}).hitRatio || 0) * 100}%`,
    `- 手法: ${t.paceLabel || ''}  ${(t.editStyle || []).join(' / ')}  情绪弧 ${t.energyShape || ''}  色彩 ${t.colorMood || ''}`,
    '',
    `用 replicate rebuild --profilePath <此目录>/profile.json --clipsDir <素材目录> 生成 1:1 节奏的 AE 构建脚本。`,
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'README.md'), readme, 'utf8');

  if (opts.copyJsx && fileExists(String(opts.copyJsx))) {
    try { fs.copyFileSync(String(opts.copyJsx), path.join(dir, 'build.jsx')); } catch { /* ignore */ }
  }
  return { ok: true, mode: 'save', templateId: id, dir, files: fs.readdirSync(dir) };
}

export function replicateList() {
  ensureDir(TEMPLATES_DIR);
  const out = [];
  for (const name of fs.readdirSync(TEMPLATES_DIR)) {
    const dir = path.join(TEMPLATES_DIR, name);
    if (!dirExists(dir)) continue;
    const prof = readJson(path.join(dir, 'profile.json'));
    out.push({
      templateId: name,
      label: prof ? prof.label : null,
      dur: prof ? (prof.media || {}).duration : null,
      pace: prof ? (prof.technique || {}).paceLabel : null,
      cpm20: prof ? ((prof.rhythm || {}).cpm || {})['0.20'] : null,
      files: fs.readdirSync(dir),
    });
  }
  out.sort((a, b) => String(b.templateId).localeCompare(String(a.templateId)));
  return out;
}

// ---------------------------------------------------------------- unified entry
export async function replicateAction(opts = {}) {
  const action = String(opts.action || '').trim().toLowerCase();
  if (action === 'analyze') return replicateAnalyze(opts);
  if (action === 'rebuild') return replicateRebuild(opts);
  if (action === 'save') return replicateSave(opts);
  if (action === 'list') return { ok: true, mode: 'list', templates: replicateList() };
  return { ok: false, error: `未知 action: ${action || '(空)'}，应为 analyze | rebuild | save | list` };
}
