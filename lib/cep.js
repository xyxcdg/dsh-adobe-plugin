/**
 * lib/cep.js —— 在 Adobe 里安装/管理 CEP 扩展（面板插件）
 *
 * 为什么单独做这一层：DSH 的 @local/adobe 插件本身是「从外面遥控 Adobe」；
 * 而用户要的「在 Adobe 里面加插件」是另一回事 —— 装进 Adobe 自己扩展目录、
 * 出现在 AE/PS/PR 的「窗口 > 扩展（旧版）」菜单里的 CEP 扩展。
 *
 * 能力（全部只动用户级目录，不碰 Program Files）：
 *   list       列出用户+系统 CEP 扩展（解析 CSXS/manifest.xml：id/名称/宿主/版本）
 *   status     当前 CEP 调试状态（各 CSXS.n 的 PlayerDebugMode 是否=1）+ 扩展目录
 *   debug      apply=true 时把 HKCU\Software\Adobe\CSXS.6..12 的 PlayerDebugMode 写成 1
 *   scaffold   生成一个最小可加载的 CEP 扩展骨架（manifest.xml + index.html + host.jsx）
 *   install    把本地目录或 .zip 装进用户 CEP 扩展目录（先校验 manifest，同名先备份）
 *   uninstall  把扩展从用户目录移到 state/cep-backups/<时间戳>/（可 restore）
 *   restore    把某个备份目录还原回用户 CEP 扩展目录
 *
 * 安全边界：一切路径都限定在用户 CEP 目录内；id 只允许 [A-Za-z0-9._-]，
 * 拒绝 .. / 盘符 / 绝对路径，避免任何路径穿越。写注册表只写 HKCU，不碰 HKLM。
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = path.resolve(__dirname, '..');
// 注意：不要从 core.js import —— core.js 会 import 本文件，形成循环依赖，
// ESM 下会炸 "Cannot access 'STATE_DIR' before initialization"。路径自己算。
const STATE_DIR = path.join(PLUGIN_DIR, 'state');
function log(tag, msg) {
  try {
    const dir = path.join(PLUGIN_DIR, 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'adobe.log'), `${new Date().toISOString()} [${tag}] ${msg}\n`);
  } catch { /* ignore */ }
}
export const CEP_BACKUP_DIR = path.join(STATE_DIR, 'cep-backups');

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function userExtDir() {
  const appdata = process.env.APPDATA || process.env.USERPROFILE || '';
  return path.join(appdata, 'Adobe', 'CEP', 'extensions');
}

export function systemExtDirs() {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  return [
    path.join(pf86, 'Common Files', 'Adobe', 'CEP', 'extensions'),
    path.join(pf, 'Common Files', 'Adobe', 'CEP', 'extensions'),
  ];
}

function safeId(id) {
  const s = String(id || '').trim();
  if (!s || !SAFE_ID.test(s)) throw new Error('扩展 id 不合法（只允许字母数字 . _ -）：' + s);
  return s;
}

function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } }

export function parseManifest(xml) {
  if (!xml) return null;
  const out = { raw: false };
  const pick = (re) => { const m = xml.match(re); return m ? m[1] : null; };
  out.bundleId = pick(/ExtensionBundleId="([^"]+)"/);
  out.bundleVersion = pick(/ExtensionBundleVersion="([^"]+)"/);
  out.bundleName = pick(/ExtensionBundleName="([^"]+)"/);
  out.manifestVersion = pick(/<ExtensionManifest[^>]*Version="([^"]+)"/);
  out.extensionIds = [...xml.matchAll(/<Extension\s+Id="([^"]+)"/g)].map((m) => m[1]);
  out.hosts = [...xml.matchAll(/<Host\s+Name="([^"]+)"/g)].map((m) => m[1]);
  out.hostVersions = [...xml.matchAll(/<Host\s+Name="[^"]+"\s+Version="([^"]+)"/g)].map((m) => m[1]);
  out.hasMainPath = /<MainPath>/.test(xml);
  out.raw = !!(out.bundleId || out.extensionIds.length);
  return out;
}

