// pr.seq.open — 按名字/索引打开序列（名字不对就返回可用清单，别猜）
var want = String(__P.name == null ? '' : __P.name);
var idx = __prNum(__P.index, null);
var list = __prSeqList();
var target = null;
for (var i = 0; i < list.length; i++) {
  if (idx != null && list[i].index === idx) { target = list[i]; break; }
  if (want && list[i].name === want) { target = list[i]; break; }
}
if (!target && want) {
  var low = want.toLowerCase();
  for (var j = 0; j < list.length; j++) {
    if (String(list[j].name).toLowerCase() === low) { target = list[j]; break; }
  }
}
if (!target) {
  return { ok: false, opened: false, want: want, index: idx, available: list, error: '没找到该序列（看 available 里的准确名字）' };
}
var err = null;
try { app.project.openSequence(target.sequenceID); } catch (e) { err = String((e && e.message) ? e.message : e); }
if (err) return { ok: false, opened: false, want: want, available: list, error: '打开序列失败：' + err };
var active = null;
try { active = String(app.project.activeSequence.name); } catch (e2) {}
return { ok: true, opened: true, name: target.name, sequenceID: target.sequenceID, activeNow: active, available: list };
