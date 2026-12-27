// pr.seq.exportFrame — 导出单帧 PNG（qe exportFramePNG）
var seq = __prSeq();
var out = String(__P.output == null ? '' : __P.output);
if (!out) throw new Error('缺少 output（PNG 绝对路径）');
var sec = __prNum(__P.atSec, null);
if (sec == null) {
  try { sec = Number(seq.getPlayerPosition().seconds); } catch (e0) { sec = 0; }
}
var qseq = __prQe();
if (!qseq) throw new Error('qe DOM 不可用：该版本无法脚本导帧（手动 文件→导出→帧）');
var ticks = Math.round(sec * 254016000000);
var okFlag = false;
var err = null;
try { okFlag = qseq.exportFramePNG(ticks, out); } catch (e1) {
  try { okFlag = qseq.exportFramePNG(String(ticks), out); } catch (e2) { err = String((e2 && e2.message) ? e2.message : e2); }
}
if (err) throw new Error('exportFramePNG 失败：' + err);
var bytes = __prFileSize(out);
return { ok: bytes > 0, output: out, atSec: sec, ticks: ticks, bytes: bytes, flag: okFlag };
