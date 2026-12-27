// expr.bake —— 表达式烘焙成关键帧（bake expression to keyframes）
// 为什么需要：表达式依赖别的图层/时间，交付或换机器时容易断；烘焙成关键帧后是死数据，
//             不依赖引用层，也能再手动微调。真机里「导出给别人」几乎都要这一步。
// 实测要点：必须在采样完全部帧之后才清表达式 —— 先清再采样会读到 value（静态值），
//           烘出来的关键帧全一样。另外数值型与数组型要分开调 setValueAtTime。
// params: comp, layers[] 或 all:true,
//         props(属性名数组，默认 ['Position','Scale','Rotation','Opacity']),
//         step(每 N 帧取样，默认 1), maxKeys(单属性上限，默认 1200),
//         keepExpression(bool 默认 false —— 烘焙后是否保留表达式), allProps(bool 默认 false 只烘有表达式的属性)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var props = __P.props || ['Position', 'Scale', 'Rotation', 'Opacity'];
var step = (__P.step !== undefined) ? Math.max(1, Math.round(Number(__P.step))) : 1;
var maxKeys = (__P.maxKeys !== undefined) ? Number(__P.maxKeys) : 1200;
var keep = (__P.keepExpression === true);
var fd = comp.frameDuration;
var out = [];

function __collect(val) {
  if (val instanceof Array) {
    var a = [];
    for (var i = 0; i < val.length; i++) a.push(Number(val[i]));
    return a;
  }
  return Number(val);
}

for (var li = 0; li < layers.length; li++) {
  var L = layers[li];
  var t0 = L.inPoint;
  var t1 = L.outPoint;
  if (!(t1 > t0)) { out.push({ index: L.index, name: L.name, skipped: '出点不大于入点' }); continue; }
  for (var pi = 0; pi < props.length; pi++) {
    var prop = __findProp(L, props[pi]);
    if (!prop) { out.push({ layer: L.name, prop: String(props[pi]), skipped: '属性不存在' }); continue; }
    var hadExpr = false;
    try { hadExpr = !!String(prop.expression); } catch (e0) { hadExpr = false; }
    if (!hadExpr && __P.allProps !== true) { out.push({ layer: L.name, prop: String(props[pi]), skipped: '无表达式' }); continue; }
    // ① 先把每一帧的值采下来（此刻表达式还在生效）
    var samples = [], sampleErr = null;
    var f = 0, guard = 0;
    while (guard < maxKeys) {
      guard++;
      var t = t0 + f * step * fd;
      if (t > t1 + 1e-6) break;
      try { samples.push({ t: Math.round(t * 10000) / 10000, v: __collect(prop.valueAtTime(t, false)) }); }
      catch (es) { sampleErr = String((es && es.message) ? es.message : es); break; }
      f++;
    }
    if (!samples.length) { out.push({ layer: L.name, prop: String(props[pi]), error: sampleErr || '采样为空' }); continue; }
    // ② 再清表达式（否则写进去的关键帧会被表达式覆盖）
    if (!keep) {
      try { prop.expression = ''; } catch (e1) {}
      try { if (prop.canSetExpression) prop.expressionEnabled = false; } catch (e2) {}
    }
    // ③ 逐帧写关键帧
    var keys = 0, kerr = null;
    for (var s = 0; s < samples.length; s++) {
      try { prop.setValueAtTime(samples[s].t, samples[s].v); keys++; }
      catch (ek) { kerr = String((ek && ek.message) ? ek.message : ek); break; }
    }
    var readback = 0;
    try { readback = prop.numKeys; } catch (e3) { readback = -1; }
    var exprLeft = '';
    try { exprLeft = String(prop.expression); } catch (e4) { exprLeft = ''; }
    out.push({
      layer: L.name, prop: String(props[pi]), keys: keys, numKeysReadback: readback,
      step: step, t0: t0, t1: t1, hadExpression: hadExpr,
      expressionLeft: exprLeft.length > 0, sampled: samples.length,
      firstValues: samples.slice(0, Math.min(3, samples.length)),
      error: kerr || sampleErr || null
    });
  }
}
var totalKeys = 0;
for (var i = 0; i < out.length; i++) { if (out[i].keys) totalKeys += out[i].keys; }
return { comp: comp.name, step: step, props: props, bakedProps: out.length, totalKeys: totalKeys, detail: out };
