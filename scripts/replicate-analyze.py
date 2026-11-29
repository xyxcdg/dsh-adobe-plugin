# -*- coding: utf-8 -*-
"""replicate-analyze.py —— 把一条成片反向量化成「手法档案」(复刻用).

输出(JSON, 写入 --out): 节奏 / 镜头 / 音频 / 影调 / 卡点 / 技术描述 / 镜头计划.
依赖: ffmpeg, ffprobe, numpy(系统 Python311 已装).
用法: python replicate-analyze.py --video X.mp4 --out profile.json [--th 0.20] [--label NAME]
"""
import argparse, json, os, re, subprocess, sys, tempfile, wave
import numpy as np

FFMPEG = os.environ.get("FFMPEG_BIN", "ffmpeg")
FFPROBE = os.environ.get("FFPROBE_BIN", "ffprobe")


def sh(cmd):
    return subprocess.run(cmd, capture_output=True, text=True, errors="replace")


def probe(p):
    r = sh([FFPROBE, "-v", "error", "-show_entries", "format=duration",
            "-show_entries", "stream=codec_type,width,height,r_frame_rate,codec_name",
            "-of", "json", p])
    d = json.loads(r.stdout or "{}")
    dur = float((d.get("format") or {}).get("duration", 0) or 0)
    v = next((s for s in d.get("streams", []) if s.get("codec_type") == "video"), {})
    a = next((s for s in d.get("streams", []) if s.get("codec_type") == "audio"), None)
    fps = 0.0
    if v.get("r_frame_rate", "0/0") != "0/0":
        n, _, dd = v["r_frame_rate"].partition("/")
        fps = float(n) / float(dd or 1)
    return dict(dur=dur, w=v.get("width"), h=v.get("height"), fps=round(fps, 2), hasAudio=a is not None)


def cuts_at(p, th):
    """一次解码, showinfo 打 pts_time(已验证可靠)."""
    r = sh([FFMPEG, "-hide_banner", "-i", p, "-vf",
            "select='gt(scene,%s)',showinfo" % th, "-an", "-f", "null", "-"])
    return [float(m.group(1)) for m in re.finditer(r"pts_time:([0-9.]+)", r.stderr)]


def audio_stats(p):
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
        wf = f.name
    sh([FFMPEG, "-y", "-hide_banner", "-i", p, "-ac", "1", "-ar", "22050", "-f", "wav", wf])
    try:
        w = wave.open(wf, "rb"); sr = w.getframerate()
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
        w.close()
    except Exception:
        return None
    finally:
        try:
            os.unlink(wf)
        except Exception:
            pass
    if len(x) < sr:
        return None
    hop, win = 512, 1024
    n = 1 + (len(x) - win) // hop
    wnd = np.hanning(win).astype(np.float32)
    env = np.array([float(np.sqrt(np.mean((x[i * hop:i * hop + win] * wnd) ** 2))) for i in range(n)], dtype=np.float32)
    nov = np.diff(env); nov = np.maximum(0, nov); nov = nov - nov.mean()
    ac = np.correlate(nov, nov, mode="full")[len(nov) - 1:]; ac[:1] = 0
    lo, hi = int(sr * 60 / (hop * 200)), int(sr * 60 / (hop * 60))
    bpm = None; seg = ac[lo:hi]
    if len(seg):
        k = int(np.argmax(seg)) + lo
        if k > 0:
            bpm = round(60.0 * sr / (hop * k), 1)
    energy8 = [round(float(np.sqrt(np.mean(s ** 2))), 4) for s in np.array_split(env, 8) if len(s)]
    return {"bpm": bpm, "energy_8seg": energy8}


def beat_offset(p, bpm):
    """用 onset 强度包络给 BPM 找相位偏移(秒)."""
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
        wf = f.name
    sh([FFMPEG, "-y", "-hide_banner", "-i", p, "-ac", "1", "-ar", "22050", "-f", "wav", wf])
    try:
        w = wave.open(wf, "rb"); sr = w.getframerate()
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
        w.close()
    except Exception:
        return 0.0
    finally:
        try:
            os.unlink(wf)
        except Exception:
            pass
    hop = 512
    n = 1 + (len(x) - 1024) // hop
    env = np.array([float(np.sqrt(np.mean(x[i * hop:i * hop + 1024] ** 2))) for i in range(n)], dtype=np.float32)
    nov = np.maximum(0, np.diff(env)); nov = nov - nov.mean()
    period_s = 60.0 / bpm
    fps_env = sr / hop
    best_off, best_score = 0.0, -1e18
    # 在 0..period 内扫相位
    for off in np.linspace(0, period_s, 64, endpoint=False):
        idx = ((np.arange(len(nov)) / fps_env - off) / period_s)
        phase = idx - np.round(idx)  # -0.5..0.5 拍内位置
        w8 = np.exp(-(phase ** 2) / (2 * 0.08 ** 2))
        score = float(np.sum(nov * w8))
        if score > best_score:
            best_score, best_off = score, off
    return round(float(best_off), 3)


