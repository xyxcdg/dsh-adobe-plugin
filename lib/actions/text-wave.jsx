// text.wave —— 逐字动态（波浪/抖动/弹跳），走 Text Animator + 逐字符表达式（textIndex）
// 实测：ADBE Text Animator Properties 可 addProperty("ADBE Text Position 3D")，表达式引用 textIndex 与 time；
//       该属性 valueAtTime 读回为“对象无效”，故只回读表达式写入结果与动画器数量。
// params: comp, layers[] 或 all:true, preset('wave'|'jitter'|'bounce'), amp(像素,默认18), freq(Hz,默认1.5),
//         stagger(每字延迟秒,默认0.12), rot(抖动角度,默认0,仅 jitter 生效)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var preset = String(__P.preset || 'wave').toLowerCase();
var amp = (__P.amp !== undefined) ? Number(__P.amp) : 18;
var freq = (__P.freq !== undefined) ? Number(__P.freq) : 1.5;
var stagger = (__P.stagger !== undefined) ? Number(__P.stagger) : 0.12;
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var mn = ''; try { mn = L.matchName; } catch (e0) { mn = ''; }
  if (mn !== 'ADBE Text Layer') { out.push({ index: L.index, name: L.name, error: '不是文字图层' }); continue; }
  var animators = L.property("ADBE Text Properties").property("ADBE Text Animators");
  var anim = animators.addProperty("ADBE Text Animator");
  anim.name = "charMotion";
  var props = anim.property("ADBE Text Animator Properties");
  var sel = anim.property("ADBE Text Selectors").addProperty("ADBE Text Selector");
  try { sel.property("ADBE Text Percent Start").setValue(0); sel.property("ADBE Text Percent End").setValue(100); } catch (es) {}
  var pos = props.addProperty("ADBE Text Position 3D");
  pos.setValue([0, 0, 0]);
  var expr = '';
  if (preset === 'bounce') {
    expr = 'var amp=' + amp + '; var off=(textIndex-1)*' + stagger + '; var cyc=1/' + freq + '; var ph=((time+off)%cyc)/cyc; var y=-amp*Math.abs(Math.sin(ph*3.14159)); [0,y,0];';
  } else if (preset === 'jitter') {
    expr = 'var amp=' + amp + '; var seed=textIndex*17.13; var off=(textIndex-1)*' + stagger + '; [amp*(Math.sin((time-off)*' + freq + '*5.9+seed)-0.5), amp*(Math.cos((time-off)*' + freq + '*4.3+seed)-0.5), 0];';
  } else {
    expr = 'var amp=' + amp + '; var off=(textIndex-1)*' + stagger + '; [amp*0.25*Math.sin((time-off)*' + freq + '*3.14159), amp*Math.sin((time-off)*' + freq + '*6.28318), 0];';
  }
  pos.expression = expr;
  var got = '';
  try { got = String(pos.expression); } catch (eg) { got = ''; }
  out.push({ index: L.index, name: L.name, preset: preset, animator: anim.name, exprLen: got.length, readback: got === expr });
}
return { comp: comp.name, preset: preset, amp: amp, freq: freq, stagger: stagger, count: out.length, layers: out };
