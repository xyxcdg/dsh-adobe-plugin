// pr.seq.markers — 在活动序列批量打标记
var seq = __prSeq();
var times = __prInList(__P.times);
if (!times.length) throw new Error('times 为空');
var nameTpl = String(__P.name == null ? '' : __P.name);
var comments = String(__P.comments == null ? '' : __P.comments);
var color = __prNum(__P.color, -1);
var added = [];
var failed = [];
for (var i = 0; i < times.length; i++) {
  var t = __prNum(times[i], null);
  if (t == null) { failed.push({ i: i, reason: '非法时间' }); continue; }
  try {
    var m = seq.markers.createMarker(t);
    if (m) {
      var nm = nameTpl.replace('{i}', String(i + 1));
      if (nm) m.name = nm;
      if (comments) m.comments = comments;
      if (color >= 0) { try { m.setColorByIndex(color); } catch (eC) { try { m.color = color; } catch (eC2) {} } }
      added.push(t);
    } else { failed.push({ i: i, t: t, reason: 'createMarker 返回空' }); }
  } catch (eM) {
    failed.push({ i: i, t: t, reason: String((eM && eM.message) ? eM.message : eM) });
  }
}
return { added: added.length, total: times.length, failed: failed };
