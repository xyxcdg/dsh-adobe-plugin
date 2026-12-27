// ps.layer.list — 图层树快照
var doc = __psDoc();
var list = __psTree(doc, 0, []);
return { ok: true, document: String(doc.name), count: list.length, layers: list, activeLayer: (doc.activeLayer ? String(doc.activeLayer.name) : null) };
