// ps.doc.flatten — 拼合图层
var doc = __psDoc();
var before = doc.layers.length;
__psQuiet();
doc.flatten();
return { ok: true, layersBefore: before, layersAfter: doc.layers.length };
