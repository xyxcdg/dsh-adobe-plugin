#!/usr/bin/env node
/**
 * verify-index.mjs — R4 v1.16 新增能力离线自测：adobe_guide action=index 只读检索索引。
 * 不启动任何 Adobe 应用、不写生产数据；测试前后对 state/ 与 logs/ 做 sha256 快照并断言未变。
 * 用法：node verify-index.mjs  → 全绿 exit 0；任一失败 exit 1。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0; const fails = [];
function ok(name, cond, detail) { if (cond) { pass++; } else { fail++; fails.push(name + (detail ? ' :: ' + detail : '')); console.error('  FAIL ' + name + (detail ? ' :: ' + detail : '')); } }
function hashTree(root) {
  const out = {};
  const walk = (d) => {
    let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out[path.relative(root, p).replace(/\\/g, '/')] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
  };
  walk(root);
  return out;
}
const STATE_DIR = path.join(HERE, 'state');
const LOG_DIR = path.join(HERE, 'logs');
const before = JSON.stringify({ state: hashTree(STATE_DIR), logs: hashTree(LOG_DIR) });
// 隔离：仅建一个临时目录证明测试不依赖工作目录（adobe 无状态目录 env 覆盖，生产数据只读 + 哈希断言兜底）
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adobe-index-r4-'));

const { buildAdobeIndex, BOUNDARIES } = await import('./lib/guide.js');
const { listActions } = await import('./lib/actions.js');
const { listPrActions } = await import('./lib/pr-actions.js');
const { listPsActions } = await import('./lib/ps-actions.js');
const { listGenres } = await import('./lib/genre-presets.js');
const { toolDefinitions } = await import('./lib/core.js');

const catalog = {
  ae: listActions(), pr: listPrActions(), ps: listPsActions(),
  genres: listGenres(), boundaries: BOUNDARIES,
  tools: toolDefinitions.map((t) => t.name),
};

// 1) 全量索引
const all = buildAdobeIndex(catalog, {});
ok('全量索引 ok=true / action=index', all.ok === true && all.action === 'index');
ok('动作总数 64+29+20=113', all.counts && all.counts.actions === 113, JSON.stringify(all.counts));
ok('默认 limit=50 且 truncated=true', all.items.length === 50 && all.truncated === true && all.total === 113, `items=${all.items.length} total=${all.total}`);
ok('工具名 20 个随索引返回', Array.isArray(all.tools) && all.tools.length === 20);
ok('流派 3 个随索引返回', all.genres.length === 3, JSON.stringify(all.genres.map((g) => g.id)));
ok('边界全部返回且带 verified', all.boundaries.length === BOUNDARIES.length && all.boundaries.every((b) => typeof b.verified === 'boolean'), `boundaries=${all.boundaries.length}`);
const comp = all.items.find((it) => it.app === 'ae' && it.name === 'comp.create');
ok('索引条目保留 params 键与 required', !!comp && comp.params.includes('width') && comp.params.includes('name') && Array.isArray(comp.required));

// 2) app / query / limit 过滤
const ps = buildAdobeIndex(catalog, { app: 'ps' });
ok('app=ps 只含 20 个 PS 动作', ps.counts.actions === 20 && ps.items.every((it) => it.app === 'ps') && ps.genres.length === 0, JSON.stringify(ps.counts));
const pr = buildAdobeIndex(catalog, { app: 'pr' });
ok('app=pr 只含 29 个 PR 动作', pr.counts.actions === 29 && pr.items.every((it) => it.app === 'pr'));
const q1 = buildAdobeIndex(catalog, { query: 'chroma' });
ok('query=chroma 命中 keying.chroma', q1.total >= 1 && q1.items.some((it) => it.name === 'keying.chroma'), `total=${q1.total}`);
const q2 = buildAdobeIndex(catalog, { app: 'pr', query: 'EXPORT' });
ok('query 大小写不敏感 + app 联合过滤', q2.items.length >= 1 && q2.items.every((it) => it.app === 'pr') && q2.items.some((it) => it.name === 'pr.seq.export'), `total=${q2.total}`);
const q3 = buildAdobeIndex(catalog, { query: 'no-such-action-xyz' });
ok('无命中返回空列表 total=0', q3.ok === true && q3.total === 0 && q3.items.length === 0 && q3.truncated === false);
const lim = buildAdobeIndex(catalog, { limit: 3 });
ok('limit=3 生效', lim.items.length === 3 && lim.shown === 3 && lim.truncated === true);
const cap = buildAdobeIndex(catalog, { limit: 999 });
ok('limit 上限 200 且总数 113 不截断', cap.items.length === 113 && cap.truncated === false);
const bad = buildAdobeIndex(catalog, { app: 'au' });
ok('非法 app 返回 ok=false 与清晰错误', bad.ok === false && /未知 app/.test(bad.error || ''));

// 3) 边界 / 流派检索
const bp = buildAdobeIndex(catalog, { query: 'puppet', detail: 'brief' });
ok('边界检索 puppet 命中 ae-no-puppet-pin 且 verified', bp.boundaries.some((b) => b.id === 'ae-no-puppet-pin' && b.verified === true), JSON.stringify(bp.boundaries.map((b) => b.id)));
ok('brief 边界文本被截短（<=181 字符）', bp.boundaries.every((b) => b.text.length <= 181));
const bf = buildAdobeIndex(catalog, { query: 'puppet', detail: 'full' });
ok('full 边界文本为全文（>180 字符）', bf.boundaries.some((b) => b.id === 'ae-no-puppet-pin' && b.text.length > 180));
const gp = buildAdobeIndex(catalog, { app: 'ae', query: '广告' });
ok('流派检索 ad 命中', gp.genres.some((g) => g.id === 'ad'), JSON.stringify(gp.genres.map((g) => g.id)));

// 4) 工具定义 schema 与真实 execute 路径（离线，不启动 Adobe）
const def = toolDefinitions.find((t) => t.name === 'adobe_guide');
ok('adobe_guide action enum 含 index', !!def && def.parameters.properties.action.enum.includes('index'));
ok('adobe_guide 新增 query/limit 参数', !!def && !!def.parameters.properties.query && !!def.parameters.properties.limit);
ok('adobe_guide 描述提到 index', !!def && /action=index/.test(def.description));
const outStr = await def.execute({ action: 'index', app: 'pr', query: 'export', limit: 4 });
let out = null; try { out = JSON.parse(outStr); } catch { /* ignore */ }
ok('execute(action=index) 返回可解析 JSON', !!out && out.ok === true && out.action === 'index', String(outStr).slice(0, 120));
ok('execute 联合过滤正确（PR/export/limit4）', !!out && out.app === 'pr' && out.counts.actions === 29 && out.items.length <= 4 && out.items.every((it) => it.app === 'pr') && out.items.some((it) => it.name === 'pr.seq.export'));
const badStr = await def.execute({ action: 'index', app: 'au' });
let badOut = null; try { badOut = JSON.parse(badStr); } catch { /* ignore */ }
ok('execute 非法 app 走 ok=false 而非抛错', !!badOut && badOut.ok === false);

// 5) 生产数据哈希未变
const after = JSON.stringify({ state: hashTree(STATE_DIR), logs: hashTree(LOG_DIR) });
ok('生产数据哈希未变（state/ 与 logs/）', before === after);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }

console.log(`verify-index: PASS ${pass} / FAIL ${fail}`);
if (fail) { console.error(fails.join('\n')); process.exitCode = 1; }
