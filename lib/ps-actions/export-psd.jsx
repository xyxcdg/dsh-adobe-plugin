// ps.export.psd — 另存 PSD
var doc = __psDoc();
var p = String(__P.path == null ? '' : __P.path);
if (!p) throw new Error('缺少 path');
__psQuiet();
var err = null;
var layersWant = (__P.layers == null ? true : !!__P.layers);
try {
  var opts = new PhotoshopSaveOptions();
  opts.layers = layersWant;
  opts.embedColorProfile = true;
  doc.saveAs(new File(p), opts, true, Extension.LOWERCASE);
} catch (e0) { err = String((e0 && e0.message) ? e0.message : e0); }
return { ok: err == null && __psFileSize(p) > 0, error: err, path: p, layers: layersWant, bytes: __psFileSize(p) };
