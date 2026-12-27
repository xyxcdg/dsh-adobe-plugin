// transition.twist —— 旋转扭曲转场（可脚本化替代：旋转+缩放压缩+快速回弹 + 可选 Echo 残影；不用不可脚本的液化/网格）
// 依据：B站转场教程「AE旋转扭曲转场」类目；AE2025 实测液化/网格/贝塞尔扭曲均无法按需脚本写控制网格，
//       因此用「旋转 + 纵向压扁 + 恢复」组合模拟旋涡过渡，返回如实标注为替代路线。
// params: comp, layers[] 或 all:true, times:[秒...], turns(旋转圈数,默认0), direction('cw'|'ccw' 默认 cw),
//         squeeze(纵向压缩比例 0-1,默认0.30), duration(秒,默认0.45), echo(bool 默认 false, 加 Echo 残影)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!__P.times || !__P.times.length) throw new Error('transition.twist 需要 times:[t...]');
var dur = (__P.duration !== undefined) ? Number(__P.duration) : 0.45;
if (!(dur > 0)) throw new Error('duration 必须 > 0');
var turns = (__P.turns !== undefined) ? Number(__P.turns) : 0;
var dirn = String(__P.direction || 'cw').toLowerCase() === 'ccw' ? -1 : 1;
var squeeze = (__P.squeeze !== undefined) ? Number(__P.squeeze) : 0.30;
var wantEcho = !!__P.echo;
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var tg = L.property('ADBE Transform Group');
  var rz = tg.property('ADBE Rotate Z');
  var sc = tg.property('ADBE Scale');
  var base = sc.value;
  var echoFx = null;
  if (wantEcho) {
    try {
      echoFx = L.property('ADBE Effect Parade').addProperty('ADBE Echo');
      echoFx.property('ADBE Echo-0002').setValue(6);
    } catch (e0) { echoFx = null; }
  }
  var n = 0;
  for (var t = 0; t < __P.times.length; t++) {
    var t0 = Number(__P.times[t]);
    var tm = t0 + dur / 2;
    var t1 = t0 + dur;
    rz.setValueAtTime(t0, 0);
    rz.setValueAtTime(tm, turns * 360 * dirn + 20 * dirn);
    rz.setValueAtTime(t1, turns * 360 * dirn);
    sc.setValueAtTime(t0, [base[0], base[1]]);
    sc.setValueAtTime(tm, [base[0] * (1 + (1 - squeeze) * 0.5), base[1] * squeeze]);
    sc.setValueAtTime(t1, [base[0], base[1]]);
    n++;
  }
  out.push({ index: L.index, name: L.name, events: n, turns: turns, squeeze: squeeze, rotKeys: rz.numKeys, scaleKeys: sc.numKeys, echoFx: echoFx ? echoFx.name : null, readbackRot: rz.valueAtTime(Number(__P.times[0]) + dur / 2, false) });
}
return { comp: comp.name, count: out.length, note: '旋转+压扁替代路线（非液化/网格扭曲）', layers: out };
