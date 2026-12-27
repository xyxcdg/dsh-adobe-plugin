// asset.sequence —— 图片序列导入（逐帧动画 / 定格动画）：序列识别 + conformFrameRate 改帧率 + 适配画面 + 可选循环与降帧
// 实测（AE2025，2026-12-27）：
//   ImportOptions.sequence=true 能把 h_00001..h_00008 识别成一个素材项；
//   mainSource.conformFrameRate=12 生效（item.frameRate 变 12，duration 由 帧数/原帧率 变 帧数/12）。
//   定格感来自「低 conform 帧率」+（可选）Posterize Time 降帧；不是靠 position HOLD 造出来的。
// params: comp
//         path(首帧绝对路径) 或 dir + prefix + ext（目录里按数字最小取首帧）
//         frameRate(conform 帧率，默认 12), posterize(可选 Posterize Time 帧率), scale('fit'|数值百分比 默认 fit)
//         position([x,y] 默认画面中心), loop(重复次数≥1 默认 1), gap(循环之间间隔秒), startAt(首层开始秒), name(图层名)
var comp = __targetComp(__P);

var firstFile = null;
if (__P.path) {
  var f0 = new File(__fwd(String(__P.path)));
  if (!f0.exists) throw new Error('首帧不存在: ' + f0.fsName);
  firstFile = f0;
} else if (__P.dir) {
  var d = new Folder(__fwd(String(__P.dir)));
  if (!d.exists) throw new Error('序列目录不存在: ' + d.fsName);
  var pre = __P.prefix ? String(__P.prefix) : '';
  var ext = __P.ext ? String(__P.ext).toLowerCase() : 'png';
  var files = d.getFiles(function (fl) {
    var nm = String(fl.name).toLowerCase();
    return nm.indexOf(ext) >= 0 && String(fl.name).indexOf(pre) === 0;
  });
  var best = null, bestN = null;
  for (var i = 0; i < files.length; i++) {
    var nm = String(files[i].name);
    var body = nm.substring(pre.length);
    var dot = body.lastIndexOf('.');
    if (dot > 0) body = body.substring(0, dot);
    var n = parseInt(body, 10);
    if (isNaN(n)) continue;
    if (bestN === null || n < bestN) { bestN = n; best = files[i]; }
  }
  if (!best) throw new Error('目录里找不到匹配 "' + pre + '" 的序列帧: ' + d.fsName);
  firstFile = best;
} else {
  throw new Error('asset.sequence 需要 path(首帧) 或 dir + prefix');
}

var io = new ImportOptions(firstFile);
io.sequence = true;
var item = app.project.importFile(io);
if (!item) throw new Error('序列导入失败: ' + firstFile.fsName);

var fps = (__P.frameRate !== undefined && __P.frameRate !== null) ? Number(__P.frameRate) : 12;
if (fps > 0) {
  try { item.mainSource.conformFrameRate = fps; } catch (eC) {}
}
if (__P.name) { try { item.name = String(__P.name); } catch (eN) {} }

var loop = (__P.loop === undefined || __P.loop === null) ? 1 : Math.max(1, parseInt(__P.loop, 10));
var gap = __P.gap ? Number(__P.gap) : 0;
var startAt = (__P.startAt !== undefined && __P.startAt !== null) ? Number(__P.startAt) : 0;
var md = __P.scale;
var pos = (__P.position && __P.position.length >= 2) ? [Number(__P.position[0]), Number(__P.position[1])] : [comp.width / 2, comp.height / 2];

var made = [];
for (var k = 0; k < loop; k++) {
  var L = comp.layers.add(item);
  if (__P.name) L.name = (loop > 1) ? (String(__P.name) + '_' + (k + 1)) : String(__P.name);
  var sc = 100;
  if (md === undefined || md === null || md === 'fit') {
    var sw = L.source.width, sh = L.source.height;
    sc = Math.min(comp.width / sw, comp.height / sh) * 100;
  } else {
    sc = Number(md);
  }
  var tg = L.property('ADBE Transform Group');
  tg.property('ADBE Scale').setValue([sc, sc]);
  tg.property('ADBE Position').setValue(pos);
  if (k > 0) L.startTime = made[k - 1].start + (made[k - 1].outPoint - made[k - 1].inPoint) + gap;
  else if (startAt) L.startTime = startAt;
  if (__P.posterize) {
    try {
      var pt = L.property('ADBE Effect Parade').addProperty('ADBE Posterize Time');
      pt.property(1).setValue(Number(__P.posterize));
    } catch (eP) {}
  }
  made.push({ index: L.index, name: L.name, start: L.startTime, inPoint: L.inPoint, outPoint: L.outPoint, scale: Math.round(sc * 100) / 100 });
}

var frames = 0;
try { frames = Math.round(item.duration * item.frameRate); } catch (eF) {}
return {
  comp: comp.name,
  source: { name: item.name, frameRate: item.frameRate, duration: item.duration, frames: frames, firstFrame: firstFile.name },
  count: made.length,
  layers: made,
  note: '定格/逐帧：低 conform 帧率 + 可选 Posterize Time；单张合并图无法做部件级木偶，需分层（见 rig.cutout）'
};
