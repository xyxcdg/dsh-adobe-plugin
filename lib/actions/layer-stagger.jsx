// layer.stagger —— 批量错帧（让图层依次延迟出现，做序列动画的基础手法）
// params: comp, layers[] 或 all:true, frames(步长) 或 ms(毫秒), reverse(是否反向), unit('frames'|'ms')
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var unit = __P.unit || 'frames';
var step = (__P.frames !== undefined && __P.frames !== null) ? __P.frames : (__P.ms || 0);
if (unit === 'ms') step = step / 1000; else step = step / comp.frameRate;
if (__P.reverse) step = -step;
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var order = __P.reverse ? (layers.length - 1 - i) : i;
  var t = comp.displayStartTime + order * step;
  var oldIn = L.inPoint, oldOut = L.outPoint, dur = oldOut - oldIn;
  L.startTime = t;
  out.push({ index: L.index, name: L.name, startTime: L.startTime, inPoint: L.inPoint, outPoint: L.outPoint });
}
return { comp: comp.name, count: out.length, unit: unit, step: step, layers: out };
