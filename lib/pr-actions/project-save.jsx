// pr.project.save — 保存工程（save / saveAs）并回读真实路径
var p = (__P.path == null ? '' : String(__P.path));
var mode = 'save';
var err = null;
if (p) {
  mode = 'saveAs';
  try { app.project.saveAs(new File(p)); } catch (e1) { err = String((e1 && e1.message) ? e1.message : e1); }
} else {
  try { app.project.save(); } catch (e2) { err = String((e2 && e2.message) ? e2.message : e2); }
}
var cur = null;
try { cur = String(app.project.path); } catch (e3) {}
var size = (cur ? __prFileSize(cur) : -1);
return { ok: err == null, mode: mode, path: cur, bytes: size, error: err };
