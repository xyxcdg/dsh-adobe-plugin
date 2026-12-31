/**
 * lib/guide.js —— Adobe 能力全景与边界（让 agent 不读 README 也能「掌握」）
 *
 * 为什么单独一个文件：
 *   动作库只回答「能做什么动作」，不回答三件同样重要的事 ——
 *   ①这台机器上到底装了什么版本、可用不可用；
 *   ②哪些动作有实测过的硬边界（比如 Puppet Pin 不能脚本建、audio.keys 需 GUI）；
 *   ③一件事该怎么拆到多个软件（PS 产素材 → AE 做动画 → PR 排时间线 → 编码交付）。
 *   这三件事以前只写在 README 里，agent 查不到就等于不知道，于是会在 AE 里硬造
 *   本该由 PS 做的分层、在 AE 里硬拼本该由 PR 做的长片时间线。
 *
 * 设计约束：
 *   - 纯静态知识 + 传入的实测状态，不 import core.js（避免循环依赖），不启动任何 Adobe 应用；
 *   - 边界每条带 verified 标记：true=本机实测过，false=文档/推测，不许把推测写成实测。
 */
import { APP_ROLES, PIPELINES } from './rules.js';

/**
 * 硬边界：每条都是「做不成 / 要换路」的事实，不是建议。
 * verified=true 的条目在本机实机跑过并失败过或回读验证过。
 */
