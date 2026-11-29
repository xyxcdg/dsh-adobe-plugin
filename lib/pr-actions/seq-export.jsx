// pr.seq.export — 导出活动序列到文件
var seq = __prSeq();
var out = String(__P.output);
if (!out) throw new Error('output 为空');
var preset = String(__P.preset == null ? '' : __P.preset);
var workArea = __prNum(__P.workArea, 0);
var method = '';
var err1 = '';
var ok = false;
if (typeof seq.exportAsMediaDirect === 'function') {
  try { seq.exportAsMediaDirect(out, preset, workArea); method = 'exportAsMediaDirect'; ok = true; }
  catch (e1) { err1 = String((e1 && e1.message) ? e1.message : e1); }
}
if (!ok && app.encoder && app.encoder.encodeSequence) {
  try {
    var jobID = app.encoder.encodeSequence(seq, out, preset, workArea, 1);
    if (jobID) { try { app.encoder.startBatch(); } catch (eS) {} method = 'encodeSequence'; ok = true; }
    else err1 = err1 + ' | encodeSequence 返回空 jobID';
  } catch (e2) { err1 = err1 + ' | ' + String((e2 && e2.message) ? e2.message : e2); }
}
if (!ok) throw new Error('导出失败：' + err1);
return { method: method, output: out, preset: preset, workArea: workArea, sequence: (function () { try { return seq.name; } catch (e) { return null; } })() };
