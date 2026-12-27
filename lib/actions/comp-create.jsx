// comp.create —— 新建合成
// params: name, width, height, duration(秒), frameRate, pixelAspect, bgColor[r,g,b]
// 默认规格（老爹 2026-12-27 定）：1920x1080 / 60fps / 10s —— 不传就用它。
var w = __P.width || 1920, h = __P.height || 1080;
var dur = __P.duration || 10, fps = __P.frameRate || 60;
var name = __P.name || ('Comp ' + new Date().getTime());
var comp = app.project.items.addComp(name, w, h, __P.pixelAspect || 1, dur, fps);
if (__P.bgColor && __P.bgColor.length === 3) {
  comp.bgColor = [__P.bgColor[0] / 255, __P.bgColor[1] / 255, __P.bgColor[2] / 255];
}
return {
  id: comp.id, name: comp.name, width: comp.width, height: comp.height,
  pixelAspect: comp.pixelAspect, duration: comp.duration, frameRate: comp.frameRate,
  bgColor: [Math.round(comp.bgColor[0] * 255), Math.round(comp.bgColor[1] * 255), Math.round(comp.bgColor[2] * 255)]
};
