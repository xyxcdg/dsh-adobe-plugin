// fx.glow —— 外发光 / 泛光（真实可渲染）
// params: comp, layers(数组) 或 all(bool), threshold(0-100,默认60,只有亮度高于它的部分发光),
//         radius(模糊半径px,默认25), intensity(强度0-3,默认1.2), glowColor([r,g,b] 0-1,可选),
//         blend("add"|"screen",默认"add")
//
// AE 2025 已移除旧版 Glow 效果（ADBE Glow / ADBE Glow2 全部 addProperty 失败），这里用
// 「复制图层 → 预合成(尺寸=comp) → 阈值 → 高斯模糊 → 相加/滤色混合」重建泛光。
// 关键点：必须先把副本**预合成到与 comp 同尺寸**，模糊才有完整空间向外扩散；直接在形状/文字
// 图层副本上做模糊会被「图层边界=自身外框」裁成一个方块（此前缺陷根因）。预合成失败时退回
// 直接在副本上做（对尺寸本来就等于 comp 的素材层依然成立）。
// 返回里每个图层都带 method 与 effects 名，便于回读验证发光确实加上了。
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有选中任何图层（用 layers 或 all 指定）');
var threshold = (__P.threshold !== undefined) ? Number(__P.threshold) : 60;
var radius = (__P.radius !== undefined) ? Number(__P.radius) : 25;
var intensity = (__P.intensity !== undefined) ? Number(__P.intensity) : 1.2;
var glowColor = __P.glowColor ? __P.glowColor : null;
var blend = __P.blend ? String(__P.blend).toLowerCase() : 'add';

var glowOpacity = Math.max(5, Math.min(100, Math.round(intensity * 50)));
var thrLevel = Math.round(Math.max(0, Math.min(100, threshold)) / 100 * 255);

function __addFx(L, matchName) {
  var parade = L.property("ADBE Effect Parade");
  if (!parade) return null;
  try { return parade.addProperty(matchName); } catch (e) { return null; }
}

var done = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var info = { index: L.index, name: L.name, glow: false };
  var dup = null;
  try { dup = L.duplicate(); } catch (eDup) { dup = null; }
  if (!dup) { info.error = 'duplicate 失败'; done.push(info); continue; }

  var glowLayerName = L.name + "_Glow";
  try { dup.name = glowLayerName; } catch (eN) {}
  try { dup.moveBefore(L); } catch (eM) {}

  // 清掉副本继承来的效果，只保留发光链，避免把原图层调色重复叠加
  try {
    var parade0 = dup.property("ADBE Effect Parade");
    while (parade0 && parade0.numProperties > 0) parade0.property(1).remove();
  } catch (eC) {}

  // 预合成到 comp 尺寸：让模糊有完整空间向外扩散（解决形状/文字层被自身边界裁成方块）
  var target = dup;
  var method = 'dup+blur';
  var precompOk = false;
  try {
    var dupIdx = dup.index;
    var nc = comp.layers.precompose([dupIdx], glowLayerName + '_pc', true);
    var found = null;
    for (var li = 1; li <= comp.numLayers; li++) {
      var lay = comp.layer(li);
      try { if (lay.source === nc) { found = lay; break; } } catch (eS) {}
    }
    if (found) {
      target = found;
      try { target.name = glowLayerName; } catch (eRn) {}
      precompOk = true;
      method = 'precomp+threshold+blur';
    }
  } catch (ePre) { precompOk = false; }
  if (!precompOk) {
    // 退回：直接在副本上做（对 comp 尺寸素材层有效）
    try {
      var parade1 = target.property("ADBE Effect Parade");
      while (parade1 && parade1.numProperties > 0) parade1.property(1).remove();
    } catch (eC2) {}
    method = 'dup+threshold+blur(no-precomp)';
  }

  // 混合模式：相加最亮，滤色更柔
  try { target.blendMode = (blend === 'screen') ? BlendingMode.SCREEN : BlendingMode.ADD; } catch (eB) {}

  // 1) 阈值：压掉暗部，只让亮部发光
  var fxThr = __addFx(target, "ADBE Threshold");
  if (fxThr) { try { fxThr.property(1).setValue(thrLevel); } catch (e1) {} }
  // 2) 高斯模糊：半径即泛光扩散范围
  var fxBlur = __addFx(target, "ADBE Gaussian Blur 2");
  if (!fxBlur) fxBlur = __addFx(target, "ADBE Gaussian Blur");
  if (fxBlur) {
    try { fxBlur.property(1).setValue(Math.max(0, radius)); } catch (e2) {}
    try { if (fxBlur.property(2)) fxBlur.property(2).setValue(false); } catch (e2b) {}
  }
  // 3) 可选染色：用「彩色纯色层 + 模糊层的 Alpha 作为轨道遮罩」重建彩色泛光。
  //    —— Tint 染不上（模糊后 halo RGB 恒白/预乘清零）；ADBE Fill 是「蒙版填充」效果，无蒙版时
  //       整层不生效（实测加了也一样是灰）。正解：把模糊层(带平滑 alpha 的灰 halo)当遮罩，去
  //       切一块同尺寸的彩色纯色层，取的就是模糊层平滑的 alpha 衰减，颜色由纯色层决定。
  if (glowColor) {
    try {
      var gc = [Number(glowColor[0]), Number(glowColor[1]), Number(glowColor[2])];
      var solid = comp.layers.addSolid(gc, glowLayerName + '_tint', comp.width, comp.height, comp.pixelAspect, comp.duration);
      try { solid.moveAfter(target); } catch (eMa) {}
      // 轨道遮罩：直接位于 solid 上方的是 target（模糊层），设 Alpha 遮罩把它的平滑 alpha 借给纯色层
      try { solid.trackMatteType = 5013; } catch (eTm) {}
      try { target.enabled = false; } catch (eTe) {} // 遮罩层不参与渲染
      try { solid.blendMode = (blend === 'screen') ? BlendingMode.SCREEN : BlendingMode.ADD; } catch (eSb) {}
      try { solid.property("ADBE Transform Group").property("ADBE Opacity").setValue(glowOpacity); } catch (eSo) {}
      info.tintLayer = solid.name;
    } catch (eTint) { info.warn = '彩色泛光(遮罩染色)构建失败: ' + String(eTint); }
  }
  // 4) 不透明度 = 强度（无 glowColor 时对灰 halo 直接控制）
  if (!glowColor) {
    try { target.property("ADBE Transform Group").property("ADBE Opacity").setValue(glowOpacity); } catch (eO) {}
  }

  var fxNames = [];
  try {
    var pd = target.property("ADBE Effect Parade");
    for (var k = 1; k <= pd.numProperties; k++) fxNames.push(pd.property(k).name);
  } catch (eF) {}

  info.glow = !!(fxThr && fxBlur);
  info.method = method + '+' + (blend === 'screen' ? 'screen' : 'add');
  info.glowLayer = glowLayerName;
  info.precomp = precompOk;
  info.opacity = glowOpacity;
  info.effects = fxNames;
  if (!fxThr) info.warn = '阈值效果未添加';
  if (!fxBlur) info.warn = '高斯模糊效果未添加';
  done.push(info);
}
var okCount = 0;
for (var j = 0; j < done.length; j++) if (done[j].glow) okCount++;
return { comp: comp.name, count: done.length, glowCount: okCount, threshold: threshold, radius: radius, intensity: intensity, detail: done };
