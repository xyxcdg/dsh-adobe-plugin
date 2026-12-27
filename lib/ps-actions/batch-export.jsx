// ps.batch.export — 批量：打开 → 缩放 → 导出 → 不保存关闭
var srcDir = String(__P.dir == null ? '' : __P.dir);
var outDir = String(__P.outDir == null ? '' : __P.outDir);
if (!srcDir || !outDir) throw new Error('dir 与 outDir 必填');
var fd = new Folder(srcDir);
if (!fd.exists) throw new Error('源目录不存在：' + srcDir);
var od = new Folder(outDir);
if (!od.exists) { od.create(); }
__psQuiet();
var files = [];
try { files = fd.getFiles(); } catch (e0) { files = []; }
var limit = Number(__P.limit == null ? 100 : __P.limit);
var fmt = String(__P.format == null ? 'jpg' : __P.format).toLowerCase();
var maxW = Number(__P.maxWidth == null ? 0 : __P.maxWidth);
var quality = Number(__P.quality == null ? 90 : __P.quality);
var prefix = String(__P.prefix == null ? '' : __P.prefix);
var results = [];
var seen = 0;
for (var i = 0; i < files.length && seen < limit; i++) {
  var f = files[i];
  if (f instanceof Folder) continue;
  if (!/\.(png|jpe?g|psd|tif?f|bmp|webp|gif)$/i.test(String(f.name))) continue;
  seen++;
  var rec = { file: String(f.fsName), ok: false };
  var doc = null;
  try {
    doc = app.open(f);
    if (maxW && doc.width.as('px') > maxW) {
      var ratio = Number(doc.height.as('px')) / Number(doc.width.as('px'));
      doc.resizeImage(__psUnit(maxW, 'px'), __psUnit(Math.round(maxW * ratio), 'px'), null, ResampleMethod.BICUBIC);
    }
    var base = String(f.name).replace(/\.[^.]+$/, '');
    var ext = (fmt === 'jpg' || fmt === 'jpeg') ? '.jpg' : (fmt === 'webp' ? '.webp' : '.png');
    var target = String(od.fsName) + '/' + prefix + base + ext;
    __psExport(doc, target, fmt, quality);
    rec.out = target;
    rec.bytes = __psFileSize(target);
    rec.ok = rec.bytes > 0;
    rec.size = __psSize(doc);
  } catch (e1) {
    rec.error = String((e1 && e1.message) ? e1.message : e1);
  } finally {
    try { if (doc) doc.close(SaveOptions.DONOTSAVECHANGES); } catch (e2) {}
  }
  results.push(rec);
}
var okCount = 0;
for (var k = 0; k < results.length; k++) if (results[k].ok) okCount++;
return { ok: okCount > 0, processed: results.length, okCount: okCount, format: fmt, maxWidth: maxW || null, outDir: outDir, results: results };
