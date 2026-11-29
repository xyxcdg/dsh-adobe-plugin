// verify-pr-actions.mjs —— Premiere 动作库静态自测（不需要 Premiere 在跑）
// 判据：①8 个动作齐 ②每个模板能拼成可解析的 ES3 脚本体 ③参数预检能挡住错误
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
ok('PR 动作数 = 8', PR_ACTIONS.length === 8, `实际 ${PR_ACTIONS.length}`);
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

// 4. 每个模板体都调用 PR_HELPERS 里的助手（说明依赖注入成立）
for (const a of PR_ACTIONS) {
  const body = fs.readFileSync(path.join(PR_ACTION_DIR, a.file), 'utf8');
  const usesHelper = /__pr(Seq|EnsureItem|ApplyInOut|Num|IsArr|InList)/.test(body) || a.name === 'pr.seq.info';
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

// 7. es3Literal 安全：U+2028/2029 不会破坏脚本
const tricky = buildPrActionCode('pr.seq.markers', { times: [1], name: 'a\u2028b\u2029c' });
ok('U+2028/2029 被转义', tricky.indexOf('a\u2028b') < 0 && tricky.indexOf('\\u2028') >= 0);
ok('含 U+2028 的脚本仍可解析', parses(tricky) === null, parses(tricky));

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
