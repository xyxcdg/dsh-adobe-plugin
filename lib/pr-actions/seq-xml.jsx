// pr.seq.xml — 导出序列为 FCP XML（互通/存档）
var seq = __prSeq();
var out = String(__P.output == null ? '' : __P.output);
if (!out) throw new Error('缺少 output（.xml 绝对路径）');
var okFlag = false;
var err = null;
try { okFlag = seq.exportAsFinalCutProXML(out, 1); } catch (e) { err = String((e && e.message) ? e.message : e); }
var bytes = __prFileSize(out);
return { ok: err == null && bytes > 0, error: err, output: out, bytes: bytes, flag: okFlag };
