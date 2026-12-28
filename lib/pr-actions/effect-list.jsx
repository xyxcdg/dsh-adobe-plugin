// pr.effect.list — 列出本机 Premiere 可添加的效果名（qe 名称）
var media = (String(__P.media || 'video').toLowerCase() === 'audio') ? 'audio' : 'video';
var limit = __prNum(__P.limit, 500);
var match = __prLc(__P.match);
var qseq = __prQe();
if (!qseq) throw new Error('qe DOM 不可用：当前 Premiere 没暴露效果清单');
var arr = null;
try { arr = (media === 'audio' ? qe.project.getAudioEffectList() : qe.project.getVideoEffectList()); } catch (e) { arr = null; }
if (!arr) throw new Error('拿不到 ' + media + ' 效果清单');
var total = arr.length;
var names = [];
for (var i = 0; i < arr.length; i++) {
  var nm = String(arr[i]);
  if (match && __prLc(nm).indexOf(match) < 0) continue;
  if (names.length >= limit) break;
  names.push(nm);
}
return { ok: true, media: media, total: total, count: names.length, truncated: (names.length >= limit && total > names.length), effects: names, note: '这些是 qe 的显示名，可直接填 pr.effect.add.name；同名项可能指向不同内置效果' };