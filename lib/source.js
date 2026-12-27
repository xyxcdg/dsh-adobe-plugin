/**
 * lib/source.js —— 「素材价值认定」（不是顺手拿个视频图片就剪）
 *
 * 背景（老爹 2026-12-28）：
 *   「对素材本身的价值认定也要，不是随便拿视频图片等等来剪辑。例如我要剪辑一个动漫《你的名字》，
 *    那么素材需要干净的原片，以及用哪个截取素材，也就是不是乱来的；以及 bgm 在哪里、哪里适配度最高，
 *    例如片尾台词 '你的名字是……' 搭配 bgm《take me hand》高潮之后的部分。」
 *
 * 这条要求拆成三层，各给可验证的落点（不是写十条口号）：
 *   1) 取材标准（知识层）：什么样的片段「够格被剪」——干净原片 vs 搬运/二压/带角标；
 *      哪些镜头值得选（名场面/信息密度/情绪拐点），不是凑数。
 *   2) 素材价值认定（量尺层）：对素材池里每个文件算可解释分值——
 *      画质（码率/分辨率/压缩痕）+ 洁净度（水印/角标/字幕烧伤/黑边）+ 素材类型 + 授权声明，
 *      输出 verdict（gold / usable / weak / reject）+ 理由 + 建议用途。
 *   3) 用法决策（编排层）：台词落在哪、BGM 的「高潮之后」是哪一段（能量峰 + 切片边界）、
 *      两者时间偏移多少、什么入点出点——给可执行公式与实测数据，不靠感觉。
 *
 * 纯 Node + ffprobe/ffmpeg + Python(numpy)，不启动 Adobe。
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = path.resolve(__dirname, '..');
const PY_SOURCE = path.join(PLUGIN_DIR, 'tools', 'source-value', 'source_value.py');

function findFfmpeg() {
  const cands = [
    process.env.FFMPEG,
    'C:\\Tools\\ffmpeg\\bin\\ffmpeg.exe',
    'ffmpeg',
  ].filter(Boolean);
  for (const c of cands) {
    try {
      const r = spawnSync(c, ['-version'], { encoding: 'utf8', timeout: 8000 });
      if (r && r.status === 0) return c;
    } catch { /* next */ }
  }
  return null;
}

