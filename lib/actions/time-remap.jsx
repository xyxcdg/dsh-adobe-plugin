// time.remap —— 时间重映射：整段变速 / 定区间变速 / 冻结帧
// params: comp, layers[] 或 all:true, speed(倍速, 1=原速), mode('speed'|'freeze'|'custom'), freezeAt(秒), custom[{t, value}]
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var mode = __P.mode || 'speed';
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var tr = L.property('ADBE Time Remapping');
  if (mode === 'speed') {
    var sp = (__P.speed === undefined || __P.speed === null) ? 1 : Number(__P.speed);
    if (!(sp > 0)) throw new Error('time.remap 的 speed 必须 > 0');
    L.timeRemapEnabled = true;
    var tr2 = L.property('ADBE Time Remapping');
    var inT = L.inPoint, outT = L.outPoint;
    var srcDur = (outT - inT) * sp;
    // 两端各打一针，再按倍速线性映射
    tr2.setValueAtTime(inT, 0);
    tr2.setValueAtTime(outT, srcDur);
    out.push({ index: L.index, name: L.name, mode: 'speed', speed: sp, srcDuration: srcDur, outPoint: L.outPoint });
  } else if (mode === 'freeze') {
    var at = (__P.freezeAt === undefined || __P.freezeAt === null) ? L.inPoint : Number(__P.freezeAt);
    L.timeRemapEnabled = true;
    var tr3 = L.property('ADBE Time Remapping');
    var v = at - L.inPoint;
    tr3.setValueAtTime(L.inPoint, v);
    tr3.setValueAtTime(L.outPoint, v);
    out.push({ index: L.index, name: L.name, mode: 'freeze', frozenSourceTime: v });
  } else {
    if (!__P.custom || !__P.custom.length) throw new Error('time.remap 的 mode=custom 需要 custom 数组 [{t, value}]');
    L.timeRemapEnabled = true;
    var tr4 = L.property('ADBE Time Remapping');
    for (var c = 0; c < __P.custom.length; c++) {
      tr4.setValueAtTime(Number(__P.custom[c].t), Number(__P.custom[c].value));
    }
    out.push({ index: L.index, name: L.name, mode: 'custom', keys: tr4.numKeys });
  }
}
return { comp: comp.name, mode: mode, count: out.length, layers: out };
