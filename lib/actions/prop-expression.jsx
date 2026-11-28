// prop.expression —— 批量写/读/清表达式
// params: comp, layers[] 或 all:true, props[](默认 ["Position"]), expression(字符串), mode('set'|'clear'|'read'), enable(bool)
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var names = __P.props || ['Position'];
var mode = __P.mode || 'set';
var expr = __P.expression;
if (mode === 'set' && (expr === undefined || expr === null)) throw new Error('prop.expression 的 mode=set 需要 expression 参数');
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var rec = { index: L.index, name: L.name, props: [] };
  for (var p = 0; p < names.length; p++) {
    var prop = __findProp(L, names[p]);
    if (!prop) continue;
    if (mode === 'set') {
      var body = __applyTemplate(String(expr), i + 1, L.name);
      prop.expression = body;
      prop.expressionEnabled = (__P.enable === false) ? false : true;
      rec.props.push({ prop: names[p], set: true, enabled: prop.expressionEnabled, length: body.length });
    } else if (mode === 'clear') {
      prop.expression = '';
      prop.expressionEnabled = false;
      rec.props.push({ prop: names[p], cleared: true });
    } else {
      rec.props.push({ prop: names[p], enabled: prop.expressionEnabled, expression: String(prop.expression) });
    }
  }
  out.push(rec);
}
return { comp: comp.name, mode: mode, layers: out.length, detail: out };
