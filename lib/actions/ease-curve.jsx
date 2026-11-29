// ease.curve —— 关键帧间「过冲缓动」表达式（对标 Ease and Wizz 的曲线层）
// 说明：AE 原生 KeyframeEase 只有 speed/influence 两参数，做不出 back/elastic/bounce 的过冲；
//       本动作按属性现有关键帧生成一段插值表达式，把缓动函数作用在每两个关键帧之间。
// params: comp, layers[] 或 all:true, props[](默认 ["Position"]),
//         curve('sine'|'expo'|'back'|'elastic'|'bounce'), overshoot(back 用，默认 1.70158)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var names = __P.props || ['Position'];
var curve = String(__P.curve || 'sine').toLowerCase();
var ov = (__P.overshoot !== undefined) ? Number(__P.overshoot) : 1.70158;
var fnBody;
if (curve === 'sine') fnBody = 'e=(1-Math.cos(p*Math.PI))/2;';
else if (curve === 'expo') fnBody = 'e=(p===0)?0:((p===1)?1:Math.pow(2,10*(p-1)));';
else if (curve === 'back') fnBody = 'var c1=' + ov + ',c3=c1+1; e=1+c3*Math.pow(p-1,3)+c1*Math.pow(p-1,2);';
else if (curve === 'elastic') fnBody = 'e=(p===0)?0:((p===1)?1:Math.pow(2,-10*p)*Math.sin((p*10-0.75)*(2*Math.PI/3))+1);';
else if (curve === 'bounce') fnBody = 'var q=p; if(q<1/2.75){q=7.5625*q*q;} else if(q<2/2.75){q-=1.5/2.75;q=7.5625*q*q+0.75;} else if(q<2.5/2.75){q-=2.25/2.75;q=7.5625*q*q+0.9375;} else {q-=2.625/2.75;q=7.5625*q*q+0.984375;} e=q;';
else throw new Error('未知 curve "' + curve + '"，可用：sine,expo,back,elastic,bounce');
var expr = 'var n=thisProperty.numKeys;\n'
  + 'if(n<2){value}else{\n'
  + 'var t=time;var k=1;while(k<n && thisProperty.key(k+1).time<=t){k++;}\n'
  + 'if(t<=thisProperty.key(1).time){thisProperty.key(1).value}\n'
  + 'else if(t>=thisProperty.key(n).time){thisProperty.key(n).value}\n'
  + 'else{\n'
  + 'var t0=thisProperty.key(k).time,t1=thisProperty.key(k+1).time;\n'
  + 'var v0=thisProperty.key(k).value,v1=thisProperty.key(k+1).value;\n'
  + 'var p=(t-t0)/(t1-t0);var e;' + fnBody + '\n'
  + 'if(typeof v0==="number"){v0+(v1-v0)*e}\n'
  + 'else if(v0.length>2){[v0[0]+(v1[0]-v0[0])*e, v0[1]+(v1[1]-v0[1])*e, v0[2]+(v1[2]-v0[2])*e]}\n'
  + 'else{[v0[0]+(v1[0]-v0[0])*e, v0[1]+(v1[1]-v0[1])*e]}\n'
  + '}}';
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var rec = { index: L.index, name: L.name, props: [] };
  for (var p = 0; p < names.length; p++) {
    var prop = __findProp(L, names[p]);
    if (!prop || !prop.canVaryOverTime) continue;
    if (prop.numKeys < 2) { rec.props.push({ prop: names[p], skipped: '关键帧少于2个' }); continue; }
    prop.expression = expr;
    prop.expressionEnabled = true;
    rec.props.push({ prop: names[p], keys: prop.numKeys, set: true });
  }
  out.push(rec);
}
return { comp: comp.name, curve: curve, layers: out.length, detail: out };
