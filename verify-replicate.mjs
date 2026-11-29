// verify-replicate.mjs —— 复刻引擎 + adobe_replicate 工具注册 的离线自检（不启动 AE / 不跑 ffmpeg）
// 覆盖：模块导出、四个 action 分支、未知 action 负例、build JSX 可解析(ES3)、模板落盘与 list、toolDefinitions 注册形状。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { replicateAction, replicateRebuild, replicateList, TEMPLATES_DIR } from './lib/replicate.js';
import { toolDefinitions } from './lib/core.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; }
  else { fail++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
}

// ---- 合成一条最小手法档案
const profile = {
  label: 'unit_fixture',
  media: { duration: 4.0, fps: 30, width: 1280, height: 720 },
  rhythm: { cpm: { '0.20': 120 }, n_cuts: 4, intervals: { median: 0.5 }, strobe: { ratio: 0.1 } },
  audio: { bpm: 120 },
  beatAlign: { hitRatio: 0.5 },
  technique: { paceLabel: '快', editStyle: ['短镜堆叠'], energyShape: 'peak', colorMood: '紫→红' },
  color: { flash_times: [1.0, 2.0] },
  shotPlan: [
    { index: 0, start: 0.0, end: 0.5, dur: 0.5 },
    { index: 1, start: 0.5, end: 1.0, dur: 0.5 },
    { index: 2, start: 1.0, end: 1.5, dur: 0.5 },
    { index: 3, start: 1.5, end: 4.0, dur: 2.5 },
  ],
};

// ---- 1. list 空/非空都返回数组
ok('replicateList 返回数组', Array.isArray(replicateList()));

// ---- 2. 未知 action 负例
const bad = await replicateAction({ action: 'nope' });
ok('未知 action 报错', bad.ok === false && /未知 action/.test(bad.error || ''), JSON.stringify(bad));

// ---- 3. analyze 缺 video 负例
const noVideo = await replicateAction({ action: 'analyze' });
ok('analyze 缺 video 报错', noVideo.ok === false && /缺少 video/.test(noVideo.error || ''), JSON.stringify(noVideo));

// ---- 4. rebuild 缺 profile 负例
const noProfile = await replicateAction({ action: 'rebuild' });
ok('rebuild 缺 profile 报错', noProfile.ok === false && /缺少 profile/.test(noProfile.error || ''), JSON.stringify(noProfile));

// ---- 5. rebuild 正常路径（无素材目录 → 用占位路径），产物存在且 JSX 可解析
const rb = await replicateRebuild({ profile, compName: '复刻_单元测试', fps: 30 });
ok('rebuild ok', rb.ok === true, JSON.stringify(rb.error || rb.hint));
ok('rebuild 输出 jsx 存在', rb.jsx && fs.existsSync(rb.jsx));
ok('rebuild 输出 plan 存在', rb.plan && fs.existsSync(rb.plan));
ok('rebuild shots 数一致', rb.shots === profile.shotPlan.length);
const jsx = fs.readFileSync(rb.jsx, 'utf8');
let parsed = true, perr = '';
try { new Function(jsx); } catch (e) { parsed = false; perr = String(e && e.message || e); }
ok('build JSX 可解析(ES3)', parsed, perr);
ok('JSX 含合成创建', /addComp\(/.test(jsx));
ok('JSX 含素材导入', /importFile\(/.test(jsx));
ok('JSX 含逐镜铺时间线', /__PLAN/.test(jsx) && /lay\.inPoint/.test(jsx));
ok('JSX 含白闪分支', /addSolid\(\[1, 1, 1\]/.test(jsx) || /flashTimes/.test(jsx));
ok('JSX 含 Vibrance 调色', /ADBE Vibrance/.test(jsx));

// ---- 6. plan JSON 结构
const plan = JSON.parse(fs.readFileSync(rb.plan, 'utf8'));
ok('plan.compName 正确', plan.compName === '复刻_单元测试', plan.compName);
ok('plan.plan 长度一致', Array.isArray(plan.plan) && plan.plan.length === profile.shotPlan.length);

// ---- 7. save 落模板 + list 可见
const sv = await replicateAction({ action: 'save', profile, templateId: 'unit-test-tpl' });
ok('save ok', sv.ok === true && !!sv.dir, JSON.stringify(sv.error || sv));
ok('save 有 profile.json', fs.existsSync(path.join(sv.dir, 'profile.json')));
ok('save 有 README.md', fs.existsSync(path.join(sv.dir, 'README.md')));
const listed = replicateList();
ok('list 能看到新模板', listed.some((t) => t.templateId === sv.templateId));
// 清理模板目录，避免污染 state
try { fs.rmSync(sv.dir, { recursive: true, force: true }); } catch { /* ignore */ }

// ---- 8. 清理 tmp 产物
for (const f of [rb.jsx, rb.plan]) { try { fs.unlinkSync(f); } catch { /* ignore */ } }

// ---- 9. 工具注册形状
const t = toolDefinitions.find((x) => x.name === 'adobe_replicate');
ok('toolDefinitions 含 adobe_replicate', !!t);
if (t) {
  ok('adobe_replicate schema 是 object', t.parameters && t.parameters.type === 'object');
  ok('adobe_replicate output 是 string', t.output && t.output.schema && t.output.schema.type === 'string');
  const en = (t.parameters.properties.action || {}).enum || [];
  ok('action 枚举 4 项', en.length === 4 && ['analyze', 'rebuild', 'save', 'list'].every((x) => en.includes(x)), JSON.stringify(en));
  ok('adobe_replicate 无 project 字段', !('project' in (t.parameters.properties || {})));
}
ok('工具总数 = 10', toolDefinitions.length === 10, String(toolDefinitions.length));

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'} ${pass}/${pass + fail}, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
