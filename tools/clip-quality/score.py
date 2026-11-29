# -*- coding: utf-8 -*-
"""score.py — 把 clip_quality.py 的原始量尺读成「分维度评分 + 等级 + 依据」

用法:
  python score.py <clip_quality_report.json> [ref_reference.json]

口径说明（重要，别当绝对真值）:
  · 卡点 / 调色 / 运镜 / 情绪 用 rubric_v1 的绝对档位（透明写出边界），
    它们是「相对专业的经验尺」，不是行业金标准；价值在于同口径可比、可回归。
  · 密度  是唯一「可与参考片直接比」的维度：两边都用同一套帧差阈值计数，
    所以 cpm 逐阈值对比是可信的对标（参考片数值来自 tmp_ref_profile.json）。
  · 每一个分数都附 band 与 note，说明它凭什么这么给。
"""
import sys, os, json

# ---------- 各维度 rubric（透明边界）----------
def score_beat(b):
    if not b:
        return None, "na", "无拍网格（缺 audio_analysis.json 或 wav）"
    hg = b.get("half_grid") or b.get("beat_grid")
    if not hg:
        return None, "na", "无对齐结果"
    # 选切点数量最接近计划量的那一档；此处取 th0.20（与成片计划切点密度最贴近）
    t = hg.get("th0.20") or hg.get("th0.30") or hg.get("th0.10")
    if not t:
        return None, "na", "该档无切点"
    dev = t.get("median_dev_ms", 999)
    hit = t.get("hit_50ms", 0)
    chance = hg.get("chance_hit_50ms", 0.2)
    # 相位分：中位偏差越小越高
    if dev <= 20:   phase = 100
    elif dev <= 50: phase = 100 - (dev - 20) * (30 / 30.0)     # 20→100, 50→70
    elif dev <= 120: phase = 70 - (dev - 50) * (30 / 70.0)     # 50→70, 120→40
    else:           phase = max(0.0, 40 - (dev - 120) / 6.0)
    ratio = hit / chance if chance > 1e-6 else 0
    mult = 1.0 if ratio >= 1.3 else (0.7 if ratio >= 1.1 else 0.45)
    sc = round(phase * mult)
    band = "强锁" if dev <= 25 and ratio >= 1.5 else ("有锁" if ratio >= 1.2 else "近随机")
    note = "中位偏差 %.1f ms、命中 %.0f%% vs 随机 %.0f%%（%.1f×）" % (dev, hit * 100, chance * 100, ratio)
    return sc, band, note

def score_density(arc, ref):
    if not arc or not ref:
        return None, "na", "缺密度或参考"
    meas = arc.get("cpm_by_threshold") or {}
    rcpm = ref.get("cpm") or {}
    def norm(d):
        out = {}
        for k, v in d.items():
            try: out["%.2f" % float(k)] = float(v)
            except Exception: pass
        return out
    meas = norm(meas); rcpm = norm(rcpm)
    keys = [k for k in ["0.10", "0.20", "0.30", "0.40"] if k in meas and k in rcpm]
    if not keys:
        return None, "na", "无可比阈值"
    errs = []
    detail = {}
    for k in keys:
        e = abs(meas[k] - rcpm[k]) / rcpm[k] if rcpm[k] > 0 else 1.0
        errs.append(e); detail[k] = {"clip": round(meas[k], 1), "ref": round(rcpm[k], 1), "err": round(e, 3)}
    merr = sum(errs) / len(errs)
    sc = round(max(0, min(100, 100 * (1 - merr))))
    band = "贴近" if merr <= 0.15 else ("接近" if merr <= 0.35 else "偏离")
    note = "平均相对误差 %.1f%%（band %.2f）" % (merr * 100, merr)
    return sc, band, note

def score_camera(cm):
    if not cm:
        return None, "na", "无运镜数据"
    j = cm.get("pan_jitter_median", 0)
    if j <= 2:   sc, band = 95, "稳定"
    elif j <= 4: sc, band = 80, "适度"
    elif j <= 8: sc, band = 60, "明显"
    elif j <= 15:sc, band = 40, "抖动"
    else:        sc, band = 20, "很抖"
    note = "pan_jitter=%.2f（motion=%.2f，%d 段）；仅可相对比较：Farneback 中位位移含主体运动" % (
        j, cm.get("motion_median", 0), cm.get("segments_scored", 0))
    return sc, band, note