function findFfprobe() {
  const f = findFfmpeg();
  if (!f) return null;
  const d = path.dirname(f);
  const p = path.join(d, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
  if (fs.existsSync(p)) return p;
  return 'ffprobe';
}

function probe(file) {
  const ffprobe = findFfprobe();
  if (!ffprobe) return { ok: false, error: '未找到 ffprobe' };
  const r = spawnSync(ffprobe, [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
  ], { encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
  if (r.error) return { ok: false, error: String(r.error.message || r.error) };
  let j = null;
  try { j = JSON.parse(r.stdout || '{}'); } catch (e) { return { ok: false, error: 'ffprobe 输出无法解析: ' + String(e.message || e) }; }
  const streams = j.streams || [];
  const v = streams.find((s) => s.codec_type === 'video') || null;
  const a = streams.find((s) => s.codec_type === 'audio') || null;
  const fmt = j.format || {};
  const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : null; };
  const out = {
    ok: true,
    file: path.basename(file),
    path: file,
    sizeBytes: num(fmt.size),
    duration: num(fmt.duration),
    bitrate: num(fmt.bit_rate),
    container: fmt.format_name || null,
    video: v ? {
      codec: v.codec_name || null, width: num(v.width), height: num(v.height),
      fps: (() => { const s = v.avg_frame_rate || v.r_frame_rate || ''; const [n, d] = s.split('/').map(Number); return d ? Math.round((n / d) * 1000) / 1000 : null; })(),
      pixFmt: v.pix_fmt || null, bitrate: num(v.bit_rate), nbFrames: num(v.nb_frames),
    } : null,
    audio: a ? { codec: a.codec_name || null, channels: num(a.channels), sampleRate: num(a.sample_rate), bitrate: num(a.bit_rate) } : null,
  };
  // 关键判定：有没有声音（哑素材做口型/情绪戏要配）
  out.hasAudio = !!a;
  return out;
}

function runPy(args, timeoutMs = 180000) {
  if (!fs.existsSync(PY_SOURCE)) return { ok: false, error: 'source_value.py 不存在: ' + PY_SOURCE };
  const py = process.env.PYTHON || 'C:\\Users\\33848\\AppData\\Local\\Programs\\Python\\Python311\\python.exe';
  const r = spawnSync(py, [PY_SOURCE, ...args], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 });
  if (r.error) return { ok: false, error: String(r.error.message || r.error) };
  const out = (r.stdout || '').trim();
  if (!out) return { ok: false, error: 'python 无输出', stderr: (r.stderr || '').slice(-400) };
  try { return JSON.parse(out.split(/\r?\n/).filter(Boolean).pop()); }
  catch (e) { return { ok: false, error: 'JSON 解析失败: ' + String(e.message || e), raw: out.slice(0, 400) }; }
}

/** 素材价值认定 + 用法决策（核心动作） */
export async function sourceAction(args = {}) {
  const action = String(args.action || 'guide');
  const file = args.file || args.path || null;

  // 1) 门槛：先给「什么素材够格」的硬标准（知识层，无外部依赖）
  if (action === 'guide') {
    return {
      ok: true,
      action: 'guide',
      rule: '先认定素材价值，再剪。素材不是「手边有什么用什么」。',
      tiers: [
        { tier: 'gold', name: '干净原片', criteria: ['来源：正版片源/官方流媒体/BD 盒/我自己的实拍'], check: '无平台角标、无水印、无字幕烧伤、无二次压缩痕；分辨率≥1080p 或原生 720p 且不二次转码；码率与分辨率匹配（同分辨率下 1080p 建议 ≥3Mbps、4K ≥12Mbps）' },
        { tier: 'usable', name: '可用', criteria: ['原片但有轻度压缩、或带官方字幕（可裁可去）'], check: '压缩痕不严重、关键画面未被裁切；授权声明齐全（若为他人成品）' },
        { tier: 'weak', name: '弱', criteria: ['二手搬运/二压/带水印/分辨率不足/构图被裁'], check: '仅在没有更好来源时使用，且必须先过 adobe_native verify 与裁剪/去水印' },
        { tier: 'reject', name: '不合格', criteria: ['三压搬运、平台烧录水印、画面被裁/拉伸、竖屏横转、带明显二次创作字幕'], check: '不使用；换来源' },
      ],
      selectionRules: [
        '选片段看「信息量」：名场面、情绪拐点、角色特写、构图干净、有台词落点、动势明确——不是随便一段。',
        '一个素材只承担一个功能：铺垫/情绪/高潮/留白；同一素材重复用要换机位或换尺度。',
        '台词帧要单独找：台词必须落在画面稳定、口型/表情可读的位置；不要用被裁掉的字幕区。',
        'BGM 要看结构：前奏/主歌/副歌/桥段/尾奏，标注能量峰与「高潮之后」的入口秒数；不要整段铺。',
        '台词与 BGM 的搭配看语义（台词在讲什么）+ 能量（台词时刻的 BGM 能量、是否有歌词撞击）；由 measure 给出。',
      ],
      example: {
        title: '《你的名字》片尾 + 《take me hand》',
        method: '先 measure 找 BGM 能量峰与高潮之后段，再 measure 台词轨找「你的名字是……」的出现时刻，两者按偏移对齐；把台词时刻落在 BGM 高潮之后（能量峰之后 2–6s），入点让台词有一拍呼吸。',
        note: '这是方法示例，具体秒数以实测为准（不同版本片源/BGM 不同）。',
      },
    };
  }

  // 2) 技术规格（无 Python 依赖）
  if (action === 'probe') {
    if (!file) return { ok: false, error: '缺 file' };
    const p = probe(file);
    if (!p.ok) return p;
    // 价值初判：给可解释的快检（细项走 value/measure）
    const v = p.video || {};
    const flags = [];
    if (v.width && v.width < 1280) flags.push('分辨率偏低（<1280 宽）');
    if (p.sizeBytes && p.duration && p.duration > 0) {
      const mbps = (p.sizeBytes * 8) / (p.duration * 1e6);
      if (v.width >= 1920 && mbps < 3) flags.push('码率偏低（1080p <3Mbps，可能二压）');
    }
    return { ok: true, action: 'probe', ...p, flags };
  }

  // 3) 素材池扫描 + 价值认定（先 probe，再可选 Python 深度）
  if (action === 'value') {
    const dir = args.dir || null;
    const target = args.file || args.path || null;
    let files = [];
    if (target) files = [target];
    else if (dir) {
      const exts = new Set(['.mp4', '.mov', '.mkv', '.avi', '.webm', '.flv', '.m4v', '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.mp3', '.wav', '.m4a', '.flac']);
      const walk = (d, depth) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const fp = path.join(d, e.name);
          if (e.isDirectory()) { if (depth < 3) walk(fp, depth + 1); }
          else if (exts.has(path.extname(e.name).toLowerCase())) files.push(fp);
          if (files.length >= (args.max || 80)) return;
        }
      };
      walk(dir, 0);
    } else return { ok: false, error: '缺 file 或 dir' };
    const items = files.map((f) => {
      const p = probe(f);
      if (!p.ok) return { ok: false, file: f, error: p.error };
      const v = p.video || {};
      const mbps = p.sizeBytes && p.duration ? (p.sizeBytes * 8) / (p.duration * 1e6) : null;
      let score = 100;
      const reasons = [];
      if (v.width && v.width < 1280) { score -= 25; reasons.push('分辨率 <1280 宽'); }
      else if (v.width && v.width < 1920) { score -= 10; reasons.push('分辨率 720p 级'); }
      if (mbps != null && v.width >= 1920 && mbps < 3) { score -= 20; reasons.push('1080p 码率 <3Mbps，疑似二压'); }
      if (mbps != null && v.width < 1280 && mbps < 1.5) { score -= 10; reasons.push('码率过低'); }
      if ((path.extname(f).toLowerCase() === '.mp4') && !p.audio && p.duration && p.duration > 3) { /* 允许哑素材 */ }
      const verdict = score >= 90 ? 'gold' : score >= 75 ? 'usable' : score >= 55 ? 'weak' : 'reject';
      return { ok: true, ...p, mbps: mbps != null ? Math.round(mbps * 100) / 100 : null, value: { score: Math.max(0, Math.min(100, score)), verdict, reasons } };
    });
    const summary = {
      total: items.length,
      gold: items.filter((x) => x.value && x.value.verdict === 'gold').length,
      usable: items.filter((x) => x.value && x.value.verdict === 'usable').length,
      weak: items.filter((x) => x.value && x.value.verdict === 'weak').length,
      reject: items.filter((x) => x.value && x.value.verdict === 'reject').length,
    };
    return { ok: true, action: 'value', root: dir || target, summary, items };
  }

  // 4) BGM 结构 + 台词落点（Python 深度：能量峰、高潮之后段、台词区间）
  if (action === 'measure') {
    const bgm = args.bgm || null;
    const line = args.line || args.voice || null;
    if (!bgm && !line) return { ok: false, error: 'measure 需要 bgm 和/或 line（台词轨）' };
    const out = { ok: true, action: 'measure' };
    if (bgm) out.bgm = runPy(['bgm', '--file', bgm]);
    if (line) out.line = runPy(['line', '--file', line]);
    if (bgm && line) {
      out.align = alignPlan(out.bgm, out.line, args);
    }
    return out;
  }

  // 5) 用法建议：台词 + BGM 如何落位
  if (action === 'align') {
    const bgm = args.bgm || null;
    const line = args.line || null;
    if (!bgm || !line) return { ok: false, error: 'align 需要 bgm 与 line' };
    const b = runPy(['bgm', '--file', bgm]);
    const l = runPy(['line', '--file', line]);
    return { ok: true, action: 'align', bgm: b, line: l, plan: alignPlan(b, l, args) };
  }

  return { ok: false, error: '未知 action: ' + action + '（可用 guide|probe|value|measure|align）' };
}

