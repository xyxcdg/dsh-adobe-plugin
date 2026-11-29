// pip.layout —— 画中画：把图层缩放到指定比例并摆到画面某角/中央，可选描边底框
// params: comp, layers(数组) 或 all(bool), scale(百分比,默认40),
//         corner("tl"|"tr"|"bl"|"br"|"c",默认"br"), margin(像素,默认40),
//         border(bool,默认true), borderColor([r,g,b] 0-1,默认[1,1,1]), borderWidth(像素,默认4)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有选中任何图层（用 layers 或 all 指定）');
var sc = (__P.scale !== undefined) ? Number(__P.scale) : 40;
var corner = __P.corner ? String(__P.corner).toLowerCase() : 'br';
var margin = (__P.margin !== undefined) ? Number(__P.margin) : 40;
var doBorder = (__P.border !== false);
var bColor = __P.borderColor ? __P.borderColor : [1, 1, 1];
var bw = (__P.borderWidth !== undefined) ? Number(__P.borderWidth) : 4;
var W = comp.width, H = comp.height;
var done = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var tg = L.property("ADBE Transform Group");
  var srcW = W, srcH = H;
  try { if (L.source && L.source.width) { srcW = L.source.width; srcH = L.source.height; } } catch (e0) {}
  var lw = srcW * sc / 100, lh = srcH * sc / 100;
  var x, y;
  if (corner === 'tl') { x = margin + lw / 2; y = margin + lh / 2; }
  else if (corner === 'tr') { x = W - margin - lw / 2; y = margin + lh / 2; }
  else if (corner === 'bl') { x = margin + lw / 2; y = H - margin - lh / 2; }
  else if (corner === 'c') { x = W / 2; y = H / 2; }
  else { x = W - margin - lw / 2; y = H - margin - lh / 2; }
  var scp = tg.property("ADBE Scale");
  var base = scp.value;
  scp.setValue([base[0] * sc / 100, base[1] * sc / 100]);
  var pos = tg.property("ADBE Position");
  var pv = pos.value;
  if (pv.length >= 3) pos.setValue([x, y, pv[2]]); else pos.setValue([x, y]);
  var info = { index: L.index, name: L.name, corner: corner, scale: sc, pos: [Math.round(x), Math.round(y)] };
  if (doBorder) {
    try {
      var bl = comp.layers.addSolid(bColor, "PIP_Border_" + L.index, Math.round(lw + bw * 2), Math.round(lh + bw * 2), 1.0, comp.duration);
      var btg = bl.property("ADBE Transform Group");
      var bp = btg.property("ADBE Position");
      var bpv = bp.value;
      if (bpv.length >= 3) bp.setValue([x, y, bpv[2]]); else bp.setValue([x, y]);
      bl.moveAfter(L);
      info.border = bl.name;
    } catch (e1) { info.border = "failed"; }
  }
  done.push(info);
}
return { comp: comp.name, count: done.length, detail: done };
