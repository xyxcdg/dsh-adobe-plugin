// verify-live.mjs —— 真机冒烟（不是静态自检，是真跑 Adobe）
//
// 三端各一条最短完整链，每条都以「回读到的真实值」为判据，不看 ok 字段。
//
//   node verify-live.mjs            # 安全档：AE 无头 + PS 无头（都不亮窗口）
//   node verify-live.mjs --ae       # 只验 AE
//   node verify-live.mjs --ps       # 只验 PS
//   node verify-live.mjs --pr       # 只验 PR（需 PR 已在运行，不会替你拉起）
//   node verify-live.mjs --pr --start   # 允许自动拉起 PR（会亮窗口、吃 2–4G 内存）
//   node verify-live.mjs --mem 1500     # 自定义最低可用内存 MB（默认 1200）
//
// 内存纪律（老爹 2026-12-04）：任何重型操作先看可用内存，留足余量。
// 可用内存低于阈值时对应 app 直接 SKIP 并说明原因，不硬跑。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  aeAction, aeInspect, psAction, prAction, prRun, ensurePrRunning, adobeStatus,
} from './lib/core.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const has = (k) => argv.includes('--' + k);
const val = (k, d) => {
  const i = argv.indexOf('--' + k);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};

const MEM_MIN_MB = Number(val('mem', 1200));
const only = ['ae', 'ps', 'pr'].filter((k) => has(k));
const wants = only.length ? only : ['ae', 'ps'];

let pass = 0, fail = 0, skip = 0;
const rows = [];
function ok(name, cond, detail) {
  if (cond) { pass++; rows.push(`  ok    ${name}`); }
  else { fail++; rows.push(`  FAIL  ${name}${detail ? ' :: ' + detail : ''}`); }
}
function skipped(name, why) { skip++; rows.push(`  SKIP  ${name} :: ${why}`); }

function freeMemMB() {
  return Math.round(os.freemem() / 1024 / 1024);
}

// PR 建序列必须从素材建（createNewSequence 会弹模态框卡死桥），所以先自己造一张 PNG。
// 不依赖 Photoshop / ffmpeg：手写最小合法 PNG（IHDR + IDAT + IEND + CRC32）。
function makeTestPng(file, w = 64, h = 64) {
  const crcTable = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    return t;
  })();
  const crc32 = (buf) => {
    let c = -1;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td), 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      raw[row + 1 + x * 3] = 32;
      raw[row + 2 + x * 3] = 96;
      raw[row + 3 + x * 3] = 200;
    }
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(file, png);
  return file;
}

// 每次真机跑都落在独立的 tmp 目录，跑完保留产物供人工核对
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const WORK = path.join(HERE, 'tmp', 'verify-live-' + stamp);
fs.mkdirSync(WORK, { recursive: true });

console.log(`真机冒烟 ${stamp}  可用内存 ${freeMemMB()}MB  阈值 ${MEM_MIN_MB}MB`);
console.log(`产物目录 ${WORK}\n`);

const st = await adobeStatus(false);
console.log('安装状态：' + ['ae', 'ps', 'pr']
  .map((k) => `${k}=${st.apps[k] && st.apps[k].found ? st.apps[k].version : 'missing'}`).join('  '));

