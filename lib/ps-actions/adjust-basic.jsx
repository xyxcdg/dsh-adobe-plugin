// ps.adjust.basic — 亮度/对比度 + 色相/饱和度/明度（直接作用到图层）
var doc = __psDoc();
var lyr = __psLayer(doc, __P.layer);
doc.activeLayer = lyr;
__psQuiet();
var done = [];
var errors = [];
function __numOrNull(v) { return (v == null || v === '' || isNaN(Number(v))) ? null : Number(v); }
var br = __numOrNull(__P.brightness);
var ct = __numOrNull(__P.contrast);
if (br != null || ct != null) {
  var okBC = false;
  try {
    var d1 = new ActionDescriptor();
    var r1 = new ActionReference();
    r1.putEnumerated(stringIDToTypeID('layer'), stringIDToTypeID('ordinal'), stringIDToTypeID('targetEnum'));
    d1.putReference(stringIDToTypeID('null'), r1);
    var b1 = new ActionDescriptor();
    b1.putInteger(stringIDToTypeID('brightness'), (br == null ? 0 : Math.round(br)));
    b1.putInteger(stringIDToTypeID('contrast'), (ct == null ? 0 : Math.round(ct)));
    d1.putObject(stringIDToTypeID('with'), stringIDToTypeID('brightnessEvent'), b1);
    executeAction(stringIDToTypeID('brightnessEvent'), d1, DialogModes.NO);
    okBC = true;
  } catch (e1) {
    try {
      var d2 = new ActionDescriptor();
      var r2 = new ActionReference();
      r2.putEnumerated(charIDToTypeID('Lyr '), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
      d2.putReference(charIDToTypeID('null'), r2);
      var b2 = new ActionDescriptor();
      b2.putInteger(charIDToTypeID('Brgh'), (br == null ? 0 : Math.round(br)));
      b2.putInteger(charIDToTypeID('Cntr'), (ct == null ? 0 : Math.round(ct)));
      d2.putObject(charIDToTypeID('With'), charIDToTypeID('BrgC'), b2);
      executeAction(charIDToTypeID('BrgC'), d2, DialogModes.NO);
      okBC = true;
    } catch (e2) { errors.push('亮度/对比度失败：' + String((e2 && e2.message) ? e2.message : e2)); }
  }
  if (okBC) done.push('brightness/contrast');
}
var hu = __numOrNull(__P.hue);
var sa = __numOrNull(__P.saturation);
var li = __numOrNull(__P.lightness);
if (hu != null || sa != null || li != null) {
  try {
    var d3 = new ActionDescriptor();
    var r3 = new ActionReference();
    r3.putEnumerated(stringIDToTypeID('layer'), stringIDToTypeID('ordinal'), stringIDToTypeID('targetEnum'));
    d3.putReference(stringIDToTypeID('null'), r3);
    var list = new ActionList();
    var ch = new ActionDescriptor();
    ch.putInteger(stringIDToTypeID('channel'), 0);
    ch.putInteger(stringIDToTypeID('hue'), (hu == null ? 0 : Math.round(hu)));
    ch.putInteger(stringIDToTypeID('saturation'), (sa == null ? 0 : Math.round(sa)));
    ch.putInteger(stringIDToTypeID('lightness'), (li == null ? 0 : Math.round(li)));
    list.putObject(stringIDToTypeID('hueSatAdjustmentV2'), ch);
    d3.putList(stringIDToTypeID('adjustment'), list);
    executeAction(stringIDToTypeID('hueSaturation'), d3, DialogModes.NO);
    done.push('hue/saturation');
  } catch (e3) { errors.push('色相/饱和度失败：' + String((e3 && e3.message) ? e3.message : e3)); }
}
if (!done.length && !errors.length) throw new Error('没有给任何调整参数（brightness/contrast/hue/saturation/lightness 至少给一个）');
return { ok: done.length > 0, layer: String(lyr.name), applied: done, errors: errors, destructive: true, note: '直接改像素/图层内容，不可撤销到脚本外；要无损请先复制图层' };
