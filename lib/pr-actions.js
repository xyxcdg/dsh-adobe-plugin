/**
 * @local/adobe — Premiere Pro 动作注册表（宿主侧）。
 *
 * 与 lib/actions.js（AE）同构：数据驱动 + ES3 模板 + 宿主侧预检。
 * 每个 PR 动作 = lib/pr-actions/<file>.jsx 里的一段函数体，
 * 由 buildPrActionCode 包上 HELPERS 并注入 var __P = {...}。
 *
 * 与 AE 的差别（PR DOM）：
 *   - 目标对象是 app.project.activeSequence / videoTracks / clips / markers，
 *     不是 comp/layer。
 *   - 执行体在“已经在运行的 Premiere”里通过 pymiere 执行（见 scripts/pr-runner.py），
 *     JSX 自己写结果文件，runner 不解析 stdout。
 *   - 部分能力（转场、razor）只能用 qe DOM，版本敏感 ⇒ 每个动作都 per-step try/catch
 *     并把失败条目如实回报，绝不整段抛出去。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PR_ACTION_DIR = path.join(HERE, 'pr-actions');

// PR 侧的公共助手（ES3）。所有模板可直接调用。
export const PR_HELPERS = String.raw`
function __prSeq() {
  var s = app.project.activeSequence;
  if (!s) throw new Error('没有活动序列：请先在 Premiere 里打开或新建一个序列');
  return s;
}
function __prIsArr(v) { return v && typeof v === 'object' && typeof v.length === 'number'; }
function __prWalk(item, out, depth) {
  if (!item || depth > 12) return;
  try {
    var kids = item.children;
    if (kids) {
      for (var i = 0; i < kids.numItems; i++) __prWalk(kids[i], out, depth + 1);
    } else if (item.getMediaPath) {
      out.push(item);
    }
  } catch (e) {}
}
function __prAllItems() {
  var out = [];
  __prWalk(app.project.rootItem, out, 0);
  return out;
}
// 注意：这里不能用正则折反斜杠 —— PR 的 eval 通道会把它收到的每个反斜杠再加一倍
// （实测：源文件里写一个反斜杠，运行期得到两个），于是「匹配一个反斜杠」的正则
// 实际变成「匹配两个反斜杠」，单个反斜杠的路径永远匹配不上，素材导入回读会在有素材时
// 报 inProject:0。字符码比较（92）不受这层加倍影响，AE / PR 两个宿主上都成立。
// 同理：整个 PR 模板与助手都不写反斜杠字面量（见 es3Literal 的说明）。
function __prNorm(p) {
  var s = String(p == null ? '' : p);
  var o = '';
  for (var i = 0; i < s.length; i++) { o += (s.charCodeAt(i) === 92) ? '/' : s.charAt(i); }
  return o.toLowerCase();
}
function __prFindItem(file) {
  var want = __prNorm(file);
  var items = __prAllItems();
  for (var i = 0; i < items.length; i++) {
    var mp = '';
    try { mp = items[i].getMediaPath(); } catch (e) {}
    if (mp && __prNorm(mp) === want) return items[i];
  }
  return null;
}
function __prEnsureItem(file) {
  var it = __prFindItem(file);
  if (it) return it;
  try { app.project.importFiles([String(file)], true, app.project.rootItem, false); } catch (e) {}
  return __prFindItem(file);
}
function __prOpenSeq(seq) {
  try { if (seq && seq.sequenceID) app.project.openSequence(seq.sequenceID); } catch (e) {}
}
function __prInList(v) { return __prIsArr(v) ? v : []; }
function __prNum(v, d) { var n = Number(v); return (isNaN(n) ? d : n); }
function __prApplyInOut(item, inS, outS) {
  try {
    if (inS != null) item.setInPoint(inS, 4);
    if (outS != null) { item.setOutPoint(outS, 4); }
    else { try { if (item.clearOutPoint) item.clearOutPoint(4); } catch (e2) {} }
  } catch (e) {}
}
function __prSeqEnd(seq) { try { return seq.end.seconds; } catch (e) { return null; } }

// —— 时间/轨道/片段定位（PR 的 ticks = 254016000000/秒）——
function __prTicks(sec) { return String(Math.round(Number(sec) * 254016000000)); }
function __prTime(sec) {
  var t = null;
  try { var s = app.project.activeSequence; if (s) t = s.getPlayerPosition(); } catch (e0) { t = null; }
  if (!t) { try { t = new Time(); } catch (e1) { t = null; } }
  if (!t) return null;
  try { t.seconds = Number(sec); } catch (e2) {
    try { t.ticks = __prTicks(sec); } catch (e3) { return null; }
  }
  return t;
}
function __prLc(v) { return String(v == null ? '' : v).toLowerCase(); }
function __prSeqEndSec(seq) {
  // 本机实测：seq.end 不是 Time 对象（无 .seconds/.ticks），而是一串 ticks 数字；
  // clip.end 却是 Time 对象。三条路都试，别只认一种形态。
  try {
    var e = seq.end;
    var sec = null;
    if (e && typeof e.seconds === 'number' && !isNaN(e.seconds)) sec = e.seconds;
    if (sec != null) return Number(sec.toFixed(3));
    var raw = null;
    if (typeof e === 'number') raw = e;
    else if (typeof e === 'string') raw = Number(e);
    else if (e) {
      try { if (e.ticks != null) raw = Number(e.ticks); } catch (eT) { raw = null; }
      if (raw == null || isNaN(raw)) raw = Number(String(e));
    }
    if (raw != null && !isNaN(raw)) return Number((raw / 254016000000).toFixed(3));
  } catch (e0) {}
  return null;
}
function __prTrack(kind, idx) {
  var seq = __prSeq();
  var coll = (String(kind) === 'a') ? seq.audioTracks : seq.videoTracks;
  var t = null;
  try { t = coll[idx]; } catch (e) { t = null; }
  if (!t) throw new Error('找不到' + (String(kind) === 'a' ? '音' : '视') + '频轨 ' + idx + '（序列可能没有这么多轨）');
  return t;
}
function __prClipAt(track, sec, tol) {
  var n = 0;
  try { n = track.clips.numItems; } catch (e) { return null; }
  var pad = (tol == null ? 0.02 : Number(tol));
  var best = null;
  for (var i = 0; i < n; i++) {
    var c = track.clips[i];
    var s = c.start.seconds, e = c.end.seconds;
    if (sec >= s - pad && sec <= e + pad) {
      if (!best || c.duration.seconds > best.duration.seconds) best = c;
    }
  }
  return best;
}
function __prFindComp(clip, want) {
  var key = __prLc(want);
  if (!clip || !key) return null;
  try {
    var comps = clip.components;
    for (var pass = 0; pass < 2; pass++) {
      for (var i = 0; i < comps.numItems; i++) {
        var c = comps[i];
        var dn = __prLc(c.displayName), mn = __prLc(c.matchName), ins = __prLc(c.instanceName);
        if (pass === 0 && (dn === key || mn === key || ins === key)) return c;
        if (pass === 1 && (dn.indexOf(key) >= 0 || mn.indexOf(key) >= 0 || ins.indexOf(key) >= 0)) return c;
      }
    }
  } catch (e) {}
  return null;
}
function __prPropAlias(comp, spec) {
  if (!comp || spec == null) return -1;
  var key = __prLc(spec), mn = __prLc(comp.matchName);
  if (mn === 'ae.adbe opacity' || mn.indexOf('opacity') >= 0) {
    if (key === 'opacity' || key === '不透明度') return 0;
  }
  if (mn === 'ae.adbe motion') {
    if (key === 'position' || key === '位置') return 0;
    if (key === 'scale' || key === '缩放') return 1;
    if (key === 'scalex' || key === 'scalewidth' || key === '缩放宽度') return 2;
    if (key === 'uniform' || key === '等比缩放') return 3;
    if (key === 'rotation' || key === '旋转') return 4;
    if (key === 'anchor' || key === 'anchorpoint' || key === '锚点') return 5;
  }
  return -1;
}
function __prCompProp(comp, want) {
  if (!comp) return null;
  var ps = null;
  try { ps = comp.properties; } catch (e0) { return null; }
  if (typeof want === 'number') { try { return ps[want] || null; } catch (e1) { return null; } }
  var key = __prLc(want);
  var idx = __prPropAlias(comp, want);
  if (idx >= 0) { try { return ps[idx] || null; } catch (e2) {} }
  try {
    for (var pass = 0; pass < 2; pass++) {
      for (var i = 0; i < ps.numItems; i++) {
        var dn = __prLc(ps[i].displayName);
        if (pass === 0 && dn === key) return ps[i];
        if (pass === 1 && dn.indexOf(key) >= 0) return ps[i];
      }
    }
  } catch (e3) {}
  return null;
}
function __prPropIndex(comp, prop) {
  try {
    var ps = comp.properties;
    for (var i = 0; i < ps.numItems; i++) {
      if (ps[i] === prop) return i;
      if (String(ps[i].displayName) === String(prop.displayName) && String(ps[i].getValue()) === String(prop.getValue())) return i;
    }
  } catch (e) {}
  return -1;
}
function __prResolveCP(clip, compSpec, propSpec) {
  if (!clip || propSpec == null) return null;
  var comp = null;
  if (compSpec != null && String(compSpec) !== '') {
    if (typeof compSpec === 'number') { try { comp = clip.components[compSpec]; } catch (e0) { comp = null; } }
    else comp = __prFindComp(clip, compSpec);
  } else {
    var pk = __prLc(propSpec);
    if (pk === 'opacity' || pk === '不透明度') comp = __prFindComp(clip, 'opacity');
    else if (pk === 'position' || pk === 'scale' || pk === 'rotation' || pk === 'anchor' || pk === 'scalex' || pk === 'uniform' || pk === 'scalewidth' || pk === '缩放' || pk === '位置' || pk === '旋转' || pk === '锚点') comp = __prFindComp(clip, 'motion');
  }
  if (!comp) {
    if (compSpec == null || String(compSpec) === '') {
      try {
        var cs = clip.components;
        for (var i = 0; i < cs.numItems; i++) {
          var hit = __prCompProp(cs[i], propSpec);
          if (hit) return { comp: cs[i], prop: hit };
        }
      } catch (e1) {}
    }
    return null;
  }
  var prop = __prCompProp(comp, propSpec);
  if (!prop) return null;
  return { comp: comp, prop: prop };
}
function __prResolveClip(track, index, atSec) {
  var n = 0;
  try { n = track.clips.numItems; } catch (e0) { return null; }
  if (index != null) {
    var ii = Number(index);
    if (isNaN(ii) || ii < 0 || ii >= n) return null;
    try { return { clip: track.clips[ii], index: ii }; } catch (e1) { return null; }
  }
  if (atSec != null) {
    var at = Number(atSec), best = -1, bestDur = -1, pad = 0.02;
    if (isNaN(at)) return null;
    for (var i = 0; i < n; i++) {
      try {
        var c = track.clips[i], s = Number(c.start.seconds), e2 = Number(c.end.seconds);
        if (at >= s - pad && at <= e2 + pad) {
          var d = e2 - s;
          if (best < 0 || d > bestDur) { best = i; bestDur = d; }
        }
      } catch (e3) {}
    }
    if (best >= 0) { try { return { clip: track.clips[best], index: best }; } catch (e4) {} }
  }
  return null;
}
function __prValIn(v) {
  if (v && typeof v === 'object') {
    if (typeof v.length === 'number') {
      var a = [];
      for (var i = 0; i < v.length; i++) a.push(Number(v[i]));
      return a;
    }
    if (v.x != null && v.y != null) {
      if (v.w != null && v.h != null) return [Number(v.x), Number(v.y), Number(v.w), Number(v.h)];
      if (v.z != null) return [Number(v.x), Number(v.y), Number(v.z)];
      return [Number(v.x), Number(v.y)];
    }
  }
  return v;
}
function __prValOut(v) { return __prValIn(v); }
function __prValEq(a, b, tol) {
  if (a && typeof a === 'object' && typeof a.length === 'number') {
    if (!(b && typeof b === 'object' && typeof b.length === 'number') || a.length !== b.length) return false;
    var t0 = (tol == null ? 0.0001 : tol);
    for (var i = 0; i < a.length; i++) if (!__prValEq(a[i], b[i], t0)) return false;
    return true;
  }
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= (tol == null ? 0.0001 : tol);
  return String(a) === String(b);
}
function __prInterpCode(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return (v === 0 || v === 1) ? v : null;
  var k = __prLc(v);
  if (k === 'linear') return 0;
  if (k === 'bezier' || k === 'ease' || k === 'smooth') return 1;
  return null;
}
function __prCompNames(clip) {
  var out = [];
  try {
    var comps = clip.components;
    for (var i = 0; i < comps.numItems; i++) out.push(String(comps[i].displayName == null ? '' : comps[i].displayName));
  } catch (e) {}
  return out;
}
function __prQe() {
  try { if (app.enableQE) app.enableQE(); } catch (e0) {}
  try { if (typeof qe !== 'undefined' && qe && qe.project) return qe.project.getActiveSequence(); } catch (e1) {}
  return null;
}
function __prFileSize(p) {
  try { var f = new File(String(p)); return f.exists ? Number(f.length) : -1; } catch (e) { return -1; }
}
function __prBool(v, d) {
  if (v == null) return d;
  if (typeof v === 'string') return !(v === '0' || v.toLowerCase() === 'false' || v === '');
  return !!v;
}
function __prSettingsBrief(st) {
  if (!st) return null;
  var o = {};
  try { o.width = st.videoFrameWidth; } catch (e0) {}
  try { o.height = st.videoFrameHeight; } catch (e1) {}
  try { o.frameRate = st.videoFrameRate; } catch (e2) {}
  try { o.audioSampleRate = Number(st.audioSampleRate.seconds); } catch (e3) {}
  try { o.maximumRenderQuality = !!st.maximumRenderQuality; } catch (e4) {}
  try { o.maximumBitDepth = !!st.maximumBitDepth; } catch (e5) {}
  return o;
}
function __prSeqList() {
  var out = [];
  try {
    var seqs = app.project.sequences;
    for (var i = 0; i < seqs.numSequences; i++) {
      var s = seqs[i];
      var rec = { index: i, name: String(s.name) };
      try { rec.sequenceID = String(s.sequenceID); } catch (e) {}
      try { var es = __prSeqEndSec(s); if (es != null) rec.durationSec = es; } catch (e2) {}
      out.push(rec);
    }
  } catch (e3) {}
  return out;
}
`;

export const PR_ACTIONS = [
  {
    name: 'pr.seq.build',
    file: 'seq-build.jsx',
    summary: '导入素材并按顺序建成一个序列（尊重每段 in/out；这是最可靠的一条装配路，生成后自动打开）',
    params: {
      name: 'string 序列名（必填）',
      clips: 'array [{file, in?, out?}] 按出场顺序；in/out 为秒，省略 out 则到素材结尾',
    },
    required: ['name', 'clips'],
  },
  {
    name: 'pr.seq.place',
    file: 'seq-place.jsx',
    summary: '把素材按显式 start 秒放到指定视频轨（卡点装配核心）：insert 插入或 overwrite 覆盖',
    params: {
      clips: 'array [{file, in?, out?, start}] start=秒；必填',
      track: 'number 视频轨序号，默认 0',
      mode: 'string insert|overwrite，默认 overwrite',
    },
    required: ['clips'],
  },
  {
    name: 'pr.seq.markers',
    file: 'seq-markers.jsx',
    summary: '在活动序列上批量打标记（卡点/段落锚点），可带名称、备注、颜色',
    params: {
      times: 'array 秒；必填',
      name: 'string 标记名，支持 {i} 占位序号；默认空',
      comments: 'string 备注；默认空',
      color: 'number 0-15 标记颜色索引；默认 -1 不改',
    },
    required: ['times'],
  },
  {
    name: 'pr.beat.markers',
    file: 'beat-markers.jsx',
    summary: '按 BPM/起始偏移自动生成节拍标记（卡点：先把拍点铺进时间线，再人工/自动对齐切点）',
    params: {
      bpm: 'number 必填',
      offset: 'number 第一拍秒，默认 0',
      count: 'number 打多少拍，默认 64',
      duration: 'number 序列时长上限（秒），超出即停；可选',
      name: 'string 标记名前缀，默认 "拍"',
    },
    required: ['bpm'],
  },
  {
    name: 'pr.seq.autocut',
    file: 'seq-autocut.jsx',
    summary: '在给定时间点对活动序列做 razor 切分（自动粗剪：先按拍点切开，再删/换段）',
    params: {
      times: 'array 秒；必填',
      track: 'number 只切该视频轨；省略=所有视频轨',
    },
    required: ['times'],
  },
  {
    name: 'pr.seq.transition',
    file: 'seq-transition.jsx',
    summary: '在给定时间点尝试加默认视频转场（qe DOM，版本敏感：逐点回报成功/失败，不整段失败）',
    params: {
      times: 'array 秒；必填',
      track: 'number 视频轨序号，默认 0',
      duration: 'number 转场时长秒，默认 0.5',
    },
    required: ['times'],
  },
  {
    name: 'pr.seq.export',
    file: 'seq-export.jsx',
    summary: '导出活动序列到文件（优先 exportAsMediaDirect，失败回落 app.encoder.encodeSequence）',
    params: {
      output: 'string 输出文件绝对路径（必填）',
      preset: 'string .epr 预设路径；省略用序列默认（可能失败，建议给）',
      workArea: 'number 0=整段 1=入出点，默认 0',
    },
    required: ['output'],
  },
  {
    name: 'pr.seq.exportPresets',
    file: 'seq-export-presets.jsx',
    summary: '列出本机可用的导出预设（.epr 绝对路径）：导出前先跑它拿到真实 preset，比猜默认预设可靠',
    params: {
      match: 'string 文件名包含的关键词（如 h264 / prores / png / match：不区分大小写）；可选',
      limit: 'number 最多返回几条，默认 200',
    },
    required: [],
  },
  {
    name: 'pr.seq.exportFrame',
    file: 'seq-export-frame.jsx',
    summary: '导出序列某一时刻的单帧 PNG（qe exportFramePNG；做封面/对比图/取色用）',
    params: {
      output: 'string PNG 绝对路径（必填）',
      atSec: 'number 时刻秒；省略取当前播放头',
    },
    required: ['output'],
  },
  {
    name: 'pr.seq.xml',
    file: 'seq-xml.jsx',
    summary: '导出序列为 FCP XML（给达芬奇/AE/其他 NLE 互通；也可当结构快照存档）',
    params: { output: 'string .xml 绝对路径（必填）' },
    required: ['output'],
  },
  {
    name: 'pr.seq.new',
    file: 'seq-new.jsx',
    summary: '新建序列：只走「从素材建序列」（继承素材分辨率/帧率）。空序列不支持 —— createNewSequence 会弹模态对话框卡死桥（实测）',
    params: {
      name: 'string 序列名（必填）',
      clips: 'array [{file, in?, out?}] 必填：按顺序进序列（没有素材就建不了，见 summary）',
      width: 'number 目标宽；可选（可能被 Premiere 拒绝，会如实回报）',
      height: 'number 目标高；可选',
    },
    required: ['name'],
  },
  {
    name: 'pr.seq.open',
    file: 'seq-open.jsx',
    summary: '按名字（或索引）打开工程里的某个序列并设为活动序列；名字不对会返回可用清单',
    params: {
      name: 'string 序列名；可选',
      index: 'number 序列索引（从 0）；可选',
    },
    required: [],
  },
  {
    name: 'pr.seq.import',
    file: 'seq-import.jsx',
    summary: '批量导入素材到工程/指定 bin（自动建 bin），并逐条回读是否真的进了工程',
    params: {
      files: 'array 素材绝对路径（必填）',
      bin: 'string 目标 bin 名；省略放根目录',
    },
    required: ['files'],
  },
  {
    name: 'pr.seq.settings',
    file: 'seq-settings.jsx',
    summary: '读/改序列设置（宽高、最大渲染质量/位深）；帧率类改动多数版本会失败，成功后回读比对并把没改上去的字段列出来',
    params: {
      width: 'number 目标宽；可选',
      height: 'number 目标高；可选',
      fps: 'number 目标帧率；可选（多数版本改不动，会如实回报）',
      maxRenderQuality: 'boolean 最大渲染质量；可选',
      maxBitDepth: 'boolean 最大位深；可选',
    },
    required: [],
  },
  {
    name: 'pr.seq.caption',
    file: 'seq-caption.jsx',
    summary: '从 SRT 建字幕轨（createCaptionTrack）：台词落地最省事的一条路，可指定起始偏移与字幕格式',
    params: {
      srt: 'string .srt 绝对路径（必填）',
      startAtSec: 'number 字幕轨起始偏移秒，默认 0',
      format: 'string subtitle|608|708，默认 subtitle',
    },
    required: ['srt'],
  },
  {
    name: 'pr.clip.trim',
    file: 'clip-trim.jsx',
    summary: '精修片段：按「轨道 + 时间点/索引」定位片段，改素材侧入出点（inSec/outSec）或按 moveSec 位移，前后时间都回读',
    params: {
      track: 'number 视频轨序号，默认 0',
      edits: 'array [{atSec|index, inSec?, outSec?, moveSec?}]（必填）',
    },
    required: ['edits'],
  },
  {
    name: 'pr.clip.remove',
    file: 'clip-remove.jsx',
    summary: '删片段：给 targets(atSec/index) 或 times（秒），可 ripple 前后合拢；逐条回报删了哪一段',
    params: {
      media: 'string video|audio，默认 video',
      track: 'number 轨道序号，默认 0',
      targets: 'array [{atSec|index}]；可选',
      times: 'array 秒；可选（与 targets 二选一）',
      ripple: 'boolean 后面片段是否前移合拢，默认 true',
    },
    required: [],
  },
  {
    name: 'pr.clip.speed',
    file: 'clip-speed.jsx',
    summary: '变速（qe DOM，版本敏感）：逐条尝试 setSpeed 并回读 getSpeed；失败会明说该版本没暴露，别当成成功',
    params: {
      targets: 'array [{atSec|index, speed}]（必填）',
      track: 'number 视频轨序号，默认 0',
    },
    required: ['targets'],
  },
  {
    name: 'pr.clip.disable',
    file: 'clip-disable.jsx',
    summary: '启用/禁用片段（对比版本、临时屏蔽某段）：逐条回读 disabled 真实值',
    params: {
      track: 'number 视频轨序号，默认 0',
      targets: 'array [{atSec|index}]；可选',
      times: 'array 秒；可选',
      disabled: 'boolean 默认 true（禁用）',
    },
    required: [],
  },
  {
    name: 'pr.audio.gain',
    file: 'audio-gain.jsx',
    summary: '音频增益与淡入淡出：在 Volume/Level 上写关键帧（dB 转线性），回读关键帧值与时间供校验',
    params: {
      track: 'number 音频轨序号，默认 0',
      db: 'number 目标增益分贝，默认 0（0=原音量，-6≈一半）',
      fadeInSec: 'number 淡入秒，默认 0',
      fadeOutSec: 'number 淡出秒，默认 0',
      atSec: 'number 只处理该时刻所在片段；省略=整轨所有片段',
      limit: 'number 最多处理几段，默认 50',
    },
    required: [],
  },
  {
    name: 'pr.project.save',
    file: 'project-save.jsx',
    summary: '保存工程（save 或 saveAs），回读工程真实路径',
    params: { path: 'string 另存为 .prproj 绝对路径；省略=原路径保存' },
    required: [],
  },
  {
    name: 'pr.seq.info',
    file: 'seq-info.jsx',
    summary: '只读检视活动序列：轨道数、每段剪辑的起止/时长/素材路径、序列标记（改之前先看）',
    params: {
      maxClips: 'number 每条轨最多返回几段，默认 200',
    },
    required: [],
  },
  {
    name: 'pr.project.info',
    file: 'project-info.jsx',
    summary: '工程只读总览：路径/活动序列/全部序列/素材与 bin 树（先看结构再改）',
    params: { maxItems: 'number 最多列几条素材/目录，默认 200' },
    required: [],
  },
  {
    name: 'pr.clip.inspect',
    file: 'clip-inspect.jsx',
    summary: '片段只读检视：组件（匹配名）、参数值/是否带关键帧/关键帧列表（改之前先看）',
    params: {
      track: 'number 轨道序号，默认 0',
      media: 'string video|audio，默认 video',
      index: 'number 片段索引（从 0）；与 atSec 二选一，默认 0',
      atSec: 'number 按序列时间点定位片段（秒）',
      includeKeys: 'boolean 是否列出关键帧，默认 true',
      maxKeys: 'number 每个参数最多列多少关键帧，默认 200',
    },
    required: [],
  },
  {
    name: 'pr.clip.transform',
    file: 'clip-transform.jsx',
    summary: '改片段基础变换并逐条回读：不透明度/位置/缩放(含等比)/旋转/锚点（对标 AE 图层变换）',
    params: {
      track: 'number 轨道序号，默认 0',
      media: 'string video|audio，默认 video',
      edits: 'array [{atSec|index, opacity?, position?:[x,y], anchor?:[x,y], scale?, scaleX?, uniform?, rotation?}]；必填',
    },
    required: ['edits'],
  },
  {
    name: 'pr.clip.prop',
    file: 'clip-prop.jsx',
    summary: '通用组件参数静态写入：内置变换或任意已添加效果参数，按组件/参数定位并回读校验',
    params: {
      track: 'number 轨道序号，默认 0',
      media: 'string video|audio，默认 video',
      index: 'number 片段索引；与 atSec 二选一，默认 0',
      atSec: 'number 按序列时间点定位片段（秒）',
      component: 'string|number 组件 matchName/显示名/索引；省略时按 property 别名推断（opacity/motion）',
      property: 'string|number 参数名/索引（motion 支持 position/scale/scaleX/uniform/rotation/anchor）',
      value: 'number|boolean|string|array|{x,y} 新值；必填',
    },
    required: ['property', 'value'],
  },
  {
    name: 'pr.clip.keyframes',
    file: 'clip-keyframes.jsx',
    summary: '通用参数关键帧：任意组件参数打 key（透明度淡入淡出、位置/缩放/旋转变换、效果参数），逐键回读',
    params: {
      track: 'number 轨道序号，默认 0',
      media: 'string video|audio，默认 video',
      index: 'number 片段索引；与 atSec 二选一，默认 0',
      atSec: 'number 按序列时间点定位片段（秒）',
      component: 'string|number 组件 matchName/显示名/索引；省略时按 property 别名推断',
      property: 'string|number 参数名/索引；必填',
      keys: 'array [{atSec|relSec, value, interp?}]；必填（relSec 相对片段 start）',
      interpolation: 'string linear|bezier|ease；默认不改（实测默认线性）',
      clear: 'boolean true=先清掉该参数已有动画再写，默认 false',
    },
    required: ['property', 'keys'],
  },
  {
    name: 'pr.effect.list',
    file: 'effect-list.jsx',
    summary: '列本机 qe 可添加的视频/音频效果名（pr.effect.add 的 name 来源，可关键词过滤）',
    params: {
      media: 'string video|audio，默认 video',
      match: 'string 名称关键词过滤（不区分大小写）；可选',
      limit: 'number 最多返回多少条，默认 500',
    },
    required: [],
  },
  {
    name: 'pr.effect.add',
    file: 'effect-add.jsx',
    summary: '给片段添加视频/音频效果（qe 路径），回读组件数量/名称；加了之后用 pr.clip.inspect 看参数',
    params: {
      name: 'string 效果名（从 pr.effect.list 查）；必填',
      track: 'number 轨道序号，默认 0',
      media: 'string video|audio，默认 video',
      index: 'number 片段索引；与 atSec 二选一，默认 0',
      atSec: 'number 按序列时间点定位片段（秒）',
    },
    required: ['name'],
  },
];

const BY_NAME = new Map(PR_ACTIONS.map((a) => [a.name, a]));
const _cache = new Map();

export function listPrActions() {
  return PR_ACTIONS.map((a) => ({ name: a.name, summary: a.summary, params: a.params, required: a.required }));
}
export function getPrAction(name) { return BY_NAME.get(String(name || '')) || null; }

function readTemplate(file) {
  const full = path.join(PR_ACTION_DIR, file);
  const st = fs.statSync(full);
  const hit = _cache.get(full);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit.code;
  const code = fs.readFileSync(full, 'utf8');
  _cache.set(full, { mtimeMs: st.mtimeMs, code });
  return code;
}

export function validatePrAction(name, params) {
  const meta = getPrAction(name);
  if (!meta) return { ok: false, error: `未知 PR 动作 "${name}"；可用：${PR_ACTIONS.map((a) => a.name).join(', ')}` };
  const p = params && typeof params === 'object' ? params : {};
  const missing = (meta.required || []).filter((k) => p[k] === undefined || p[k] === null);
  if (missing.length) return { ok: false, error: `PR 动作 ${name} 缺少必需参数：${missing.join(', ')}` };
  if (!fs.existsSync(path.join(PR_ACTION_DIR, meta.file))) return { ok: false, error: `PR 动作模板文件缺失：${meta.file}` };
  return { ok: true, meta };
}

// PR 专用字面量编码。
//
// 为什么不用 JSON.stringify：实测（2026-12-28，PR 26.5.1 + pymiere）eval 通道把它收到的
// 每个反斜杠再加一倍 —— 源文件里写一个反斜杠，运行期得到两个（字符码 92,92）。所以 JSX 里
// 任何反斜杠转义（折杠、转义引号、换行、u2028）到 ExtendScript 那边都不是它看起来的意思，
// 整个参数字面量会坏掉：含 Windows 路径的动作会写出非法 JSON，node 侧解析失败后报成
// 「未回传结果」，整条 PR 动作库对路径类返回值静默失效（2026-12-28 实测定位）。
//
// 于是这里手写编码器，保证输出里一个反斜杠都没有：
//   反斜杠           -> 正斜杠（路径反而更正确，ExtendScript 的 File()/路径比较都吃 /）
//   双引号/控制字符/U+2028-2029 -> String.fromCharCode(n) 拼接（不产生反斜杠）
// 单引号不用处理（字符串一律用双引号定界）。
function prStr(s) {
  const parts = [];
  let buf = "";
  const flush = () => { if (buf) { parts.push('"' + buf + '"'); buf = ""; } };
  for (const ch of String(s)) {
    const code = ch.codePointAt(0);
    if (code === 92) buf += "/";
    else if (code === 34 || code < 32 || code === 0x2028 || code === 0x2029) {
      flush();
      parts.push("String.fromCharCode(" + code + ")");
    } else buf += ch;
  }
  flush();
  if (!parts.length) return '""';
  return parts.length === 1 ? parts[0] : "(" + parts.join(" + ") + ")";
}

function es3Literal(v) {
  if (v === null || v === undefined) return "null";
  const t = typeof v;
  if (t === "number") return Number.isFinite(v) ? String(v) : "null";
  if (t === "boolean") return v ? "true" : "false";
  if (t === "string") return prStr(v);
  if (Array.isArray(v)) return "[" + v.map(es3Literal).join(", ") + "]";
  if (t === "object") return "{" + Object.keys(v).map((k) => prStr(k) + ": " + es3Literal(v[k])).join(", ") + "}";
  return prStr(String(v));
}

export function buildPrActionCode(name, params) {
  const meta = getPrAction(name);
  if (!meta) throw new Error(`未知 PR 动作 "${name}"`);
  const body = readTemplate(meta.file);
  return `${PR_HELPERS}
var __P = ${es3Literal(params && typeof params === 'object' ? params : {})};
return (function(){
${body}
})();
`;
}

export function buildPrStepsCode(steps, opts = {}) {
  const stopOnError = opts.stopOnError === false ? 'false' : 'true';
  const list = Array.isArray(steps) ? steps : [];
  if (!list.length) throw new Error('steps 为空');
  let code = `${PR_HELPERS}
var __stop = false;
var __steps = [];
`;
  list.forEach((st, i) => {
    const meta = getPrAction(st && st.name);
    if (!meta) throw new Error(`第 ${i + 1} 步是未知 PR 动作 "${st && st.name}"；可用：${PR_ACTIONS.map((a) => a.name).join(', ')}`);
    const v = validatePrAction(meta.name, st.params || {});
    if (!v.ok) throw new Error(`第 ${i + 1} 步 ${meta.name} 参数不合法：${v.error}`);
    const body = readTemplate(meta.file);
    code += `
if (!__stop) {
  var __P${i} = ${es3Literal(st.params || {})};
  try {
    var __r${i} = (function(){
var __P = __P${i};
${body}
    })();
    __steps.push({ action: ${JSON.stringify(meta.name)}, ok: true, result: __r${i} });
  } catch (e${i}) {
    __steps.push({ action: ${JSON.stringify(meta.name)}, ok: false, error: String((e${i} && e${i}.message) ? e${i}.message : e${i}) });
    if (${stopOnError}) __stop = true;
  }
}
`;
  });
  code += `
return { steps: __steps, stopped: __stop, count: __steps.length, failed: (function(){ var n = 0; for (var i = 0; i < __steps.length; i++) { if (!__steps[i].ok) n++; } return n; })() };
`;
  return code;
}
