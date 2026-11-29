// ease.preset —— 原生时间缓动预设（对标 Flow / Ease and Wizz 的预设层）
// params: comp, layers[] 或 all:true, props[](默认 ["Position","Scale","Rotation","Opacity"]),
//         preset('linear'|'smooth'|'snappy'|'easeIn'|'easeOut'|'softIn'|'softOut'|'smoothSoft'|'hold'),
//         influence(可选，覆盖预设影响力), speed(可选)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var names = __P.props || ['Position', 'Scale', 'Rotation', 'Opacity'];
var preset = String(__P.preset || 'smooth').toLowerCase();
var T = {
  linear:     { ii: 0.1, oi: 0.1, is: 0, os: 0 },
  smooth:     { ii: 33,  oi: 33,  is: 0, os: 0 },
  snappy:     { ii: 85,  oi: 85,  is: 0, os: 0 },
  easein:     { ii: 90,  oi: 10,  is: 0, os: 0 },
  easeout:    { ii: 10,  oi: 90,  is: 0, os: 0 },
  softin:     { ii: 75,  oi: 0.1, is: 0, os: 0 },
  softout:    { ii: 0.1, oi: 75,  is: 0, os: 0 },
  smoothsoft: { ii: 16,  oi: 16,  is: 0, os: 0 }
};
var isHold = (preset === 'hold');
var t = T[preset];
if (!isHold && !t) throw new Error('未知 preset "' + preset + '"，可用：linear,smooth,snappy,easeIn,easeOut,softIn,softOut,smoothSoft,hold');
if (__P.influence !== undefined && __P.influence !== null) {
  var ov = Number(__P.influence);
  if (ov < 0.1) ov = 0.1;
  if (ov > 100) ov = 100;
  t = { ii: ov, oi: ov, is: (__P.speed || 0), os: (__P.speed || 0) };
}
if (__P.speed !== undefined && __P.speed !== null && t) { t.is = Number(__P.speed); t.os = Number(__P.speed); }
var touched = 0, keyTotal = 0, out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var rec = { index: L.index, name: L.name, props: [] };
  for (var p = 0; p < names.length; p++) {
    var prop = __findProp(L, names[p]);
    if (!prop || !prop.canVaryOverTime) continue;
    var n = prop.numKeys;
    if (!n) continue;
    if (isHold) {
      for (var h = 1; h <= n; h++) {
        try { prop.setInterpolationTypeAtKey(h, KeyframeInterpolationType.HOLD); } catch (eh) {}
      }
    } else {
      var inE = new KeyframeEase(t.is, t.ii < 0.1 ? 0.1 : t.ii);
      var outE = new KeyframeEase(t.os, t.oi < 0.1 ? 0.1 : t.oi);
      for (var k = 1; k <= n; k++) {
        try { prop.setTemporalEaseAtKey(k, [inE], [outE]); } catch (ek) {
          try { prop.setTemporalEaseAtKey(k, [inE, inE, inE], [outE, outE, outE]); } catch (ek2) {}
        }
      }
    }
    touched++; keyTotal += n;
    rec.props.push({ prop: names[p], keys: n });
  }
  out.push(rec);
}
return { comp: comp.name, preset: preset, layersTouched: touched, keysTouched: keyTotal, detail: out };
