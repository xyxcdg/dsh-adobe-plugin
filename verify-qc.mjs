#!/usr/bin/env node
/*
 * verify-qc.mjs — adobe_ae_qc / cli qc 的离线回归夹具（只需要本机 ffmpeg，不启动 AE）。
 *
 * 覆盖本次经验落下来的四件事：
 *   1) 真静止画面的长冻帧 → high、frozen_segments 时长被补齐、verdict=需返工；
 *   2) 静态背景 + 小块局部动作 → 全画幅差分很小、但 ROI 能检出（active_ratio 高）；
 *   3) samples 带标签抽帧 → labeled:true（中英文标签）；
 *   4) source.sha256 与对源文件重算的结果一致。
 *
 * 运行：node verify-qc.mjs    （退出码 0=全通过 / 1=有失败）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findFfmpeg } from './lib/gpu.js';

const PLUGIN = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(PLUGIN, 'cli.mjs');
const FFMPEG = findFfmpeg();

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function runFfmpeg(args) {
  const r = spawnSync(FFMPEG, args, { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  if (r.status !== 0) throw new Error('ffmpeg 失败: ' + String(r.stderr || r.error || '').slice(-400));
}

function runQc(args) {
  const r = spawnSync(process.execPath, [CLI, 'qc', ...args], {
    encoding: 'utf8', windowsHide: true, timeout: 300000, maxBuffer: 128 * 1024 * 1024,
  });
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { /* 下面统一报 */ }
  if (r.status !== 0 || !out || !out.ok) {
    throw new Error('cli qc 失败 status=' + r.status + ' stdout=' + String(r.stdout || '').slice(-600) + ' stderr=' + String(r.stderr || '').slice(-400));
  }
  return out;
}

const results = [];
function check(name, ok, detail = '') { results.push({ name, ok: !!ok, detail: String(detail) }); }

function main() {
  if (!FFMPEG) throw new Error('找不到 ffmpeg：请设置 FFMPEG_PATH 或装到 C:/Tools/ffmpeg/bin');
  const work = path.join(PLUGIN, 'tmp', `verify-qc-${process.pid}-${Date.now()}`);
  fs.mkdirSync(work, { recursive: true });

  // ---- 夹具 A：全静止灰屏 2s ----
  const staticV = path.join(work, 'freeze-static.mp4');
  runFfmpeg(['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=160x90:r=30:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', staticV]);
  const repA = runQc([staticV, '--roi', '0,0,1,1', '--samples', '0.5:a,1.0:中文', '--out', path.join(work, 'freeze-static.report.json')]);
  const aFrozen = (repA.analysis.frozen_segments || [])[0] || {};
  const aIssue = (repA.analysis.issues || []).find((i) => i.kind === 'frozen_frame') || {};
  check('静止夹具：verdict=需返工', repA.summary.verdict === '需返工', repA.summary.verdict);
  check('静止夹具：frozen_frame high', aIssue.severity === 'high', aIssue.note);
  check('静止夹具：冻结时长补齐 ≥1.9s', typeof aFrozen.duration === 'number' && aFrozen.duration >= 1.9, JSON.stringify(aFrozen));
  check('静止夹具：全画幅 motion.max=0', repA.analysis.motion && repA.analysis.motion.max === 0, JSON.stringify(repA.analysis.motion));
  check('静止夹具：无退化项', repA.analysis.degraded === false, JSON.stringify(repA.analysis.degraded_reasons));
  const aSamples = repA.artifacts.samples || [];
  check('标签抽帧：2 张且都 labeled:true', aSamples.length === 2 && aSamples.every((s) => s.labeled === true), JSON.stringify(aSamples.map((s) => ({ label: s.label, labeled: s.labeled }))));
  check('source.sha256 与源文件一致', repA.source && repA.source.sha256 === sha256File(staticV), String(repA.source && repA.source.sha256));
  check('video 模式不启动 AE（rendered=false, args=null）', repA.source.rendered === false && repA.render.args === null, JSON.stringify(repA.render && repA.render.args));

  // ---- 夹具 B：静态灰底 + 小块红块每帧移动 ----
  const localV = path.join(work, 'local-motion.mp4');
  runFfmpeg(['-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=gray:s=160x90:r=30:d=2',
    '-f', 'lavfi', '-i', 'color=c=red:s=10x10:r=30:d=2',
    '-filter_complex', '[0][1]overlay=x=10+t*40:y=20:shortest=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', localV]);
  const repB = runQc([localV, '--roi', '0.05,0.2,0.55,0.15', '--out', path.join(work, 'local-motion.report.json')]);
  check('局部动作夹具：verdict=通过', repB.summary.verdict === '通过', repB.summary.verdict);
  check('局部动作夹具：全画幅 max<0.8（被稀释）', repB.analysis.motion && repB.analysis.motion.max < 0.8, JSON.stringify(repB.analysis.motion));
  check('局部动作夹具：ROI max>0.8', repB.analysis.roi_motion && repB.analysis.roi_motion.max > 0.8, JSON.stringify(repB.analysis.roi_motion));
  check('局部动作夹具：ROI active_ratio>0.3', repB.analysis.roi_motion && repB.analysis.roi_motion.active_ratio > 0.3, String(repB.analysis.roi_motion && repB.analysis.roi_motion.active_ratio));
  check('局部动作夹具：无退化项', repB.analysis.degraded === false, JSON.stringify(repB.analysis.degraded_reasons));
  check('局部动作夹具：source.sha256 一致', repB.source && repB.source.sha256 === sha256File(localV), String(repB.source && repB.source.sha256));

  // ---- 自动峰检测与自动抽帧（教训：人猜时间点会抽到同一张脸，必须让数据自己说哪一帧在动） ----
  const ev = repB.analysis.events || {};
  check('自动事件：检到运动峰与事件段', (ev.peaks || []).length >= 1 && (ev.clusters || []).length >= 1, `peaks=${(ev.peaks || []).length} clusters=${(ev.clusters || []).length}`);
  const autoS = (repB.artifacts.samples || []).filter((s) => s.auto === true);
  check('自动抽帧：≥4 张且全 labeled:true', autoS.length >= 4 && autoS.every((s) => s.labeled === true), JSON.stringify(autoS.map((s) => s.role)));
  check('自动抽帧：带 event/role/frame 追溯字段', autoS.every((s) => typeof s.event === 'number' && typeof s.role === 'string' && typeof s.frame === 'number'), '');
  check('自动抽帧：峰帧与事件表一致', autoS.some((s) => s.role === 'peak' && (ev.peaks || []).some((p) => p.frame === s.frame)), '');
  check('自动抽帧：有 pre 与 post 覆盖动作前后', autoS.some((s) => s.role === 'pre') && autoS.some((s) => s.role === 'post'), '');
  const repB2 = runQc([localV, '--roi', '0.05,0.2,0.55,0.15', '--no-auto-samples']);
  check('--no-auto-samples：samples 为空', Array.isArray(repB2.artifacts.samples) && repB2.artifacts.samples.length === 0, String((repB2.artifacts.samples || []).length));

  let failed = 0;
  for (const r of results) {
    if (!r.ok) failed += 1;
    console.log((r.ok ? '  PASS ' : '  FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
  }
  console.log(`\n合计: ${results.length} 项, 失败 ${failed}    夹具目录: ${work}`);
  process.exit(failed === 0 ? 0 : 1);
}

try {
  main();
} catch (e) {
  console.error('verify-qc 失败: ' + ((e && e.stack) || e));
  process.exit(1);
}
