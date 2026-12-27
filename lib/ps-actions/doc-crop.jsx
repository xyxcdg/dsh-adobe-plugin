// ps.doc.crop — 按像素矩形裁剪
var doc = __psDoc();
var x = Number(__P.x), y = Number(__P.y), w = Number(__P.w), h = Number(__P.h);
if (isNaN(x) || isNaN(y) || !w || !h) throw new Error('x/y/w/h 必填（像素）');
__psQuiet();
var before = __psSize(doc);
var err = null;
try { doc.crop([x, y, x + w, y + h]); } catch (e0) { err = String((e0 && e0.message) ? e0.message : e0); }
var after = __psSize(doc);
return { ok: err == null, error: err, rect: { x: x, y: y, w: w, h: h }, before: before, after: after };
