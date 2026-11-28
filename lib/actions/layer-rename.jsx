// layer.rename —— 批量重命名（支持正则替换与序号模板）
// params: comp, layers[] 或 all:true, pattern(正则字符串), replacement, template(如 "Layer_{i}" 或 "L{i:2}")
var comp = __targetComp(__P);
var layers = __pickLayers(comp, __P);
var out = [];
for (var i = 0; i < layers.length; i++) {
  var L = layers[i];
  var before = L.name, after = before;
  if (__P.template) {
    after = __applyTemplate(String(__P.template), i + 1, before);
  } else if (__P.pattern) {
    var re = new RegExp(String(__P.pattern), (__P.flags || 'g'));
    after = before.replace(re, (__P.replacement === undefined ? '' : String(__P.replacement)));
  }
  L.name = after;
  out.push({ index: L.index, before: before, after: L.name });
}
return { comp: comp.name, count: out.length, layers: out };
