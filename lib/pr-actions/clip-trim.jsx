// pr.clip.trim — 精修片段：改素材侧入出点 / 位移，前后都回读
var trackIdx = __prNum(__P.track, 0);
var edits = __prInList(__P.edits);
if (!edits.length) throw new Error('edits 为空（[{atSec|index, inSec, outSec, moveSec}]）');
var track = __prTrack('v', trackIdx);
var results = [];
for (var i = 0; i < edits.length; i++) {
  var ed = edits[i] || {};
  var clip = null;
  var ci = __prNum(ed.index, null);
  var at = __prNum(ed.atSec, null);
  if (ci != null) { try { clip = track.clips[ci]; } catch (e0) { clip = null; } }
  else if (at != null) clip = __prClipAt(track, at, 0.02);
  if (!clip) { results.push({ edit: ed, ok: false, reason: '该位置没有剪辑（用 pr.seq.info 先确认时间点）' }); continue; }
  var before = {};
  try { before.startSec = Number(clip.start.seconds.toFixed(3)); } catch (e1) {}
  try { before.endSec = Number(clip.end.seconds.toFixed(3)); } catch (e2) {}
  try { before.inSec = Number(clip.inPoint.seconds.toFixed(3)); } catch (e3) {}
  try { before.outSec = Number(clip.outPoint.seconds.toFixed(3)); } catch (e4) {}
  var errs = [];
  var inS = __prNum(ed.inSec, null);
  var outS = __prNum(ed.outSec, null);
  if (inS != null) {
    var t1 = __prTime(inS);
    if (!t1) errs.push('拿不到 Time 对象');
    else { try { clip.inPoint = t1; } catch (e5) { errs.push('设 inPoint 失败：' + ((e5 && e5.message) ? e5.message : e5)); } }
  }
  if (outS != null) {
    var t2 = __prTime(outS);
    if (!t2) errs.push('拿不到 Time 对象');
    else { try { clip.outPoint = t2; } catch (e6) { errs.push('设 outPoint 失败：' + ((e6 && e6.message) ? e6.message : e6)); } }
  }
  var moveS = __prNum(ed.moveSec, null);
  if (moveS != null) {
    var t3 = __prTime(moveS);
    if (!t3) errs.push('位移拿不到 Time 对象');
    else { try { clip.move(t3); } catch (e7) { errs.push('move 失败：' + ((e7 && e7.message) ? e7.message : e7)); } }
  }
  var after = {};
  try { after.startSec = Number(clip.start.seconds.toFixed(3)); } catch (e8) {}
  try { after.endSec = Number(clip.end.seconds.toFixed(3)); } catch (e9) {}
  try { after.inSec = Number(clip.inPoint.seconds.toFixed(3)); } catch (e10) {}
  try { after.outSec = Number(clip.outPoint.seconds.toFixed(3)); } catch (e11) {}
  results.push({
    edit: ed, ok: errs.length === 0, errors: errs, before: before, after: after,
    durationSec: (after.endSec != null && after.startSec != null) ? Number((after.endSec - after.startSec).toFixed(3)) : null
  });
}
var okCount = 0;
for (var k = 0; k < results.length; k++) if (results[k].ok) okCount++;
return {
  ok: okCount === results.length, track: trackIdx, total: results.length, okCount: okCount, results: results,
  note: 'inSec/outSec 是素材侧入出点（改长度），moveSec 是时间线位移；两者可同时给'
};
