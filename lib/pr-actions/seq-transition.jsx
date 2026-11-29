// pr.seq.transition — 在给定时间点尝试加默认视频转场（qe DOM，版本敏感）
var seq = __prSeq();
var times = __prInList(__P.times);
if (!times.length) throw new Error('times 为空');
var trackIdx = __prNum(__P.track, 0);
var durSec = __prNum(__P.duration, 0.5);
var transName = String(__P.transition == null ? 'Cross Dissolve' : __P.transition);
var results = [];
var okCount = 0;
var qeReady = false;
try { if (app.enableQE) app.enableQE(); qeReady = (typeof qe !== 'undefined' && qe && qe.project); } catch (eQE) { qeReady = false; }
if (!qeReady) {
  throw new Error('qe DOM 不可用（该 Premiere 版本未暴露 qe 转场接口）：请改用手动拖转场，或先在 UI 里建一个默认转场');
}
var qseq = qe.project.getActiveSequence();
var qt = qseq.getVideoTrackAt(trackIdx);
var trans = null;
try { trans = qe.project.getVideoTransitionByName(transName); } catch (eT) { trans = null; }
if (!trans) throw new Error('找不到转场 "' + transName + '"（qe.project.getVideoTransitionByName）');
for (var i = 0; i < times.length; i++) {
  var t = __prNum(times[i], null);
  if (t == null) { results.push({ t: times[i], ok: false, reason: '非法时间' }); continue; }
  // 找到包含时间 t 的 clip 索引
  var idx = -1;
  try {
    var n = qt.numItems;
    for (var j = 0; j < n; j++) {
      var c = qt.getItemAt(j);
      var s = c.start.secs, e = c.end.secs;
      if (t >= s && t <= e) { idx = j; break; }
    }
  } catch (eF) { idx = -1; }
  var ok = false;
  var reason = '';
  if (idx < 0) { reason = '该时间点没有剪辑'; }
  else {
    try { qt.addTransition(trans, idx, true); ok = true; }
    catch (e1) {
      try { qt.addTransition(trans, idx, durSec, true); ok = true; }
      catch (e2) { reason = String((e2 && e2.message) ? e2.message : e2); }
    }
  }
  if (ok) okCount++;
  results.push({ t: t, clipIndex: idx, ok: ok, reason: reason });
}
return { transition: transName, ok: okCount, total: times.length, results: results };
