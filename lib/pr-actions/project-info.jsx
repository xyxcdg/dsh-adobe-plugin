// pr.project.info — 工程总览（只读）：路径/序列/素材树
var maxItems = __prNum(__P.maxItems, 200);
var out = {
  ok: true, projectPath: '', projectName: '', activeSequence: null,
  sequences: [], items: [], counts: { bins: 0, media: 0, truncated: 0 }
};
try { out.projectPath = String(app.project.path); } catch (e0) {}
try { out.projectName = String(app.project.name); } catch (e1) {}
try { out.sequences = __prSeqList(); } catch (e2) {}
try {
  var active = app.project.activeSequence;
  if (active) out.activeSequence = { name: String(active.name), sequenceID: String(active.sequenceID), endSec: __prSeqEndSec(active) };
} catch (e3) {}
function __walkItem(it, depth, prefix) {
  if (!it) return;
  if (out.items.length >= maxItems) { out.counts.truncated++; return; }
  var name = '';
  try { name = String(it.name); } catch (e) {}
  var kids = null, isBin = false;
  try { kids = it.children; if (kids && typeof kids.numItems === 'number') isBin = true; } catch (e2) {}
  var rec = { index: out.items.length, name: name, type: (isBin ? 'bin' : 'media'), depth: depth, parent: prefix };
  try { if (it.isSequence && it.isSequence()) rec.type = 'sequence'; } catch (e3) {}
  try { var mp = it.getMediaPath(); if (mp) rec.mediaPath = String(mp); } catch (e4) {}
  if (isBin) out.counts.bins++; else out.counts.media++;
  out.items.push(rec);
  if (isBin && kids) {
    for (var i = 0; i < kids.numItems; i++) {
      if (out.items.length >= maxItems) { out.counts.truncated++; break; }
      var ch = null;
      try { ch = kids[i]; } catch (e5) {}
      __walkItem(ch, depth + 1, prefix + '/' + name);
    }
  }
}
try {
  var root = app.project.rootItem;
  var top = root.children;
  for (var i = 0; i < top.numItems; i++) __walkItem(top[i], 0, '');
} catch (eRoot) { out.rootError = String(eRoot); }
return out;