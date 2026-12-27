// verify-ps-actions.mjs —— Photoshop 动作库静态自测（不需要 Photoshop 在跑）
// 判据：①20 个动作齐 ②每个模板能拼成可解析的脚本 ③参数预检能挡住错误
//       ④steps 串联可拼接 ⑤core.js 已把 adobe_ps_action 注册进工具表（enum 长度=动作数）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PS_ACTIONS, PS_ACTION_DIR, PS_HELPERS, buildPsActionCode, buildPsStepsCode,
  validatePsAction, listPsActions, getPsAction,
} from './lib/ps-actions.js';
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
ok('PS 动作数 = 20', PS_ACTIONS.length === 20, `实际 ${PS_ACTIONS.length}`);
for (const a of PS_ACTIONS) {
  const f = path.join(PS_ACTION_DIR, a.file);
  ok(`模板存在 ${a.name}`, fs.existsSync(f), f);
  ok(`${a.name} 有 summary`, typeof a.summary === 'string' && a.summary.length > 6);
  ok(`${a.name} 有 required 数组`, Array.isArray(a.required));
}
ok('PS 动作名唯一', new Set(PS_ACTIONS.map((a) => a.name)).size === PS_ACTIONS.length);
ok('PS 动作名全部带 ps. 前缀', PS_ACTIONS.every((a) => a.name.indexOf('ps.') === 0));

// 2. 每个动作都能拼出可解析脚本（用最简合法参数）
const sampleParams = {
  'ps.doc.create': { width: 1080, height: 1080, background: 'white' },
  'ps.doc.open': { path: 'C:/a.png' },
  'ps.doc.info': {},
  'ps.doc.resize': { width: 512 },
  'ps.doc.crop': { x: 0, y: 0, w: 100, h: 100 },
  'ps.doc.flatten': {},
  'ps.doc.save': { path: 'C:/out.psd' },
  'ps.layer.list': {},
  'ps.layer.create': { name: 'L1', color: '#ff0000' },
  'ps.layer.text': { contents: 'hello' },
  'ps.layer.style': { styleName: 'Drop Shadow' },
  'ps.select.subject': {},
  'ps.adjust.basic': { brightness: 10, contrast: 5 },
  'ps.export.png': { path: 'C:/a.png' },
  'ps.export.jpg': { path: 'C:/a.jpg', quality: 90 },
  'ps.export.webp': { path: 'C:/a.webp' },
  'ps.export.psd': { path: 'C:/a.psd' },
  'ps.batch.export': { dir: 'C:/in', outDir: 'C:/out' },
  'ps.action.play': { action: 'Action 1' },
  'ps.smart.replace': { layer: 'SO', file: 'C:/new.png' },
};
for (const a of PS_ACTIONS) {
  const p = sampleParams[a.name];
  ok(`${a.name} 有样例参数`, p !== undefined);
  const v = validatePsAction(a.name, p);
  ok(`${a.name} 样例参数通过预检`, v.ok, JSON.stringify(v));
  const err = parses(buildPsActionCode(a.name, p));
  ok(`${a.name} 模板可解析为函数体`, err === null, err);
}

// 3. 参数预检能挡住错误
ok('未知动作被挡', validatePsAction('ps.nope', {}).ok === false);
ok('未知动作错误里列出可用名', /ps\.doc\.create/.test(validatePsAction('ps.nope', {}).error));
ok('缺必填被挡（create 缺 width）', validatePsAction('ps.doc.create', { height: 10 }).ok === false);
ok('缺必填被挡（open 缺 path）', validatePsAction('ps.doc.open', {}).ok === false);
ok('缺必填被挡（smart.replace 缺 file）', validatePsAction('ps.smart.replace', { layer: 'x' }).ok === false);
ok('可选参数的动作空参通过（doc.info）', validatePsAction('ps.doc.info', {}).ok === true);

// 4. 每个模板体都调用 PS_HELPERS 里的助手（说明依赖注入成立）
for (const a of PS_ACTIONS) {
  const body = fs.readFileSync(path.join(PS_ACTION_DIR, a.file), 'utf8');
  ok(`${a.name} 使用 PS 助手`, /__ps[A-Za-z]+/.test(body));
}
ok('PS_HELPERS 定义 __psDoc', PS_HELPERS.indexOf('function __psDoc') >= 0);
ok('PS_HELPERS 定义 __psQuiet', PS_HELPERS.indexOf('function __psQuiet') >= 0);
ok('PS_HELPERS 定义 __psFileSize', PS_HELPERS.indexOf('function __psFileSize') >= 0);
ok('PS_HELPERS 关闭弹窗（displayDialogs=DialogModes.NO）',
  /displayDialogs\s*=\s*DialogModes\.NO/.test(PS_HELPERS));

// 5. steps 串联可拼接且可解析
const stepsCode = buildPsStepsCode([
  { name: 'ps.doc.info', params: {} },
  { name: 'ps.adjust.basic', params: { brightness: 5 } },
], { stopOnError: true });
ok('steps 代码可解析', parses(stepsCode) === null, parses(stepsCode));
ok('steps 代码包含两条 action', (stepsCode.match(/action:/g) || []).length >= 2);
ok('steps 空数组抛错', (() => { try { buildPsStepsCode([]); return false; } catch (e) { return true; } })());
ok('steps 里含未知动作时抛错', (() => {
  try { buildPsStepsCode([{ name: 'ps.nope', params: {} }]); return false; } catch (e) { return true; }
})());
ok('steps 里参数不合法时抛错', (() => {
  try { buildPsStepsCode([{ name: 'ps.doc.open', params: {} }]); return false; } catch (e) { return true; }
})());

// 6. buildPsActionCode 对未知动作抛错
ok('buildPsActionCode 未知动作抛错', (() => {
  try { buildPsActionCode('ps.nope', {}); return false; } catch (e) { return true; }
})());

// 7. es3Literal 安全：U+2028/2029 不会破坏脚本
const tricky = buildPsActionCode('ps.layer.text', { contents: 'a\u2028b\u2029c' });
ok('U+2028/2029 被转义', tricky.indexOf('a\u2028b') < 0 && tricky.indexOf('\\u2028') >= 0);
ok('含 U+2028 的脚本仍可解析', parses(tricky) === null, parses(tricky));

// 8. core.js 已注册 adobe_ps_action
const psTool = toolDefinitions.find((t) => t.name === 'adobe_ps_action');
ok('工具表含 adobe_ps_action', !!psTool);
ok('adobe_ps_action 有 execute', psTool && typeof psTool.execute === 'function');
ok('adobe_ps_action name.enum 长度 = PS 动作数',
  !!psTool && psTool.parameters.properties.name.enum.length === PS_ACTIONS.length,
  psTool ? `实际 ${psTool.parameters.properties.name.enum.length}` : 'no tool');
ok('adobe_ps_action steps items enum 长度 = PS 动作数',
  !!psTool && psTool.parameters.properties.steps.items.properties.name.enum.length === PS_ACTIONS.length);
ok('adobe_ps_action 带 dryRun', !!psTool && !!psTool.parameters.properties.dryRun);
ok('adobe_ps_action 不带 project（PS 无此概念）', !!psTool && !psTool.parameters.properties.project);
ok('listPsActions 返回全部', listPsActions().length === PS_ACTIONS.length);
ok('getPsAction 命中 doc.create', !!getPsAction('ps.doc.create'));

console.log(rows.join('\n'));
console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass}/${pass + fail}  checks, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
