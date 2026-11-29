// null.control —— 空对象控制器（可把指定层父子绑定到它，用于统一控制）
// params: comp, layers[] 或 all:true（要绑到控制器的层，可选）, name, position:[x,y], threeD(bool)
var comp = __targetComp(__P);
var nullL = comp.layers.addNull();
try { nullL.name = __P.name || 'Controller'; } catch (en) {}
if (__P.threeD) { try { nullL.threeDLayer = true; } catch (e3) {} }
var pos = __P.position || [comp.width / 2, comp.height / 2];
try { nullL.property("ADBE Transform Group").property("ADBE Position").setValue([Number(pos[0]), Number(pos[1])]); } catch (ep) {}
var parented = [];
try {
  var layers = __pickLayers(comp, __P);
  for (var i = 0; i < layers.length; i++) {
    var L = layers[i];
    if (L.index === nullL.index) continue;
    try { L.parent = nullL; parented.push({ index: L.index, name: L.name }); } catch (epp) {}
  }
} catch (e) { /* 没给 layers/all：只建控制器，不绑定 */ }
return { comp: comp.name, index: nullL.index, name: nullL.name, position: [Number(pos[0]), Number(pos[1])], parentedCount: parented.length, parented: parented };
