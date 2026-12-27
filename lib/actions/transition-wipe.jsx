// transition.wipe —— 擦除转场（蒙版路径关键帧）：在目标层上打一个矩形蒙版，沿方向从边扫到另一边
// 实测（AE2025）：ADBE Mask Shape 可 setValueAtTime，顶点切线必须是 [[0,0],...] 每点一对；
//                 ADBE Mask Feather 可写；蒙版 Mode 需走 m.mode 枚举不可写数值。
// params: comp, layers[] 或 all:true, times:[秒...], direction('left'|'right'|'up'|'down' 或 角度),
//         duration(秒,默认0.35), feather(羽化像素,默认0), mode('reveal'|'hide' 默认 reveal 显示被扫区域)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!__P.times || !__P.times.length) throw new Error('transition.wipe 需要 times:[t...]');
var dur = (__P.duration !== undefined) ? Number(__P.duration) : 0.35;
if (!(dur > 0)) throw new Error('duration 必须 > 0');
var feather = (__P.feather !== undefined) ? Number(__P.feather) : 0;
var dirRaw = __P.direction !== undefined ? __P.direction : 'right';
var ang;
if (typeof dirRaw === 'number') { ang = dirRaw; }
else { var ds = String(dirRaw).toLowerCase(); ang = ds === 'left' ? 180 : ds === 'up' ? 270 : ds === 'down' ? 90 : 0; }
var W = comp.width, H = comp.height;
var out = [];
for (var li = 0; li < layers.length; li++) {
  var L = layers[li];
  var mx = L.property('ADBE Mask Parade');
  for (var t = 0; t < __P.times.length; t++) {
    var t0 = Number(__P.times[t]);
    var m = mx.addProperty('ADBE Mask Atom');
    try { m.name = 'wipe_' + t; } catch (e0) {}
    var mp = m.property('ADBE Mask Shape');
    var p0, p1;
    // 方向：right -> 从左向右露出（x 从 0 扫到 W）
    if (ang === 180) { p0 = [[W,0],[W,H],[0,H],[0,0]]; p1 = [[0,0],[0,H],[W,H],[W,0]]; }
    else if (ang === 270) { p0 = [[0,H],[W,H],[W,0],[0,0]]; p1 = [[0,0],[W,0],[W,H],[0,H]]; }
    else if (ang === 90) { p0 = [[0,0],[W,0],[W,H],[0,H]]; p1 = [[0,H],[W,H],[W,0],[0,0]]; }
    else { p0 = [[0,0],[0,H],[W,H],[W,0]]; p1 = [[W,0],[W,H],[0,H],[0,0]]; }
    var zero = [[0,0],[0,0],[0,0],[0,0]];
    var s0 = new Shape(), s1 = new Shape();
    s0.vertices = p0; s0.inTangents = zero; s0.outTangents = zero; s0.closed = true;
    s1.vertices = p1; s1.inTangents = zero; s1.outTangents = zero; s1.closed = true;
    mp.setValueAtTime(t0, s0);
    mp.setValueAtTime(t0 + dur, s1);
    if (feather > 0) { try { m.property('ADBE Mask Feather').setValue([feather, feather]); } catch (ef) {} }
    out.push({ layer: L.name, mask: m.name, t0: t0, t1: t0 + dur, keys: mp.numKeys, directionDeg: ang, vertices: mp.keyValue(2).vertices, feather: m.property('ADBE Mask Feather').value });
  }
}
return { comp: comp.name, direction: dirRaw, count: out.length, masks: out };
