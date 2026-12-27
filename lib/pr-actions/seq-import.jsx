// pr.seq.import — 批量导入素材到 bin（自动建 bin），逐条回读是否真进了工程
var files = __prInList(__P.files);
if (!files.length) throw new Error('files 为空');
var binName = (__P.bin == null ? '' : String(__P.bin));
var bin = app.project.rootItem;
var binNote = 'rootItem';
if (binName) {
  var found = null;
  try {
    var kids = app.project.rootItem.children;
    for (var i = 0; i < kids.numItems; i++) {
      var k = kids[i];
      try { if (String(k.type) === 'BIN' && String(k.name) === binName) { found = k; break; } } catch (eK) {}
    }
  } catch (e0) {}
  if (!found) { try { found = app.project.rootItem.createBin(binName); } catch (eB) { found = null; } }
  if (found) { bin = found; binNote = 'bin:' + binName; }
  else binNote = 'rootItem(建 bin 失败，退回根目录)';
}
var paths = [];
for (var j = 0; j < files.length; j++) paths.push(String(files[j]));
var err = null;
try { app.project.importFiles(paths, true, bin, false); } catch (eI) { err = String((eI && eI.message) ? eI.message : eI); }
if (err) throw new Error('导入失败：' + err);

// importFiles 是异步的：返回 true 只代表「已受理」，素材要过一会儿才出现在 bin 里。
// 立刻回读会得到 inProject:0（实测），必须轮询。$.sleep 在 ExtendScript 里可用。
function __countHits() {
  var n = 0;
  for (var q = 0; q < paths.length; q++) { if (__prFindItem(paths[q]) != null) n++; }
  return n;
}
var okCount = __countHits();
var waited = 0;
while (okCount < paths.length && waited < 6000) {
  try { $.sleep(250); } catch (eS) { break; }
  waited += 250;
  okCount = __countHits();
}
var detail = [];
for (var m = 0; m < paths.length; m++) {
  detail.push({ file: paths[m], inProject: (__prFindItem(paths[m]) != null) });
}
// 素材出现在 bin 里 ≠ 工程已经闲下来：紧接着跑「建序列」这类重操作时，PR 还在后台索引，
// evalScript 会拿不到返回（node 侧看到的是「JSX 已执行但未写出结果文件」，2026-12-28 实测）。
// 这里留一小段沉降时间，比让调用方撞上假死便宜得多。
try { $.sleep(700); } catch (eW) {}
return { ok: okCount > 0, bin: binNote, requested: paths.length, inProject: okCount, waitedMs: waited, detail: detail };
