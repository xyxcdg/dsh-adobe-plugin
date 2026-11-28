// prop.ease —— 批量设置时间缓动（缓入/缓出/自定义影响力）
// params: comp, layers[] 或 all:true, props[](如 ["Position","Scale","Opacity"]), influence(0-100), speed(默认 0), which('both'|'in'|'out')
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var names = __P.props || ['Position', 'Scale', 'Rotation', 'Opacity'];
var inf = (__P.influence === undefined || __P.influence === null) ? 33 : __P.influence;
var speed = (__P.speed === undefined || __P.speed === null) ? 0 : __P.speed;
var which = __P.which || 'both';
var e = new KeyframeEase(speed, inf);
var touched = 0, keyTotal = 0, out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var rec = { index: L.index, name: L.name, props: [] };
  for (var p = 0; p < names.length; p++) {
    var prop = __findProp(L, names[p]);
    if (!prop || !prop.canVaryOverTime) continue;
    var n = prop.numKeys;
    if (!n) continue;
    var inE = [], outE = [];
    for (var k = 0; k < n; k++) {
      inE.push(which === 'out' ? new KeyframeEase(speed, 0.1) : e);
      outE.push(which === 'in' ? new KeyframeEase(speed, 0.1) : e);
    }
    prop.setTemporalEaseAtKey(1, inE, outE);
    for (var k2 = 2; k2 <= n; k2++) prop.setTemporalEaseAtKey(k2, inE, outE);
    touched++; keyTotal += n;
    rec.props.push({ prop: names[p], keys: n });
  }
  out.push(rec);
}
return { comp: comp.name, layersTouched: touched, keysTouched: keyTotal, influence: inf, which: which, detail: out };
