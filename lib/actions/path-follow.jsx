// path.follow —— 沿路径运动（蒙版路径 → 位置/朝向表达式）
// 为什么走表达式而不是关键帧：路径改一个点，运动轨迹立刻跟着变，不用重打几十个键。
// 实测要点：maskPath.pointOnPath(p, false) 返回的是「图层空间」坐标，必须再 toComp 换到合成空间，
//           否则引导层一旦位移/缩放，物体就会飘走；朝向用相邻两点差算，比 tangentOnPath 抗缩放缩放变形。
// params: comp, layers[] 或 all:true,
//         guide(合成内带蒙版的引导层名) 或 points([ [x,y], ... ] 自动新建引导层),
//         maskIndex(默认1), closed(bool), start/end(秒，默认层 in/out),
//         orient(bool 默认 true 沿切线朝向), offset(0-1 起点偏移)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var pts = __P.points || null;
var guide = null;
var maskIndex = (__P.maskIndex !== undefined) ? Number(__P.maskIndex) : 1;
if (pts && pts.length >= 2) {
  guide = comp.layers.addNull(comp.duration);
  try { guide.name = String(__P.guide || 'PATH_GUIDE'); } catch (en) {}
  try { guide.enabled = false; } catch (ed) {}
  var m = guide.property('ADBE Mask Parade').addProperty('Mask');
  var sh = new Shape();
  sh.vertices = pts;
  sh.closed = (__P.closed === true);
  m.property('ADBE Mask Shape').setValue(sh);
  maskIndex = 1;
} else {
  var gname = (__P.guide !== undefined && __P.guide !== null) ? String(__P.guide) : '';
  if (!gname) throw new Error('path.follow 需要 guide:带蒙版的引导层名，或 points:[[x,y],...] 自动建引导层');
  for (var gi = 1; gi <= comp.numLayers; gi++) {
    if (comp.layer(gi).name === gname) { guide = comp.layer(gi); break; }
  }
  if (!guide) throw new Error('找不到引导层 "' + gname + '"');
}
var orient = (__P.orient !== false);
var offset = (__P.offset !== undefined) ? Number(__P.offset) : 0;
if (offset < 0) offset = 0;
if (offset > 1) offset = 1;
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var t0 = (__P.start !== undefined) ? Number(__P.start) : L.inPoint;
  var t1 = (__P.end !== undefined) ? Number(__P.end) : L.outPoint;
  var head = 'var g = thisComp.layer(' + __lit(guide.name) + ');\n'
    + 'var mp = g.mask(' + maskIndex + ');\n'
    + 'var t0 = ' + t0 + ', t1 = ' + t1 + ', off = ' + offset + ';\n'
    + 'var p = (t1 > t0) ? (time - t0) / (t1 - t0) : 1;\n'
    + 'p = off + (1 - off) * p;\n'
    + 'if (p < 0) p = 0;\n'
    + 'if (p > 1) p = 1;\n';
  var tg = L.property('ADBE Transform Group');
  var pp = tg.property('ADBE Position');
  pp.expression = head + 'g.toComp(mp.pointOnPath(p, false));';
  var rec = {
    index: L.index, name: L.name, guide: guide.name, mask: maskIndex,
    t0: t0, t1: t1, offset: offset, orient: orient, posReadback: false, rotReadback: false
  };
  try { rec.posReadback = String(pp.expression).length > 0; } catch (e1) { rec.posReadback = false; }
  if (orient) {
    var rotExpr = head
      + 'var p2 = Math.min(1, p + 0.001);\n'
      + 'var a1 = g.toComp(mp.pointOnPath(p, false));\n'
      + 'var a2 = g.toComp(mp.pointOnPath(p2, false));\n'
      + 'var dx = a2[0] - a1[0], dy = a2[1] - a1[1];\n'
      + 'if (dx === 0 && dy === 0) value; else Math.atan2(dy, dx) * 180 / Math.PI;';
    var rp = tg.property('ADBE Rotate Z');
    try {
      rp.expression = rotExpr;
      rec.rotReadback = String(rp.expression).length > 0;
    } catch (e2) { rec.rotReadback = false; rec.rotError = String((e2 && e2.message) ? e2.message : e2); }
  }
  out.push(rec);
}
return { comp: comp.name, guide: guide.name, mask: maskIndex, count: out.length, layers: out };
