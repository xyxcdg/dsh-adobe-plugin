// shape.create —— 形状图层生成器（rect / ellipse / polystar / star / polygon）
// params: comp, shape('rect'|'ellipse'|'polystar'|'star'|'polygon'), size:[w,h], position:[x,y],
//         roundness, points, outerRadius, innerRadius, rotation,
//         fill:[r,g,b,(a)] 或 false, stroke:[r,g,b,(a)], strokeWidth, name
var comp = __targetComp(__P);
var shape = String(__P.shape || 'rect').toLowerCase();
var size = __P.size || [200, 200];
var pos = __P.position || [comp.width / 2, comp.height / 2];
var L = comp.layers.addShape();
if (__P.name) L.name = __P.name;
// 图层位置放到 pos，形状在组内居中于 [0,0]——避免"图层位置 + 形状内部位置"双重偏移
try { L.property("ADBE Transform Group").property("ADBE Position").setValue([Number(pos[0]), Number(pos[1])]); } catch (ep) {}
var root = L.property("ADBE Root Vectors Group");
var grp = root.addProperty("ADBE Vector Group");
grp.name = "Group 1";
var content = grp.property("ADBE Vectors Group");
if (shape === 'rect') {
  var r = content.addProperty("ADBE Vector Shape - Rect");
  r.property("ADBE Vector Rect Size").setValue([Number(size[0]), Number(size[1])]);
  r.property("ADBE Vector Rect Position").setValue([0, 0]);
  if (__P.roundness) { try { r.property("ADBE Vector Rect Roundness").setValue(Number(__P.roundness)); } catch (e0) {} }
} else if (shape === 'ellipse') {
  var el = content.addProperty("ADBE Vector Shape - Ellipse");
  el.property("ADBE Vector Ellipse Size").setValue([Number(size[0]), Number(size[1])]);
  el.property("ADBE Vector Ellipse Position").setValue([0, 0]);
} else if (shape === 'polystar' || shape === 'star' || shape === 'polygon') {
  var ps = content.addProperty("ADBE Vector Shape - Star");
  var ptType = (shape === 'polygon') ? 1 : 2; // 1=polygon, 2=star
  try { ps.property("ADBE Vector Star Type").setValue(ptType); } catch (e1) {}
  var pts = __P.points || 5;
  ps.property("ADBE Vector Star Points").setValue(Number(pts));
  var orad = (__P.outerRadius !== undefined) ? Number(__P.outerRadius) : (Math.min(size[0], size[1]) / 2);
  ps.property("ADBE Vector Star Outer Radius").setValue(orad);
  if (shape !== 'polygon') {
    var irad = (__P.innerRadius !== undefined) ? Number(__P.innerRadius) : orad * 0.5;
    try { ps.property("ADBE Vector Star Inner Radius").setValue(irad); } catch (e2) {}
  }
  if (__P.rotation !== undefined) { try { ps.property("ADBE Vector Star Rotation").setValue(Number(__P.rotation)); } catch (e3) {} }
  try { ps.property("ADBE Vector Star Position").setValue([0, 0]); } catch (e4) {}
} else {
  throw new Error('未知 shape "' + shape + '"，可用：rect,ellipse,polystar,star,polygon');
}
if (__P.fill !== false) {
  var fa = (__P.fill && __P.fill.length >= 3) ? __P.fill : [255, 255, 255, 1];
  if (fa.length === 3) fa = [fa[0], fa[1], fa[2], 1];
  var fc = content.addProperty("ADBE Vector Graphic - Fill");
  fc.property("ADBE Vector Fill Color").setValue([fa[0] / 255, fa[1] / 255, fa[2] / 255]);
  try { fc.property("ADBE Vector Fill Opacity").setValue(fa[3] * 100); } catch (ef) {}
}
if (__P.stroke && __P.stroke.length) {
  var sa = (__P.stroke.length >= 3) ? __P.stroke : [0, 0, 0, 1];
  if (sa.length === 3) sa = [sa[0], sa[1], sa[2], 1];
  var sc = content.addProperty("ADBE Vector Graphic - Stroke");
  sc.property("ADBE Vector Stroke Color").setValue([sa[0] / 255, sa[1] / 255, sa[2] / 255]);
  sc.property("ADBE Vector Stroke Width").setValue(Number(__P.strokeWidth || 4));
}
return { index: L.index, name: L.name, shape: shape, position: [Number(pos[0]), Number(pos[1])] };
