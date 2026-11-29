// color.grade —— 快速调色（亮度/对比度/饱和度/色调偏移），每个效果独立 try，缺失只记不抛
// params: comp, layers(数组) 或 all(bool), brightness(-100..100默认0), contrast(-100..100默认0),
//         saturation(-100..100默认0), tintColor([r,g,b]0-255 可选), tintAmount(0..100默认40)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有选中任何图层（用 layers 或 all 指定）');
var br = (__P.brightness !== undefined) ? Number(__P.brightness) : 0;
var ct = (__P.contrast !== undefined) ? Number(__P.contrast) : 0;
var sa = (__P.saturation !== undefined) ? Number(__P.saturation) : 0;
var done = [];

for (var li = 0; li < layers.length; li++) {
  var L = layers[li];
  var parade = L.property("ADBE Effect Parade");
  var applied = [];

  if (br !== 0 || ct !== 0) {
    try {
      var bc = parade.addProperty("ADBE Brightness & Contrast");
      try { bc.property(1).setValue(br); } catch (e1) {}
      try { bc.property(2).setValue(ct); } catch (e2) {}
      applied.push('brightnessContrast');
    } catch (e0) { applied.push('brightnessContrast:fail'); }
  }

  // 饱和度用 ADBE Vibrance 的「饱和度」(属性 2)，默认 0、范围 -100..100。
  // 为什么不用 ADBE HUE SATURATION 的「主饱和度」：实测(2026-11-29)主饱和度(property 4)内存里能写，
  //   但 save 后重开工程回读=0（不落盘），而 ADBE Vibrance 的饱和度(property 2) 存/重开都保持原值。
  //   AE 生产链是 build(aep 存盘) → aerender(另进程开档渲染)，不落盘=渲染时调色丢失，故必须用 Vibrance。
  // 属性序：1 自然饱和度 / 2 饱和度 / 3 合成选项
  if (sa !== 0) {
    try {
      var vb = parade.addProperty("ADBE Vibrance");
      var hit = false;
      try { vb.property(2).setValue(sa); hit = true; } catch (v1) {
        try { vb.property("ADBE Vibrance-0002").setValue(sa); hit = true; } catch (v2) {}
      }
      applied.push('saturation' + (hit ? '' : ':failProp'));
    } catch (e3) { applied.push('saturation:failEffect'); }
  }

  // ADBE Tint 属性序：1 将黑色映射到 / 2 将白色映射到 / 3 着色数量
  if (__P.tintColor && __P.tintColor.length >= 3) {
    var tc = __P.tintColor;
    var amt = Number(__P.tintAmount !== undefined ? __P.tintAmount : 40);
    var rgb = [tc[0] / 255, tc[1] / 255, tc[2] / 255];
    try {
      var tn = parade.addProperty("ADBE Tint");
      var hitC = false, hitA = false;
      try { tn.property(2).setValue(rgb); hitC = true; } catch (t1) {
        try { tn.property("ADBE Tint-0002").setValue(rgb); hitC = true; } catch (t1b) {}
      }
      try { tn.property(3).setValue(amt); hitA = true; } catch (t2) {
        try { tn.property("ADBE Tint-0003").setValue(amt); hitA = true; } catch (t2b) {}
      }
      applied.push('tint' + (hitC ? '' : ':failColor') + (hitA ? '' : ':failAmount'));
    } catch (e4) { applied.push('tint:fail'); }
  }

  done.push({ index: L.index, name: L.name, applied: applied, effectCount: parade.numProperties });
}
return { comp: comp.name, brightness: br, contrast: ct, saturation: sa, count: done.length, detail: done };