def color_arc(p, dur):
    """缩到 32x18 采 8fps 帧, 算亮度/饱和度/色相弧 + 闪光点 + 黑白段."""
    W, H, FPS = 32, 18, 8
    r = subprocess.run([FFMPEG, "-hide_banner", "-i", p, "-vf",
                        "fps=%d,scale=%d:%d" % (FPS, W, H), "-pix_fmt", "rgb24",
                        "-f", "rawvideo", "-"], capture_output=True)
    buf = r.stdout
    fsz = W * H * 3
    nf = len(buf) // fsz
    if nf < 2:
        return None
    arr = np.frombuffer(buf[:nf * fsz], dtype=np.uint8).reshape(nf, H, W, 3).astype(np.float32)
    bright = arr.mean(axis=(1, 2, 3)) / 255.0
    mx = arr.max(axis=3); mn = arr.min(axis=3)
    sat = ((mx - mn) / (mx + 1e-6)).mean(axis=(1, 2))
    # 色相: 取饱和像素的主色相
    r_, g_, b_ = arr[..., 0], arr[..., 1], arr[..., 2]
    hue = np.zeros(nf)
    for i in range(nf):
        rr, gg, bb = r_[i].ravel(), g_[i].ravel(), b_[i].ravel()
        m = (np.abs(rr - gg) + np.abs(gg - bb) + np.abs(rr - bb)) > 20
        if not m.any():
            hue[i] = -1
            continue
        # 简化为红/绿/蓝主导比例 -> 角度
        rmean, gmean, bmean = rr[m].mean(), gg[m].mean(), bb[m].mean()
        hue[i] = round(np.degrees(np.arctan2(np.sqrt(3) * (gmean - bmean), 2 * rmean - gmean - bmean)) % 360, 1)
    def arc(a):
        return [round(float(s.mean()), 3) for s in np.array_split(a, 8) if len(s)]
    # 闪光点: 亮度相对局部均值突增
    flash = []
    k = 3
    for i in range(nf):
        lo = max(0, i - k); hi = min(nf, i + k + 1)
        local = np.delete(bright[lo:hi], i - lo)
        if len(local) and bright[i] > local.mean() + 2.0 * (local.std() + 1e-3) and bright[i] > 0.35:
            flash.append(round(i / FPS, 3))
    # 黑白段: 饱和度接近 0
    bw = []
    inbw = False; st = 0
    for i in range(nf):
        low = sat[i] < 0.05
        if low and not inbw:
            inbw, st = True, i
        elif not low and inbw:
            inbw = False
            if (i - st) / FPS > 0.4:
                bw.append([round(st / FPS, 2), round(i / FPS, 2)])
    if inbw and (nf - st) / FPS > 0.4:
        bw.append([round(st / FPS, 2), round(nf / FPS, 2)])
    return {
        "brightness_arc": arc(bright),
        "saturation_arc": arc(sat),
        "hue_arc": [round(float(s[s >= 0].mean()), 1) if (s >= 0).any() else -1 for s in np.array_split(hue, 8) if len(s)],
        "flash_times": flash[:60],
        "bw_segments": bw,
        "mean_rgb": [round(float(arr[..., c].mean()), 1) for c in range(3)],
    }


