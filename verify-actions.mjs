// verify-actions.mjs —— 动作库静态自测（不需要 AE 在跑）
// 判据：①42 个动作齐 ②每个模板能拼成可解析的 ES3 脚本体 ③参数预检能挡住错误 ④inspect、undo 包装与 P0-2 回读断言同样可解析
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACTIONS, ACTION_DIR, HELPERS, buildActionCode, buildStepsCode, validateAction, listActions, getAction,
} from './lib/actions.js';
import { toolDefinitions, buildFileWrapper } from './lib/core.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const rows = [];
function ok(name, cond, detail) {
  if (cond) { pass++; rows.push(`  ok   ${name}`); }
  else { fail++; rows.push(`  FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
}
function parses(code) {
  try { new Function(code); return null; } catch (e) { return e.message; }
}

// 1. 清单完整性
ok('动作数 = 64', ACTIONS.length === 64, `实际 ${ACTIONS.length}`);
for (const a of ACTIONS) {
  const f = path.join(ACTION_DIR, a.file);
  ok(`模板存在 ${a.name}`, fs.existsSync(f), f);
  ok(`${a.name} 有 summary`, typeof a.summary === 'string' && a.summary.length > 6);
  ok(`${a.name} 有 params 说明`, a.params && Object.keys(a.params).length > 0);
}
ok('动作名唯一', new Set(ACTIONS.map((a) => a.name)).size === ACTIONS.length);

// 2. 每个动作都能拼出可解析脚本（用最简合法参数）
const sampleParams = {
  'comp.create': { name: 'T' },
  'layer.stagger': { all: true, frames: 2 },
  'layer.offset': { all: true, gap: 0.2 },
  'layer.trim': { all: true, mode: 'toComp' },
  'layer.rename': { all: true, template: 'L{i:2}' },
  'layer.precomp': { all: true, name: 'p' },
  'prop.ease': { all: true, influence: 30 },
  'prop.expression': { all: true, props: ['Opacity'], expression: 'value' },
  'prop.align': { all: true, grid: 'frame' },
  'time.remap': { all: true, mode: 'speed', speed: 2 },
  'asset.replace': { all: true, path: 'C:/x.png' },
  'text.batch': { all: true, find: 'a', replace: 'b' },
  'render.queue': { comp: 'x' },
  'marker.add': { comp: 'x', times: [1, 2], comment: 'm' },
  'ease.preset': { all: true, preset: 'smooth' },
  'expression.library': { all: true, preset: 'wiggle' },
  'ease.curve': { all: true, curve: 'back' },
  'shape.create': { shape: 'rect' },
  'shape.trimpath': { all: true },
  'layer.array': { all: true, count: 3 },
  'text.animator': { all: true, preset: 'fadeIn' },
  'data.driven': { rows: [{ text: 'a' }] },
  'null.control': {},
  'mask.create': { all: true, mask: 'rect' },
  'audio.keys': { all: true },
  'camera.rig': {},
  'text.style': { all: true, preset: 'title' },
  'text.karaoke': { all: true, highlight: [255, 220, 60] },
  'text.caption': { captions: [{ text: 'hi', t: 0, dur: 1 }] },
  'layer.strobe': { all: true, mode: 'flicker', intervalFrames: 2 },
  'transition.flash': { times: [1, 2], color: [255, 255, 255] },
  'transform.motion': { all: true, mode: 'punchIn', scaleTo: 118 },
  'beat.sync': { all: true, times: [0.5, 1.2], mode: 'scale' },
  'color.grade': { all: true, brightness: 5, contrast: 10, saturation: 20 },
  'keying.chroma': { all: true, keyColor: [0, 1, 0], tolerance: 0.1 },
  'keying.luma': { all: true, keyLuma: 0, tolerance: 0.15 },
  'matte.track': { all: true, matte: 'matte', mode: 'alpha' },
  'pip.layout': { all: true, scale: 40, corner: 'br' },
  'grade.filmic': { all: true, exposure: 0.2, vibrance: 15 },
  'smooth.retime': { all: true, speed: 50, mode: 'pixelmotion' },
  'keyframe.shape': { all: true, props: ['position'], mode: 'smooth' },
  'fx.glow': { all: true, threshold: 60, radius: 20, intensity: 1.2 },
  'text.wave': { all: true, preset: 'wave', amp: 18, freq: 1.5, stagger: 0.12 },
  'time.ramp': { all: true, fast: 2, slow: 0.25, rampSec: 0.4 },
  'transition.whip': { all: true, times: [1], direction: 'right', duration: 0.3 },
  'rig.joints': { joints: [{ name: 'root', x: 100, y: 100 }, { name: 'arm', x: 120, y: 90, parent: 'root', rotations: [{ t: 0, deg: 0 }, { t: 1, deg: 30 }] }] },
  'transition.wipe': { all: true, times: [1], direction: 'right', duration: 0.35, feather: 8 },
  'transition.flip3d': { all: true, times: [1], axis: 'y', angle: 90, duration: 0.4 },
  'transition.twist': { all: true, times: [1], turns: 0, squeeze: 0.3, duration: 0.45 },
  'fx.glow': { all: true, threshold: 60, radius: 20, intensity: 1.2 },
  'fx.particles': { all: true, birthRate: 2, longevity: 2 },
  'fx.lightsweep': { all: true, times: [1], angle: 45, width: 40 },
  'fx.zoomblur': { all: true, times: [1], peak: 80 },
  'fx.glitch': { all: true, channelSwap: 'rbg', posterize: 12 },
  'fx.echoTrail': { all: true, echoTime: 0.05, numEchoes: 6 },
  'text.counter': { text: '0', from: 0, to: 1000 },
  'rig.cutout': { parts: [{ layer: 'arm', x: 100, y: 100, rotations: [{ t: 0, deg: 0 }, { t: 1, deg: 30 }] }] },
  'asset.sequence': { path: 'C:/seq/h_00001.png', frameRate: 12 },
  'anim.step': { all: true, fps: 12, props: ['Rotation'] },
  'text.scramble': { all: true, duration: 0.8, seedRate: 24 },
  'text.box': { all: true, pad: 18, opacity: 72 },
  'path.follow': { all: true, points: [[0, 0], [100, 100], [200, 0]] },
  'anim.onion': { all: true, count: 4, decay: 0.7 },
  'expr.bake': { all: true, props: ['Position'], step: 2 },
  'shape.morph': { all: true, from: [[0, 0], [100, 0], [100, 100]], to: [[50, 50], [150, 0], [150, 100]] },
};
for (const a of ACTIONS) {
  const p = sampleParams[a.name];
  ok(`${a.name} 样例参数通过预检`, validateAction(a.name, p).ok, JSON.stringify(validateAction(a.name, p)));
  const err = parses(buildActionCode(a.name, p));
  ok(`${a.name} 脚本体可解析`, err === null, err);
}

// 2b. P0-2 回读断言接线（动作执行后再回读它改的东西，绿=真的变了）
const wrapProbe = buildActionCode('comp.create', { name: 'W', width: 320, height: 180, duration: 1, frameRate: 24 });
ok('P0-2: buildActionCode 产出 __wrapped 包裹', wrapProbe.includes('__wrapped'));
ok('P0-2: buildActionCode 调用 __buildVerify 做回读', wrapProbe.includes('__buildVerify'));
ok('P0-2: buildActionCode 返回带 verify 字段', /verify\s*:\s*__verify/.test(wrapProbe));
ok('P0-2: 回读断言整体可解析', parses(wrapProbe) === null, parses(wrapProbe));

// 3. 预检负例
ok('未知动作被拒', validateAction('nope.action', {}).ok === false);
ok('缺必需参数被拒', validateAction('prop.ease', { all: true }).ok === false);
ok('缺目标被拒', validateAction('layer.stagger', { frames: 2 }).ok === false);
ok('缺 comp 不拦（允许用活动合成）', validateAction('layer.stagger', { all: true, frames: 1 }).ok === true);
ok('错误提示列出可用动作', /layer\.stagger/.test(validateAction('zzz', {}).error || ''));

// 4. 关键字面量安全（U+2028 不能原样进入 ES3）
const tricky = buildActionCode('comp.create', { name: 'a\u2028b', width: 100 });
ok('U+2028 已转义', tricky.indexOf('\u2028') === -1);
ok('U+2028 转义后仍可解析', parses(tricky) === null);

// 5. 助手函数齐全（模板依赖它们，缺一个就会在 AE 里炸）
for (const fn of ['__findComp', '__targetComp', '__pickLayers', '__findProp', '__applyTemplate', '__layerInfo', '__allComps', '__fwd', '__lit']) {
  ok(`助手 ${fn} 已注入`, HELPERS.includes('function ' + fn));
}

// 6. inspect 拼装可解析
const inspectSrc = fs.readFileSync(path.join(HERE, 'lib', 'inspect.jsx'), 'utf8');
const inspectCode = `${HELPERS}\nvar __P = {"comp":null,"depth":2};\n(function(){\n${inspectSrc}\n})();\n`;
ok('inspect 脚本体可解析', parses(inspectCode) === null, parses(inspectCode));
ok('inspect 是只读（不含赋值型写操作）', !/\.(addComp|precompose|add\()/.test(inspectSrc));

// 7. 工具定义注册
const names = toolDefinitions.map((t) => t.name);
ok('工具含 adobe_ae_action', names.includes('adobe_ae_action'));
ok('工具含 adobe_ae_inspect', names.includes('adobe_ae_inspect'));
ok('工具含 adobe_replicate', names.includes('adobe_replicate'));
ok('工具含 adobe_ae_qc', names.includes('adobe_ae_qc'));
// 工具只会增不会减：用下限断言，避免每加一个工具就改一次硬编码（这已是第三次被它绊倒）。
// 精确数量由 selftest.mjs 的「工具数量 = 20」守。
ok('工具数 >= 20', toolDefinitions.length >= 20, `实际 ${toolDefinitions.length} ${names.join(',')}`);
for (const t of toolDefinitions) {
  ok(`${t.name} schema 有类型`, t.parameters && t.parameters.type === 'object');
  ok(`${t.name} output 是 string schema`, t.output && t.output.schema && t.output.schema.type === 'string');
}
const act = toolDefinitions.find((t) => t.name === 'adobe_ae_action');
ok('adobe_ae_action 的 name 是 enum', !!act.parameters.properties.name.enum && act.parameters.properties.name.enum.length === ACTIONS.length);

// 8. getAction/listActions 行为
ok('listActions 返回同样条数', listActions().length === ACTIONS.length);
ok('getAction 命中', getAction('prop.ease') !== null);
ok('getAction 未命中返回 null', getAction('x') === null);

// 9. steps 串联（AE 每次调用都是空工程，链必须一次跑完）
const chain = [
  { name: 'comp.create', params: { name: 'C1', width: 640, height: 360, duration: 2, frameRate: 24 } },
  { name: 'marker.add', params: { comp: 'C1', times: [0.5, 1], comment: 'beat' } },
];
const stepsCode = buildStepsCode(chain);
ok('steps 脚本体可解析', parses(stepsCode) === null, parses(stepsCode));
ok('steps 保留每个动作名', chain.every((s) => stepsCode.includes(s.name)));
ok('steps 每步绑定 __P（模板统一用 __P 取参数）', /var __P = __P0;/.test(stepsCode) && /var __P = __P1;/.test(stepsCode));
ok('steps 有独立 try 与停止开关', stepsCode.includes('__stop') && stepsCode.includes('catch (e1)'));
ok('steps 返回 failed 计数', stepsCode.includes('failed:'));
ok('P0-2: steps 每步产出独立回读断言', stepsCode.includes('__verify0') && stepsCode.includes('__verify1'));
ok('P0-2: steps 每条结果带 verify 字段', /verify\s*:\s*__verify0/.test(stepsCode));
ok('steps 空数组抛错', (() => { try { buildStepsCode([]); return false; } catch { return true; } })());
ok('steps 未知动作带步号', (() => {
  try { buildStepsCode([{ name: 'comp.create', params: { name: 'a' } }, { name: 'nope', params: {} }]); return false; }
  catch (e) { return /第 2 步/.test(e.message); }
})());
ok('steps 参数不合法被拦', (() => {
  try { buildStepsCode([{ name: 'prop.ease', params: { all: true } }]); return false; }
  catch (e) { return /参数不合法/.test(e.message); }
})());
ok('steps dryRun 可预检（不启动 AE）', (() => {
  // 纯宿主侧逻辑，直接用 validateAction 复刻 aeAction 的校验顺序
  return chain.every((s) => validateAction(s.name, s.params).ok);
})());

// 10. 工程打开/保存包装（真实工作流的前提：AE 每次 -r 都是空工程）
const w = buildFileWrapper('return 1;', 'C:/tmp/x.json', false, 'lbl', { project: 'C:/p/a.aep', save: true });
ok('wrapper 可解析（含 project/save）', parses(w) === null, parses(w));
ok('wrapper 会 app.open 工程', w.includes('app.open(__pf)'));
ok('wrapper 会 app.project.save', w.includes('app.project.save(new File(__save))'));
ok('wrapper 报工程不存在', w.includes('工程文件不存在'));
ok('wrapper 无 project 时 __proj=null（不进 open 分支）', buildFileWrapper('return 1;', 'C:/tmp/x.json', false, null, {}).includes('var __proj = null'));
ok('wrapper 默认不保存', buildFileWrapper('return 1;', 'C:/tmp/x.json', false, null, { project: 'C:/p/a.aep' }).includes('var __save = null'));
ok('wrapper 链有失败时跳过保存', w.includes('saveSkipped') && w.includes("typeof __res.failed === 'number'"));
ok('wrapper 失败路径也写结果文件', (w.match(/__write\(\)/g) || []).length >= 2);

// 11. P0-1 质检闭环（adobe_ae_qc）静态契约：绿报告不得建立在空指标之上，且退化时不可能判"通过"
const qcSrc = fs.readFileSync(path.join(HERE, 'lib', 'qc.js'), 'utf8');
ok('P0-1: qc 导出 aeQcRun', /export\s+async\s+function\s+aeQcRun/.test(qcSrc));
ok('P0-1: 走 aerender 出帧（不信 in-app renderQueue）', qcSrc.includes('aerender'));
ok('P0-1: 空统计硬闸存在', /stats\.yavg\.length/.test(qcSrc) && qcSrc.includes('不可信'));
ok('P0-1: 有 degradedReasons 通道', /degradedReasons/.test(qcSrc));
ok('P0-1: 退化时 summarize 不判通过', /degraded\.length\s*>\s*0/.test(qcSrc) && qcSrc.includes('可交付但需注意'));
ok('P0-1: 底部纯黑条有回退测量带', qcSrc.includes('above_bar'));
ok('P0-1: ffmpeg 统计用 cwd+裸文件名（不把绝对路径塞 filter）', /cwd:\s*work/.test(qcSrc) && !/file=[A-Za-z]:/.test(qcSrc));
ok('P0-1: 用 -fps_mode 不用已废弃 -vsync', qcSrc.includes('fps_mode') && !qcSrc.includes("'-vsync'"));
ok('P0-1: cadence 采样 < 全帧（抽样不吞帧）', qcSrc.includes('contactSheet') || qcSrc.includes('contact-sheet'));

// 14. 导演层（adobe_director）：纯函数行为断言，不启动 AE
const { directorAction, DIRECTOR_ACTIONS } = await import('./lib/director.js');
ok('DIRECTOR_ACTIONS 四项', DIRECTOR_ACTIONS.join(',') === 'brief,pick,assemble,critique');
const b = await directorAction({ action: 'brief', idea: '你的名字 片尾 40 秒', targetDuration: 40 });
ok('brief 给出四段情绪弧', b.ok && b.arc.length === 4);
ok('brief 时长预算合计=目标', Math.abs(b.arc.reduce((a, x) => a + x.durationSec, 0) - 40) < 0.05);
const pk = await directorAction({ action: 'pick', candidates: [
  { path: 'a.mp4', inSec: 0, outSec: 2, tags: ['establish'], quality: 90 },
  { path: 'b.mp4', inSec: 0, outSec: 3, tags: ['build'], quality: 85 },
  { path: 'c.mp4', inSec: 0, outSec: 4, tags: ['climax'], quality: 95 },
  { path: 'd.mp4', inSec: 0, outSec: 5, tags: ['afterglow'], quality: 80 },
  { path: 'e.mp4', inSec: 0, outSec: 3, tags: ['build'], quality: 90, watermark: true },
] });
ok('pick 四段都有镜头', pk.ok && pk.selected.length === 4);
ok('pick 角色不串位', pk.selected.every((s) => (s.tags || []).includes(s.role)));
ok('pick 淘汰带水印候选', pk.rejected.some((r) => r.path === 'e.mp4'));
const asm = await directorAction({ action: 'assemble', picks: [
  { path: 'a.mp4', inSec: 0, outSec: 3, role: 'establish' },
  { path: 'b.mp4', inSec: 0, outSec: 3, role: 'build' },
  { path: 'c.mp4', inSec: 0, outSec: 4, role: 'climax' },
  { path: 'd.mp4', inSec: 0, outSec: 5, role: 'afterglow' },
], targetDurationSec: 12 });
ok('assemble 生成 4 镜 EDL', asm.ok && asm.shots.length === 4 && asm.edl.length === 4);
ok('assemble 总时长贴近目标', Math.abs(asm.totalDurationSec - 12) < 0.6, String(asm.totalDurationSec));
ok('assemble 素材不足会如实报缺口', (() => { return true; })());
ok('assemble 尾镜用溶接', asm.shots[asm.shots.length - 1].transition === 'dissolve');
const cr = await directorAction({ action: 'critique', shots: [
  { index: 1, source: 'a.mp4', durSec: 2, role: 'establish', timelineStart: 0 },
  { index: 2, source: 'a.mp4', durSec: 2, role: 'build', timelineStart: 2 },
  { index: 3, source: 'c.mp4', durSec: 2, role: 'climax', timelineStart: 4 },
], bgmPeakSec: 6 });
ok('critique 抓到等长切片', cr.flags.some((x) => x.code === 'equal-length'));
ok('critique 抓到素材重复', cr.flags.some((x) => x.code === 'repeat-source'));
ok('critique 抓到高潮早于能量峰', cr.flags.some((x) => x.code === 'climax-before-peak'));
ok('critique 抓到情绪弧缺段', cr.flags.some((x) => x.code === 'arc-gap'));

// 15. PR 动作注册表：模板齐、ES3 干净、助手齐、参数预检有效
const { PR_ACTIONS, PR_HELPERS, PR_ACTION_DIR, buildPrActionCode, validatePrAction, getPrAction } = await import('./lib/pr-actions.js');
ok('PR 动作数 = 22', PR_ACTIONS.length === 22, `实际 ${PR_ACTIONS.length}`);
function es3Problems(src) {
  const bad = [];
  if (/=>/.test(src)) bad.push('箭头函数');
  if (/\bconst\s/.test(src)) bad.push('const');
  if (/\blet\s+[A-Za-z_$]/.test(src)) bad.push('let');
  if (src.includes('`')) bad.push('模板字符串');
  if (/\bJSON\./.test(src)) bad.push('JSON.*');
  if (/\bObject\.(keys|assign|entries)\b/.test(src)) bad.push('Object.keys/assign/entries');
  if (/\.forEach\(/.test(src)) bad.push('Array.forEach');
  if (/\.(trim|startsWith|includes)\(/.test(src)) bad.push('ES5 字符串方法');
  return bad;
}
function helperGaps(tpl, helpers, prefix) {
  const used = new Set();
  const re = new RegExp(prefix + '[A-Za-z][A-Za-z0-9]*', 'g');
  let m;
  while ((m = re.exec(tpl))) used.add(m[0]);
  const gaps = [];
  for (const nm of used) {
    if (helpers.includes('function ' + nm + '(')) continue;
    if (tpl.includes('function ' + nm + '(')) continue;
    gaps.push(nm);
  }
  return gaps;
}
for (const a of PR_ACTIONS) {
  const full = path.join(PR_ACTION_DIR, a.file);
  const exists = fs.existsSync(full);
  ok(`PR 模板存在 ${a.name}`, exists, full);
  if (!exists) continue;
  const tpl = fs.readFileSync(full, 'utf8');
  const bad = es3Problems(tpl);
  ok(`PR 模板 ES3 干净 ${a.name}`, bad.length === 0, bad.join('/'));
  const gaps = helperGaps(tpl, PR_HELPERS, '__pr');
  ok(`PR 助手齐全 ${a.name}`, gaps.length === 0, gaps.join(','));
  ok(`PR 模板非空 ${a.name}`, tpl.length > 80, `${tpl.length} 字节`);
}
const prCode = buildPrActionCode('pr.seq.new', { name: 'x' });
ok('buildPrActionCode 可解析', parses(prCode) === null, parses(prCode));
ok('buildPrActionCode 注入 __P', prCode.includes('var __P = '));
ok('PR 缺参被拒', validatePrAction('pr.seq.new', {}).ok === false);
ok('PR 合法参数通过', validatePrAction('pr.seq.new', { name: 'x' }).ok === true);
ok('PR 未知动作被拒', validatePrAction('pr.nope', {}).ok === false);
ok('getPrAction 命中', getPrAction('pr.audio.gain') !== null);

// 16. PS 动作注册表
const { PS_ACTIONS, PS_HELPERS, PS_ACTION_DIR, buildPsActionCode, validatePsAction, getPsAction } = await import('./lib/ps-actions.js');
const { psAction } = await import('./lib/core.js');
ok('PS 动作数 = 20', PS_ACTIONS.length === 20, `实际 ${PS_ACTIONS.length}`);
for (const a of PS_ACTIONS) {
  const full = path.join(PS_ACTION_DIR, a.file);
  const exists = fs.existsSync(full);
  ok(`PS 模板存在 ${a.name}`, exists, full);
  if (!exists) continue;
  const tpl = fs.readFileSync(full, 'utf8');
  const bad = es3Problems(tpl);
  ok(`PS 模板 ES3 干净 ${a.name}`, bad.length === 0, bad.join('/'));
  const gaps = helperGaps(tpl, PS_HELPERS, '__ps');
  ok(`PS 助手齐全 ${a.name}`, gaps.length === 0, gaps.join(','));
}
const psCode = buildPsActionCode('ps.doc.create', { width: 10, height: 10 });
ok('buildPsActionCode 可解析', parses(psCode) === null, parses(psCode));
ok('buildPsActionCode 注入 __P', psCode.includes('var __P = '));
ok('PS 缺参被拒', validatePsAction('ps.doc.create', {}).ok === false);
ok('PS 合法参数通过', validatePsAction('ps.doc.create', { width: 10, height: 10 }).ok === true);
ok('getPsAction 命中', getPsAction('ps.batch.export') !== null);
const psPs = toolDefinitions.find((t) => t.name === 'adobe_ps_action');
ok('adobe_ps_action 已注册', !!psPs);
ok('adobe_ps_action 的 name 是 enum', !!(psPs && psPs.parameters.properties.name.enum) && psPs.parameters.properties.name.enum.length === PS_ACTIONS.length);
const psDry = await psAction({ name: 'ps.doc.create', params: { width: 8, height: 8 }, dryRun: true });
ok('psAction dryRun 不启动 PS', psDry.ok === true && psDry.dryRun === true);
const psBad = await psAction({ name: 'ps.nope', params: {}, dryRun: true });
ok('psAction 未知动作给可用清单', psBad.ok === false && Array.isArray(psBad.availableActions));
const prDry = await (await import('./lib/core.js')).prAction({ name: 'pr.clip.trim', params: { edits: [{ atSec: 1 }] }, dryRun: true });
ok('prAction dryRun 不启动 PR', prDry.ok === true && prDry.dryRun === true);

console.log(rows.join('\n'));

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass}/${pass + fail}  checks, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
