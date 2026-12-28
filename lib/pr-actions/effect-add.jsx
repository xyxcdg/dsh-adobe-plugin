// pr.effect.add — 给片段添加视频/音频效果（qe），并回读组件清单
var media = (String(__P.media || 'video').toLowerCase() === 'audio') ? 'a' : 'v';
var trackIdx = __prNum(__P.track, 0);
var track = __prTrack(media, trackIdx);
var selIdx = (__P.index != null ? __P.index : (__P.atSec == null ? 0 : null));
var sel = __prResolveClip(track, __prNum(selIdx, null), __prNum(__P.atSec, null));
if (!sel) throw new Error('该轨道找不到对应片段');
// ExtendScript 是 ES3：没有 String.prototype.trim；PR 通道还要求模板零反斜杠，所以不用正则，按字符码剥空白
var name = String(__P.name == null ? '' : __P.name);
while (name.length && name.charCodeAt(0) <= 32) name = name.substring(1);
while (name.length && name.charCodeAt(name.length - 1) <= 32) name = name.substring(0, name.length - 1);
if (!name) throw new Error('缺少 name（效果名，先跑 pr.effect.list）');
var clip = sel.clip;
var beforeNames = __prCompNames(clip);
var beforeCount = beforeNames.length;
var qseq = __prQe();
if (!qseq) throw new Error('qe DOM 不可用：当前 Premiere 没暴露 addEffect 接口');
var qt = null;
try { qt = (media === 'a' ? qseq.getAudioTrackAt(trackIdx) : qseq.getVideoTrackAt(trackIdx)); } catch (e0) { qt = null; }
if (!qt) throw new Error('qe 拿不到对应轨道 ' + trackIdx);
var qitem = null;
try { qitem = qt.getItemAt(sel.index); } catch (e1) { qitem = null; }
if (!qitem) throw new Error('qe 拿不到第 ' + sel.index + ' 段');
var eff = null;
try { eff = (media === 'a' ? qe.project.getAudioEffectByName(name) : qe.project.getVideoEffectByName(name)); } catch (e2) { eff = null; }
if (!eff) throw new Error('找不到效果 "' + name + '"（先跑 pr.effect.list 看本机可用名称）');
var addRet = null, err = null;
try { addRet = (media === 'a' ? qitem.addAudioEffect(eff) : qitem.addVideoEffect(eff)); } catch (e3) { err = String((e3 && e3.message) ? e3.message : e3); }
var afterNames = __prCompNames(clip);
var afterCount = afterNames.length;
return {
  ok: (err === null && afterCount > beforeCount), clip: { index: sel.index, name: String(clip.name) },
  requested: name, addRet: addRet, beforeCount: beforeCount, afterCount: afterCount,
  added: (afterCount > beforeCount), components: afterNames, error: err,
  note: '以 clip.components 回读数量/名称为准；参数需下一步用 pr.clip.inspect 查清楚再写'
};
