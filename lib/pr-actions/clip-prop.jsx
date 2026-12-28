// pr.clip.prop — 通用组件参数写入（内置变换 / 效果参数都能用），回读复核
var media = (String(__P.media || 'video').toLowerCase() === 'audio') ? 'a' : 'v';
var trackIdx = __prNum(__P.track, 0);
var track = __prTrack(media, trackIdx);
var selIdx = (__P.index != null ? __P.index : (__P.atSec == null ? 0 : null));
var sel = __prResolveClip(track, __prNum(selIdx, null), __prNum(__P.atSec, null));
if (!sel) throw new Error('该轨道找不到对应片段');
if (__P.property == null) throw new Error('缺少 property（参数索引或 displayName）');
var spec = __prResolveCP(sel.clip, __P.component, __P.property);
if (!spec) throw new Error('找不到组件或属性：' + String(__P.component) + ' / ' + String(__P.property) + '（先用 pr.clip.inspect 看可用组件/参数）');
var prop = spec.prop;
var before = null;
try { before = __prValOut(prop.getValue()); } catch (e0) {}
var wanted = __prValIn(__P.value);
var err = null, ret = null;
try { ret = prop.setValue(wanted, true); } catch (e1) { err = String((e1 && e1.message) ? e1.message : e1); }
var after = null;
try { after = __prValOut(prop.getValue()); } catch (e2) {}
var matched = (err === null && __prValEq(after, wanted, 0.001));
return {
  ok: matched, clip: { index: sel.index, name: String(sel.clip.name) },
  component: { displayName: String(spec.comp.displayName), matchName: String(spec.comp.matchName) },
  property: { displayName: String(prop.displayName), index: __prPropIndex(spec.comp, prop) },
  before: before, wanted: wanted, after: after, setRet: ret, matched: matched, error: err,
  note: '效果名称/参数名先用 pr.clip.inspect 查；颜色等向量值传数组；失败时看 error 或 wanted/after 差异'
};