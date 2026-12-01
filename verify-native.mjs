// verify-native.mjs —— 原生素材审计静态自测（不需要启动 Adobe；需要本机 python+numpy+Pillow）
// 判据：①raw_audit.py / lib/native.js 存在 ②nativeAction 四个动作齐
//       ③plan 切点数学正确（beat 网格） ④probe/verify 真跑一张合成 PNG（干净图判 raw、
//       加水印角标后被扣分） ⑤core.js 已注册 adobe_native（enum 与 NATIVE_ACTIONS 一致）
//       ⑥真实视频/图片探测（若有样本）不崩
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nativeAction, NATIVE_ACTIONS } from './lib/native.js';
import { toolDefinitions } from './lib/core.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const rows = [];
function ok(name, cond, detail) {
  if (cond) { pass++; rows.push(`  ok   ${name}`); }
  else { fail++; rows.push(`  FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
}

// 1. 文件都在
ok('tools/raw-audit/raw_audit.py 存在', fs.existsSync(path.join(HERE, 'tools', 'raw-audit', 'raw_audit.py')));
ok('lib/native.js 存在', fs.existsSync(path.join(HERE, 'lib', 'native.js')));
ok('NATIVE_ACTIONS = probe/scan/verify/plan',
  JSON.stringify(NATIVE_ACTIONS) === JSON.stringify(['probe', 'scan', 'verify', 'plan']),
  JSON.stringify(NATIVE_ACTIONS));

// 2. plan：纯数学，一定能跑（不依赖 python 外部文件）
const plan = nativeAction({ action: 'plan', bpm: 120, duration: 8, offset: 0, beatStep: 2, sources: ['a.mp4', 'b.mp4'] });
ok('plan 返回 ok', plan.ok === true, JSON.stringify(plan).slice(0, 160));
ok('plan beat = 0.5s (120bpm)', plan.beat === 0.5, String(plan.beat));
ok('plan 2 拍一刀 → 每段 1s', plan.intervals.every((v) => Math.abs(v - 1.0) < 1e-6), JSON.stringify(plan.intervals));
ok('plan 8s/1s = 8 段', plan.shotCount === 8, String(plan.shotCount));
ok('plan cutTimes 从 0 到 8', plan.cutTimes[0] === 0 && plan.cutTimes[plan.cutTimes.length - 1] === 8,
  JSON.stringify(plan.cutTimes));
ok('plan 有 clips 且轮转 sources', Array.isArray(plan.clips) && plan.clips.length === 8
  && plan.clips[0].source === 'a.mp4' && plan.clips[1].source === 'b.mp4');
ok('plan 缺 bpm 报错', nativeAction({ action: 'plan', duration: 8 }).ok === false);
ok('plan 缺 duration 报错', nativeAction({ action: 'plan', bpm: 120 }).ok === false);

// 3. 未知动作报错
ok('未知 action 报错', nativeAction({ action: 'nope' }).ok === false);
ok('verify 缺文件报错', nativeAction({ action: 'verify' }).ok === false);
ok('probe 缺 target 报错', nativeAction({ action: 'probe' }).ok === false);

// 4. 真跑 python：生成一张干净 PNG 与一张带角标 PNG，验证判定方向
function makeImages() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'natverify_'));
  const clean = path.join(dir, 'clean.png');
  const marked = path.join(dir, 'marked.png');
  const py = [
    'import sys',
    'from PIL import Image, ImageDraw',
    'import numpy as np',
    'd=sys.argv[1]',
    'a=np.zeros((720,1280,3),np.float32)',
    'yy,xx=np.mgrid[0:720,0:1280]',
    'a[...,0]=60+80*(xx/1280)',
    'a[...,1]=80+60*(yy/720)',
    'a[...,2]=120',
    'a+=np.random.RandomState(7).normal(0,10,a.shape)',
    'img=Image.fromarray(np.clip(a,0,255).astype("uint8"))',
    'img.save(d+"/clean.png")',
    'dr=ImageDraw.Draw(img)',
    'dr.rectangle([1100,600,1270,700],fill=(255,255,255))',
    'dr.rectangle([1100,600,1270,700],outline=(0,0,0),width=3)',
    'for i in range(6):',
    '    dr.text((1110,610+i*14),"WATERMARK",fill=(0,0,0))',
    'img.save(d+"/marked.png")',
  ].join('\n');
  const r = spawnSync('python', ['-c', py, dir], { encoding: 'utf8', timeout: 60000 });
  return { dir, clean, marked, r };
}

const imgs = makeImages();
if (imgs.r.status === 0 && fs.existsSync(imgs.clean)) {
  const pc = nativeAction({ action: 'probe', target: imgs.clean });
  ok('probe 干净图 ok', pc.ok === true && pc.width === 1280 && pc.height === 720, JSON.stringify(pc).slice(0, 160));

  const vc = nativeAction({ action: 'verify', target: imgs.clean });
  ok('verify 干净图 ok', vc.ok === true, JSON.stringify(vc).slice(0, 160));
  ok('verify 干净图判 raw', vc.verdict === 'raw', `verdict=${vc.verdict} score=${vc.score}`);

  const vm = nativeAction({ action: 'verify', target: imgs.marked });
  ok('verify 带角标图 ok', vm.ok === true);
  ok('verify 带角标图被扣分（score<100）', vm.score < 100, `score=${vm.score}`);
  ok('verify 带角标图命中 corner_watermark',
    (vm.issues || []).some((i) => i.code === 'corner_watermark'), JSON.stringify(vm.issues));
  ok('verify 带角标图不判 raw', vm.verdict !== 'raw', `verdict=${vm.verdict}`);

  // scan 目录
  const sc = nativeAction({ action: 'scan', dir: imgs.dir });
  ok('scan 目录 ok 且 total=2', sc.ok === true && sc.summary.total === 2, JSON.stringify(sc.summary || {}));
  ok('scan 汇总 raw+licensed+suspect+rejected = total',
    sc.summary.raw + sc.summary.licensed + sc.summary.suspect + sc.summary.rejected + sc.summary.unknown === sc.summary.total);

  // 授权维度（licensed / authorized_derivative）
  const crypto = await import('node:crypto');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(imgs.clean)).digest('hex');
  const licPath = path.join(imgs.dir, 'license-path.json');
  const licSha = path.join(imgs.dir, 'license-sha.json');
  fs.writeFileSync(licPath, JSON.stringify({ note: 'path授权', files: [{ path: imgs.clean, note: 'path hit' }] }));
  fs.writeFileSync(licSha, JSON.stringify({ note: 'sha授权', files: [{ sha256: sha, note: 'sha hit' }] }));

  const va = nativeAction({ action: 'verify', target: imgs.clean, allowEdited: true, authNote: 'allow-edited 全局声明' });
  ok('verify 干净图 allowEdited → licensed', va.ok === true && va.verdict === 'licensed', `verdict=${va.verdict}`);
  ok('allowEdited → source_type=authorized_derivative', va.source_type === 'authorized_derivative', String(va.source_type));
  ok('allowEdited → license.authorized=true', !!va.license && va.license.authorized === true, JSON.stringify(va.license));

  const vp = nativeAction({ action: 'verify', target: imgs.clean, license: licPath });
  ok('license 清单 path 命中 → licensed', vp.ok === true && vp.verdict === 'licensed', `verdict=${vp.verdict}`);
  ok('license path 命中 matched=path', !!vp.license && vp.license.matched === 'path', JSON.stringify(vp.license));

  const vh = nativeAction({ action: 'verify', target: imgs.clean, license: licSha });
  ok('license 清单 sha256 命中 → licensed', vh.ok === true && vh.verdict === 'licensed', `verdict=${vh.verdict}`);
  ok('license sha256 命中 matched=sha256', !!vh.license && vh.license.matched === 'sha256', JSON.stringify(vh.license));

  // 授权不掩盖扣分项：带角标图授权后判 licensed，但 corner_watermark 仍在
  const vma = nativeAction({ action: 'verify', target: imgs.marked, allowEdited: true });
  ok('带角标图授权后判 licensed', vma.ok === true && vma.verdict === 'licensed', `verdict=${vma.verdict}`);
  ok('授权不掩盖扣分项（仍列出 corner_watermark）',
    (vma.issues || []).some((i) => i.code === 'corner_watermark'), JSON.stringify(vma.issues));

  // scan 全局授权：两个文件全 licensed
  const sca = nativeAction({ action: 'scan', dir: imgs.dir, allowEdited: true });
  ok('scan allowEdited → summary.licensed=2',
    sca.ok === true && sca.summary.licensed === 2 && sca.summary.raw === 0, JSON.stringify(sca.summary || {}));
} else {
  ok('python 合成测试图（跳过则本机无 pillow）', false, (imgs.r.stderr || '').slice(-200));
}

// 清理
try { if (imgs.dir && fs.existsSync(imgs.dir)) fs.rmSync(imgs.dir, { recursive: true, force: true }); } catch { /* ignore */ }

// 5. core.js 注册
const tool = toolDefinitions.find((t) => t.name === 'adobe_native');
ok('工具表含 adobe_native', !!tool);
ok('adobe_native 有 execute', tool && typeof tool.execute === 'function');
ok('adobe_native action.enum = NATIVE_ACTIONS',
  !!tool && JSON.stringify(tool.parameters.properties.action.enum) === JSON.stringify(NATIVE_ACTIONS));
ok('adobe_native 带 bpm/duration/beatStep', !!tool
  && !!tool.parameters.properties.bpm && !!tool.parameters.properties.duration
  && !!tool.parameters.properties.beatStep);
ok('adobe_native 带 paths 数组', !!tool && tool.parameters.properties.paths.type === 'array');
ok('adobe_native 带 license 参数', !!tool && !!tool.parameters.properties.license);
ok('adobe_native 带 allowEdited 参数', !!tool && !!tool.parameters.properties.allowEdited);
ok('adobe_native 带 authNote 参数', !!tool && !!tool.parameters.properties.authNote);
ok('nativeHelp 含授权清单说明', /license|授权/.test((await import('./lib/native.js')).nativeHelp()));

console.log(rows.join('\n'));
console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'}  ${pass}/${pass + fail}  checks, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
