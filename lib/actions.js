// lib/actions.js —— AE 高层动作库（对标成熟 AE 工具的高频操作）
// 设计要点：
// 1) 动作模板是独立 .jsx 文件，可直接编辑、不重编译宿主；运行时按 mtime 缓存读取。
// 2) 每个模板只依赖注入的 __P（参数对象）与助手函数（选层/找属性/模板字符串），
//    因此 AI 传 JSON 参数即可完成原本要手写几十行 ExtendScript 的操作。
// 3) 全部模板必须显式指定目标（comp / layers / all:true），不做“猜选中图层”——
//    无界面模式下没有选中态，猜出来的目标最容易改错东西。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ACTION_DIR = path.join(HERE, 'actions');

// ---------------------------------------------------------------- ExtendScript 侧助手
// 注意：ExtendScript 是 ES3，无 JSON / 无 forEach / 无 let。所有助手必须用 var + for。
export const HELPERS = String.raw`
function __findComp(key) {
  if (key === undefined || key === null || key === '') return null;
  var i, it;
  var num = app.project.numItems;
  if (typeof key === 'number' || /^\d+$/.test(String(key))) {
    var id = parseInt(String(key), 10);
    for (i = 1; i <= num; i++) { it = app.project.item(i); if (it instanceof CompItem && it.id === id) return it; }
  }
  var s = String(key);
  for (i = 1; i <= num; i++) { it = app.project.item(i); if (it instanceof CompItem && it.name === s) return it; }
  var low = s.toLowerCase();
  for (i = 1; i <= num; i++) { it = app.project.item(i); if (it instanceof CompItem && String(it.name).toLowerCase() === low) return it; }
  return null;
}
function __allComps() {
  var out = [];
  for (var i = 1; i <= app.project.numItems; i++) {
    var it = app.project.item(i);
    if (it instanceof CompItem) out.push(it);
  }
  return out;
}
function __targetComp(p) {
  var c = null;
  if (p && p.comp !== undefined && p.comp !== null && p.comp !== '') {
    c = __findComp(p.comp);
    if (!c) throw new Error('找不到合成 "' + p.comp + '"（可用 comp 传合成名或 id）');
  }
  if (!c && app.project.activeItem && app.project.activeItem instanceof CompItem) c = app.project.activeItem;
  if (!c) throw new Error('没有活动合成：请用 comp 参数指定合成名或 id（无界面模式下 activeItem 通常为空）');
  return c;
}
function __pickLayers(comp, p) {
  if (!comp) throw new Error('__pickLayers 需要 comp');
  var out = [], i, j, key, found;
  if (p && p.layers && p.layers.length) {
    for (i = 0; i < p.layers.length; i++) {
      key = p.layers[i]; found = null;
      if (typeof key === 'number') {
        for (j = 1; j <= comp.numLayers; j++) { if (comp.layer(j).index === key) { found = comp.layer(j); break; } }
      }
      if (!found) {
        for (j = 1; j <= comp.numLayers; j++) { if (comp.layer(j).name === String(key)) { found = comp.layer(j); break; } }
      }
      if (found) out.push(found);
    }
    if (out.length < p.layers.length && p.strict !== false) {
      throw new Error('有 ' + (p.layers.length - out.length) + ' 个图层没找到（可用 strict:false 忽略）');
    }
    return out;
  }
  if (p && p.all === true) {
    for (i = 1; i <= comp.numLayers; i++) out.push(comp.layer(i));
    return out;
  }
  for (i = 1; i <= comp.numLayers; i++) { if (comp.layer(i).selected) out.push(comp.layer(i)); }
  if (out.length) return out;
  throw new Error('请指定 layers:[...] 或 all:true（无界面模式没有选中图层）');
}
function __findProp(L, name) {
  var s = String(name), p = null, i;
  if (s.indexOf('/') >= 0) {
    var parts = s.split('/');
    p = L;
    for (i = 0; i < parts.length; i++) {
      if (!p) return null;
      try { p = p.property(parts[i]); } catch (e) { p = null; }
    }
    return p || null;
  }
  try { p = L.property(s); } catch (e0) { p = null; }
  if (p) return p;
  var map = {
    position: 'ADBE Position',
    scale: 'ADBE Scale',
    rotation: 'ADBE Rotate Z',
    opacity: 'ADBE Opacity',
    anchorpoint: 'ADBE Anchor Point',
    anchor: 'ADBE Anchor Point',
    orientation: 'ADBE Orientation',
    timeremapping: 'ADBE Time Remapping',
    'time remapping': 'ADBE Time Remapping'
  };
  var key = s.toLowerCase().replace(/[\s_\-]/g, '');
  var mn = map[key] || null;
  if (!mn) return null;
  try { p = L.property(mn); } catch (e1) { p = null; }
  if (p) return p;
  try { p = L.property('ADBE Transform Group').property(mn); } catch (e2) { p = null; }
  if (p) return p;
  try { p = L.property('ADBE Effect Parade').property(mn); } catch (e3) { p = null; }
  return p || null;
}
function __applyTemplate(tpl, i, name) {
  var s = String(tpl);
  s = s.replace(/\{i:(\d+)\}/g, function (m, w) {
    var n = String(i), wn = parseInt(w, 10);
    while (n.length < wn) n = '0' + n;
    return n;
  });
  s = s.replace(/\{i\}/g, String(i));
  s = s.replace(/\{name\}/g, String(name === undefined ? '' : name));
  return s;
}
// 路径统一成正斜杠（ExtendScript 的 File() 接受正斜杠；避免模板里写反斜杠正则）
function __fwd(p) {
  var s = String(p), out = '', c, BS = String.fromCharCode(92);
  for (var i = 0; i < s.length; i++) { c = s.charAt(i); out += (c === BS) ? '/' : c; }
  return out;
}
// 字符串 → ES3 安全字面量：图层名/字符集里可能有引号与反斜杠，直接拼进表达式会破句
function __lit(s) {
  var src = String(s === undefined || s === null ? '' : s), out = '"', c;
  for (var i = 0; i < src.length; i++) {
    c = src.charAt(i);
    if (c === '"' || c === '\\') out += '\\' + c;
    else if (c === '\r') out += '\\r';
    else if (c === '\n') out += '\\n';
    else out += c;
  }
  return out + '"';
}
function __layerInfo(L) {
  return {
    index: L.index, name: L.name, enabled: L.enabled, locked: L.locked, shy: L.shy,
    inPoint: L.inPoint, outPoint: L.outPoint, startTime: L.startTime,
    parent: L.parent ? L.parent.name : null
  };
}
// ============================================================ P0-2 回读断言
// 每个动作执行前/后各拍一次「工程 + 目标合成图层」快照，比对出 changed/diffs。
// 目的：AE 对「图层静默错位/属性没改上」不抛异常，只有回读能证明它真的改了。
// 全部 ES3：var + for，不用 forEach/let/JSON，每次读都 try 包裹。
function __miniSer(v) {
  if (v === null || v === undefined) return null;
  var t = typeof v;
  if (t === 'number') return isFinite(v) ? v : null;
  if (t === 'boolean' || t === 'string') return v;
  if (t === 'object') {
    if (v instanceof Array) {
      var a = [];
      for (var i = 0; i < v.length; i++) a.push(__miniSer(v[i]));
      return a;
    }
    var o = {};
    for (var k in v) { if (v.hasOwnProperty(k)) o[k] = __miniSer(v[k]); }
    return o;
  }
  return String(v);
}
function __sig(v) {
  if (v === null || v === undefined) return 'null';
  var t = typeof v;
  if (t === 'number') return String(v);
  if (t === 'boolean') return v ? 'true' : 'false';
  if (t === 'string') return 's:' + v;
  if (v instanceof Array) {
    var p = [];
    for (var i = 0; i < v.length; i++) p.push(__sig(v[i]));
    return '[' + p.join(',') + ']';
  }
  var ks = [];
  for (var k in v) { if (v.hasOwnProperty(k)) ks.push(k); }
  ks.sort();
  var q = [];
  for (var j = 0; j < ks.length; j++) q.push(ks[j] + '=' + __sig(v[ks[j]]));
  return '{' + q.join(',') + '}';
}
function __pval(p) {
  try {
    var v = p.value;
    if (v instanceof Array) {
      var a = [];
      for (var i = 0; i < v.length; i++) a.push(typeof v[i] === 'number' ? Math.round(v[i] * 1000) / 1000 : __miniSer(v[i]));
      return a;
    }
    if (typeof v === 'number') return Math.round(v * 1000) / 1000;
    return __miniSer(v);
  } catch (e) { return null; }
}
function __easeSig(p) {
  try {
    var n = p.numKeys;
    if (!n) return null;
    var out = [n];
    for (var i = 1; i <= n; i++) {
      var inf = 0, ouf = 0;
      try { var ei = p.keyInTemporalEase(i); if (ei && ei[0]) inf = Math.round(ei[0].influence); } catch (x1) {}
      try { var eo = p.keyOutTemporalEase(i); if (eo && eo[0]) ouf = Math.round(eo[0].influence); } catch (x2) {}
      out.push([inf, ouf]);
    }
    return out;
  } catch (e) { return null; }
}
function __layerDigest(L) {
  var d = { name: null, enabled: null, inPoint: null, outPoint: null, startTime: null, parent: null };
  try { d.name = L.name; } catch (e0) {}
  try { d.enabled = L.enabled; } catch (e1) {}
  try { d.inPoint = Math.round(L.inPoint * 1000) / 1000; } catch (e2) {}
  try { d.outPoint = Math.round(L.outPoint * 1000) / 1000; } catch (e3) {}
  try { d.startTime = Math.round(L.startTime * 1000) / 1000; } catch (e4) {}
  try { d.parent = L.parent ? L.parent.name : null; } catch (e5) {}
  var names = ['Position', 'Scale', 'Rotation', 'Opacity', 'Anchor Point', 'Rotate Y', 'Rotate X'];
  var keys = ['position', 'scale', 'rotation', 'opacity', 'anchorPoint', 'rotateY', 'rotateX'];
  for (var i = 0; i < names.length; i++) {
    try {
      var p = L.property('ADBE Transform Group').property(names[i]);
      d[keys[i]] = __pval(p);
      var ez = __easeSig(p);
      if (ez) d[keys[i] + '@ease'] = ez;
      var ex = '';
      try { ex = String(p.expression); } catch (e6) { ex = ''; }
      if (ex) d[keys[i] + '@expr'] = ex.length > 200 ? ex.substring(0, 200) : ex;
    } catch (e7) {}
  }
  try {
    if (L.sourceText) {
      var tdp = L.property('ADBE Text Properties').property('ADBE Text Document');
      // 文字层上的「Source Text 表达式」不在 .value 里，专门单独记 —— 否则 text.scramble 这类
      // 只写表达式的动作会被误判成「没改动」（真机验证时确实出现 verify.changed=false）。
      try { var tex = String(tdp.expression); if (tex) d.textExpr = tex.length > 120 ? tex.substring(0, 120) : tex; } catch (eTx) {}
      var doc = tdp.value;
      d.text = String(doc.text);
      d.font = String(doc.font);
      d.fontSize = Math.round(doc.fontSize * 100) / 100;
      try { d.fillColor = __miniSer(doc.fillColor); } catch (e8) {}
      try { d.strokeColor = __miniSer(doc.strokeColor); } catch (e9) {}
      try { d.strokeWidth = doc.strokeWidth; } catch (e10) {}
      try { d.tracking = doc.tracking; } catch (e11) {}
    }
  } catch (e12) {}
  try {
    var anim = L.property('ADBE Text Properties').property('ADBE Text Animators');
    if (anim) d.animators = anim.numProperties;
  } catch (e13) {}
  try { d.effects = L.property('ADBE Effect Parade').numProperties; } catch (e14) {}
  try { d.masks = L.property('ADBE Mask Parade').numProperties; } catch (e15) {}
  // 形状层：矢量路径关键帧数也不在图层属性里，要单独记，否则 shape.morph 同样被判「没改动」
  try {
    var rv = L.property('ADBE Root Vectors Group');
    if (rv) {
      var shapeKeyTotal = 0, shapePaths = 0;
      for (var vi = 1; vi <= rv.numProperties; vi++) {
        var vg = rv.property(vi);
        var inner = null;
        try { inner = vg.property('ADBE Vectors Group'); } catch (ev0) { inner = null; }
        if (!inner) continue;
        for (var vj = 1; vj <= inner.numProperties; vj++) {
          var vc = inner.property(vj);
          var vmn = '';
          try { vmn = vc.matchName; } catch (ev1) { vmn = ''; }
          if (vmn === 'ADBE Vector Shape - Group' || vmn === 'ADBE Vector Shape - Rect' || vmn === 'ADBE Vector Shape - Ellipse') {
            try {
              var vsp = vc.property('ADBE Vector Shape');
              shapeKeyTotal += (vsp.numKeys || 0);
              shapePaths++;
            } catch (ev2) {}
          }
        }
      }
      if (shapePaths) { d.shapePaths = shapePaths; d.shapeKeys = shapeKeyTotal; }
    }
  } catch (e17b) {}
  try {
    var mp = L.property('ADBE Mask Parade');
    var mks = [];
    for (var mi = 1; mi <= mp.numProperties; mi++) { mks.push(mp.property(mi).property('ADBE Mask Shape').numKeys || 0); }
    if (mks.length) d.maskShapeKeys = mks;
  } catch (e17) {}
  try {
    if (L.timeRemapEnabled) {
      var trp = L.property('ADBE Time Remapping');
      var trs = [], trv = [];
      for (var kt = 1; kt <= trp.numKeys; kt++) {
        trs.push(Math.round(trp.keyTime(kt) * 1000) / 1000);
        trv.push(Math.round(trp.keyValue(kt) * 1000) / 1000);
      }
      d.timeRemap = { keys: trp.numKeys, times: trs, values: trv };
    }
  } catch (e16) {}
  return d;
}
function __projSnap() {
  var s = { numItems: 0, comps: [] };
  try {
    var pr = app.project;
    s.numItems = pr.numItems;
    for (var i = 1; i <= pr.numItems; i++) {
      var it = pr.item(i);
      if (it && it.typeName === 'Composition') s.comps.push(it.name);
    }
  } catch (e) {}
  return s;
}
function __snapComp(comp, P) {
  var snap = { layers: [], fallback: false };
  var picked = null;
  // 真机教训（2026-12-27）：未显式给 layers/all 时，__pickLayers 会退回「选中图层」，
  // 而 AE 新建图层会自动改变选中集 —— 于是 pre 拍的是旧选中层、post 拍的是新选中层，
  // 造成 layerCountDelta=0 / added=[] 这种「明明加了层却说没变」的假回读。
  // 现在只在显式指定目标时按目标拍；否则一律拍全合成，保证 pre/post 可比。
  var explicit = !!(P && ((P.layers && P.layers.length) || P.all === true));
  if (explicit) { try { picked = __pickLayers(comp, P); } catch (e0) { picked = null; } }
  if (picked && picked.length) {
    for (var i = 0; i < picked.length; i++) {
      try { snap.layers.push({ index: picked[i].index, digest: __layerDigest(picked[i]) }); } catch (e1) {}
    }
    return snap;
  }
  snap.fallback = true;
  try {
    for (var j = 1; j <= comp.numLayers; j++) {
      var L = comp.layer(j);
      snap.layers.push({ index: L.index, digest: __layerDigest(L) });
    }
  } catch (e2) {}
  return snap;
}
function __diffSnap(a, b) {
  var res = { applicable: true, changed: false, layerCountDelta: 0, added: [], removed: [], changedLayers: [] };
  if (!a || !b) { res.applicable = false; return res; }
  res.layerCountDelta = b.layers.length - a.layers.length;
  var mapA = {}, mapB = {}, i, k;
  for (i = 0; i < a.layers.length; i++) mapA[a.layers[i].index] = a.layers[i];
  for (i = 0; i < b.layers.length; i++) mapB[b.layers[i].index] = b.layers[i];
  for (k in mapB) {
    if (mapB.hasOwnProperty(k) && !mapA.hasOwnProperty(k)) { res.added.push(mapB[k].digest.name || ('#' + k)); res.changed = true; }
  }
  for (k in mapA) {
    if (mapA.hasOwnProperty(k) && !mapB.hasOwnProperty(k)) { res.removed.push(mapA[k].digest.name || ('#' + k)); res.changed = true; }
  }
  for (k in mapA) {
    if (!mapA.hasOwnProperty(k) || !mapB.hasOwnProperty(k)) continue;
    var da = mapA[k].digest, db = mapB[k].digest, fields = [];
    for (var f in db) {
      if (!db.hasOwnProperty(f)) continue;
      var va = (da[f] === undefined ? null : da[f]);
      var vb = (db[f] === undefined ? null : db[f]);
      if (__sig(va) !== __sig(vb)) fields.push({ field: f, from: va, to: vb });
    }
    if (fields.length) { res.changedLayers.push({ layer: db.name || ('#' + k), fields: fields }); res.changed = true; }
  }
  return res;
}
function __projDiff(a, b) {
  var res = { itemsDelta: 0, addedComps: [], removedComps: [], changed: false };
  if (!a || !b) return res;
  res.itemsDelta = b.numItems - a.numItems;
  var setA = {}, setB = {}, i, k;
  for (i = 0; i < a.comps.length; i++) setA[a.comps[i]] = true;
  for (i = 0; i < b.comps.length; i++) setB[b.comps[i]] = true;
  for (k in setB) { if (setB.hasOwnProperty(k) && !setA.hasOwnProperty(k)) res.addedComps.push(k); }
  for (k in setA) { if (setA.hasOwnProperty(k) && !setB.hasOwnProperty(k)) res.removedComps.push(k); }
  if (res.itemsDelta !== 0 || res.addedComps.length || res.removedComps.length) res.changed = true;
  return res;
}
function __buildVerify(pre, post, preProj, postProj, preErr, postErr, P) {
  var v = { checked: true, changed: false };
  if (!pre || !post) {
    v.kind = 'project'; v.applicable = false;
    var pd = __projDiff(preProj, postProj);
    v.project = pd; v.changed = !!pd.changed;
    v.note = '该动作不针对具体合成（如 comp.create）或无法定位目标合成，只做工程级差异校验';
    if (postErr) v.targetError = postErr;
    return v;
  }
  v.kind = 'layers'; v.applicable = true;
  var d = __diffSnap(pre, post);
  v.diffs = d.changedLayers; v.added = d.added; v.removed = d.removed;
  v.layerCountDelta = d.layerCountDelta; v.changed = d.changed;
  if (pre.fallback || post.fallback) v.fallback = true;
  var pd2 = __projDiff(preProj, postProj);
  if (pd2.changed) { v.project = pd2; v.changed = true; }
  if (!v.changed) v.note = '未检测到图层属性变化（可能幂等重复应用，或该动作只改工程结构）';
  return v;
}
`;

