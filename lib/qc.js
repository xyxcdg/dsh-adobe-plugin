/**
 * lib/qc.js — adobe_ae_qc：渲染 → 抽帧 → 打分 → 归因 的闭环保真层（P0-1）
 *
 * 设计要点（与插件其余部分一致的零依赖 ESM）：
 *   - 不 import ./core.js（避免循环依赖），只 import ./gpu.js 的 findFfmpeg。
 *   - 由 core.js 调用 aeQcRun(opts, deps)，deps 提供 aerender / aeVersion /
 *     runProcess / tmpDir / log / fileExists 等宿主侧能力。
 *   - 两段式：
 *       Stage 1  aerender.exe 渲染成无损 AVI（成功判据 = 文件存在且字节 > 0，
 *                不依赖返回码 —— 本机 aerender 常以非零码退出但产物完整）。
 *       Stage 2  ffmpeg 做图像级分析：
 *                (a) blackdetect + freezedetect + signalstats → 黑帧/冻帧/亮度
 *                (b) 联系表 contact sheet（抽样 24 帧拼 6x4）
 *                (c) 底部字幕带（crop 下 12%）亮度 + 边缘密度（文字可读性粗代理）
 *                (d) 底部字幕带 edgedetect 边缘密度（字幕是否可见的粗代理）
 *                (e) 运动画像 tblend=difference → 逐帧差异亮度（哪一段真的没动作）
 *                (e2) 可选 ROI 局部动作（crop + tblend）→ 静态背景里那块小区域动没动
 *                (f) 指定时间点带标签抽帧（judge 中间帧用，如眨眼的半闭帧）
 *
 * 两个关键判据（来自「静态背景 + 局部小动作」镜头的实战教训）：
 *   1) freezedetect 判的是「整帧不变」。眨眼/口型/眼神这类镜头整段都会被判冻帧，
 *      于是 QC 把好片判成「需返工」。真正的信息是逐帧差异（tblend），不是二值冻结。
 *   2) 交付要能验：渲染产物必须带 sha256 + 字节数，否则「我交付了」只是声称。
 *
 * 输入两种：opts.project（现渲）或 opts.video（直接质检已有成片，不启动 AE）。
 *
 * 输出结构化报告，issues 分 high / medium / low 三档，low 档明确标注
 * 「粗略代理，非 OCR」。所有失败都返回 {ok:false,error}，绝不抛到宿主。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { findFfmpeg } from './gpu.js';

// ---------------------------------------------------------------- 进程执行
function runProc(exe, args, { timeoutMs = 600000, cwd = process.cwd() } = {}) {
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
        env: { ...process.env },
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

function ffprobeOf(ffmpegPath) {
  const dir = path.dirname(ffmpegPath);
  const cand = path.join(dir, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
  if (fs.existsSync(cand)) return cand;
  return process.platform === 'win32' ? 'ffprobe' : 'ffprobe';
}

function fileSize(p) { try { return fs.statSync(p).size; } catch { return -1; } }

// drawtext 需要字体文件；找不到就退成无标注抽帧（宁可少一行字，也不能抽不出帧）
const FONT_CANDIDATES = [
  'C:/Windows/Fonts/msyh.ttc',
  'C:/Windows/Fonts/simhei.ttf',
  'C:/Windows/Fonts/arial.ttf',
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
];

// 交付证据：没有 sha256 的「我渲染好了」只是声称。分块读，避免把 GB 级无损 AVI 全塞进内存。
function sha256Of(p) {
  return new Promise((resolve) => {
    try {
      const h = crypto.createHash('sha256');
      const s = fs.createReadStream(p);
      s.on('data', (d) => h.update(d));
      s.on('end', () => resolve(h.digest('hex')));
      s.on('error', () => resolve(null));
    } catch { resolve(null); }
  });
}

// ---------------------------------------------------------------- 数值工具
function num(v, d = null) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  return sorted[base];
}
function round1(v) { return v == null ? null : Math.round(v * 10) / 10; }
function round2(v) { return v == null ? null : Math.round(v * 100) / 100; }
function round3(v) { return v == null ? null : Math.round(v * 1000) / 1000; }
function round4(v) { return v == null ? null : Math.round(v * 10000) / 10000; }
function mean(arr) { return arr && arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null; }

// 运动峰检测（参考 scipy.signal.find_peaks 的四件套：height / prominence / distance + 中位数-MAD 抗噪基线）：
//   - height：高于基线（median + 3*MAD）且不低于 ACTIVE_TH，噪声毛刺进不来；
//   - prominence：向左右扩张到被更高点挡住为止，取两侧谷底，峰-较高谷底 为突出度，
//     平台上的小鼓包（如眨眼闭合平台里的抖动）会被过滤；
//   - distance：按峰高贪心保留，最小间距内只留一个；
//   - 时间对齐：tblend 第 i 个差分帧 pts=(i+1)/fps，对应「第 i+1 帧刚发生变化」，
//     所以峰时刻取 (i+1)/fps、峰帧取 frame=i+1，而不是旧代码里笼统的 i/fps。
function detectPeaks(series, fps, { height = 0.8, minProminence = 0, minGapFrames = 6 } = {}) {
  const n = series.length;
  const cands = [];
  for (let i = 1; i < n - 1; i++) {
    const v = series[i];
    if (!(v >= series[i - 1] && v > series[i + 1])) continue; // 局部极大；> 右邻避免平台重复计数
    if (v < height) continue;
    let lmin = v;
    for (let j = i - 1; j >= 0 && series[j] <= v; j--) lmin = Math.min(lmin, series[j]);
    let rmin = v;
    for (let j = i + 1; j < n && series[j] <= v; j++) rmin = Math.min(rmin, series[j]);
    const prom = v - Math.max(lmin, rmin);
    if (prom < minProminence) continue;
    cands.push({ i, frame: i + 1, t: round3((i + 1) / fps), value: round2(v), prominence: round2(prom) });
  }
  const kept = [];
  for (const c of cands.slice().sort((a, b) => b.value - a.value)) {
    if (kept.every((k) => Math.abs(k.i - c.i) >= minGapFrames)) kept.push(c);
  }
  kept.sort((a, b) => a.i - b.i);
  return kept;
}

// 把相邻的峰并成一个「事件」（例如眨眼 = 闭合峰 + 睁眼峰，两者相距约 0.15–0.2s）。
// 每个事件给出 4–6 个自动抽帧点：pre（动作前）→ approach（接近峰）→ peak（峰）→ release → peak2 → post。
function clusterPeaks(peaks, fps, totalFrames, { gapSec = 0.5 } = {}) {
  const groups = [];
  for (const p of peaks) {
    const last = groups[groups.length - 1];
    if (last && (p.i - last[last.length - 1].i) / fps <= gapSec) last.push(p);
    else groups.push([p]);
  }
  return groups.map((g, gi) => {
    const fp = g[0].frame;
    const lp = g[g.length - 1].frame;
    const picks = [];
    const add = (frame, role) => {
      if (!(frame >= 0 && (totalFrames == null || frame < totalFrames))) return;
      if (picks.some((x) => x.frame === frame)) return;
      picks.push({ frame, t: round3(frame / fps), role });
    };
    add(fp - 3, 'pre');
    add(fp - 1, 'approach');
    add(fp, 'peak');
    if (lp !== fp) { add(lp - 2, 'release'); add(lp, 'peak2'); add(lp + 2, 'post'); }
    else add(fp + 2, 'post');
    picks.sort((a, b) => a.frame - b.frame);
    return {
      id: gi + 1,
      t0: round3(fp / fps),
      t1: round3(lp / fps),
      max: round2(Math.max(...g.map((p) => p.value))),
      peaks: g,
      picks,
    };
  });
}
// drawtext 的 text= 里 \ : ' 三个字符必须转义，否则整条滤镜链被切断
function escapeDrawText(s) { return String(s).replace(/[\\':]/g, (m) => '\\' + m); }

// ---------------------------------------------------------------- 解析
function parseProbe(json) {
  const out = { fps: null, duration: null, frames: null, width: null, height: null };
  try {
    const j = JSON.parse(json);
    const st = (j.streams && j.streams[0]) || {};
    if (st.r_frame_rate) {
      const parts = String(st.r_frame_rate).split('/');
      const a = Number(parts[0]); const b = Number(parts[1] || 1);
      if (b) out.fps = a / b;
    }
    out.duration = num(st.duration) != null ? num(st.duration) : num(j.format && j.format.duration);
    out.frames = num(st.nb_frames);
    out.width = num(st.width);
    out.height = num(st.height);
  } catch { /* ignore */ }
  return out;
}