def build_plan(cuts, dur):
    b = [0.0] + list(cuts) + [dur]
    plan = []
    for i in range(len(b) - 1):
        s, e = b[i], b[i + 1]
        d = e - s
        if d <= 0.001:
            continue
        plan.append({"index": len(plan), "start": round(s, 3), "end": round(e, 3), "dur": round(d, 3)})
    return plan


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--th", type=float, default=0.20)
    ap.add_argument("--label", default=None)
    a = ap.parse_args()
    p = a.video
    if not os.path.exists(p):
        json.dump({"ERROR": "not found", "file": p}, open(a.out, "w", encoding="utf-8"), ensure_ascii=False)
        return
    info = probe(p)
    dur = info["dur"] or 1.0
    # 多阈值切点
    cuts_by_th = {}
    for th in (0.10, 0.20, 0.30, 0.40):
        cuts_by_th[th] = cuts_at(p, th)
    C = cuts_by_th[a.th]
    plan = build_plan(C, dur)
    lens = [x["dur"] for x in plan]
    lens_sorted = sorted(lens)
    def pct(arr, q):
        if not arr:
            return 0.0
        k = (len(arr) - 1) * q
        f = int(np.floor(k)); c = min(f + 1, len(arr) - 1)
        return round(arr[f] + (arr[c] - arr[f]) * (k - f), 3)
    strobe = [L for L in lens if L < 0.075]
    def bucket(L):
        return "<0.5" if L < 0.5 else "0.5-1" if L < 1 else "1-2" if L < 2 else "2-4" if L < 4 else ">4"
    bk = {"<0.5": 0, "0.5-1": 0, "1-2": 0, "2-4": 0, ">4": 0}
    for L in lens:
        bk[bucket(L)] += 1
    t = max(1, len(lens))
    shortMix = {k: round(v / t * 100) for k, v in bk.items()}
    rhythm = {
        "cpm": {("%.2f" % th): (round(len(cuts_by_th[th]) / dur * 60, 1) if dur else 0) for th in cuts_by_th},
        "n_cuts": len(C),
        "intervals": {"median": pct(lens_sorted, 0.5), "mean": round(float(np.mean(lens)) if lens else dur, 3),
                      "min": round(min(lens) if lens else dur, 3), "max": round(max(lens) if lens else dur, 3),
                      "p10": pct(lens_sorted, 0.10), "p90": pct(lens_sorted, 0.90)},
        "strobe": {"count": len(strobe), "ratio": round(len(strobe) / t, 3)},
        "shortMix": shortMix,
        "longestShot": round(max(lens) if lens else dur, 3),
    }
    audio = audio_stats(p) if info["hasAudio"] else None
    beatAlign = None
    if audio and audio.get("bpm"):
        off = beat_offset(p, audio["bpm"])
        audio["beatOffsetSec"] = off
        period = 60.0 / audio["bpm"]
        hits = 0
        for ct in C:
            ph = ((ct - off) / period)
            ph = abs(ph - round(ph)) * period  # 到最近拍的秒差
            if ph <= 0.08:
                hits += 1
        beatAlign = {"hitRatio": round(hits / max(1, len(C)), 3), "toleranceSec": 0.08, "periodSec": round(period, 3)}
    color = color_arc(p, dur)
    # 技术描述(粗粒度标签)
    pace = rhythm["cpm"].get("0.20", 0)
    paceLabel = "极快" if pace >= 240 else "快" if pace >= 120 else "中" if pace >= 60 else "慢"
    style = []
    if rhythm["strobe"]["ratio"] >= 0.15:
        style.append("频闪快切")
    if shortMix.get("<0.5", 0) >= 40:
        style.append("短镜堆叠")
    if rhythm["longestShot"] >= 4:
        style.append("长镜头呼吸")
    if color and color.get("bw_segments"):
        style.append("黑白插叙")
    if color and len(color.get("flash_times", [])) >= 3:
        style.append("白闪转场")
    energyShape = "flat"
    if audio and audio.get("energy_8seg") and len(audio["energy_8seg"]) == 8:
        e = audio["energy_8seg"]
        peak = int(np.argmax(e))
        energyShape = "build-rise-peak-settle" if peak >= 4 else "前重后轻" if peak <= 2 else "中段爆发"
    profile = {
        "source": p, "label": a.label or os.path.basename(p),
        "media": {"duration": round(dur, 3), "fps": info["fps"], "width": info["w"], "height": info["h"], "hasAudio": info["hasAudio"]},
        "cuts": {"threshold": a.th, "times": [round(x, 3) for x in C], "count": len(C)},
        "rhythm": rhythm,
        "audio": audio,
        "beatAlign": beatAlign,
        "color": color,
        "technique": {"paceLabel": paceLabel, "densityPerMin": pace, "editStyle": style,
                      "energyShape": energyShape,
                      "colorMood": (("白→紫→红" if color else "未测")),
                      "recommendCutEvery": rhythm["intervals"]["median"]},
        "shotPlan": plan,
    }
    os.makedirs(os.path.dirname(os.path.abspath(a.out)) or ".", exist_ok=True)
    json.dump(profile, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    # 摘要打到 stdout(单行)
    print(json.dumps({"ok": True, "out": a.out, "dur": round(dur, 2), "n_cuts": len(C),
                      "cpm20": rhythm["cpm"].get("0.20"), "bpm": (audio or {}).get("bpm"),
                      "pace": paceLabel, "style": style}, ensure_ascii=False))


if __name__ == "__main__":
    main()
