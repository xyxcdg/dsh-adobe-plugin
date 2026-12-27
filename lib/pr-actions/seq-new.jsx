// pr.seq.new — 新建序列：只走「从素材建序列」（本版本唯一可靠的一条路）
//
// 实测边界（2026-12-28，PR 2026 / 26.5.1 + pymiere，三次独立复现）：
//   app.project.createNewSequence(name, presetPath) 会弹出模态「新建序列」对话框 ——
//   传空串、传随意字符串、传不存在的路径、甚至传合法的 .sqpreset 绝对路径，全都弹。
//   模态一开，之后所有 evalScript 都拿不到返回，整个桥静默假死（实测挂住 420s / 90s / 60s，
//   每次都得手工关掉对话框才能恢复）。所以本动作不再调用它，也不再接受 preset 参数。
//   要空序列：在 Premiere 里手工建，或先导入一段素材再用 clips 建。
var seqName = String(__P.name == null ? '' : __P.name);
if (!seqName) throw new Error('缺少 name（序列名）');
var clips = __prInList(__P.clips);
if (!clips.length) {
  throw new Error('pr.seq.new 必须给 clips（从素材建序列）：PR 2026 的 createNewSequence(name, preset) 会弹模态「新建序列」对话框并卡死桥，不能用来建空序列；空序列请在 Premiere 里手工建，或先导入素材再用 clips 建');
}
var notes = [];
var missing = [];
var made = null;
var how = '';
var items = [];
for (var i = 0; i < clips.length; i++) {
  var c = clips[i] || {};
  var it = __prEnsureItem(c.file);
  if (!it) { missing.push(String(c.file)); continue; }
  __prApplyInOut(it, (c['in'] == null ? null : __prNum(c['in'], null)), (c.out == null ? null : __prNum(c.out, null)));
  items.push(it);
}
if (!items.length) throw new Error('素材全部导入失败，无法建序列');
made = app.project.createNewSequenceFromClips(seqName, items);
how = 'createNewSequenceFromClips';
notes.push('序列设置继承自第一段素材（分辨率/帧率随素材），这是最不容易出错的一条路');
if (!made) throw new Error('Premiere 拒绝创建序列（重名或序列 ID 冲突？换一个 name 再试）');
var seqID = null;
try { seqID = String(made.sequenceID); } catch (e0) {}
__prOpenSeq(made);
var sizeResult = 'skipped';
var w = __prNum(__P.width, null);
var h = __prNum(__P.height, null);
if (w || h) {
  try {
    var st = made.getSettings();
    if (w) st.videoFrameWidth = w;
    if (h) st.videoFrameHeight = h;
    made.setSettings(st);
    sizeResult = 'ok';
  } catch (eS) {
    sizeResult = String((eS && eS.message) ? eS.message : eS);
    notes.push('改序列尺寸失败（序列本身已建好，可用）：' + sizeResult);
  }
}
var got = null;
try { got = made.getSettings(); } catch (eG) {}
return {
  ok: true, how: how, name: seqName, sequenceID: seqID,
  sizeResult: sizeResult,
  width: got ? got.videoFrameWidth : null,
  height: got ? got.videoFrameHeight : null,
  requestedClips: clips.length, missing: missing, notes: notes
};
