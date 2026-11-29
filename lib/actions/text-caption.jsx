// text.caption —— 批量生成底部居中的「」台词字幕条（参考片几乎每一镜都挂这种字幕）
// params: comp, captions:[{text, t, dur}], font, fontSize, color:[r,g,b](0-255),
//         yRatio:0-1(默认0.86, 距顶部比例), bracket:bool(默认true,自动加「」),
//         bar:bool(默认false,加半透明底条), barColor:[r,g,b], barOpacity:0-100(默认45),
//         fade:秒(默认0.12), tracking
var comp = __targetComp(__P);
if (!__P.captions || !__P.captions.length) throw new Error('captions 为空（需要 [{text,t,dur}]）');
var fontSize = (__P.fontSize !== undefined) ? Number(__P.fontSize) : 46;
var font = __P.font ? String(__P.font) : "MicrosoftYaHei";
var color = (__P.color && __P.color.length >= 3) ? __P.color : [255, 255, 255];
var col = [Number(color[0]) / 255, Number(color[1]) / 255, Number(color[2]) / 255];
var yRatio = (__P.yRatio !== undefined) ? Number(__P.yRatio) : 0.86;
var bracket = (__P.bracket !== false);
var wantBar = !!__P.bar;
var barColor = (__P.barColor && __P.barColor.length >= 3) ? __P.barColor : [0, 0, 0];
var barOpacity = (__P.barOpacity !== undefined) ? Number(__P.barOpacity) : 45;
var fade = (__P.fade !== undefined) ? Number(__P.fade) : 0.12;
var tracking = (__P.tracking !== undefined) ? Number(__P.tracking) : 20;
var y = comp.height * yRatio;

var created = [];
var bars = [];
for (var i = 0; i < __P.captions.length; i++) {
  var c = __P.captions[i];
  var txt = String(c.text == null ? '' : c.text);
  if (bracket) txt = '\u300c' + txt + '\u300d';
  var L = comp.layers.addText(txt);
  var td = L.property("ADBE Text Properties").property("ADBE Text Document");
  var doc = td.value;
  doc.font = font;
  doc.fontSize = fontSize;
  doc.fillColor = col;
  doc.justify = ParagraphJustification.CENTER_JUSTIFY;
  doc.tracking = tracking;
  doc.applyStroke = true;
  doc.strokeColor = [0, 0, 0];
  doc.strokeWidth = 3;
  doc.strokeOverFill = false;
  td.setValue(doc);
  L.property("ADBE Transform Group").property("ADBE Position").setValue([comp.width / 2, y]);

  var t = Number(c.t == null ? comp.displayStartTime : c.t);
  var dur = Number(c.dur == null ? 2 : c.dur);
  if (dur <= 0) dur = 0.5;
  var rmp = fade > 0 && dur > fade * 2 ? fade : dur / 3;
  var op = L.property("ADBE Transform Group").property("ADBE Opacity");
  op.setValueAtTime(t, 0);
  op.setValueAtTime(t + rmp, 100);
  op.setValueAtTime(t + dur - rmp, 100);
  op.setValueAtTime(t + dur, 0);

  if (wantBar) {
    var bw = Math.round(comp.width * 0.72), bh = Math.round(fontSize * 1.75);
    var bar = comp.layers.addSolid([Number(barColor[0]) / 255, Number(barColor[1]) / 255, Number(barColor[2]) / 255], 'capbar_' + (created.length + 1), bw, bh, 1, comp.duration);
    bar.property("ADBE Transform Group").property("ADBE Position").setValue([comp.width / 2, y]);
    var bop = bar.property("ADBE Transform Group").property("ADBE Opacity");
    bop.setValueAtTime(t, 0);
    bop.setValueAtTime(t + rmp, barOpacity);
    bop.setValueAtTime(t + dur - rmp, barOpacity);
    bop.setValueAtTime(t + dur, 0);
    bars.push(bar);
  }
  created.push({ index: L.index, name: L.name, text: txt, t: t, dur: dur });
}
// 底条沉到最底层（在文字之下）
for (var b = 0; b < bars.length; b++) { try { bars[b].moveToEnd(); } catch (e0) {} }
return { comp: comp.name, count: created.length, bar: wantBar, created: created };
