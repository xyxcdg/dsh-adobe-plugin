// pr.seq.autocut — 在给定时间点 razor 切分（自动粗剪）
var seq = __prSeq();
var times = __prInList(__P.times);
if (!times.length) throw new Error('times 为空');
var trackOnly = __prNum(__P.track, -1);
var canRazor = false;
try { canRazor = (typeof seq.razor === 'function'); } catch (e0) { canRazor = false; }
var cut = [];
var failed = [];
for (var i = 0; i < times.length; i++) {
  var t = __prNum(times[i], null);
  if (t == null) { failed.push({ i: i, reason: '非法时间' }); continue; }
  var okOne = false;
  if (canRazor) {
    try { seq.razor(t); okOne = true; } catch (eR) { okOne = false; }
  }
  if (!okOne) {
    // 回落 qe DOM（版本敏感）
    try {
      if (app.enableQE) app.enableQE();
      var qseq = qe.project.getActiveSequence();
      var nTracks = (trackOnly >= 0 ? 1 : seq.videoTracks.numTracks);
      for (var k = 0; k < nTracks; k++) {
        var idx = (trackOnly >= 0 ? trackOnly : k);
        try {
          var qt = qseq.getVideoTrackAt(idx);
          var tc = qseq.getSettings ? '' : '';
          if (qt && qt.razor) qt.razor(t);
        } catch (eQ) {}
      }
      okOne = true;
    } catch (eQ2) { okOne = false; }
  }
  if (okOne) cut.push(t); else failed.push({ i: i, t: t, reason: 'razor 不可用' });
}
return { canRazor: canRazor, cut: cut.length, total: times.length, failed: failed };
