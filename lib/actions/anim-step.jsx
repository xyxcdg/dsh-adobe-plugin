// anim.step —— 定格 / 逐格（on twos / on threes）：把关键帧量化到 N fps 网格，并（默认）设 HOLD 插值
// 与 layer.strobe 的区别：那个是「效果层 Posterize Time 降采样」（时间线仍是连续的），
//   这个真的改关键帧时间网格 + 插值类型，导出/渲染看到的时间线本身就是逐格的。
// 实测要点（AE2025，2026-12-27）：
//   1) 属性不能「先全删再加」——AE 不允许把一个属性删到 0 个键；本实现只保留第 1 个键再重排。
//   2) Position 可能被分离成 X/Y 两个子属性，所以按 numKeys 是否可读判断「属性 vs 组」，组则递归。
//   3) HOLD 插值的判据是「两个键中点取到的值 == 前一个键的值」，回读 midValue 验证。
// params: comp, layers[] 或 all:true, props(默认 ['Rotation','Position','Opacity','Scale']),
//         fps(网格帧率，默认 12), hold(bool 默认 true), offset(秒，默认 0)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var fps = (__P.fps === undefined || __P.fps === null) ? 12 : Number(__P.fps);
if (!(fps > 0)) throw new Error('anim.step 需要 fps > 0（当前 ' + __P.fps + '）');
var holdIt = (__P.hold === false) ? false : true;
var offset = (__P.offset === undefined || __P.offset === null) ? 0 : Number(__P.offset);
var propNames = (__P.props && __P.props.length) ? __P.props : ['Rotation', 'Position', 'Opacity', 'Scale'];

function __q(t) { return Math.round((t - offset) * fps) / fps + offset; }

function __stepProp(p, tag, bucket) {
  var n = -1;
  try { n = p.numKeys; } catch (e0) { n = -1; }
  if (n < 0) {
    var np = 0;
    try { np = p.numProperties; } catch (e1) { np = 0; }
    for (var c = 1; c <= np; c++) {
      var ch = null;
      try { ch = p.property(c); } catch (e2) { ch = null; }
      if (ch) {
        var cn = '';
        try { cn = String(ch.name); } catch (e3) { cn = String(c); }
        __stepProp(ch, tag + '/' + cn, bucket);
      }
    }
    return;
  }
  if (n === 0) return;

  var ts = [], vs = [], i;
  for (i = 1; i <= n; i++) {
    try { ts.push(p.keyTime(i)); vs.push(p.keyValue(i)); } catch (e4) {}
  }
  if (!ts.length) return;

  // 量化 + 同网格去重（同一格取后者，符合「逐格只保留最后一帧姿态」的直觉）
  var qt = [], qv = [], j, k;
  for (j = 0; j < ts.length; j++) {
    var q = __q(ts[j]);
    var dup = -1;
    for (k = 0; k < qt.length; k++) { if (Math.abs(qt[k] - q) < 1e-6) { dup = k; break; } }
    if (dup >= 0) { qv[dup] = vs[j]; } else { qt.push(q); qv.push(vs[j]); }
  }

  // 插入排序（ES3 保守写法）
  for (j = 1; j < qt.length; j++) {
    var tv = qt[j], vv = qv[j], m = j - 1;
    while (m >= 0 && qt[m] > tv) { qt[m + 1] = qt[m]; qv[m + 1] = qv[m]; m--; }
    qt[m + 1] = tv; qv[m + 1] = vv;
  }

  var orig = ts.length;
  // 删到只剩第 1 个键
  for (var r = n; r >= 2; r--) { try { p.removeKey(r); } catch (e5) {} }
  // 第 1 个键挪到首个网格 + 覆盖值
  try { p.setKeyTime(1, qt[0]); } catch (e6) {}
  try { p.setValueAtTime(qt[0], qv[0]); } catch (e7) {}
  for (var s = 1; s < qt.length; s++) {
    try { p.setValueAtTime(qt[s], qv[s]); } catch (e8) {}
  }
  if (holdIt) {
    var n2 = 0;
    try { n2 = p.numKeys; } catch (e9) { n2 = 0; }
    for (var h = 1; h <= n2; h++) {
      try { p.setInterpolationTypeAtKey(h, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD); } catch (e10) {}
    }
  }

  // 回读
  var rt = [], rv = [], rinterp = [], midVal = null, midT = null;
  var nf = 0;
  try { nf = p.numKeys; } catch (e11) { nf = 0; }
  for (var z = 1; z <= nf; z++) {
    try { rt.push(Math.round(p.keyTime(z) * 1000) / 1000); } catch (e12) { rt.push(null); }
    try { rv.push(__miniSer(p.keyValue(z))); } catch (e13) { rv.push(null); }
    try { rinterp.push(p.keyInInterpolationType(z) === KeyframeInterpolationType.HOLD ? 'hold' : 'other'); }
    catch (e14) { rinterp.push('unknown'); }
  }
  if (nf >= 2) {
    try {
      midT = (p.keyTime(1) + p.keyTime(2)) / 2;
      midVal = __miniSer(p.valueAtTime(midT, false));
    } catch (e15) {}
  }
  bucket.push({
    prop: tag, keysBefore: orig, keysAfter: nf,
    times: rt, values: rv, interp: rinterp,
    midTime: midT === null ? null : Math.round(midT * 1000) / 1000,
    midValue: midVal, holdOk: (nf >= 2) ? (__sig(midVal) === __sig(rv[0])) : null
  });
}

var out = [], done = 0, skipped = 0;
for (var li = 0; li < layers.length; li++) {
  var L = layers[li], bucket = [];
  for (var pi = 0; pi < propNames.length; pi++) {
    var p = null;
    try { p = __findProp(L, propNames[pi]); } catch (e20) { p = null; }
    if (!p) { skipped++; continue; }
    try { __stepProp(p, String(propNames[pi]), bucket); } catch (e21) {}
  }
  done += bucket.length;
  out.push({ layer: L.name, index: L.index, props: bucket });
}

var notStepped = [], okCount = 0, i2;
for (i2 = 0; i2 < out.length; i2++) {
  for (var q2 = 0; q2 < out[i2].props.length; q2++) {
    var pp = out[i2].props[q2];
    if (pp.holdOk === true) okCount++;
    else if (pp.holdOk === false) notStepped.push(out[i2].layer + '/' + pp.prop);
  }
}
return {
  comp: comp.name, fps: fps, hold: holdIt, offset: offset,
  layerCount: out.length, propCount: done, skippedProps: skipped,
  holdVerified: okCount, holdFailed: notStepped,
  layers: out,
  note: '逐格是在关键帧网格上做（不是 Posterize 效果层降采样）；HOLD 校验=两键中点值应等于前一键值'
};