// ---------------------------------------------------------------- 动作清单
// params 的 required 用于 dryRun 预检：缺参数在宿主侧就报错，不用等 AE 冷启动 50 秒。
export const ACTIONS = [
  {
    name: 'comp.create', file: 'comp-create.jsx',
    summary: '新建合成；可直接指定尺寸/时长/帧率/背景色',
    params: { name: 'string', width: 'number', height: 'number', duration: 'number(秒)', frameRate: 'number', bgColor: '[r,g,b] 0-255', pixelAspect: 'number' },
    required: [],
  },
  {
    name: 'layer.stagger', file: 'layer-stagger.jsx',
    summary: '批量错帧：让一批图层依次延迟出现（序列动画基础）',
    params: { comp: '合成名或id', layers: '图层名/index 数组', all: 'bool', frames: 'number 步长(帧)', ms: 'number 步长(毫秒)', unit: '"frames"|"ms"', reverse: 'bool' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'layer.offset', file: 'layer-offset.jsx',
    summary: '序列排布：按顺序首尾相接（可留 gap），做逐条串联时间线',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', gap: 'number 秒', startAt: 'number 秒', useOwnDuration: 'bool', duration: 'number 秒' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'layer.trim', file: 'layer-trim.jsx',
    summary: '裁剪图层到指定时间区间 / 工作区 / 整个合成（保留效果与动画）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', in: 'number 秒', out: 'number 秒', mode: '"trim"|"toWorkArea"|"toComp"' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'layer.rename', file: 'layer-rename.jsx',
    summary: '批量重命名：正则替换或 {i}/{i:2}/{name} 模板',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', pattern: '正则', replacement: 'string', template: 'string', flags: 'string' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'layer.precomp', file: 'layer-precomp.jsx',
    summary: '把一批图层预合成（分组/隔离/复用），可指定是否携带所有属性',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', name: '新合成名', moveAllAttributes: 'bool' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'prop.ease', file: 'prop-ease.jsx',
    summary: '批量时间缓动：一批图层的多个属性统一设置缓入缓出与影响力',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', props: '属性名数组', influence: 'number 0-100', speed: 'number', which: '"both"|"in"|"out"' },
    required: ['influence'], oneOf: [['layers', 'all']],
  },
  {
    name: 'prop.expression', file: 'prop-expression.jsx',
    summary: '批量写/读/清表达式；表达式里可用 {i}/{name} 占位符',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', props: '属性名数组', expression: 'string', mode: '"set"|"clear"|"read"', enable: 'bool' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'prop.align', file: 'prop-align.jsx',
    summary: '关键帧对齐：吸附到帧网格/秒网格，取整方式可选',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', props: '属性名数组', grid: '"frame"|"second"|number', mode: '"round"|"floor"|"ceil"', offset: 'number 秒' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'time.remap', file: 'time-remap.jsx',
    summary: '时间重映射：整段变速 / 冻结帧 / 自定义映射点',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', mode: '"speed"|"freeze"|"custom"', speed: 'number>0', freezeAt: 'number 秒', custom: '[{t,value}]' },
    required: ['mode'], oneOf: [['layers', 'all']],
  },
  {
    name: 'asset.replace', file: 'asset-replace.jsx',
    summary: '批量替换素材（换镜头/贴图/音频），保留效果与动画',
    params: { comp: '合成名或id(可选)', targets: '[{layer,path}]', layers: '数组', all: 'bool', path: '文件路径', fixExpression: 'bool' },
    required: [],
  },
  {
    name: 'text.batch', file: 'text-batch.jsx',
    summary: '批量改文本层：items[{layer,text}] 精确指定，或 text/find 模板批量套',
    params: { comp: '合成名或id', items: '[{layer,text}]', layers: '数组', all: 'bool', text: 'string 模板', find: 'string', replace: 'string' },
    required: [],
  },
  {
    name: 'render.queue', file: 'render-queue.jsx',
    summary: '把合成加入渲染队列（可指定输出路径与 OM 模板；真正渲染建议用 adobe_ae_render）',
    params: { comp: '合成名或id', comps: '合成数组', outputPath: 'string', template: 'OM 模板名', renderNow: 'bool' },
    required: [],
  },
  {
    name: 'marker.add', file: 'marker-add.jsx',
    summary: '批量加合成标记（标节拍点/剪辑点），可带时长与颜色标签',
    params: { comp: '合成名或id', markers: '[{time,comment,duration,label}]', times: 'number 数组', comment: 'string' },
    required: [],
  },
  {
    name: 'ease.preset', file: 'ease-preset.jsx',
    summary: '时间缓动预设：linear/smooth/snappy/easein/easeout/softin/softout/smoothsoft/hold 一键套用',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', props: '属性名数组', preset: 'string', influence: 'number 0-100', speed: 'number' },
    required: ['preset'], oneOf: [['layers', 'all']],
  },
  {
    name: 'expression.library', file: 'expression-library.jsx',
    summary: '表达式预设库：wiggle/loopOut/follow/autoorient/bounceIn 等一键写入',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', props: '属性名数组', preset: 'string', options: 'object{freq,amp,type,...}', target: '跟随目标层名' },
    required: ['preset'], oneOf: [['layers', 'all']],
  },
  {
    name: 'ease.curve', file: 'ease-curve.jsx',
    summary: '关键帧间过冲缓动表达式：sine/expo/back/elastic/bounce 曲线',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', props: '属性名数组', curve: 'string', overshoot: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'shape.create', file: 'shape-create.jsx',
    summary: '形状图层生成：矩形/椭圆/星形/多边形，含填充描边',
    params: { comp: '合成名或id', shape: '"rect"|"ellipse"|"star"|"polygon"', size: '[w,h] 或 半径', position: '[x,y]', points: 'number', innerRadius: 'number', rotation: 'number', roundness: 'number', fill: 'bool', fillColor: '[r,g,b]', strokeColor: '[r,g,b]', strokeWidth: 'number', name: 'string' },
    required: ['shape'],
  },
  {
    name: 'shape.trimpath', file: 'shape-trimpath.jsx',
    summary: '描边生长动画：给形状的每个组加 Trim Paths（0→100 生长）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', from: 'number 0-100', to: 'number 0-100', start: '秒', end: '秒', reverse: 'bool', offset: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'layer.array', file: 'layer-array.jsx',
    summary: '阵列复制：直线/网格/圆形排布（可朝外旋转）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', count: 'number', layout: '"line"|"grid"|"circle"', dx: 'number', dy: 'number', cols: 'number', radius: 'number', faceOut: 'bool' },
    required: ['count'], oneOf: [['layers', 'all']],
  },
  {
    name: 'text.animator', file: 'text-animator.jsx',
    summary: '文字动画预设：typewriter/fadeIn/scalePop/slideUp 逐字入场',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', preset: '"typewriter"|"fadeIn"|"scalePop"|"slideUp"', start: '秒', end: '秒', amount: 'number', smoothness: 'number 0-100' },
    required: ['preset'], oneOf: [['layers', 'all']],
  },
  {
    name: 'data.driven', file: 'data-driven.jsx',
    summary: '数据驱动批量文字层：rows 数据 + template 模板生成一排图层',
    params: { comp: '合成名或id', rows: '[{text,x,y,...}]', template: 'object{text,position,fontSize,color,spacing}', spacing: 'number', name: '前缀' },
    required: ['rows'],
  },
  {
    name: 'null.control', file: 'null-control.jsx',
    summary: '空对象控制器：新建 null 并把指定层父子绑定到它',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', name: 'string', position: '[x,y]', threeD: 'bool' },
    required: [],
  },
  {
    name: 'mask.create', file: 'mask-create.jsx',
    summary: '批量蒙版：矩形/椭圆/自定义路径，含羽化/不透明度/模式',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', mask: '"rect"|"ellipse"|"path"', rect: '[x,y,w,h]', points: '[[x,y],...]', closed: 'bool', feather: 'number', opacity: 'number', mode: 'string', inverted: 'bool' },
    required: ['mask'], oneOf: [['layers', 'all']],
  },
  {
    name: 'audio.keys', file: 'audio-keys.jsx',
    summary: '音频振幅转关键帧（Convert Audio to Keyframes），可 link 到目标属性',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', name: 'string', targetLayers: '数组', targetProp: 'string', scale: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'camera.rig', file: 'camera-rig.jsx',
    summary: '3D 相机 + 空对象控制架（可自动 lookAt 目标点）',
    params: { comp: '合成名或id', name: 'string', zoom: 'number', position: '[x,y,z]', target: '[x,y,z]', controller: 'bool', controllerPosition: '[x,y,z]' },
    required: [],
  },
  {
    name: 'text.style', file: 'text-style.jsx',
    summary: '文字样式工艺：填充/描边/投影/外发光/字距/行距/对齐/大小写，含 title/caption/glow/outline/minimal 预设',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', preset: '"title"|"caption"|"glow"|"outline"|"minimal"', font: 'string', fontSize: 'number', fill: '[r,g,b]|false', stroke: '[r,g,b]', strokeWidth: 'number', overFill: 'bool', tracking: 'number', leading: 'number', justify: '"left"|"center"|"right"|"full"', allCaps: 'bool', fauxBold: 'bool', fauxItalic: 'bool', baselineShift: 'number', hScale: 'number', vScale: 'number', shadow: '{color,opacity,distance,angle,size}', glow: '{color,opacity,size}' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'text.karaoke', file: 'text-karaoke.jsx',
    summary: '卡拉OK 逐字高亮（Text Animator + Range Selector，fill 扫过即亮 / band 移动窗口）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', highlight: '[r,g,b]', start: 'number', end: 'number', mode: '"fill"|"band"', bandWidth: 'number', ease: 'bool' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'text.caption', file: 'text-caption.jsx',
    summary: '批量底部居中「」台词字幕条（每个带淡入淡出，可选半透明底条）',
    params: { comp: '合成名或id', captions: '[{text,t,dur}]', font: 'string', fontSize: 'number', color: '[r,g,b]', yRatio: 'number', bracket: 'bool', bar: 'bool', barColor: '[r,g,b]', barOpacity: 'number', fade: 'number', tracking: 'number' },
    required: ['captions'],
  },
  {
    name: 'layer.strobe', file: 'layer-strobe.jsx',
    summary: '频闪/抽帧：flicker 不透明度按帧跳变 / decimate 挂 Posterize Time 降帧',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', mode: '"flicker"|"decimate"', intervalFrames: 'number', lo: 'number', hi: 'number', times: '数组', effectFps: 'number', maxKeys: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'transition.flash', file: 'transition-flash.jsx',
    summary: '白闪/色闪转场：满屏纯色层在指定时间点做 0→peak→0 透明度脉冲',
    params: { comp: '合成名或id', times: '数组', color: '[r,g,b]', peak: 'number', rampUp: 'number', rampDown: 'number', name: 'string' },
    required: ['times'],
  },
  {
    name: 'transform.motion', file: 'transform-motion.jsx',
    summary: '运镜/位移关键帧：punchIn 推近 / punchOut 拉回 / zoomOut 拉远 / drift 缓移 / shake 手持抖 / rotate 缓转',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', mode: '"punchIn"|"punchOut"|"zoomOut"|"drift"|"shake"|"rotate"', scaleFrom: 'number', scaleTo: 'number', dx: 'number', dy: 'number', rotFrom: 'number', rotTo: 'number', amp: 'number', freq: 'number', start: 'number', end: 'number', ease: 'bool' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'beat.sync', file: 'beat-sync.jsx',
    summary: '节拍驱动：把 times 时间点批量变成 scale 弹跳 / opacity 闪 / position 抖动关键帧脉冲',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', times: '数组', mode: '"scale"|"opacity"|"position"', amount: 'number', decay: 'number', base: 'number', ease: 'bool' },
    required: ['times'], oneOf: [['layers', 'all']],
  },
  {
    name: 'color.grade', file: 'color-grade.jsx',
    summary: '快速调色：亮度/对比度/饱和度/色调偏移（Tint），每个效果独立 try，缺失只记不抛',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', brightness: 'number', contrast: 'number', saturation: 'number', tintColor: '[r,g,b]', tintAmount: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'keying.chroma', file: 'keying-chroma.jsx',
    summary: '抠图/去背：Color Key 色键 + Spill Suppressor 溢色抑制（绿幕/蓝幕去底）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', keyColor: '[r,g,b]', tolerance: 'number', edgeThin: 'number', edgeFeather: 'number', spill: 'bool', spillColor: '[r,g,b]' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'keying.luma', file: 'keying-luma.jsx',
    summary: '抠图/去背：Luma Key 亮度键（按亮度抠黑底/白底），可 invert 反相',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', keyLuma: 'number', tolerance: 'number', edgeThin: 'number', edgeFeather: 'number', invert: 'bool' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'matte.track', file: 'matte-track.jsx',
    summary: '轨道遮罩：把指定 matte 图层设为各填充层的 Alpha/Luma 轨道遮罩（可自动把遮罩层移到正上方）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', matte: '遮罩层名或index', mode: '"alpha"|"luma"|"alphaInverted"|"lumaInverted"', move: 'bool' },
    required: ['matte'], oneOf: [['layers', 'all']],
  },
  {
    name: 'pip.layout', file: 'pip-layout.jsx',
    summary: '画中画：把图层缩放到指定比例并摆到画面某角/中央，可选描边底框',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', scale: 'number', corner: '"tl"|"tr"|"bl"|"br"|"c"', margin: 'number', border: 'bool', borderColor: '[r,g,b]', borderWidth: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'grade.filmic', file: 'grade-filmic.jsx',
    summary: '影调调节：Exposure 曝光 + Vibrance 自然饱和度 + Tint 色调，可独立开关',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', exposure: 'number', offset: 'number', gamma: 'number', vibrance: 'number', tintColor: '[r,g,b]', tintAmount: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'smooth.retime', file: 'smooth-retime.jsx',
    summary: '画面流畅：时间重映射变速 + 帧混合/像素运动（光学流）补帧',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', speed: 'number', mode: '"pixelmotion"|"framemix"|"off"', start: 'number', end: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'keyframe.shape', file: 'keyframe-shape.jsx',
    summary: '关键帧塑形：批量把关键帧插值/速度手柄设成 smooth / linear / hold / easyEase',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', props: '数组', mode: '"smooth"|"linear"|"hold"|"easyease"', influence: 'number', speed: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'fx.glow', file: 'fx-glow.jsx',
    summary: '光效/视觉冲击：Glow 辉光（阈值/半径/强度），抽出高光外发光',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', threshold: 'number', radius: 'number', intensity: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'fx.particles', file: 'fx-particles.jsx',
    summary: '氛围粒子：CC Particle World 星尘/花瓣/光点（生成率/寿命/速度/重力/半径/起止色）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', solid: 'bool 新建纯色层承载', birthRate: 'number', longevity: 'number 秒', producer: '[x,y]', velocity: 'number', gravity: 'number', particleRadius: 'number', birthColor: '[r,g,b] 0-1', deathColor: '[r,g,b] 0-1', seed: 'number', blend: '"add"|"screen"|"none"', name: 'string' },
    required: [], oneOf: [['layers', 'all', 'solid']],
  },
  {
    name: 'fx.lightsweep', file: 'fx-lightsweep.jsx',
    summary: '扫光：CC Light Sweep 镜头掠过/文字高光/金属反光（方向/宽度/强度/边缘）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', times: '[秒...]', start: 'number 秒', end: 'number 秒', angle: 'number 度', width: 'number', intensity: 'number', edge: 'number', thickness: 'number', color: '[r,g,b] 0-1', overhang: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'fx.zoomblur', file: 'fx-zoomblur.jsx',
    summary: '放射模糊：CC Radial Fast Blur 爆点冲击/冲刺加速（脉冲式 Amount 关键帧）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', times: '[秒...]', peak: 'number 0-100', rampUp: 'number 秒', rampDown: 'number 秒', zoom: 'number', center: '[x,y]' },
    required: ['times'], oneOf: [['layers', 'all']],
  },
  {
    name: 'fx.glitch', file: 'fx-glitch.jsx',
    summary: '故障风：Shift Channels 通道错位 + Posterize Time 降帧 + 位置/透明度抖动',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', times: '[秒...]', interval: 'number 秒', channelSwap: '"rgbShift"|"brg"|"rbg"|"none"', posterize: 'number 帧率 0=不加', amp: 'number 像素', opacityJitter: 'number 0-100', duration: 'number 秒', seed: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'fx.echoTrail', file: 'fx-echotrail.jsx',
    summary: '残影拖尾：Echo 效果（残影时间/数量/起始强度/衰减/运算符）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', echoTime: 'number 秒', numEchoes: 'number', startIntensity: 'number', decay: 'number 0-1', operator: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'text.counter', file: 'text-counter.jsx',
    summary: '数字滚动：Slider 关键帧驱动 Source Text 表达式（小数位/千分位/前后缀/缓出）',
    params: { comp: '合成名或id', layers: '数组', text: 'string 新建文字内容', from: 'number', to: 'number', start: 'number 秒', end: 'number 秒', decimals: 'number', separator: 'bool', prefix: 'string', suffix: 'string', fontSize: 'number', color: '[r,g,b] 0-255', position: '[x,y]', font: 'string', ease: '"linear"|"easeOut"' },
    required: [],
  },
  {
    name: 'text.wave', file: 'text-wave.jsx',
    summary: '逐字动态：波浪 wave / 抖动 jitter / 弹跳 bounce（Text Animator + textIndex 表达式）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', preset: '"wave"|"jitter"|"bounce"', amp: 'number', freq: 'number', stagger: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'time.ramp', file: 'time-ramp.jsx',
    summary: '速度坡道（快-慢-快）：速度点积分成时间重映射关键帧（需可重映射的预合成/素材层）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', speeds: '[{t,speed}] 升序', at: 'number 秒', fast: 'number', slow: 'number', rampSec: 'number' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'transition.whip', file: 'transition-whip.jsx',
    summary: '甩镜：位移冲刺 + 定向模糊脉冲（ADBE Motion Blur）+ 两端淡出',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', times: '[秒...]', direction: '"left"|"right"|"up"|"down"|角度', distance: 'number', duration: 'number', peakBlur: 'number', blur: 'bool', withOpacity: 'bool' },
    required: ['times'], oneOf: [['layers', 'all']],
  },
  {
    name: 'transition.wipe', file: 'transition-wipe.jsx',
    summary: '擦除转场：矩形蒙版路径关键帧沿方向扫过（left/right/up/down 或角度），可加羽化',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', times: '[秒...]', direction: '"left"|"right"|"up"|"down"|角度', duration: 'number 秒', feather: 'number 像素' },
    required: ['times'], oneOf: [['layers', 'all']],
  },
  {
    name: 'transition.flip3d', file: 'transition-flip3d.jsx',
    summary: '3D 翻转转场：图层开启 3D 后绕 Y 轴（或 X 轴）翻转到指定角度',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', times: '[秒...]', axis: '"y"|"x"', angle: 'number 度', direction: '"in"|"out"', duration: 'number 秒' },
    required: ['times'], oneOf: [['layers', 'all']],
  },
  {
    name: 'transition.twist', file: 'transition-twist.jsx',
    summary: '旋转扭曲转场：旋转+纵向压扁+回弹（可加 Echo 残影），液化/网格不可脚本的替代路线',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', times: '[秒...]', turns: 'number 圈数', direction: '"cw"|"ccw"', squeeze: 'number 0-1', duration: 'number 秒', echo: 'bool' },
    required: ['times'], oneOf: [['layers', 'all']],
  },
  {
    name: 'rig.joints', file: 'rig-joints.jsx',
    summary: '木偶关节 rig：null 关节链 + 父子绑定 + 姿态关键帧（可脚本的替代路线，非 Puppet Pin 网格）',
    params: { comp: '合成名或id', namePrefix: 'string', joints: '[{name,x,y,parent?,rotations?,positions?}]', attach: '[{layer,joint}]' },
    required: ['joints'],
  },
  {
    name: 'rig.cutout', file: 'rig-cutout.jsx',
    summary: '纸偶 cut-out 整机装配：已有部件图层 → 关节 null（setParentWithJump 保位）+ 父级链 + 姿态关键帧（可 HOLD 逐格）',
    params: { comp: '合成名或id', namePrefix: 'string 默认 J_', hold: 'bool 默认 true=关节键 HOLD', parts: '[{layer,name?,x,y,parent?,rotations?,positions?,inPoint?,outPoint?}]' },
    required: ['parts'],
  },
  {
    name: 'asset.sequence', file: 'asset-sequence.jsx',
    summary: '图片序列导入（逐帧/定格）：序列识别 + conformFrameRate 低帧率 + 适配画面 + 可选循环与 Posterize 降帧',
    params: { comp: '合成名或id', path: '首帧绝对路径', dir: '序列目录', prefix: '文件名前缀', ext: 'png|jpg', frameRate: 'conform 帧率 默认12', posterize: 'number 可选', scale: '"fit"|数值', position: '[x,y]', loop: 'number 默认1', gap: 'number 秒', startAt: 'number 秒', name: 'string' },
    required: [], oneOf: [['path', 'dir']],
  },
  {
    name: 'anim.step', file: 'anim-step.jsx',
    summary: '定格逐格（on twos/threes）：把关键帧量化到 N fps 网格并设 HOLD 插值，真改时间线（非效果层降采样）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', props: '属性名数组', fps: 'number 默认12', hold: 'bool 默认true', offset: 'number 秒' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'text.scramble', file: 'text-scramble.jsx',
    summary: '文字乱码解码：未解码到的字符位随机抖字符，从左到右逐个定格成真文字（Source Text 表达式）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', duration: 'number 秒 默认0.8', start: 'number 秒 默认层 inPoint', chars: 'string 乱码字符集', seedRate: 'number 每秒换种子次数 默认24' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'text.box', file: 'text-box.jsx',
    summary: '文字自适应底框：按 sourceRectAtTime 自动贴合文字的底板（字幕板/标签底/遮字条），文字改了框自己跟',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', pad: 'number 内边距 默认18', color: '[r,g,b] 0-255', opacity: 'number 0-100 默认72', radius: 'number 圆角 默认12', namePrefix: 'string 默认 BOX_' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'path.follow', file: 'path-follow.jsx',
    summary: '沿路径运动：蒙版路径 → 位置 + 切线朝向表达式（改路径即改轨迹，不用重打键）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', guide: '带蒙版的引导层名', points: '[[x,y],...] 自动建引导层', maskIndex: 'number 默认1', closed: 'bool', start: 'number 秒', end: 'number 秒', orient: 'bool 默认true', offset: 'number 0-1 起点偏移' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'anim.onion', file: 'anim-onion.jsx',
    summary: '洋葱皮残影：复制 N 份并用 valueAtTime 逐份回溯时间 + 衰减不透明度（真图层残影，可逐份改色）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', count: 'number 份数 默认6', offset: 'number 每份时间差秒 默认2帧', decay: 'number 0-1 默认0.72', props: '属性名数组', nameSuffix: 'string 默认 " trail"', mute: 'bool' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'expr.bake', file: 'expr-bake.jsx',
    summary: '表达式烘焙成关键帧：逐帧采样后清表达式再写死键（交付/换机器不再依赖引用层）',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', props: '属性名数组', step: 'number 每N帧取样 默认1', maxKeys: 'number 默认1200', keepExpression: 'bool', allProps: 'bool' },
    required: [], oneOf: [['layers', 'all']],
  },
  {
    name: 'shape.morph', file: 'shape-morph.jsx',
    summary: '形状路径形变：两端顶点集补间（顶点数必须一致），可两端缓动',
    params: { comp: '合成名或id', layers: '数组', all: 'bool', from: '[[x,y],...] 起始顶点', to: '[[x,y],...] 结束顶点', start: 'number 秒', end: 'number 秒', ease: 'bool 默认true', pathIndex: 'number', makeGroup: 'bool' },
    required: ['from', 'to'], oneOf: [['layers', 'all']],
  },
];

