// audio.keys —— 音频层振幅转关键帧（借助 AE「Convert Audio to Keyframes」）
// params: comp, layers[] 或 all:true（音频层）, name(生成的振幅层名前缀),
//         targetLayers[]（可选：把振幅表达式 link 到这些层的属性）, targetProp(默认 Opacity), scale(振幅倍率)
// 注意：Convert Audio to Keyframes 是菜单命令，必须在有 UI 的 AE 会话可用（-noui 下 findMenuCommandId 可能返回 0）。
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var namePfx = __P.name || 'Audio Amp';
var scale = (__P.scale !== undefined) ? Number(__P.scale) : 100;
var targetProp = __P.targetProp || 'Opacity';
var id = app.findMenuCommandId("Convert Audio to Keyframes");
if (!id) throw new Error('当前 AE 会话不支持 Convert Audio to Keyframes（-noui 无菜单命令）；请在带 UI 的 AE 中执行本动作');
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  for (var j = 1; j <= comp.layers.length; j++) { try { comp.layers[j].selected = false; } catch (es) {} }
  try { L.selected = true; } catch (esel) {}
  var before = comp.numLayers;
  app.executeCommand(id);
  // 新生成的层通常名 'Audio Amplitude'
  var ampLayer = null;
  for (var k = 1; k <= comp.layers.length; k++) {
    var cand = comp.layers[k];
    var nm = ''; try { nm = cand.name; } catch (ecn) {}
    if (nm.indexOf('Audio Amplitude') === 0 && cand.index !== L.index) { ampLayer = cand; break; }
  }
  if (!ampLayer) { out.push({ index: L.index, name: L.name, error: '未生成振幅层' }); continue; }
  try { ampLayer.name = namePfx + ' ' + (i + 1); } catch (er) {}
  var ref = 'thisComp.layer("' + ampLayer.name + '").effect("Both Channels")(1)';
  out.push({ source: L.name, ampLayer: ampLayer.name, ampIndex: ampLayer.index, expr: ref });
}
// 可选：link 到目标层属性
var linked = [];
if (__P.targetLayers && __P.targetLayers.length && out.length && out[0].expr) {
  var tl = __P.targetLayers;
  for (var t = 0; t < tl.length; t++) {
    var TL; try { TL = comp.layer(tl[t]); } catch (eg) { TL = null; }
    if (!TL) { try { TL = comp.layer(Number(tl[t])); } catch (eg2) { TL = null; } }
    if (!TL) { linked.push({ target: tl[t], error: '找不到层' }); continue; }
    var prop = null; try { prop = __findProp(TL, targetProp); } catch (efp) { prop = null; }
    if (!prop) { linked.push({ target: tl[t], error: '找不到属性 ' + targetProp }); continue; }
    prop.expression = 'var a=' + out[0].expr + '; a*' + (scale / 100);
    prop.expressionEnabled = true;
    linked.push({ target: TL.name, prop: targetProp, ok: true });
  }
}
return { comp: comp.name, count: out.length, amps: out, linked: linked };
