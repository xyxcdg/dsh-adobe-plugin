/**
 * lib/director.js —— 「像一个人在剪」的决策层（不是机械铺素材）
 *
 * 承接 lib/source.js 的素材价值认定，补上剪辑师真正在做的那三层判断：
 *   brief     把一句想法变成「剪辑构思」：主题、情绪弧（起承转合）、目标时长、
 *             必须找到的镜头清单、音频方案、以及容易被机器忽略的禁忌。
 *   pick      对一堆候选素材做取舍：入选 / 备选 / 淘汰，每条带理由（为什么用、为什么不用），
 *             并检查「情绪弧缺段」「素材重复」「长度不够」。
 *   assemble  把选定的镜头排成细到秒的时间线（EDL）：每镜的 in/out/时长/作用/转场/为何这样切；
 *             有 BGM 测量时，把高潮镜压在能量峰之后，并给最后置留呼吸（留白）的尾镜。
 *   critique  像审片一样挑自己的毛病：等长短切片、每拍都切、没有呼吸、素材重复、
 *             高潮被转场压住、台词被切点盖住。
 *
 * 纯函数 + node:child_process（只在需要测 BGM 时调 ffmpeg/Python），不依赖 Adobe。
 */

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = path.resolve(__dirname, '..');
const PY_SOURCE = path.join(PLUGIN_DIR, 'tools', 'source-value', 'source_value.py');

function runPy(args, timeoutMs = 180000) {
  if (!fs.existsSync(PY_SOURCE)) return { ok: false, error: 'source_value.py 不存在: ' + PY_SOURCE };
  const py = process.env.PYTHON || 'C:\\Users\\33848\\AppData\\Local\\Programs\\Python\\Python311\\python.exe';
  const r = spawnSync(py, [PY_SOURCE, ...args], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 });
  if (r.error) return { ok: false, error: String(r.error.message || r.error) };
  const out = (r.stdout || '').trim();
  if (!out) return { ok: false, error: 'python 无输出', stderr: (r.stderr || '').slice(-300) };
  try { return JSON.parse(out.split(/\r?\n/).filter(Boolean).pop()); }
  catch (e) { return { ok: false, error: 'JSON 解析失败: ' + String(e.message || e) }; }
}

const round2 = (x) => Math.round(x * 100) / 100;

// ─────────────────────────────── brief ───────────────────────────────
/**
 * 把一句想法（idea）展开成剪辑构思。
 * 不发明素材，只列「要靠剪辑解决什么」——需要哪些镜头、每段扛什么情绪。
 */
