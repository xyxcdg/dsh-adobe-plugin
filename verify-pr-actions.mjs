// verify-pr-actions.mjs —— Premiere 动作库静态自测（不需要 Premiere 在跑）
// 判据：①29 个动作齐 ②每个模板能拼成可解析的 ES3 脚本体 ③参数预检能挡住错误
//       ④steps 串联可拼接 ⑤core.js 已把 adobe_pr_action 注册进工具表（enum 长度=动作数）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PR_ACTIONS, PR_ACTION_DIR, PR_HELPERS, buildPrActionCode, buildPrStepsCode,
  validatePrAction, listPrActions, getPrAction,
} from './lib/pr-actions.js';
import { toolDefinitions } from './lib/core.js';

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
ok('PR 动作数 = 29', PR_ACTIONS.length === 29, `实际 ${PR_ACTIONS.length}`);
for (const a of PR_ACTIONS) {
  const f = path.join(PR_ACTION_DIR, a.file);
  ok(`模板存在 ${a.name}`, fs.existsSync(f), f);
  ok(`${a.name} 有 summary`, typeof a.summary === 'string' && a.summary.length > 6);
  ok(`${a.name} 有 params 说明`, a.params && Object.keys(a.params).length > 0);
  ok(`${a.name} 有 required 数组`, Array.isArray(a.required));
}
ok('PR 动作名唯一', new Set(PR_ACTIONS.map((a) => a.name)).size === PR_ACTIONS.length);
ok('PR 动作名全部带 pr. 前缀', PR_ACTIONS.every((a) => a.name.indexOf('pr.') === 0));

// 2. 每个动作都能拼出可解析脚本（用最简合法参数）
const sampleParams = {
  'pr.seq.build': { name: 'S', clips: [{ file: 'C:/a.mp4' }] },
  'pr.seq.place': { clips: [{ file: 'C:/a.mp4', start: 0 }] },
  'pr.seq.markers': { times: [1, 2] },
  'pr.beat.markers': { bpm: 120 },
  'pr.seq.autocut': { times: [1, 2] },
  'pr.seq.transition': { times: [1, 2] },
  'pr.seq.export': { output: 'C:/out.mp4' },
  'pr.seq.info': {},
  'pr.seq.exportPresets': {},
  'pr.seq.exportFrame': { output: 'C:/frame.png', atSec: 1 },
  'pr.seq.xml': { output: 'C:/seq.xml' },
  'pr.seq.new': { name: 'S2', clips: [{ file: 'C:/a.mp4' }] },
  'pr.seq.open': { name: 'S' },
  'pr.seq.import': { files: ['C:/a.mp4'] },
  'pr.seq.settings': { width: 1920 },
  'pr.seq.caption': { srt: 'C:/a.srt' },
  'pr.clip.trim': { edits: [{ atSec: 1, inSec: 0, outSec: 2 }] },
  'pr.clip.remove': { times: [1] },
  'pr.clip.speed': { targets: [{ index: 0, speed: 2 }] },
  'pr.clip.disable': { targets: [{ index: 0 }] },
  'pr.audio.gain': { track: 0, db: -6, fadeInSec: 0.2, fadeOutSec: 0.5 },
  'pr.project.save': {},
  'pr.project.info': { maxItems: 20 },
  'pr.clip.inspect': { track: 0, index: 0 },
  'pr.clip.transform': { edits: [{ index: 0, opacity: 80, position: [0.5, 0.5], scale: 110, rotation: 5 }] },
  'pr.clip.prop': { component: 'motion', property: 'rotation', value: 10 },
  'pr.clip.keyframes': { component: 'opacity', property: 'opacity', keys: [{ atSec: 0, value: 100 }, { atSec: 1, value: 0 }] },
  'pr.effect.list': { media: 'video', match: 'blur' },
  'pr.effect.add': { name: '高斯模糊', index: 0 },
};
for (const a of PR_ACTIONS) {
  const p = sampleParams[a.name];
  ok(`${a.name} 有样例参数`, p !== undefined);
  const v = validatePrAction(a.name, p);
  ok(`${a.name} 样例参数通过预检`, v.ok, JSON.stringify(v));
  const err = parses(buildPrActionCode(a.name, p));
  ok(`${a.name} 模板可解析为 ES3 函数体`, err === null, err);
}

// 3. 参数预检能挡住错误
ok('未知动作被挡', validatePrAction('pr.nope', {}).ok === false);
ok('未知动作错误里列出可用名', /pr\.seq\.build/.test(validatePrAction('pr.nope', {}).error));
ok('缺必填被挡（build 缺 name）', validatePrAction('pr.seq.build', { clips: [] }).ok === false);
ok('缺必填被挡（beat 缺 bpm）', validatePrAction('pr.beat.markers', {}).ok === false);
ok('缺必填被挡（export 缺 output）', validatePrAction('pr.seq.export', {}).ok === false);

ok('可选参数的动作空参通过（info）', validatePrAction('pr.seq.info', {}).ok === true);
ok('缺必填被挡（clip.transform 缺 edits）', validatePrAction('pr.clip.transform', {}).ok === false);
ok('缺必填被挡（clip.keyframes 缺 keys）', validatePrAction('pr.clip.keyframes', { property: 'opacity' }).ok === false);
ok('缺必填被挡（effect.add 缺 name）', validatePrAction('pr.effect.add', {}).ok === false);