function parseBlackFreeze(stderr) {
  const black = [];
  const frozen = [];
  // blackdetect 输出在 stderr: [blackdetect @ ...] black_start:1.2 black_end:2.3 black_duration:1.1
  const reBlack = /black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)(?:\s+black_duration:\s*([\d.]+))?/g;
  let m;
  while ((m = reBlack.exec(stderr)) !== null) {
    const s = num(m[1]); const e = num(m[2]); const d = num(m[3], e != null && s != null ? e - s : null);
    black.push({ start: s, end: e, duration: d });
  }
  // freezedetect: lavfi.freezedetect.freeze_start: 1.2 / freeze_duration: 2.0 / freeze_end: 3.2
  // 同一段时间戳不同，分开收集后配对
  const starts = [];
  const reFS = /freeze_start:\s*([\d.]+)/g;
  while ((m = reFS.exec(stderr)) !== null) starts.push(num(m[1]));
  const ends = [];
  const reFE = /freeze_end:\s*([\d.]+)/g;
  while ((m = reFE.exec(stderr)) !== null) ends.push(num(m[1]));
  const durs = [];
  const reFD = /freeze_duration:\s*([\d.]+)/g;
  while ((m = reFD.exec(stderr)) !== null) durs.push(num(m[1]));
  for (let i = 0; i < Math.max(starts.length, ends.length); i++) {
    const s = starts[i] != null ? starts[i] : null;
    const e = ends[i] != null ? ends[i] : null;
    let d = durs[i] != null ? durs[i] : null;
    if (d == null && s != null && e != null) d = e - s;
    if (s == null && e == null) continue;
    frozen.push({ start: s, end: e, duration: d });
  }
  return { black, frozen };
}

// 从 metadata=print 文件里抽每帧 YAVG / SATAVG / 边缘强度
function parseStatsFile(file) {
  const yavg = [];
  const sat = [];
  const edge = [];
  let txt = '';
  try { txt = fs.readFileSync(file, 'utf8'); } catch { return { yavg, sat, edge }; }
  const lines = txt.split(/\r?\n/);
  for (const line of lines) {
    const mY = /lavfi\.signalstats\.YAVG=([\d.]+)/.exec(line);
    if (mY) { const v = num(mY[1]); if (v != null) yavg.push(v); }
    const mS = /lavfi\.signalstats\.SATAVG=([\d.]+)/.exec(line);
    if (mS) { const v = num(mS[1]); if (v != null) sat.push(v); }
    const mYe = /lavfi\.signalstats\.YAVG=([\d.]+)/.exec(line);
    // 对 edgedetect 的输出，YAVG 即边缘亮度均值，单独收集
    if (mYe && file.indexOf('edge') !== -1) { const v = num(mYe[1]); if (v != null) edge.push(v); }
  }
  return { yavg, sat, edge };
}

