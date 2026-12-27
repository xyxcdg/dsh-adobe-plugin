// pr.audio.gain — 音频增益与淡入淡出（Volume/Level 关键帧，回读供校验）
var aIdx = __prNum(__P.track, 0);
var track = __prTrack('a', aIdx);
var db = __prNum(__P.db, 0);
var gain = Math.pow(10, db / 20);
var fadeIn = Math.max(0, __prNum(__P.fadeInSec, 0));
var fadeOut = Math.max(0, __prNum(__P.fadeOutSec, 0));
var atSec = __prNum(__P.atSec, null);
var limit = __prNum(__P.limit, 50);
var clips = [];
if (atSec != null) {
  var one = __prClipAt(track, atSec, 0.05);
  if (one) clips.push(one);
} else {
  try {
    var n = track.clips.numItems;
    for (var i = 0; i < n && i < limit; i++) clips.push(track.clips[i]);
  } catch (e0) { throw new Error('读不到音频轨片段'); }
}
if (!clips.length) throw new Error('音频轨 ' + aIdx + ' 上没有片段（先用 pr.seq.info 看结构）');
var results = [];
for (var c = 0; c < clips.length; c++) {
  var clip = clips[c];
  var rec = { name: null, ok: false, keys: [], readback: [] };
  try { rec.name = String(clip.name); } catch (e1) {}
  var s = 0, e = 0;
  try { s = Number(clip.start.seconds); } catch (e2) {}
  try { e = Number(clip.end.seconds); } catch (e3) {}
  rec.startSec = Number(s.toFixed(3));
  rec.endSec = Number(e.toFixed(3));
  var comp = __prFindComp(clip, 'volume');
  if (!comp) comp = __prFindComp(clip, '音量');
  if (!comp) {
    rec.reason = '找不到 Volume 组件';
    rec.components = __prCompNames(clip);
    results.push(rec);
    continue;
  }
  rec.component = String(comp.displayName);
  var prop = __prCompProp(comp, 'level');
  if (!prop) prop = __prCompProp(comp, '级别');
  if (!prop) {
    try { if (comp.properties.numItems > 0) prop = comp.properties[0]; } catch (e4) { prop = null; }
  }
  if (!prop) { rec.reason = 'Volume 里找不到 Level 参数'; results.push(rec); continue; }
  rec.param = String(prop.displayName);
  var plan = [];
  if (fadeIn > 0) { plan.push([s, 0]); plan.push([s + fadeIn, gain]); }
  else plan.push([s, gain]);
  if (fadeOut > 0) { plan.push([e - fadeOut, gain]); plan.push([e, 0]); }
  else plan.push([e, gain]);
  var errs = [];
  try { prop.setTimeVarying(true); } catch (e5) {}
  for (var p = 0; p < plan.length; p++) {
    var tt = __prTime(plan[p][0]);
    if (!tt) { errs.push('拿不到 Time 对象'); continue; }
    try {
      try { prop.addKey(tt); } catch (eAdd) {}
      prop.setValueAtKey(tt, plan[p][1], 1);
      rec.keys.push({ atSec: Number(plan[p][0].toFixed(3)), value: plan[p][1] });
    } catch (eSet) { errs.push('写关键帧失败 @' + Number(plan[p][0].toFixed(3)) + 's: ' + ((eSet && eSet.message) ? eSet.message : eSet)); }
  }
  try {
    var ks = prop.getKeys();
    if (ks && ks.length) {
      for (var q = 0; q < ks.length; q++) {
        rec.readback.push({ atSec: Number(ks[q].seconds.toFixed(3)), value: prop.getValueAtKey(ks[q]) });
      }
    }
  } catch (eRb) {}
  rec.ok = errs.length === 0 && rec.readback.length > 0;
  rec.errors = errs;
  results.push(rec);
}
var okCount = 0;
for (var k = 0; k < results.length; k++) if (results[k].ok) okCount++;
return {
  ok: okCount > 0, track: aIdx, db: db, linearGain: Number(gain.toFixed(4)),
  fadeInSec: fadeIn, fadeOutSec: fadeOut,
  total: results.length, okCount: okCount, results: results,
  note: '写入值按线性增益（1=原音量，0=静音，-6dB≈0.5）。不同版本对 Volume Level 的取值刻度不一致，务必看 readback 而不是只看 ok'
};
