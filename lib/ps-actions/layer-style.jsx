// ps.layer.style — 套用图层样式
var doc = __psDoc();
var name = String(__P.styleName == null ? '' : __P.styleName);
if (!name) throw new Error('styleName 为空');
var lyr = __psLayer(doc, __P.layer);
doc.activeLayer = lyr;
var err = null;
var done = false;
try { lyr.applyStyle(name); done = true; } catch (e0) { err = String((e0 && e0.message) ? e0.message : e0); }
if (!done) {
  try { app.doAction(name, '图层样式'); done = true; err = null; } catch (e1) {}
}
return {
  ok: done, layer: String(lyr.name), style: name, error: err,
  note: done ? '' : '样式名必须与「样式」面板里的名字完全一致；本机找不到就会失败，可先用 UI 看一下样式名'
};
