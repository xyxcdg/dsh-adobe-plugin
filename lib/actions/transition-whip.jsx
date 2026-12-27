// transition.whip —— 甩镜（whip pan）+ 动感模糊：位移冲刺 + 定向模糊脉冲（AE2025 定向模糊 matchName 实测为 ADBE Motion Blur）
// params: comp, layers[] 或 all:true, times:[秒...], direction('left'|'right'|'up'|'down' 或角度数值), distance(像素,默认画宽*0.6),
//         duration(秒,默认0.3), peakBlur(像素,默认80), blur(bool 默认 true), withOpacity(bool 默认 true, 两端淡出)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var times = __P.times && __P.times.length ? __P.times : null;
if (!times) throw new Error('transition.whip 需要 times:[t...]');
var dur = (__P.duration !== undefined) ? Number(__P.duration) : 0.3;
if (!(dur > 0)) throw new Error('duration 必须 > 0');
var dist = (__P.distance !== undefined) ? Number(__P.distance) : comp.width * 0.6;
var peak = (__P.peakBlur !== undefined) ? Number(__P.peakBlur) : 80;
var dirRaw = __P.direction !== undefined ? __P.direction : 'right';
var ang;
if (typeof dirRaw === 'number') { ang = dirRaw; }
else { var ds = String(dirRaw).toLowerCase(); ang = ds === 'left' ? 180 : ds === 'up' ? 270 : ds === 'down' ? 90 : 0; }
var vx = Math.cos(ang * Math.PI / 180), vy = Math.sin(ang * Math.PI / 180);
var wantBlur = __P.blur === undefined ? true : !!__P.blur;
var wantOp = __P.withOpacity === undefined ? true : !!__P.withOpacity;
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var tr = L.property("ADBE Transform Group");
  var pp = tr.property("ADBE Position");
  var base = pp.valueAtTime(L.inPoint, false);
  var bx = Number(base[0]), by = Number(base[1]);
  var op = tr.property("ADBE Opacity");
  var fx = null, lenP = null;
  if (wantBlur) {
    fx = L.property("ADBE Effect Parade").addProperty("ADBE Motion Blur");
    fx.property("ADBE Motion Blur-0001").setValue(ang);
    lenP = fx.property("ADBE Motion Blur-0002");
    lenP.setValue(0);
  }
  var n = 0;
  for (var t = 0; t < times.length; t++) {
    var t0 = Number(times[t]);
    var tMid = t0 + dur / 2;
    var t1 = t0 + dur;
    pp.setValueAtTime(t0, [bx - vx * dist / 2, by - vy * dist / 2]);
    pp.setValueAtTime(tMid, [bx, by]);
    pp.setValueAtTime(t1, [bx + vx * dist / 2, by + vy * dist / 2]);
    if (wantOp) { op.setValueAtTime(t0, 0); op.setValueAtTime(tMid, 100); op.setValueAtTime(t1, 100); }
    if (wantBlur && lenP) { lenP.setValueAtTime(t0, 0); lenP.setValueAtTime(tMid, peak); lenP.setValueAtTime(t1, 0); }
    n++;
  }
  out.push({ index: L.index, name: L.name, whips: n, directionDeg: ang, distance: dist, duration: dur, blurFx: fx ? fx.name : null, blurPeak: lenP ? lenP.valueAtTime(Number(times[0]) + dur / 2, false) : 0 });
}
return { comp: comp.name, times: times, count: out.length, layers: out };