// ---------------------------------------------------------------- 主体
export async function aeQcRun(opts = {}, deps = {}) {
  const log = typeof deps.log === 'function' ? deps.log : () => {};
  const tmpDir = deps.tmpDir || require_tmpdir();
  const fileExists = typeof deps.fileExists === 'function' ? deps.fileExists : (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

  // ffmpeg/ffprobe/aerender 的工作目录被切到本次工作目录 tmp/qc-*，
  // 所以传进来的相对路径必须先解析成绝对路径，否则子进程按自己的 cwd 找不到文件。
  let project = String(opts.project || '').trim();
  if (project) project = path.resolve(project);
  let videoIn = String(opts.video || '').trim();
  if (videoIn) videoIn = path.resolve(videoIn);
  if (videoIn) {
    if (!fileExists(videoIn)) return { ok: false, error: `视频文件不存在: ${videoIn}` };
  } else {
    if (!project) return { ok: false, error: '需要 project（.aep 工程绝对路径）或 video（已有成片路径）' };
    if (!fileExists(project)) return { ok: false, error: `工程文件不存在: ${project}` };
    if (!deps.aerender) return { ok: false, error: '未找到 aerender.exe（请确认 AE 已安装，或在 config.state.apps.ae.aerender 手动指定）' };
  }

  const ffmpeg = findFfmpeg();
  const ffprobe = ffprobeOf(ffmpeg);
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 3600000;

  // 工作目录
  const stamp = `${process.pid}-${Date.now()}`;
  const work = path.join(tmpDir, `qc-${stamp}`);
  try { fs.mkdirSync(work, { recursive: true }); } catch (e) { return { ok: false, error: `建临时目录失败: ${e.message}` }; }
  const aviPath = videoIn || path.join(work, 'qc.avi');
  const statsFile = path.join(work, 'stats.txt');
  const bandFile = path.join(work, 'band.txt');
  const edgeFile = path.join(work, 'edge.txt');
  const sheetPath = path.join(work, 'contact-sheet.png');

  const t0 = Date.now();

  // ---------------- Stage 1: 取片源（现渲 / 直接用已有成片） ----------------
  let renderArgs = null;
  let rr = { code: 0, stdout: '', stderr: '' };
  let renderElapsedS = 0;
  let sourceSha256 = null;

  if (videoIn) {
    // 已经渲染好的成片直接质检：不启动 AE，省掉几十分钟，也让「验收别人的片」成为可能。
    log('ae-qc', `analyze existing video=${videoIn}`);
    sourceSha256 = await sha256Of(videoIn);
  } else {
    renderArgs = ['-project', project];
    if (opts.comp) renderArgs.push('-comp', String(opts.comp));
    else if (opts.compIndex != null) renderArgs.push('-compIndex', String(opts.compIndex));
    renderArgs.push('-output', aviPath);
    if (opts.startFrame != null) renderArgs.push('-s', String(opts.startFrame));
    if (opts.endFrame != null) renderArgs.push('-e', String(opts.endFrame));
    if (opts.frameStep != null) renderArgs.push('-increment', String(opts.frameStep));
    renderArgs.push('-OMtemplate', String(opts.omTemplate || '无损'));

    log('ae-qc', `render start project=${project} comp=${opts.comp || opts.compIndex || '-'}`);
    rr = await runProc(deps.aerender, renderArgs, { timeoutMs, cwd: work });
    const bytes0 = fileSize(aviPath);
    if (!(bytes0 > 0)) {
      return {
        ok: false,
        error: `aerender 未产出可分析的视频文件（退出码 ${rr.code}${rr.timedOut ? '，超时' : ''}）`,
        render: { avi: aviPath, bytes: bytes0, elapsedS: Math.round((Date.now() - t0) / 100) / 10, args: renderArgs },
        process: { code: rr.code, stderrTail: String(rr.stderr || '').slice(-1500) },
      };
    }
    renderElapsedS = Math.round((Date.now() - t0) / 100) / 10;
    sourceSha256 = await sha256Of(aviPath);
  }
  const aviBytes = fileSize(aviPath);

  // ---------------- Stage 2: ffprobe 元数据 ----------------
  const pr = await runProc(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate,nb_frames,duration,width,height', '-show_entries', 'format=duration', '-of', 'json', aviPath], { timeoutMs: 60000, cwd: work });
  let meta = parseProbe(pr.stdout);
  // 兜底：从 stderr 解析 Duration / fps
  if (meta.duration == null) {
    const dm = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(rr.stderr || '');
    if (dm) meta.duration = Number(dm[1]) * 3600 + Number(dm[2]) * 60 + Number(dm[3]);
  }
  const totalFrames = meta.frames && meta.frames > 0
    ? meta.frames
    : (meta.duration && meta.fps ? Math.round(meta.duration * meta.fps) : null);

  // ---------------- Stage 2a: 黑帧 / 冻帧 / 亮度统计（单次解码全包） ----------------
  // blackdetect / freezedetect 把结果打到 stderr；signalstats 用 metadata 打到文件。
  // 同一次 pass 里同时拿到两者，避免重复解码。
  const det = await runProc(ffmpeg, [
    '-hide_banner', '-i', aviPath,
    // 注意：filtergraph 里的 file= 不能放绝对 Windows 路径（"C:" 的冒号会被当成
    // 选项分隔符，ffmpeg 报 No option name near ...）。这里用裸文件名，进程 cwd=work，
    // 文件即落在 work 目录，路径里没有任何冒号。
    '-vf', 'blackdetect=d=0.1:pix_th=0.10,freezedetect=n=-60dB:d=0.5,signalstats,metadata=mode=print:file=stats.txt',
    '-f', 'null', '-',
  ], { timeoutMs: 600000, cwd: work });
  const detParsed = parseBlackFreeze(det.stderr || '');
  // freezedetect 对「一直冻到片尾」的段只打印 freeze_start、不打印 freeze_end/duration；
  // 用探针时长补尾，否则报告里会出现 nulls 且严重度算错。
  for (const seg of detParsed.frozen) {
    if (seg.end == null && meta.duration != null) seg.end = meta.duration;
    if (seg.duration == null && seg.start != null && seg.end != null) seg.duration = Math.max(0, seg.end - seg.start);
  }
  const stats = parseStatsFile(statsFile);

  // 硬闸：拿不到亮度统计 = 根本没做成图像分析。绝不允许带一堆 null 还报通过与绿。
  if (!stats.yavg.length) {
    return {
      ok: false,
      error: '图像分析未产出数据（ffmpeg 统计文件为空或解析失败），QC 结果不可信',
      render: { avi: aviPath, bytes: aviBytes, elapsedS: renderElapsedS, args: renderArgs },
      analysis: {
        frames: totalFrames,
        fps: meta.fps != null ? round1(meta.fps) : null,
        duration: meta.duration != null ? round1(meta.duration) : null,
        degraded: true,
      },
      process: { code: det.code, stderrTail: String(det.stderr || '').slice(-1500) },
    };
  }

  const ysorted = stats.yavg.slice().sort((a, b) => a - b);
  const lumaAvg = ysorted.length ? ysorted.reduce((s, v) => s + v, 0) / ysorted.length : null;
  let jumps = 0;
  let maxJump = 0;
  for (let i = 1; i < stats.yavg.length; i++) {
    const d = Math.abs(stats.yavg[i] - stats.yavg[i - 1]);
    if (d > 60) jumps += 1;
    if (d > maxJump) maxJump = d;
  }
  const saturation = stats.sat.length ? stats.sat.reduce((s, v) => s + v, 0) / stats.sat.length : null;

  // ---------------- Stage 2a2: 运动画像（逐帧差异） ----------------
  // 为什么必须量它：freezedetect 判的是「整帧不变」。静态背景 + 眨眼/口型这类镜头会被
  // 整段判成冻帧，于是 QC 把好片判成「需返工」。真正的信息是每帧差了多少
  // （tblend=difference 后取 YAVG），不是二值的「冻结 / 未冻结」。
  // 注意：第 n 个差异帧对应原片 n 与 n+1 之间，时间上差一帧，用于粗判足够。
  const motionOf = async (tag, filterPrefix) => {
    const f = `motion-${tag}.txt`;
    const vf = `${filterPrefix ? filterPrefix + ',' : ''}tblend=all_mode=difference,signalstats,metadata=mode=print:file=${f}`;
    await runProc(ffmpeg, [
      '-hide_banner', '-i', aviPath,
      '-vf', vf,
      '-f', 'null', '-',
    ], { timeoutMs: 600000, cwd: work });
    return parseStatsFile(path.join(work, f)).yavg;
  };
  const ACTIVE_TH = 0.8;
  const motionSeries = await motionOf('full', '');

  // 「状态量」= 动作框内的暗区占比（暗像素数 / 框内像素数），逐帧、不做差分。
  //   差分回答「这一帧在变」；状态回答「这一帧变到了什么程度」。眨眼闭得最死的那几帧
  //   本身几乎不动（差分≈0），只有状态量能找到它们 —— 只抽差分峰，抽到的仍是睁眼帧。
  //   三种候选量的实测结论（同一段 60fps 眨眼素材，同一像素框）：
  //     平均亮度：整段只差 1.5 个灰阶，还随镜头缓慢漂移，分不出半睁与全闭；
  //     边缘密度：能判「是否完全睁开」，但闭眼期间在 7.41–7.70 来回抖（非单调），定不出闭合区间、
  //               argmin 会随机落到平台两端；
  //     暗区占比：睁眼时紫色虹膜是一整块暗区（0.246），眼睑合上把它盖住、暗区塌缩（0.190），
  //               是干净的单向台阶 —— 采用这个。
  //   状态量还必须贴合动作区域：同样的眨眼，紧贴眼睛的框落差大，12%×10% 的宽框会被背景摊薄。
  //   所以先用逐像素时间范围图自动定位「真正在动的那块」，只在那块里量。
  const evenN = (v) => Math.max(2, Math.round(v / 2) * 2);
  const cropPxOf = (r) => {
    const W = meta.width;
    const H = meta.height;
    if (!(W > 0 && H > 0)) return null;
    const cx = Math.max(0, Math.min(W - 8, Math.round(r.x * W)));
    const cy = Math.max(0, Math.min(H - 8, Math.round(r.y * H)));
    const cw = evenN(Math.min(W - cx, Math.max(8, r.w * W)));
    const ch = evenN(Math.min(H - cy, Math.max(8, r.h * H)));
    return { cx, cy, cw, ch };
  };
  // 在时间窗内求逐像素「最大-最小」范围，取范围超阈值像素的外接矩形（自动定位动作区）。
  const locateBoxIn = async (t0, t1, cropPx, tag) => {
    if (!cropPx) return null;
    const sw = Math.min(320, cropPx.cw);
    const sh = evenN(cropPx.ch * (sw / cropPx.cw));
    const f = `loc-${tag}.gray`;
    const vf = `crop=${cropPx.cw}:${cropPx.ch}:${cropPx.cx}:${cropPx.cy},scale=${sw}:${sh},format=gray`;
    const args = ['-hide_banner', '-loglevel', 'error'];
    if (t0 > 0) args.push('-ss', String(t0));
    args.push('-t', String(Math.max(0.08, t1 - t0)), '-i', aviPath, '-vf', vf,
      '-f', 'rawvideo', '-pix_fmt', 'gray', '-y', path.join(work, f));
    const r = await runProc(ffmpeg, args, { timeoutMs: 300000, cwd: work });
    const p = path.join(work, f);
    if (r.code !== 0 || !(fileSize(p) > 0)) return null;
    const buf = fs.readFileSync(p);
    const npx = sw * sh;
    const nf = Math.floor(buf.length / npx);
    if (nf < 2) return null;
    const lo = new Uint8Array(npx).fill(255);
    const hi = new Uint8Array(npx).fill(0);
    for (let k = 0; k < nf; k++) {
      const off = k * npx;
      for (let i = 0; i < npx; i++) {
        const v = buf[off + i];
        if (v < lo[i]) lo[i] = v;
        if (v > hi[i]) hi[i] = v;
      }
    }
    let maxRange = 0;
    for (let i = 0; i < npx; i++) { const d = hi[i] - lo[i]; if (d > maxRange) maxRange = d; }
    if (maxRange < 8) return null;
    const th = Math.max(8, maxRange * 0.5);
    let x0 = sw, x1 = -1, y0 = sh, y1 = -1, cnt = 0;
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const i = y * sw + x;
        if (hi[i] - lo[i] >= th) {
          cnt++;
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    if (cnt < 8) return null;
    const kx = cropPx.cw / sw;
    const ky = cropPx.ch / sh;
    const pad = Math.max(2, Math.round(Math.min(cropPx.cw, cropPx.ch) * 0.03));
    let px = Math.max(0, Math.min(cropPx.cw - 8, Math.round(x0 * kx) - pad));
    let py = Math.max(0, Math.min(cropPx.ch - 8, Math.round(y0 * ky) - pad));
    const pw = evenN(Math.min(cropPx.cw - px, Math.round((x1 - x0 + 1) * kx) + pad * 2));
    const ph = evenN(Math.min(cropPx.ch - py, Math.round((y1 - y0 + 1) * ky) + pad * 2));
    const sx = cropPx.cx + px;
    const sy = cropPx.cy + py;
    return {
      // 源画面像素矩形：直接喂 crop=w:h:x:y
      px: { x: sx, y: sy, w: pw, h: ph },
      norm: { x: round3(sx / meta.width), y: round3(sy / meta.height), w: round3(pw / meta.width), h: round3(ph / meta.height) },
      max_range: maxRange,
      threshold: round1(th),
      changed_px: cnt,
      sample: { w: sw, h: sh, frames: nf },
    };
  };
  // 在给定像素矩形内、给定时间窗内逐帧量「暗区占比」（暗像素数 / 框内像素数）。
  // 暗阈值不用固定值：先取若干帧亮度中位的中位当基准（半睁/全闭各占一部分，中位比均值稳），
  // 再减 DARK_DELTA —— 这样镜头整体明暗变化不会把判据带偏。
  const DARK_DELTA = 25;
  const darkSeriesIn = async (pxBox, t0, t1, tag) => {
    const f = `dark-${tag}.gray`;
    const crop = `crop=${pxBox.w}:${pxBox.h}:${pxBox.x}:${pxBox.y}`;
    const args = ['-hide_banner', '-loglevel', 'error'];
    if (t0 > 0) args.push('-ss', String(t0));
    args.push('-t', String(Math.max(0.08, t1 - t0)), '-i', aviPath,
      '-vf', `${crop},format=gray`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-y', path.join(work, f));
    const r = await runProc(ffmpeg, args, { timeoutMs: 300000, cwd: work });
    const p = path.join(work, f);
    const npx = pxBox.w * pxBox.h;
    if (r.code !== 0 || !(fileSize(p) > 0)) return { series: [], frames: 0 };
    const buf = fs.readFileSync(p);
    const nf = Math.floor(buf.length / npx);
    if (!nf) return { series: [], frames: 0 };
    const meds = [];
    for (let k = 0; k < nf; k += 5) {
      const off = k * npx;
      const s = buf.slice(off, off + npx).sort();
      meds.push(s[Math.floor(npx / 2)]);
    }
    meds.sort((a, b) => a - b);
    const baseLuma = meds[Math.floor(meds.length / 2)];
    const darkTh = baseLuma - DARK_DELTA;
    const series = [];
    for (let k = 0; k < nf; k++) {
      const off = k * npx;
      let dark = 0;
      for (let i = 0; i < npx; i++) if (buf[off + i] < darkTh) dark++;
      series.push(dark / npx);
    }
    return { series, frames: nf, threshold: darkTh, base_luma: baseLuma };
  };
  const mSorted = motionSeries.slice().sort((a, b) => a - b);
  const motion = motionSeries.length ? {
    frames: motionSeries.length,
    avg: round2(mean(motionSeries)),
    max: round2(mSorted[mSorted.length - 1]),
    p95: round2(quantile(mSorted, 0.95)),
    active_threshold: ACTIVE_TH,
    active_ratio: round2(motionSeries.filter((v) => v > ACTIVE_TH).length / motionSeries.length),
  } : null;

  // 局部 ROI：整帧都不动、但只有脸上那块在动（眨眼/眼神）时，全图差异会把这段判死。
  // roi 传归一化矩形 {x,y,w,h}（0~1，左上角起点），单独量这块的逐帧差异。
  let roiMotion = null;
  let roiSeries = [];
  let roiRect = null;
  let roiCrop = '';
  // 状态量序列：动作框内每帧的暗区占比（不做差分）。
  let stateSeries = [];
  let stateInfo = null;
  let stateDarkTh = null;
  let stateBaseLuma = null;
  const roiIn = (opts.roi && typeof opts.roi === 'object') ? opts.roi : null;
  if (roiIn && ['x', 'y', 'w', 'h'].every((k) => num(roiIn[k]) != null)) {
    const r = { x: num(roiIn.x), y: num(roiIn.y), w: num(roiIn.w), h: num(roiIn.h) };
    const crop = `crop=iw*${r.w}:ih*${r.h}:iw*${r.x}:ih*${r.y}`;
    roiRect = r;
    roiCrop = crop;
    const series = await motionOf('roi', crop);
    roiSeries = series;
    const sorted = series.slice().sort((a, b) => a - b);
    roiMotion = series.length ? {
      rect: r,
      frames: series.length,
      avg: round2(mean(series)),
      max: round2(sorted[sorted.length - 1]),
      p95: round2(quantile(sorted, 0.95)),
      active_ratio: round2(series.filter((v) => v > ACTIVE_TH).length / series.length),
    } : { rect: r, frames: 0 };
    // 状态量不在这里量：用户给的 roi 只是「大致范围」，直接在这上面量会被背景摊薄。
    // 等下面算出运动事件，再用事件窗口自动定位真正在动的像素块，然后只在那块里量。
  }

  // 查某时间段内的逐帧差异（判「这段到底有没有动」）。默认用全画幅；有 ROI 时传 roiSeries。
  const motionInRange = (t0, t1, series = motionSeries) => {
    if (!series || !series.length || !meta.fps) return null;
    const fps = meta.fps;
    const a = Math.max(0, Math.floor((num(t0, 0)) * fps));
    const endT = t1 != null ? num(t1, num(t0, 0)) : num(t0, 0);
    const b = Math.min(series.length - 1, Math.ceil(endT * fps));
    if (b < a) return null;
    const slice = series.slice(a, b + 1);
    return slice.length ? { frames: slice.length, avg: round2(mean(slice)), max: round2(Math.max.apply(null, slice)) } : null;
  };

  // ---------------- Stage 2a3: 自动事件（运动峰） ----------------
  // 人工给时间点抽帧（samples:[{t:1.68,label:'半闭'}]）靠猜：60fps 下眨眼的闭合/张开只隔
  // 几帧，猜早/猜晚都会抽到同一张闭眼图，标了「半闭」其实是全闭。正确的做法是从逐帧
  // 差分序列里自动找峰：峰=动作变化最大的帧；再沿峰取 pre/approach/peak/release/peak2/post，
  // 中间过渡帧（半闭脸）自然落进样本里，不依赖任何人猜时间。
  const evSeries = roiSeries.length ? roiSeries : motionSeries;
  const evSpace = roiSeries.length ? 'roi' : 'full';
  const evSorted = evSeries.slice().sort((a, b) => a - b);
  const evMed = evSorted.length ? quantile(evSorted, 0.5) : 0;
  const evMad = evSeries.length
    ? quantile(evSeries.map((v) => Math.abs(v - evMed)).sort((a, b) => a - b), 0.5)
    : 0;
  const evHeight = Math.max(ACTIVE_TH, round2((evMed || 0) + 3 * (evMad || 0)));
  const evMinProm = Math.max(0.15, round2(0.2 * evHeight));
  const evFps = meta.fps || 30;
  const evMinGapFrames = Math.max(2, Math.round(0.10 * evFps));
  const evPeaks = detectPeaks(evSeries, evFps, { height: evHeight, minProminence: evMinProm, minGapFrames: evMinGapFrames });
  const evClusters = clusterPeaks(evPeaks, evFps, totalFrames);

  // 自动定位动作区 → 在动作区内量状态量。
  // 为什么不能直接用用户 roi：用户给的只是「大概哪一块」，框里的背景会把状态量摊薄。
  // 做法：取第一处运动事件的窗口（峰值前后），算逐像素「最大-最小」时间范围图，
  // 取范围超阈值像素的外接矩形 —— 那就是真正在动的地方（这里是眼睛）。
  let stateBox = null;
  if (roiRect && evClusters.length) {
    const ev0 = evClusters[0];
    stateBox = await locateBoxIn(Math.max(0, ev0.t0 - 0.05), ev0.t1 + 0.20, cropPxOf(roiRect), 'roi');
    if (stateBox) {
      const dark = await darkSeriesIn(stateBox.px, 0, num(meta.duration, 0), 'roi');
      stateSeries = dark.series;
      stateDarkTh = dark.threshold != null ? dark.threshold : null;
      stateBaseLuma = dark.base_luma != null ? dark.base_luma : null;
      const ss = stateSeries.slice().sort((a, b) => a - b);
      stateInfo = stateSeries.length ? {
        rect: roiRect,
        box: stateBox,
        metric: 'dark_ratio',
        dark_threshold: stateDarkTh,
        base_luma: stateBaseLuma,
        frames: stateSeries.length,
        min: round4(ss[0]),
        p05: round4(quantile(ss, 0.05)),
        median: round4(quantile(ss, 0.5)),
        p95: round4(quantile(ss, 0.95)),
        max: round4(ss[ss.length - 1]),
      } : { rect: roiRect, box: stateBox, metric: 'dark_ratio', frames: 0 };
    } else {
      stateInfo = { rect: roiRect, metric: 'dark_ratio', frames: 0, note: '未能在 roi 内自动定位动作区（帧间范围过小）' };
    }
  }

  // ---- 闭合区间：边界由「两个运动峰」界定，状态量只做复核 ----
  // 一次眨眼 = 闭眼动作峰 + 睁眼动作峰，真正全闭的帧夹在这两个峰之间。
  // 为什么不用状态量定边界：状态量在「眼皮刚起变化」那一帧就已经偏离基线，
  // 拿它画边界必然把区间放宽 —— 实测平均亮度／边缘密度／暗区占比三种量都宽出 2 帧。
  // 峰帧本身眼睛还在半路（peak 帧半闭、peak2 帧刚起睁），两端各内缩 1 帧，
  // 得到的正是肉眼判读的全闭区间（实测 +0.117~+0.250，与逐帧条带完全吻合）。
  // 状态量（暗区占比）降级为复核：区间内必须确实暗于两侧，否则诚实标 verified=false。
  const STATE_MIN_DROP = 0.03;
  const stateAt = (f) => (f >= 0 && f < stateSeries.length ? stateSeries[f] : null);
  const medOf = (arr) => {
    const s = arr.slice().sort((a, b) => a - b);
    return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
  };
  // 状态量局部基线（±0.4s 窗口 median）：整片 median 会随镜头明暗漂移，只做参考。
  const stateSpan = Math.max(4, Math.round(0.40 * evFps));
  const stateBase = [];
  for (let i = 0; i < stateSeries.length; i++) {
    const a = Math.max(0, i - stateSpan);
    const b = Math.min(stateSeries.length - 1, i + stateSpan);
    stateBase.push(quantile(stateSeries.slice(a, b + 1).sort((x, y) => x - y), 0.5));
  }
  const closedList = [];
  for (const ev of evClusters) {
    const ps = ev.peaks.slice().sort((x, y) => x.frame - y.frame);
    if (ps.length < 2) {
      ev.closed = { detected: false, reason: '只有一个运动峰（单一动作），无法界定闭合区间' };
      continue;
    }
    // 两端各内缩 1 帧；不足 2 帧就如实标未检出，不虚报区间。
    const fIn = ps[0].frame + 1;
    const fOut = ps[ps.length - 1].frame - 1;
    if (fOut - fIn + 1 < 2) {
      ev.closed = {
        detected: false,
        reason: `两峰间距过近（峰 ${ps[0].frame} / ${ps[ps.length - 1].frame}），容纳不下闭合区间`,
      };
      continue;
    }
    const inside = [];
    for (let f = fIn; f <= fOut; f++) { const v = stateAt(f); if (v != null) inside.push(v); }
    const outside = [];
    const ctx = Math.round(0.15 * evFps);
    for (let f = Math.max(0, fIn - ctx); f < fIn; f++) { const v = stateAt(f); if (v != null) outside.push(v); }
    for (let f = fOut + 1; f <= Math.min(stateSeries.length - 1, fOut + ctx); f++) { const v = stateAt(f); if (v != null) outside.push(v); }
    const inMed = medOf(inside);
    const outMed = medOf(outside);
    const drop = inMed != null && outMed != null ? round4(outMed - inMed) : null;
    let verified = false;
    let verifyNote = null;
    if (inMed == null || outMed == null) verifyNote = '状态量缺失，无法复核';
    else if (!(drop >= STATE_MIN_DROP)) verifyNote = `区间内状态未明显低于两侧（drop=${drop} < ${STATE_MIN_DROP}）`;
    else verified = true;
    // 最闭帧：区间内状态最低的那帧（状态量判「哪一帧最闭」是可信的）。
    let minF = fIn;
    for (let f = fIn; f <= fOut; f++) {
      const a = stateAt(f);
      const b = stateAt(minF);
      if (a != null && (b == null || a < b)) minF = f;
    }
    const closeInfo = {
      detected: true,
      method: 'motion_peak_gap',
      frame0: fIn,
      frame1: fOut,
      t0: round3(fIn / evFps),
      t1: round3(fOut / evFps),
      frames: fOut - fIn + 1,
      peak_in: { frame: ps[0].frame, t: round3(ps[0].frame / evFps), role: 'close' },
      peak_out: { frame: ps[ps.length - 1].frame, t: round3(ps[ps.length - 1].frame / evFps), role: 'open' },
      min: {
        frame: minF,
        t: round3(minF / evFps),
        value: stateAt(minF) != null ? round4(stateAt(minF)) : null,
      },
      verified,
      verify_note: verifyNote,
      state: stateSeries.length ? {
        metric: 'dark_ratio',
        inside_median: round4(inMed),
        outside_median: round4(outMed),
        drop,
      } : null,
      // 逐帧证据：区间前后各带 2 帧，边界是否合适可以直接用数字核对。
      curve: (() => {
        const out = [];
        const from = Math.max(0, fIn - 2);
        const to = Math.min((totalFrames || stateSeries.length) - 1, fOut + 2);
        for (let f = from; f <= to; f++) {
          const v = stateAt(f);
          out.push({
            f,
            t: round3(f / evFps),
            v: v != null ? round4(v) : null,
            base: stateBase[f] != null ? round4(stateBase[f]) : null,
            closed: f >= fIn && f <= fOut,
          });
        }
        return out;
      })(),
    };
    ev.closed = closeInfo;
    closedList.push({ event: ev.id, ...closeInfo });
  }

  // 闭合区间的三张关键帧补进抽帧：closed_in（闭合第一帧）/ state_min（最闭帧）/ closed_out（最后一帧）。
  // 已以结构角色抽过的帧不覆盖，避免吃掉 pre/post。
  for (const ev of evClusters) {
    const cl = ev.closed;
    if (!cl || !cl.detected) continue;
    const setPick = (frame, role) => {
      if (frame < 0 || (totalFrames != null && frame >= totalFrames)) return;
      if (ev.picks.some((p) => p.frame === frame)) return;
      ev.picks.push({ frame, t: round3(frame / evFps), role });
    };
    setPick(cl.frame0, 'closed_in');
    setPick(cl.min.frame, 'state_min');
    setPick(cl.frame1, 'closed_out');
    ev.picks.sort((x, y) => x.frame - y.frame);
  }
  const events = {
    source: evSpace,
    height: evHeight,
    baseline_median: round2(evMed),
    baseline_mad: round2(evMad),
    min_prominence: evMinProm,
    min_gap_frames: evMinGapFrames,
    state: stateInfo,
    closed_intervals: closedList,
    closed_rule: {
      method: 'motion_peak_gap',
      inset_frames: 1,
      verify_min_drop: STATE_MIN_DROP,
      metric: 'dark_ratio',
      dark_delta: DARK_DELTA,
      dark_threshold: stateDarkTh,
    },
    peaks: evPeaks,
    clusters: evClusters,
  };

  // ---------------- Stage 2b: 联系表 ----------------
  const K = totalFrames ? Math.max(1, Math.floor(totalFrames / 24)) : 30;
  let contactSheet = null;
  {
    const sh = await runProc(ffmpeg, [
      '-hide_banner', '-i', aviPath,
      '-vf', `select='not(mod(n\\,${K}))',scale=320:-1,tile=6x4`,
      '-frames:v', '1', '-y', sheetPath,
    ], { timeoutMs: 300000, cwd: work });
    if (fileSize(sheetPath) > 0) contactSheet = sheetPath; else { void sh; }
  }

  // ---------------- Stage 2c: 底部字幕带 亮度 + 边缘 ----------------
  // 默认取画面下 12%。若该窗口是纯黑（成片底部压了黑边/黑条），则退到上一条带
  // （画面 70%–86%），那里才是真实字幕所在；并记录用的是哪一段，避免把黑边
  // 量成「字幕带偏暗」这种错误归因。
  let bandLuma = null;
  let bandEdge = null;
  let bandRegion = null;
  const measureBand = async (yFrac, hFrac, lumaFile, edgeFileLocal) => {
    const crop = `crop=iw:ih*${hFrac}:0:ih*${yFrac}`;
    await runProc(ffmpeg, [
      '-hide_banner', '-i', aviPath,
      '-vf', `${crop},format=gray,signalstats,metadata=mode=print:file=${lumaFile}`,
      '-f', 'null', '-',
    ], { timeoutMs: 300000, cwd: work });
    const b = parseStatsFile(path.join(work, lumaFile));
    const l = b.yavg.length ? b.yavg.reduce((s, v) => s + v, 0) / b.yavg.length : null;
    await runProc(ffmpeg, [
      '-hide_banner', '-i', aviPath,
      '-vf', `${crop},edgedetect=low=0.1:high=0.4,signalstats,metadata=mode=print:file=${edgeFileLocal}`,
      '-f', 'null', '-',
    ], { timeoutMs: 300000, cwd: work });
    const e = parseStatsFile(path.join(work, edgeFileLocal)).yavg;
    const ed = e.length ? e.reduce((s, v) => s + v, 0) / e.length : null;
    return { luma: l, edge: ed };
  };
  {
    const bottom = await measureBand(0.88, 0.12, 'band.txt', 'edge.txt');
    bandLuma = bottom.luma;
    bandEdge = bottom.edge;
    bandRegion = 'bottom12';
    // 底部 12% 纯黑 ⇒ 那是黑边，不是字幕位置；改用它上方那条带重测。
    if (bandLuma != null && bandLuma < 2) {
      const above = await measureBand(0.70, 0.16, 'band2.txt', 'edge2.txt');
      if (above.luma != null && above.luma >= 2) {
        bandLuma = above.luma;
        bandEdge = above.edge;
        bandRegion = 'above_bar(0.70-0.86)';
      }
    }
  }

  // 退化项登记：任何一项分析拿不到数，都要记下来，并且不允许给出「通过」。
  const degradedReasons = [];
  if (saturation == null) degradedReasons.push('饱和度缺失（signalstats SATAVG 解析为空）');
  if (bandLuma == null) degradedReasons.push('底部字幕带亮度缺失（band.txt 为空或解析失败）');
  if (bandEdge == null) degradedReasons.push('底部字幕带边缘缺失（edge.txt 为空或解析失败）');
  if (!contactSheet) degradedReasons.push('联系表未生成');
  // 运动画像是本次最重要的新增判据：拿不到它，冻帧就无法与「静态背景 + 局部小动作」区分，
  // 于是只能退回二值冻结判定 —— 那正是会误判好片的旧行为，必须标出来。
  if (!motion) degradedReasons.push('运动画像缺失（tblend 逐帧差异未产出，冻结判定退化为二值）');
  if (roiIn && !(roiMotion && roiMotion.frames > 0)) degradedReasons.push('ROI 局部动作缺失（crop+tblend 未产出）');

  // ---------------- Stage 2d: 抽帧（等距 6 张 + 指定时间点带标签） ----------------
  const frames = [];
  {
    const framePattern = path.join(work, 'frame-%02d.jpg');
    const fh = await runProc(ffmpeg, [
      '-hide_banner', '-i', aviPath,
      '-vf', `select='not(mod(n\\,${Math.max(1, Math.floor((totalFrames || 240) / 6))}))',scale=480:-1`,
      '-fps_mode', 'passthrough', '-frames:v', '6', '-y', framePattern,
    ], { timeoutMs: 180000, cwd: work });
    void fh;
    for (let i = 1; i <= 6; i++) {
      const p = path.join(work, `frame-${String(i).padStart(2, '0')}.jpg`);
      if (fileSize(p) > 0) frames.push(p);
    }
  }

  // 指定时间点抽帧：静态镜头的成败在中间帧（眨眼的半闭帧、口型张到一半），
  // 等距抽样几乎必错过它。所以允许显式给 samples:[{t,label}]，并在图上打标签，
  // 便于人眼一眼看出「这一帧是半闭还是全闭」。
  const sampleSpecs = [];
  if (Array.isArray(opts.samples)) {
    for (const s of opts.samples) {
      if (num(s) != null) sampleSpecs.push({ t: num(s), label: `${num(s)}s` });
      else if (s && typeof s === 'object' && num(s.t) != null) {
        sampleSpecs.push({ t: num(s.t), label: s.label != null ? String(s.label) : `${num(s.t)}s` });
      }
    }
  }
  // 自动抽帧（默认开；autoSamples:false 可关）：按上面自动检测到的运动峰事件取帧。
  // 显式 samples 仍然优先放前面（最多 12 张），自动样本追加在后（最多 24 张）。
  const autoSamplesOn = opts.autoSamples !== false;
  let autoAdded = 0;
  if (autoSamplesOn) {
    outer: for (const ev of evClusters) {
      for (const pk of ev.picks) {
        if (autoAdded >= 36) break outer;
        autoAdded += 1;
        sampleSpecs.push({
          t: pk.t,
          label: `ev${ev.id} ${pk.role} ${pk.t}s`,
          auto: true, event: ev.id, role: pk.role, frame: pk.frame,
        });
      }
    }
  }
  const samples = [];
  if (sampleSpecs.length) {
    const fontFiles = FONT_CANDIDATES.filter((p) => fileSize(p) > 0);
    for (let i = 0; i < sampleSpecs.length && i < 48; i++) {
      const sp = sampleSpecs[i];
      const out = path.join(work, `sample-${String(i + 1).padStart(2, '0')}-${sp.t}s.jpg`);
      let labeled = false;
      let labelError = null;
      if (fontFiles.length) {
        // 标签走独立 UTF-8 文本文件（textfile + expansion=none）：中文、冒号、单引号都不进滤镜语法。
        // 字体路径必须用单引号包住（冒号转义为 C\:）；裸路径会被 filter 解析器当成选项分隔符而失败。
        const txtName = `label-${String(i + 1).padStart(2, '0')}.txt`;
        fs.writeFileSync(path.join(work, txtName), sp.label, 'utf8');
        for (const fontFile of fontFiles) {
          const ff = String(fontFile).replace(/\\/g, '/').replace(/:/g, '\\:');
          const vf = `drawtext=fontfile='${ff}':textfile=${txtName}:expansion=none:x=8:y=8:fontsize=28:fontcolor=yellow:box=1:boxcolor=black@0.5`;
          const dr = await runProc(ffmpeg, [
            '-hide_banner', '-loglevel', 'error', '-ss', String(sp.t), '-i', aviPath,
            '-frames:v', '1', '-vf', vf, '-update', '1', '-y', out,
          ], { timeoutMs: 120000, cwd: work });
          if (dr.ok && fileSize(out) > 0) { labeled = true; break; }
          labelError = String(dr.error || dr.stderr || '').trim().slice(-400) || 'drawtext 未产出文件';
        }
      }
      if (!labeled) {
        // 没字体 / 字体不支持时退成无标注抽帧：宁可少一行字，也不能抽不出帧；
        // labeled=false + label_error 如实记录，绝不把无标帧当「已打标」。
        const fb = await runProc(ffmpeg, [
          '-hide_banner', '-ss', String(sp.t), '-i', aviPath,
          '-frames:v', '1', '-update', '1', '-y', out,
        ], { timeoutMs: 120000, cwd: work });
        if (labelError == null && !fb.ok) labelError = String(fb.error || fb.stderr || '').slice(-400);
      }
      if (fileSize(out) > 0) {
        const item = { t: sp.t, label: sp.label, file: out, labeled };
        if (sp.auto) { item.auto = true; item.event = sp.event; item.role = sp.role; item.frame = sp.frame; }
        if (!labeled && labelError) item.label_error = labelError;
        samples.push(item);
      }
    }
  }

  // ---------------- Stage 2e: 事件条带图（连续帧证据） ----------------
  // 单帧看不出「眨眼有没有真闭合」，必须看连续帧。每个事件输出一张条带：
  // 动作前 0.10s 到动作后 0.20s 逐帧（不抽样）铺成网格，帧上烧标签，按 ROI 放大裁切。
  // 这样「状态极值落在第几帧」从一串数字变成人眼可核对的图。
  const strips = [];
  if (opts.strips !== false && evClusters.length) {
    const fontFile = FONT_CANDIDATES.filter((p) => fileSize(p) > 0)[0];
    const fontEsc = fontFile ? String(fontFile).replace(/\\/g, '/').replace(/:/g, '\\:') : null;
    const vfFps = meta.fps || 30;
    for (const ev of evClusters.slice(0, 8)) {
      const t0 = Math.max(0, round3(ev.t0 - 0.10));
      const t1 = Math.min(num(meta.duration, ev.t1 + 0.20), ev.t1 + 0.20);
      const dur = Math.max(0.05, round3(t1 - t0));
      const nf = Math.max(1, Math.round(dur * vfFps));
      const cols = 6;
      const rows = Math.max(1, Math.ceil(nf / cols));
      let cropArg = '';
      if (roiRect) {
        const w = Math.min(1, roiRect.w * 1.8);
        const h = Math.min(1, roiRect.h * 1.8);
        const x = Math.min(Math.max(0, roiRect.x - (w - roiRect.w) / 2), Math.max(0, 1 - w));
        const y = Math.min(Math.max(0, roiRect.y - (h - roiRect.h) / 2), Math.max(0, 1 - h));
        cropArg = `crop=iw*${round3(w)}:ih*${round3(h)}:iw*${round3(x)}:ih*${round3(y)},`;
      }
      // 标签写成「ev1 @1.55s +0.117」：条带里的 0.000 是这个事件的起点，不是全片起点。
      // 用 pts:flt（秒）而不是 pts:hms —— hms 在这里渲染成 0/0/0 的怪串，人眼读不出来。
      const label = fontEsc
        ? `drawtext=fontfile='${fontEsc}':text='ev${ev.id} @${t0}s +%{pts\\:flt}':x=3:y=3:fontsize=14:fontcolor=yellow:box=1:boxcolor=black@0.55,`
        : '';
      // 红框圈的是「两运动峰夹出的闭合区间」（本次 +0.117~+0.250），
      // 不是状态量偏离基线的那一段 —— 后者在眼皮刚起变化时就触发，会宽出两帧。
      let mark = '';
      let closedMeta = null;
      if (ev.closed && ev.closed.detected) {
        const cl = ev.closed;
        const r0 = Math.max(0, round3(cl.t0 - t0));
        const r1 = Math.max(r0, round3(cl.t1 - t0));
        // 复核通过用红框、没通过用黄框：图上颜色本身就是结论，不用回查 JSON。
        const color = cl.verified ? 'red@0.9' : 'yellow@0.9';
        mark = `drawbox=x=0:y=0:w=iw:h=ih:color=${color}:t=3:enable='between(t,${r0},${r1})',`;
        closedMeta = {
          t0: cl.t0, t1: cl.t1, frames: cl.frames,
          min_t: cl.min.t, verified: cl.verified,
          drop: cl.state ? cl.state.drop : null,
        };
      }
      const out = path.join(work, `strip-ev${ev.id}.png`);
      await runProc(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-ss', String(t0), '-t', String(dur), '-i', aviPath,
        '-vf', `${cropArg}scale=240:-1,${label}${mark}tile=${cols}x${rows}`,
        '-frames:v', '1', '-update', '1', '-y', out,
      ], { timeoutMs: 180000, cwd: work });
      if (fileSize(out) > 0) strips.push({ event: ev.id, t0, t1, frames: nf, cols, rows, closed: closedMeta, file: out });
    }
  }
  // 有条带可出却没出 = 证据缺失，必须标退化，不能拿「通过」糊过去。
  if (opts.strips !== false && evClusters.length && !strips.length) {
    degradedReasons.push('事件条带图未生成（连续帧证据缺失，单帧无法判读半闭/全闭）');
  }

  // ---------------- 归因 issues ----------------
  const issues = [];
  const dur = meta.duration || 0;
  for (const seg of detParsed.black) {
    const mid = dur ? (seg.end != null && seg.start != null && seg.end < dur - 0.2 && seg.start > 0.2) : true;
    const severe = (seg.duration || 0) > 0.5 && mid;
    issues.push({
      severity: severe ? 'high' : 'low',
      t: round1(seg.start),
      kind: 'black_frame',
      note: `黑场 ${round1(seg.start)}s → ${round1(seg.end)}s（${round1(seg.duration)}s）${mid ? '' : '（片头/片尾，通常可接受）'}`,
    });
  }
  for (const seg of detParsed.frozen) {
    const useRoi = !!(roiMotion && roiSeries.length > 0);
    const mv = motionInRange(seg.start, seg.end != null ? seg.end : (num(seg.start, 0) + num(seg.duration, 0)), useRoi ? roiSeries : motionSeries);
    const localMotion = !!(mv && mv.max != null && mv.max > ACTIVE_TH);
    // 有 ROI 就用 ROI 复核（全身/背景静止、只有脸在眨眼时，全画幅差分会被稀释到阈值以下）。
    // 有局部动作就不是「死帧」，只是背景静止 —— 这正是 freezedetect 误报的那类镜头。
    const severe = (seg.duration || 0) > 1.0 && !localMotion;
    const hint = !localMotion && !useRoi ? '（可传 roi 复核局部动作）' : '';
    issues.push({
      severity: severe ? 'high' : (localMotion ? 'low' : 'medium'),
      t: round1(seg.start),
      kind: 'frozen_frame',
      note: `冻帧 ${round1(seg.start)}s${seg.end != null ? ' → ' + round1(seg.end) + 's' : ''}（${round1(seg.duration)}s）`
        + (localMotion ? `；但该段${useRoi ? ' ROI ' : ' '}逐帧差异 max=${mv.max}（>${ACTIVE_TH}）——静态背景 + 局部小动作，freezedetect 误报` : hint),
    });
  }
  if (lumaAvg != null && (lumaAvg < 30 || lumaAvg > 225)) {
    issues.push({
      severity: 'medium',
      t: null,
      kind: 'global_luma',
      note: `整体亮度异常：均值 ${round1(lumaAvg)}（正常区间 30–225）`,
    });
  }
  if (maxJump > 60) {
    issues.push({
      severity: 'medium',
      t: null,
      kind: 'luma_jump',
      note: `亮度跳变 ${jumps} 处，最大单帧跳变 ${round1(maxJump)}（>60 可能闪屏/曝光跳变）`,
    });
  }
  if (bandEdge != null && bandLuma != null && bandEdge < 8 && bandLuma < 40) {
    issues.push({
      severity: 'low',
      t: null,
      kind: 'bottom_band_text',
      note: `底部字幕带偏暗且边缘稀疏（区域=${bandRegion || 'n/a'}, YAVG=${round1(bandLuma)}, edge=${round1(bandEdge)}）——粗略代理，非 OCR，仅供排查字幕是否可见`,
    });
  }

  const report = {
    ok: true,
    app: 'ae',
    version: deps.aeVersion || null,
    mode: 'qc',
    // 交付证据：sha256 + 字节数。没有这两项，「渲染好了」只是声称。
    source: {
      video: videoIn || null,
      sha256: sourceSha256,
      bytes: aviBytes,
      rendered: !videoIn,
    },
    render: { avi: aviPath, bytes: aviBytes, elapsedS: renderElapsedS, args: renderArgs },
    analysis: {
      frames: totalFrames,
      fps: meta.fps != null ? round1(meta.fps) : null,
      duration: meta.duration != null ? round1(meta.duration) : null,
      width: meta.width,
      height: meta.height,
      black_segments: detParsed.black,
      frozen_segments: detParsed.frozen,
      luma: {
        min: ysorted.length ? round1(ysorted[0]) : null,
        max: ysorted.length ? round1(ysorted[ysorted.length - 1]) : null,
        avg: round1(lumaAvg),
        p05: round1(quantile(ysorted, 0.05)),
        p95: round1(quantile(ysorted, 0.95)),
        jumps,
        maxJump: round1(maxJump),
      },
      saturation: round1(saturation),
      motion,
      roi_motion: roiMotion,
      events,
      bottom_band: { avg_luma: round1(bandLuma), edge_density: round1(bandEdge), region: bandRegion },
      issues,
      degraded: degradedReasons.length > 0,
      degraded_reasons: degradedReasons,
    },
    artifacts: { contactSheet, frames, samples, strips, workDir: work },
    summary: summarize(issues, totalFrames, meta, degradedReasons, motion, evClusters.length, closedList.length),
  };
  log('ae-qc', `ok=${issues.filter((i) => i.severity === 'high').length} high issues, frames=${totalFrames}`);
  return report;
}

function summarize(issues, frames, meta, degradedReasons, motion, eventCount, stateCount) {
  const high = issues.filter((i) => i.severity === 'high').length;
  const medium = issues.filter((i) => i.severity === 'medium').length;
  const low = issues.filter((i) => i.severity === 'low').length;
  const degraded = Array.isArray(degradedReasons) ? degradedReasons : [];
  // 有退化项时绝不给「通过」：数据不全的绿比红更危险。
  let verdict;
  if (high > 0) verdict = '需返工';
  else if (medium > 0) verdict = '可交付但需注意';
  else if (degraded.length > 0) verdict = '可交付但需注意';
  else verdict = '通过';
  const degNote = degraded.length ? `（退化项 ${degraded.length}：${degraded.join('；')}）` : '';
  const mNote = motion
    ? `差分均值 ${motion.avg}／活跃帧 ${Math.round((motion.active_ratio || 0) * 100)}%`
      + `${eventCount ? `／运动事件 ${eventCount} 处` : ''}`
      + `${stateCount ? `／状态段 ${stateCount} 处` : ''}`
    : '差分缺失';
  return {
    verdict,
    high, medium, low,
    degraded: degraded.length > 0,
    degraded_reasons: degraded,
    line: `QC ${verdict}：${frames != null ? frames + ' 帧 / ' : ''}${meta.duration != null ? round1(meta.duration) + 's，' : ''}high=${high} medium=${medium} low=${low}，${mNote}${degNote}`,
  };
}

function require_tmpdir() {
  // 退化默认：插件 tmp 目录；正常由 core.js 传入 deps.tmpDir
  try {
    const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
    return path.join(path.resolve(here, '..'), 'tmp');
  } catch { return process.cwd(); }
}

// 供 core.js 侧做定义注册时的静态元信息
export const QC_META = {
  name: 'adobe_ae_qc',
  defaultOmTemplate: '无损',
};
