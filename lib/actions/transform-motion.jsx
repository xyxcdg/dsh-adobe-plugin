// transform.motion —— 运镜/位移关键帧一键生成（punchIn 推近 / punchOut 拉回 / zoomOut 拉远 / drift 缓移 / shake 手持抖 / rotate 缓转）
// params: comp, layers(数组) 或 all(bool), mode('punchIn'|'punchOut'|'zoomOut'|'drift'|'shake'|'rotate',默认 punchIn),
//         scaleFrom(默认按 mode), scaleTo(默认按 mode), dx/dy(位移像素,默认0), rotFrom/rotTo(度),
//         amp(抖动幅度像素,默认6), freq(抖动频率Hz,默认12), start(秒,默认图层入点), end(秒,默认图层出点), ease(默认true)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有选中任何图层（用 layers 或 all 指定）');
var mode = __P.mode ? String(__P.mode).toLowerCase() : 'punchin';
var doEase = (__P.ease !== false);
var done = [];

function __tmEase(prop) {
  if (!doEase) return;
  try {
    var n = prop.numKeys;
    for (var k = 1; k <= n; k++) {
      var e = new KeyframeEase(0, 66);
      try { prop.setTemporalEaseAtKey(k, [e], [e]); } catch (ee) {}
    }
  } catch (e0) {}
}

for (var li = 0; li < layers.length; li++) {
  var L = layers[li];
  var tg = L.property("ADBE Transform Group");
  var t0 = (__P.start !== undefined) ? Number(__P.start) : L.inPoint;
  var t1 = (__P.end !== undefined) ? Number(__P.end) : L.outPoint;
  if (t1 <= t0) t1 = t0 + 0.5;
  var info = { index: L.index, name: L.name, mode: mode, t0: t0, t1: t1 };

  if (mode === 'punchin' || mode === 'punchout' || mode === 'zoomout') {
    var sc = tg.property("ADBE Scale");
    var b = sc.value;
    var s0 = 100, s1 = 118;
    if (mode === 'punchout') { s0 = 118; s1 = 100; }
    if (mode === 'zoomout') { s0 = 130; s1 = 100; }
    if (__P.scaleFrom !== undefined) s0 = Number(__P.scaleFrom);
    if (__P.scaleTo !== undefined) s1 = Number(__P.scaleTo);
    sc.setValueAtTime(t0, [b[0] * s0 / 100, b[1] * s0 / 100]);
    sc.setValueAtTime(t1, [b[0] * s1 / 100, b[1] * s1 / 100]);
    __tmEase(sc);
    info.scaleFrom = s0; info.scaleTo = s1; info.keys = sc.numKeys;
  } else if (mode === 'drift') {
    var pos = tg.property("ADBE Position");
    var base = pos.value;
    var dx = (__P.dx !== undefined) ? Number(__P.dx) : 0;
    var dy = (__P.dy !== undefined) ? Number(__P.dy) : 0;
    if (base.length >= 3) {
      pos.setValueAtTime(t0, [base[0], base[1], base[2]]);
      pos.setValueAtTime(t1, [base[0] + dx, base[1] + dy, base[2]]);
    } else {
      pos.setValueAtTime(t0, [base[0], base[1]]);
      pos.setValueAtTime(t1, [base[0] + dx, base[1] + dy]);
    }
    __tmEase(pos);
    info.dx = dx; info.dy = dy; info.keys = pos.numKeys;
  } else if (mode === 'rotate') {
    var rz = tg.property("ADBE Rotate Z");
    var r0 = (__P.rotFrom !== undefined) ? Number(__P.rotFrom) : -6;
    var r1 = (__P.rotTo !== undefined) ? Number(__P.rotTo) : 0;
    rz.setValueAtTime(t0, r0);
    rz.setValueAtTime(t1, r1);
    __tmEase(rz);
    info.rotFrom = r0; info.rotTo = r1; info.keys = rz.numKeys;
  } else if (mode === 'shake') {
    var pos2 = tg.property("ADBE Position");
    var b2 = pos2.value;
    var amp = (__P.amp !== undefined) ? Number(__P.amp) : 6;
    var freq = (__P.freq !== undefined) ? Number(__P.freq) : 12;
    if (freq < 1) freq = 1;
    var step = 1 / freq;
    var is3 = (b2.length >= 3);
    var t = t0; var idx = 0; var maxK = 600;
    while (t <= t1 && idx < maxK) {
      var sx = ((idx % 2) ? -1 : 1) * amp * (0.6 + ((idx * 37) % 40) / 100);
      var sy = ((idx % 3 === 0) ? 1 : ((idx % 2) ? -1 : 1)) * amp * (0.4 + ((idx * 53) % 50) / 100);
      if (is3) pos2.setValueAtTime(t, [b2[0] + sx, b2[1] + sy, b2[2]]);
      else pos2.setValueAtTime(t, [b2[0] + sx, b2[1] + sy]);
      t += step; idx++;
    }
    info.amp = amp; info.freq = freq; info.keys = pos2.numKeys;
  } else {
    throw new Error('未知 mode: ' + mode + '（punchIn/punchOut/zoomOut/drift/shake/rotate）');
  }
  done.push(info);
}
return { comp: comp.name, mode: mode, count: done.length, detail: done };
