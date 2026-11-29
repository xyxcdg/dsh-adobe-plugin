// text.animator —— 文字动画预设（逐字入场 / 淡入 / 缩放弹跳 / 上滑）
// params: comp, layers[] 或 all:true, preset('typewriter'|'fadeIn'|'scalePop'|'slideUp'),
//         start(秒), end(秒), amount(slideUp 位移px), smoothness(0-100, 仅 fade/scale/slide)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var preset = String(__P.preset || 'fadeIn').toLowerCase();
var t0 = (__P.start !== undefined) ? Number(__P.start) : 0;
var t1 = (__P.end !== undefined) ? Number(__P.end) : comp.duration;
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var mn = ''; try { mn = L.matchName; } catch (e0) { mn = ''; }
  if (mn !== 'ADBE Text Layer') { out.push({ index: L.index, name: L.name, error: '不是文字图层' }); continue; }
  var textProps = L.property("ADBE Text Properties");
  if (!textProps) { out.push({ index: L.index, name: L.name, error: '取不到文字属性组 ADBE Text Properties' }); continue; }
  var animators = textProps.property("ADBE Text Animators");
  if (!animators) { out.push({ index: L.index, name: L.name, error: '取不到动画器组 ADBE Text Animators' }); continue; }
  var anim = animators.addProperty("ADBE Text Animator");
  anim.name = "Reveal";
  var props = anim.property("ADBE Text Animator Properties");
  var sel = anim.property("ADBE Text Selectors").addProperty("ADBE Text Selector");
  var shapeVal = 1;
  if (preset === 'typewriter') {
    props.addProperty("ADBE Text Opacity").setValue(0);
    shapeVal = 0; // 硬切：逐字出现
  } else if (preset === 'fadein' || preset === 'fade') {
    props.addProperty("ADBE Text Opacity").setValue(0);
    shapeVal = (__P.smoothness !== undefined) ? Number(__P.smoothness) / 100 : 1;
  } else if (preset === 'scalepop') {
    props.addProperty("ADBE Text Scale 3D").setValue([0, 0, 0]);
    shapeVal = (__P.smoothness !== undefined) ? Number(__P.smoothness) / 100 : 1;
  } else if (preset === 'slideup') {
    var amt = (__P.amount !== undefined) ? Number(__P.amount) : 80;
    props.addProperty("ADBE Text Position 3D").setValue([0, amt, 0]);
    shapeVal = (__P.smoothness !== undefined) ? Number(__P.smoothness) / 100 : 1;
  } else {
    throw new Error('未知 preset "' + preset + '"，可用：typewriter,fadeIn,scalePop,slideUp');
  }
  try { sel.property("ADBE Text Range Selector Shape").setValue(shapeVal); } catch (esh) {}
  var startP = sel.property("ADBE Text Percent Start");
  startP.setValueAtTime(t0, 0);
  startP.setValueAtTime(t1, 100);
  out.push({ index: L.index, name: L.name, preset: preset, t0: t0, t1: t1 });
}
return { comp: comp.name, preset: preset, layers: out.length, detail: out };
