// pr.beat.markers — 按 BPM/offset 自动铺节拍标记（卡点第一步）
var seq = __prSeq();
var bpm = __prNum(__P.bpm, 0);
if (!(bpm > 0)) throw new Error('bpm 必须 > 0');
var offset = __prNum(__P.offset, 0);
var count = __prNum(__P.count, 64);
if (count <= 0) count = 64;
var durLimit = __prNum(__P.duration, null);
var namePrefix = String(__P.name == null ? '拍' : __P.name);
var interval = 60 / bpm;
var seqEnd = __prSeqEnd(seq);
if (durLimit == null) durLimit = (seqEnd == null ? 1e9 : seqEnd);
var added = [];
var failed = [];
for (var i = 0; i < count; i++) {
  var t = offset + i * interval;
  if (t > durLimit + 0.0001) break;
  try {
    var m = seq.markers.createMarker(t);
    if (m) { m.name = namePrefix + (i + 1); added.push(Number(t.toFixed(4))); }
    else failed.push(t);
  } catch (eM) { failed.push(t); }
}
return { bpm: bpm, interval: Number(interval.toFixed(5)), added: added.length, first: added.length ? added[0] : null, last: added.length ? added[added.length - 1] : null, failed: failed.length };