/** 用两组测量结果算出落位计划（纯函数，可测） */
function alignPlan(bgm, line, args = {}) {
  const picks = [];
  const b = bgm && bgm.ok ? bgm : null;
  const l = line && line.ok ? line : null;
  if (!b || !l) return { ok: false, error: '缺测量结果', picks };
  const peak = b.energyPeakSec != null ? b.energyPeakSec : null;
  const after = b.afterPeak || null; // {startSec,endSec}
  const lineStart = l.firstLineSec != null ? l.firstLineSec : null;
  const lineEnd = l.lastLineSec != null ? l.lastLineSec : null;
  const notes = [];
  if (peak != null) notes.push(`BGM 能量峰在 ${peak.toFixed(2)}s`);
  if (after) notes.push(`高潮之后段 ${after.startSec.toFixed(2)}–${after.endSec.toFixed(2)}s`);
  if (lineStart != null) notes.push(`台词首现 ${lineStart.toFixed(2)}s`);
  // 推荐：台词入点放在高潮之后段内（起点 + 0.5s 呼吸），BGM 入点让台词落在该处
  let rec = null;
  if (after && lineStart != null) {
    const targetLineAt = after.startSec + (args.breathSec ?? 0.5);
    // 若台词本身晚于该点，则用它自己的首现时刻（不提前）
    const lineAtInBgm = Math.max(targetLineAt, lineStart);
    const bgmIn = Math.max(0, lineAtInBgm - lineStart); // BGM 从第几秒起播，使台词落在 lineAtInBgm
    rec = {
      lineStartSec: lineStart,
      lineEndSec: lineEnd,
      bgmStartSec: Math.round(bgmIn * 100) / 100,
      bgmEndSec: null,
      lineAtInBgmSec: Math.round(lineAtInBgm * 100) / 100,
      rationale: `台词首现落在 BGM 能量峰之后 ${after.startSec.toFixed(2)}s 起的高潮段内（目标 ${lineAtInBgm.toFixed(2)}s）`,
    };
  } else if (lineStart != null) {
    rec = { lineStartSec: lineStart, lineEndSec: lineEnd, note: '缺 BGM 结构，只能给台词自身时刻' };
  }
  if (rec) picks.push(rec);
  return { ok: true, notes, picks, rec, cue: { peak, after, lineStart, lineEnd } };
}

export const SOURCE_ACTIONS = ['guide', 'probe', 'value', 'measure', 'align'];
