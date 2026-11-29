#!/usr/bin/env node
/**
 * run.mjs — 剪辑质量量尺一体入口
 *   node run.mjs <video.mp4> [--audio-json f] [--wav f] [--max sec] [--ref f] [--out f] [--python exe]
 *
 * 流程: clip_quality.py(测量) → score.py(打分) → 合并输出一份 JSON。
 * 依赖: Python 需有 numpy/opencv/scipy(Python311 已装)，以及 ffmpeg(默认 C:\Tools\ffmpeg\bin\ffmpeg.exe)。
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      out[k] = v;
    } else out._.push(a);
  }
  return out;
}

const a = parseArgs(process.argv.slice(2));
const video = a._[0];
if (!video) { console.error('usage: node run.mjs <video.mp4> [--audio-json f] [--wav f] [--max sec] [--ref f] [--out f]'); process.exit(2); }
if (!fs.existsSync(video)) { console.error('视频不存在: ' + video); process.exit(2); }

const PY = a.python || 'C:\\Users\\33848\\AppData\\Local\\Programs\\Python\\Python311\\python.exe';
const ref = a.ref || path.join(__dirname, 'ref_reference.json');
const maxSec = a.max != null ? String(a.max) : '';
const audioJson = a['audio-json'] || '';
const wav = a.wav || '';
const outDir = a.out ? path.dirname(path.resolve(a.out)) : os.tmpdir();
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const reportPath = path.join(outDir, `clip_quality_${stamp}.json`);

const cp = path.join(__dirname, 'clip_quality.py');
const sp = path.join(__dirname, 'score.py');

// 1) 测量
const r1 = spawnSync(PY, [cp, video, maxSec, audioJson, wav, reportPath], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
if (r1.status !== 0 || !fs.existsSync(reportPath)) {
  console.error('测量失败 exit=' + r1.status);
  console.error((r1.stderr || '') + (r1.stdout || '').slice(-2000));
  process.exit(1);
}

// 2) 打分
const r2 = spawnSync(PY, [sp, reportPath, ref], { encoding: 'utf-8', maxBuffer: 16 * 1024 * 1024 });
if (r2.status !== 0) {
  console.error('打分失败 exit=' + r2.status);
  console.error((r2.stderr || '') + (r2.stdout || '').slice(-2000));
  process.exit(1);
}

const report = JSON.parse(fs.readFileSync(reportPath, 'utf-8'));
const scores = JSON.parse(r2.stdout);

const merged = {
  ok: true,
  video, report: reportPath,
  duration: report.duration,
  overall: scores.overall,
  dims: scores.dims,
  caveats: scores.caveats,
  key_raw: {
    beat_align: report.beat_align ? {
      source: report.beat_align.source, offset_sec: report.beat_align.offset_sec,
      n_beats: report.beat_align.n_beats, half_grid: report.beat_align.half_grid,
    } : null,
    camera_move: report.camera_move,
    grading: report.grading,
    arc: report.arc,
  },
};

if (a.out) fs.writeFileSync(path.resolve(a.out), JSON.stringify(merged, null, 2), 'utf-8');
console.log(JSON.stringify(merged, null, 2));
