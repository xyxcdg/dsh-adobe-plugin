#!/usr/bin/env node
/* cli.mjs — @local/adobe 的命令行入口。
 *
 * 不依赖 DSH 宿主，直接复用 lib/core.js：
 *   node cli.mjs status [--deep]
 *   node cli.mjs ae-script <file.jsx> [--quit] [--timeout ms]
 *   node cli.mjs ps-script <file.jsx> [--quit] [--timeout ms]
 *   node cli.mjs pr-script <file.jsx> [--timeout ms]
 *   node cli.mjs ae-render <project.aep> [--comp name] [--output path] [--start n] [--end n] [--step n]
 *   node cli.mjs run <ae|ps|pr> <file.jsx> [--quit] [--timeout ms]
 *   node cli.mjs tools            # 打印已注册的工具清单
 *
 * 输出统一为 JSON（stdout），退出码：0 成功 / 1 失败。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  adobeStatus,
  aeRun,
  psRun,
  prRun,
  aeRender,
  toolDefinitions,
  log,
} from './lib/core.js';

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

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, opt } = parseArgs(rest);

  switch (cmd) {
    case 'status': {
      const r = await adobeStatus(!!opt.deep);
      return r;
    }
    case 'ae-script': {
      const code = readCode(pos[0]);
      return await aeRun(code, { timeoutMs: num(opt.timeout), quit: !!opt.quit });
    }
    case 'ps-script': {
      const code = readCode(pos[0]);
      return await psRun(code, { timeoutMs: num(opt.timeout), quit: !!opt.quit });
    }
    case 'pr-script': {
      const code = readCode(pos[0]);
      return await prRun(code, { timeoutMs: num(opt.timeout), python: opt.python });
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
    case 'run': {
      const app = pos[0];
      const code = readCode(pos[1]);
      if (app === 'ae') return await aeRun(code, { timeoutMs: num(opt.timeout), quit: !!opt.quit });
      if (app === 'ps') return await psRun(code, { timeoutMs: num(opt.timeout), quit: !!opt.quit });
      if (app === 'pr') return await prRun(code, { timeoutMs: num(opt.timeout), python: opt.python });
      throw new Error('未知 app: ' + app + '（应为 ae|ps|pr）');
    }
    case 'tools': {
      return toolDefinitions().map((t) => ({ name: t.name, description: t.description }));
    }
    case undefined:
    case '-h':
    case '--help':
    case 'help':
      return {
        usage: [
          'node cli.mjs status [--deep]',
          'node cli.mjs ae-script <file.jsx> [--quit] [--timeout ms]',
          'node cli.mjs ps-script <file.jsx> [--quit] [--timeout ms]',
          'node cli.mjs pr-script <file.jsx> [--timeout ms]',
          'node cli.mjs ae-render <project.aep> [--comp name] [--output path] [--start n] [--end n] [--step n]',
          'node cli.mjs run <ae|ps|pr> <file.jsx> [--quit] [--timeout ms]',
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
