// ps.smart.replace — 替换智能对象内容
var doc = __psDoc();
var name = String(__P.layer == null ? '' : __P.layer);
var p = String(__P.file == null ? '' : __P.file);
if (!name || !p) throw new Error('layer 与 file 必填');
var f = new File(p);
if (!f.exists) throw new Error('新图不存在：' + p);
var lyr = __psLayer(doc, name);
__psQuiet();
var kind = null;
try { kind = String(lyr.kind); } catch (e0) {}
if (kind != null && kind !== String(LayerKind.SMARTOBJECT)) {
  return { ok: false, layer: name, kind: kind, error: '该图层不是智能对象（只有智能对象能换内容）' };
}
var err = null;
try { lyr.replaceContents(f); } catch (e1) { err = String((e1 && e1.message) ? e1.message : e1); }
return { ok: err == null, layer: name, file: p, error: err, bounds: __psBounds(lyr) };
