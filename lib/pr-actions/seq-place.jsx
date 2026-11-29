// pr.seq.place — 按显式 start 秒把素材放到指定视频轨（卡点装配）
var seq = __prSeq();
var clips = __prInList(__P.clips);
if (!clips.length) throw new Error('clips 为空');
var trackIdx = __prNum(__P.track, 0);
var mode = (String(__P.mode || 'overwrite').toLowerCase() === 'insert') ? 'insert' : 'overwrite';
var vt = null;
try { vt = seq.videoTracks[trackIdx]; } catch (eT) { vt = null; }
if (!vt) throw new Error('找不到视频轨 ' + trackIdx + '（序列可能没有这么多轨）');
var placed = [];
var failed = [];
for (var i = 0; i < clips.length; i++) {
  var c = clips[i] || {};
  var start = __prNum(c.start, null);
  if (start == null) { failed.push({ file: String(c.file), reason: '缺少 start 秒' }); continue; }
  var it = __prEnsureItem(c.file);
  if (!it) { failed.push({ file: String(c.file), reason: '导入失败' }); continue; }
  __prApplyInOut(it, (c['in'] == null ? null : __prNum(c['in'], null)), (c.out == null ? null : __prNum(c.out, null)));
  try {
    if (mode === 'insert') vt.insertClip(it, start);
    else vt.overwriteClip(it, start);
    placed.push({ file: String(c.file), start: start });
  } catch (eP) {
    failed.push({ file: String(c.file), reason: String((eP && eP.message) ? eP.message : eP) });
  }
}
return { mode: mode, track: trackIdx, placed: placed.length, failed: failed, detail: placed };
