// lib/inspect.jsx —— AE 结构只读检查（不改任何东西）
// 由 core.js 拼上 HELPERS 后交给 AE 执行；参数在 __P 里。
// __P: { comp, depth(1|2|3，默认2), maxLayers(默认60), props[], keyframes(bool，默认 true) }
var comp = __targetComp(__P);
var depth = __P.depth || 2;
var maxLayers = __P.maxLayers || 60;
var wantKeys = (__P.keyframes === false) ? false : true;
var propNames = __P.props || ['Position', 'Scale', 'Rotation', 'Opacity', 'Anchor Point'];
var truncated = false;

function __num(v) {
  if (typeof v === 'number') return Math.round(v * 1e6) / 1e6;
  return v;
}
function __val(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Array) {
    var a = [];
    for (var i = 0; i < v.length; i++) a.push(__num(v[i]));
    return a;
  }
  if (typeof v === 'number') return __num(v);
  if (typeof v === 'boolean' || typeof v === 'string') return v;
  return String(v);
}

var info = {
  project: { file: app.project.file ? String(app.project.file.fsName) : null, items: app.project.numItems },
  comp: {
    id: comp.id, name: comp.name, width: comp.width, height: comp.height,
    pixelAspect: comp.pixelAspect, duration: __num(comp.duration), frameRate: __num(comp.frameRate),
    bgColor: __val(comp.bgColor), workAreaStart: __num(comp.workAreaStart),
    workAreaDuration: __num(comp.workAreaDuration), numLayers: comp.numLayers,
    markers: comp.markerProperty.numKeys, motionBlur: comp.motionBlur, shutterAngle: comp.shutterAngle,
    renderer: comp.renderer
  },
  layers: []
};

var limit = comp.numLayers < maxLayers ? comp.numLayers : maxLayers;
if (comp.numLayers > limit) truncated = true;

for (var i = 1; i <= limit; i++) {
  var L = comp.layer(i);
  var rec = {
    index: L.index, name: L.name, enabled: L.enabled, locked: L.locked, shy: L.shy,
    inPoint: __num(L.inPoint), outPoint: __num(L.outPoint), startTime: __num(L.startTime),
    stretch: __num(L.stretch), parent: L.parent ? L.parent.name : null,
    threeD: L.threeDLayer, blendMode: L.blendingMode != null ? L.blendingMode : null,
    source: null
  };
  try {
    if (L.source) {
      rec.source = {
        name: L.source.name, width: L.source.width || null, height: L.source.height || null,
        duration: L.source.duration ? __num(L.source.duration) : null,
        frameRate: L.source.frameRate ? __num(L.source.frameRate) : null,
        type: (L.source instanceof CompItem) ? 'precomp' : (L.source.mainSource && L.source.mainSource instanceof FootageItem ? 'footage' : 'other')
      };
    }
  } catch (eSrc) { }

  // 文本层内容
  if (depth >= 2) {
    try {
      var tp = L.property('ADBE Text Properties');
      if (tp) {
        var td = tp.property('ADBE Text Document').value;
        rec.text = String(td.text);
        rec.font = String(td.font) + ' ' + td.fontSize + 'px';
      }
    } catch (eText) { }
  }

  // 关键属性
  if (depth >= 2) {
    rec.props = {};
    for (var p = 0; p < propNames.length; p++) {
      var pr = __findProp(L, propNames[p]);
      if (!pr) continue;
      var item = { matchName: pr.matchName, value: __val(pr.value), keys: pr.numKeys || 0 };
      if (pr.expressionEnabled && pr.expression) item.expression = String(pr.expression);
      if (wantKeys && pr.numKeys) {
        var times = [];
        var kLimit = pr.numKeys < 40 ? pr.numKeys : 40;
        for (var k = 1; k <= kLimit; k++) times.push(__num(pr.keyTime(k)));
        item.keyTimes = times;
        if (pr.numKeys > kLimit) item.keyTimesTruncated = pr.numKeys - kLimit;
      }
      rec.props[propNames[p]] = item;
    }
  }

  // 效果与蒙版
  if (depth >= 3) {
    rec.effects = [];
    try {
      var ep = L.property('ADBE Effect Parade');
      if (ep) {
        for (var e2 = 1; e2 <= ep.numProperties; e2++) {
          var ef = ep.property(e2);
          rec.effects.push({ index: e2, name: ef.name, matchName: ef.matchName, enabled: ef.enabled });
        }
      }
    } catch (eEff) { }
    rec.masks = [];
    try {
      var mp = L.property('ADBE Mask Parade');
      if (mp) {
        for (var m = 1; m <= mp.numProperties; m++) {
          var mk = mp.property(m);
          rec.masks.push({ index: m, name: mk.name, mode: mk.maskMode, inverted: mk.inverted, locked: mk.locked });
        }
      }
    } catch (eMask) { }
    rec.markerCount = 0;
    try { rec.markerCount = L.markerProperty.numKeys; } catch (eMrk) { }
  }

  info.layers.push(rec);
}
info.truncated = truncated;
info.hint = 'depth=1 只列层基本信息；2 加关键属性/文本；3 加效果与蒙版。maxLayers 可调大。';
return info;
