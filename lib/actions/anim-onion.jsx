// anim.onion —— 洋葱皮残影（onion skin / motion trail）
// 做法：把目标层复制 N 份，每份变换属性用 valueAtTime 往回调 i*offset 秒，并逐份衰减不透明度。
// 为什么不用 Echo 效果：Echo 是像素级残影（糊成一片、不可逐份控速）；这是真图层残影，
//                     每份还能单独改色/描边/位移，做漫画式「抖动残影」和拖尾更准。
// 实测要点：duplicate() 会插到源层上方而不是下面，源层 index 会变（越插越大），
//           所以表达式里一律用图层名引用源层，不用 index —— 用 index 会在第二次复制后指错层。
// params: comp, layers[] 或 all:true, count(份数,默认6), offset(每份时间差秒,默认0.0667≈2帧@30fps),
//         decay(不透明度衰减 0-1,默认0.72), props(默认 ['Position','Scale','Rotation','Opacity']),
//         nameSuffix(默认 ' trail'), mute(bool 默认 false，复制体静音更省渲染可设 true)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var count = Number(__P.count || 6);
if (count < 1) throw new Error('count 至少为 1');
var offset = (__P.offset !== undefined) ? Number(__P.offset) : (2 * comp.frameDuration);
var decay = (__P.decay !== undefined) ? Number(__P.decay) : 0.72;
if (decay < 0) decay = 0;
if (decay > 1) decay = 1;
var props = __P.props || ['Position', 'Scale', 'Rotation', 'Opacity'];
var suffix = (__P.nameSuffix !== undefined) ? String(__P.nameSuffix) : ' trail';
var map = { position: 'position', scale: 'scale', rotation: 'rotation', opacity: 'opacity', anchorpoint: 'anchorPoint', anchor: 'anchorPoint' };
var made = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var srcName = L.name;
  var nameLit = __lit(srcName);
  for (var c = 1; c <= count; c++) {
    var dup = L.duplicate();
    try { dup.name = srcName + suffix + c; } catch (en) {}
    if (__P.mute === true) { try { dup.enabled = false; } catch (ed) {} }
    var off = offset * c;
    var dec = Math.pow(decay, c);
    var applied = [], failed = [];
    for (var p = 0; p < props.length; p++) {
      var key = String(props[p]).toLowerCase().replace(/[\s_\-]/g, '');
      var tr = map[key] || String(props[p]);
      var prop = null;
      try { prop = dup.property('ADBE Transform Group').property(tr); } catch (ep) { prop = null; }
      if (!prop) { failed.push(String(props[p])); continue; }
      var expr;
      if (tr === 'opacity') {
        expr = 'thisComp.layer(' + nameLit + ').transform.opacity.valueAtTime(time - ' + off + ') * ' + dec;
      } else {
        expr = 'thisComp.layer(' + nameLit + ').transform.' + tr + '.valueAtTime(time - ' + off + ')';
      }
      try {
        prop.expression = expr;
        applied.push(String(props[p]));
      } catch (ee) { failed.push(String(props[p]) + ':expr'); }
    }
    made.push({ copy: c, name: dup.name, index: dup.index, offsetSec: off, opacityFactor: dec, applied: applied, failed: failed });
  }
}
return {
  comp: comp.name, countPerSource: count, total: made.length,
  offset: offset, decay: decay, props: props, copies: made
};