export const BOUNDARIES = [
  {
    id: 'ae-headless-empty-project',
    apps: ['ae'],
    verified: true,
    text: 'AE 每次 -noui -r 都是独立进程 + 空工程，分步调用之间状态不保留。真实工作流必须写成 steps（一次启动跑完整链）+ project（打开磁盘 .aep）+ save（落盘）。',
  },
  {
    id: 'ae-newProject-crash',
    apps: ['ae'],
    verified: true,
    text: 'app.newProject() 在 -noui 命令行模式下会让 AE 崩溃（0xC0000005）。新建工程请用 app.project.save(new File(path)) 另存，不要在脚本里调 newProject。',
  },
  {
    id: 'ae-activeItem-empty',
    apps: ['ae'],
    verified: true,
    text: '-noui 下 app.project.activeItem 通常为空，所以每个动作都要显式给 comp；别指望「当前合成」。',
  },
  {
    id: 'ae-no-save-on-failure',
    apps: ['ae'],
    verified: true,
    text: 'steps 链里任一步失败时即使传了 save/saveAs 也不落盘（返回 project.saveSkipped）。改了一半就保存等于把工程改坏。',
  },
  {
    id: 'ae-name-based-layers',
    apps: ['ae'],
    verified: true,
    text: '动作按图层名定位，重复跑同名改名会失败（报「有 N 个图层没找到」）。要么改目标名，要么传 strict:false。',
  },
  {
    id: 'ae-undo-best-effort',
    apps: ['ae'],
    verified: true,
    text: 'undo 回滚是尽力而为：-noui 下 AE 未必维护撤销栈，undone 只代表「试过且没报错」。要硬回滚请先 saveAs 另存或备份 .aep。',
  },
  {
    id: 'ae-no-puppet-pin',
    apps: ['ae'],
    verified: true,
    text: 'AE 2025 脚本无法把 pin 绑定到网格顶点：ADBE FreePin3 能 addProperty，Mesh Atom / PosPin Atom 也能建（meshTriCount=350 正常），但 PosPin 的 Vtx Index 恒为 -1，Vtx Offset / Type 写值一律报「属性或父级属性被隐藏」；引擎 1/2 × Outlines 0/1 全矩阵、改 pin 位置、写后再读 idx 都不变。-aepx 里也只序列化 pin 的归一化 Position，顶点绑定不在 XML 里（属 ARAP 内部二进制）。可脚本的木偶路线 = 剪纸木偶 FK（部件 anchorPoint 定轴 + 逐帧 setValueAtTime，已验证像素级）或 Corner Pin 网格变形（见 ae-corner-pin-scriptable），或 rig.cutout / rig.joints 的关节 null 链。',
  },
  {
    id: 'ae-rotate-z-matchname',
    apps: ['ae'],
    verified: true,
    text: '2D 图层旋转的 matchName 是 ADBE Rotate Z，没有 ADBE Rotation（按后者写会直接抛 null 不是对象）。ADBE Transform Group 下实测可用的 2D 键：ADBE Anchor Point / ADBE Position / ADBE Scale / ADBE Rotate Z / ADBE Opacity（另有 ADBE Rotate X|Y、ADBE Orientation，2D 层无效）。',
  },
  {
    id: 'ae-corner-pin-scriptable',
    apps: ['ae'],
    verified: true,
    text: 'ADBE Corner Pin 是脚本可控的网格变形入口：四角 ADBE Corner Pin-0001..0004 可 setValue 与 setValueAtTime，渲染后像素实测 f0→f30 差 64.1% 面积（真变形，不是空写）。九块 Corner Pin 铺 3×3 网格 + 每 5 帧重算角点 = 连续软体变形（f0→f15 差 25.47%）。注意两个坑：①效果组上 fx.property(matchName) 会抛错，必须按索引枚举再比对 matchName；②未打关键帧时读四角 .value 可能抛「数字结果无效（除以零？）」，验收改为渲染抽帧比对。',
  },
  {
    id: 'ae-aerender-no-increment',
    apps: ['ae'],
    verified: true,
    text: 'aerender 命令行没有 -increment（传了会 SYNTAX ERROR: Illegal argument flag）。要按步长抽帧只能整段渲染（-s/-e）后用 ffmpeg select 抽指定帧；渲染输出模板也不会替你把 [####] 展开成 PNG 序列，默认走输出模块（本机回落 H.264 mp4）。',
  },
  {
    id: 'ae-audio-keys-needs-gui',
    apps: ['ae'],
    verified: true,
    text: 'audio.keys（Convert Audio to Keyframes）是菜单命令，-noui 下 app.findMenuCommandId 返回 0，跑不了。要么在 GUI 里跑，要么改用表达式/手动打键。',
  },
  {
    id: 'ae-no-sdk-plugins',
    apps: ['ae'],
    verified: true,
    text: 'AE 的 C++ 效果插件（AE SDK）不在脚本层能力内：本机没有 SDK 头文件，那属于编译期工程。',
  },
  {
    id: 'ae-motion-blur-matchname',
    apps: ['ae'],
    verified: true,
    text: '本机定向模糊的 matchName 是 ADBE Motion Blur（ADBE Directional Blur 不存在）。',
  },
  {
    id: 'ae-timeremap-restricted',
    apps: ['ae'],
    verified: true,
    text: '时间重映射只对预合成/素材层可开（纯色/文字/空对象 canSetTimeRemapEnabled=false）。',
  },
  {
    id: 'ae-shape-matchname',
    apps: ['ae'],
    verified: true,
    text: '形状层 addShape() 的 matchName 是 ADBE Vector Layer（不是 ADBE Shape Layer，按后者判断会把形状层全跳过）。',
  },
  {
    id: 'ae-layer-and-lookat',
    apps: ['ae'],
    verified: true,
    text: '给 Layer 的 ADBE Vector Rect Size 写 expression 会抛「对象无效」；自适应底框正解是纯色层 + Scale 表达式（text.box 就是这么做的）。圆角也只能退回直角。',
  },
  {
    id: 'ps-com-visible',
    apps: ['ps'],
    verified: true,
    text: 'PS 走 COM（Photoshop.Application.DoJavaScript），需要允许脚本事件且无模态对话框；DisplayDialogs=3 已设。COM 连接会启动/占用真实 Photoshop 进程，能隐藏窗口但启动瞬间仍会闪一下。',
  },
  {
    id: 'ps-no-sandbox',
    apps: ['ps'],
    verified: false,
    text: 'PS 脚本直接改像素，不可撤销到脚本外（adjust.basic / doc.flatten 都是破坏性的）；要无损先复制图层或另存 PSD。',
  },
  {
    id: 'pr-needs-running-app',
    apps: ['pr'],
    verified: true,
    text: 'PR 走 pymiere/CEP 桥，必须 Premiere 正在运行才有桥；未运行时 prRun 会报「未回传结果」。用 adobe_guide{action:"ensure"} 或 autoStart 拉起。',
  },
  {
    id: 'pr-busy-no-result',
    apps: ['pr'],
    verified: true,
    text: '刚导入素材就立刻建序列/重操作会拿不到返回值（node 侧报「JSX 已执行但未写出结果文件」）：PR 还在后台索引，脚本引擎不应答。判据是「等一下再跑同一条就成功」（实测同名一次失败、2s 后成功）——不是桥坏了，别去重启 PR。做法：导入后留沉降时间（pr.seq.import 已内置 700ms）+ 调用方对这条错误做 1–2 次重试。',
  },
  {
    id: 'pr-createnewsequence-modal',
    apps: ['pr'],
    verified: true,
    text: 'app.project.createNewSequence(name, presetPath) 不可用：无论传空串、随意字符串、不存在的路径，还是合法的 .sqpreset 绝对路径，Premiere 2026 都会弹出模态「新建序列」对话框；模态一开，之后所有 evalScript 都拿不到返回，桥静默假死（实测挂住 420s/90s/60s，只能手工关框）。建序列只走 createNewSequenceFromClips（pr.seq.new 且必须给 clips）；要空序列在 GUI 里建。',
  },
  {
    id: 'pr-version-sensitive-qe',
    apps: ['pr'],
    verified: true,
    text: '转场/变速走 qe DOM，对版本敏感：逐条回报成功/失败，不整段失败；失败时按返回的 detail 判断该版本是否暴露该能力，别当成成功。',
  },
  {
    id: 'pr-seq-end-is-ticks',
    apps: ['pr'],
    verified: true,
    text: 'seq.end 不是 Time 对象（没有 .seconds / .ticks），它本身就是一串 ticks（254016000000 ticks/秒）；clip.start / end / duration 才是 Time。所以序列总时长要按 ticks 除，直接读 seq.end.seconds 得到的是 undefined（不是报错，很容易看成「时长未知」）。',
  },
  {
    id: 'pr-keyframe-interp-two-codes',
    apps: ['pr'],
    verified: true,
    text: 'Premiere 关键帧插值只有两类可设：0=线性、1=贝塞尔；2/3/4 一律抛 Invalid parameter（hold / 自动贝塞尔没在脚本层暴露）。新增关键帧默认就是线性。',
  },
  {
    id: 'pr-effect-add-via-qe',
    apps: ['pr'],
    verified: true,
    text: '给片段加效果只能走 qe：clip.components 没有 addComponent / addProperty；qe 侧 qitem.addVideoEffect(qe.project.getVideoEffectByName(name)) 才有效。效果名是本地化显示名（中文版如「高斯模糊」「晕影」），加完以 clip.components 回读数量/名称为准。',
  },
  {
    id: 'pr-es3-no-trim',
    apps: ['pr', 'ae'],
    verified: true,
    text: 'ExtendScript 是 ES3：String.prototype.trim / includes / startsWith、Array.forEach / map / filter、let / const / 箭头函数 / 模板字符串全部不可用（报「xxx is not a function」）。剥空白只能自己写 replace。',
  },
  {
    id: 'pr-fps-may-not-change',
    apps: ['pr'],
    verified: true,
    text: '序列帧率类改动多数版本会失败；seq.settings 成功后回读比对，并把没改上去的字段列出来。',
  },
  {
    id: 'pr-dynamic-link-no-api',
    apps: ['pr', 'ae'],
    verified: true,
    text: 'Dynamic Link 没有脚本接口；AE↔PR 一律以「分层 PSD / 渲染中间件 / 序列帧」为桥（adobe_interop 的 psd2ae / ae2pr / pr2ae）。',
  },
  {
    id: 'pr-no-project-concept',
    apps: ['pr'],
    verified: false,
    text: 'PR 动作直接作用在你当前打开的项目/序列上，没有 project/save 参数；改之前先跑 pr.seq.info 看现状。',
  },
];

