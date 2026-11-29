// beat.sync —— 把「节拍时间点」批量变成关键帧脉冲（scale 弹跳 / opacity 闪 / position 抖动）
// params: comp, layers(数组) 或 all(bool), times:[秒...](必需), mode('scale'|'opacity'|'position',默认 scale),
//         amount(强度: scale=百分比增量默认8; opacity=下沉百分比默认35; position=像素默认10),
//         decay(回落时长秒,默认0.12), base(基线,默认100; opacity 同用), ease(默认true)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有选中任何图层（用 layers 或 all 指定）');
if (!(__P.times && __P.times.length)) throw new Error('times 为空（需要节拍时间点数组）');
var mode = __P.mode ? String(__P.mode).toLowerCase() : 'scale';
var decay = (__P.decay !== undefined) ? Number(__P.decay) : 0.12;
if (decay <= 0) decay = 0.12;
var amount = Number(__P.amount !== undefined ? __P.amount : (mode === 'opacity' ? 35 : (mode === 'position' ? 10 : 8)));
var base = (__P.base !== undefined) ? Number(__P.base) : 100;
var doEase = (__P.ease !== false);
var done = [];

function __bsEase(prop) {
  if (!doEase) return;
  try {
    var n = prop.numKeys;
    for (var k = 1; k <= n; k++) {
      var e = new KeyframeEase(0, 75);
      try { prop.setTemporalEaseAtKey(k, [e], [e]); } catch (ee) {}
    }
  } catch (e0) {}
}

for (var li = 0; li < layers.length; li++) {
  var L = layers[li];
  var tg = L.property("ADBE Transform Group");
  var info = { index: L.index, name: L.name, mode: mode, pulses: __P.times.length };

  if (mode === 'scale') {
    var sc = tg.property("ADBE Scale");
    var b = sc.value;
    var peak = base + amount;
    for (var i = 0; i < __P.times.length; i++) {
      var t = Number(__P.times[i]);
      sc.setValueAtTime(t, [b[0] * peak / 100, b[1] * peak / 100]);
      sc.setValueAtTime(t + decay, [b[0], b[1]]);
    }
    __bsEase(sc);
    info.keys = sc.numKeys; info.peak = peak;
  } else if (mode === 'opacity') {
    var op = tg.property("ADBE Opacity");
    var low = base - amount; if (low < 0) low = 0;
    for (var j = 0; j < __P.times.length; j++) {
      var tj = Number(__P.times[j]);
      op.setValueAtTime(tj, base);
      op.setValueAtTime(tj + decay, low);
      op.setValueAtTime(tj + decay * 2, base);
    }
    __bsEase(op);
    info.keys = op.numKeys; info.low = low;
  } else if (mode === 'position') {
    var pos = tg.property("ADBE Position");
    var bp = pos.value;
    var is3 = (bp.length >= 3);
    for (var m = 0; m < __P.times.length; m++) {
      var tm = Number(__P.times[m]);
      var kick = ((m % 2) ? -1 : 1) * amount;
      if (is3) {
        pos.setValueAtTime(tm, [bp[0] + kick, bp[1], bp[2]]);
        pos.setValueAtTime(tm + decay, [bp[0], bp[1], bp[2]]);
      } else {
        pos.setValueAtTime(tm, [bp[0] + kick, bp[1]]);
        pos.setValueAtTime(tm + decay, [bp[0], bp[1]]);
      }
    }
    __bsEase(pos);
    info.keys = pos.numKeys; info.amount = amount;
  } else {
    throw new Error('未知 mode: ' + mode + '（scale/opacity/position）');
  }
  done.push(info);
}
return { comp: comp.name, mode: mode, timeCount: __P.times.length, count: done.length, detail: done };
