// text.scramble —— 文字乱码解码（scramble / decode）
// 做法：给 Source Text 写表达式 —— 还没解码到的字符位随机抖字符，从左到右逐个定格成真文字。
// 实测要点：sourceText 表达式里的 value.text 就是原始文本（表达式读不到自己写出的结果），
//           所以不需要外部把文本传进来，也不会自我递归。
// params: comp, layers[] 或 all:true, duration(解码时长秒,默认0.8), start(起点秒,默认层 inPoint),
//         chars(乱码字符集,默认 A-Z0-9#$%&), seedRate(每秒换随机种子次数,默认24)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var dur = (__P.duration !== undefined) ? Number(__P.duration) : 0.8;
if (!(dur > 0)) throw new Error('duration 必须 > 0');
var chars = (__P.chars !== undefined) ? String(__P.chars) : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&';
var seedRate = (__P.seedRate !== undefined) ? Number(__P.seedRate) : 24;
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var mn = ''; try { mn = L.matchName; } catch (e0) { mn = ''; }
  if (mn !== 'ADBE Text Layer') { out.push({ index: L.index, name: L.name, skipped: '不是文字图层' }); continue; }
  var startAt = (__P.start !== undefined) ? Number(__P.start) : L.inPoint;
  var td = L.property('ADBE Text Properties').property('ADBE Text Document');
  var raw = '';
  try { raw = String(td.value.text); } catch (e1) { raw = ''; }
  var expr = 'var txt = value.text;\n'
    + 'var d = ' + dur + ', cs = ' + __lit(chars) + ', sr = ' + seedRate + ';\n'
    + 'var t = time - (' + startAt + ');\n'
    + 'if (t < 0) t = 0;\n'
    + 'var p = (d > 0) ? Math.min(1, t / d) : 1;\n'
    + 'seedRandom(Math.floor(time * sr), true);\n'
    + 'var o = "";\n'
    + 'for (var i = 0; i < txt.length; i++) {\n'
    + '  if (p >= (i + 1) / txt.length) o += txt.charAt(i);\n'
    + '  else o += cs.charAt(Math.floor(random() * cs.length));\n'
    + '}\n'
    + 'o;';
  td.expression = expr;
  var got = '';
  try { got = String(td.expression); } catch (e2) { got = ''; }
  out.push({
    index: L.index, name: L.name, sourceChars: raw.length, start: startAt, duration: dur,
    exprLen: got.length,
    readback: got.replace(/[\s]+/g, '') === expr.replace(/[\s]+/g, '')
  });
}
return { comp: comp.name, count: out.length, layers: out };
