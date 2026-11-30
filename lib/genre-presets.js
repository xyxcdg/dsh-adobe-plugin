/**
 * lib/genre-presets.js — 类型片导演预设（AI 剪辑师的分流派配方）
 *
 * 输入 genre + comp(+intensity)，输出：
 *   recipe     —— 人读的手法说明（多维度：色彩/运镜/节奏/文字/情绪）
 *   plan       —— 可直接作为 adobe_ae_action 的 steps 执行的步骤数组（每条已过 validateAction）
 *   manual     —— 需用户按内容补参的步骤（如需要节拍点 times、指定文本层）
 *   checks     —— 验收判据
 * 关键设计：所有进 plan 的步骤都用 all:true（作用于整片），保证无 comp/layers 也能跑；
 *           凡是缺必填参数（如 times）的动作一律降级到 manual，绝不塞进 plan 让用户跑空。
 */
import { validateAction } from './actions.js';

const GENRES = {
  ad: {
    label: '广告创意 / 明快卡点',
    recipe: [
      '色彩：通透高饱和 —— 提亮 + 加对比 + 提饱和，去灰',
      '影调：Exposure 微提 + Vibrance 自然饱和，皮肤/产品不发灰',
      '运镜：punchIn 推近做冲击 + snappy 缓动，卡点弹跳',
      '视觉：Glow 提亮高光做质感；卡点处白闪转场',
      '文字：title 大字 + slideUp/scalePop 入场（需指定文本层）',
      '情绪：快、亮、爽；平均镜长偏短，节拍命中',
    ],
    steps: [
      { name: 'color.grade', params: { brightness: 6, contrast: 14, saturation: 20 }, _scale: ['contrast', 'saturation'] },
      { name: 'grade.filmic', params: { exposure: 0.12, vibrance: 22 }, _scale: ['vibrance'] },
      { name: 'transform.motion', params: { mode: 'punchIn', scaleFrom: 100, scaleTo: 108, ease: true }, _scale: ['scaleTo'] },
      { name: 'fx.glow', params: { threshold: 62, radius: 28, intensity: 0.6 }, _scale: ['intensity'] },
      { name: 'ease.preset', params: { props: ['Position', 'Scale'], preset: 'snappy' }, _noscale: true },
    ],
    manual: [
      { step: 'beat.sync', need: 'times', hint: '传入卡点时间数组，mode:"scale" amount≈8 做节拍弹跳' },
      { step: 'transition.flash', need: 'times', hint: '传入卡点时间，color:[255,255,255] peak:100 做白闪' },
      { step: 'text.style', need: 'layers(文本层)', hint: 'preset:"title" 大字；配合 text.animator preset:"slideUp"' },
    ],
    checks: ['卡点命中：节拍点与画面切点/弹跳对齐', '高光有 Glow 但不糊', '平均镜长明显短于剧情片'],
  },

  red_promo: {
    label: '红色宣传 / 主旋律庄重',
    recipe: [
      '色彩：暖调偏红金 —— 轻微红/金 Tint，饱和克制不艳',
      '影调：Exposure 克制、对比适中，庄重不透亮',
      '运镜：drift 缓移为主，稳重不炫技；关键处 punchIn 一次',
      '视觉：Glow 柔化高光做史诗感；标语大字',
      '文字：title 大字标语 + 慢缓动入场；金色描边（需指定文本层）',
      '情绪：正、稳、宏大；节奏缓，留白给标语',
    ],
    steps: [
      { name: 'color.grade', params: { brightness: 2, contrast: 10, saturation: 8, tintColor: [200, 34, 34], tintAmount: 16 }, _scale: ['contrast', 'tintAmount'] },
      { name: 'grade.filmic', params: { exposure: 0.05, vibrance: 10 }, _scale: ['vibrance'] },
      { name: 'transform.motion', params: { mode: 'drift', dx: 0, dy: -6, ease: true }, _scale: ['dy'] },
      { name: 'fx.glow', params: { threshold: 72, radius: 42, intensity: 0.4 }, _scale: ['intensity'] },
    ],
    manual: [
      { step: 'text.style', need: 'layers(文本层)', hint: 'preset:"title" 大字标语；stroke 金色 [212,175,55]' },
      { step: 'text.animator', need: 'layers + preset', hint: 'preset:"slideUp" 稳重入场' },
      { step: 'ease.preset', need: 'layers', hint: 'preset:"smoothsoft" 让缓动更沉' },
    ],
    checks: ['整体偏暖不偏紫', '标语出现有留白、缓动不生硬', '无过度炫技运镜'],
  },

  tragedy: {
    label: '悲剧 / 崩溃式',
    recipe: [
      '色彩：低饱和冷调 —— 降饱和 + 冷 Tint（青蓝），压暗',
      '影调：Exposure 压低、Vibrance 负，制造阴郁',
      '运镜：punchOut 缓慢拉回 / 长时 drift，压抑不推进',
      '视觉：flicker 频闪做故障感/崩溃感（间隔帧小、亮度跳变）',
      '关键帧：smooth 沉缓，避免弹跳的"爽感"',
      '文字：minimal 素字 + 长淡入；台词 caption 用「」',
      '情绪：沉、裂、崩；长镜与一瞬频闪形成落差',
    ],
    steps: [
      { name: 'color.grade', params: { brightness: -8, contrast: 6, saturation: -32, tintColor: [150, 168, 200], tintAmount: 14 }, _scale: ['saturation', 'tintAmount'] },
      { name: 'grade.filmic', params: { exposure: -0.18, vibrance: -12 }, _scale: ['vibrance'] },
      { name: 'transform.motion', params: { mode: 'punchOut', scaleFrom: 104, scaleTo: 100, ease: true }, _scale: ['scaleFrom'] },
      { name: 'layer.strobe', params: { mode: 'flicker', intervalFrames: 3, lo: 38, hi: 100 }, _scale: ['intervalFrames'] },
      { name: 'keyframe.shape', params: { props: ['Position', 'Scale', 'Opacity'], mode: 'smooth', influence: 82 }, _scale: ['influence'] },
    ],
    manual: [
      { step: 'layer.strobe', need: 'mode:"decimate"', hint: '抽帧降帧做卡顿崩溃感，effectFps≈8' },
      { step: 'text.style', need: 'layers(文本层)', hint: 'preset:"minimal"，长时间淡入' },
      { step: 'text.caption', need: 'captions', hint: '[{text,t,dur}] 台词条，bracket:true 用「」' },
      { step: 'transition.flash', need: 'times', hint: '崩溃点少量黑闪（color:[0,0,0]）比白闪更压抑' },
    ],
    checks: ['整体低饱和偏冷', '有可见的频闪/故障帧与长镜形成的落差', '无明快乐观的配色或弹跳'],
  },
};

