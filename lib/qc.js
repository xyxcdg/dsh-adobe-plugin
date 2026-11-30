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
 *                (d) 全图边缘密度（细节/锐度代理）
 *
 * 输出结构化报告，issues 分 high / medium / low 三档，low 档明确标注
 * 「粗略代理，非 OCR」。所有失败都返回 {ok:false,error}，绝不抛到宿主。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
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

  const project = String(opts.project || '').trim();
  if (!project) return { ok: false, error: '需要 project（.aep 工程绝对路径）' };
  if (!fileExists(project)) return { ok: false, error: `工程文件不存在: ${project}` };
  if (!deps.aerender) return { ok: false, error: '未找到 aerender.exe（请确认 AE 已安装，或在 config.state.apps.ae.aerender 手动指定）' };

  const ffmpeg = findFfmpeg();
  const ffprobe = ffprobeOf(ffmpeg);
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 3600000;

  // 工作目录
  const stamp = `${process.pid}-${Date.now()}`;
  const work = path.join(tmpDir, `qc-${stamp}`);
  try { fs.mkdirSync(work, { recursive: true }); } catch (e) { return { ok: false, error: `建临时目录失败: ${e.message}` }; }
  const aviPath = path.join(work, 'qc.avi');
  const statsFile = path.join(work, 'stats.txt');
  const bandFile = path.join(work, 'band.txt');
  const edgeFile = path.join(work, 'edge.txt');
  const sheetPath = path.join(work, 'contact-sheet.png');

  const t0 = Date.now();

  // ---------------- Stage 1: aerender 渲染无损 AVI ----------------
  const renderArgs = ['-project', project];
  if (opts.comp) renderArgs.push('-comp', String(opts.comp));
  else if (opts.compIndex != null) renderArgs.push('-compIndex', String(opts.compIndex));
  renderArgs.push('-output', aviPath);
  if (opts.startFrame != null) renderArgs.push('-s', String(opts.startFrame));
  if (opts.endFrame != null) renderArgs.push('-e', String(opts.endFrame));
  if (opts.frameStep != null) renderArgs.push('-increment', String(opts.frameStep));
  renderArgs.push('-OMtemplate', String(opts.omTemplate || '无损'));

  log('ae-qc', `render start project=${project} comp=${opts.comp || opts.compIndex || '-'}`);
  const rr = await runProc(deps.aerender, renderArgs, { timeoutMs, cwd: work });
  const aviBytes = fileSize(aviPath);
  if (!(aviBytes > 0)) {
    return {
      ok: false,
      error: `aerender 未产出可分析的视频文件（退出码 ${rr.code}${rr.timedOut ? '，超时' : ''}）`,
      render: { avi: aviPath, bytes: aviBytes, elapsedS: Math.round((Date.now() - t0) / 100) / 10, args: renderArgs },
      process: { code: rr.code, stderrTail: String(rr.stderr || '').slice(-1500) },
    };
  }
  const renderElapsedS = Math.round((Date.now() - t0) / 100) / 10;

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

  // ---------------- Stage 2d: 抽个别帧作为 artifacts ----------------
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
    const severe = (seg.duration || 0) > 1.0;
    issues.push({
      severity: severe ? 'high' : 'medium',
      t: round1(seg.start),
      kind: 'frozen_frame',
      note: `冻帧 ${round1(seg.start)}s${seg.end != null ? ' → ' + round1(seg.end) + 's' : ''}（${round1(seg.duration)}s）`,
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
      bottom_band: { avg_luma: round1(bandLuma), edge_density: round1(bandEdge), region: bandRegion },
      issues,
      degraded: degradedReasons.length > 0,
      degraded_reasons: degradedReasons,
    },
    artifacts: { contactSheet, frames, workDir: work },
    summary: summarize(issues, totalFrames, meta, degradedReasons),
  };
  log('ae-qc', `ok=${issues.filter((i) => i.severity === 'high').length} high issues, frames=${totalFrames}`);
  return report;
}

function summarize(issues, frames, meta, degradedReasons) {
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
  return {
    verdict,
    high, medium, low,
    degraded: degraded.length > 0,
    degraded_reasons: degraded,
    line: `QC ${verdict}：${frames != null ? frames + ' 帧 / ' : ''}${meta.duration != null ? round1(meta.duration) + 's，' : ''}high=${high} medium=${medium} low=${low}${degNote}`,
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