// ---------------------------------------------------------------- AE（-noui 无界面）
if (wants.includes('ae')) {
  console.log('\n=== AE ===');
  const mem = freeMemMB();
  if (!st.apps.ae || !st.apps.ae.found) skipped('AE 全链', '未安装');
  else if (mem < MEM_MIN_MB) skipped('AE 全链', `可用内存 ${mem}MB < ${MEM_MIN_MB}MB`);
  else {
    const aep = path.join(WORK, 'live.aep');
    const compName = 'LIVE_AE';
    const t0 = Date.now();
    const r = await aeAction({
      saveAs: aep,
      steps: [
        { name: 'comp.create', params: { name: compName, width: 640, height: 360, duration: 2, frameRate: 30 } },
        { name: 'shape.create', params: { comp: compName, shape: 'ellipse', size: [120, 120], position: [320, 180], fill: [0.2, 0.6, 1] } },
        { name: 'marker.add', params: { comp: compName, times: [0.5, 1.5], comment: 'live' } },
      ],
      timeoutMs: 240000,
    });
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`  链耗时 ${elapsed}s  ok=${r.ok}  failedSteps=${r.failedSteps ?? '?'}  saved=${r.project && r.project.saved}`);

    ok('AE 无头链执行成功', r.ok === true, JSON.stringify(r.errors || r.error || '').slice(0, 400));
    ok('AE 工程真落盘（字节 > 0）', (() => { try { return fs.statSync(aep).size > 0; } catch { return false; } })(), aep);

    // 判据是「重开工程回读」，不是执行时的返回值。
    // 注意返回形状：AE 系列（aeRun/aeInspect/aeAction）是 { ok, result:{...} } 嵌套，
    // PS/PR 系列是平铺；comp.markers 是数字不是数组。判据读错层会永远报 0（静默假失败）。
    const inspRaw = await aeInspect({ project: aep, comp: compName, depth: 2, timeoutMs: 180000 });
    const insp = typeof inspRaw === 'string' ? JSON.parse(inspRaw) : inspRaw;
    ok('AE 重开工程 inspect 成功', insp.ok === true, insp.error);
    const res = insp.result || {};
    const layerCount = Array.isArray(res.layers) ? res.layers.length : -1;
    const mkCount = res.comp && typeof res.comp.markers === 'number' ? res.comp.markers : -1;
    console.log(`  回读：layers=${layerCount} markers=${mkCount} comp=${res.comp && res.comp.name}`);
    ok('AE 回读合成名对得上', !!(res.comp && res.comp.name === compName), JSON.stringify(res.comp && res.comp.name));
    ok('AE 回读有图层（>=1）', layerCount >= 1, String(layerCount));
    ok('AE 回读有 2 个标记', mkCount === 2, String(mkCount));
  }
}

// ---------------------------------------------------------------- PS（COM，自己起的隐藏窗口）
if (wants.includes('ps')) {
  console.log('\n=== PS ===');
  const mem = freeMemMB();
  if (!st.apps.ps || !st.apps.ps.found) skipped('PS 全链', '未安装');
  else if (mem < MEM_MIN_MB) skipped('PS 全链', `可用内存 ${mem}MB < ${MEM_MIN_MB}MB`);
  else {
    const outPng = path.join(WORK, 'live.png');
    const t0 = Date.now();
    const r = await psAction({
      steps: [
        { name: 'ps.doc.create', params: { name: 'LIVE_PS', width: 640, height: 360, background: 'white' } },
        { name: 'ps.layer.text', params: { contents: 'LIVE', size: 72, color: '#1177cc', x: 120, y: 220 } },
        { name: 'ps.export.png', params: { path: outPng } },
      ],
      timeoutMs: 240000,
    });
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`  链耗时 ${elapsed}s  ok=${r.ok}  failed=${r.failed ?? '?'}`);
    ok('PS 三步链执行成功', r.ok === true, JSON.stringify(r.steps || r.error || '').slice(0, 400));

    // 判据：PNG 真存在且是合法 PNG（magic number），不是看返回的 bytes 字段
    let bytes = 0, magic = '';
    try {
      const buf = fs.readFileSync(outPng);
      bytes = buf.length;
      magic = buf.slice(0, 8).toString('hex');
    } catch { /* ignore */ }
    console.log(`  PNG bytes=${bytes} magic=${magic}`);
    ok('PS 导出 PNG 落盘（>1000 字节）', bytes > 1000, String(bytes));
    ok('PS PNG magic 头正确（89504e47）', magic.startsWith('89504e47'), magic);

    // 回读文档状态，确认文本层真的建成了
    const docInfo = await psAction({ name: 'ps.doc.info', params: {}, timeoutMs: 120000 });
    let layerNames = [];
    try {
      const parsed = typeof docInfo === 'string' ? JSON.parse(docInfo) : docInfo;
      const d = parsed.result || parsed;
      layerNames = (d.layers || []).map((l) => l.name || l);
    } catch { /* ignore */ }
    console.log(`  ps.doc.info layers=${layerNames.join(',') || '(解析不到)'}`);
    ok('PS 回读含文本图层', layerNames.some((n) => /LIVE/.test(String(n))), JSON.stringify(layerNames));
  }
}

