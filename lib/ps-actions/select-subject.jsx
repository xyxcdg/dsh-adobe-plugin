// ps.select.subject — 选择主体（autoCutout）
var doc = __psDoc();
__psQuiet();
var err = null;
var bounds = null;
try {
  var d = new ActionDescriptor();
  executeAction(stringIDToTypeID('autoCutout'), d, DialogModes.NO);
} catch (e0) { err = String((e0 && e0.message) ? e0.message : e0); }
try {
  var b = doc.selection.bounds;
  bounds = [Math.round(Number(b[0].as('px'))), Math.round(Number(b[1].as('px'))), Math.round(Number(b[2].as('px'))), Math.round(Number(b[3].as('px')))];
} catch (e1) { bounds = null; }
return {
  ok: err == null && bounds != null, error: err, bounds: bounds,
  selected: bounds != null,
  note: err ? '该版本没有 autoCutout，或当前图层没有可识别的主体' : '选区已建立；接着可复制到新层或加蒙版'
};