function applyIntensity(st, k) {
  const p = { ...st.params };
  if (!st._noscale) {
    for (const f of (st._scale || [])) {
      if (typeof p[f] === 'number') p[f] = Math.round(p[f] * k * 100) / 100;
    }
  }
  return p;
}

export function genrePreset(args) {
  const a = args || {};
  const key = String(a.genre || '').toLowerCase();
  const g = GENRES[key];
  if (!g) return { ok: false, error: `未知 genre "${a.genre}"；可用：${Object.keys(GENRES).join(', ')}`, available: Object.keys(GENRES) };
  const comp = a.comp ? String(a.comp) : '<COMP>';
  let k = typeof a.intensity === 'number' ? a.intensity : 0.7;
  if (!(k > 0)) k = 0.7;
  if (k > 1) k = 1;

  const plan = [];
  const demoted = [];
  for (const st of g.steps) {
    const params = { comp, all: true, ...applyIntensity(st, k) };
    const v = validateAction(st.name, params);
    if (v.ok) plan.push({ name: st.name, params });
    else demoted.push({ name: st.name, error: v.error });
  }

  return {
    ok: true,
    genre: key,
    label: g.label,
    comp,
    intensity: k,
    recipe: g.recipe,
    plan,
    manual: g.manual,
    checks: g.checks,
    usage: 'plan 可直接作为 adobe_ae_action 的 steps（需先把 comp 换成真实合成名，plan 内已带 all:true）；' +
           'manual 里的步骤需你按内容补参数（节拍点 times / 文本层名 / 台词）后再单独执行。',
    demoted,
  };
}

export function listGenres() {
  return Object.entries(GENRES).map(([id, g]) => ({ id, label: g.label, recipeCount: g.recipe.length, planCount: g.steps.length }));
}
