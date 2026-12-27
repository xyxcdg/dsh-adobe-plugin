/**
 * @local/adobe — Photoshop 动作注册表（宿主侧）。
 *
 * 与 lib/pr-actions.js / lib/actions.js 同构：数据驱动 + ES3 模板 + 宿主侧预检。
 * 每个 PS 动作 = lib/ps-actions/<file>.jsx 里的一段函数体，
 * 由 buildPsActionCode 包上 PS_HELPERS 并注入 var __P = {...}。
 *
 * 与 PR/AE 的差别（PS DOM）：
 *   - 目标对象是 app.activeDocument / artLayers / selection / textItem，
 *     不是 comp/layer 也不是 sequence/track。
 *   - 执行体在“已在运行的 Photoshop”里通过 COM(DoJavaScript) 执行（scripts/ps-runner.ps1），
 *     JSX 返回对象，由 buildReturnWrapper 的 __json 序列化回传。
 *   - Photoshop 的 ExtendScript 是 ES3：模板里禁止箭头函数、const/let、模板字符串、JSON 对象。
 *   - 文档改动是破坏性的（resize/flatten/adjust 改原文档），模板一律先做可回读的校验，
 *     并把「改了什么」逐条回报；需要保留原图时先另存副本。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PS_ACTION_DIR = path.join(HERE, 'ps-actions');

// PS 侧公共助手（ES3）。所有模板可直接调用。
export const PS_HELPERS = String.raw`
function __psDoc() {
  var d = app.activeDocument;
  if (!d) throw new Error('没有打开的文档：先用 ps.doc.create 新建或 ps.doc.open 打开');
  return d;
}
function __psQuiet() {
  try { app.displayDialogs = DialogModes.NO; } catch (e0) {}
  try { app.preferences.rulerUnits = Units.PIXELS; } catch (e1) {}
}
function __psColor(hex) {
  var c = new SolidColor();
  var h = String(hex == null ? 'ffffff' : hex).replace('#', '');
  if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
  c.rgb.hexValue = h;
  return c;
}
function __psLayer(doc, name) {
  if (name == null || String(name) === '') return doc.activeLayer;
  var want = String(name);
  function scan(container, depth) {
    if (!container || depth > 8) return null;
    var ls = container.layers;
    for (var i = 0; i < ls.length; i++) {
      var l = ls[i];
      if (String(l.name) === want) return l;
      if (String(l.typename) === 'LayerSet') {
        var hit = scan(l, depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  }
  var found = scan(doc, 0);
  if (!found) throw new Error('找不到图层 "' + want + '"（用 ps.layer.list 看准确名字）');
  return found;
}
function __psGroup(doc, name) {
  if (name == null || String(name) === '') return null;
  var want = String(name);
  var ls = doc.layerSets;
  for (var i = 0; i < ls.length; i++) {
    if (String(ls[i].name) === want) return ls[i];
  }
  return null;
}
function __psBounds(l) {
  try {
    var b = l.bounds;
    return [Math.round(Number(b[0].as('px'))), Math.round(Number(b[1].as('px'))), Math.round(Number(b[2].as('px'))), Math.round(Number(b[3].as('px')))];
  } catch (e) { return null; }
}
function __psLayerInfo(l) {
  var o = { name: String(l.name), visible: !!l.visible, opacity: Number(l.opacity) };
  try { o.kind = String(l.kind); } catch (e0) {}
  try { o.typename = String(l.typename); } catch (e1) {}
  o.bounds = __psBounds(l);
  try {
    if (String(l.kind) === String(LayerKind.TEXT)) o.text = String(l.textItem.contents);
  } catch (e2) {}
  try { if (l.blendMode) o.blendMode = String(l.blendMode); } catch (e3) {}
  return o;
}
function __psTree(container, depth, out) {
  if (!container || depth > 8) return out;
  var ls = container.layers;
  for (var i = 0; i < ls.length; i++) {
    var l = ls[i];
    var rec = __psLayerInfo(l);
    rec.depth = depth;
    out.push(rec);
    if (String(l.typename) === 'LayerSet') __psTree(l, depth + 1, out);
  }
  return out;
}
function __psMapBlend(name) {
  if (name == null || String(name) === '') return BlendMode.NORMAL;
  var k = String(name).toUpperCase().replace(/[\s-]/g, '_');
  var table = {
    NORMAL: BlendMode.NORMAL, MULTIPLY: BlendMode.MULTIPLY, SCREEN: BlendMode.SCREEN,
    OVERLAY: BlendMode.OVERLAY, SOFTLIGHT: BlendMode.SOFTLIGHT, SOFT_LIGHT: BlendMode.SOFTLIGHT,
    HARDLIGHT: BlendMode.HARDLIGHT, HARD_LIGHT: BlendMode.HARDLIGHT, COLOR: BlendMode.COLOR,
    LUMINOSITY: BlendMode.LUMINOSITY, LUMINOSITY2: BlendMode.LUMINOSITY,
    DARKEN: BlendMode.DARKEN, LIGHTEN: BlendMode.LIGHTEN, DIFFERENCE: BlendMode.DIFFERENCE,
    EXCLUSION: BlendMode.EXCLUSION, HUE: BlendMode.HUE, SATURATION: BlendMode.SATURATION
  };
  if (table[k] != null) return table[k];
  throw new Error('不支持的混合模式 "' + name + '"（可用 NORMAL/MULTIPLY/SCREEN/OVERLAY/SOFTLIGHT/HARDLIGHT/DARKEN/LIGHTEN/DIFFERENCE/EXCLUSION/HUE/SATURATION/COLOR/LUMINOSITY）');
}
function __psJust(name) {
  var k = String(name == null ? 'left' : name).toLowerCase();
  if (k === 'center' || k === 'c') return Justification.CENTER;
  if (k === 'right' || k === 'r') return Justification.RIGHT;
  return Justification.LEFT;
}
function __psResample(name) {
  var k = String(name == null ? 'bicubic' : name).toLowerCase();
  if (k === 'nearest') return ResampleMethod.NEARESTNEIGHBOR;
  if (k === 'bilinear') return ResampleMethod.BILINEAR;
  if (k === 'bicubicsharper' || k === 'sharp') return ResampleMethod.BICUBICSHARPER;
  if (k === 'bicubicsmoother' || k === 'smooth') return ResampleMethod.BICUBICSMOOTHER;
  return ResampleMethod.BICUBIC;
}
function __psSize(doc) {
  var o = { width: null, height: null, resolution: null };
  try { o.width = Math.round(Number(doc.width.as('px'))); } catch (e0) {}
  try { o.height = Math.round(Number(doc.height.as('px'))); } catch (e1) {}
  try { o.resolution = Number(doc.resolution); } catch (e2) {}
  return o;
}
function __psExport(doc, file, fmt, quality) {
  var opts = new ExportOptionsSaveForWeb();
  var f = String(fmt == null ? 'png' : fmt).toLowerCase();
  var q = Math.max(0, Math.min(100, Number(quality == null ? 90 : quality)));
  if (f === 'jpg' || f === 'jpeg') {
    opts.format = SaveDocumentType.JPEG;
    opts.quality = q;
    opts.optimized = true;
  } else if (f === 'webp') {
    if (SaveDocumentType.WEBP == null) throw new Error('该 Photoshop 版本没有 WEBP 导出（需要 2022 及以上）');
    opts.format = SaveDocumentType.WEBP;
    opts.quality = q;
  } else {
    opts.format = SaveDocumentType.PNG;
    opts.PNG8 = false;
    opts.transparency = true;
    opts.quality = 100;
  }
  doc.exportDocument(new File(String(file)), ExportType.SAVEFORWEB, opts);
  return String(file);
}
function __psFileSize(p) {
  try { var f = new File(String(p)); return f.exists ? Number(f.length) : -1; } catch (e) { return -1; }
}
function __psUnit(v, u) { return new UnitValue(Number(v), String(u == null ? 'px' : u)); }
function __psFmtOf(filePath) {
  var s = String(filePath).toLowerCase();
  if (/\.jpg$/.test(s) || /\.jpeg$/.test(s)) return 'jpg';
  if (/\.webp$/.test(s)) return 'webp';
  if (/\.png$/.test(s)) return 'png';
  return 'psd';
}
`;

export const PS_ACTIONS = [
  {
    name: 'ps.doc.create',
    file: 'doc-create.jsx',
    summary: '新建文档（宽高/分辨率/背景：white|transparent|black）；设计稿与批量出图的起点',
    params: {
      name: 'string 文档名，默认 untitled',
      width: 'number 宽（像素，必填）',
      height: 'number 高（像素，必填）',
      resolution: 'number 分辨率 dpi，默认 72',
      background: 'string white|transparent|black，默认 white',
    },
    required: ['width', 'height'],
  },
  {
    name: 'ps.doc.open',
    file: 'doc-open.jsx',
    summary: '打开一个图片/PSD 文件并设为活动文档（返回尺寸与图层数）',
    params: { path: 'string 文件绝对路径（必填）' },
    required: ['path'],
  },
  {
    name: 'ps.doc.info',
    file: 'doc-info.jsx',
    summary: '只读检视当前文档：尺寸/模式/分辨率/图层树（含文本内容、边界、可见性）；改任何东西之前先跑它',
    params: {},
    required: [],
  },
  {
    name: 'ps.doc.resize',
    file: 'doc-resize.jsx',
    summary: '缩放文档（可只给宽或高，另一边按比例；也改分辨率），回读真实尺寸',
    params: {
      width: 'number 目标宽（像素）；可选',
      height: 'number 目标高（像素）；可选',
      resolution: 'number 目标 dpi；可选',
      resample: 'string bicubic|sharp|smooth|bilinear|nearest，默认 bicubic',
    },
    required: [],
  },
  {
    name: 'ps.doc.crop',
    file: 'doc-crop.jsx',
    summary: '裁剪文档（左上角为原点的像素矩形），回读裁剪后尺寸',
    params: {
      x: 'number 左（必填）',
      y: 'number 上（必填）',
      w: 'number 宽（必填）',
      h: 'number 高（必填）',
    },
    required: ['x', 'y', 'w', 'h'],
  },
  {
    name: 'ps.doc.flatten',
    file: 'doc-flatten.jsx',
    summary: '拼合图层（导出前清结构；会丢图层，先另存 PSD）',
    params: {},
    required: [],
  },
  {
    name: 'ps.doc.save',
    file: 'doc-save.jsx',
    summary: '保存/另存文档：按扩展名自动选 PSD 保存或 PNG/JPG/WEBP 导出，回读文件字节数',
    params: {
      path: 'string 输出绝对路径（必填）',
      quality: 'number JPG/WEBP 质量 0-100，默认 90',
      layers: 'boolean 存 PSD 时保留图层，默认 true',
    },
    required: ['path'],
  },
  {
    name: 'ps.layer.list',
    file: 'layer-list.jsx',
    summary: '列出图层树（名字/类型/可见/不透明度/边界/文本内容），可直接当改图前的现状快照',
    params: {},
    required: [],
  },
  {
    name: 'ps.layer.create',
    file: 'layer-create.jsx',
    summary: '新建图层（可放进图层组、可整层填色、可设不透明度与混合模式）',
    params: {
      name: 'string 图层名；可选',
      group: 'string 目标图层组名；不存在会新建',
      color: 'string #rrggbb 整层填充色；可选',
      opacity: 'number 0-100，默认 100',
      blendMode: 'string NORMAL/MULTIPLY/SCREEN/OVERLAY…；可选',
    },
    required: [],
  },
  {
    name: 'ps.layer.text',
    file: 'layer-text.jsx',
    summary: '建文本图层或改已有文本图层（内容/字号/字体/颜色/位置/对齐），回读文本与边界',
    params: {
      contents: 'string 文本内容（必填）',
      layer: 'string 要改的已有文本图层名；省略=新建',
      name: 'string 新图层名；可选',
      size: 'number 字号（pt），默认 48',
      font: 'string 字体 PostScript 名，如 SourceHanSansCN-Bold；可选',
      color: 'string #rrggbb，默认 #000000',
      x: 'number 水平位置（像素），默认 100',
      y: 'number 基线位置（像素），默认 200',
      align: 'string left|center|right，默认 left',
    },
    required: ['contents'],
  },
  {
    name: 'ps.layer.style',
    file: 'layer-style.jsx',
    summary: '给图层套一个「图层样式」（取本机样式面板里的名字，如 Drop Shadow），失败会列出可尝试的调用方式',
    params: {
      layer: 'string 图层名；省略=当前层',
      styleName: 'string 样式名（必填）',
    },
    required: ['styleName'],
  },
  {
    name: 'ps.select.subject',
    file: 'select-subject.jsx',
    summary: '一键「选择主体」（PS 2020+ 的 autoCutout），返回选区边界；做抠图/去背的第一步',
    params: {},
    required: [],
  },
  {
    name: 'ps.adjust.basic',
    file: 'adjust-basic.jsx',
    summary: '基础调色（亮度/对比度、色相/饱和度/明度），直接作用到指定图层；逐项回报并回读是否执行',
    params: {
      layer: 'string 目标图层名；省略=当前层',
      brightness: 'number -150..150；可选',
      contrast: 'number -100..100；可选',
      hue: 'number -180..180；可选',
      saturation: 'number -100..100；可选',
      lightness: 'number -100..100；可选',
    },
    required: [],
  },
  {
    name: 'ps.export.png',
    file: 'export-png.jsx',
    summary: '导出 PNG（带透明度，SaveForWeb 无损），回读字节数',
    params: { path: 'string 输出 .png 绝对路径（必填）' },
    required: ['path'],
  },
  {
    name: 'ps.export.jpg',
    file: 'export-jpg.jsx',
    summary: '导出 JPG（质量可调），回读字节数',
    params: {
      path: 'string 输出 .jpg 绝对路径（必填）',
      quality: 'number 0-100，默认 90',
    },
    required: ['path'],
  },
  {
    name: 'ps.export.webp',
    file: 'export-webp.jsx',
    summary: '导出 WEBP（需 PS 2022+），回读字节数',
    params: {
      path: 'string 输出 .webp 绝对路径（必填）',
      quality: 'number 0-100，默认 90',
    },
    required: ['path'],
  },
  {
    name: 'ps.export.psd',
    file: 'export-psd.jsx',
    summary: '另存 PSD（可保留或合并图层），回读字节数',
    params: {
      path: 'string 输出 .psd 绝对路径（必填）',
      layers: 'boolean 保留图层，默认 true',
    },
    required: ['path'],
  },
  {
    name: 'ps.batch.export',
    file: 'batch-export.jsx',
    summary: '批量：把目录里的图片逐个打开 →（可选）按最大宽等比缩放 → 导出到目标目录 → 关闭不保存；逐条回报成功/失败',
    params: {
      dir: 'string 源目录（必填）',
      outDir: 'string 输出目录（必填）',
      format: 'string png|jpg|webp，默认 jpg',
      maxWidth: 'number 最大宽（像素），等比缩放；省略=不缩放',
      quality: 'number JPG/WEBP 质量 0-100，默认 90',
      prefix: 'string 输出文件名前缀；可选',
      limit: 'number 最多处理几个文件，默认 100',
    },
    required: ['dir', 'outDir'],
  },
  {
    name: 'ps.action.play',
    file: 'action-play.jsx',
    summary: '播放本机已安装的 Photoshop「动作」（动作名 + 动作组名），复用你手动录好的批处理',
    params: {
      action: 'string 动作名（必填）',
      set: 'string 动作组名；省略=默认动作组',
    },
    required: ['action'],
  },
  {
    name: 'ps.smart.replace',
    file: 'smart-replace.jsx',
    summary: '替换智能对象的内容（换图不换版式：电商/模板批量的核心动作），回读替换后边界',
    params: {
      layer: 'string 智能对象图层名（必填）',
      file: 'string 新图绝对路径（必填）',
    },
    required: ['layer', 'file'],
  },
];

const BY_NAME = new Map(PS_ACTIONS.map((a) => [a.name, a]));
const _cache = new Map();

export function listPsActions() {
  return PS_ACTIONS.map((a) => ({ name: a.name, summary: a.summary, params: a.params, required: a.required }));
}
export function getPsAction(name) { return BY_NAME.get(String(name || '')) || null; }

function readTemplate(file) {
  const full = path.join(PS_ACTION_DIR, file);
  const st = fs.statSync(full);
  const hit = _cache.get(full);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit.code;
  const code = fs.readFileSync(full, 'utf8');
  _cache.set(full, { mtimeMs: st.mtimeMs, code });
  return code;
}

export function validatePsAction(name, params) {
  const meta = getPsAction(name);
  if (!meta) return { ok: false, error: `未知 PS 动作 "${name}"；可用：${PS_ACTIONS.map((a) => a.name).join(', ')}` };
  const p = params && typeof params === 'object' ? params : {};
  const missing = (meta.required || []).filter((k) => p[k] === undefined || p[k] === null);
  if (missing.length) return { ok: false, error: `PS 动作 ${name} 缺少必需参数：${missing.join(', ')}` };
  if (!fs.existsSync(path.join(PS_ACTION_DIR, meta.file))) return { ok: false, error: `PS 动作模板文件缺失：${meta.file}` };
  return { ok: true, meta };
}

function es3Literal(v) {
  return JSON.stringify(v === undefined ? null : v)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function buildPsActionCode(name, params) {
  const meta = getPsAction(name);
  if (!meta) throw new Error(`未知 PS 动作 "${name}"`);
  const body = readTemplate(meta.file);
  return `${PS_HELPERS}
var __P = ${es3Literal(params && typeof params === 'object' ? params : {})};
return (function(){
${body}
})();
`;
}

export function buildPsStepsCode(steps, opts = {}) {
  const stopOnError = opts.stopOnError === false ? 'false' : 'true';
  const list = Array.isArray(steps) ? steps : [];
  if (!list.length) throw new Error('steps 为空');
  let code = `${PS_HELPERS}
var __stop = false;
var __steps = [];
`;
  list.forEach((st, i) => {
    const meta = getPsAction(st && st.name);
    if (!meta) throw new Error(`第 ${i + 1} 步是未知 PS 动作 "${st && st.name}"；可用：${PS_ACTIONS.map((a) => a.name).join(', ')}`);
    const v = validatePsAction(meta.name, st.params || {});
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
