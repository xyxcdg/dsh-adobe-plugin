// pr.clip.transform — 改片段基础变换：不透明度/位置/缩放/旋转/锚点，逐条回读
var media = (String(__P.media || 'video').toLowerCase() === 'audio') ? 'a' : 'v';
var trackIdx = __prNum(__P.track, 0);
var track = __prTrack(media, trackIdx);
var edits = __prInList(__P.edits);
if (!edits.length) throw new Error('edits 为空（[{atSec|index, opacity?, position?, scale?, scaleX?, uniform?, rotation?, anchor?}]）');
function __getOpacity(clip) { return __prFindComp(clip, 'AE.ADBE Opacity'); }
function __getMotion(clip) { return __prFindComp(clip, 'AE.ADBE Motion'); }
function __readTransform(clip) {
  var r = { opacity: null, position: null, anchor: null, scale: null, scaleX: null, uniform: null, rotation: null };
  var op = __getOpacity(clip);
  var mo = __getMotion(clip);
  try {
    if (op) {
      var opProp = __prCompProp(op, '不透明度');
      if (!opProp) opProp = __prCompProp(op, 'opacity');
      if (opProp) r.opacity = Number(opProp.getValue());
    }
    if (mo && mo.properties.numItems >= 6) {
      r.position = __prValOut(mo.properties[0].getValue());
      r.scale = Number(mo.properties[1].getValue());
      r.scaleX = Number(mo.properties[2].getValue());
      r.uniform = !!mo.properties[3].getValue();
      r.rotation = Number(mo.properties[4].getValue());
      r.anchor = __prValOut(mo.properties[5].getValue());
    }
  } catch (eRead) {}
  return r;
}
function __setProp(prop, value, label, errs) {
  if (!prop) { errs.push(label + ' 参数不存在'); return; }
  try { prop.setValue(value, true); } catch (eSet) { errs.push(label + ' 写入失败：' + String((eSet && eSet.message) ? eSet.message : eSet)); }
}
var results = [];
for (var i = 0; i < edits.length; i++) {
  var ed = edits[i] || {};
  var selIdx = (ed.index != null ? ed.index : (ed.atSec != null ? null : 0));
  var sel = __prResolveClip(track, __prNum(selIdx, null), __prNum(ed.atSec, null));
  if (!sel) { results.push({ edit: ed, ok: false, reason: '该位置没有片段' }); continue; }
  var clip = sel.clip;
  var before = __readTransform(clip);
  var errs = [], mismatch = [];
  var op = __getOpacity(clip), mo = __getMotion(clip);
  if (ed.opacity != null) {
    if (!op) errs.push('找不到不透明度组件');
    else __setProp(__prCompProp(op, '不透明度') || __prCompProp(op, 'opacity'), __prNum(ed.opacity, NaN), 'opacity', errs);
  }
  var hasMotion = (ed.position != null || ed.anchor != null || ed.rotation != null || ed.scale != null || ed.scaleX != null || ed.uniform != null);
  if (hasMotion && !mo) errs.push('找不到运动组件（AE.ADBE Motion）');
  if (hasMotion && mo) {
    var ps = mo.properties;
    if (ed.position != null) __setProp(ps[0], __prValIn(ed.position), 'position', errs);
    if (ed.anchor != null) __setProp(ps[5], __prValIn(ed.anchor), 'anchor', errs);
    if (ed.rotation != null) __setProp(ps[4], __prNum(ed.rotation, NaN), 'rotation', errs);
    if (ed.uniform != null && __prBool(ed.uniform, true) && ed.scaleX != null) {
      errs.push('uniform:true 与 scaleX 冲突：非等比缩放请把 uniform 设为 false');
    } else {
      var wantUniform = null;
      if (ed.uniform != null) wantUniform = __prBool(ed.uniform, true);
      else if (ed.scaleX != null) wantUniform = false;
      else if (ed.scale != null) wantUniform = true;
      if (wantUniform !== null) __setProp(ps[3], wantUniform, 'uniform', errs);
      if (ed.scaleX != null) __setProp(ps[2], __prNum(ed.scaleX, NaN), 'scaleX', errs);
      if (ed.scale != null) __setProp(ps[1], __prNum(ed.scale, NaN), 'scale', errs);
    }
  }
  var after = __readTransform(clip);
  if (ed.opacity != null && (after.opacity == null || Math.abs(after.opacity - Number(ed.opacity)) > 0.02)) mismatch.push('opacity：期望 ' + ed.opacity + '，回读 ' + after.opacity);
  if (ed.rotation != null && (after.rotation == null || Math.abs(after.rotation - Number(ed.rotation)) > 0.05)) mismatch.push('rotation：期望 ' + ed.rotation + '，回读 ' + after.rotation);
  if (ed.scale != null && (after.scale == null || Math.abs(after.scale - Number(ed.scale)) > 0.02)) mismatch.push('scale：期望 ' + ed.scale + '，回读 ' + after.scale);
  if (ed.scaleX != null && (after.scaleX == null || Math.abs(after.scaleX - Number(ed.scaleX)) > 0.02)) mismatch.push('scaleX：期望 ' + ed.scaleX + '，回读 ' + after.scaleX);
  if (ed.position != null && !__prValEq(after.position, __prValIn(ed.position), 0.0002)) mismatch.push('position 回读不匹配：' + __prValOut(after.position));
  if (ed.anchor != null && !__prValEq(after.anchor, __prValIn(ed.anchor), 0.0002)) mismatch.push('anchor 回读不匹配：' + __prValOut(after.anchor));
  if (ed.uniform != null && after.uniform !== __prBool(ed.uniform, true)) mismatch.push('uniform：期望 ' + __prBool(ed.uniform, true) + '，回读 ' + after.uniform);
  results.push({ index: sel.index, name: String(clip.name), ok: (errs.length === 0 && mismatch.length === 0), errors: errs, mismatches: mismatch, before: before, after: after });
}
var okCount = 0;
for (var k = 0; k < results.length; k++) if (results[k].ok) okCount++;
return {
  ok: okCount === results.length, media: (media === 'a' ? 'audio' : 'video'), track: trackIdx,
  total: results.length, okCount: okCount, results: results,
  note: 'position/anchor 是序列归一化坐标 0..1；scale/scaleX 是百分比；rotation 是度；uniform 默认：只给 scale 时 true，给 scaleX 时 false；回读不匹配会报 mismatch'
};