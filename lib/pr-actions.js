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
function __prNorm(p) { return String(p == null ? '' : p).replace(/\\/g, '/').toLowerCase(); }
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
    name: 'pr.seq.info',
    file: 'seq-info.jsx',
    summary: '只读检视活动序列：轨道数、每段剪辑的起止/时长/素材路径、序列标记（改之前先看）',
    params: {
      maxClips: 'number 每条轨最多返回几段，默认 200',
    },
    required: [],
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

function es3Literal(v) {
  return JSON.stringify(v === undefined ? null : v)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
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