function buildBrief(args = {}) {
  const idea = String(args.idea || '').trim();
  if (!idea) return { ok: false, error: 'brief 需要 idea（一句想法，如：用《你的名字》剪一支 take me hand 的 40 秒片尾向短片）' };
  const target = Number(args.targetDuration || 0) || 40;
  const isTitle = /你的名字|君の名|kiminonawa/i.test(idea);

  // 4 段情绪弧（短视频通用）按目标时长分配「时长预算」，不是均分：
  // 起 20% / 承 30% / 转（高潮）30% / 合 20%；高潮段允许超拍、合段必须留白。
  const arc = [
    { beat: '起', role: 'establish', label: '建立', want: '一个「这是哪、谁、在干什么」的气息，画面干净、少动，让观众先安静下来', pct: 0.20 },
    { beat: '承', role: 'build', label: '蓄势', want: '关系与距离的镜头：两人靠近、擦肩、回头；节奏开始加快但仍压着', pct: 0.30 },
    { beat: '转', role: 'climax', label: '高潮', want: '整支片最想让人记住的一下：名场面 / 台词撞上 BGM 的能量峰之后，动作或情绪最大的一镜', pct: 0.30 },
    { beat: '合', role: 'afterglow', label: '余味', want: '不急着收：让画面和音乐一起落下来，尾镜要长、要静，留一段没话的空白', pct: 0.20 },
  ].map((a) => ({ ...a, durationSec: round2(target * a.pct) }));

  const needs = [
    '起：1 个广角/环境镜，最好有「呼吸感」的空镜（天空、街道、车站），不要带人声噪点',
    '承：2–3 个关系镜（靠近、回头、伸手），画面里两人要有距离变化',
    '转：1 个全场最有分量的镜头作为高潮（名场面/特写/动作最大那一帧），必须是干净原片里的帧，不要平台压缩版',
    '合：1–2 个收束镜，越静越好；最后一个镜头要能让人盯着看 2 秒以上（留白）',
    '台词（若有）：「你的名字是……」这类片尾台词，需要单独找到它在原片里的精确时间码',
  ];
  const audio = {
    plan: 'BGM 不用从头铺到尾：前奏可进来也可靠后，高潮镜压在高潮段，尾镜在尾音里慢慢淡出',
    steps: [
      '先 measure BGM 拿到 energyPeakSec 与 afterPeak（高潮之后段）',
      '台词落点对齐：让台词首现落在 afterPeak 起点后 0.3–0.8s（breathSec 默认 0.5）',
      '高潮镜的切点不要早于能量峰，宁可晚 0.1–0.2s 让画面「接住」音乐',
      '尾镜从高潮段结束处开始，至少留 1.5–2s 不打切',
    ],
  };
  const cautions = [
    '不要等长切片：每镜时长要有变化（1.2s→4s），等长 = 机械感',
    '不要每个鼓点都切：在高潮段才贴着拍点切，其余时段按「动作/视线」切（cut on action）',
    '不要用转场掩盖高潮：高潮处用硬切（hard cut），溶解只留给时间流逝',
    '不要重复用同一段素材凑时长；要复现就换景别/换入点',
    '不要把高光打在带水印/带字幕烧伤的搬运片上（先过 adobe_native verify）',
  ];
  return {
    ok: true, action: 'brief', idea, title: isTitle ? '《你的名字》片尾向短片' : '待定标题',
    theme: isTitle ? '错过—寻找—认出' : '由想法提炼',
    targetDurationSec: target,
    arc, needs, audio, cautions,
    nextSteps: ['source measure --bgm <bgm> --line <台词srt>', 'source pick --candidates <候选.json>', 'source assemble --picks <挑选后.json> --bgm <bgm>'],
  };
}

// ─────────────────────────────── pick ───────────────────────────────
/**
 * 从候选素材里挑：入选/备选/淘汰 + 理由；检查情绪弧缺段、重复、时长。
 * candidates: [{ id?, path, inSec?, outSec?, desc?, tags?:[], quality?:0-100, kind? }]
 * needs: [{ role:'establish'|'build'|'climax'|'afterglow', tags?:[] }]
 */
