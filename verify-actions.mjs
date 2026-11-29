// verify-actions.mjs —— 动作库静态自测（不需要 AE 在跑）
// 判据：①26 个动作齐 ②每个模板能拼成可解析的 ES3 脚本体 ③参数预检能挡住错误 ④inspect 与 undo 包装同样可解析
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
ok('动作数 = 42', ACTIONS.length === 42, `实际 ${ACTIONS.length}`);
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
};
for (const a of ACTIONS) {
  const p = sampleParams[a.name];
  ok(`${a.name} 样例参数通过预检`, validateAction(a.name, p).ok, JSON.stringify(validateAction(a.name, p)));
  const err = parses(buildActionCode(a.name, p));
  ok(`${a.name} 脚本体可解析`, err === null, err);
}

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
for (const fn of ['__findComp', '__targetComp', '__pickLayers', '__findProp', '__applyTemplate', '__layerInfo', '__allComps', '__fwd']) {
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
ok('工具数 = 10', toolDefinitions.length === 10, `实际 ${toolDefinitions.length} ${names.join(',')}`);
for (const t of toolDefinitions) {
  ok(`${t.name} schema 有类型`, t.parameters && t.parameters.type === 'object');
  ok(`${t.name} output 是 string schema`, t.output && t.output.schema && t.output.schema.type === 'string');
}
const act = toolDefinitions.find((t) => t.name === 'adobe_ae_action');
ok('adobe_ae_action 的 name 是 enum', !!act.parameters.properties.name.enum && act.parameters.properties.name.enum.length === 42);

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
ok('wrapper 链有失败时跳过保存', w.includes('saveSkipped') && w.includes("typeof __out.result.failed === 'number'"));
ok('wrapper 失败路径也写结果文件', (w.match(/__write\(\)/g) || []).length >= 2);

console.log(rows.join('\n'));
console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass}/${pass + fail}  checks, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
