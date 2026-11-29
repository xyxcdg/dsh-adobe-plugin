// layer.strobe —— 频闪/抽帧工艺（参考片 26% 的切点间隔 <75ms 就是靠这类手法堆出来的）
// mode:'flicker'  —— 不透明度按固定帧数(保持插值)在 lo/hi 之间跳变，制造高频闪断
// mode:'decimate' —— 挂 Posterize Time 效果，把图层降帧成一顿一顿的定格感
// params: comp, layers, all, mode(默认flicker), intervalFrames(默认2), lo(默认0), hi(默认100),
//         times:[t...](可选,只在这些时间点各闪一下；不给则整层持续闪), effectFps(decimate 用,默认帧率/3),
//         maxKeys(默认2000,保护上限)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有选中任何图层（用 layers 或 all 指定）');
var mode = __P.mode ? String(__P.mode).toLowerCase() : 'flicker';
var fps = comp.frameRate;
var stepFrames = (__P.intervalFrames !== undefined) ? Number(__P.intervalFrames) : 2;
if (stepFrames < 1) stepFrames = 1;
var stepSec = stepFrames / fps;
var lo = (__P.lo !== undefined) ? Number(__P.lo) : 0;
var hi = (__P.hi !== undefined) ? Number(__P.hi) : 100;
var maxKeys = (__P.maxKeys !== undefined) ? Number(__P.maxKeys) : 2000;
var done = [];

function __setHold(prop) {
  try {
    var n = prop.numKeys;
    for (var k = 1; k <= n; k++) prop.setInterpolationTypeAtKey(k, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD);
  } catch (e0) {}
}

for (var li = 0; li < layers.length; li++) {
  var L = layers[li];
  if (mode === 'decimate') {
    var efps = (__P.effectFps !== undefined) ? Number(__P.effectFps) : Math.max(1, fps / 3);
    var parade = L.property("ADBE Effect Parade");
    var eff = parade.addProperty("ADBE Posterize Time");
    try { eff.property(1).setValue(efps); } catch (e1) {}
    var rb = null; try { rb = eff.property(1).value; } catch (e2) {}
    done.push({ index: L.index, name: L.name, mode: 'decimate', effectFps: efps, readback: rb });
    continue;
  }
  // flicker
  var op = L.property("ADBE Transform Group").property("ADBE Opacity");
  var n = 0;
  if (__P.times && __P.times.length) {
    for (var ti = 0; ti < __P.times.length && n < maxKeys; ti++) {
      var tt = Number(__P.times[ti]);
      op.setValueAtTime(tt, lo);
      op.setValueAtTime(tt + stepSec, hi);
      n += 2;
    }
  } else {
    var t = L.inPoint;
    var end = L.outPoint;
    var parity = 0;
    while (t <= end && n < maxKeys) {
      op.setValueAtTime(t, parity ? hi : lo);
      parity = !parity;
      t += stepSec;
      n++;
    }
  }
  __setHold(op);
  done.push({ index: L.index, name: L.name, mode: 'flicker', keyCount: op.numKeys, intervalFrames: stepFrames, lo: lo, hi: hi });
}
return { comp: comp.name, mode: mode, count: done.length, detail: done };