function pickShots(args = {}) {
  const cands = Array.isArray(args.candidates) ? args.candidates : [];
  if (!cands.length) return { ok: false, error: 'pick 需要 candidates 数组' };
  const needs = Array.isArray(args.needs) && args.needs.length ? args.needs
    : [{ role: 'establish' }, { role: 'build' }, { role: 'climax' }, { role: 'afterglow' }];
  const usedPaths = new Set();
  const scored = cands.map((c, i) => {
    const q = Number(c.quality);
    const quality = Number.isFinite(q) ? Math.max(0, Math.min(100, q)) : 70;
    const tags = Array.isArray(c.tags) ? c.tags : [];
    const len = Number.isFinite(Number(c.outSec)) && Number.isFinite(Number(c.inSec))
      ? Math.max(0, Number(c.outSec) - Number(c.inSec)) : null;
    // 基础分：质量为主，带时长适配（太短不够用、太长要裁）
    let score = quality;
    const reasons = [];
    if (len != null) {
      if (len < 0.8) { score -= 20; reasons.push('镜头不足 0.8s，基本只能当闪帧'); }
      else if (len < 1.2) { score -= 8; reasons.push('镜头偏短（<1.2s）'); }
      else if (len > 8) { score -= 4; reasons.push('单镜偏长（>8s），需要裁'); }
    }
    const wantTags = new Set();
    for (const n of needs) for (const t of (n.tags || [])) wantTags.add(t);
    const hit = tags.filter((t) => wantTags.has(t)).length;
    if (hit) { score += Math.min(12, hit * 6); reasons.push('命中需求标签 ' + tags.filter((t) => wantTags.has(t)).join('/')); }
    if (c.watermark || c.burnedSubs) { score -= 35; reasons.push('带水印/字幕烧伤——先过 adobe_native verify'); }
    return { ...c, _i: i, _score: Math.round(score), _len: len, _why: reasons };
  }).sort((a, b) => b._score - a._score);

  // 按需分配：每个 role 拿分最高且未用过的（同路径不同入点算不同镜头；同路径同入点算重复）
  const selected = [];
  const rejected = [];
  const taken = new Set();
  for (const n of needs) {
    // 角色默认要匹配：显式 tags 优先；否则用角色名本身当标签（establish/build/climax/afterglow）
    const needTags = (n.tags && n.tags.length) ? n.tags : [n.role];
    let best = null;
    let fallback = null;
    for (const s of scored) {
      if (taken.has(s._i)) continue;
      const tags = Array.isArray(s.tags) ? s.tags : [];
      if (s._score < 40) continue;
      const hasRoleTag = needTags.some((t) => tags.includes(t));
      if (hasRoleTag) {
        if (!best || s._score > best._score) best = s;
      } else if (tags.length === 0) {
        // 候选没打标签时只在没更好选择时兜底
        if (!fallback || s._score > fallback._score) fallback = s;
      }
    }
    if (!best) best = fallback;
    if (best) {
      taken.add(best._i);
      selected.push({
        ...best, role: n.role, score: best._score,
        why: [`入选为「${n.role}」：质量 ${best._score} 分`].concat(best._why),
        useNote: roleNote(n.role),
      });
    }
  }
  for (const s of scored) {
    if (taken.has(s._i)) continue;
    rejected.push({
      ...s, score: s._score,
      why: (s._score < 40 ? ['分数过低（<40）'] : ['本段需求已由更高分镜头占位']).concat(s._why),
    });
  }
  // 缺口检查
  const gaps = [];
  for (const n of needs) if (!selected.some((s) => s.role === n.role)) gaps.push('缺「' + n.role + '」镜头：needs 里这一段没找到合格候选');
  const dup = new Set(); const dupHit = [];
  for (const s of selected) { const k = s.path + '|' + (s.inSec ?? ''); if (dup.has(k)) dupHit.push(k); dup.add(k); }
  if (dupHit.length) gaps.push('同一镜头被选了两次：' + duplicateNoise(dupHit));
  return { ok: true, action: 'pick', selected, rejected, gaps, coverage: { needed: needs.length, filled: selected.length } };
}

function duplicateNoise(arr) { return arr.length === 1 ? arr[0] : `${arr[0]} 等 ${arr.length} 条`; }

function roleNote(role) {
  switch (role) {
    case 'establish': return '放在最前，压住气息；入点选动作开始前 0.3s，让画面「进来」';
    case 'build': return '放中间，按关系递进排列；切点落在动作上（伸手/回头）而不是鼓点';
    case 'climax': return '放在 BGM 能量峰之后 0.1–0.2s 切进；用硬切，不要转场；这一镜要留足 2.5s 以上';
    case 'afterglow': return '放最后，长度是前面镜头的 1.5–2 倍；结尾不要卡在鼓点上，留在音乐尾音里';
    default: return '按情绪弧放在合适位置';
  }
}

// ─────────────────────────────── assemble ───────────────────────────────
/**
 * 把选定镜头排成时间线（EDL）。有 BGM 测量时把高潮镜对齐能量峰之后，尾镜留白。
 * picks: [{ path, inSec, outSec, role?, desc? }]（按角色顺序：establish→build→climax→afterglow）
 * bgm: 可选路径；line: 可选路径（台词）
 */
