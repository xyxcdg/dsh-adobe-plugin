/**
 * lib/interop.js — Adobe 跨程序联动（AE ↔ PR ↔ PS）
 *
 * 只负责「生成可在目标程序里执行的 ExtendScript / 交付计划」；真正执行由 core 里
 * 现成的 aeRun / prRun 完成，避免循环依赖。
 *
 * 能力矩阵（如实）：
 *   - PSD → AE 分层：AE ImportOptions 以「合成-裁剪图层」导入，图层直接进 comp（脚本可靠）
 *   - AE → PR：Dynamic Link 无法脚本化建立；脚本层走「AE 渲染中间件 mp4 → PR importFiles+建序列」（可靠、可无人值守）
 *   - PR → AE：PR 序列导出中间件（或 FCPXML），AE importFile 导入
 *   - 素材互通：三方以文件为桥，零拷贝共享
 */

import { RULES, APP_ROLES, PIPELINES, rulesPayload } from './rules.js';

export { rulesPayload };

export function interopPlan() {
  return {
    ok: true,
    apps: ['After Effects', 'Premiere Pro', 'Photoshop'],
    matrix: [
      { path: 'PSD → AE 分层', action: 'psd2ae', how: 'AE app.project.importFile(ImportOptions, COMP_CROPPED_LAYERS)：PSD 每层按裁剪尺寸进 comp', reliable: true },
      { path: 'AE → PR', action: 'ae2pr', how: '①Dynamic Link（GUI 手工，脚本无法自动建立）②AE aerender 出中间件 mp4 → PR importFiles + createNewSequenceFromClips（自动可靠）', reliable: 'via-render' },
      { path: 'PR → AE', action: 'pr2ae', how: 'PR 序列先导出中间件（或 FCPXML 交换文件），AE importFile 导入', reliable: 'via-render' },
      { path: '素材互通', action: 'link', how: 'PS PSD / AE 渲染 / PR 导出文件在三程序间以文件为桥', reliable: true },
    ],
    notes: ['Dynamic Link 无脚本接口；以「渲染中间件」替代，效果等价且可无人值守', 'psd2ae 是最可靠的非渲染类联动，优先用它把 PS 图层搬进 AE'],
    rules: RULES,
    appRoles: APP_ROLES,
    pipelines: PIPELINES,
  };
}

function fwd(p) { return String(p || '').replace(/\\/g, '/'); }

export function buildPsd2Ae(psdPath) {
  const p = fwd(psdPath);
  if (!p) return null;
  return `
var f = new File(${JSON.stringify(p)});
if (!f.exists) throw new Error('PSD 不存在: ' + f.fsName);
var io = new ImportOptions(f);
io.importAs = ImportAsType.COMP_CROPPED_LAYERS;
var imported = app.project.importFile(io);
var names = [];
if (imported && imported.numLayers) { for (var i = 1; i <= imported.numLayers; i++) names.push(imported.layer(i).name); }
return { ok: true, comp: imported ? imported.name : null, layerCount: names.length, layers: names.slice(0, 40) };
`;
}

export function buildAe2Pr(mediaPath, opts) {
  const p = fwd(mediaPath);
  if (!p) return null;
  const seqName = (opts && opts.seqName) || 'AE_导入序列';
  return `
var mediaPath = ${JSON.stringify(p)};
var f = new File(mediaPath);
if (!f.exists) throw new Error('中间件不存在: ' + mediaPath);
var proj = app.project;
var root = proj.rootItem;
var bin = proj.getInsertionBin();
var imported = root.importFiles([mediaPath], true, bin, false);
if (!imported || !imported.length) throw new Error('导入失败: ' + mediaPath);
var seq = null;
try { seq = proj.createNewSequenceFromClips(${JSON.stringify(seqName)}, imported, root); } catch (e) { seq = null; }
return { ok: true, importedCount: imported.length, sequence: seq ? seq.name : null };
`;
}

export function buildPr2Ae(mediaPath) {
  const p = fwd(mediaPath);
  if (!p) return null;
  return `
var f = new File(${JSON.stringify(p)});
if (!f.exists) throw new Error('文件不存在: ' + f.fsName);
var io = new ImportOptions(f);
var it = app.project.importFile(io);
return { ok: true, imported: it ? it.name : null, type: it ? String(it.type) : null };
`;
}
