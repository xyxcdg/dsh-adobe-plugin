// pr.seq.exportPresets — 列出本机可用的 .epr 导出预设（给 pr.seq.export 用真实路径）
var out = [];
var limit = __prNum(__P.limit, 200);
var filter = (__P.match == null ? '' : String(__P.match).toLowerCase());
var scanned = [];
function __walk(folder, depth) {
  if (!folder || out.length >= limit || depth > 7) return;
  var items = null;
  try { items = folder.getFiles(); } catch (e) { return; }
  for (var i = 0; i < items.length; i++) {
    if (out.length >= limit) return;
    var f = items[i];
    try {
      if (f instanceof Folder) { __walk(f, depth + 1); }
      else {
        var n = String(f.name);
        if (/[.]epr$/i.test(n)) {
          if (!filter || n.toLowerCase().indexOf(filter) >= 0) out.push({ name: n, path: String(f.fsName) });
        }
      }
    } catch (e2) {}
  }
}
var roots = [];
try { if (app.path) roots.push(String(app.path)); } catch (e0) {}
for (var r = 0; r < roots.length; r++) {
  var base = roots[r];
  var cands = [base + '/MediaIO', base + '/MediaIO/systempresets'];
  for (var c = 0; c < cands.length; c++) {
    try {
      var fd = new Folder(cands[c]);
      if (fd.exists) { scanned.push(String(fd.fsName)); __walk(fd, 0); }
    } catch (e3) {}
  }
}
try {
  var docs = new Folder(String(Folder.myDocuments) + '/Adobe/Premiere Pro');
  if (docs.exists) { scanned.push(String(docs.fsName)); __walk(docs, 0); }
} catch (e4) {}
return {
  ok: out.length > 0, count: out.length, match: filter,
  scannedRoots: scanned, presets: out,
  note: out.length ? '把 presets[i].path 直接传给 pr.seq.export 的 preset' : '没扫到 .epr：手动在 PR 里 导出→导出设置→保存预设，再重跑本动作'
};
