// fx.zoomblur —— CC Radial Fast Blur 放射模糊（爆点冲击 / 冲刺加速 / 回忆拉远）
// 实测（AE2025）：CC Radial Fast Blur 可 addProperty，属性序 Center(1) / Amount(2) / Zoom(3)；
//                Amount 是放射强度 0-100，Zoom 决定中心是「收」还是「放」，做脉冲式关键帧最有效。
// params: comp, layers[] 或 all:true, times:[秒...], peak(峰值强度 0-100 默认 90),
//         rampUp(秒,默认 0.10), rampDown(秒,默认 0.26), zoom(默认 100), center([x,y] 默认画面中心),
//         hold(是否在 times 之间保持峰值,默认 false)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有目标图层（用 layers 或 all:true 指定）');
if (!__P.times || !__P.times.length) throw new Error('需要 times:[t...]');
var peak = (__P.peak !== undefined) ? Number(__P.peak) : 90;
var ru = (__P.rampUp !== undefined) ? Number(__P.rampUp) : 0.10;
var rd = (__P.rampDown !== undefined) ? Number(__P.rampDown) : 0.26;
var zoom = (__P.zoom !== undefined) ? Number(__P.zoom) : 100;
var center = (__P.center && __P.center.length >= 2) ? [Number(__P.center[0]), Number(__P.center[1])] : [comp.width / 2, comp.height / 2];

var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var fx = null;
  try { fx = L.property('ADBE Effect Parade').addProperty('CC Radial Fast Blur'); } catch (eA) { fx = null; }
  if (!fx) { out.push({ index: L.index, name: L.name, error: 'CC Radial Fast Blur 添加失败' }); continue; }
  var ctrP = null, amtP = null, zoomP = null;
  try { ctrP = fx.property(1); } catch (e0) { ctrP = null; }
  try { amtP = fx.property(2); } catch (e1) { amtP = null; }
  try { zoomP = fx.property(3); } catch (e2) { zoomP = null; }
  if (ctrP) { try { ctrP.setValue(center); } catch (e3) {} }
  if (zoomP) { try { zoomP.setValue(zoom); } catch (e4) {} }
  var keys = 0;
  if (amtP) {
    for (var t = 0; t < __P.times.length; t++) {
      var tt = Number(__P.times[t]);
      amtP.setValueAtTime(Math.max(0, tt - ru), 0);
      amtP.setValueAtTime(tt, peak);
      amtP.setValueAtTime(tt + rd, 0);
      keys += 3;
    }
  }
  out.push({ index: L.index, name: L.name, fxName: fx.name, pulses: __P.times.length, amountKeys: amtP ? amtP.numKeys : 0, peak: peak, zoom: zoom, center: center });
}
return { comp: comp.name, count: out.length, peak: peak, detail: out };
