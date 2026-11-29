// keying.chroma —— 抠图/去背：Color Key 色键 + Spill Suppressor 溢色抑制
// params: comp, layers(数组) 或 all(bool), keyColor([r,g,b] 0-1,默认 [0,1,0]),
//         tolerance(0-1,默认0.1), edgeThin(-100~100,默认0), edgeFeather(0-100,默认0),
//         spill(bool,默认true), spillColor([r,g,b],默认同keyColor)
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
var keyColor = __P.keyColor ? __P.keyColor : [0, 1, 0];
var spillColor = __P.spillColor ? __P.spillColor : keyColor;
var tol = (__P.tolerance !== undefined) ? Number(__P.tolerance) : 0.1;
var thin = (__P.edgeThin !== undefined) ? Number(__P.edgeThin) : 0;
var feather = (__P.edgeFeather !== undefined) ? Number(__P.edgeFeather) : 0;
var doSpill = (__P.spill !== false);
var done = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var info = { index: L.index, name: L.name, effects: [] };
  var ck = __addFx(L, "ADBE Color Key", "Color Key");
  if (ck) {
    __setP(ck, 1, keyColor);
    __setP(ck, 2, tol);
    __setP(ck, 3, thin);
    __setP(ck, 4, feather);
    try { ck.name = "ColorKey"; } catch (e3) {}
    info.effects.push("ColorKey");
  }
  if (doSpill) {
    var sp = __addFx(L, "ADBE Spill Suppressor", "Spill Suppressor");
    if (sp) {
      __setP(sp, 1, spillColor);
      __setP(sp, 2, 100);
      info.effects.push("SpillSuppressor");
    }
  }
  done.push(info);
}
return { comp: comp.name, count: done.length, detail: done };
