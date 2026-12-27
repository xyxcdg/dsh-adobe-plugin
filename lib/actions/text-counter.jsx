// text.counter —— 数字滚动 / 计数器文字（播放量、点赞数、倒计时、数据看板）
// 实测（AE2025）：Slider 控制可加并打关键帧；Source Text 的 expression 可写。
//   注意：无界面下 srcP.valueAtTime() 读到的仍是静态 TextDocument（表达式不求值），
//   所以回读证据用「表达式长度 + Slider 关键帧数 + 起止值」，不谎报求值后的文本。
// params: comp
//         layers[] 指定现有文字层改造；不给则用 text(默认 "0") 新建一个文字层
//         from(起始值, 默认 0), to(结束值, 默认 1000), start(秒, 默认 0), end(秒, 默认 comp.duration)
//         decimals(小数位, 默认 0), separator(千分位 bool, 默认 true),
//         prefix(前缀 string), suffix(后缀 string),
//         fontSize(默认 96), color([r,g,b] 0-255), position([x,y]), font(字族名)
//         ease('linear'|'easeOut' 默认 easeOut)
var comp = __targetComp(__P);
var frm = (__P.from !== undefined) ? Number(__P.from) : 0;
var to = (__P.to !== undefined) ? Number(__P.to) : 1000;
var t0 = (__P.start !== undefined) ? Number(__P.start) : 0;
var t1 = (__P.end !== undefined) ? Number(__P.end) : comp.duration;
if (t1 <= t0) t1 = t0 + 1;
var dec = (__P.decimals !== undefined) ? Number(__P.decimals) : 0;
var sepOn = (__P.separator !== false);
var prefix = __P.prefix ? String(__P.prefix) : '';
var suffix = __P.suffix ? String(__P.suffix) : '';
var ease = __P.ease ? String(__P.ease).toLowerCase() : 'easeout';

var targets = [];
if (__P.layers && __P.layers.length) {
  targets = __pickLayers(comp, __P);
} else {
  var txt = comp.layers.addText(__P.text ? String(__P.text) : '0');
  targets.push(txt);
}
if (!targets.length) throw new Error('没有目标文字层（用 layers 指定，或让 text 新建）');

var out = [];
for (var i = 0; i < targets.length; i++) {
  var L = targets[i];
  var info = { index: L.index, name: L.name, from: frm, to: to, t0: t0, t1: t1 };

  // 1) 文字样式（仅新建层或显式给了样式参数才改，避免覆盖已有设计）
  if (!__P.layers || __P.fontSize || __P.color || __P.font) {
    try {
      var tp0 = L.property('ADBE Text Properties').property('ADBE Text Document');
      var d0 = tp0.value;
      if (__P.fontSize) d0.fontSize = Number(__P.fontSize);
      else if (!__P.layers) d0.fontSize = 96;
      if (__P.font) { try { d0.font = String(__P.font); } catch (eF) {} }
      if (__P.color && __P.color.length >= 3) {
        d0.fillColor = [Number(__P.color[0]) / 255, Number(__P.color[1]) / 255, Number(__P.color[2]) / 255];
      }
      tp0.setValue(d0);
    } catch (eS) { info.styleError = String(eS.message); }
  }
  if (__P.position && __P.position.length >= 2) {
    try { L.property('ADBE Transform Group').property('ADBE Position').setValue([Number(__P.position[0]), Number(__P.position[1])]); } catch (eP) {}
  }

  // 2) Slider 驱动值
  var sld = null;
  try {
    sld = L.property('ADBE Effect Parade').addProperty('ADBE Slider Control');
    sld.name = 'Num';
  } catch (e1) { info.error = 'Slider 添加失败: ' + e1.message; out.push(info); continue; }
  var sl = sld.property(1);
  sl.setValueAtTime(t0, frm);
  sl.setValueAtTime(t1, to);
  // 缓出：末段减速（数字滚动的手感）
  if (ease !== 'linear') {
    try {
      var n = sl.numKeys;
      for (var k = 1; k <= n; k++) {
        var eOut = new KeyframeEase(0, 75);
        sl.setTemporalEaseAtKey(k, [eOut], [eOut]);
      }
    } catch (eE) {}
  }
  info.sliderKeys = sl.numKeys;

  // 3) Source Text 表达式：取 Slider 值 → 格式化（小数位 + 千分位 + 前后缀）
  var expr = 'var n = effect("Num")("Slider");\n'
    + 'var d = ' + dec + ';\n'
    + 'var neg = (n < 0); var a = Math.abs(n);\n'
    + 'var pw = Math.pow(10, d); a = Math.round(a * pw) / pw;\n'
    + 'var sg = a.toFixed(d);\n'
    + 'var ip = sg, fp = "";\n'
    + 'if (d > 0) { var dot = sg.indexOf("."); if (dot >= 0) { ip = sg.substring(0, dot); fp = sg.substring(dot); } }\n'
    + (sepOn
        ? 'var r = ""; var cnt = 0; for (var q = ip.length - 1; q >= 0; q--) { r = ip.charAt(q) + r; cnt++; if (cnt % 3 === 0 && q > 0) r = "," + r; } ip = r;\n'
        : '')
    + '"' + prefix.replace(/"/g, '\\"') + '" + (neg ? "-" : "") + ip + fp + "' + suffix.replace(/"/g, '\\"') + '"';
  try {
    var srcP = L.property('ADBE Text Properties').property('ADBE Text Document');
    // 表达式必须挂在 Source Text 属性上（TextDocument 属性）
    var srcTextProp = null;
    try { srcTextProp = L.property('ADBE Text Properties').property('ADBE Text Document'); } catch (eT) {}
    if (srcTextProp) { srcTextProp.expression = expr; }
    info.expressionLength = (srcTextProp && srcTextProp.expression) ? srcTextProp.expression.length : 0;
  } catch (e2) { info.exprError = String(e2.message); }

  info.effectName = 'Num';
  out.push(info);
}
return { comp: comp.name, count: out.length, from: frm, to: to, decimals: dec, separator: sepOn, detail: out };