const BY_NAME = new Map(ACTIONS.map((a) => [a.name, a]));
const _cache = new Map(); // full path -> { mtimeMs, code }

export function listActions() {
  return ACTIONS.map((a) => ({ name: a.name, summary: a.summary, params: a.params, required: a.required, oneOf: a.oneOf || null }));
}

export function getAction(name) { return BY_NAME.get(String(name || '')) || null; }

function readTemplate(file) {
  const full = path.join(ACTION_DIR, file);
  const st = fs.statSync(full);
  const hit = _cache.get(full);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit.code;
  const code = fs.readFileSync(full, 'utf8');
  _cache.set(full, { mtimeMs: st.mtimeMs, code });
  return code;
}

// 参数预检：把能在宿主侧发现的问题挡在启动 AE 之前
export function validateAction(name, params) {
  const meta = getAction(name);
  if (!meta) return { ok: false, error: `未知动作 "${name}"；可用：${ACTIONS.map((a) => a.name).join(', ')}` };
  const p = params && typeof params === 'object' ? params : {};
  const missing = (meta.required || []).filter((k) => p[k] === undefined || p[k] === null);
  if (missing.length) return { ok: false, error: `动作 ${name} 缺少必需参数：${missing.join(', ')}` };
  if (meta.oneOf) {
    for (const group of meta.oneOf) {
      if (!group.some((k) => p[k] !== undefined && p[k] !== null)) {
        return { ok: false, error: `动作 ${name} 需要 ${group.map((k) => k + ':' + (meta.params[k] || '')).join(' 或 ')}` };
      }
    }
  }
  if (!fs.existsSync(path.join(ACTION_DIR, meta.file))) return { ok: false, error: `动作模板文件缺失：${meta.file}` };
  return { ok: true, meta };
}