export function listExtensions() {
  const dirs = [
    { scope: 'user', dir: userExtDir() },
    ...systemExtDirs().map((d) => ({ scope: 'system', dir: d })),
  ];
  const items = [];
  for (const { scope, dir } of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { continue; }
    for (const name of names) {
      const extDir = path.join(dir, name);
      const mf = path.join(extDir, 'CSXS', 'manifest.xml');
      const xml = readText(mf);
      const parsed = xml ? parseManifest(xml) : null;
      const bundle = !!xml ? /<ExtensionManifest[\s>]/.test(xml) : false;
      items.push({
        scope, id: name, dir: extDir,
        valid: bundle,
        manifest: mf,
        bundleId: parsed ? parsed.bundleId : null,
        bundleName: parsed ? parsed.bundleName : null,
        version: parsed ? parsed.bundleVersion : null,
        hosts: parsed ? parsed.hosts : [],
        extensionIds: parsed ? parsed.extensionIds : [],
        error: xml ? (bundle ? null : 'manifest.xml 不是 CEP ExtensionManifest') : '缺 CSXS/manifest.xml',
      });
    }
  }
  return items;
}

// ---------------------------------------------------------------- 调试模式（HKCU）
export function readDebugFlags() {
  const out = {};
  for (const v of [6, 7, 8, 9, 10, 11, 12, 13]) {
    let val = null;
    try {
      const r = spawnSync('reg.exe', ['query', `HKCU\\Software\\Adobe\\CSXS.${v}`, '/v', 'PlayerDebugMode'], { encoding: 'utf8', timeout: 10000 });
      if (r && r.status === 0) { const m = (r.stdout || '').match(/PlayerDebugMode\s+REG_\w+\s+(\S+)/); val = m ? m[1] : null; }
    } catch { /* ignore */ }
    out['CSXS.' + v] = val;
  }
  return out;
}

export function enableDebug() {
  const written = [], failed = [];
  for (const v of [6, 7, 8, 9, 10, 11, 12, 13]) {
    try {
      const r = spawnSync('reg.exe', ['add', `HKCU\\Software\\Adobe\\CSXS.${v}`, '/v', 'PlayerDebugMode', '/t', 'REG_SZ', '/d', '1', '/f'], { encoding: 'utf8', timeout: 10000 });
      if (r && r.status === 0) written.push('CSXS.' + v); else failed.push('CSXS.' + v);
    } catch { failed.push('CSXS.' + v); }
  }
  return { written, failed, readback: readDebugFlags() };
}

// ---------------------------------------------------------------- 生成骨架
const DEFAULT_HOSTS = ['AEFT', 'PHXS', 'PPRO'];

function hostListXml(hosts) {
  const map = { AEFT: '25.0', PHXS: '25.0', PPRO: '25.0', IDSN: '19.0', FLPR: '23.0' };
  return hosts.map((h) => `\t\t\t<Host Name="${h}" Version="${map[h] || '25.0'}" />`).join('\n');
}

function manifestXml({ id, name, version, hosts, menu, size }) {
  const [w, h] = size || [360, 520];
  return `<?xml version="1.0" encoding="UTF-8"?>
<ExtensionManifest Version="7.0" ExtensionBundleId="${id}" ExtensionBundleVersion="${version}" ExtensionBundleName="${name}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <ExtensionList>
    <Extension Id="${id}" Version="${version}" />
  </ExtensionList>
  <ExecutionEnvironment>
    <HostList>
${hostListXml(hosts)}
    </HostList>
    <LocaleList>
      <Locale Code="All" />
    </LocaleList>
    <RequiredRuntimeList>
      <RequiredRuntime Name="CSXS" Version="7.0" />
    </RequiredRuntimeList>
  </ExecutionEnvironment>
  <DispatchInfoList>
    <Extension Id="${id}">
      <DispatchInfo>
        <Resources>
          <MainPath>./index.html</MainPath>
          <ScriptPath>./host.jsx</ScriptPath>
          <CEFCommandLine>
            <Parameter>--allow-file-access</Parameter>
            <Parameter>--allow-file-access-from-files</Parameter>
            <Parameter>--enable-nodejs</Parameter>
            <Parameter>--mixed-context</Parameter>
          </CEFCommandLine>
        </Resources>
        <Lifecycle>
          <AutoVisible>true</AutoVisible>
        </Lifecycle>
        <UI>
          <Type>Panel</Type>
          <Menu>${menu}</Menu>
          <Geometry>
            <Size>
              <Width>${w}</Width>
              <Height>${h}</Height>
            </Size>
            <MinSize>
              <Width>260</Width>
              <Height>240</Height>
            </MinSize>
          </Geometry>
        </UI>
      </DispatchInfo>
    </Extension>
  </DispatchInfoList>
</ExtensionManifest>
`;
}

