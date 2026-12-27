/**
 * lib/rules.js —— Adobe 工作方式的硬规则（不是建议，是要写进插件里的约定）
 *
 * 背景（老爹 2026-12-27）：「注意 Adobe 的软件一般是联合起来使用的」。
 * 这条要落到代码里，否则 AI 会把它当成「一个软件干完一切」的单体工具，
 * 于是在 AE 里硬造本该由 PS 做的分层、在 AE 里硬做本该由 PR 做的剪辑。
 *
 * 用法：adobe_interop { action:'plan' } 会把 RULES 一并返回，
 * 任何跨程序规划（含木偶动画）都必须先读一遍。
 */

export const APP_ROLES = [
  { app: 'Photoshop', id: 'ps', role: '素材生产层', does: ['分层抠图/拆部件', '色彩与质感', '文字排版稿', '逐帧画的单帧'], entry: 'adobe_ps_script' },
  { app: 'After Effects', id: 'ae', role: '动画合成层', does: ['关键帧/表达式', '木偶关节与父子链', '摄像机与 3D', '粒子/光效/调色', '图层级合成'], entry: 'adobe_ae_action / adobe_ae_script' },
  { app: 'Premiere Pro', id: 'pr', role: '剪辑时间线层', does: ['多机位与长片剪辑', '音频对轨与混音', '卡点排片', '字幕与交付'], entry: 'adobe_pr_action / adobe_pr_script' },
  { app: 'Media Encoder', id: 'ame', role: '交付编码层', does: ['批量转码', '多平台版本导出'], entry: 'aerender / adobe_gpu（NVENC 硬编）' },
  { app: 'Audition', id: 'au', role: '声音层', does: ['降噪/修音/母带'], entry: '外部（本插件不驱动）' },
];

export const PIPELINES = [
  {
    id: 'puppet',
    name: '木偶 / 纸偶动画（cut-out）',
    chain: ['PS 拆部件成分层 PSD', 'PSD → AE 分层合成', 'AE 建关节 null 链 + 部件父子绑定', 'AE 姿态关键帧（可 HOLD 逐格）', 'AE 渲染 → PR 排片配乐', '导出编码'],
    actions: ['adobe_interop{action:"psd2ae"}', 'rig.cutout', 'anim.step', 'layer.strobe', 'adobe_ae_render', 'adobe_interop{action:"ae2pr"}'],
    rule: '单张合并图做不了部件级木偶：必须先在 PS 分层，这是整条链的第一个前提，不是可选项。',
  },
  {
    id: 'frame',
    name: '逐帧 / 定格（手绘格、定格拍）',
    chain: ['序列帧命名（前缀+定宽数字）', 'AE 序列导入 + conform 帧率', '降帧/逐格量化关键帧', 'AE 渲染', 'PR 排片'],
    actions: ['asset.sequence', 'anim.step', 'layer.strobe', 'adobe_ae_render'],
    rule: '定格感来自「低 conform 帧率 + 关键帧 HOLD」，不是靠位置抖动凑出来的。',
  },
  {
    id: 'promo',
    name: '宣传片 / 广告片',
    chain: ['AE 做镜头内特效与文字动效', 'AE 渲染中间件', 'PR 拼镜头 + 卡点 + 混音', '导出多版本'],
    actions: ['adobe_genre{action:"preset"}', 'adobe_ae_action', 'adobe_ae_render', 'adobe_interop{action:"ae2pr"}', 'adobe_gpu{action:"remux"}'],
    rule: '镜头内的动画在 AE 做，镜头之间的节奏在 PR 做；不要用 AE 拼长片时间线。',
  },
  {
    id: 'manga_video',
    name: '漫画/插画动态化（静止系）',
    chain: ['原页画质审计', 'AE 分层与视差运镜', '文字/拟声动效', 'PR 卡点排片'],
    actions: ['adobe_native{action:"verify"}', 'pip.layout', 'transform.motion', 'adobe_interop{action:"ae2pr"}'],
    rule: '素材来源先过 adobe_native 审计（原生/已授权），再过动画。',
  },
];

export const RULES = [
  '① Adobe 不是单体软件：PS 产素材、AE 做镜头内动画、PR 排片与混音、AME 交付编码。任何任务先问「这一步该由哪个软件做」。',
  '② 跨程序一律以「分层 PSD / 渲染中间件 / 序列帧」为桥；Dynamic Link 没有脚本接口，别指望脚本能建。',
  '③ 木偶/纸偶动画的前置条件是分层 PSD（PS 拆部件），不是 AI 凭一张合并图硬做。',
  '④ AE 2025 脚本无法创建 Puppet Pin（ADBE FreePin3 可加效果但 ARAP 组无 pin 可建），可脚本的木偶路线 = 关节 null 链 + 父子绑定（rig.cutout / rig.joints）。',
  '⑤ 定格/逐帧 = 序列导入（asset.sequence）+ 低 conform 帧率 + 关键帧 HOLD（anim.step），三者缺一就不是定格感。',
  '⑥ 长片剪辑不进 AE；AE 只出「镜头件」，PR 负责时间线与音频。',
  '⑦ 每一步都要能回读验证（本插件的 verify 字段），不接受「看起来改了」。',
  '⑧ 默认规格：1920×1080 / 60fps（老爹 2026-12-27 定）。新建合成 comp.create 不传尺寸与帧率就用它；只有做定格逐帧时才显式降到 12/24fps。',
];

export function rulesPayload() {
  return { ok: true, rules: RULES, apps: APP_ROLES, pipelines: PIPELINES };
}