function assemblePlan(args = {}) {
  const picks = Array.isArray(args.picks) ? args.picks : [];
  if (!picks.length) return { ok: false, error: 'assemble 需要 picks 数组（至少 1 镜）' };
  const bgmPath = args.bgm || null;
  const linePath = args.line || null;
  const bgm = bgmPath ? runPy(['bgm', '--file', bgmPath]) : null;
  const line = linePath ? runPy(['line', '--file', linePath]) : null;
  const peak = bgm && bgm.ok ? bgm.energyPeakSec : null;
  const after = bgm && bgm.ok ? bgm.afterPeak : null;
  const breath = Number.isFinite(Number(args.breathSec)) ? Number(args.breathSec) : 0.5;

  // 目标总时长：显式 targetDurationSec，或 BGM 时长，或按角色默认
  let target = Number.isFinite(Number(args.targetDurationSec)) ? Number(args.targetDurationSec) : null;
  if (!target && bgm && bgm.ok && bgm.durationSec) target = Number(bgm.durationSec);
  if (!target || target < 3) target = null;

  const roleDur = { establish: 2.2, build: 1.8, climax: 3.0, afterglow: 3.6 };
  // 先按角色默认长把每镜的可用长度算出来
  const raw = picks.map((p, i) => {
    const role = p.role || (i === 0 ? 'establish' : i === picks.length - 1 ? 'afterglow' : 'build');
    const inSec = Number.isFinite(Number(p.inSec)) ? Number(p.inSec) : 0;
    const outSec = Number.isFinite(Number(p.outSec)) ? Number(p.outSec) : inSec + (roleDur[role] || 2);
    const avail = Math.max(0.3, outSec - inSec);
    let dur = Number.isFinite(Number(p.targetDur)) ? Number(p.targetDur) : (roleDur[role] || 2);
    if (role === 'afterglow') dur = Math.max(dur, 2.4);
    return { p, role, inSec, avail, dur: Math.min(dur, avail) };
  });
  // 有目标总时长时：按可用镜头把时长填满（不超每镜可用素材）；不够就如实留缺口
  if (target) {
    let sum = raw.reduce((a, r) => a + r.dur, 0);
    // 目标比现有长 → 按比例放大（优先尾镜与高潮，保留节奏差）
    for (let pass = 0; pass < 3 && sum < target - 0.05; pass++) {
      const room = raw.reduce((a, r) => a + Math.max(0, r.avail - r.dur), 0);
      if (room < 0.05) break;
      const need = target - sum;
      const take = Math.min(need, room);
      for (const r of raw) {
        const avail = Math.max(0, r.avail - r.dur);
        if (avail <= 0) continue;
        const add = take * (avail / room);
        r.dur += Math.min(avail, add);
      }
      sum = raw.reduce((a, r) => a + r.dur, 0);
    }
    if (sum > target + 0.05) { // 目标比默认短 → 等比缩
      const k = target / sum;
      for (const r of raw) r.dur = Math.max(0.5, r.dur * k);
    }
  }

  // 落位：先用默认起点铺开
  let t = 0;
  const shots = raw.map((r, i) => {
    const s = {
      index: i + 1, source: r.p.path, desc: r.p.desc || null, role: r.role,
      inSec: round2(r.inSec), outSec: round2(r.inSec + r.dur), timelineStart: round2(t), durSec: round2(r.dur),
      transition: i === 0 ? 'cut' : (r.role === 'afterglow' ? 'dissolve' : 'hard-cut'),
      why: roleNote(r.role),
    };
    t += r.dur;
    return s;
  });

  // 对齐：有 BGM 时先算「台词要落在高潮之后段」的 lead-in，再校高潮镜
  const notes = [];
  let lead = 0;
  const lineStart = line && line.ok ? line.firstLineSec : null;
  if (after && peak != null) {
    const a0 = Number(after.startSec), a1 = Number(after.endSec);
    if (lineStart != null) {
      const targetLineAt = Math.min(a1 - 0.1, Math.max(a0, a0 + breath));
      if (lineStart >= a0 && lineStart <= a1) {
        notes.push(`台词首现 ${lineStart}s 已在高潮段（${a0}–${a1}s）内，无需前置`);
      } else if (lineStart < a0) {
        lead = Math.max(lead, round2(targetLineAt - lineStart));
        notes.push(`台词首现在 ${lineStart}s，早于高潮段——整体后置 ${lead}s 让台词落在 ${round2(lineStart + lead)}s（高潮段内）`);
      } else {
        notes.push(`台词首现 ${lineStart}s 晚于高潮段结束 ${a1}s——画面接不住这一段；建议换更早的台词或把 BGM 往后裁`);
      }
    }
    // 高潮镜：切点要落在能量峰之后 0.15s
    const climax = shots.find((s) => s.role === 'climax');
    if (climax) {
      const want = round2(peak + (args.peakOffsetSec ?? 0.15));
      const cur = climax.timelineStart + lead;
      if (cur < want) {
        const extra = round2(want - cur);
        const lineAfter = lineStart != null ? lineStart + lead + extra : null;
        // 加这段 lead 后台词仍在高潮段内才加，否则不加并如实说明
        if (lineAfter == null || (lineAfter >= a0 && lineAfter <= a1)) {
          lead = round2(lead + extra);
          notes.push(`高潮镜切点后移 ${extra}s 到 ${round2(climax.timelineStart + lead)}s（能量峰 ${peak}s + 0.15s）`);
        } else {
          notes.push(`高潮镜在 ${cur}s，早于能量峰 ${peak}s，但再后移会把台词推出高潮段——优先保台词，请人工取舍`);
        }
      } else {
        notes.push(`高潮镜切点在 ${cur}s，已在能量峰 ${peak}s 之后`);
      }
    }
  }
  if (lead > 0) {
    // lead-in 期间先不放画面（黑/前奏）；若总时长有目标，把画面内容压进 target-lead
    if (target) {
      const content = shots.reduce((a, s) => a + s.durSec, 0);
      const room = Math.max(1.5, target - lead);
      if (content > room + 0.05) {
        const k = room / content;
        for (const s of shots) { s.durSec = round2(Math.max(0.5, s.durSec * k)); s.outSec = round2(s.inSec + s.durSec); }
        notes.push(`画面内容压缩 ${Math.round((1 - k) * 100)}% 以在 ${target}s BGM 内完成（含 ${round2(lead)}s 前奏留白）`);
      }
    }
    let tt = lead;
    for (const s of shots) { s.timelineStart = round2(tt); tt += s.durSec; }
  }

  let audio = null;
  if (bgm && bgm.ok) {
    audio = {
      bgmInSec: 0, bgmPeakSec: peak, afterPeak: after,
      leadInSec: round2(lead) || 0,
      lineFirstSec: lineStart,
      lineInTimelineSec: lineStart != null ? round2(lineStart + lead) : null,
      note: 'BGM 从 0s 起播；画面从 leadInSec 之后开始。台词在时间线上的位置见 lineInTimelineSec（应在 afterPeak 段内）',
    };
  }
  const total = round2(shots.length ? shots[shots.length - 1].timelineStart + shots[shots.length - 1].durSec : 0);
  return {
    ok: true, action: 'assemble', totalDurationSec: total, targetDurationSec: target, leadInSec: round2(lead) || 0,
    shots, audio, notes,
    edl: shots.map((s) => `${s.index}. ${s.role} ${s.timelineStart}s–${round2(s.timelineStart + s.durSec)}s (${s.durSec}s) ${s.source} [${s.transition}]`),
    gaps: target && total < target - 0.1 ? [`素材不够填满目标 ${target}s（现有 ${total}s）——补镜头或降目标时长`] : [],
  };
}
// ─────────────────────────────── critique ───────────────────────────────
/**
 * 像审片一样挑毛病：机械感 / 节奏 / 重复 / 高潮与台词是否被压住。
 * shots: [{ source, durSec, role, timelineStart?, transition? }]
 */
