// fx.lightsweep —— CC Light Sweep 扫光（镜头掠过 / 文字高光扫过 / 金属反光）
// 实测（AE2025）：CC Light Sweep 可 addProperty，属性序为 Center / Direction / Shape / Width /
//                Sweep Intensity / Edge Intensity / Edge Thickness / Light Color / Light Reception。
//                实现方式：Center 打关键帧把光条从画面一侧外扫到另一侧外，强度保持恒定。
// params: comp, layers[] 或 all:true, times:[秒...] 或 start(秒)/end(秒) 连续扫一次,
//         angle(扫光方向角度,默认 0=从左到右), width(光条宽度,默认 60),
//         intensity(扫光强度 0-200,默认 100), edge(边缘强度 0-200,默认 60),
//         thickness(边缘厚度 0-100,默认 10), color([r,g,b] 0-1 默认白),
//         overhang(画面外额外行程比例,默认 0.35)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有目标图层（用 layers 或 all:true 指定）');
var ang = (__P.angle !== undefined) ? Number(__P.angle) : 0;
var width = (__P.width !== undefined) ? Number(__P.width) : 60;
var intensity = (__P.intensity !== undefined) ? Number(__P.intensity) : 100;
var edge = (__P.edge !== undefined) ? Number(__P.edge) : 60;
var thickness = (__P.thickness !== undefined) ? Number(__P.thickness) : 10;
var overhang = (__P.overhang !== undefined) ? Number(__P.overhang) : 0.35;
var col = (__P.color && __P.color.length >= 3) ? [Number(__P.color[0]), Number(__P.color[1]), Number(__P.color[2])] : [1, 1, 1];
var W = comp.width, H = comp.height;

// 窗口：times 数组优先，否则 start/end 单次
var windows = [];
if (__P.times && __P.times.length) {
  for (var wi = 0; wi < __P.times.length; wi++) windows.push(Number(__P.times[wi]));
} else if (__P.start !== undefined && __P.end !== undefined) {
  windows.push(Number(__P.start));
} else {
  throw new Error('需要 times:[t...] 或 start+end');
}
var dur = (__P.duration !== undefined) ? Number(__P.duration) : 0.55;
if (!(dur > 0)) throw new Error('duration 必须 > 0');

// 沿 angle 方向的单位向量
var rad = ang * Math.PI / 180;
var ux = Math.cos(rad), uy = Math.sin(rad);
// 覆盖整幅画面的行程（对角线保证任何角度都能扫出画面）
var span = Math.sqrt(W * W + H * H) / 2 * (1 + overhang);
var cx = W / 2, cy = H / 2;

var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var fx = null;
  try { fx = L.property('ADBE Effect Parade').addProperty('CC Light Sweep'); } catch (eA) { fx = null; }
  if (!fx) { out.push({ index: L.index, name: L.name, error: 'CC Light Sweep 添加失败' }); continue; }
  var applied = [];
  function __ls(idx, val, label) {
    var p = null;
    try { p = fx.property(idx); } catch (e0) { p = null; }
    if (!p) { applied.push(label + '=SKIP'); return; }
    try { p.setValue(val); applied.push(label + '=' + (typeof val === 'object' ? '[' + val.join(',') + ']' : val)); }
    catch (e1) { applied.push(label + '=SKIP(' + e1.message + ')'); }
  }
  __ls(2, ang, 'Direction');
  __ls(4, width, 'Width');
  __ls(5, intensity, 'Sweep Intensity');
  __ls(6, edge, 'Edge Intensity');
  __ls(7, thickness, 'Edge Thickness');
  __ls(8, col, 'Light Color');

  var centerP = null;
  try { centerP = fx.property(1); } catch (eC) { centerP = null; }
  var sweepCount = 0;
  if (centerP) {
    for (var t = 0; t < windows.length; t++) {
      var t0 = windows[t];
      centerP.setValueAtTime(t0, [cx - ux * span, cy - uy * span]);
      centerP.setValueAtTime(t0 + dur, [cx + ux * span, cy + uy * span]);
      sweepCount++;
    }
  }
  out.push({ index: L.index, name: L.name, fxName: fx.name, sweeps: sweepCount, centerKeys: centerP ? centerP.numKeys : 0, angle: ang, duration: dur, applied: applied });
}
return { comp: comp.name, angle: ang, count: out.length, detail: out };
