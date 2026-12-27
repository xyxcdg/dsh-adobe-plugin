// transition.flip3d —— 3D 翻转转场（图层绕 Y 轴翻转 0→90 或 90→0，配合 X 轴可做竖翻）
// 实测（AE2025）：l.threeDLayer=true 后 ADBE Rotate Y 可 setValueAtTime，keys 回读成功
// params: comp, layers[] 或 all:true, times:[秒...], axis('y'|'x' 默认 y), angle(翻转角度,默认90),
//         direction('in'|'out' 默认 in: 0→angle; out: angle→0), duration(秒,默认0.4)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!__P.times || !__P.times.length) throw new Error('transition.flip3d 需要 times:[t...]');
var dur = (__P.duration !== undefined) ? Number(__P.duration) : 0.4;
if (!(dur > 0)) throw new Error('duration 必须 > 0');
var axis = String(__P.axis || 'y').toLowerCase() === 'x' ? 'x' : 'y';
var angle = (__P.angle !== undefined) ? Number(__P.angle) : 90;
var dir = String(__P.direction || 'in').toLowerCase() === 'out' ? 'out' : 'in';
var propName = axis === 'x' ? 'ADBE Rotate X' : 'ADBE Rotate Y';
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  try { L.threeDLayer = true; } catch (e0) {}
  var r = null;
  try { r = L.property('ADBE Transform Group').property(propName); } catch (e1) {}
  if (!r) { out.push({ index: L.index, name: L.name, error: '取不到 ' + propName }); continue; }
  var n = 0;
  for (var t = 0; t < __P.times.length; t++) {
    var t0 = Number(__P.times[t]);
    var a0 = dir === 'in' ? 0 : angle;
    var a1 = dir === 'in' ? angle : 0;
    r.setValueAtTime(t0, a0);
    r.setValueAtTime(t0 + dur, a1);
    n++;
  }
  out.push({ index: L.index, name: L.name, threeD: L.threeDLayer, axis: axis, angle: angle, direction: dir, rotations: n, keys: r.numKeys, readback: r.valueAtTime(Number(__P.times[0]) + dur / 2, false) });
}
return { comp: comp.name, axis: axis, count: out.length, layers: out };
