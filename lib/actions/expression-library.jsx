// expression.library —— 表达式预设库（对标 Motion / Ease and Wizz 的表达式预设）
// params: comp, layers[] 或 all:true, props[](默认 ["Position"]),
//         preset('wiggle'|'loopOut'|'loopIn'|'loopInOut'|'pingpong'|'follow'|'autoOrient'|'jitter'|'random'|'timeOffset'|'smoothFollow'|'bounceIn'),
//         options{ freq, amp, type, delay, prop, min, max, timeless, offset, bounces }
// 表达式内可用 {i} / {name} 占位符（写入前替换为图层序号/名称）
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var names = __P.props || ['Position'];
var preset = String(__P.preset || '').toLowerCase();
var o = __P.options || {};
function nz(v, d) { return (v === undefined || v === null) ? d : Number(v); }
var expr = null;
if (preset === 'wiggle') {
  expr = 'wiggle(' + nz(o.freq, 2) + ',' + nz(o.amp, 30) + ')';
} else if (preset === 'loopout') {
  expr = 'loopOut("' + (o.type || 'cycle') + '")';
} else if (preset === 'loopin') {
  expr = 'loopIn("' + (o.type || 'cycle') + '")';
} else if (preset === 'loopinout') {
  expr = 'loopInOut("' + (o.type || 'cycle') + '")';
} else if (preset === 'pingpong') {
  expr = 'loopOut("pingpong")';
} else if (preset === 'follow') {
  var d = nz(o.delay, 5);
  var pr = o.prop || 'position';
  expr = 'var d=' + d + '; var ref=thisComp.layer(Math.max(1,index-1)); ref.transform.' + pr + '.valueAtTime(time-d*thisComp.frameDuration)';
} else if (preset === 'smoothfollow') {
  var d2 = nz(o.delay, 3);
  var pr2 = o.prop || 'position';
  expr = 'var d=' + d2 + '; var ref=thisComp.layer(Math.max(1,index-1)); smooth(0.2,' + nz(o.samples, 6) + ',ref.transform.' + pr2 + '.valueAtTime(time-d*thisComp.frameDuration))';
} else if (preset === 'autoorient') {
  expr = 'if (hasParent) { var pp=parent.transform.position; var v=position-pp; (v[1]===0 && v[0]===0) ? value : radiansToDegrees(Math.atan2(v[1],v[0])) } else value';
} else if (preset === 'jitter') {
  var f = nz(o.freq, 8), a = nz(o.amp, 10);
  expr = 'var f=' + f + ', a=' + a + '; seedRandom(index,true); [a*noise([time*f,1]),(a*(typeof value==="number"?1:1))*noise([time*f,2])]';
} else if (preset === 'random') {
  expr = 'seedRandom(index,' + (o.timeless === false ? 'false' : 'true') + '); random(' + nz(o.min, 0) + ',' + nz(o.max, 100) + ')';
} else if (preset === 'timeoffset') {
  expr = 'valueAtTime(time - ' + nz(o.offset, 0.1) + ')';
} else if (preset === 'bouncein') {
  expr = 'var sq=Math.sqrt(Math.max(0.0001,value)); var t=time-inPoint; var b=' + nz(o.bounces, 3) + '; var fr=thisComp.frameDuration; var n=Math.min(b,Math.floor(t/(3*fr))); sq*(1-Math.abs(Math.cos(n*Math.PI*0.5))*Math.pow(0.5,n))';
} else {
  throw new Error('未知 preset "' + preset + '"，可用：wiggle,loopOut,loopIn,loopInOut,pingpong,follow,smoothFollow,autoOrient,jitter,random,timeOffset,bounceIn');
}
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var rec = { index: L.index, name: L.name, props: [] };
  for (var p = 0; p < names.length; p++) {
    var prop = __findProp(L, names[p]);
    if (!prop) continue;
    var body = __applyTemplate(expr, i + 1, L.name);
    prop.expression = body;
    prop.expressionEnabled = true;
    rec.props.push({ prop: names[p], set: true });
  }
  out.push(rec);
}
return { comp: comp.name, preset: preset, layers: out.length, detail: out };
