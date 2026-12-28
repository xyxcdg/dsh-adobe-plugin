// pr.clip.inspect — 片段只读检视：组件/参数/关键帧（改之前先看）
var media = (String(__P.media || 'video').toLowerCase() === 'audio') ? 'a' : 'v';
var trackIdx = __prNum(__P.track, 0);
var track = __prTrack(media, trackIdx);
var selIdx = __prNum(__P.index, (__P.atSec == null ? 0 : null));
var sel = __prResolveClip(track, selIdx, __prNum(__P.atSec, null));
if (!sel) throw new Error('该轨道找不到对应片段（先用 pr.project.info / pr.seq.info 确认索引或时间点）');
var clip = sel.clip;
var includeKeys = __prBool(__P.includeKeys, true);
var maxKeys = __prNum(__P.maxKeys, 200);
var out = {
  ok: true, media: (media === 'a' ? 'audio' : 'video'), track: trackIdx, index: sel.index,
  name: '', startSec: null, endSec: null, durationSec: null,
  inSec: null, outSec: null, mediaPath: '', componentCount: 0, components: []
};
try { out.name = String(clip.name); } catch (e0) {}
try { out.startSec = Number(Number(clip.start.seconds).toFixed(3)); } catch (e1) {}
try { out.endSec = Number(Number(clip.end.seconds).toFixed(3)); } catch (e2) {}
try { out.durationSec = Number(Number(clip.duration.seconds).toFixed(3)); } catch (e3) {}
try { out.inSec = Number(Number(clip.inPoint.seconds).toFixed(3)); } catch (e4) {}
try { out.outSec = Number(Number(clip.outPoint.seconds).toFixed(3)); } catch (e5) {}
try { out.mediaPath = String(clip.projectItem.getMediaPath()); } catch (e6) {}
try {
  var comps = clip.components;
  out.componentCount = comps.numItems;
  for (var i = 0; i < comps.numItems; i++) {
    var c = comps[i];
    var cr = {
      index: i, displayName: String(c.displayName), matchName: String(c.matchName),
      instanceName: String(c.instanceName == null ? '' : c.instanceName), properties: []
    };
    var ps = c.properties;
    for (var j = 0; j < ps.numItems; j++) {
      var p = ps[j];
      var pr = { index: j, displayName: String(p.displayName), value: null, valueType: 'unknown', isTimeVarying: false, keyCount: 0, keys: [] };
      try { var v = p.getValue(); pr.value = __prValOut(v); pr.valueType = (typeof v === 'object' ? 'array' : typeof v); } catch (e7) {}
      try { pr.isTimeVarying = !!p.isTimeVarying(); } catch (e8) {}
      if (includeKeys) {
        try {
          var ks = p.getKeys();
          if (ks && ks.length) {
            pr.keyCount = ks.length;
            var lim = (ks.length < maxKeys ? ks.length : maxKeys);
            for (var k = 0; k < lim; k++) {
              pr.keys.push({ atSec: Number(Number(ks[k].seconds).toFixed(4)), value: __prValOut(p.getValueAtKey(ks[k])) });
            }
            if (ks.length > lim) pr.keysTruncated = true;
          }
        } catch (e9) {}
      }
      cr.properties.push(pr);
    }
    out.components.push(cr);
  }
} catch (eComp) { out.componentError = String(eComp); }
return out;