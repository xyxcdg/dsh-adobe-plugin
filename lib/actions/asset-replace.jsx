// asset.replace —— 批量替换素材（换镜头/换贴图/换音频，保留所有效果与动画）
// params: comp(可选), targets[{layer, path}] 或 path(配合 layers), importFolder(可选), fixExpression(bool)
var comp = null;
if (__P.comp) comp = __targetComp(__P);
var jobs = [];
if (__P.targets && __P.targets.length) {
  for (var i = 0; i < __P.targets.length; i++) jobs.push({ layerKey: __P.targets[i].layer, path: __P.targets[i].path });
} else {
  if (!__P.path) throw new Error('asset.replace 需要 targets[{layer,path}] 或 path');
  var ls = __pickLayers(comp, __P);
  for (var j = 0; j < ls.length; j++) jobs.push({ layerKey: ls[j].index, path: __P.path });
}
var moved = 0, out = [];
for (var k = 0; k < jobs.length; k++) {
  var f = new File(__fwd(jobs[k].path));
  if (!f.exists) { out.push({ layer: jobs[k].layerKey, path: jobs[k].path, ok: false, error: '文件不存在' }); continue; }
  var io = new ImportOptions(f);
  var footage = app.project.importFile(io);
  if (__P.importFolder) { try { footage.parentFolder = __P.importFolder; } catch (e0) {} }
  var L = null;
  if (comp && typeof jobs[k].layerKey === 'number') { try { L = comp.layer(jobs[k].layerKey); } catch (e1) { L = null; } }
  if (!L) {
    for (var q = 1; q <= app.project.numItems; q++) {
      var it = app.project.item(q);
      if (!(it instanceof CompItem)) continue;
      for (var r = 1; r <= it.numLayers; r++) {
        if (it.layer(r).name === String(jobs[k].layerKey)) { L = it.layer(r); comp = it; break; }
      }
      if (L) break;
    }
  }
  if (!L) { out.push({ layer: jobs[k].layerKey, path: jobs[k].path, ok: false, error: '找不到图层' }); continue; }
  L.replaceSource(footage, __P.fixExpression === true);
  moved++;
  out.push({ layer: L.name, path: jobs[k].path, ok: true, newSource: footage.name, width: footage.width, height: footage.height, duration: footage.duration });
}
return { comp: comp ? comp.name : null, replaced: moved, total: jobs.length, detail: out };
