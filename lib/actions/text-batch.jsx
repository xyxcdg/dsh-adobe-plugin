// text.batch —— 批量文本替换（数据驱动字幕/标题，一次改一整批）
// params: comp, items[{layer, text}] 或 layers[] + text, 或 all:true + find/replace
// 说明：文本层属性是 "ADBE Text Document"，写入需要整份 SourceText 值（不可部分赋值）
var comp = __targetComp(__P);
var out = [];
if (__P.items && __P.items.length) {
  for (var i = 0; i < __P.items.length; i++) {
    var key = __P.items[i].layer, L = null;
    if (typeof key === 'number') { try { L = comp.layer(key); } catch (e0) { L = null; } }
    if (!L) { for (var j = 1; j <= comp.numLayers; j++) { if (comp.layer(j).name === String(key)) { L = comp.layer(j); break; } } }
    if (!L) { out.push({ layer: key, ok: false, error: '找不到图层' }); continue; }
    var td = L.property('ADBE Text Properties').property('ADBE Text Document').value;
    var lname0 = L.name;
    td.text = String(__P.items[i].text);
    L.property('ADBE Text Properties').property('ADBE Text Document').setValue(td);
    out.push({ layer: lname0, ok: true, after: td.text });
  }
  return { comp: comp.name, mode: 'items', changed: out.length, detail: out };
}
var ls = __pickLayers(comp, __P), n = 0;
for (var k = 0; k < ls.length; k++) {
  var T = ls[k];
  var p0 = T.property('ADBE Text Properties');
  if (!p0) { out.push({ layer: T.name, ok: false, error: '不是文本层' }); continue; }
  var doc = p0.property('ADBE Text Document').value;
  var lname = T.name;
  var before = doc.text;
  if (__P.text !== undefined && __P.text !== null) {
    doc.text = __applyTemplate(String(__P.text), k + 1, before);
  } else if (__P.find !== undefined) {
    doc.text = before.split(String(__P.find)).join(String(__P.replace === undefined ? '' : __P.replace));
  } else {
    out.push({ layer: T.name, ok: false, error: '既没有 text 也没有 find' });
    continue;
  }
  p0.property('ADBE Text Document').setValue(doc);
  n++;
  out.push({ layer: lname, ok: true, before: before, after: doc.text });
}
return { comp: comp.name, mode: 'bulk', changed: n, detail: out };