/** 本机没被脚本层覆盖、但「完全掌握 Adobe」话题下必须如实交代的部分 */
export const OUT_OF_SCOPE = [
  { app: 'Illustrator', id: 'ai', why: '本插件不驱动 AI（无 COM 脚本入口封装）；矢量稿请在 AI 里做或走 PSD/SVG 过渡。' },
  { app: 'Audition', id: 'au', why: '音频降噪/修音/母带不在脚本层；本插件只做 PR 内的音频增益与淡出（pr.audio.gain）。' },
  { app: 'InDesign', id: 'id', why: '排版稿不在剪辑链上，本插件不驱动。' },
  { app: 'Media Encoder', id: 'ame', why: '没有独立 AME 入口；交付编码走 aerender / adobe_gpu（NVENC）或 PR 的 seq.export。' },
  { app: 'Substance / Dimension / etc.', id: 'other', why: '不在本插件目标内。' },
];

/**
 * 能力全景。
 * @param {object} opts { apps: 实测检测结果, toolNames: string[], counts: {ae,pr,ps}, detail: 'full'|'brief', app: 只看某个 app }
 */
export function adobeGuide(opts = {}) {
  const apps = opts.apps || {};
  const toolNames = Array.isArray(opts.toolNames) ? opts.toolNames : [];
  const counts = opts.counts || {};
  const only = String(opts.app || '').trim().toLowerCase();
  const detail = opts.detail === 'full' ? 'full' : 'brief';

  const installed = {};
  for (const id of ['ae', 'ps', 'pr']) {
    const a = apps[id];
    installed[id] = a && a.found
      ? { found: true, version: a.version, exe: a.exe }
      : { found: false, version: null, exe: null };
  }

  const roles = APP_ROLES
    .filter((r) => !only || r.id === only)
    .map((r) => ({ ...r, installed: installed[r.id] || { found: null } }));

  const boundaries = BOUNDARIES
    .filter((b) => !only || b.apps.includes(only))
    .map((b) => (detail === 'full' ? b : { id: b.id, apps: b.apps, text: b.text, verified: b.verified }));

  const pipelines = PIPELINES.filter(() => !only);

  const report = {
    ok: true,
    action: 'overview',
    apps: installed,
    roles,
    counts,
    tools: toolNames,
    pipelines,
    boundaries,
    outOfScope: only ? OUT_OF_SCOPE.filter((o) => o.id === only) : OUT_OF_SCOPE,
    ruleOfThumb: [
      '镜头内的动画与特效在 AE；镜头之间的节奏与长片时间线在 PR；素材分层与质感在 PS；编码交付走 aerender/adobe_gpu/PR 导出。',
      '跨程序一律以 PSD / 渲染中间件 / 序列帧为桥，不存在脚本层的 Dynamic Link。',
      '改任何东西之前先跑只读检视：adobe_ae_inspect / pr.seq.info / ps.doc.info。',
      '做不成的事在 boundaries 里，别猜；实测过的标 verified:true。',
    ],
    note: detail === 'full'
      ? '边界全文模式；动作清单请用 action="actions"。'
      : '简要模式；要看每条边界的完整上下文用 detail:"full"。',
  };

  if (only && !['ae', 'ps', 'pr'].includes(only)) {
    return {
      ok: false,
      error: `未知 app "${opts.app}"；可用：ae / ps / pr（Illustrator/Audition/InDesign 不在脚本层范围内，见 outOfScope）`,
    };
  }
  return report;
}

