// data.driven —— 数据驱动批量生成文字图层（对标 Templater / 数据驱动排版）
// params: comp, rows[{text?, x?, y?, fontSize?, color?, ...字段}],
//         template{ text:"姓名 {name}", position:[x,y], fontSize, color:[r,g,b], spacing },
//         name(图层名前缀)
// 说明：template.text 里 {field} 会按行数据替换；未给 text 时直接用 row.text。
var comp = __targetComp(__P);
var rows = __P.rows || [];
if (!rows.length) throw new Error('rows 不能为空（传对象数组）');
var tpl = __P.template || {};
var basePos = tpl.position || [comp.width / 2, comp.height / 2];
var fs = Number(tpl.fontSize || 48);
var color = tpl.color || [1, 1, 1];
var spacing = (__P.spacing !== undefined) ? Number(__P.spacing) : (tpl.spacing !== undefined ? Number(tpl.spacing) : 60);
var namePfx = __P.name || 'data';
var created = [];
for (var i = 0; i < rows.length; i++) {
  var row = rows[i] || {};
  var text;
  if (tpl.text) {
    text = String(tpl.text).replace(/\{(\w+)\}/g, function (m, k) { return (row[k] !== undefined && row[k] !== null) ? String(row[k]) : m; });
  } else {
    text = (row.text !== undefined) ? String(row.text) : ('Row ' + (i + 1));
  }
  var L = comp.layers.addText(text);
  try { L.name = namePfx + ' ' + (i + 1); } catch (en) {}
  var td = L.property("ADBE Text Properties").property("ADBE Text Document");
  try {
    var doc = td.value;
    doc.fontSize = Number(row.fontSize || fs);
    doc.fillColor = row.color || color;
    td.setValue(doc);
  } catch (ed) {}
  var px = (row.x !== undefined) ? Number(row.x) : basePos[0];
  var py = (row.y !== undefined) ? Number(row.y) : (basePos[1] + i * spacing);
  try { L.property("ADBE Transform Group").property("ADBE Position").setValue([px, py]); } catch (ep) {}
  created.push({ index: L.index, name: L.name, text: text });
}
return { comp: comp.name, count: created.length, created: created };
