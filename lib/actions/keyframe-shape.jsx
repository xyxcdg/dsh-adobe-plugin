// keyframe.shape —— 关键帧塑形：批量把关键帧的插值与速度手柄设成 smooth/linear/hold/easyEase
// params: comp, layers(数组) 或 all(bool), props(数组,默认["position","scale","opacity","rotation"]),
//         mode("smooth"|"linear"|"hold"|"easyease",默认"smooth"),
//         influence(0-100,默认33), speed(像素/秒,默认0)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有选中任何图层（用 layers 或 all 指定）');
var props = __P.props && __P.props.length ? __P.props : ["position", "scale", "opacity", "rotation"];
var mode = __P.mode ? String(__P.mode).toLowerCase() : 'smooth';
var infl = (__P.influence !== undefined) ? Number(__P.influence) : 33;
var spd = (__P.speed !== undefined) ? Number(__P.speed) : 0;
var done = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var info = { index: L.index, name: L.name, props: [] };
  for (var j = 0; j < props.length; j++) {
    var p = __findProp(L, props[j]);
    if (!p || p.numKeys < 1) continue;
    var n = p.numKeys, k;
    if (mode === 'hold') {
      for (k = 1; k <= n; k++) { try { p.setInterpolationTypeAtKey(k, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD); } catch (e0) {} }
    } else if (mode === 'linear') {
      var le = new KeyframeEase(0, 0);
      for (k = 1; k <= n; k++) {
        try { p.setInterpolationTypeAtKey(k, KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR); } catch (e1) {}
        try { p.setTemporalEaseAtKey(k, [le], [le], [le]); } catch (e2) {}
      }
    } else {
      var infl2 = (mode === 'easyease') ? 33 : infl;
      var be = new KeyframeEase(spd, infl2);
      for (k = 1; k <= n; k++) {
        try { p.setInterpolationTypeAtKey(k, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER); } catch (e3) {}
        try { p.setTemporalEaseAtKey(k, [be], [be], [be]); } catch (e4) {}
      }
    }
    info.props.push({ prop: String(props[j]), keys: n, mode: mode });
  }
  done.push(info);
}
return { comp: comp.name, count: done.length, detail: done };