function critiquePlan(args = {}) {
  const shots = Array.isArray(args.shots) ? args.shots : (args.plan && Array.isArray(args.plan.shots) ? args.plan.shots : []);
  if (!shots.length && args.shots && Array.isArray(args.shots.shots)) shots.push(...args.shots.shots);
  if (args.shots && args.shots.audio) { args = { ...args, bgmPeakSec: args.bgmPeakSec ?? args.shots.audio.bgmPeakSec, lineStartSec: args.lineStartSec ?? args.shots.audio.lineInTimelineSec }; }
  if (!shots.length) return { ok: false, error: 'critique 需要 shots 数组' };
  const flags = [];
  const durs = shots.map((s) => Number(s.durSec) || 0).filter((x) => x > 0);
  const mean = durs.reduce((a, b) => a + b, 0) / (durs.length || 1);
  const variance = durs.reduce((a, b) => a + (b - mean) ** 2, 0) / (durs.length || 1);
  const sd = Math.sqrt(variance);
  if (durs.length >= 3 && sd / (mean || 1) < 0.12) {
    flags.push({ level: 'high', code: 'equal-length', message: `每镜时长几乎一样（均值 ${round2(mean)}s，标准差 ${round2(sd)}s）——这是机器感的第一来源。`, fix: '至少让 3 个镜头时长不同：起短、承中、转长、尾最长。' });
  }
  if (shots.length >= 2) {
    const sorted = shots.map((s) => s.durSec || 0);
    if (sorted[sorted.length - 1] <= Math.max(...sorted.slice(0, -1))) {
      flags.push({ level: 'medium', code: 'tail-not-long', message: '最后一个镜头不比前面长——收尾没有留白。', fix: '尾镜拉到前面中位的 1.5–2 倍。' });
    }
  }
  const sources = shots.map((s) => s.source);
  const dupCount = sources.length - new Set(sources).size;
  if (dupCount > 0) flags.push({ level: 'high', code: 'repeat-source', message: `有 ${dupCount} 处重复使用同一素材（同一 path）。`, fix: '换入点/换景别，或删掉重复镜。' });
  const roles = new Set(shots.map((s) => s.role));
  for (const need of ['establish', 'build', 'climax', 'afterglow']) {
    if (!roles.has(need)) flags.push({ level: 'medium', code: 'arc-gap', message: `缺「${need}」段——情绪弧不完整。`, fix: '补一个该作用的镜头。' });
  }
  if (args.bgmPeakSec != null) {
    const c = shots.find((s) => s.role === 'climax');
    if (c && Number.isFinite(Number(c.timelineStart))) {
      const diff = Number(c.timelineStart) - Number(args.bgmPeakSec);
      if (diff < -0.05) flags.push({ level: 'high', code: 'climax-before-peak', message: `高潮镜起点 ${c.timelineStart}s 早于能量峰 ${args.bgmPeakSec}s（早了 ${round2(-diff)}s）——画面没接住音乐。`, fix: '把高潮切点后移到能量峰之后 0.1–0.2s。' });
    }
  }
  if (args.lineStartSec != null) {
    const l = Number(args.lineStartSec);
    for (const s of shots) {
      if (Number.isFinite(Number(s.timelineStart))) {
        const end = Number(s.timelineStart) + (Number(s.durSec) || 0);
        if (l > Number(s.timelineStart) && l < end - 0.3) {
          flags.push({ level: 'medium', code: 'cut-on-line', message: `台词首现在 ${l}s，正落在第 ${s.index} 镜内部——切点会盖到台词。`, fix: '把切点提前到台词前 ≥1s，或把整镜裁到台词结束之后。' });
          break;
        }
      }
    }
  }
  const high = flags.filter((f) => f.level === 'high').length;
  const verdict = high === 0 ? (flags.length ? '可用，有小毛病' : '像人剪的：节奏、弧线、收尾都成立') : '机械感/结构问题，先改再出片';
  return { ok: true, action: 'critique', verdict, flags, stats: { shotCount: shots.length, meanDurSec: round2(mean), sdDurSec: round2(sd) } };
}

// ─────────────────────────────── 入口 ───────────────────────────────
export async function directorAction(args = {}) {
  const action = String(args.action || 'brief');
  switch (action) {
    case 'brief': return buildBrief(args);
    case 'pick': return pickShots(args);
    case 'assemble': return assemblePlan(args);
    case 'critique': return critiquePlan(args);
    default: return { ok: false, error: '未知 action: ' + action + '（可用 brief|pick|assemble|critique）' };
  }
}

export const DIRECTOR_ACTIONS = ['brief', 'pick', 'assemble', 'critique'];
