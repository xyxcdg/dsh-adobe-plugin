// marker.add —— 批量加合成标记（标注节拍点/剪辑点，方便后续按标记批量处理）
// params: comp, markers[{time, comment, duration(可选), label(0-16)}] 或 times[] + comment
var comp = __targetComp(__P);
var list = [];
if (__P.markers && __P.markers.length) list = __P.markers;
else if (__P.times && __P.times.length) {
  for (var i = 0; i < __P.times.length; i++) list.push({ time: __P.times[i], comment: __P.comment || '' });
} else throw new Error('marker.add 需要 markers[{time,comment}] 或 times[]');
var mp = comp.markerProperty, added = [];
for (var k = 0; k < list.length; k++) {
  var t = Number(list[k].time);
  var mv = new MarkerValue(String(list[k].comment === undefined ? '' : list[k].comment));
  if (list[k].duration !== undefined) { try { mv.duration = Number(list[k].duration); } catch (e0) {} }
  if (list[k].label !== undefined) { try { mv.label = Number(list[k].label); } catch (e1) {} }
  mp.setValueAtTime(t, mv);
  added.push({ time: t, comment: list[k].comment });
}
return { comp: comp.name, added: added.length, totalMarkers: mp.numKeys, detail: added };
