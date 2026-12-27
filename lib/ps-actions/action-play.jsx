// ps.action.play — 播放已安装的动作
var act = String(__P.action == null ? '' : __P.action);
if (!act) throw new Error('缺少 action（动作名）');
var set = String(__P.set == null ? '' : __P.set);
__psQuiet();
var err = null;
var how = '';
try {
  if (set) { app.doAction(act, set); how = set + '/' + act; }
  else { app.doAction(act); how = act; }
} catch (e0) { err = String((e0 && e0.message) ? e0.message : e0); }
if (err && set) {
  try { app.doAction(act); err = null; how = act + '（忽略动作组）'; } catch (e1) {}
}
return {
  ok: err == null, action: act, set: (set || null), ranAs: how, error: err,
  note: err ? '动作名/组名必须与「动作」面板里完全一致（含中文全角也要对上）' : ''
};
