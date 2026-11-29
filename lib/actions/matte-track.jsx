// matte.track —— 轨道遮罩：把指定 matte 图层设为各目标图层的 Alpha/Luma 轨道遮罩
// params: comp, layers(数组=填充层) 或 all(bool), matte(遮罩层名或index,必填),
//         mode("alpha"|"luma"|"alphaInverted"|"lumaInverted",默认 "alpha"), move(bool,默认true=把遮罩层移到目标正上方)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有选中任何填充图层（用 layers 或 all 指定）');
if (__P.matte === undefined || __P.matte === null || __P.matte === '') throw new Error('matte.track 需要 matte:遮罩图层的名字或 index');
var M = null;
if (typeof __P.matte === 'number' || /^\d+$/.test(String(__P.matte))) {
  var mid = parseInt(String(__P.matte), 10);
  for (var a = 1; a <= comp.numLayers; a++) { if (comp.layer(a).index === mid) { M = comp.layer(a); break; } }
}
if (!M) { for (var b = 1; b <= comp.numLayers; b++) { if (comp.layer(b).name === String(__P.matte)) { M = comp.layer(b); break; } } }
if (!M) throw new Error('找不到遮罩图层 "' + __P.matte + '"');
var mode = __P.mode ? String(__P.mode).toLowerCase() : 'alpha';
var ttype;
try {
  if (mode === 'luma') ttype = TrackMatteType.LUMA;
  else if (mode === 'alphainverted') ttype = TrackMatteType.ALPHA_INVERTED;
  else if (mode === 'lumainverted') ttype = TrackMatteType.LUMA_INVERTED;
  else ttype = TrackMatteType.ALPHA;
} catch (e0) { throw new Error('TrackMatteType 不可用: ' + String(e0 && e0.message ? e0.message : e0)); }
var doMove = (__P.move !== false);
var done = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  if (L === M) continue;
  if (doMove) { try { M.moveBefore(L); } catch (e1) {} }
  var ok = false;
  try { L.setTrackMatte(M, ttype); ok = true; } catch (e2) { ok = false; }
  done.push({ index: L.index, name: L.name, matte: M.name, mode: mode, ok: ok });
}
return { comp: comp.name, matte: M.name, mode: mode, count: done.length, detail: done };
