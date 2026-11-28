// render.queue —— 把合成加入渲染队列（可选立即渲染；渲染建议改用 adobe_ae_render，更稳且可断点续）
// params: comp 或 comps[], outputPath(可选), template(可选 OM 模板名), renderNow(bool 默认 false), priority(bool)
var comps = [];
if (__P.comps && __P.comps.length) {
  for (var i = 0; i < __P.comps.length; i++) { var c = __findComp(__P.comps[i]); if (c) comps.push(c); }
} else {
  comps.push(__targetComp(__P));
}
if (!comps.length) throw new Error('render.queue 没找到任何合成');
var added = [];
for (var k = 0; k < comps.length; k++) {
  var rq = app.project.renderQueue.items.add(comps[k]);
  if (__P.template) { try { rq.applyTemplate(__P.template); } catch (e0) { } }
  if (__P.outputPath) {
    try {
      var om = rq.outputModule(1);
      om.file = new File(__fwd(__P.outputPath));
    } catch (e1) {}
  }
  added.push({ comp: comps[k].name, queueIndex: rq.index, status: rq.status, outputModule: (function () { try { return rq.outputModule(1).file ? rq.outputModule(1).file.fsName : null; } catch (e2) { return null; } })() });
}
var started = false;
if (__P.renderNow === true) { app.project.renderQueue.render(); started = true; }
return { added: added.length, queued: added, renderStarted: started, queueTotal: app.project.renderQueue.numItems };
