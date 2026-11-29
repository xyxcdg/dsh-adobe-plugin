# -*- coding: utf-8 -*-
"""clip_quality.py — 成片质量量尺（运镜 / 卡点 / 调色 / 情绪弧）

用法:
  python clip_quality.py <video.mp4> [max_sec] [audio_analysis.json] [song.wav]

输出: JSON -> 同目录 clip_quality_report.json（并打印前 4KB）

设计要点（每条都是踩过的坑）:
  1) 卡点：真实 beat_times 在整首歌时间轴上，成片是片段 -> 先用 RMS 包络
     交叉相关求片段偏移，再截拍点；且必须同时按「整拍」与「半拍」两个网格比，
     并给出随机基线 chance。否则 onset 太密 / 网格错一拍，命中率恒在 50% 附近=假象。
  2) 调色：先检测上下黑边（letterbox），把黑边裁掉再算 crushed_black / lum，
     否则 2.39 画幅在 16:9 里的黑边会被算成「暗部占比 30%」。
  3) 运镜：Farneback 中位位移 = 相机运动 + 大主体运动的混合，只能相对比较，
     不能当绝对「手抖」读数（已写进字段注释）。
  4) 情绪弧：切点密度随时间 + 峰值位置 + 音画宏观相关；宏观相关低是真实发现
     （细尺度切点跟网格，宏观能流与音频解耦），不是 bug。
"""
import sys, os, json, subprocess, math
import numpy as np
import cv2

FF = os.environ.get("CLIP_Q_FF") or r"C:\Tools\ffmpeg\bin\ffmpeg.exe"
SR = 8000
HOP = 0.02  # 音频包络 hop（秒）

