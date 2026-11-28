// layer.offset —— 按顺序排布图层（序列式时间线：每个图层从上一个结尾开始）
// params: comp, layers[] 或 all:true, gap(秒，可负), useOwnDuration(bool, 默认 true), startAt(秒)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var gap = (__P.gap === undefined || __P.gap === null) ? 0 : __P.gap;
var cursor = (__P.startAt === undefined || __P.startAt === null) ? comp.displayStartTime : __P.startAt;
var useOwn = (__P.useOwnDuration === false) ? false : true;
var fixed = __P.duration || 0;
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var d = useOwn ? (L.outPoint - L.inPoint) : fixed;
  if (d <= 0) d = comp.frameDuration;
  L.startTime = cursor;
  out.push({ index: L.index, name: L.name, start: L.startTime, end: L.outPoint });
  cursor += d + gap;
}
return { comp: comp.name, count: out.length, totalEnd: cursor, layers: out };
