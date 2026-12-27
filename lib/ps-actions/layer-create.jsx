// ps.layer.create — 新建图层（可入组/填色/设不透明度与混合模式）
var doc = __psDoc();
__psQuiet();
var lyr = doc.artLayers.add();
if (__P.name != null && String(__P.name) !== '') lyr.name = String(__P.name);
if (__P.color != null && String(__P.color) !== '') {
  doc.selection.selectAll();
  doc.selection.fill(__psColor(__P.color));
  doc.selection.deselect();
}
if (__P.opacity != null) lyr.opacity = Math.max(0, Math.min(100, Number(__P.opacity)));
if (__P.blendMode != null && String(__P.blendMode) !== '') lyr.blendMode = __psMapBlend(__P.blendMode);
var groupName = (__P.group == null ? '' : String(__P.group));
var groupNote = null;
if (groupName) {
  var set = __psGroup(doc, groupName);
  if (!set) { set = doc.layerSets.add(); set.name = groupName; groupNote = 'created'; }
  else groupNote = 'existing';
  lyr.move(set, ElementPlacement.INSIDE);
}
return { ok: true, name: String(lyr.name), group: (groupName || null), groupState: groupNote, opacity: Number(lyr.opacity), bounds: __psBounds(lyr) };
