#!/usr/bin/env node
/* selftest.mjs — @local/adobe 自检脚本。
 *
 *   node selftest.mjs            # 静态/环境自检（不启动任何 Adobe 应用）
 *   node selftest.mjs --deep     # 额外 stat 各 app 可执行文件（体积/mtime）
 *   node selftest.mjs --run ps   # 实跑一次 PS（COM 需已安装 Photoshop 且允许自动化）
 *   node selftest.mjs --run ae   # 实跑一次 AE（-noui -r，会起 AfterFX 进程）
 *   node selftest.mjs --run pr   # 实跑一次 PR（需 pymiere 已 install）
 *
 * 退出码：0 全通过 / 1 有失败项。
 */
import fs from 'node:fs';
import { adobeGuide as listGuide } from './lib/guide.js';
import path from 'node:path';
import {
  PLUGIN_DIR, STATE_DIR, LOG_DIR,
  adobeStatus, aeRun, psRun, prRun, toolDefinitions,
} from './lib/core.js';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
}
function section(t) { results.push({ section: t }); }

async function main() {
  const argv = process.argv.slice(2);
  const deep = argv.includes('--deep');
  const runIdx = argv.indexOf('--run');
  const runApp = runIdx >= 0 ? argv[runIdx + 1] : null;

  section('文件完整性');
  for (const f of ['index.js', 'cordis.patch.yml', 'package.json', 'lib/core.js', 'lib/actions.js', 'lib/qc.js', 'lib/inspect.jsx', 'scripts/ps-runner.ps1', 'scripts/pr-runner.py', 'cli.mjs', 'verify-actions.mjs']) {
    const p = path.join(PLUGIN_DIR, f);
    check('存在 ' + f, fs.existsSync(p), fs.existsSync(p) ? fs.statSync(p).size + ' B' : '缺失');
  }

  section('运行时目录');
  check('STATE_DIR 可用', (() => { try { fs.mkdirSync(STATE_DIR, { recursive: true }); return true; } catch (e) { return e.message; } })());
  check('LOG_DIR 可用', (() => { try { fs.mkdirSync(LOG_DIR, { recursive: true }); return true; } catch (e) { return e.message; } })());

  section('工具定义');
  const defs = typeof toolDefinitions === 'function' ? toolDefinitions() : toolDefinitions;
  const names = defs.map((d) => d.name);
  check('工具数量 = 20', defs.length === 20, defs.length);
  const qcDef = defs.find((d) => d.name === 'adobe_ae_qc');
  check('adobe_ae_qc 支持 video/roi/samples',
    !!(qcDef && qcDef.parameters && qcDef.parameters.properties
      && qcDef.parameters.properties.video && qcDef.parameters.properties.roi && qcDef.parameters.properties.samples && qcDef.parameters.properties.autoSamples)
    && Array.isArray(qcDef.parameters.required) && qcDef.parameters.required.length === 0);
  for (const want of ['adobe_status', 'adobe_ae_script', 'adobe_ae_render', 'adobe_ae_action', 'adobe_ae_inspect', 'adobe_ps_script', 'adobe_pr_script', 'adobe_pr_action', 'adobe_ps_action', 'adobe_run', 'adobe_replicate', 'adobe_gpu', 'adobe_interop', 'adobe_genre', 'adobe_native', 'adobe_cep', 'adobe_source', 'adobe_director', 'adobe_guide']) {
    check('含工具 ' + want, names.includes(want));
  }

  section('动作库');
  try {
    const act = await import('./lib/actions.js');
    const list = act.listActions();
    check('动作数 = 64', list.length === 64, list.length);
    check('默认规格 1920x1080 / 60fps', (() => {
      const src = fs.readFileSync(path.join(act.ACTION_DIR, 'comp-create.jsx'), 'utf8');
      return /width \|\| 1920/.test(src) && /height \|\| 1080/.test(src) && /frameRate \|\| 60/.test(src);
    })(), 'comp-create.jsx 默认值应为 1920/1080/60');
    check('助手函数已内置', act.HELPERS.includes('__targetComp') && act.HELPERS.includes('__pickLayers'));
    const missingTpl = act.ACTIONS.filter((a) => !fs.existsSync(path.join(act.ACTION_DIR, a.file)));
    check('全部模板文件齐全', missingTpl.length === 0, missingTpl.map((a) => a.file).join(','));
    const probe = act.buildActionCode('comp.create', { name: 'selftest' });
    check('buildActionCode 可组装', probe.length > 500 && probe.includes('__P'));
    check('validateAction 拦未知动作', act.validateAction('nope', {}).ok === false);
    const stepsProbe = act.buildStepsCode([{ name: 'comp.create', params: { name: 'a' } }, { name: 'marker.add', params: { comp: 'a', times: [1] } }]);
    check('buildStepsCode 可组装', stepsProbe.includes('__stop') && stepsProbe.includes('marker.add'));
    check('详细自检入口存在（node verify-actions.mjs）', fs.existsSync(path.join(PLUGIN_DIR, 'verify-actions.mjs')));
    const prAct = await import('./lib/pr-actions.js');
    check('PR 动作数 = 22', prAct.listPrActions().length === 22, prAct.listPrActions().length);
    const psAct = await import('./lib/ps-actions.js');
    check('PS 动作数 = 20', psAct.listPsActions().length === 20, psAct.listPsActions().length);
    check('PS/PR 动作注册进工具表', defs.some((d) => d.name === 'adobe_ps_action') && defs.some((d) => d.name === 'adobe_pr_action'));
    check('详细自检入口存在（node verify-ps-actions.mjs）', fs.existsSync(path.join(PLUGIN_DIR, 'verify-ps-actions.mjs')));
    check('详细自检入口存在（node verify-live.mjs 真机冒烟）', fs.existsSync(path.join(PLUGIN_DIR, 'verify-live.mjs')));
    check('能力全景可查（adobe_guide 边界带 verified 标记）', (() => {
      const g = listGuide();
      return !!g && Array.isArray(g.boundaries) && g.boundaries.length >= 15
        && g.boundaries.every((b) => typeof b.verified === 'boolean');
    })(), 'boundaries 应 >= 15 且每条带 verified');
  } catch (e) {
    check('动作库可加载', false, (e && e.message) || e);
  }
  for (const d of defs) {
    const okShape = d && typeof d.execute === 'function' && d.output && d.output.schema;
    check('工具形状合法 ' + (d && d.name), okShape, okShape ? '' : '缺少 execute/output');
  }

  section('应用检测（adobeStatus）');
  let st;
  try {
    st = await adobeStatus(deep);
    check('adobeStatus 返回 ok', st && st.ok === true);
    check('platform', !!st.platform, st.platform);
    for (const k of ['ae', 'ps', 'pr']) {
      const a = st.apps && st.apps[k];
      check('检测 ' + k.toUpperCase(), a && a.found, a && a.found ? (a.version || a.exe) : '未找到');
    }
  } catch (e) {
    check('adobeStatus 执行', false, (e && e.stack) || e);
  }

  if (runApp) {
    section('实跑 --run ' + runApp);
    const probe = 'app.name + " " + (app.version || "")';
    try {
      let r;
      if (runApp === 'ae') r = await aeRun({ code: probe, timeoutMs: 120000 });
      else if (runApp === 'ps') r = await psRun({ code: probe, timeoutMs: 120000 });
      else if (runApp === 'pr') r = await prRun({ code: probe, timeoutMs: 120000 });
      else throw new Error('未知 --run 目标: ' + runApp);
      check('run ' + runApp + ' ok', r && r.ok === true, JSON.stringify(r && (r.error || r.result || r.process || r)).slice(0, 300));
    } catch (e) {
      check('run ' + runApp, false, (e && e.message) || e);
    }
  }

  // 汇总
  const fails = results.filter((r) => r.section === undefined && !r.ok);
  let line = '';
  for (const r of results) {
    if (r.section) { line += '\n== ' + r.section + ' ==\n'; continue; }
    line += (r.ok ? '  PASS ' : '  FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : '') + '\n';
  }
  line += '\n合计: ' + (results.filter((r) => r.section === undefined).length) + ' 项, 失败 ' + fails.length + '\n';
  process.stdout.write(line + '\n');
  process.exit(fails.length === 0 ? 0 : 1);
}

main().catch((e) => {
  process.stdout.write('selftest 崩溃: ' + ((e && e.stack) || e) + '\n');
  process.exit(1);
});


