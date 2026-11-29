// text.style —— 单层/批量文字样式工艺（填充/描边/投影/外发光/字距/行距/对齐/大小写）
// 对标参考片「文字玩出花」的样式层：不只换内容，而是把排版工艺一次配齐
// params: comp, layers, all,
//   preset: 'title'|'caption'|'glow'|'outline'|'minimal'（可选，先套一组基线再叠加显式参数）
//   font:'MicrosoftYaHei', fontSize, fill:[r,g,b](0-255)|false, stroke:[r,g,b], strokeWidth,
//   overFill:bool, tracking, leading, justify:'left'|'center'|'right'|'full',
//   allCaps, fauxBold, fauxItalic, baselineShift, hScale, vScale,
//   shadow:{color:[r,g,b],opacity:0-100,distance,angle,size}, glow:{color:[r,g,b],opacity,size}
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有选中任何图层（用 layers 或 all 指定）');
var preset = __P.preset ? String(__P.preset).toLowerCase() : null;

function __n255(c) { return [Number(c[0]) / 255, Number(c[1]) / 255, Number(c[2]) / 255]; }
function __justify(s) {
  s = String(s).toLowerCase();
  if (s === 'left') return ParagraphJustification.LEFT_JUSTIFY;
  if (s === 'center' || s === 'centre') return ParagraphJustification.CENTER_JUSTIFY;
  if (s === 'right') return ParagraphJustification.RIGHT_JUSTIFY;
  if (s === 'full') return ParagraphJustification.FULL_JUSTIFY;
  return null;
}

// 预设基线（只在未显式给该参数时生效）
var base = {};
if (preset === 'title') base = { fontSize: 120, fill: [255, 255, 255], stroke: [0, 0, 0], strokeWidth: 6, fauxBold: true, tracking: -10, shadow: { color: [0, 0, 0], opacity: 80, distance: 8, angle: 135, size: 12 } };
else if (preset === 'caption') base = { fontSize: 46, fill: [255, 255, 255], stroke: [0, 0, 0], strokeWidth: 3, justify: 'center', tracking: 0, shadow: { color: [0, 0, 0], opacity: 90, distance: 3, angle: 90, size: 6 } };
else if (preset === 'glow') base = { fontSize: 96, fill: [255, 255, 255], fauxBold: true, glow: { color: [120, 200, 255], opacity: 90, size: 40 } };
else if (preset === 'outline') base = { fontSize: 110, fill: false, stroke: [255, 255, 255], strokeWidth: 5, overFill: true, fauxBold: true };
else if (preset === 'minimal') base = { fontSize: 54, fill: [255, 255, 255], tracking: 40, allCaps: true };

function pick(k) { return (__P[k] !== undefined) ? __P[k] : base[k]; }

