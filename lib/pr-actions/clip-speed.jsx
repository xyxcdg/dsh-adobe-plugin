// pr.clip.speed — 变速（qe DOM，版本敏感；逐条尝试并回读 getSpeed）
var trackIdx = __prNum(__P.track, 0);
var targets = __prInList(__P.targets);
if (!targets.length) throw new Error('targets 为空（[{atSec|index, speed}]）');
var qseq = __prQe();
if (!qseq) throw new Error('qe DOM 不可用：该版本没暴露变速接口，请在 UI 里用「时间重映射」手动改');
var qt = null;
try { qt = qseq.getVideoTrackAt(trackIdx); } catch (e0) { qt = null; }
if (!qt) throw new Error('qe 拿不到视频轨 ' + trackIdx);
var results = [];
for (var i = 0; i < targets.length; i++) {
  var tg = targets[i] || {};
  var speed = __prNum(tg.speed, null);
  var idx = __prNum(tg.index, null);
  var at = __prNum(tg.atSec, null);
  if (speed == null || speed <= 0) { results.push({ target: tg, ok: false, reason: 'speed 必须是 >0 的数字' }); continue; }
  if (idx == null && at != null) {
    try {
      var n = qt.numItems;
      for (var j = 0; j < n; j++) {
        var cj = qt.getItemAt(j);
        if (at >= cj.start.secs && at <= cj.end.secs) { idx = j; break; }
      }
    } catch (eF) { idx = null; }
  }
  if (idx == null) { results.push({ target: tg, ok: false, reason: '定位不到片段（给 index 或 atSec）' }); continue; }
  var item = null;
  try { item = qt.getItemAt(idx); } catch (e1) { item = null; }
  if (!item) { results.push({ target: tg, index: idx, ok: false, reason: 'qe 拿不到第 ' + idx + ' 段' }); continue; }
  var readback = null;
  var errs = [];
  try { item.setSpeed(speed); } catch (e2) {
    try { item.setSpeed(speed, true); } catch (e3) {
      errs.push(String((e3 && e3.message) ? e3.message : e3));
    }
  }
  try { readback = item.getSpeed(); } catch (e4) {
    try { readback = item.speed; } catch (e5) {}
  }
  var matched = (readback != null && Math.abs(Number(readback) - speed) < 0.01);
  results.push({ target: tg, index: idx, ok: errs.length === 0 && matched, speedWanted: speed, speedReadback: readback, errors: errs });
}
var okCount = 0;
for (var k = 0; k < results.length; k++) if (results[k].ok) okCount++;
return {
  ok: okCount > 0, track: trackIdx, total: results.length, okCount: okCount, results: results,
  note: '以回读 getSpeed 为准；ok=true 要求回读值与你给的一致，失败请手动时间重映射'
};
