// ps.doc.save — 保存/另存（按扩展名选 PSD 保存或图片导出）
var doc = __psDoc();
var p = String(__P.path == null ? '' : __P.path);
if (!p) throw new Error('缺少 path');
__psQuiet();
var fmt = __psFmtOf(p);
var err = null;
if (fmt === 'psd') {
  try {
    var opts = new PhotoshopSaveOptions();
    opts.layers = (__P.layers == null ? true : !!__P.layers);
    opts.embedColorProfile = true;
    doc.saveAs(new File(p), opts, true, Extension.LOWERCASE);
  } catch (e0) { err = String((e0 && e0.message) ? e0.message : e0); }
} else {
  try { __psExport(doc, p, fmt, __P.quality); } catch (e1) { err = String((e1 && e1.message) ? e1.message : e1); }
}
return { ok: err == null, error: err, path: p, format: fmt, bytes: __psFileSize(p) };
