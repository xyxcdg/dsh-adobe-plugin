// fx.glitch —— 故障风 glitch（抖音漫剪最常见的数码损坏感）
// 实测（AE2025）：Shift Channels 的 4 个通道来源属性可写 1-7；Posterize Time 可写；
//                Tint 的 setValue 会抛「数字结果无效（除以零？）」、Set Channels 的源图层要索引不是 AVLayer，
//                所以本动作只用 Shift Channels + Posterize Time + 位置/透明度抖动三者组合，全部可回读。
// params: comp, layers[] 或 all:true
//         times:[秒...] 抖动发生的时刻（不给则用 interval 自动铺满）
//         interval(秒, 默认 0.18，自动抖动间隔；times 优先)
//         channelSwap('rgbShift'|'brg'|'rbg'|'none' 默认 'rbg')
//         posterize(帧率, 默认 12；0 = 不加 Posterize Time)
//         amp(位置抖动像素, 默认 6), opacityJitter(透明度跳动 0-100, 默认 25)
//         duration(每次抖动持续秒, 默认 0.06), seed(默认 1)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
if (!layers.length) throw new Error('没有目标图层（用 layers 或 all:true 指定）');
var posterize = (__P.posterize !== undefined) ? Number(__P.posterize) : 12;
var amp = (__P.amp !== undefined) ? Number(__P.amp) : 6;
var opJit = (__P.opacityJitter !== undefined) ? Number(__P.opacityJitter) : 25;
var dur = (__P.duration !== undefined) ? Number(__P.duration) : 0.06;
var interval = (__P.interval !== undefined) ? Number(__P.interval) : 0.18;
if (interval <= 0) interval = 0.18;
var swap = __P.channelSwap ? String(__P.channelSwap).toLowerCase() : 'rbg';
var seed = (__P.seed !== undefined) ? Number(__P.seed) : 1;

// 通道映射：Shift Channels 属性序 = 1 Alpha来源, 2 红来源, 3 绿来源, 4 蓝来源
// 取值 1..7 实测全部可写（2=红 3=绿 4=蓝 为默认）
var map = { ag: 1, ar: 2, agn: 3, ab: 4 };
if (swap === 'rbg') { map = { a: 1, r: 3, g: 4, b: 2 }; }
else if (swap === 'brg') { map = { a: 1, r: 4, g: 2, b: 3 }; }
else if (swap === 'rgbshift') { map = { a: 1, r: 4, g: 2, b: 3 }; }
else { map = null; }

var done = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var info = { index: L.index, name: L.name, effects: [], jitterKeys: 0 };

  // 1) 通道交换
  if (map) {
    try {
      var fxS = L.property('ADBE Effect Parade').addProperty('ADBE Shift Channels');
      if (fxS) {
        fxS.name = 'GLITCH_ShiftChannels';
        fxS.property(1).setValue(map.a);
        fxS.property(2).setValue(map.r);
        fxS.property(3).setValue(map.g);
        fxS.property(4).setValue(map.b);
        info.effects.push(fxS.name);
        info.channels = [map.a, map.r, map.g, map.b];
      }
    } catch (e1) { info.channelError = String(e1.message); }
  }

  // 2) 降帧（制造卡顿感）
  if (posterize > 0) {
    try {
      var fxP = L.property('ADBE Effect Parade').addProperty('ADBE Posterize Time');
      if (fxP) {
        fxP.name = 'GLITCH_Posterize';
        fxP.property(1).setValue(posterize);
        info.effects.push(fxP.name);
        info.posterize = posterize;
      }
    } catch (e2) { info.posterizeError = String(e2.message); }
  }

  // 3) 位置/透明度抖动关键帧
  var times = [];
  if (__P.times && __P.times.length) {
    for (var ti = 0; ti < __P.times.length; ti++) times.push(Number(__P.times[ti]));
  } else {
    var tGo = L.inPoint, tEnd = L.outPoint;
    var guard = 0;
    while (tGo < tEnd && guard < 400) { times.push(tGo); tGo += interval; guard++; }
  }
  var tg = L.property('ADBE Transform Group');
  var pos = tg.property('ADBE Position');
  var op = tg.property('ADBE Opacity');
  var base = pos.value;
  var is3 = (base.length >= 3);
  var kn = 0;
  for (var k = 0; k < times.length; k++) {
    var t0 = times[k];
    var h1 = ((k * 37 + seed * 11) % 19) / 19;
    var h2 = ((k * 53 + seed * 7) % 23) / 23;
    var dx = (h1 - 0.5) * 2 * amp;
    var dy = (h2 - 0.5) * 2 * amp;
    if (is3) pos.setValueAtTime(t0, [base[0] + dx, base[1] + dy, base[2]]);
    else pos.setValueAtTime(t0, [base[0] + dx, base[1] + dy]);
    var back = (is3) ? [base[0], base[1], base[2]] : [base[0], base[1]];
    pos.setValueAtTime(t0 + dur, back);
    if (opJit > 0) {
      op.setValueAtTime(t0, Math.max(0, 100 - opJit));
      op.setValueAtTime(t0 + dur, 100);
    }
    kn += 2;
  }
  info.jitterKeys = pos.numKeys;
  info.jitterTimes = times.length;
  info.amp = amp;
  done.push(info);
}
return { comp: comp.name, count: done.length, channelSwap: swap, posterize: posterize, amp: amp, detail: done };
