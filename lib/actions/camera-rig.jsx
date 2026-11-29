// camera.rig —— 3D 相机 + 空对象控制架（对标高级运镜）
// params: comp, name(相机名), zoom(焦距px, 默认 comp.width), position:[x,y,z] 或 [x,y],
//         target:[x,y,z]（可选：相机始终看向该点）, controller(bool, 默认 true 建控制器), controllerPosition
var comp = __targetComp(__P);
var camName = __P.name || 'Camera';
var posIn = __P.position || [comp.width / 2, comp.height / 2];
var camCenter = [Number(posIn[0]), Number(posIn[1])];
var cam = comp.layers.addCamera(camName, camCenter);
var zoom = (__P.zoom !== undefined) ? Number(__P.zoom) : comp.width;
try { cam.property("ADBE Camera Options Group").property("ADBE Camera Zoom").setValue(zoom); } catch (ez) {}
// 若给了三维位置，直接设到相机
if (posIn.length >= 3) {
  try { cam.property("ADBE Transform Group").property("ADBE Position").setValue([Number(posIn[0]), Number(posIn[1]), Number(posIn[2])]); } catch (ep3) {}
}
var result = { comp: comp.name, cameraName: cam.name, cameraIndex: cam.index, zoom: zoom };
// 控制器 null + 父子
if (__P.controller !== false) {
  var ctrl = comp.layers.addNull();
  try { ctrl.name = camName + ' Control'; ctrl.threeDLayer = true; } catch (ec) {}
  var cp = __P.controllerPosition || posIn;
  try { ctrl.property("ADBE Transform Group").property("ADBE Position").setValue([Number(cp[0]), Number(cp[1]), (cp.length >= 3 ? Number(cp[2]) : 0)]); } catch (ecp) {}
  try { cam.parent = ctrl; } catch (epar) {}
  result.controllerName = ctrl.name;
  result.controllerIndex = ctrl.index;
  // 看向 target：给 Orientation 写 lookAt 表达式
  if (__P.target) {
    var t = __P.target;
    var tz = (t.length >= 3) ? Number(t[2]) : 0;
    var ori = cam.property("ADBE Transform Group").property("ADBE Orientation");
    ori.expression = 'lookAt(thisComp.layer("' + ctrl.name + '").position, [' + Number(t[0]) + ',' + Number(t[1]) + ',' + tz + ']);';
    ori.expressionEnabled = true;
    result.lookAt = [Number(t[0]), Number(t[1]), tz];
  }
}
return result;