// ---------------------------------------------------------------- PR（pymiere，需已运行）
//
// 判据设计（2026-12-28 修）：原来只跑 pr.seq.info，而空 Premiere 没有活动序列时它必然
// 返回「没有活动序列」—— 那说明的是环境空，不是链路坏，写成 FAIL 会天天假红。
// 现在走真功能链：建空序列 → 打 2 个标记 → 回读名字/尺寸/标记数 → 删掉序列（用完即清）。
// 四步全过才算 PR 通；删除失败只报 warn（留一个 DSH_LIVE_TEST 序列不影响用户）。
const PR_TEST_SEQ = 'DSH_LIVE_TEST';
if (wants.includes('pr')) {
  console.log('\n=== PR ===');
  const mem = freeMemMB();
  if (!st.apps.pr || !st.apps.pr.found) skipped('PR 链', '未安装');
  else if (!has('start') && mem < MEM_MIN_MB) {
    skipped('PR 链', `可用内存 ${mem}MB < ${MEM_MIN_MB}MB（PR 启动需 2–4G；要强跑加 --start）`);
  } else {
    const ensured = await ensurePrRunning({ autoStart: has('start'), waitMs: Number(val('pr-wait', 180000)) });
    console.log(`  ensurePR ok=${ensured.ok} stage=${ensured.stage || '-'} started=${!!ensured.started} version=${ensured.version || '-'}`);
    ok('PR 桥可用（pymiere eval 通）', ensured.ok === true,
      JSON.stringify({ error: ensured.error, hint: ensured.hint, lastProbe: ensured.lastProbe }).slice(0, 500));

    if (ensured.ok) {
      // 先清掉同名旧序列：上一轮可能留下带标记的 DSH_LIVE_TEST，不清就会让「标记数」断言假红/假绿
      const preClean = await prRun({
        code: `var n = 0; var seqs = app.project.sequences; for (var i = seqs.numSequences - 1; i >= 0; i--) { var s = seqs[i]; if (String(s.name) === 'DSH_LIVE_TEST') { app.project.deleteSequence(s); n++; } } return { deleted: n };`,
        timeoutMs: 120000,
      });
      console.log(`  预清理旧测试序列 deleted=${((preClean && preClean.result) || {}).deleted}`);

      // 回归：没给 clips 必须快速报错（不能去调 createNewSequence —— 那会弹模态框卡死桥）
      const bad = await prAction({ name: 'pr.seq.new', params: { name: 'DSH_LIVE_BAD' }, timeoutMs: 60000 });
      ok('无 clips 快速报错（不弹模态框卡死桥）', bad.ok === false && /clips/.test(String(bad.error || '')), String(bad.error).slice(0, 200));

      // 建序列只能从素材建：先造一张 PNG → 导入 → 用它建序列
      const media = makeTestPng(path.join(WORK, 'pr-live.png'));
      const imp = await prAction({ name: 'pr.seq.import', params: { files: [media], bin: 'DSH_LIVE_BIN' }, timeoutMs: 120000 });
      const impRes = (imp && imp.result) || {};
      console.log(`  pr.seq.import ok=${imp.ok} inProject=${impRes.inProject}/${impRes.requested} bin=${impRes.bin}`);
      ok('PR 导入素材进工程', imp.ok === true && Number(impRes.inProject) >= 1, JSON.stringify(imp.error || impRes).slice(0, 300));

      // 建序列只能从素材建。刚导入完 PR 还在后台索引，第一次常拿不到返回（实测），
      // 所以这里按「未回传结果」重试，判据仍是最终真的建出序列。
      const mkOnce = () => prAction({
        name: 'pr.seq.new',
        params: { name: PR_TEST_SEQ, clips: [{ file: media }], width: 1280, height: 720 },
        timeoutMs: 120000,
      });
      let mk = await mkOnce();
      for (let a = 0; a < 2 && !mk.ok && /未回传结果/.test(String(mk.error || '')); a++) {
        await new Promise((r) => setTimeout(r, 2500));
        console.log(`  建序列重试 ${a + 1}/2（上一次：工程忙，未回传）`);
        mk = await mkOnce();
      }
      const mkRes = (mk && mk.result) || {};
      console.log(`  pr.seq.new ok=${mk.ok} name=${mkRes.name} size=${mkRes.width}x${mkRes.height} how=${mkRes.how}`);
      ok('PR 从素材建序列成功', mk.ok === true && mkRes.name === PR_TEST_SEQ, JSON.stringify(mk.error || mkRes).slice(0, 400));

      const info1 = await prAction({ name: 'pr.seq.info', params: {}, timeoutMs: 120000 });
      const i1 = (info1 && info1.result) || {};
      console.log(`  回读1 name=${i1.name} tracks=${i1.videoTracks}v/${i1.audioTracks}a markers=${i1.markers}`);
      ok('PR 回读序列名对得上', i1.name === PR_TEST_SEQ, String(i1.name));
      ok('PR 回读有轨道（>=1 视频）', Number(i1.videoTracks) >= 1, String(i1.videoTracks));

      const mkm = await prAction({ name: 'pr.seq.markers', params: { times: [0.5, 1.5], name: 'live{i}' }, timeoutMs: 120000 });
      const mkmRes = (mkm && mkm.result) || {};
      console.log(`  pr.seq.markers ok=${mkm.ok} added=${mkmRes.added}/${mkmRes.total}`);
      ok('PR 打标记成功（2/2）', mkm.ok === true && Number(mkmRes.added) === 2, JSON.stringify(mkmRes).slice(0, 300));

      const info2 = await prAction({ name: 'pr.seq.info', params: {}, timeoutMs: 120000 });
      const i2 = (info2 && info2.result) || {};
      console.log(`  回读2 markers=${i2.markers}`);
      // 判据是「增量 = 2」，不是「绝对数 = 2」：旧序列残留标记会让绝对值断言假红（2026-12-28 实测 8）
      const baseMk = Number(i1.markers) || 0;
      ok('PR 回读标记数 +2', Number(i2.markers) === baseMk + 2, `${baseMk} -> ${i2.markers}`);

      // 清理：删掉这次建的测试序列，不留垃圾在用户工程里
      const del = await prRun({
        code: `var target = null; var seqs = app.project.sequences; for (var i = 0; i < seqs.numSequences; i++) { var s = seqs[i]; if (String(s.name) === 'DSH_LIVE_TEST') { target = s; break; } } if (!target) return { deleted: false, reason: 'not found' }; var nm = String(target.name); app.project.deleteSequence(target); return { deleted: true, name: nm };`,
        timeoutMs: 120000,
      });
      const delRes = (del && del.result) || {};
      console.log(`  清理测试序列 deleted=${delRes.deleted} ${delRes.reason || ''}`);
      ok('PR 清理测试序列', del.ok === true && delRes.deleted === true, JSON.stringify(del.error || delRes).slice(0, 300));
    }
  }
}

console.log('\n' + rows.join('\n'));
console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass} 通过 / ${fail} 失败 / ${skip} 跳过`);
console.log(`产物：${WORK}`);
process.exit(fail === 0 ? 0 : 1);
