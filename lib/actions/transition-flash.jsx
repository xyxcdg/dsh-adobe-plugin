// transition.flash —— 白闪/色闪转场（爆点、切镜的「一记闪光」）
// 做法：建一层铺满画面的纯色 solid，在每个时间点做 0 → peak → 0 的透明度脉冲
// params: comp, times:[t...], color:[r,g,b](0-255,默认白), peak:0-100(默认100),
//         rampUp:秒(默认0.05), rampDown:秒(默认0.10), name(默认'FLASH')
var comp = __targetComp(__P);
if (!__P.times || !__P.times.length) throw new Error('times 为空（需要闪光时间点数组）');
var c = (__P.color && __P.color.length >= 3) ? __P.color : [255, 255, 255];
var col = [Number(c[0]) / 255, Number(c[1]) / 255, Number(c[2]) / 255];
var peak = (__P.peak !== undefined) ? Number(__P.peak) : 100;
var ru = (__P.rampUp !== undefined) ? Number(__P.rampUp) : 0.05;
var rd = (__P.rampDown !== undefined) ? Number(__P.rampDown) : 0.10;
var nm = __P.name ? String(__P.name) : 'FLASH';

var solid = comp.layers.addSolid(col, nm, comp.width, comp.height, 1, comp.duration);
var op = solid.property("ADBE Transform Group").property("ADBE Opacity");
var keys = 0;
for (var i = 0; i < __P.times.length; i++) {
  var t = Number(__P.times[i]);
  op.setValueAtTime(Math.max(0, t - ru), 0);
  op.setValueAtTime(t, peak);
  op.setValueAtTime(t + rd, 0);
  keys += 3;
}
return { comp: comp.name, layer: solid.name, index: solid.index, color: [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])], peak: peak, timeCount: __P.times.length, keyCount: op.numKeys };
