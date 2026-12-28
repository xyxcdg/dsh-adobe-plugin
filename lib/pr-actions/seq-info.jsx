// pr.seq.info — 只读检视活动序列结构
var seq = __prSeq();
var maxClips = __prNum(__P.maxClips, 200);
var info = {
  name: null, sequenceID: null, durationSec: null,
  videoTracks: 0, audioTracks: 0, markers: 0, tracks: [], audio: []
};
try { info.name = seq.name; } catch (e) {}
try { info.sequenceID = seq.sequenceID; } catch (e) {}
try { info.durationSec = __prSeqEndSec(seq); } catch (e) {}
try { info.videoTracks = seq.videoTracks.numTracks; } catch (e) {}
try { info.audioTracks = seq.audioTracks.numTracks; } catch (e) {}
try { info.markers = seq.markers.numMarkers; } catch (e) {}
for (var t = 0; t < info.videoTracks; t++) {
  var tr = { track: t, clips: [] };
  try {
    var vt = seq.videoTracks[t];
    var n = vt.clips.numItems;
    var lim = (n < maxClips ? n : maxClips);
    for (var c = 0; c < lim; c++) {
      var clip = vt.clips[c];
      var rec = {};
      try { rec.name = clip.name; } catch (e) {}
      try { rec.startSec = Number(clip.start.seconds.toFixed(3)); } catch (e) {}
      try { rec.endSec = Number(clip.end.seconds.toFixed(3)); } catch (e) {}
      try { rec.durationSec = Number(clip.duration.seconds.toFixed(3)); } catch (e) {}
      try { rec.mediaPath = clip.projectItem.getMediaPath(); } catch (e) {}
      tr.clips.push(rec);
    }
    tr.clipCount = n;
    if (n > lim) tr.truncated = true;
  } catch (eT) { tr.error = String((eT && eT.message) ? eT.message : eT); }
  info.tracks.push(tr);
}
for (var a = 0; a < info.audioTracks; a++) {
  var atr = { track: a, clips: [] };
  try {
    var atrack = seq.audioTracks[a];
    var an = atrack.clips.numItems;
    var alim = (an < maxClips ? an : maxClips);
    for (var ac = 0; ac < alim; ac++) {
      var aclip = atrack.clips[ac];
      var arec = {};
      try { arec.name = aclip.name; } catch (eA1) {}
      try { arec.startSec = Number(aclip.start.seconds.toFixed(3)); } catch (eA2) {}
      try { arec.endSec = Number(aclip.end.seconds.toFixed(3)); } catch (eA3) {}
      try { arec.durationSec = Number(aclip.duration.seconds.toFixed(3)); } catch (eA4) {}
      try { arec.mediaPath = aclip.projectItem.getMediaPath(); } catch (eA5) {}
      atr.clips.push(arec);
    }
    atr.clipCount = an;
    if (an > alim) atr.truncated = true;
  } catch (eAT) { atr.error = String((eAT && eAT.message) ? eAT.message : eAT); }
  info.audio.push(atr);
}
return info;
