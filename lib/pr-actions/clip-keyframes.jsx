// pr.clip.keyframes — 通用参数关键帧（透明/位置/缩放/旋转/任意效果参数），回读复核
var media = (String(__P.media || 'video').toLowerCase() === 'audio') ? 'a' : 'v';
var trackIdx = __prNum(__P.track, 0);
var track = __prTrack(media, trackIdx);
var selIdx = (__P.index != null ? __P.index : (__P.atSec == null ? 0 : null));
var sel = __prResolveClip(track, __prNum(selIdx, null), __prNum(__P.atSec, null));
if (!sel) throw new Error('该轨道找不到对应片段');
var keysIn = __prInList(__P.keys);
if (!keysIn.length) throw new Error('keys 为空（[{atSec|relSec, value}]）');
if (__P.property == null) throw new Error('缺少 property（参数名/索引）');
var clip = sel.clip;
function __resolve() { return __prResolveCP(clip, __P.component, __P.property); }
var spec = __resolve();
if (!spec) throw new Error('找不到组件或属性：' + String(__P.component) + ' / ' + String(__P.property) + '（先用 pr.clip.inspect）');
var clipStart = Number(clip.start.seconds);
var errors = [];
var clear = __prBool(__P.clear, false);
if (clear) {
  try { spec.prop.setTimeVarying(false); } catch (eClr) { errors.push('clear 失败：' + String(eClr)); }
  spec = __resolve();
  if (!spec) throw new Error('clear 后无法重新定位属性');
}
var prop = spec.prop;
try { prop.setTimeVarying(true); } catch (eTv) { errors.push('setTimeVarying(true) 失败：' + String((eTv && eTv.message) ? eTv.message : eTv)); }
var plan = [];
for (var i = 0; i < keysIn.length; i++) {
  var k = keysIn[i] || {};
  var at = null;
  if (k.atSec != null) at = Number(k.atSec);
  else if (k.relSec != null) at = clipStart + Number(k.relSec);
  if (at == null || isNaN(at)) { errors.push('第 ' + (i + 1) + ' 个关键帧缺少 atSec 或 relSec'); continue; }
  var rawInterp = (k.interp != null ? k.interp : __P.interpolation);
  var code = null;
  if (rawInterp != null && rawInterp !== '') {
    code = __prInterpCode(rawInterp);
    if (code === null) { errors.push('第 ' + (i + 1) + ' 个关键帧 interpolation 不支持：' + String(rawInterp) + '（仅 linear / bezier|ease）'); continue; }
  }
  var val = __prValIn(k.value);
  var tt = __prTime(at);
  if (!tt) { errors.push('第 ' + (i + 1) + ' 个关键帧拿不到 Time'); continue; }
  try {
    try { prop.addKey(tt); } catch (eAdd) {}
    var sr = prop.setValueAtKey(tt, val, 1);
    if (sr === false) errors.push('第 ' + (i + 1) + ' 个关键帧 setValueAtKey 返回 false @' + at + 's');
    plan.push({ at: Number(at), value: val, code: code });
  } catch (eSet) {
    errors.push('第 ' + (i + 1) + ' 个关键帧写入失败 @' + at + 's：' + String((eSet && eSet.message) ? eSet.message : eSet));
  }
}
var rb = [];
var keysObj = null;
try { keysObj = prop.getKeys(); } catch (eK) { errors.push('回读 getKeys 失败：' + String(eK)); }
if (keysObj && keysObj.length) {
  for (var j = 0; j < keysObj.length; j++) {
    rb.push({ atSec: Number(Number(keysObj[j].seconds).toFixed(4)), value: __prValOut(prop.getValueAtKey(keysObj[j])) });
  }
  for (var m = 0; m < plan.length; m++) {
    if (plan[m].code == null) continue;
    var matchIndex = -1;
    for (var n = 0; n < keysObj.length; n++) {
      if (Math.abs(Number(keysObj[n].seconds) - plan[m].at) < 0.002) { matchIndex = n; break; }
    }
    if (matchIndex < 0) { errors.push('找不到刚写入的关键帧索引 @' + plan[m].at + 's'); continue; }
    try { prop.setInterpolationTypeAtKey(matchIndex, plan[m].code, plan[m].code); }
    catch (eInt) { errors.push('设置 interpolation 失败 @' + plan[m].at + 's：' + String((eInt && eInt.message) ? eInt.message : eInt)); }
  }
}
var mismatch = [];
for (var p = 0; p < plan.length; p++) {
  var hit = false;
  for (var q = 0; q < rb.length; q++) {
    if (Math.abs(rb[q].atSec - plan[p].at) < 0.002 && __prValEq(rb[q].value, plan[p].value, 0.001)) { hit = true; break; }
  }
  if (!hit) mismatch.push('@' + plan[p].at + 's 期望 ' + plan[p].value + '，回读列表无匹配');
}
var isTv = false;
try { isTv = !!prop.isTimeVarying(); } catch (eTv2) {}
return {
  ok: (errors.length === 0 && mismatch.length === 0 && plan.length > 0),
  clip: { index: sel.index, name: String(clip.name) },
  component: { displayName: String(spec.comp.displayName), matchName: String(spec.comp.matchName) },
  property: { displayName: String(prop.displayName), index: __prPropIndex(spec.comp, prop), isTimeVarying: isTv },
  requested: plan.length, keyCount: rb.length, keys: rb, errors: errors, mismatches: mismatch,
  note: 'atSec 是序列绝对秒，relSec 相对片段 start；interpolation 支持 linear 或 bezier/ease，不支持 hold；写入后以 keys 回读为准'
};