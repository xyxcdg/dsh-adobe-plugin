// layer.precomp —— 把选中图层预合成（AE 核心手法：分组、隔离、复用）
// params: comp, layers[] 或 all:true, name(新合成名), moveAllAttributes(bool 默认 false), openInViewer(bool 默认 false)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('layer.precomp 没有可预合成的图层');
var idx = [];
for (var i = 0; i < layers.length; i++) idx.push(layers[i].index);
// AE 的 precompose 要按 index 从大到小传入更稳
idx.sort(function (a, b) { return b - a; });
var newComp = comp.layers.precompose(
  idx,
  __P.name || (comp.name + '_precomp'),
  (__P.moveAllAttributes === true)
);
return {
  comp: comp.name,
  precomp: { id: newComp.id, name: newComp.name, width: newComp.width, height: newComp.height, duration: newComp.duration, layers: newComp.numLayers },
  layerCount: idx.length,
  moveAllAttributes: __P.moveAllAttributes === true
};
