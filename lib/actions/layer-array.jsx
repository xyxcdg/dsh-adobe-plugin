// layer.array —— 阵列复制（线性 / 网格 / 圆形），对标「一键阵列/克隆」
// params: comp, layers[] 或 all:true, count(每个源层复制总数,含源层), layout('line'|'grid'|'circle'),
//         dx, dy, cols, radius, faceOut(bool, 圆形排列时朝外旋转), nameSuffix(bool)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var count = Number(__P.count || 3);
if (count < 2) throw new Error('count 至少为 2');
var layout = String(__P.layout || 'line').toLowerCase();
var dx = (__P.dx !== undefined) ? Number(__P.dx) : 100;
var dy = (__P.dy !== undefined) ? Number(__P.dy) : 0;
var cols = (__P.cols !== undefined) ? Number(__P.cols) : Math.ceil(Math.sqrt(count));
var radius = (__P.radius !== undefined) ? Number(__P.radius) : 200;
var created = [];
for (var i = 0; i < layers.length; i++) {
  var src = layers[i];
  var tg = src.property("ADBE Transform Group");
  var basePos;
  try { basePos = tg.property("ADBE Position").value; } catch (e0) { basePos = [comp.width / 2, comp.height / 2]; }
  var srcName = src.name;
  for (var c = 1; c < count; c++) {
    var dup = src.duplicate();
    if (__P.nameSuffix) { try { dup.name = srcName + ' ' + c; } catch (en) {} }
    var px = 0, py = 0, rot = 0;
    if (layout === 'line') { px = dx * c; py = dy * c; }
    else if (layout === 'grid') { px = dx * (c % cols); py = dy * Math.floor(c / cols); }
    else if (layout === 'circle') { var ang = (360 / count) * c; var rad = ang * Math.PI / 180; px = radius * Math.cos(rad); py = radius * Math.sin(rad); if (__P.faceOut) rot = ang; }
    var dtg = dup.property("ADBE Transform Group");
    try { dtg.property("ADBE Position").setValue([basePos[0] + px, basePos[1] + py]); } catch (ep) {}
    if (rot) { try { dtg.property("ADBE Rotate Z").setValue(rot); } catch (er) {} }
    created.push({ index: dup.index, name: dup.name });
  }
}
return { comp: comp.name, layout: layout, countPerSource: count - 1, total: created.length, created: created };
