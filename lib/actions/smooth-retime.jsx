// smooth.retime —— 画面流畅：时间重映射变速 + 帧混合/像素运动（光学流）补帧
// params: comp, layers(数组) 或 all(bool), speed(目标速度百分比,默认50=半速,
//         100=原速,200=倍速,0=忽略不改时间), mode("pixelmotion"|"framemix"|"off",默认"pixelmotion"),
//         start(秒,默认图层入点), end(秒,默认图层出点)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有选中任何图层（用 layers 或 all 指定）');
var speed = (__P.speed !== undefined) ? Number(__P.speed) : 50;
var mode = __P.mode ? String(__P.mode).toLowerCase() : 'pixelmotion';
var fbType = null;
try {
  if (mode === 'framemix') fbType = FrameBlendingType.FRAME_MIX;
  else if (mode === 'off') fbType = FrameBlendingType.OFF;
  else fbType = FrameBlendingType.PIXEL_MOTION;
} catch (e0) { fbType = null; }
var done = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var t0 = (__P.start !== undefined) ? Number(__P.start) : L.inPoint;
  var t1 = (__P.end !== undefined) ? Number(__P.end) : L.outPoint;
  var info = { index: L.index, name: L.name, mode: mode, speed: speed, t0: t0, t1: t1 };
  if (fbType !== null) {
    try { L.frameBlendingType = fbType; L.frameBlending = (mode !== 'off'); info.frameBlending = mode; } catch (e1) {}
  }
  if (speed > 0 && speed !== 100 && t1 > t0) {
    try {
      L.timeRemapEnabled = true;
      var tr = L.property("ADBE Time Remapping");
      if (tr) {
        tr.setValueAtTime(t0, L.inPoint);
        tr.setValueAtTime(t1, L.inPoint + (t1 - t0) * speed / 100);
        info.remapKeys = tr.numKeys;
      }
    } catch (e2) { info.remap = "failed"; }
  }
  done.push(info);
}
return { comp: comp.name, count: done.length, detail: done };