// JSON → ES3 安全字面量（U+2028/2029 在 ES3 里是行终止符，必须转义）
function es3Literal(v) {
  return JSON.stringify(v === undefined ? null : v)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// 组装可直接交给 AE -r 执行的完整脚本体
export function buildActionCode(name, params) {
  const meta = getAction(name);
  if (!meta) throw new Error(`未知动作 "${name}"`);
  const body = readTemplate(meta.file);
  return `${HELPERS}
var __P = ${es3Literal(params && typeof params === 'object' ? params : {})};
var __preProj = __projSnap();
var __preSnap = null, __preErr = null;
try {
  var __preComp = __targetComp(__P);
  __preSnap = __snapComp(__preComp, __P);
} catch (eP) { __preErr = String((eP && eP.message) ? eP.message : eP); }
var __r = (function(){
${body}
})();
var __postProj = __projSnap();
var __postSnap = null, __postErr = null;
try {
  var __postComp = __targetComp(__P);
  __postSnap = __snapComp(__postComp, __P);
} catch (eQ) { __postErr = String((eQ && eQ.message) ? eQ.message : eQ); }
var __verify = null;
try {
  __verify = __buildVerify(__preSnap, __postSnap, __preProj, __postProj, __preErr, __postErr, __P);
} catch (eV) { __verify = { checked: false, error: String((eV && eV.message) ? eV.message : eV) }; }
return { __wrapped: true, result: __r, verify: __verify };
`;
}

// 多动作串联：一次 AE 启动跑完整条链（每个动作一个 undo group 之外的独立 try）
// 关键理由：AE 每次 -noui -r 都是独立进程/空工程，分步调用之间状态不保留，
// 所以“打开工程 → 做 A → 做 B → 做 C → 保存”必须压进同一次执行。
export function buildStepsCode(steps, opts = {}) {
  const stopOnError = opts.stopOnError === false ? 'false' : 'true';
  const list = Array.isArray(steps) ? steps : [];
  if (!list.length) throw new Error('steps 为空');
  let code = `${HELPERS}
var __stop = false;
var __steps = [];
`;
  list.forEach((st, i) => {
    const meta = getAction(st && st.name);
    if (!meta) throw new Error(`第 ${i + 1} 步是未知动作 "${st && st.name}"；可用：${ACTIONS.map((a) => a.name).join(', ')}`);
    const v = validateAction(meta.name, st.params || {});
    if (!v.ok) throw new Error(`第 ${i + 1} 步 ${meta.name} 参数不合法：${v.error}`);
    const body = readTemplate(meta.file);
    code += `
if (!__stop) {
  var __P${i} = ${es3Literal(st.params || {})};
  var __preProj${i} = __projSnap();
  var __preSnap${i} = null, __preErr${i} = null;
  try {
    var __preComp${i} = __targetComp(__P${i});
    __preSnap${i} = __snapComp(__preComp${i}, __P${i});
  } catch (eP${i}) { __preErr${i} = String((eP${i} && eP${i}.message) ? eP${i}.message : eP${i}); }
  try {
    var __r${i} = (function(){
var __P = __P${i};
${body}
    })();
    var __postProj${i} = __projSnap();
    var __postSnap${i} = null, __postErr${i} = null;
    try {
      var __postComp${i} = __targetComp(__P${i});
      __postSnap${i} = __snapComp(__postComp${i}, __P${i});
    } catch (eQ${i}) { __postErr${i} = String((eQ${i} && eQ${i}.message) ? eQ${i}.message : eQ${i}); }
    var __verify${i} = null;
    try {
      __verify${i} = __buildVerify(__preSnap${i}, __postSnap${i}, __preProj${i}, __postProj${i}, __preErr${i}, __postErr${i}, __P${i});
    } catch (eV${i}) { __verify${i} = { checked: false, error: String((eV${i} && eV${i}.message) ? eV${i}.message : eV${i}) }; }
    __steps.push({ action: ${JSON.stringify(meta.name)}, ok: true, result: __r${i}, verify: __verify${i} });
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
