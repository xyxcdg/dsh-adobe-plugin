// time.ramp —— 速度坡道（快-慢-快）：把速度点积分成时间重映射关键帧
// 实测：预合成/素材层可开 timeRemapEnabled；必须先保留原有首尾锚点、追加新键后再删多余键（全删会令属性失效）。
// params: comp, layers[] 或 all:true, speeds:[{t,speed}]（按 t 升序，speed 为倍速；省略用快慢快预设）,
//         at(起点秒,默认图层 inPoint), fast(默认2.0), slow(默认0.25), rampSec(默认0.4), holdEnd(bool 默认 true)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var out = [];
function __r3(v) { return Math.round(v * 1000) / 1000; }
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var can = false; try { can = L.canSetTimeRemapEnabled; } catch (e0) { can = false; }
  if (!can) { out.push({ index: L.index, name: L.name, error: '该层不支持时间重映射（纯色/文字/空对象等请先预合成）' }); continue; }
  var at = (__P.at !== undefined) ? Number(__P.at) : L.inPoint;
  var pts = __P.speeds && __P.speeds.length ? __P.speeds : null;
  if (!pts) {
    var fast = (__P.fast !== undefined) ? Number(__P.fast) : 2.0;
    var slow = (__P.slow !== undefined) ? Number(__P.slow) : 0.25;
    var rs = (__P.rampSec !== undefined) ? Number(__P.rampSec) : 0.4;
    pts = [
      { t: at, speed: fast },
      { t: at + rs, speed: fast },
      { t: at + rs * 2, speed: slow },
      { t: at + rs * 3, speed: slow },
      { t: at + rs * 4, speed: fast }
    ];
  }
  L.timeRemapEnabled = true;
  var tr = L.property('ADBE Time Remapping');
  var src = 0;
  var keys = [{ t: at, src: 0 }];
  var maxT = L.outPoint;
  for (var k = 1; k < pts.length; k++) {
    var dt = Number(pts[k].t) - Number(pts[k-1].t);
    if (dt < 0) { out.push({ index: L.index, name: L.name, error: 'speeds 的 t 必须升序' }); break; }
    var sp0 = Number(pts[k-1].speed), sp1 = Number(pts[k].speed);
    src += (sp0 + sp1) / 2 * dt;
    var tt = Number(pts[k].t);
    if (tt > maxT) { tt = maxT; }
    keys.push({ t: tt, src: src });
    if (Number(pts[k].t) > maxT) break;
  }
  var wanted = [];
  for (var a = 0; a < keys.length; a++) {
    tr.setValueAtTime(keys[a].t, keys[a].src);
    wanted.push(keys[a].t);
  }
  // 删除不在目标列表中的旧键（从后往前，避免索引漂移）
  for (var j = tr.numKeys; j >= 1; j--) {
    var kt = tr.keyTime(j), keep = false;
    for (var w = 0; w < wanted.length; w++) { if (Math.abs(kt - wanted[w]) < 1e-4) { keep = true; break; } }
    if (!keep) { try { tr.removeKey(j); } catch (er) { } }
  }
  try { tr.setInterpolationTypeAtKey(1, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER); } catch (eb) {}
  var times = [], vals = [];
  for (var q = 1; q <= tr.numKeys; q++) { times.push(__r3(tr.keyTime(q))); vals.push(__r3(tr.keyValue(q))); }
  out.push({ index: L.index, name: L.name, keyCount: tr.numKeys, keyTimes: times, sourceTimes: vals, totalSourceAdvance: __r3(src), at: at });
}
return { comp: comp.name, count: out.length, layers: out };
