// grade.filmic —— 调节/影调：Exposure 曝光 + Vibrance 自然饱和度 + Tint 色调（可独立开关）
// params: comp, layers(数组) 或 all(bool), exposure(曝光档,默认0), offset(0-1,默认0),
//         gamma(0.1-3,默认1), vibrance(-100~100,默认0),
//         tintColor([r,g,b] 0-1,默认[0.18,0.10,0.35]), tintAmount(0-100,默认0)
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
var exposure = (__P.exposure !== undefined) ? Number(__P.exposure) : 0;
var offset = (__P.offset !== undefined) ? Number(__P.offset) : 0;
var gamma = (__P.gamma !== undefined) ? Number(__P.gamma) : 1;
var vib = (__P.vibrance !== undefined) ? Number(__P.vibrance) : 0;
var tintColor = __P.tintColor ? __P.tintColor : [0.18, 0.10, 0.35];
var tintAmt = (__P.tintAmount !== undefined) ? Number(__P.tintAmount) : 0;
var done = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var info = { index: L.index, name: L.name, effects: [] };
  if (exposure !== 0 || offset !== 0 || gamma !== 1) {
    var ex = __addFx(L, "ADBE Exposure", "Exposure");
    if (ex) {
      __setP(ex, 1, exposure);
      __setP(ex, 2, offset);
      __setP(ex, 3, gamma);
      info.effects.push("Exposure");
    }
  }
  if (vib !== 0) {
    var vb = __addFx(L, "ADBE Vibrance", "Vibrance");
    if (vb) { __setP(vb, 2, vib); info.effects.push("Vibrance"); }
  }
  if (tintAmt !== 0) {
    var tn = __addFx(L, "ADBE Tint", "Tint");
    if (tn) {
      __setP(tn, 1, tintColor);
      __setP(tn, 2, [1, 1, 1]);
      __setP(tn, 3, tintAmt);
      info.effects.push("Tint");
    }
  }
  done.push(info);
}
return { comp: comp.name, count: done.length, detail: done };