def score_grading(g):
    if not g:
        return None, "na", "无调色数据"
    cb = g.get("crushed_black_ratio", 0)
    sat = g.get("mean_sat", 0)
    con = g.get("mean_contrast", 0)
    lum = g.get("mean_lum", 0)
    def bell(x, lo, hi, ideal):
        if lo <= x <= hi: 
            return 1.0 - abs(x - ideal) / max(ideal - lo, hi - ideal, 1e-6) * 0.25
        return max(0.0, 1.0 - min(abs(x - lo), abs(x - hi)) / max(ideal, 1e-6))
    s_cb = bell(cb, 0.02, 0.15, 0.06)
    s_sat = bell(sat, 0.12, 0.40, 0.25)
    s_con = bell(con, 35, 75, 55)
    s_lum = bell(lum, 40, 110, 70)
    sc = round(100 * (0.30 * s_cb + 0.25 * s_sat + 0.25 * s_con + 0.20 * s_lum))
    band = "电影感" if sc >= 75 else ("可用" if sc >= 55 else "偏平/偏脏")
    note = "暗部%.1f%% 饱和%.3f 对比%.1f 平均亮度%.1f（已扣黑边 %.1f%%）" % (
        cb * 100, sat, con, lum, g.get("letterbox_frac", 0) * 100)
    return sc, band, note

def score_emotion(arc):
    if not arc:
        return None, "na", "无情绪弧数据"
    pk = arc.get("peak_at_frac", 0)
    # 崩溃式：峰值应在后半段（0.55-0.85）
    d = abs(pk - 0.70)
    s_peak = max(0.0, 1.0 - d / 0.35) * 100
    cpm = arc.get("cpm", 0)
    s_dense = min(100.0, cpm / 180.0 * 100)   # 176cpm≈参考量级
    sc = round(0.6 * s_peak + 0.4 * s_dense)
    band = "弧线清晰" if sc >= 70 else ("尚可" if sc >= 50 else "平坦")
    note = "峰值%.0f%%处（理想≈70%%）、cpm=%.0f；峰值位置只对「先抑后爆」类题材成立" % (pk * 100, cpm)
    return sc, band, note

def main():
    if len(sys.argv) < 2:
        print("usage: python score.py <report.json> [ref_reference.json]", file=sys.stderr); sys.exit(2)
    rep = json.load(open(sys.argv[1], encoding="utf-8"))
    here = os.path.dirname(os.path.abspath(__file__))
    refp = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else os.path.join(here, "ref_reference.json")
    ref = json.load(open(refp, encoding="utf-8")) if os.path.exists(refp) else None

    dims = {}
    for name, fn, arg in [
        ("beat_lock", score_beat, rep.get("beat_align")),
        ("density_vs_ref", score_density, (rep.get("arc"), ref)),
        ("camera", score_camera, rep.get("camera_move")),
        ("grading", score_grading, rep.get("grading")),
        ("emotion", score_emotion, rep.get("arc")),
    ]:
        if name == "density_vs_ref":
            s, band, note = fn(arg[0], arg[1])
        else:
            s, band, note = fn(arg)
        dims[name] = {"score": s, "band": band, "note": note}

    weights = {"beat_lock": 0.25, "density_vs_ref": 0.20, "camera": 0.15, "grading": 0.20, "emotion": 0.20}
    tot = 0.0; wsum = 0.0
    for k, w in weights.items():
        s = dims[k]["score"]
        if s is not None:
            tot += s * w; wsum += w
    overall = round(tot / wsum) if wsum else None

    result = {
        "ok": True, "file": rep.get("file"), "duration": rep.get("duration"),
        "rubric": "rubric_v1（绝对档位，透明边界；仅 density 可与参考片直接比）",
        "overall": overall,
        "dims": dims,
        "caveats": [
            "卡点：必须按半拍网格比并看 chance 基线，整拍网格会把上限压到~50%",
            "运镜：pan_jitter 混合相机运动与主体运动，只能相对另一条片比较",
            "调色：crushed_black 已扣黑边（原始报 31.7% 是 2.39 画幅黑边造成的假象）",
            "情绪弧：peak_at_frac 只对「先抑后爆」题材成立，抒情/平稳题材不适用",
            "A/V 宏观相关（av_sync ≈0.08/0.12）低是真实发现：细尺度切点跟网格，宏观能流与音频解耦",
        ],
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))

if __name__ == "__main__":
    main()
