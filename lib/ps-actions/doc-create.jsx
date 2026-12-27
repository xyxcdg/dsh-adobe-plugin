// ps.doc.create — 新建文档
var w = Number(__P.width), h = Number(__P.height);
if (!w || !h) throw new Error('width/height 必填（像素）');
var name = String(__P.name == null ? 'untitled' : __P.name);
var res = Number(__P.resolution == null ? 72 : __P.resolution);
__psQuiet();
var bg = String(__P.background == null ? 'white' : __P.background).toLowerCase();
var fill = DocumentFill.WHITE;
if (bg === 'transparent') fill = DocumentFill.TRANSPARENT;
else if (bg === 'black') fill = DocumentFill.BLACK;
var doc = app.documents.add(w, h, res, name, NewDocumentMode.RGB, fill, 1);
var size = __psSize(doc);
return { ok: true, name: String(doc.name), width: size.width, height: size.height, resolution: size.resolution, background: bg, layers: doc.layers.length };
