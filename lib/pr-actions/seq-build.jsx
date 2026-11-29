// pr.seq.build — 导入素材并按顺序建序列（尊重 in/out），生成后自动打开
var clips = __prInList(__P.clips);
if (!clips.length) throw new Error('clips 为空');
var items = [];
var missing = [];
for (var i = 0; i < clips.length; i++) {
  var c = clips[i] || {};
  var it = __prEnsureItem(c.file);
  if (!it) { missing.push(String(c.file)); continue; }
  __prApplyInOut(it, (c['in'] == null ? 0 : __prNum(c['in'], 0)), (c.out == null ? null : __prNum(c.out, null)));
  items.push(it);
}
if (!items.length) throw new Error('没有可用素材（导入失败）: ' + missing.join(' | '));
var seq = null;
try {
  seq = app.project.createNewSequenceFromClips(String(__P.name), items, app.project.rootItem);
} catch (eC) { seq = null; }
if (!seq) throw new Error('createNewSequenceFromClips 失败（Premiere 版本差异或素材不可用）');
__prOpenSeq(seq);
return {
  sequence: String(__P.name),
  sequenceID: (function () { try { return seq.sequenceID; } catch (e) { return null; } })(),
  clipsPlaced: items.length,
  missing: missing,
  durationSec: __prSeqEnd(seq),
  videoTracks: (function () { try { return seq.videoTracks.numTracks; } catch (e) { return null; } })()
};
