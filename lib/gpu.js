/**
 * lib/gpu.js — GPU 加速层（显卡驱动探测 + NVENC 硬件编码 remux）
 *
 * 零依赖、纯 ESM。Node 跑在 Windows 宿主，直接用 Windows 路径 spawn。
 * 提供：
 *   - gpuStatus()  探测 N 卡 / 驱动 / 显存 / ffmpeg 的 NVENC 编码器支持
 *   - hwRemux()    用 h264_nvenc / hevc_nvenc 做硬件编码（可带 delogo 去水印 / scale），
 *                  不支持时自动回退 libx264/libx265，保证永远出片
 *
 * 设计边界：AE 的多帧渲染（Multi-Frame Rendering）没有脚本开关，只能在
 * 首选项里手动打开；这里只在 notes 里如实提示，不冒充能自动打开。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const FFMPEG_CANDIDATES = [
  'C:/Tools/ffmpeg/bin/ffmpeg.exe',
  'C:/ffmpeg/bin/ffmpeg.exe',
  'C:/Program Files/ffmpeg/bin/ffmpeg.exe',
  'C:/Program Files (x86)/ffmpeg/bin/ffmpeg.exe',
  process.env.FFMPEG_PATH || '',
];

function run(exe, args, timeoutMs = 120000) {
  try {
    const r = spawnSync(exe, args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
    });
    return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? String(r.error.message || r.error) : null };
  } catch (e) {
    return { code: -1, stdout: '', stderr: '', error: String((e && e.message) || e) };
  }
}

export function findFfmpeg() {
  for (const p of FFMPEG_CANDIDATES) {
    if (p && fs.existsSync(p)) return p;
  }
  try {
    const r = run('cmd.exe', ['/c', 'where', 'ffmpeg'], 8000);
    const line = String(r.stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (line && fs.existsSync(line)) return line;
  } catch { /* ignore */ }
  return 'ffmpeg';
}

export function gpuStatus() {
  const out = { ok: true, gpus: [], nvenc: { h264: false, hevc: false, av1: false }, ffmpeg: {}, notes: [] };

  const smi = run('nvidia-smi', ['--query-gpu=name,driver_version,memory.total,utilization.gpu', '--format=csv,noheader,nounits'], 15000);
  if (smi.code === 0 && smi.stdout.trim()) {
    out.gpus = smi.stdout.trim().split(/\r?\n/).map((l) => {
      const [name, driver, mem, util] = l.split(',').map((s) => s.trim());
      return { name, driver, memoryMiB: Number(mem) || null, utilPct: Number(util) || null };
    });
  } else {
    out.notes.push('nvidia-smi 不可用（无 N 卡或驱动未装）：' + String(smi.error || smi.stderr || 'not found').slice(0, 200));
  }

  const ff = findFfmpeg();
  out.ffmpeg.path = ff;
  const enc = run(ff, ['-hide_banner', '-encoders'], 15000);
  const has = (n) => new RegExp(n).test(enc.stdout || '');
  out.nvenc = { h264: has('h264_nvenc'), hevc: has('hevc_nvenc'), av1: has('av1_nvenc') };
  out.ffmpeg.found = enc.code === 0 || (enc.stdout || '').length > 0;
  if (!out.ffmpeg.found) out.notes.push('未找到可用的 ffmpeg：hw_remux 不可用');
  else if (!out.nvenc.h264) out.notes.push('ffmpeg 未编入 h264_nvenc：硬件编码不可用，hw_remux 会回退 libx264');
  out.notes.push('AE 多帧渲染：编辑 > 首选项 > 内存与性能 > 勾选「允许渲染多个帧」（AE 2020+，可显著加速缓存/预览）；无脚本开关，需手动开一次。');

  return out;
}

export function hwRemux(opts = {}) {
  const input = opts.input;
  const output = opts.output;
  if (!input || !output) return { ok: false, error: '需要 input 与 output（均为绝对路径）' };
  if (!fs.existsSync(input)) return { ok: false, error: '输入不存在: ' + input };

  const ff = findFfmpeg();
  const codec = String(opts.codec || 'h264').toLowerCase();
  const isHevc = (codec === 'hevc' || codec === 'h265');

  let useGpu = opts.gpu !== false;
  if (useGpu) {
    const enc = run(ff, ['-hide_banner', '-encoders'], 15000).stdout || '';
    const supported = isHevc ? /hevc_nvenc/.test(enc) : /h264_nvenc/.test(enc);
    if (!supported) useGpu = false;
  }

  const args = ['-y', '-i', input];
  const vf = [];
  if (opts.delogo && opts.delogo.w && opts.delogo.h) {
    vf.push('delogo=x=' + Number(opts.delogo.x || 0) + ':y=' + Number(opts.delogo.y || 0) + ':w=' + Number(opts.delogo.w) + ':h=' + Number(opts.delogo.h));
  }
  if (opts.scale) vf.push('scale=' + opts.scale);
  if (vf.length) args.push('-vf', vf.join(','));

  const cq = Number(opts.cq || (isHevc ? 21 : 19));
  if (useGpu) {
    args.push('-c:v', isHevc ? 'hevc_nvenc' : 'h264_nvenc', '-preset', String(opts.nvencPreset || 'p5'), '-rc', 'vbr', '-cq', String(cq), '-b:v', '0');
  } else {
    args.push('-c:v', isHevc ? 'libx265' : 'libx264', '-preset', String(opts.x264Preset || 'medium'), '-crf', String(cq));
  }
  args.push('-pix_fmt', 'yuv420p', '-map', '0:v:0');
  if (opts.keepAudio !== false) args.push('-map', '0:a:0?');
  args.push('-c:a', opts.audioCodec || 'copy', '-movflags', '+faststart', output);

  const r = run(ff, args, Number(opts.timeoutMs || 1800000));
  const size = fs.existsSync(output) ? fs.statSync(output).size : 0;
  const ok = r.code === 0 && size > 0;
  return {
    ok,
    output,
    encoder: useGpu ? (isHevc ? 'hevc_nvenc' : 'h264_nvenc') : (isHevc ? 'libx265' : 'libx264'),
    gpu: useGpu,
    sizeBytes: size,
    args: args.join(' '),
    tail: String(r.stderr || '').slice(-800),
    error: ok ? null : (r.error || ('exit ' + r.code)),
  };
}
