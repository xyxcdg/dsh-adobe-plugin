// ps.export.png — 导出 PNG
var doc = __psDoc();
var p = String(__P.path == null ? '' : __P.path);
if (!p) throw new Error('缺少 path');
__psQuiet();
var err = null;
try { __psExport(doc, p, 'png', 100); } catch (e0) { err = String((e0 && e0.message) ? e0.message : e0); }
return { ok: err == null && __psFileSize(p) > 0, error: err, path: p, bytes: __psFileSize(p) };
