// keying.luma —— 抠图/去背：Luma Key 亮度键（按亮度抠黑底/白底），可选 Invert
// params: comp, layers(数组) 或 all(bool), keyLuma(0-1,默认0), tolerance(0-1,默认0.15),
//         edgeThin(-100~100,默认0), edgeFeather(0-100,默认0), invert(bool,默认false)
function __addFx(L, matchName, displayName) {
  var fx = null;
  try { fx = L.property("ADBE Effect Parade").addProperty(matchName); } catch (e) { fx = null; }
  if (!fx && displayName) { try { fx = L.property("ADBE Effect Parade").addProperty(displayName); } catch (e2) { fx = null; } }
  return fx;
}
function __setP(fx, idx, val) {
  if (!fx) return false;
  try { fx.property(idx).setValue(val); return true; } catch (e) { return false; }
}
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有选中任何图层（用 layers 或 all 指定）');
var kl = (__P.keyLuma !== undefined) ? Number(__P.keyLuma) : 0;
var tol = (__P.tolerance !== undefined) ? Number(__P.tolerance) : 0.15;
var thin = (__P.edgeThin !== undefined) ? Number(__P.edgeThin) : 0;
var feather = (__P.edgeFeather !== undefined) ? Number(__P.edgeFeather) : 0;
var inv = (__P.invert === true);
var done = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var info = { index: L.index, name: L.name, effects: [] };
  var lk = __addFx(L, "ADBE Luma Key", "Luma Key");
  if (lk) {
    __setP(lk, 1, kl);
    __setP(lk, 2, tol);
    __setP(lk, 3, thin);
    __setP(lk, 4, feather);
    __setP(lk, 5, inv ? 1 : 0);
    try { lk.name = "LumaKey"; } catch (e3) {}
    info.effects.push("LumaKey");
  }
  done.push(info);
}
return { comp: comp.name, count: done.length, detail: done };
