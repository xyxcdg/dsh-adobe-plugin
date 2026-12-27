// rig.joints —— 木偶关节 rig（null 关节链 + 父子关系 + 姿态关键帧）
// 背景：AE 2025 脚本无法创建 Puppet Pin（ADBE FreePin3 加得进效果但 Mesh/ARAP 组无 pin 可加，无 createPin API）。
//       本动作提供可脚本化的替代路线：每个关节一个 null，按 joints[i].parent 建立父子（setParentWithJump 保持位置），
//       用 rotations:[{t,deg}] 打姿态关键帧 —— 这是“分区关节/皮影”式木偶，不冒充 Puppet 网格变形。
// params: comp, namePrefix(默认'J_'), joints:[{name, x, y, parent(关节名/索引，可选), rotations:[{t,deg}],
//         positions:[{t,x,y}], opacity:[{t,v}], inPoint, outPoint, guide(bool)}],
//         attach:[{layer, joint}]（把已有图层父子绑到关节，可选）
var comp = __targetComp(__P);
if (!__P.joints || !__P.joints.length) throw new Error('rig.joints 需要 joints:[{name,x,y,parent?,rotations?}]');
var prefix = (__P.namePrefix !== undefined && __P.namePrefix !== null) ? String(__P.namePrefix) : 'J_';
var made = [], byName = {}, out = [];
for (var i = 0; i < __P.joints.length; i++) {
  var jd = __P.joints[i];
  var jn = (jd.name ? String(jd.name) : 'joint' + (i + 1));
  var nul = comp.layers.addNull();
  nul.name = prefix + jn;
  var tr = nul.property("ADBE Transform Group");
  var x = (jd.x !== undefined) ? Number(jd.x) : comp.width / 2;
  var y = (jd.y !== undefined) ? Number(jd.y) : comp.height / 2;
  tr.property("ADBE Position").setValue([x, y]);
  made.push(nul); byName[jn] = nul; byName[String(i)] = nul; byName[prefix + jn] = nul;
}
for (var k = 0; k < __P.joints.length; k++) {
  var jd2 = __P.joints[k];
  var jn2 = (jd2.name ? String(jd2.name) : 'joint' + (k + 1));
  var nul2 = byName[jn2];
  var parKey = jd2.parent;
  if (parKey !== undefined && parKey !== null && parKey !== '') {
    var par = byName[String(parKey)];
    if (!par) throw new Error('关节 ' + jn2 + ' 的 parent "' + parKey + '" 不存在（需先定义在被引用之前）');
    nul2.setParentWithJump(par);
  }
  var tr2 = nul2.property("ADBE Transform Group");
  var rot = tr2.property("ADBE Rotate Z");
  if (jd2.rotations && jd2.rotations.length) {
    for (var r = 0; r < jd2.rotations.length; r++) rot.setValueAtTime(Number(jd2.rotations[r].t), Number(jd2.rotations[r].deg));
  }
  var pos = tr2.property("ADBE Position");
  if (jd2.positions && jd2.positions.length) {
    for (var q = 0; q < jd2.positions.length; q++) pos.setValueAtTime(Number(jd2.positions[q].t), [Number(jd2.positions[q].x), Number(jd2.positions[q].y)]);
  }
  if (jd2.inPoint !== undefined) { try { nul2.inPoint = Number(jd2.inPoint); } catch (e1) {} }
  if (jd2.outPoint !== undefined) { try { nul2.outPoint = Number(jd2.outPoint); } catch (e2) {} }
  if (jd2.guide !== undefined) { try { nul2.guideLayer = !!jd2.guide; } catch (e3) {} }
  out.push({ name: nul2.name, index: nul2.index, parent: nul2.parent ? nul2.parent.name : null, rotKeys: rot.numKeys, position: pos.value, width: nul2.source ? nul2.source.width : 0 });
}
var attached = [];
if (__P.attach && __P.attach.length) {
  for (var m = 0; m < __P.attach.length; m++) {
    var at = __P.attach[m];
    var tl = null;
    for (var z = 1; z <= comp.numLayers; z++) { if (comp.layer(z).name === String(at.layer)) { tl = comp.layer(z); break; } }
    var target = byName[String(at.joint)];
    if (!tl || !target) { attached.push({ layer: at.layer, joint: at.joint, ok: false }); continue; }
    tl.setParentWithJump(target);
    attached.push({ layer: tl.name, joint: target.name, ok: tl.parent === target, position: tl.property("ADBE Transform Group").property("ADBE Position").value });
  }
}
return { comp: comp.name, count: out.length, joints: out, attached: attached, note: 'null 关节 rig（非 Puppet Pin 网格）' };
