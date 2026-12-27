// fx.echoTrail —— 残影拖尾（Echo 效果：跑动/打斗/甩头/闪回的拖影）
// 实测（AE2025）：ADBE Echo 可 addProperty，属性序 =
//   1 残影时间（秒）, 2 残影数量, 3 起始强度, 4 衰减, 5 残影运算符
// params: comp, layers[] 或 all:true
//         echoTime(秒, 默认 0.05), numEchoes(默认 6),
//         startIntensity(默认 1), decay(0-1, 默认 0.85),
//         operator(0=相加 1=滤色 2=变亮 3=变暗 4=正片叠底 …, 默认 0)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有目标图层（用 layers 或 all:true 指定）');
var echoTime = (__P.echoTime !== undefined) ? Number(__P.echoTime) : 0.05;
var num = (__P.numEchoes !== undefined) ? Number(__P.numEchoes) : 6;
var startI = (__P.startIntensity !== undefined) ? Number(__P.startIntensity) : 1;
var decay = (__P.decay !== undefined) ? Number(__P.decay) : 0.85;
var opv = (__P.operator !== undefined) ? Number(__P.operator) : 0;

var done = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var info = { index: L.index, name: L.name, echo: false };
  var fx = null;
  try { fx = L.property('ADBE Effect Parade').addProperty('ADBE Echo'); } catch (eA) { fx = null; }
  if (!fx) { info.error = 'ADBE Echo 添加失败'; done.push(info); continue; }
  try { fx.name = 'ECHO_Trail'; } catch (eN) {}
  var applied = [];
  try { fx.property(1).setValue(echoTime); applied.push('time=' + fx.property(1).value); } catch (e1) { applied.push('time=FAIL'); }
  try { fx.property(2).setValue(num); applied.push('num=' + fx.property(2).value); } catch (e2) { applied.push('num=FAIL'); }
  try { fx.property(3).setValue(startI); applied.push('start=' + fx.property(3).value); } catch (e3) { applied.push('start=FAIL'); }
  try { fx.property(4).setValue(decay); applied.push('decay=' + fx.property(4).value); } catch (e4) { applied.push('decay=FAIL'); }
  try { fx.property(5).setValue(opv); applied.push('operator=' + fx.property(5).value); } catch (e5) { applied.push('operator=FAIL'); }
  info.echo = true;
  info.effectName = fx.name;
  info.applied = applied;
  done.push(info);
}
var ok = 0;
for (var j = 0; j < done.length; j++) if (done[j].echo) ok++;
return { comp: comp.name, count: done.length, echoCount: ok, echoTime: echoTime, numEchoes: num, decay: decay, detail: done };
