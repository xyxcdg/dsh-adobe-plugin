// ps.doc.open — 打开文件并设为活动文档
var p = String(__P.path == null ? '' : __P.path);
if (!p) throw new Error('缺少 path');
var f = new File(p);
if (!f.exists) throw new Error('文件不存在：' + p);
__psQuiet();
var doc = app.open(f);
if (!doc) throw new Error('打开失败：' + p);
var size = __psSize(doc);
return { ok: true, name: String(doc.name), path: p, width: size.width, height: size.height, layers: doc.layers.length, mode: String(doc.mode) };
