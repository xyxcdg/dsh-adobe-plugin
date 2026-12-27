// fx.particles —— CC Particle World 氛围粒子（星尘 / 花瓣 / 光点 / 雨丝）
// 实测（AE2025）：CC Particle World 可 addProperty；属性树是分组的（Producer / Physics / Particle / Camera），
//                中文界面下属性名仍是英文，但同层有 "Position" 与 "Grid Position" 这类同名干扰，
//                因此用「按层递归 + 精确名优先」查找，并把每个属性实际写入结果回传，便于回读核对。
// params: comp, layers[] 或 all:true, 或 solid:true 新建纯色层承载粒子（推荐）
//         birthRate(默认 2), longevity(秒, 默认 1.8), producer([x,y] 默认画面中心),
//         velocity(默认 0.6), gravity(默认 0.05), particleRadius(默认 0.06),
//         birthColor([r,g,b] 0-1), deathColor([r,g,b] 0-1), seed(默认 1),
//         blend('add'|'screen'|'none' 默认 add), name(默认 'PARTICLES')
var comp = __targetComp(__P);
var birthRate = (__P.birthRate !== undefined) ? Number(__P.birthRate) : 2;
var longevity = (__P.longevity !== undefined) ? Number(__P.longevity) : 1.8;
var velocity = (__P.velocity !== undefined) ? Number(__P.velocity) : 0.6;
var gravity = (__P.gravity !== undefined) ? Number(__P.gravity) : 0.05;
var pRadius = (__P.particleRadius !== undefined) ? Number(__P.particleRadius) : 0.06;
var seed = (__P.seed !== undefined) ? Number(__P.seed) : 1;
var blend = __P.blend ? String(__P.blend).toLowerCase() : 'add';
var nm = __P.name ? String(__P.name) : 'PARTICLES';

// 在效果属性树里递归找：先按精确名（大小写不敏感）匹配当前层，再下沉到子组
function __fxFind(root, names, depth) {
  if (depth > 5) return null;
  var i, k, p, g, r;
  for (i = 1; i <= root.numProperties; i++) {
    p = root.property(i);
    if (!p) continue;
    var pn = ''; try { pn = String(p.name).toLowerCase(); } catch (e0) { pn = ''; }
    for (k = 0; k < names.length; k++) {
      if (pn === names[k].toLowerCase()) return p;
    }
  }
  for (i = 1; i <= root.numProperties; i++) {
    g = root.property(i);
    if (!g) continue;
    var cnt = 0; try { cnt = g.numProperties; } catch (e1) { cnt = 0; }
    if (cnt > 0) { r = __fxFind(g, names, depth + 1); if (r) return r; }
  }
  return null;
}

var targets = [];
if (__P.solid) {
  var sl = comp.layers.addSolid([0, 0, 0], nm, comp.width, comp.height, comp.pixelAspect, comp.duration);
  targets.push(sl);
} else {
  targets = __pickLayers(comp, __P);
}
if (!targets.length) throw new Error('没有目标图层（用 layers / all:true / solid:true 指定）');

var done = [];
for (var i = 0; i < targets.length; i++) {
  var L = targets[i];
  var fx = null;
  try { fx = L.property('ADBE Effect Parade').addProperty('CC Particle World'); } catch (eAdd) { fx = null; }
  if (!fx) { done.push({ index: L.index, name: L.name, error: 'CC Particle World 添加失败' }); continue; }

  var applied = [];
  function __set(names, val, label) {
    var p = __fxFind(fx, names, 0);
    if (!p) { applied.push(label + '=SKIP(未找到)'); return false; }
    try { p.setValue(val); applied.push(label + '=' + val); return true; }
    catch (eS) { applied.push(label + '=SKIP(' + eS.message + ')'); return false; }
  }

  __set(['Birth Rate'], birthRate, 'Birth Rate');
  __set(['Longevity'], longevity, 'Longevity');
  __set(['Velocity'], velocity, 'Velocity');
  __set(['Gravity'], gravity, 'Gravity');
  __set(['Radius'], pRadius, 'Radius');
  __set(['Random Seed', 'Seed'], seed, 'Seed');
  var prod = (__P.producer && __P.producer.length >= 2) ? [Number(__P.producer[0]), Number(__P.producer[1])] : [comp.width / 2, comp.height / 2];
  __set(['Position'], prod, 'Producer Position');
  if (__P.birthColor && __P.birthColor.length >= 3) __set(['Birth Color'], [Number(__P.birthColor[0]), Number(__P.birthColor[1]), Number(__P.birthColor[2])], 'Birth Color');
  if (__P.deathColor && __P.deathColor.length >= 3) __set(['Death Color'], [Number(__P.deathColor[0]), Number(__P.deathColor[1]), Number(__P.deathColor[2])], 'Death Color');

  if (blend === 'add') { try { L.blendMode = BlendingMode.ADD; } catch (eB1) {} }
  else if (blend === 'screen') { try { L.blendMode = BlendingMode.SCREEN; } catch (eB2) {} }

  var fxProps = 0;
  try { fxProps = fx.numProperties; } catch (eN) { fxProps = 0; }
  done.push({ index: L.index, name: L.name, fxName: fx.name, propCount: fxProps, applied: applied });
}
return { comp: comp.name, count: done.length, birthRate: birthRate, longevity: longevity, detail: done };
