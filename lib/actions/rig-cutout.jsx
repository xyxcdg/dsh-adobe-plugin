// rig.cutout —— 纸偶 / 剪纸 cut-out 木偶装配：已有部件图层 → 关节 null（父级链）+ 姿态关键帧（可 HOLD 定格）
// 与 rig.joints 的分工：rig.joints 从零造关节；rig.cutout 面向「已有部件图层」的整机装配。
// 实测（AE2025，2026-12-27）：直接 part.parent = joint 会把图层位置变成相对值造成跳位，
//   必须用 setParentWithJump 让 AE 自己补偿；回读 position 拿到的是补偿后的相对值，属正常。
// 前提：部件必须是分开的图层/分开的素材（单张合并图做不出部件级木偶）。
// params: comp, namePrefix(默认 'J_'), hold(bool 默认 true = 关节关键帧 HOLD),
//         parts:[{layer(图层名/index), name?(关节名), x, y(关节画面坐标), parent?(父关节名),
//                 rotations:[{t,deg}], positions:[{t,x,y}], inPoint?, outPoint?}]
var comp = __targetComp(__P);
if (!__P.parts || !__P.parts.length) throw new Error('rig.cutout 需要 parts:[{layer,x,y,parent?,rotations?}]');
var prefix = (__P.namePrefix !== undefined && __P.namePrefix !== null) ? String(__P.namePrefix) : 'J_';
var holdAll = (__P.hold === false) ? false : true;

function __pickOne(c, key) {
  var i;
  if (typeof key === 'number' || /^\d+$/.test(String(key))) {
    var id = parseInt(String(key), 10);
    for (i = 1; i <= c.numLayers; i++) { if (c.layer(i).index === id) return c.layer(i); }
  }
  for (i = 1; i <= c.numLayers; i++) { if (c.layer(i).name === String(key)) return c.layer(i); }
  return null;
}

var byJoint = {}, rows = [], i, k;

// 第一遍：建关节 + 部件保位绑定
for (i = 0; i < __P.parts.length; i++) {
  var pd = __P.parts[i];
  var src = __pickOne(comp, pd.layer);
  if (!src) throw new Error('部件图层不存在: ' + pd.layer);
  var jn = pd.name ? String(pd.name) : String(src.name);
  var nul = comp.layers.addNull(comp.frameDuration);
  nul.name = prefix + jn;
  var jx = (pd.x !== undefined) ? Number(pd.x) : comp.width / 2;
  var jy = (pd.y !== undefined) ? Number(pd.y) : comp.height / 2;
  nul.property('ADBE Transform Group').property('ADBE Position').setValue([jx, jy]);
  src.setParentWithJump(nul);
  byJoint[jn] = nul;
  rows.push({ part: src, joint: nul, jointName: jn, def: pd, jx: jx, jy: jy });
}

// 第二遍：关节层级 + 姿态关键帧
var out = [];
for (k = 0; k < rows.length; k++) {
  var r = rows[k];
  var pd2 = r.def;
  if (pd2.parent !== undefined && pd2.parent !== null && pd2.parent !== '') {
    var par = byJoint[String(pd2.parent)];
    if (!par) throw new Error('关节 ' + r.jointName + ' 的 parent "' + pd2.parent + '" 不存在（父关节需先定义）');
    r.joint.setParentWithJump(par);
  }
  if (pd2.inPoint !== undefined) { try { r.joint.inPoint = Number(pd2.inPoint); } catch (e1) {} }
  if (pd2.outPoint !== undefined) { try { r.joint.outPoint = Number(pd2.outPoint); } catch (e2) {} }
  var rot = r.joint.property('ADBE Transform Group').property('ADBE Rotate Z');
  if (pd2.rotations && pd2.rotations.length) {
    for (var a = 0; a < pd2.rotations.length; a++) {
      rot.setValueAtTime(Number(pd2.rotations[a].t), Number(pd2.rotations[a].deg));
    }
  }
  var pos = r.joint.property('ADBE Transform Group').property('ADBE Position');
  if (pd2.positions && pd2.positions.length) {
    for (var b = 0; b < pd2.positions.length; b++) {
      pos.setValueAtTime(Number(pd2.positions[b].t), [Number(pd2.positions[b].x), Number(pd2.positions[b].y)]);
    }
  }
  if (holdAll) {
    if (rot.numKeys) { for (var h1 = 1; h1 <= rot.numKeys; h1++) rot.setInterpolationTypeAtKey(h1, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD); }
    if (pos.numKeys) { for (var h2 = 1; h2 <= pos.numKeys; h2++) pos.setInterpolationTypeAtKey(h2, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD); }
  }
  var layerPos = null;
  try { layerPos = r.part.property('ADBE Transform Group').property('ADBE Position').value; } catch (e3) {}
  var rotTimes = [], rotVals = [];
  for (var q = 1; q <= rot.numKeys; q++) {
    rotTimes.push(Math.round(rot.keyTime(q) * 1000) / 1000);
    rotVals.push(rot.keyValue(q));
  }
  var midRead = null;
  if (rot.numKeys >= 2) {
    var midT = (rot.keyTime(1) + rot.keyTime(2)) / 2;
    try { midRead = rot.valueAtTime(midT, false); } catch (e4) {}
  }
  out.push({
    part: r.part.name, joint: r.joint.name,
    bound: (r.part.parent && r.part.parent.name === r.joint.name) ? true : false,
    jointParent: r.joint.parent ? r.joint.parent.name : null,
    jointXY: [r.jx, r.jy],
    partPositionAfterBind: layerPos,
    rotKeys: rot.numKeys, rotTimes: rotTimes, rotVals: rotVals,
    holdMidValue: midRead
  });
}
return {
  comp: comp.name, count: out.length, hold: holdAll, joints: out,
  note: 'cut-out 装配：部件→关节用 setParentWithJump 保位；单层合并图做不出来（要先分部件）'
};
