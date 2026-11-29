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
function __layerInfo(L) {
  return {
    index: L.index, name: L.name, enabled: L.enabled, locked: L.locked, shy: L.shy,
    inPoint: L.inPoint, outPoint: L.outPoint, startTime: L.startTime,
    parent: L.parent ? L.parent.name : null
  };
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
return (function(){
${body}
})();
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
