// text.box —— 文字自适应底框（字幕板 / 标签底 / 遮字条）
// 为什么用表达式而不是算死尺寸：文字一改，框自动跟着变宽高与位置，不用重排。
// 实测要点（AE2025，2026-12-28 真机）：
//   ① 形状图层里给 Rectangle 的「ADBE Vector Rect Size」写 expression 会抛「对象无效」；
//   ② 正解是**纯色层 + Scale 表达式**：sourceRectAtTime 拿到文字包围盒，把 solid 的
//      scale 算成 (宽/合成宽, 高/合成高)*100；实心色块缩放不会糊，圆角用 Round Corners 效果补。
//   ③ 位置必须用 text.toComp() 换到合成空间，否则文字一旦父级位移框会脱开。
// params: comp, layers[] 或 all:true, pad(内边距像素,默认18), color([r,g,b] 0-255,默认藏青),
//         opacity(0-100,默认72), radius(圆角像素,默认12,0=直角), namePrefix(默认 'BOX_')
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var pad = (__P.pad !== undefined) ? Number(__P.pad) : 18;
var col = __P.color || [16, 24, 48];
var op = (__P.opacity !== undefined) ? Number(__P.opacity) : 72;
var rad = (__P.radius !== undefined) ? Number(__P.radius) : 12;
var prefix = (__P.namePrefix !== undefined) ? String(__P.namePrefix) : 'BOX_';
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var mn = ''; try { mn = L.matchName; } catch (e0) { mn = ''; }
  if (mn !== 'ADBE Text Layer') { out.push({ index: L.index, name: L.name, skipped: '不是文字图层' }); continue; }
  var rec = { index: L.index, name: L.name, box: null, scaleExpr: false, posExpr: false, round: false };
  // 幂等：同名的旧底框先删掉，避免反复执行叠一堆 BOX_xxx 纯色层
  try {
    for (var q = comp.numLayers; q >= 1; q--) {
      var ex = comp.layer(q);
      if (ex.name === prefix + L.name) { try { ex.remove(); } catch (er0) {} }
    }
  } catch (er1) {}
  var solid = null;
  try {
    solid = comp.layers.addSolid([Number(col[0]) / 255, Number(col[1]) / 255, Number(col[2]) / 255],
      prefix + L.name, comp.width, comp.height, comp.pixelAspect, comp.duration);
    rec.box = solid.name;
  } catch (e1) { out.push({ index: L.index, name: L.name, error: '建纯色层失败: ' + String((e1 && e1.message) ? e1.message : e1) }); continue; }
  try { solid.moveAfter(L); } catch (e2) {}          // 紧贴文字层下方：先画框，再画字
  try { solid.property('ADBE Transform Group').property('ADBE Opacity').setValue(op); } catch (e3) {}
  // 锚点移到 solid 中心，缩放才以中心为基准
  try {
    solid.property('ADBE Transform Group').property('ADBE Anchor Point').setValue([comp.width / 2, comp.height / 2]);
  } catch (e4) {}
  var nameLit = __lit(L.name);
  var padLit = String(pad);
  var wLit = String(comp.width);
  var hLit = String(comp.height);
  var scaleExpr = 'var L = thisComp.layer(' + nameLit + ');\n'
    + 'var r = L.sourceRectAtTime(time, false);\n'
    + 'var w = Math.max(2, r.width + ' + padLit + ' * 2);\n'
    + 'var h = Math.max(2, r.height + ' + padLit + ' * 2);\n'
    + '[w / ' + wLit + ' * 100, h / ' + hLit + ' * 100];';
  try {
    var sp = solid.property('ADBE Transform Group').property('ADBE Scale');
    sp.expression = scaleExpr;
    rec.scaleExpr = String(sp.expression).length > 0;
  } catch (e5) { rec.scaleError = String((e5 && e5.message) ? e5.message : e5); }
  var posExpr = 'var L = thisComp.layer(' + nameLit + ');\n'
    + 'var r = L.sourceRectAtTime(time, false);\n'
    + 'L.toComp([r.left + r.width / 2, r.top + r.height / 2]);';
  try {
    var tp = solid.property('ADBE Transform Group').property('ADBE Position');
    tp.expression = posExpr;
    rec.posExpr = String(tp.expression).length > 0;
  } catch (e6) { rec.posError = String((e6 && e6.message) ? e6.message : e6); }
  // 圆角：纯色层没有路径圆角，用 Round Corners 效果把 alpha 边缘磨圆
  if (rad > 0) {
    // 真机实测（AE2025）：纯色层上 addProperty('ADBE Round Corners') 报「无法添加」——
    // 该效果不属于纯色层的效果组。这里按候选 matchName 逐个试，全都失败就退回直角并**说明原因**，
    // 不抛错（尺寸跟随/位置跟随这两个核心能力不受影响）。
    var roundNames = ['ADBE Round Corners', 'ADBE Rounded Corners', 'ADBE RoundCorners'];
    var added = false, lastErr = '';
    for (var rn = 0; rn < roundNames.length && !added; rn++) {
      try {
        var fx = solid.property('ADBE Effect Parade').addProperty(roundNames[rn]);
        if (fx) {
          try { fx.property(1).setValue(rad); } catch (e7) {}
          rec.round = true; rec.roundRadius = rad; rec.roundMatch = roundNames[rn];
          added = true;
        }
      } catch (e8) { lastErr = String((e8 && e8.message) ? e8.message : e8); }
    }
    if (!added) { rec.round = false; rec.roundNote = '本机纯色层不支持圆角效果，已退回直角（需要的圆角请在 AE 里手动加或用形状层）'; rec.roundError = lastErr; }
  }
  out.push(rec);
}
return { comp: comp.name, pad: pad, opacity: op, radius: rad, count: out.length, boxes: out };
