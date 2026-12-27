// pr.clip.disable — 启用/禁用片段（回读真实 disabled 状态）
var trackIdx = __prNum(__P.track, 0);
var track = __prTrack('v', trackIdx);
var want = __prBool(__P.disabled, true);
var targets = __prInList(__P.targets);
var times = __prInList(__P.times);
var i;
if (!targets.length && !times.length) {
  try {
    var nAll = track.clips.numItems;
    for (i = 0; i < nAll; i++) targets.push({ index: i });
  } catch (e0) { throw new Error('既没给 targets/times，也读不到轨道片段'); }
}
var clips = [];
if (targets.length) {
  for (i = 0; i < targets.length; i++) {
    var tg = targets[i] || {};
    var c = null;
    var ci = __prNum(tg.index, null);
    var at = __prNum(tg.atSec, null);
    if (ci != null) { try { c = track.clips[ci]; } catch (e1) { c = null; } }
    else if (at != null) c = __prClipAt(track, at, 0.02);
    clips.push({ label: (ci != null ? ('#' + ci) : (at != null ? at + 's' : '?')), clip: c });
  }
} else {
  for (i = 0; i < times.length; i++) clips.push({ label: times[i] + 's', clip: __prClipAt(track, __prNum(times[i], -1), 0.02) });
}
var results = [];
for (i = 0; i < clips.length; i++) {
  var rec = { target: clips[i].label, ok: false, readback: null };
  var clip = clips[i].clip;
  if (!clip) { rec.reason = '该位置没有剪辑'; results.push(rec); continue; }
  try { rec.name = String(clip.name); } catch (e2) {}
  try {
    clip.disabled = want;
    rec.readback = clip.disabled;
    rec.ok = (rec.readback === want);
  } catch (e3) {
    try { clip.setDisabled(want); rec.readback = clip.disabled; rec.ok = (rec.readback === want); }
    catch (e4) { rec.reason = String((e4 && e4.message) ? e4.message : e4); }
  }
  results.push(rec);
}
var okCount = 0;
for (i = 0; i < results.length; i++) if (results[i].ok) okCount++;
return { ok: okCount > 0, wanted: want, total: results.length, okCount: okCount, results: results };
