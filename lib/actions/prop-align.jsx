// prop.align —— 关键帧对齐：把关键帧吸附到帧网格 / 秒网格 / 另一图层的关键帧
// params: comp, layers[] 或 all:true, props[], grid('frame'|'second'|自定义秒数), mode('round'|'floor'|'ceil'), offset(秒)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var names = __P.props || ['Position', 'Scale', 'Opacity'];
var grid = __P.grid;
if (grid === 'frame') grid = comp.frameDuration;
else if (grid === 'second' || grid === undefined || grid === null) grid = 1;
else grid = Number(grid);
if (!(grid > 0)) throw new Error('prop.align 的 grid 必须是 "frame"/"second" 或正数秒');
var mode = __P.mode || 'round';
var offset = __P.offset || 0;
var moved = 0, keys = 0, out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var rec = { index: L.index, name: L.name, props: [] };
  for (var p = 0; p < names.length; p++) {
    var prop = __findProp(L, names[p]);
    if (!prop || !prop.numKeys) continue;
    var n = prop.numKeys, shifts = [];
    for (var k = n; k >= 1; k--) {
      var t = prop.keyTime(k);
      var rel = t - offset;
      var q = rel / grid;
      var target;
      if (mode === 'floor') target = Math.floor(q) * grid;
      else if (mode === 'ceil') target = Math.ceil(q) * grid;
      else target = Math.round(q) * grid;
      target += offset;
      if (Math.abs(target - t) > 1e-7) {
        // 先检查目标位置是否已有关键帧（AE 不允许同属性两个同刻关键帧）
        var occupied = false;
        for (var k2 = 1; k2 <= n; k2++) { if (k2 !== k && Math.abs(prop.keyTime(k2) - target) < 1e-7) { occupied = true; break; } }
        if (!occupied) { prop.setKeyTime(k, target); shifts.push({ key: k, from: t, to: target }); moved++; }
      }
      keys++;
    }
    if (shifts.length) rec.props.push({ prop: names[p], shifts: shifts });
  }
  out.push(rec);
}
return { comp: comp.name, grid: grid, mode: mode, keysSeen: keys, keysMoved: moved, detail: out };
