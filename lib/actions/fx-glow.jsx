// fx.glow —— 光效/视觉冲击：Glow 辉光（阈值/半径/强度），抽出高光外发光
// params: comp, layers(数组) 或 all(bool), threshold(0-100,默认60), radius(像素,默认20),
//         intensity(0-3,默认1.2), glowColor([r,g,b] 0-1,可选=着色后辉光)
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
var threshold = (__P.threshold !== undefined) ? Number(__P.threshold) : 60;
var radius = (__P.radius !== undefined) ? Number(__P.radius) : 20;
var intensity = (__P.intensity !== undefined) ? Number(__P.intensity) : 1.2;
var done = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var info = { index: L.index, name: L.name };
  var gl = __addFx(L, "ADBE Glow", "Glow");
  if (gl) {
    __setP(gl, 1, threshold);
    __setP(gl, 2, radius);
    __setP(gl, 3, intensity);
    info.glow = true;
  } else { info.glow = false; }
  done.push(info);
}
return { comp: comp.name, count: done.length, detail: done };