/**
 * 把边界按 app 汇总成一句人话，用于动作执行失败时的附加提示。
 * @param {string} app 'ae'|'pr'|'ps'
 */
/**
 * 动作/边界/流派的只读检索索引（v1.16 新增，纯静态，不启动任何 Adobe 应用、不写盘）。
 * @param {object} catalog { ae, pr, ps, genres, boundaries, tools }
 * @param {object} opts { app, query, limit, detail }
 */
export function buildAdobeIndex(catalog = {}, opts = {}) {
  const app = String(opts.app || '').trim().toLowerCase();
  if (app && !['ae', 'ps', 'pr'].includes(app)) {
    return { ok: false, error: `未知 app "${opts.app}"；可用：ae / ps / pr` };
  }
  const query = String(opts.query || '').trim().toLowerCase();
  const limitRaw = Number(opts.limit);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 200) : 50;
  const detail = opts.detail === 'full' ? 'full' : 'brief';
  const apps = app ? [app] : ['ae', 'ps', 'pr'];
  const all = [];
  for (const id of apps) {
    const list = Array.isArray(catalog[id]) ? catalog[id] : [];
    for (const a of list) {
      if (!a || !a.name) continue;
      const params = Object.keys(a.params || {});
      const required = Array.isArray(a.required) ? a.required.slice() : [];
      all.push({ app: id, name: a.name, summary: a.summary || '', params, required });
    }
  }
  const match = (s) => !query || String(s || '').toLowerCase().includes(query);
  const matched = all.filter((it) => match(it.name + ' ' + it.summary + ' ' + it.params.join(' ')));
  const boundaries = (Array.isArray(catalog.boundaries) ? catalog.boundaries : [])
    .filter((b) => (!app || (Array.isArray(b.apps) && b.apps.includes(app))) && match(b.id + ' ' + b.text))
    .map((b) => {
      const full = String(b.text || '');
      return { id: b.id, apps: b.apps || [], verified: !!b.verified, text: detail === 'full' ? full : (full.length > 180 ? full.slice(0, 180) + '…' : full) };
    });
  const genres = (app && app !== 'ae' ? [] : (Array.isArray(catalog.genres) ? catalog.genres : []))
    .filter((g) => match(g.id + ' ' + (g.label || '') + ' ' + (g.summary || '')))
    .map((g) => ({ id: g.id, label: g.label || g.id, recipeCount: g.recipeCount || 0, planCount: g.planCount || 0 }));
  return {
    ok: true,
    action: 'index',
    app: app || 'all',
    query: String(opts.query || ''),
    detail,
    counts: { actions: all.length, matchedActions: matched.length, boundaries: boundaries.length, genres: genres.length },
    total: matched.length,
    shown: Math.min(matched.length, limit),
    truncated: matched.length > limit,
    items: matched.slice(0, limit),
    boundaries,
    genres,
    tools: Array.isArray(catalog.tools) ? catalog.tools : [],
  };
}

export function boundaryHintsFor(app) {
  return BOUNDARIES.filter((b) => b.apps.includes(app)).map((b) => `[${b.id}] ${b.text}`);
}
