// pr.seq.settings — 读/改序列设置；改不动的字段如实列出来（不回读不算改过）
var seq = __prSeq();
var before = null;
try { before = seq.getSettings(); } catch (e0) { throw new Error('读不到序列设置：' + ((e0 && e0.message) ? e0.message : e0)); }
var want = {};
function __putWanted(k, v) { if (v != null && !isNaN(Number(v))) want[k] = Number(v); }
__putWanted('videoFrameWidth', __P.width);
__putWanted('videoFrameHeight', __P.height);
__putWanted('videoFrameRate', __P.fps);
if (__P.maxRenderQuality != null) want.maximumRenderQuality = __prBool(__P.maxRenderQuality, false);
if (__P.maxBitDepth != null) want.maximumBitDepth = __prBool(__P.maxBitDepth, false);
var fields = [];
for (var k in want) { if (want.hasOwnProperty(k)) { before[k] = want[k]; fields.push(k); } }
var err = null;
try { seq.setSettings(before); } catch (e1) { err = String((e1 && e1.message) ? e1.message : e1); }
var after = null;
try { after = seq.getSettings(); } catch (e2) {}
var applied = {};
var notApplied = [];
for (var f in want) {
  if (!want.hasOwnProperty(f)) continue;
  var real = null;
  try { real = after[f]; } catch (e3) { real = null; }
  applied[f] = real;
  var same = (String(real) === String(want[f])) || Math.abs(Number(real) - Number(want[f])) < 0.001;
  if (!same) notApplied.push(f);
}
return {
  ok: err == null, error: err,
  requested: want, fields: fields, applied: applied, notApplied: notApplied,
  before: __prSettingsBrief(before), after: __prSettingsBrief(after),
  note: notApplied.length ? ('这些字段没改上去：' + notApplied.join(',') + '（帧率一般只能靠序列预设决定，改不了属于版本限制）') : '全部改上了'
};
