// layer.trim —— 裁剪图层到指定时间区间（不改源素材，只改 in/out）
// params: comp, layers[] 或 all:true, in(秒), out(秒), mode('trim'|'toWorkArea'|'toComp')
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var mode = __P.mode || 'trim';
var a, b;
if (mode === 'toWorkArea') { a = comp.workAreaStart; b = comp.workAreaStart + comp.workAreaDuration; }
else if (mode === 'toComp') { a = comp.displayStartTime; b = comp.displayStartTime + comp.duration; }
else { a = __P['in']; b = __P.out; }
if (a === undefined || a === null || b === undefined || b === null) throw new Error('layer.trim 需要 in/out 参数，或把 mode 设为 toWorkArea/toComp');
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var oldIn = L.inPoint, oldOut = L.outPoint;
  L.inPoint = a; L.outPoint = b;
  out.push({ index: L.index, name: L.name, from: [oldIn, oldOut], to: [L.inPoint, L.outPoint] });
}
return { comp: comp.name, mode: mode, count: out.length, layers: out };
