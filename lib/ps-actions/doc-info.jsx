// ps.doc.info — 只读检视当前文档
var doc = __psDoc();
var size = __psSize(doc);
var layers = __psTree(doc, 0, []);
var sel = null;
try {
  var b = doc.selection.bounds;
  sel = [Math.round(Number(b[0].as('px'))), Math.round(Number(b[1].as('px'))), Math.round(Number(b[2].as('px'))), Math.round(Number(b[3].as('px')))];
} catch (e0) { sel = null; }
var info = { ok: true, name: String(doc.name), width: size.width, height: size.height, resolution: size.resolution, layersCount: doc.layers.length, hasSelection: (sel != null), selection: sel, layers: layers };
try { info.mode = String(doc.mode); } catch (e1) {}
try { info.path = String(doc.fullName.fsName); } catch (e2) { info.path = null; }
try { info.saved = !!doc.saved; } catch (e3) {}
return info;
