// shape.trimpath —— 形状图层「描边生长」动画（Trim Paths 从 from% 动画到 to%）
// 对标 MG 动画里最常见的线条/描边生长效果
// params: comp, layers[] 或 all:true, start(秒,默认0), end(秒,默认 comp.duration),
//         from(默认0), to(默认100), offset(默认0), reverse(bool)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var frm = (__P.from !== undefined) ? Number(__P.from) : 0;
var to = (__P.to !== undefined) ? Number(__P.to) : 100;
var t0 = (__P.start !== undefined) ? Number(__P.start) : 0;
var t1 = (__P.end !== undefined) ? Number(__P.end) : comp.duration;
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var isShape = false;
  try { isShape = (L.matchName === 'ADBE Vector Layer'); } catch (e0) { isShape = false; }
  if (!isShape) { out.push({ index: L.index, name: L.name, error: '不是形状图层（matchName=' + L.matchName + '）' }); continue; }
  var root = L.property("ADBE Root Vectors Group");
  var added = 0;
  for (var g = 1; g <= root.numProperties; g++) {
    var gp = root.property(g);
    var mn = ''; try { mn = gp.matchName; } catch (e1) { mn = ''; }
    if (mn !== 'ADBE Vector Group') continue;
    var content = gp.property("ADBE Vectors Group");
    var tp = content.addProperty("ADBE Vector Filter - Trim");
    var endP = tp.property("ADBE Vector Trim End");
    var startP = tp.property("ADBE Vector Trim Start");
    if (__P.offset !== undefined) { try { tp.property("ADBE Vector Trim Offset").setValue(Number(__P.offset)); } catch (eo) {} }
    if (__P.reverse) {
      startP.setValueAtTime(t0, 100 - frm);
      startP.setValueAtTime(t1, 100 - to);
      endP.setValueAtTime(t0, 100);
    } else {
      startP.setValue(0);
      endP.setValueAtTime(t0, frm);
      endP.setValueAtTime(t1, to);
    }
    added++;
  }
  out.push({ index: L.index, name: L.name, trimAdded: added, from: frm, to: to, t0: t0, t1: t1 });
}
return { comp: comp.name, from: frm, to: to, start: t0, end: t1, detail: out };