def main():
    if len(sys.argv) < 2:
        print("usage: python clip_quality.py <video.mp4> [max_sec] [audio_analysis.json] [song.wav] [out_json]", file=sys.stderr)
        sys.exit(2)
    mp4 = sys.argv[1]
    max_sec = float(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2] else 1e9
    audio_json = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else None
    wav_arg = sys.argv[4] if len(sys.argv) > 4 and sys.argv[4] else None
    out_arg = sys.argv[5] if len(sys.argv) > 5 and sys.argv[5] else None

    cap = cv2.VideoCapture(mp4)
    if not cap.isOpened():
        print(json.dumps({"ok": False, "error": "无法打开视频: " + mp4}, ensure_ascii=False))
        sys.exit(1)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    n_total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    W = 480

    # ---------- 1) 黑边检测（25 帧均匀采样，按行均值）----------
    def detect_letterbox():
        n_probe = min(25, max(1, n_total))
        idxs = [int(i * (n_total - 1) / max(1, n_probe - 1)) for i in range(n_probe)] if n_total > 1 else [0]
        rows = None; Hh = None
        for fi in idxs:
            cap.set(cv2.CAP_PROP_POS_FRAMES, fi)
            ok, fr = cap.read()
            if not ok: continue
            h, w = fr.shape[:2]
            sc = W / float(w)
            g = cv2.cvtColor(cv2.resize(fr, (W, int(h * sc))), cv2.COLOR_BGR2GRAY).astype(np.float32)
            rm = g.mean(axis=1)
            rows = rm if rows is None else rows + rm
            Hh = g.shape[0]
        if rows is None:
            return 0, 0, 0.0, 1.0
        rows /= float(n_probe)
        thr = 12.0
        top = 0
        while top < Hh and rows[top] < thr: top += 1
        bot = 0
        while bot < Hh and rows[Hh - 1 - bot] < thr: bot += 1
        # 只在黑边真的成比例时承认（避免把暗场误判成黑边）
        if top > Hh * 0.45 or bot > Hh * 0.45:
            return 0, 0, 0.0, 1.0
        frac = (top + bot) / float(Hh)
        return top, bot, round(frac, 4), round(1.0 - frac, 4)

    top, bot, bar_frac, content_frac = detect_letterbox()

    # ---------- 2) 逐帧统计（裁掉黑边后）----------
    cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
    frames = []
    prev_gray = None
    fi = 0
    t0 = cv2.getTickCount()
    while True:
        ok, fr = cap.read()
        if not ok: break
        t = fi / fps
        if t > max_sec: break
        h, w = fr.shape[:2]
        sc = W / float(w)
        small = cv2.resize(fr, (W, max(1, int(h * sc))))
        if top or bot:
            Hh = small.shape[0]
            small = small[top:max(top + 1, Hh - bot), :]
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        b, g, r = [small[:, :, i].astype(np.float32) for i in range(3)]
        lum = (0.299 * r + 0.587 * g + 0.114 * b)
        hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
        sat = hsv[:, :, 1].astype(np.float32) / 255.0
        contrast = float(lum.std())
        over = float((lum > 245).mean())
        under = float((lum < 16).mean())
        rb = float((r - b).mean())
        gb = float((g - b).mean())
        rec = {"t": t, "lum": float(lum.mean()), "contrast": contrast,
               "sat": float(sat.mean()), "over": over, "under": under, "rb": rb, "gb": gb}
        g8 = gray
        if prev_gray is not None and prev_gray.shape == g8.shape:
            d = float(np.abs(g8.astype(np.float32) - prev_gray.astype(np.float32)).mean() / 255.0)
            flow = cv2.calcOpticalFlowFarneback(prev_gray, g8, None, 0.5, 3, 15, 3, 5, 1.2, 0)
            mag = np.sqrt(flow[:, :, 0] ** 2 + flow[:, :, 1] ** 2)
            rec["diff"] = d
            rec["motion"] = float(np.median(mag))
            rec["dx"] = float(np.median(flow[:, :, 0]))
            rec["dy"] = float(np.median(flow[:, :, 1]))
        frames.append(rec)
        prev_gray = g8
        fi += 1
    elapsed = (cv2.getTickCount() - t0) / cv2.getTickFrequency()
    cap.release()
    n = len(frames)
    dur = frames[-1]["t"] if n else 0.0

    # ---------- 3) 切点（多阈值）----------
    def cuts_at(th):
        raw = [i for i in range(1, len(frames)) if frames[i].get("diff", 0) > th]
        out = []
        for i in raw:
            tt = frames[i]["t"]
            if not out or tt - out[-1] > 0.08:
                out.append(tt)
        return out

    CUT_LEVELS = [0.10, 0.20, 0.30, 0.40]
    cut_counts = {("%.2f" % th): len(cuts_at(th)) for th in CUT_LEVELS}
    CUT_TH = 0.20
    cuts = cuts_at(CUT_TH)

    # 分段（供运镜与镜头一致性）
    segs = []
    prev_end = 0.0
    for c in cuts + [dur]:
        if c - prev_end > 0.02:
            segs.append((prev_end, c))
        prev_end = c

    seg_stats = []
    for a, b in segs:
        seg_frames = [f for f in frames if a <= f["t"] < b and "motion" in f]
        if len(seg_frames) < 2:
            continue
        mot = np.array([f["motion"] for f in seg_frames])
        dx = np.array([f["dx"] for f in seg_frames])
        dy = np.array([f["dy"] for f in seg_frames])
        # pan_jitter = 二阶差分 / 一阶差分（越小越顺）
        def jitter(sig):
            if len(sig) < 3: return 0.0
            d1 = np.diff(sig); d2 = np.diff(d1)
            a1 = np.mean(np.abs(d1))
            return float(np.mean(np.abs(d2)) / a1) if a1 > 1e-6 else 0.0
        seg_stats.append({
            "start": round(a, 3), "dur": round(b - a, 3),
            "motion": round(float(np.median(mot)), 4),
            "jitter": round(jitter(dx) + jitter(dy), 4),
            "zoom_bias": round(float(np.mean(dy)) / (float(np.mean(mot)) + 1e-6), 3),
        })
    mot_all = np.array([f["motion"] for f in frames if "motion" in f])
    jit_all = np.array([s["jitter"] for s in seg_stats]) if seg_stats else np.array([0.0])

    # 闪白
    lum_series = np.array([f["lum"] for f in frames])
    flash_count = 0
    prev_l = None
    for L in lum_series:
        if prev_l is not None and L - prev_l > 18:
            flash_count += 1
        prev_l = L

    # ---------- 4) 调色（黑边已裁）----------
    lum_arr = np.array([f["lum"] for f in frames])
    contr_arr = np.array([f["contrast"] for f in frames])
    sat_arr = np.array([f["sat"] for f in frames])
    over_arr = np.array([f["over"] for f in frames])
    under_arr = np.array([f["under"] for f in frames])
    rb_arr = np.array([f["rb"] for f in frames])
    shot_lum = []
    for a, b in segs:
        vs = [f["lum"] for f in frames if a <= f["t"] < b]
        if vs: shot_lum.append(np.mean(vs))
    grading = {
        "mean_lum": round(float(lum_arr.mean()), 2),
        "mean_contrast": round(float(contr_arr.mean()), 2),
        "mean_sat": round(float(sat_arr.mean()), 4),
        "overexposed_ratio": round(float(over_arr.mean()), 4),
        "crushed_black_ratio": round(float(under_arr.mean()), 4),
        "warm_rb_bias": round(float(rb_arr.mean()), 2),
        "shot_lum_std": round(float(np.std(shot_lum)) if len(shot_lum) > 1 else 0.0, 2),
        "sat_p05": round(float(np.percentile(sat_arr, 5)), 4),
        "sat_p95": round(float(np.percentile(sat_arr, 95)), 4),
        "letterbox_frac": bar_frac,
        "content_band_frac": content_frac,
    }

    # ---------- 5) 音频包络 ----------
    def audio_env_mp4(path):
        cmd = [FF, "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"]
        p = subprocess.run(cmd, capture_output=True)
        if p.returncode != 0 or not p.stdout: return None, None
        a = np.frombuffer(p.stdout, dtype=np.float32)
        if a.size == 0: return None, None
        win = int(SR * HOP); m = a.size // win
        if m == 0: return None, None
        rms = np.sqrt((a[:m * win].reshape(m, win) ** 2).mean(axis=1))
        return np.arange(m) * HOP, rms

    def audio_mono(path):
        cmd = [FF, "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"]
        p = subprocess.run(cmd, capture_output=True)
        if p.returncode != 0 or not p.stdout: return None
        return np.frombuffer(p.stdout, dtype=np.float32)

    rms_t, rms = audio_env_mp4(mp4)

    # ---------- 6) 拍网格 ----------
    beats = None; tempo = None; offset = None; beat_src = None
    if rms is not None and len(rms) > 8:
        if audio_json and wav_arg and os.path.exists(audio_json) and os.path.exists(wav_arg):
            try:
                aj = json.load(open(audio_json, encoding="utf-8"))
                bt = [float(x) for x in (aj.get("beat_times") or aj.get("beats") or [])]
                wa = audio_mono(wav_arg)
                if bt and wa is not None and wa.size:
                    wn = int(SR * HOP); m = wa.size // wn
                    wenv = np.sqrt((wa[:m * wn].reshape(m, wn) ** 2).mean(axis=1))
                    x = wenv - wenv.mean(); y = rms - rms.mean()
                    from scipy.signal import correlate
                    cc = correlate(x, y, mode="valid")
                    lag = int(np.argmax(cc)); offset = lag * HOP
                    clip_end = offset + len(rms) * HOP + 0.5
                    beats = [round(b - offset, 4) for b in bt if offset - 0.05 <= b <= clip_end]
                    beat_src = "external_offset_%.3fs" % offset
                    tempo = aj.get("tempo") or aj.get("bpm")
            except Exception as e:
                beat_src = "external_failed:%s" % e
        if not beats:
            d = np.maximum(np.diff(rms, prepend=rms[0]), 0.0)
            thr = d.mean() + 1.0 * d.std()
            merged = []
            for i in list(np.where(d > thr)[0]):
                tt = float(rms_t[i])
                if not merged or tt - merged[-1] >= 0.20:
                    merged.append(tt)
                elif d[i] > d[int(round(merged[-1] / HOP))]:
                    merged[-1] = tt
            if len(merged) > 10:
                beats = merged; beat_src = "clip_peakpick"
                ibi = np.diff(merged); ibi = ibi[(ibi > 0.15) & (ibi < 2.0)]
                if len(ibi) > 3: tempo = round(60.0 / float(np.median(ibi)), 1)

    def align_grid(grid, label):
        g = sorted(grid)
        if len(g) < 2: return None
        gaps = np.diff(g); mg = float(np.mean(gaps))
        out = {"n": len(g),
               "chance_hit_50ms": round(min(1.0, 0.10 / mg), 3),
               "chance_hit_100ms": round(min(1.0, 0.20 / mg), 3)}
        for th in CUT_LEVELS:
            cs = cuts_at(th)
            if not cs: continue
            dv = np.array([abs(min(g, key=lambda x: abs(x - c)) - c) for c in cs])
            out["th%.2f" % th] = {
                "n_cuts": len(cs),
                "hit_50ms": round(float((dv <= 0.05).mean()), 3),
                "hit_100ms": round(float((dv <= 0.10).mean()), 3),
                "median_dev_ms": round(float(np.median(dv) * 1000), 1),
            }
        return out

    beat_align = None
    if beats:
        bs = sorted(beats)
        beat_align = {
            "n_beats": len(bs), "tempo_clip": tempo, "source": beat_src,
            "offset_sec": round(offset, 3) if offset is not None else None,
            "beat_gap_med_ms": round(float(np.median(np.diff(bs))) * 1000, 1) if len(bs) > 1 else None,
            "beat_grid": align_grid(bs, "beat"),
        }
        half = sorted(set([round(b, 4) for b in bs] +
                          [round((bs[i] + bs[i + 1]) / 2.0, 4) for i in range(len(bs) - 1)]))
        beat_align["half_grid"] = align_grid(half, "half")

    # ---------- 7) 音画宏观相关（0.5s 桶）----------
    avsync = None
    if rms_t is not None and len(rms) > 4:
        bin_s = 0.5
        nb = int(dur / bin_s) + 1
        mot_b = np.zeros(nb); lum_b = np.zeros(nb); aud_b = np.zeros(nb); cnt = np.zeros(nb)
        for f in frames:
            k = min(nb - 1, int(f["t"] / bin_s))
            mot_b[k] += f.get("motion", 0.0); lum_b[k] += f["lum"]; cnt[k] += 1
        for i in range(nb):
            if cnt[i] > 0: mot_b[i] /= cnt[i]; lum_b[i] /= cnt[i]
        for j in range(len(rms)):
            k = min(nb - 1, int(rms_t[j] / bin_s))
            aud_b[k] = max(aud_b[k], rms[j])
        def corr(x, y):
            x = x - x.mean(); y = y - y.mean()
            d = math.sqrt((x * x).sum() * (y * y).sum())
            return float((x * y).sum() / d) if d > 1e-9 else 0.0
        avsync = {"corr_motion_audio": round(corr(mot_b, aud_b), 3),
                  "corr_lum_audio": round(corr(lum_b, aud_b), 3),
                  "corr_onset": round(corr(np.maximum(0, np.diff(mot_b, prepend=mot_b[0])),
                                           np.maximum(0, np.diff(aud_b, prepend=aud_b[0]))), 3)}

    # ---------- 8) 情绪弧 ----------
    cut_ts = np.array(cuts) if cuts else np.array([])
    density = [int(((cut_ts >= i) & (cut_ts < i + 1)).sum()) for i in range(int(dur) + 1)]
    peak_t = float(np.argmax(density) + 0.5) if density else 0.0
    arc = {
        "dur": round(dur, 2), "n_cuts": len(cuts),
        "cpm": round(len(cuts) / dur * 60, 1) if dur > 0 else 0,
        "cpm_by_threshold": {k: round(v / dur * 60, 1) if dur > 0 else 0 for k, v in cut_counts.items()},
        "seg_count": len(segs),
        "seg_median_dur": round(float(np.median([b - a for a, b in segs])), 3) if segs else 0,
        "median_diff": round(float(np.median([f["diff"] for f in frames[1:]])), 4) if len(frames) > 1 else 0,
        "cut_density_per_sec": density,
        "peak_cut_bin_sec": peak_t,
        "peak_at_frac": round(peak_t / dur, 3) if dur > 0 else 0,
        "flash_count": flash_count,
        "flash_ratio": round(flash_count / max(1, len(cuts)), 3) if cuts else 0,
    }
    if rms_t is not None and len(rms) > 2:
        pt = float(rms_t[int(np.argmax(rms))])
        arc["audio_peak_sec"] = round(pt, 2)
        arc["audio_peak_frac"] = round(pt / dur, 3) if dur > 0 else 0

    result = {
        "ok": True,
        "file": os.path.basename(mp4), "fps": fps,
        "duration": round(dur, 2), "frames_analyzed": n,
        "analyze_sec": round(elapsed, 1),
        "frame_size": {"W": W, "letterbox_top": top, "letterbox_bottom": bot},
        "camera_move": {
            "pan_jitter_median": round(float(np.median(jit_all)), 4),
            "motion_median": round(float(np.median(mot_all)) if len(mot_all) else 0.0, 4),
            "segments_scored": len(seg_stats),
            "sample_segs": sorted(seg_stats, key=lambda s: -s["motion"])[:5],
            # 注意：Farneback 中位位移=相机运动+主体运动混合，只可相对比较
        },
        "grading": grading,
        "beat_align": beat_align,
        "av_sync": avsync,
        "arc": arc,
    }
    out = out_arg or os.path.join(os.path.dirname(os.path.abspath(__file__)), "clip_quality_report.json")
    json.dump(result, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print("REPORT ->", out)
    print(json.dumps(result, ensure_ascii=False, indent=2)[:4000])

if __name__ == "__main__":
    main()