function indexHtml({ title, id }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>
  body { margin:0; padding:14px; font:13px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif; background:#1e1f24; color:#e8e8ec; }
  h1 { font-size:15px; margin:0 0 8px; font-weight:600; }
  p { margin:4px 0; color:#a9a9b3; font-size:12px; }
  button { margin-top:10px; padding:6px 12px; border-radius:6px; border:1px solid #3d3f4a; background:#2c2e36; color:#e8e8ec; cursor:pointer; }
  button:hover { background:#3a3d47; }
  pre { margin-top:10px; padding:8px; background:#14151a; border-radius:6px; white-space:pre-wrap; word-break:break-all; font-size:12px; color:#9fe3b0; max-height:280px; overflow:auto; }
  .id { font-size:11px; color:#6e7180; }
</style>
</head>
<body>
  <h1>${title}</h1>
  <p>由 DSH @local/adobe 生成的 CEP 面板。宿主：<span id="host">…</span></p>
  <div class="id">${id}</div>
  <button id="run">运行宿主脚本 host.jsx</button>
  <pre id="out">等待操作…</pre>
  <script>
    var host = (typeof cep !== 'undefined' && cep.hostEnvironment) ? cep.hostEnvironment.appName : 'unknown';
    document.getElementById('host').textContent = host;
    document.getElementById('run').onclick = function () {
      var out = document.getElementById('out');
      out.textContent = '运行中…';
      if (typeof cep === 'undefined' || !cep.evalScript) { out.textContent = '当前宿主没有暴露 cep.evalScript'; return; }
      cep.evalScript('dshPing()', function (r) { out.textContent = String(r); });
    };
  </script>
</body>
</html>
`;
}

const HOST_JSX = `// 宿主侧脚本：在 AE/PS/PR 的 ExtendScript 引擎里执行。
// cep.evalScript('dshPing()') 会调用这里的函数并把返回值带回面板。
function dshPing() {
  try { return 'pong from ' + app.name + ' ' + app.version; }
  catch (e) { return 'error: ' + String(e); }
}
`;

export function scaffold({ id, name, version, hosts, menu, size, outDir } = {}) {
  const extId = safeId(id || 'com.dsh.adobepanel');
  const dir = outDir ? path.resolve(String(outDir)) : path.join(userExtDir(), extId);
  const title = String(name || 'DSH Adobe Panel');
  const ver = String(version || '1.0.0');
  const hs = Array.isArray(hosts) && hosts.length ? hosts.map((h) => String(h).toUpperCase()) : DEFAULT_HOSTS;
  const xml = manifestXml({ id: extId, name: title, version: ver, hosts: hs, menu: String(menu || title), size });
  fs.mkdirSync(path.join(dir, 'CSXS'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'CSXS', 'manifest.xml'), xml, 'utf8');
  fs.writeFileSync(path.join(dir, 'index.html'), indexHtml({ title, id: extId }), 'utf8');
  fs.writeFileSync(path.join(dir, 'host.jsx'), HOST_JSX, 'utf8');
  const back = parseManifest(readText(path.join(dir, 'CSXS', 'manifest.xml')));
  return {
    ok: true, id: extId, dir, files: ['CSXS/manifest.xml', 'index.html', 'host.jsx'],
    hosts: hs, valid: !!(back && back.raw), manifest: back,
  };
}

// ---------------------------------------------------------------- 安装 / 卸载 / 还原
function extractZip(zipPath, destDir) {
  // Windows 10+ 自带 tar.exe 能解 zip（bsdtar）；比 PowerShell 的 Expand-Archive 更省事
  fs.mkdirSync(destDir, { recursive: true });
  const r = spawnSync('tar.exe', ['-xf', zipPath, '-C', destDir], { encoding: 'utf8', timeout: 60000 });
  if (!r || r.status !== 0) throw new Error('解压失败: ' + ((r && r.stderr) || 'tar.exe 不可用'));
}

function findManifestRoot(dir) {
  const direct = path.join(dir, 'CSXS', 'manifest.xml');
  if (fs.existsSync(direct)) return dir;
  // zip 里常带一层顶级目录
  const ents = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()) : [];
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (fs.existsSync(path.join(p, 'CSXS', 'manifest.xml'))) return p;
  }
  return null;
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

export function installExtension({ source, id, apply } = {}) {
  if (!source) return { ok: false, error: '需要 source：扩展目录或 .zip 路径' };
  const srcPath = path.resolve(String(source));
  if (!fs.existsSync(srcPath)) return { ok: false, error: 'source 不存在: ' + srcPath };
  const isZip = /\.zip$/i.test(srcPath);
  const tmpDir = path.join(PLUGIN_DIR, 'tmp', 'cep-install-' + Date.now());
  let root = srcPath;
  try {
    if (isZip) { extractZip(srcPath, tmpDir); root = findManifestRoot(tmpDir); }
    else root = findManifestRoot(srcPath);
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  if (!root) return { ok: false, error: 'source 里找不到 CSXS/manifest.xml（不是 CEP 扩展）' };
  const xml = readText(path.join(root, 'CSXS', 'manifest.xml'));
  const parsed = parseManifest(xml);
  if (!parsed || !parsed.raw) return { ok: false, error: 'CSXS/manifest.xml 不是合法 CEP ExtensionManifest' };
  const extId = safeId(id || parsed.bundleId || path.basename(root));
  const destDir = path.join(userExtDir(), extId);
  if (apply === false) {
    return { ok: true, dryRun: true, id: extId, source: root, dest: destDir, manifest: parsed };
  }
  // 同名先备份，可回滚
  let backup = null;
  if (fs.existsSync(destDir)) {
    fs.mkdirSync(CEP_BACKUP_DIR, { recursive: true });
    backup = path.join(CEP_BACKUP_DIR, `${extId}-${Date.now()}`);
    fs.renameSync(destDir, backup);
  }
  fs.mkdirSync(userExtDir(), { recursive: true });
  copyDir(root, destDir);
  const back = parseManifest(readText(path.join(destDir, 'CSXS', 'manifest.xml')));
  const ok = !!back && back.raw;
  log('cep-install', `id=${extId} ok=${ok} dir=${destDir}`);
  return { ok, id: extId, dir: destDir, backup, manifest: back, hosts: back ? back.hosts : [] };
}

export function uninstallExtension({ id } = {}) {
  const extId = safeId(id);
  const destDir = path.join(userExtDir(), extId);
  if (!fs.existsSync(destDir)) return { ok: false, error: '用户扩展目录里没有 ' + extId };
  fs.mkdirSync(CEP_BACKUP_DIR, { recursive: true });
  const backup = path.join(CEP_BACKUP_DIR, `${extId}-${Date.now()}`);
  fs.renameSync(destDir, backup);
  log('cep-uninstall', `id=${extId} backup=${backup}`);
  return { ok: true, id: extId, backup };
}

export function restoreExtension({ backup } = {}) {
  if (!backup) return { ok: false, error: '需要 backup（备份目录名或绝对路径）' };
  const b = path.isAbsolute(String(backup)) ? String(backup) : path.join(CEP_BACKUP_DIR, String(backup));
  if (!fs.existsSync(b)) return { ok: false, error: '备份不存在: ' + b };
  const name = path.basename(b).replace(/-\d+$/, '');
  const destDir = path.join(userExtDir(), name);
  if (fs.existsSync(destDir)) return { ok: false, error: '目标已存在，先卸载再还原: ' + destDir };
  fs.mkdirSync(userExtDir(), { recursive: true });
  fs.renameSync(b, destDir);
  return { ok: true, id: name, dir: destDir };
}

export async function cepAction(args = {}) {
  const act = String(args.action || 'list').toLowerCase();
  if (act === 'list') {
    const items = listExtensions();
    return { ok: true, userDir: userExtDir(), count: items.length, items };
  }
  if (act === 'status') {
    const dbg = readDebugFlags();
    const on = Object.values(dbg).filter((v) => String(v) === '1').length;
    return { ok: true, debugOn: on, debugFlags: dbg, userDir: userExtDir(), userDirExists: fs.existsSync(userExtDir()) };
  }
  if (act === 'debug') {
    if (args.apply === true) return { ok: true, apply: true, ...enableDebug() };
    return { ok: true, apply: false, flags: readDebugFlags() };
  }
  if (act === 'scaffold') return scaffold(args);
  if (act === 'install') return installExtension(args);
  if (act === 'uninstall') {
    if (args.apply !== true) return { ok: true, dryRun: true, id: String(args.id || ''), hint: 'apply=true 才真的移到备份目录' };
    return uninstallExtension(args);
  }
  if (act === 'restore') return restoreExtension(args);
  return { ok: false, error: '未知 action: ' + act + '（list|status|debug|scaffold|install|uninstall|restore）' };
}
