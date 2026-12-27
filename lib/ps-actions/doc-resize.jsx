// ps.doc.resize — 缩放文档
var doc = __psDoc();
var before = __psSize(doc);
var w = Number(__P.width), h = Number(__P.height), res = Number(__P.resolution);
if (!w && !h && !res) throw new Error('至少要给 width / height / resolution 之一');
__psQuiet();
var err = null;
try {
  doc.resizeImage(w ? __psUnit(w, 'px') : null, h ? __psUnit(h, 'px') : null, res ? res : null, __psResample(__P.resample));
} catch (e0) { err = String((e0 && e0.message) ? e0.message : e0); }
var after = __psSize(doc);
return { ok: err == null, error: err, before: before, after: after, resample: String(__P.resample == null ? 'bicubic' : __P.resample) };
