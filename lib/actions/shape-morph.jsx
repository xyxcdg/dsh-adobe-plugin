// shape.morph —— 形状路径形变（两点集之间补间，morph）
// 做法：给形状组的 ADBE Vector Shape 打两个路径关键帧（from → to），顶点数必须一致。
// 为什么不用「自动变形」：AE 的形状插值在人眼看来不够顺，两端锚点顺序不同会打十字；
//                      所以这里强制要求两端顶点数相同，并在回读里报出实际顶点数，方便对齐。
// 实测要点：Shape.inTangents / outTangents 必须与 vertices 等长（每顶点一对），否则 setValue 抛错；
//           形状图层若没有矢量组，会先补一个 Group + Path。
// params: comp, layers[] 或 all:true(必须是形状图层),
//         from:[[x,y],...] 起始顶点, to:[[x,y],...] 结束顶点（长度必须相同）,
//         start/end(秒，默认层 inPoint / inPoint+0.6), ease(bool 默认 true 两端缓动),
//         pathIndex(矢量组内路径序号，默认 1), makeGroup(bool 默认 true 缺失时自动补组)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var fromPts = __P.from || null;
var toPts = __P.to || null;
if (!fromPts || !toPts) throw new Error('shape.morph 需要 from:[[x,y],...] 与 to:[[x,y],...]');
if (fromPts.length !== toPts.length) {
  throw new Error('from 与 to 顶点数必须相同（当前 ' + fromPts.length + ' vs ' + toPts.length + '）');
}
if (fromPts.length < 2) throw new Error('至少需要 2 个顶点');
var pathIndex = (__P.pathIndex !== undefined) ? Number(__P.pathIndex) : 1;
var ease = (__P.ease !== false);
var out = [];

function __zeros(n) {
  var a = [];
  for (var i = 0; i < n; i++) a.push([0, 0]);
  return a;
}
function __shape(pts) {
  var sh = new Shape();
  sh.vertices = pts;
  sh.inTangents = __zeros(pts.length);
  sh.outTangents = __zeros(pts.length);
  sh.closed = true;
  return sh;
}
function __findShapeProp(L) {
  var root = null;
  try { root = L.property('ADBE Root Vectors Group'); } catch (e0) { root = null; }
  if (!root) return null;
  // ① 直接挂在根下的路径
  try {
    var direct = root.property('ADBE Vector Shape - Group');
    if (direct) return direct.property('ADBE Vector Shape');
  } catch (e1) {}
  // ② 在第一个矢量组里
  for (var i = 1; i <= root.numProperties; i++) {
    var g = root.property(i);
    var inner = null;
    try { inner = g.property('ADBE Vectors Group'); } catch (e2) { inner = null; }
    if (!inner) continue;
    for (var j = 1; j <= inner.numProperties; j++) {
      var c = inner.property(j);
      var mn = '';
      try { mn = c.matchName; } catch (e3) { mn = ''; }
      if (mn === 'ADBE Vector Shape - Group' || mn === 'ADBE Vector Shape - Rect' || mn === 'ADBE Vector Shape - Ellipse') {
        try { return c.property('ADBE Vector Shape'); } catch (e4) {}
      }
    }
  }
  return null;
}
function __ensureShapeProp(L) {
  var found = __findShapeProp(L);
  if (found) return found;
  if (__P.makeGroup === false) return null;
  try {
    var root2 = L.property('ADBE Root Vectors Group');
    var grp = root2.addProperty('ADBE Vector Group');
    try { grp.name = 'morphGroup'; } catch (en0) {}
    var contents = grp.property('ADBE Vectors Group');
    var pathGrp = contents.addProperty('ADBE Vector Shape - Group');
    return pathGrp.property('ADBE Vector Shape');
  } catch (e9) { return null; }
}

for (var li = 0; li < layers.length; li++) {
  var L = layers[li];
  var mn = '';
  try { mn = L.matchName; } catch (em) { mn = ''; }
  // 真机实测（AE2025）：comp.layers.addShape() 出来的形状层 matchName 是 'ADBE Vector Layer'，
  // 不是 'ADBE Shape Layer' —— 早先按后者判会把自己的形状层全部跳过。两者都认。
  var isShape = false;
  try { isShape = (L instanceof ShapeLayer) || mn === 'ADBE Vector Layer' || mn === 'ADBE Shape Layer'; } catch (ei) { isShape = (mn === 'ADBE Vector Layer'); }
  if (!isShape) { out.push({ index: L.index, name: L.name, skipped: '不是形状图层(matchName=' + mn + ')' }); continue; }
  var sp = __ensureShapeProp(L);
  if (!sp) { out.push({ index: L.index, name: L.name, error: '找不到可写的矢量路径' }); continue; }
  var t0 = (__P.start !== undefined) ? Number(__P.start) : L.inPoint;
  var t1 = (__P.end !== undefined) ? Number(__P.end) : (L.inPoint + 0.6);
  if (!(t1 > t0)) throw new Error('end 必须大于 start');
  var s0 = __shape(fromPts), s1 = __shape(toPts);
  sp.setValueAtTime(t0, s0);
  sp.setValueAtTime(t1, s1);
  if (ease) {
    for (var k = 1; k <= sp.numKeys; k++) {
      try { sp.setInterpolationTypeAtKey(k, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER); } catch (ee) {}
    }
  }
  var rb = null;
  try {
    var back = sp.keyValue(1);
    rb = { key1Vertices: back.vertices.length, numKeys: sp.numKeys };
  } catch (er) { rb = { error: String((er && er.message) ? er.message : er) }; }
  out.push({
    index: L.index, name: L.name, start: t0, end: t1, vertices: fromPts.length,
    numKeys: sp.numKeys, ease: ease, readback: rb
  });
}
return { comp: comp.name, from: fromPts.length, to: toPts.length, count: out.length, layers: out };
