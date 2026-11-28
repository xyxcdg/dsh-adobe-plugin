// examples/make-demo-aep.jsx —— 造一个用于验证插件链路的测试工程
// 用法：node cli.mjs ae-script examples/make-demo-aep.jsx
// 说明：不要在这里调 app.newProject()（-noui 下会让 AE 崩 0xC0000005）；
//       AE 启动时本来就是空工程，直接建合成再 save 即可。
var aep = 'C:/temp/dsh-demo.aep';
var comp = app.project.items.addComp('Scene', 1280, 720, 1, 4, 24);
comp.layers.addSolid([1, 0, 0], 'Red', 1280, 720, 1, 4);
comp.layers.addSolid([0, 0, 1], 'Blue', 1280, 720, 1, 4);
comp.layers.addBoxText([600, 200], 'Hello DSH');
app.project.save(new File(aep));
return {
  saved: app.project.file ? String(app.project.file.fsName) : null,
  comp: comp.name,
  layers: comp.numLayers
};