var done = [], styled = 0;
for (var li = 0; li < layers.length; li++) {
  var L = layers[li];
  if (!(L instanceof TextLayer)) { done.push({ index: L.index, name: L.name, skipped: 'not a text layer' }); continue; }
  var td = L.property("ADBE Text Properties").property("ADBE Text Document");
  var doc = td.value;
  var applied = [];

  var font = pick('font'); if (font) { try { doc.font = String(font); applied.push('font'); } catch (e0) {} }
  var fs = pick('fontSize'); if (fs !== undefined && fs !== null) { try { doc.fontSize = Number(fs); applied.push('fontSize'); } catch (e1) {} }
  var fill = pick('fill');
  if (fill === false) { try { doc.applyFill = false; applied.push('fill=off'); } catch (e2) {} }
  else if (fill && fill.length >= 3) { try { doc.applyFill = true; doc.fillColor = __n255(fill); applied.push('fill'); } catch (e3) {} }
  var stroke = pick('stroke');
  if (stroke && stroke.length >= 3) { try { doc.applyStroke = true; doc.strokeColor = __n255(stroke); applied.push('stroke'); } catch (e4) {} }
  var sw = pick('strokeWidth'); if (sw !== undefined && sw !== null) { try { doc.strokeWidth = Number(sw); applied.push('strokeWidth'); } catch (e5) {} }
  var of = pick('overFill'); if (of !== undefined && of !== null) { try { doc.strokeOverFill = !!of; applied.push('overFill'); } catch (e6) {} }
  var tr = pick('tracking'); if (tr !== undefined && tr !== null) { try { doc.tracking = Number(tr); applied.push('tracking'); } catch (e7) {} }
  var ld = pick('leading'); if (ld !== undefined && ld !== null) { try { doc.leading = Number(ld); applied.push('leading'); } catch (e8) {} }
  var jf = pick('justify'); if (jf) { var jv = __justify(jf); if (jv !== null) { try { doc.justify = jv; applied.push('justify'); } catch (e9) {} } }
  var ac = pick('allCaps'); if (ac !== undefined && ac !== null) { try { doc.allCaps = !!ac; applied.push('allCaps'); } catch (e10) {} }
  var fb = pick('fauxBold'); if (fb !== undefined && fb !== null) { try { doc.fauxBold = !!fb; applied.push('fauxBold'); } catch (e11) {} }
  var fi = pick('fauxItalic'); if (fi !== undefined && fi !== null) { try { doc.fauxItalic = !!fi; applied.push('fauxItalic'); } catch (e12) {} }
  var bs = pick('baselineShift'); if (bs !== undefined && bs !== null) { try { doc.baselineShift = Number(bs); applied.push('baselineShift'); } catch (e13) {} }
  var hs = pick('hScale'); if (hs !== undefined && hs !== null) { try { doc.horizontalScale = Number(hs); applied.push('hScale'); } catch (e14) {} }
  var vs = pick('vScale'); if (vs !== undefined && vs !== null) { try { doc.verticalScale = Number(vs); applied.push('vScale'); } catch (e15) {} }

  td.setValue(doc);
  styled++;

  // 图层样式（投影/外发光）——脚本接口随版本差异大，逐项 try，失败只记不抛
  var shadow = pick('shadow');
  if (shadow) {
    try {
      var ls = L.property("ADBE Layer Styles");
      try { ls.enabled = true; } catch (qe) {}
      var hasDS = false;
      try { ls.property("dropShadow"); hasDS = true; } catch (q0) {}
      if (!hasDS) ls.addProperty("dropShadow");
      var ds = ls.property("dropShadow");
      try { ds.enabled = true; } catch (qd) {}
      var dsSub = 0;
      if (shadow.color) try { ds.property("Color").setValue(__n255(shadow.color)); dsSub++; } catch (q1) {}
      if (shadow.opacity !== undefined) try { ds.property("Opacity").setValue(Number(shadow.opacity)); dsSub++; } catch (q2) {}
      if (shadow.distance !== undefined) try { ds.property("Distance").setValue(Number(shadow.distance)); dsSub++; } catch (q3) {}
      if (shadow.angle !== undefined) try { ds.property("Angle").setValue(Number(shadow.angle)); dsSub++; } catch (q4) {}
      if (shadow.size !== undefined) try { ds.property("Size").setValue(Number(shadow.size)); dsSub++; } catch (q5) {}
      applied.push('dropShadow:' + dsSub);
    } catch (eS) { applied.push('dropShadow:fail'); }
  }
  var glow = pick('glow');
  if (glow) {
    try {
      var ls2 = L.property("ADBE Layer Styles");
      try { ls2.enabled = true; } catch (qe2) {}
      var hasG = false;
      try { ls2.property("outerGlow"); hasG = true; } catch (q6) {}
      if (!hasG) ls2.addProperty("outerGlow");
      var og = ls2.property("outerGlow");
      try { og.enabled = true; } catch (qg) {}
      var ogSub = 0;
      if (glow.color) try { og.property("Color").setValue(__n255(glow.color)); ogSub++; } catch (q7) {}
      if (glow.opacity !== undefined) try { og.property("Opacity").setValue(Number(glow.opacity)); ogSub++; } catch (q8) {}
      if (glow.size !== undefined) try { og.property("Size").setValue(Number(glow.size)); ogSub++; } catch (q9) {}
      applied.push('outerGlow:' + ogSub);
    } catch (eG) { applied.push('outerGlow:fail'); }
  }

  // 回读（证明真的设进去了）
  var rb = td.value;
  done.push({
    index: L.index, name: L.name, applied: applied,
    readback: { fontSize: rb.fontSize, tracking: rb.tracking, fillColor: [Math.round(rb.fillColor[0] * 255), Math.round(rb.fillColor[1] * 255), Math.round(rb.fillColor[2] * 255)], applyStroke: rb.applyStroke, strokeWidth: rb.strokeWidth }
  });
}
return { comp: comp.name, preset: preset || '(none)', styled: styled, count: done.length, detail: done };
