// ps.export.webp — 导出 WEBP
var doc = __psDoc();
var p = String(__P.path == null ? '' : __P.path);
if (!p) throw new Error('缺少 path');
__psQuiet();
var q = Number(__P.quality == null ? 90 : __P.quality);
var err = null;
try { __psExport(doc, p, 'webp', q); } catch (e0) { err = String((e0 && e0.message) ? e0.message : e0); }
return { ok: err == null && __psFileSize(p) > 0, error: err, path: p, quality: q, bytes: __psFileSize(p) };
