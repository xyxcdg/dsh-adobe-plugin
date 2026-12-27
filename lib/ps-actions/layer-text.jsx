// ps.layer.text — 建/改文本图层
var doc = __psDoc();
var contents = String(__P.contents == null ? '' : __P.contents);
if (!contents) throw new Error('contents 为空');
__psQuiet();
var lyr = null;
var created = false;
if (__P.layer != null && String(__P.layer) !== '') {
  lyr = __psLayer(doc, __P.layer);
  if (String(lyr.kind) !== String(LayerKind.TEXT)) throw new Error('图层 "' + String(lyr.name) + '" 不是文本图层');
} else {
  lyr = doc.artLayers.add();
  lyr.kind = LayerKind.TEXT;
  created = true;
  if (__P.name != null && String(__P.name) !== '') lyr.name = String(__P.name);
}
var ti = lyr.textItem;
ti.contents = contents;
if (__P.size != null) ti.size = __psUnit(Number(__P.size), 'pt');
if (__P.font != null && String(__P.font) !== '') ti.font = String(__P.font);
if (__P.color != null && String(__P.color) !== '') ti.color = __psColor(__P.color);
if (__P.align != null) ti.justification = __psJust(__P.align);
var x = Number(__P.x == null ? 100 : __P.x);
var y = Number(__P.y == null ? 200 : __P.y);
ti.position = [x, y];
return { ok: true, created: created, name: String(lyr.name), text: String(ti.contents), size: String(Number(__P.size == null ? 48 : __P.size)), position: [x, y], bounds: __psBounds(lyr) };
