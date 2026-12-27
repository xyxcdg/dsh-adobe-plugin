// pr.seq.caption — 从 SRT 建字幕轨
var seq = __prSeq();
var srt = String(__P.srt == null ? '' : __P.srt);
if (!srt) throw new Error('缺少 srt（字幕文件路径）');
var it = __prEnsureItem(srt);
if (!it) throw new Error('字幕文件导入失败：' + srt);
var started = __prNum(__P.startAtSec, 0);
var fmtWant = String(__P.format == null ? 'subtitle' : __P.format).toLowerCase();
var fmt = 0;
try {
  if (fmtWant === '608') fmt = Sequence.CAPTION_FORMAT_608;
  else if (fmtWant === '708') fmt = Sequence.CAPTION_FORMAT_708;
  else fmt = Sequence.CAPTION_FORMAT_SUBTITLE;
} catch (eF) { fmt = 0; }
var tracksBefore = 0;
try { tracksBefore = seq.videoTracks.numTracks; } catch (eB) {}
var okFlag = false;
var err = null;
function __tryCaption(fmtArg) { try { okFlag = seq.createCaptionTrack(it, started, fmtArg); return null; } catch (e) { return String((e && e.message) ? e.message : e); } }
err = __tryCaption(fmt);
if (err) err = __tryCaption(0);
var tracksAfter = 0;
try { tracksAfter = seq.videoTracks.numTracks; } catch (eA) {}
return {
  ok: err == null && okFlag !== false,
  error: err,
  srt: srt, startAtSec: started, format: fmtWant,
  captionTrackCreated: okFlag !== false && err == null,
  videoTracksBefore: tracksBefore, videoTracksAfter: tracksAfter,
  note: okFlag === false ? 'createCaptionTrack 返回 false：SRT 可能格式不合规（需要标准 SRT 时间码 00:00:01,000）' : ''
};