// 4. 每个模板体都调用 PR_HELPERS 里的助手（说明依赖注入成立）
for (const a of PR_ACTIONS) {
  const body = fs.readFileSync(path.join(PR_ACTION_DIR, a.file), 'utf8');
  const usesHelper = /(__pr(Seq|EnsureItem|ApplyInOut|Num|IsArr|InList|Ticks|Time|Track|ClipAt|FindComp|CompProp|CompNames|Qe|FileSize|Bool|SettingsBrief|SeqList|SeqEndSec|ResolveClip|ResolveCP|PropIndex|ValIn|ValOut|ValEq|InterpCode|Lc))/.test(body) || a.name === 'pr.seq.info';
  ok(`${a.name} 使用 PR 助手或为纯检视`, usesHelper);
}
ok('PR_HELPERS 定义 __prSeq', PR_HELPERS.indexOf('function __prSeq') >= 0);
ok('PR_HELPERS 定义 __prEnsureItem', PR_HELPERS.indexOf('function __prEnsureItem') >= 0);

// 5. steps 串联可拼接且可解析
const stepsCode = buildPrStepsCode([
  { name: 'pr.seq.info', params: {} },
  { name: 'pr.beat.markers', params: { bpm: 128 } },
], { stopOnError: true });
ok('steps 代码可解析', parses(stepsCode) === null, parses(stepsCode));
ok('steps 代码包含两条 action', (stepsCode.match(/action:/g) || []).length >= 2);
ok('steps 空数组抛错', (() => { try { buildPrStepsCode([]); return false; } catch (e) { return true; } })());
ok('steps 里含未知动作时抛错', (() => {
  try { buildPrStepsCode([{ name: 'pr.nope', params: {} }]); return false; } catch (e) { return true; }
})());

// 6. buildPrActionCode 对未知动作抛错
ok('buildPrActionCode 未知动作抛错', (() => {
  try { buildPrActionCode('pr.nope', {}); return false; } catch (e) { return true; }
})());

// 7. es3Literal / PR 转义纪律（2026-12-28 实测定案）
// PR 的 eval 通道把每个反斜杠再加一倍，所以生成的 JSX 里一个反斜杠都不能有：
// 路径折成正斜杠，引号/控制字符/U+2028-2029 走 String.fromCharCode。
const BS = String.fromCharCode(92);
const tricky = buildPrActionCode('pr.seq.markers', { times: [1], name: 'a' + String.fromCharCode(8232) + 'b' + String.fromCharCode(8233) + 'c' });
ok('U+2028/2029 不留在脚本里', tricky.indexOf(String.fromCharCode(8232)) < 0 && tricky.indexOf(String.fromCharCode(8233)) < 0);
ok('U+2028/2029 走 fromCharCode', tricky.indexOf('String.fromCharCode(8232)') >= 0 && tricky.indexOf('String.fromCharCode(8233)') >= 0);
ok('含 U+2028 的脚本仍可解析', parses(tricky) === null, parses(tricky));

const withPath = buildPrActionCode('pr.seq.import', { files: ['C:' + BS + 'Users' + BS + 'a b' + BS + 'x.png'] });
ok('Windows 路径参数被折成正斜杠', withPath.indexOf('C:/Users/a b/x.png') >= 0);
ok('含路径的脚本零反斜杠', withPath.indexOf(BS) < 0);

const withQuote = buildPrActionCode('pr.seq.markers', { times: [1], comments: 'a' + String.fromCharCode(34) + 'b' + String.fromCharCode(10) + 'c' });
ok('引号与换行走 fromCharCode', withQuote.indexOf('String.fromCharCode(34)') >= 0 && withQuote.indexOf('String.fromCharCode(10)') >= 0);
ok('含引号换行的脚本仍可解析', parses(withQuote) === null, parses(withQuote));

// 守护：所有模板与助手都不许出现反斜杠字面量（否则 PR 侧语义会变）
const bsFiles = PR_ACTIONS.map((a) => a.file).filter((f) => fs.readFileSync(path.join(PR_ACTION_DIR, f), 'utf8').indexOf(BS) >= 0);
ok('全部 PR 模板零反斜杠', bsFiles.length === 0, bsFiles.join(','));
ok('PR 助手零反斜杠', PR_HELPERS.indexOf(BS) < 0);

// 8. core.js 已注册 adobe_pr_action
const prTool = toolDefinitions.find((t) => t.name === 'adobe_pr_action');
ok('工具表含 adobe_pr_action', !!prTool);
ok('adobe_pr_action 有 execute', prTool && typeof prTool.execute === 'function');
ok('adobe_pr_action name.enum 长度 = PR 动作数',
  !!prTool && prTool.parameters.properties.name.enum.length === PR_ACTIONS.length,
  prTool ? `实际 ${prTool.parameters.properties.name.enum.length}` : 'no tool');
ok('adobe_pr_action steps items enum 长度 = PR 动作数',
  !!prTool && prTool.parameters.properties.steps.items.properties.name.enum.length === PR_ACTIONS.length);
ok('adobe_pr_action 带 python 参数', !!prTool && !!prTool.parameters.properties.python);
ok('adobe_pr_action 不带 project（PR 无此概念）', !!prTool && !prTool.parameters.properties.project);
ok('listPrActions 返回全部', listPrActions().length === PR_ACTIONS.length);
ok('getPrAction 命中 build', !!getPrAction('pr.seq.build'));

console.log(rows.join('\n'));
console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass}/${pass + fail}  checks, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
