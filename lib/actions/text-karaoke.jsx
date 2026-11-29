// text.karaoke —— 卡拉OK 逐字高亮（参考片/字幕最常见的「字一个个亮过来」）
// 原理：Text Animator + Range Selector，把「填充色」作为被动画属性，用 Percent Start/End 扫过
// params: comp, layers, all, highlight:[r,g,b](0-255), start(秒), end(秒),
//         mode:'fill'(默认,扫过即一直亮)|'band'(只亮一个移动窗口), bandWidth:百分比(默认30), ease:bool
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有选中任何图层（用 layers 或 all 指定）');
var hl = __P.highlight && __P.highlight.length >= 3 ? __P.highlight : [255, 220, 60];
var hlc = [Number(hl[0]) / 255, Number(hl[1]) / 255, Number(hl[2]) / 255];
var mode = __P.mode ? String(__P.mode).toLowerCase() : 'fill';
var band = (__P.bandWidth !== undefined) ? Number(__P.bandWidth) : 30;
var doEase = (__P.ease !== false);

function __applyEase(prop, t0, t1) {
  if (!doEase) return;
  try {
    var n = prop.numKeys;
    for (var k = 1; k <= n; k++) {
      var e = new KeyframeEase(0, 66);
      try { prop.setTemporalEaseAtKey(k, [e], [e]); } catch (ee) {}
    }
  } catch (e0) {}
}

var done = [];
for (var li = 0; li < layers.length; li++) {
  var L = layers[li];
  if (!(L instanceof TextLayer)) { done.push({ index: L.index, name: L.name, skipped: 'not a text layer' }); continue; }
  var t0 = (__P.start !== undefined) ? Number(__P.start) : L.inPoint;
  var t1 = (__P.end !== undefined) ? Number(__P.end) : L.outPoint;
  if (t1 <= t0) t1 = t0 + 0.5;

  var animators = L.property("ADBE Text Properties").property("ADBE Text Animators");
  var anim = animators.addProperty("ADBE Text Animator");
  anim.name = "Karaoke";
  var props = anim.property("ADBE Text Animator Properties");
  var colorProp = props.addProperty("ADBE Text Fill Color");
  colorProp.setValue(hlc);
  var selectors = anim.property("ADBE Text Selectors");
  var sel = selectors.addProperty("ADBE Text Selector");
  var startP = sel.property("ADBE Text Percent Start");
  var endP = sel.property("ADBE Text Percent End");

  var kf = 0;
  if (mode === 'band') {
    startP.setValueAtTime(t0, 0);
    startP.setValueAtTime(t1, 100 - band);
    endP.setValueAtTime(t0, band);
    endP.setValueAtTime(t1, 100);
    __applyEase(startP, t0, t1); __applyEase(endP, t0, t1);
    kf = 4;
  } else {
    startP.setValue(0);
    endP.setValueAtTime(t0, 0);
    endP.setValueAtTime(t1, 100);
    __applyEase(endP, t0, t1);
    kf = 2;
  }
  done.push({
    index: L.index, name: L.name, mode: mode, t0: t0, t1: t1,
    readback: { animatorCount: animators.numProperties, color: [Math.round(hl[0]), Math.round(hl[1]), Math.round(hl[2])], endKeys: endP.numKeys }
  });
}
return { comp: comp.name, mode: mode, highlight: [Math.round(hl[0]), Math.round(hl[1]), Math.round(hl[2])], count: done.length, detail: done };
