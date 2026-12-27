// pr.clip.remove — 删片段（可 ripple 合拢），逐条回报
var media = (String(__P.media == null ? 'video' : __P.media).toLowerCase() === 'audio') ? 'a' : 'v';
var trackIdx = __prNum(__P.track, 0);
var track = __prTrack(media, trackIdx);
var targets = __prInList(__P.targets);
var times = __prInList(__P.times);
var ripple = __prBool(__P.ripple, true);
var picks = [];
var i;
if (targets.length) {
  for (i = 0; i < targets.length; i++) {
    var tgt = targets[i] || {};
    var c = null;
    var ci = __prNum(tgt.index, null);
    var at = __prNum(tgt.atSec, null);
    if (ci != null) { try { c = track.clips[ci]; } catch (e0) { c = null; } }
    else if (at != null) c = __prClipAt(track, at, 0.02);
    picks.push(c);
  }
} else if (times.length) {
  for (i = 0; i < times.length; i++) {
    picks.push(__prClipAt(track, __prNum(times[i], -1), 0.02));
  }
} else {
  throw new Error('需要 targets 或 times（先跑 pr.seq.info 拿时间点）');
}
var results = [];
for (i = 0; i < picks.length; i++) {
  var clip = picks[i];
  var label = (times.length && !targets.length) ? times[i] : (targets[i] ? (targets[i].atSec != null ? targets[i].atSec : targets[i].index) : null);
  if (!clip) { results.push({ target: label, ok: false, reason: '该位置没有剪辑' }); continue; }
  var rec = { target: label, ok: true, name: null, startSec: null, endSec: null };
  try { rec.name = String(clip.name); } catch (e1) {}
  try { rec.startSec = Number(clip.start.seconds.toFixed(3)); } catch (e2) {}
  try { rec.endSec = Number(clip.end.seconds.toFixed(3)); } catch (e3) {}
  try { clip.remove(ripple, true); } catch (e4) {
    try { clip.remove(ripple ? 1 : 0, 1); } catch (e5) {
      rec.ok = false;
      rec.reason = String((e5 && e5.message) ? e5.message : e5);
    }
  }
  results.push(rec);
}
var okCount = 0;
for (i = 0; i < results.length; i++) if (results[i].ok) okCount++;
var left = 0;
try { left = track.clips.numItems; } catch (e6) {}
return { ok: okCount > 0, media: (media === 'a' ? 'audio' : 'video'), track: trackIdx, ripple: ripple, removed: okCount, total: results.length, clipsLeft: left, results: results };
