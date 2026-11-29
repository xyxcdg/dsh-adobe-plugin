// mask.create —— 批量创建蒙版（矩形 / 椭圆 / 自定义路径）
// params: comp, layers[] 或 all:true, mask('rect'|'ellipse'|'path'),
//         rect:[x,y,w,h]（相对图层中心）, points:[[x,y],...]（mask=path 时）,
//         closed(bool), feather, opacity, mode('add'|'subtract'|'intersect'|'none'|'lighten'|'darken'|'difference'), inverted, name
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var maskType = String(__P.mask || 'rect').toLowerCase();
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var masks = L.property("ADBE Mask Parade");
  var m = masks.addProperty("Mask");
  try { m.name = __P.name || ('Mask ' + masks.numProperties); } catch (en) {}
  var shape;
  if (maskType === 'rect') {
    var r = __P.rect || [-100, -100, 200, 200];
    var sh = new Shape();
    sh.vertices = [[r[0], r[1]], [r[0] + r[2], r[1]], [r[0] + r[2], r[1] + r[3]], [r[0], r[1] + r[3]]];
    sh.closed = true;
    shape = sh;
  } else if (maskType === 'ellipse') {
    var e = __P.rect || [-100, -100, 200, 200];
    var k = 0.5522847498;
    var cx = e[0] + e[2] / 2, cy = e[1] + e[3] / 2, rx = e[2] / 2, ry = e[3] / 2;
    var sh2 = new Shape();
    sh2.vertices = [[cx - rx, cy], [cx, cy - ry], [cx + rx, cy], [cx, cy + ry]];
    sh2.inTangents = [[0, ry * k], [-rx * k, 0], [0, -ry * k], [rx * k, 0]];
    sh2.outTangents = [[0, -ry * k], [rx * k, 0], [0, ry * k], [-rx * k, 0]];
    sh2.closed = true;
    shape = sh2;
  } else if (maskType === 'path') {
    var pts = __P.points || [];
    if (pts.length < 3) throw new Error('mask=path 需要 points 至少 3 个点');
    var sh3 = new Shape();
    sh3.vertices = pts;
    sh3.closed = (__P.closed !== false);
    shape = sh3;
  } else {
    throw new Error('未知 mask "' + maskType + '"，可用：rect,ellipse,path');
  }
  m.property("ADBE Mask Shape").setValue(shape);
  if (__P.feather !== undefined) { try { m.property("ADBE Mask Feather").setValue([Number(__P.feather), Number(__P.feather)]); } catch (ef) {} }
  if (__P.opacity !== undefined) { try { m.property("ADBE Mask Opacity").setValue(Number(__P.opacity)); } catch (eo) {} }
  if (__P.inverted) { try { m.inverted = true; } catch (ei) {} }
  if (__P.mode) {
    var mm = { add: MaskMode.ADD, subtract: MaskMode.SUBTRACT, intersect: MaskMode.INTERSECT, none: MaskMode.NONE, lighten: MaskMode.LIGHTEN, darken: MaskMode.DARKEN, difference: MaskMode.DIFFERENCE };
    var mk = String(__P.mode).toLowerCase();
    if (mm[mk] !== undefined) { try { m.maskMode = mm[mk]; } catch (em) {} }
  }
  out.push({ index: L.index, name: L.name, mask: m.name, type: maskType });
}
return { comp: comp.name, maskType: maskType, layers: out.length, detail: out };
