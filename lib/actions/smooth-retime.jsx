// smooth.retime —— 画面流畅：时间重映射变速 + 帧混合/像素运动（光学流）补帧
// params: comp, layers(数组) 或 all(bool), speed(目标速度百分比,默认50=半速,
//         100=原速,200=倍速,0=忽略不改时间), mode("pixelmotion"|"framemix"|"off",默认"pixelmotion"),
//         start(秒,默认图层入点), end(秒,默认图层出点)
//
// 注意：时间重映射只对「有素材(footage)」的图层有效。纯色/形状/文字/空对象没有 timeRemap，
// 这类图层会被标记 remap='skipped'（不是失败），仍然会试着设置帧混合类型。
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

  // 判断是否有可重映射的素材（solid/shape/text/null 都没有 timeRemap）
  var hasFootage = false;
  try { hasFootage = !!(L.source && L.source.mainSource && L.source.mainSource.isStill !== undefined); } catch (eH) { hasFootage = !!L.source; }
  try { if (L.source && L.source.file) hasFootage = true; } catch (eH2) {}

  if (fbType !== null) {
    try { L.frameBlendingType = fbType; L.frameBlending = (mode !== 'off'); info.frameBlending = mode; } catch (e1) { info.frameBlending = 'skipped'; }
  }

  if (speed > 0 && speed !== 100 && t1 > t0) {
    if (!hasFootage) {
      info.remap = 'skipped';
      info.reason = '图层无素材（纯色/形状/文字/空对象不支持时间重映射）';
    } else {
      var tr = null;
      try { L.timeRemapEnabled = true; tr = L.property("ADBE Time Remapping"); } catch (e2a) { tr = null; }
      if (!tr) {
        info.remap = 'skipped';
        info.reason = '该图层无时间重映射属性';
      } else {
        try {
          tr.setValueAtTime(t0, L.inPoint);
          tr.setValueAtTime(t1, L.inPoint + (t1 - t0) * speed / 100);
          info.remap = 'ok';
          info.remapKeys = tr.numKeys;
        } catch (e2) { info.remap = 'failed'; info.reason = String(e2); }
      }
    }
  } else {
    info.remap = 'none';
  }
  done.push(info);
}
return { comp: comp.name, count: done.length, detail: done };
