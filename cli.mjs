#!/usr/bin/env node
/* cli.mjs — @local/adobe 的命令行入口。
 *
 * 不依赖 DSH 宿主，直接复用 lib/core.js（与插件工具同一套代码）：
 *   node cli.mjs status [--deep]
 *   node cli.mjs ae-script <file.jsx> [--quit] [--timeout ms]
 *   node cli.mjs ps-script <file.jsx> [--quit] [--timeout ms]
 *   node cli.mjs pr-script <file.jsx> [--timeout ms]
 *   node cli.mjs ae-render <project.aep> [--comp name] [--output path] [--start n] [--end n] [--step n]
 *   node cli.mjs qc <video.mp4> [--roi x,y,w,h] [--samples 1.2,1.4|1.2:a,1.4:b] [--out report.json]
 *   node cli.mjs qc --project p.aep [--comp name] ...
 *   node cli.mjs run <ae|ps|pr> <file.jsx> [--quit] [--timeout ms]
 *   node cli.mjs actions                      # 列出 26 个高层动作及参数
 *   node cli.mjs action <name> [--params '<json>'] [--dry-run] [--no-undo] [--quit] [--timeout ms]
 *   node cli.mjs inspect [--comp name] [--depth 1|2|3] [--max-layers n] [--no-keys] [--timeout ms]
 *   node cli.mjs tools                        # 打印已注册的工具清单
 *
 * 输出统一为 JSON（stdout），退出码：0 成功 / 1 失败。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  adobeStatus,
  aeRun,
  aeAction,
  aeInspect,
  psRun,
  prRun,
  aeRender,
  aeQc,
  toolDefinitions,
  log,
} from './lib/core.js';
import { listActions } from './lib/actions.js';
import { nativeAction } from './lib/native.js';
import { cepAction } from './lib/cep.js';
import { sourceAction } from './lib/source.js';
import { directorAction } from './lib/director.js';
import { psAction, prAction, adobeGuideAction, ensurePrRunning } from './lib/core.js';

function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { opt[key] = next; i++; }
      else { opt[key] = true; }
    } else { pos.push(a); }
  }
  return { pos, opt };
}

function readCode(p) {
  if (!p) throw new Error('缺少脚本文件路径');
  const abs = path.resolve(p);
  if (!fs.existsSync(abs)) throw new Error('脚本文件不存在: ' + abs);
  return fs.readFileSync(abs, 'utf8');
}

function num(v) { return v === undefined ? undefined : Number(v); }

function parseParams(v) {
  if (v === undefined || v === true) return {};
  const s = String(v).trim();
  if (!s) return {};
  // 允许直接传文件路径，便于参数很长时落盘
  if (s.startsWith('@')) {
    const f = s.slice(1);
    if (!fs.existsSync(f)) throw new Error('参数文件不存在: ' + f);
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  }
  return JSON.parse(s);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, opt } = parseArgs(rest);

  switch (cmd) {
    case 'status': {
      return await adobeStatus(!!opt.deep);
    }
    case 'ae-script': {
      const code = readCode(pos[0]);
      return await aeRun({ code, timeoutMs: num(opt.timeout), quit: !!opt.quit });
    }
    case 'ps-script': {
      const code = readCode(pos[0]);
      return await psRun({ code, timeoutMs: num(opt.timeout), quit: !!opt.quit });
    }
    case 'pr-script': {
      const code = readCode(pos[0]);
      return await prRun({ code, timeoutMs: num(opt.timeout), python: opt.python });
    }
    case 'ae-render': {
      return await aeRender({
        project: pos[0],
        comp: opt.comp,
        compIndex: num(opt.compIndex),
        output: opt.output,
        startFrame: num(opt.start),
        endFrame: num(opt.end),
        frameStep: num(opt.step),
        omTemplate: opt.om,
        rsTemplate: opt.rs,
        continueRender: !!opt.continueRender,
        timeoutMs: num(opt.timeout),
      });
    }
    case 'qc': {
      // 两种用法：qc <video> 直接质检成片；qc --project p.aep --comp x 现渲再质检。
      // samples 支持 "1.2,1.4" 或 "1.2:半闭,1.4:全闭"（后者会在图上打标签）。
      const args = {};
      if (pos[0]) args.video = pos[0];
      if (typeof opt.project === 'string') args.project = opt.project;
      if (typeof opt.comp === 'string') args.comp = opt.comp;
      if (opt.compIndex != null) args.compIndex = num(opt.compIndex);
      if (opt.start != null) args.startFrame = num(opt.start);
      if (opt.end != null) args.endFrame = num(opt.end);
      if (opt.step != null) args.frameStep = num(opt.step);
      if (typeof opt.om === 'string') args.omTemplate = opt.om;
      if (opt.timeout != null) args.timeoutMs = num(opt.timeout);
      if (typeof opt.roi === 'string') {
        const [x, y, w, h] = opt.roi.split(',').map(Number);
        if ([x, y, w, h].some((v) => !Number.isFinite(v))) throw new Error('--roi 需为 x,y,w,h 四个数字（归一化 0~1）');
        args.roi = { x, y, w, h };
      }
      if (typeof opt.samples === 'string') {
        args.samples = opt.samples.split(',').filter(Boolean).map((s) => {
          const i = s.indexOf(':');
          if (i < 0) return Number(s);
          const t = Number(s.slice(0, i));
          return { t, label: s.slice(i + 1) };
        }).filter((s) => (typeof s === 'number' ? Number.isFinite(s) : Number.isFinite(s.t)));
      }
      if (!args.video && !args.project) throw new Error('用法: node cli.mjs qc <video> [--roi x,y,w,h] [--samples 1.2:a,1.4:b] [--no-auto-samples] | qc --project p.aep --comp name');
      if (opt['auto-samples'] != null && opt['auto-samples'] !== true) args.autoSamples = !/^(0|false|off|no)$/i.test(String(opt['auto-samples']));
      if (opt['no-auto-samples'] === true) args.autoSamples = false;
      const r = await aeQc(args);
      if (typeof opt.out === 'string') fs.writeFileSync(opt.out, JSON.stringify(r, null, 2), 'utf8');
      return r;
    }
    case 'run': {
      const app = pos[0];
      const code = readCode(pos[1]);
      if (app === 'ae') return await aeRun({ code, timeoutMs: num(opt.timeout), quit: !!opt.quit });
      if (app === 'ps') return await psRun({ code, timeoutMs: num(opt.timeout), quit: !!opt.quit });
      if (app === 'pr') return await prRun({ code, timeoutMs: num(opt.timeout), python: opt.python });
      throw new Error('未知 app: ' + app + '（应为 ae|ps|pr）');
    }
    case 'actions': {
      return { ok: true, count: listActions().length, actions: listActions() };
    }
    case 'action': {
      const name = pos[0];
      const stepsArg = opt.steps;
      if (!name && !stepsArg) throw new Error('缺少动作名（node cli.mjs actions 可列出全部）或 --steps @chain.json');
      return await aeAction({
        name,
        params: parseParams(opt.params),
        steps: stepsArg ? parseParams(stepsArg) : undefined,
        stopOnError: opt['stop-on-error'] === true ? true : undefined,
        project: typeof opt.project === 'string' ? opt.project : undefined,
        save: opt.save === true,
        saveAs: typeof opt['save-as'] === 'string' ? opt['save-as'] : undefined,
        dryRun: !!opt['dry-run'],
        noUndo: !!opt['no-undo'],
        undoLabel: typeof opt['undo-label'] === 'string' ? opt['undo-label'] : undefined,
        timeoutMs: num(opt.timeout),
        quit: !!opt.quit,
      });
    }
    case 'inspect': {
      return await aeInspect({
        comp: opt.comp,
        depth: num(opt.depth),
        maxLayers: num(opt['max-layers']),
        keyframes: !opt['no-keys'],
        props: typeof opt.props === 'string' ? opt.props.split(',') : undefined,
        project: typeof opt.project === 'string' ? opt.project : undefined,
        timeoutMs: num(opt.timeout),
      });
    }
    case 'tools': {
      return { ok: true, count: toolDefinitions.length, tools: toolDefinitions.map((t) => ({ name: t.name, description: t.description })) };
    }
    case 'native': {
      const action = pos[0];
      if (!action) throw new Error('用法: node cli.mjs native <probe|scan|verify|plan> [target|dir|paths] [选项]');
      const args = { action };
      if (typeof opt.target === 'string') args.target = opt.target;
      else if (pos[1]) args.target = pos[1];
      if (typeof opt.dir === 'string') args.dir = opt.dir;
      if (typeof opt.paths === 'string') args.paths = opt.paths.split(',');
      else if (Array.isArray(opt.paths)) args.paths = opt.paths;
      if (opt.strict === true) args.strict = true;
      if (opt.recursive === true) args.recursive = true;
      if (opt.max != null) args.max = num(opt.max);
      if (opt.bpm != null) args.bpm = num(opt.bpm);
      if (opt.offset != null) args.offset = num(opt.offset);
      if (opt.duration != null) args.duration = num(opt.duration);
      if (opt['beat-step'] != null) args.beatStep = num(opt['beat-step']);
      if (typeof opt.sources === 'string') args.sources = opt.sources.split(',');
      if (typeof opt.license === 'string') args.license = opt.license;
      if (opt['allow-edited'] === true) args.allowEdited = true;
      if (typeof opt['auth-note'] === 'string') args.authNote = opt['auth-note'];
      if (opt.python != null) args.python = opt.python;
      return await nativeAction(args);
    }
    case 'clip-quality': {
      const video = pos[0];
      if (!video) throw new Error('用法: node cli.mjs clip-quality <video.mp4> [--audio-json f] [--wav f] [--max sec] [--ref f] [--out f] [--python exe]');
      const __dir = path.dirname(fileURLToPath(import.meta.url));
      const runner = path.join(__dir, 'tools', 'clip-quality', 'run.mjs');
      const args = [runner, video];
      if (typeof opt['audio-json'] === 'string') args.push('--audio-json', opt['audio-json']);
      if (typeof opt.wav === 'string') args.push('--wav', opt.wav);
      if (opt.max != null) args.push('--max', String(opt.max));
      if (typeof opt.ref === 'string') args.push('--ref', opt.ref);
      if (typeof opt.out === 'string') args.push('--out', opt.out);
      if (typeof opt.python === 'string') args.push('--python', opt.python);
      const r = spawnSync(process.execPath, args, { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
      if (r.status !== 0) throw new Error('clip-quality 失败: ' + ((r.stderr || '') + (r.stdout || '')).slice(-1600));
      try { return JSON.parse(r.stdout); } catch { return { ok: true, raw: r.stdout }; }
    }
    case 'cep': {
      const action = pos[0] || 'list';
      const a = { action };
      if (typeof opt.source === 'string') a.source = opt.source;
      if (typeof opt.id === 'string') a.id = opt.id;
      if (typeof opt.name === 'string') a.name = opt.name;
      if (typeof opt.version === 'string') a.version = opt.version;
      if (typeof opt.menu === 'string') a.menu = opt.menu;
      if (typeof opt.hosts === 'string') a.hosts = opt.hosts.split(',');
      if (typeof opt.size === 'string') a.size = opt.size.split(',').map(Number);
      if (typeof opt['out-dir'] === 'string') a.outDir = opt['out-dir'];
      if (typeof opt.backup === 'string') a.backup = opt.backup;
      if (opt.apply === true) a.apply = true;
      return await cepAction(a);
    }
    case 'source': {
      const action = pos[0] || 'guide';
      const a = { action };
      if (typeof opt.file === 'string') a.file = opt.file;
      if (typeof opt.dir === 'string') a.dir = opt.dir;
      if (typeof opt.bgm === 'string') a.bgm = opt.bgm;
      if (typeof opt.line === 'string') a.line = opt.line;
      if (typeof opt['breath-sec'] === 'string') a.breathSec = Number(opt['breath-sec']);
      if (typeof opt.max === 'string') a.max = Number(opt.max);
      return await sourceAction(a);
    }
    case 'director': {
      const action = pos[0] || 'brief';
      const a = { action };
      if (typeof opt.idea === 'string') a.idea = opt.idea;
      if (typeof opt['target-duration'] === 'string') a.targetDuration = Number(opt['target-duration']);
      if (typeof opt.candidates === 'string') a.candidates = opt.candidates.startsWith('@') ? JSON.parse(fs.readFileSync(opt.candidates.slice(1),'utf8')) : JSON.parse(opt.candidates);
      if (typeof opt.needs === 'string') a.needs = JSON.parse(opt.needs);
      if (typeof opt.picks === 'string') a.picks = opt.picks.startsWith('@') ? JSON.parse(fs.readFileSync(opt.picks.slice(1),'utf8')) : JSON.parse(opt.picks);
      if (typeof opt.bgm === 'string') a.bgm = opt.bgm;
      if (typeof opt.line === 'string') a.line = opt.line;
      if (typeof opt['peak-offset'] === 'string') a.peakOffsetSec = Number(opt['peak-offset']);
      if (typeof opt.shots === 'string') a.shots = opt.shots.startsWith('@') ? JSON.parse(fs.readFileSync(opt.shots.slice(1),'utf8')) : JSON.parse(opt.shots);
      if (typeof opt['target-duration-sec'] === 'string') a.targetDurationSec = Number(opt['target-duration-sec']);
      if (typeof opt['breath-sec'] === 'string') a.breathSec = Number(opt['breath-sec']);
      if (typeof opt['bgm-peak'] === 'string') a.bgmPeakSec = Number(opt['bgm-peak']);
      if (typeof opt['line-start'] === 'string') a.lineStartSec = Number(opt['line-start']);
      return await directorAction(a);
    }
    case 'guide': {
      const action = pos[0] || 'overview';
      if (action === 'ensure') {
        return await ensurePrRunning({
          waitMs: opt['wait-ms'] != null ? num(opt['wait-ms']) : undefined,
          autoStart: !opt['no-autostart'],
          timeoutMs: opt.timeout != null ? num(opt.timeout) : undefined,
        });
      }
      const a = { action };
      if (typeof opt.detail === 'string') a.detail = opt.detail;
      if (typeof opt.app === 'string') a.app = opt.app;
      if (typeof opt['actions-for'] === 'string') a.actionsFor = opt['actions-for'].split(',');
      return await adobeGuideAction(a);
    }
    case 'ps-action': {
      const a = {};
      if (pos[0]) a.name = pos[0];
      if (typeof opt.params === 'string') a.params = opt.params.startsWith('@') ? JSON.parse(fs.readFileSync(opt.params.slice(1), 'utf8')) : JSON.parse(opt.params);
      if (typeof opt.steps === 'string') a.steps = opt.steps.startsWith('@') ? JSON.parse(fs.readFileSync(opt.steps.slice(1), 'utf8')) : JSON.parse(opt.steps);
      if (opt['stop-on-error'] === false) a.stopOnError = false;
      if (opt['dry-run']) a.dryRun = true;
      if (opt.timeout != null) a.timeoutMs = num(opt.timeout);
      if (opt.quit) a.quit = true;
      return await psAction(a);
    }
    case 'pr-action': {
      const a = {};
      if (pos[0]) a.name = pos[0];
      if (typeof opt.params === 'string') a.params = opt.params.startsWith('@') ? JSON.parse(fs.readFileSync(opt.params.slice(1), 'utf8')) : JSON.parse(opt.params);
      if (typeof opt.steps === 'string') a.steps = opt.steps.startsWith('@') ? JSON.parse(fs.readFileSync(opt.steps.slice(1), 'utf8')) : JSON.parse(opt.steps);
      if (opt['stop-on-error'] === false) a.stopOnError = false;
      if (opt['dry-run']) a.dryRun = true;
      if (opt.timeout != null) a.timeoutMs = num(opt.timeout);
      if (typeof opt.python === 'string') a.python = opt.python;
      return await prAction(a);
    }
    case undefined:
    case '-h':
    case '--help':
    case 'help':
      return {
        usage: [
          'node cli.mjs status [--deep]',
          'node cli.mjs cep <list|status|debug|scaffold|install|uninstall|restore> [选项]',
          'node cli.mjs ae-script <file.jsx> [--quit] [--timeout ms]',
          'node cli.mjs ps-script <file.jsx> [--quit] [--timeout ms]',
          'node cli.mjs pr-script <file.jsx> [--timeout ms]',
          'node cli.mjs ae-render <project.aep> [--comp name] [--output path] [--start n] [--end n] [--step n]',
          'node cli.mjs qc <video> [--roi x,y,w,h] [--samples 1.2:a,1.4:b] [--auto-samples|--no-auto-samples] [--out report.json]',
          'node cli.mjs qc --project p.aep [--comp name] [--start n] [--end n] [--step n] [--om 模板] [--roi x,y,w,h] [--samples 1.2:a,1.4:b] [--out report.json]',
          'node cli.mjs run <ae|ps|pr> <file.jsx> [--quit] [--timeout ms]',
          "node cli.mjs actions",
          "node cli.mjs action <name> [--params '<json>'|--params @file.json] [--dry-run] [--no-undo] [--quit] [--timeout ms]",
          'node cli.mjs inspect [--comp name] [--depth 1|2|3] [--max-layers n] [--no-keys] [--timeout ms]',
          'node cli.mjs clip-quality <video.mp4> [--audio-json f] [--wav f] [--max sec] [--ref f] [--out f] [--python exe]',
          'node cli.mjs native <probe|scan|verify|plan> [target|dir] [--paths a,b] [--strict] [--recursive] [--max n] [--bpm n] [--offset s] [--duration s] [--beat-step n] [--sources a,b] [--license lic.json] [--allow-edited] [--auth-note "说明"] [--python exe]',
          'node cli.mjs source <guide|probe|value|measure|align> [--file f] [--dir d] [--bgm f] [--line f] [--breath-sec s] [--max n]',
          'node cli.mjs director <brief|pick|assemble|critique> [--idea "..."] [--target-duration s] [--candidates @f.json] [--picks @f.json] [--bgm f] [--line f] [--shots @f.json]',
          'node cli.mjs guide [overview|boundaries|ensure] [--detail brief|full] [--app ae|ps|pr] [--actions-for ae,ps,pr] [--no-autostart] [--wait-ms n]',
          'node cli.mjs ps-action <name> [--params @f.json] [--steps @f.json] [--dry-run]',
          'node cli.mjs pr-action <name> [--params @f.json] [--steps @f.json] [--dry-run]',
          'node cli.mjs tools',
        ],
      };
    default:
      throw new Error('未知命令: ' + cmd + '（用 --help 查看用法）');
  }
}

main()
  .then((r) => { process.stdout.write(JSON.stringify(r, null, 2) + '\n'); process.exit(r && r.ok === false ? 1 : 0); })
  .catch((e) => {
    try { log('cli error: ' + (e && e.stack || e)); } catch {}
    process.stdout.write(JSON.stringify({ ok: false, error: String((e && e.message) || e) }, null, 2) + '\n');
    process.exit(1);
  });
