#!/usr/bin/env python3
"""frame-learn.py -- 逐帧剪辑体检（AE 拉片/一拍二判定的量化底座）。

用法:
  python scripts/frame-learn.py --video REAL.mp4 --out out_dir
      [--roi 0.58,0.10,0.12,0.10] [--w 320 --h 180] [--sheet-every 10] [--sheet-cols 8]

产出 (out_dir):
  frame_stats.csv   每帧: frame,t,luma,diff,roi_diff,sat,band_bright,band_edge,hold
  summary.json      帧数/fps/保持帧比例/保持段分布/有效画面率/运动峰/镜头切点/字幕带活跃段
  contact_sheet.jpg 等距抽帧联系表（文件名 frame_#### 按源帧序号）
判据说明:
  diff = 与上一帧灰度平均绝对差(0..255)。diff < HOLD_TH 判为“保持帧”（画面未换，1拍N 的 N>1）。
  保持段长度 run=1 表示单帧显示1帧；run=2 即一拍二；run=3 即一拍三。
  本脚本只给证据与数字，不做审美判断。
"""
import argparse, json, subprocess, sys, csv, math
from pathlib import Path
import numpy as np

def ffprobe_video(path):
    p = subprocess.run(["ffprobe","-v","error","-select_streams","v:0",
        "-show_entries","stream=width,height,r_frame_rate,avg_frame_rate,nb_frames,codec_name,pix_fmt",
        "-of","json", str(path)], capture_output=True, text=True)
    if p.returncode != 0:
        raise SystemExit("ffprobe failed: " + p.stderr.strip())
    return json.loads(p.stdout)["streams"][0]

def parse_roi(s):
    parts = [float(x) for x in s.split(",")]
    if len(parts) != 4: raise SystemExit("roi must be x,y,w,h normalized")
    return parts

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--roi", default="0.58,0.10,0.12,0.10")
    ap.add_argument("--w", type=int, default=320)
    ap.add_argument("--h", type=int, default=180)
    ap.add_argument("--hold-th", type=float, default=None, help="diff below this = held frame; default auto = median + 3*MAD")
    ap.add_argument("--drift-th", type=float, default=0.6, help="cumulative luma drift that counts as one meaningful picture change")
    ap.add_argument("--sheet-every", type=int, default=10)
    ap.add_argument("--sheet-cols", type=int, default=8)
    ap.add_argument("--no-sheet", action="store_true")
    a = ap.parse_args()
    video = Path(a.video).resolve()
    out = Path(a.out).resolve(); out.mkdir(parents=True, exist_ok=True)
    info = ffprobe_video(video)
    num, den = (info.get("r_frame_rate") or "60/1").split("/")
    fps = float(num) / float(den)
    W, H = a.w, a.h
    # ---- decode all frames to raw rgb24 at WxH
    cmd = ["ffmpeg","-v","error","-i",str(video),"-vf",f"scale={W}:{H}:flags=area",
           "-pix_fmt","rgb24","-f","rawvideo","-"]
    raw = subprocess.run(cmd, capture_output=True).stdout
    if len(raw) < W*H*3:
        raise SystemExit("ffmpeg decode produced no frames")
    n = len(raw)//(W*H*3)
    arr = np.frombuffer(raw[:n*W*H*3], dtype=np.uint8).reshape(n, H, W, 3).astype(np.float32)
    R, G, B = arr[...,0], arr[...,1], arr[...,2]
    luma = 0.2126*R + 0.7152*G + 0.0722*B
    mx = arr.max(axis=3); mn = arr.min(axis=3)
    sat = np.where(mx > 0, (mx-mn)/np.maximum(mx,1.0), 0.0)
    mean_luma = luma.mean(axis=(1,2))
    mean_sat = sat.mean(axis=(1,2))
    diff = np.zeros(n, dtype=np.float32)
    diff[1:] = np.abs(luma[1:]-luma[:-1]).mean(axis=(1,2))
    rx, ry, rw, rh = parse_roi(a.roi)
    x0 = max(0, int(rx*W)); x1 = min(W, int((rx+rw)*W)); y0 = max(0, int(ry*H)); y1 = min(H, int((ry+rh)*H))
    roi = luma[:, y0:y1, x0:x1]
    roi_diff = np.zeros(n, dtype=np.float32)
    roi_diff[1:] = np.abs(roi[1:]-roi[:-1]).mean(axis=(1,2))
    # subtitle band: bottom 12% rows. bright fraction (>200) + edge density (horizontal gradient > 36)
    by0 = int(H*0.88)
    band = luma[:, by0:, :]
    band_bright = (band > 200).mean(axis=(1,2))
    edge = np.abs(np.diff(band, axis=2)) > 36
    band_edge = edge.mean(axis=(1,2))
    d_all = diff[1:]
    med = float(np.median(d_all)); mad = float(np.median(np.abs(d_all-med))) + 1e-6
    hold_th = float(a.hold_th) if a.hold_th is not None else max(0.005, med + 3.0*mad)
    hold = diff < hold_th
    hold[0] = False  # frame 0 is a new picture by definition
    # ---- hold runs: consecutive held frames belong to the run started at the previous new picture
    runs = []  # {start(end of new picture), held_frames}
    cur = 0
    for i in range(1, n):
        if hold[i]:
            cur += 1
        else:
            runs.append({"start": i-1-cur, "held": cur, "shown": cur+1})
            cur = 0
    runs.append({"start": n-1-cur, "held": cur, "shown": cur+1})
    held_total = int(hold.sum())
    # shown-length histogram (1=one on one, 2=on twos, 3=on threes)
    hist = {}
    for r in runs:
        k = str(r["shown"] if r["shown"] <= 6 else "7+")
        hist[k] = hist.get(k, 0) + 1
    # ---- diff stats and peaks
    d = diff[1:]
    p90 = float(np.percentile(d, 90)); p99 = float(np.percentile(d, 99)); dmax = float(d.max())
    peak_mask = (diff > max(med + 8*mad, 0.02))
    peaks = []
    for i in np.where(peak_mask)[0]:
        if not peaks or i - peaks[-1]["frame"] > max(1, int(fps*0.25)):
            peaks.append({"frame": int(i), "t": round(i/fps, 4), "diff": round(float(diff[i]), 3)})
        elif diff[i] > peaks[-1]["diff"]:
            peaks[-1] = {"frame": int(i), "t": round(i/fps, 4), "diff": round(float(diff[i]), 3)}
    # ---- moving runs: frames where diff >= hold_th (new picture)
    new_pic = [i for i in range(n) if not hold[i]]
    eff_rate = len(new_pic) / (n / fps) if n else 0
    # ---- subtitle band activity: bright or edge above thresholds; group spans with gap tolerance
    band_on = (band_bright > 0.02) | (band_edge > 0.02)
    spans = []
    if band_on.any():
        s = None
        for i in range(n):
            if band_on[i] and s is None: s = i
            if (not band_on[i]) and s is not None:
                if i - s >= max(2, int(fps*0.08)): spans.append({"f0": s, "f1": i-1, "t0": round(s/fps,3), "t1": round((i-1)/fps,3)})
                s = None
        if s is not None: spans.append({"f0": s, "f1": n-1, "t0": round(s/fps,3), "t1": round((n-1)/fps,3)})
    # ---- drift-based distinct-picture estimate (slow drift at 60fps defeats per-frame hold thresholds)
    cum = 0.0; keys = [0]
    for i in range(1, n):
        cum += float(diff[i])
        if cum >= a.drift_th:
            keys.append(i); cum = 0.0
    drift_total = float(diff[1:].sum())
    # ---- write csv
    with open(out/"frame_stats.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["frame","t","luma","diff","roi_diff","sat","band_bright","band_edge","hold"])
        for i in range(n):
            w.writerow([i, round(i/fps,4), round(float(mean_luma[i]),3), round(float(diff[i]),4),
                        round(float(roi_diff[i]),4), round(float(mean_sat[i]),4),
                        round(float(band_bright[i]),4), round(float(band_edge[i]),4), int(hold[i])])
    summary = {
        "video": str(video), "width": info.get("width"), "height": info.get("height"),
        "codec": info.get("codec_name"), "fps": fps, "decoded_frames": n,
        "duration_sec": round(n/fps, 4),
        "metrics_scale": [W, H], "roi_norm": [rx, ry, rw, rh],
        "hold_threshold": round(hold_th, 4), "hold_threshold_mode": ("manual" if a.hold_th is not None else "auto:median+3*MAD"),
        "diff_stats": {"median": round(med,3), "mad": round(mad,3), "p90": round(p90,3), "p99": round(p99,3), "max": round(dmax,3)},
        "held_frames": held_total, "held_ratio": round(held_total/max(1,n), 4),
        "new_pictures": len(new_pic), "effective_picture_rate_fps": round(eff_rate, 3),
        "picture_len_hist": dict(sorted(hist.items(), key=lambda kv: (kv[0]=="7+", int(kv[0].rstrip("+"))))) ,
        "drift": {"total": round(drift_total, 2), "threshold": a.drift_th, "meaningful_changes": len(keys)-1, "changes_per_sec": round((len(keys)-1)/(n/fps), 3), "key_frames": keys[:120]},
        "longest_holds": sorted([{"start": r["start"], "t": round(r["start"]/fps,3), "shown": r["shown"]} for r in runs if r["shown"] >= 3], key=lambda x: -x["shown"])[:12],
        "diff_peaks": peaks[:60],
        "band_activity_spans": spans[:40],
        "frames": [
            {"frame": 0, "t": 0.0},
        ],
    }
    # compact per-frame table for key frames (diff peaks + holds >=3) to keep json small
    summary["frames"] = []
    interesting = set(int(p["frame"]) for p in peaks[:60])
    for r in runs:
        if r["shown"] >= 3: interesting.add(r["start"])
    for i in sorted(interesting)[:300]:
        summary["frames"].append({"frame": i, "t": round(i/fps,4), "diff": round(float(diff[i]),3),
                                  "roi_diff": round(float(roi_diff[i]),3), "hold": int(hold[i])})
    with open(out/"summary.json", "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
    # ---- contact sheet
    if not a.no_sheet:
        every = a.sheet_every; cols = a.sheet_cols
        sel = f"select=not(mod(n\\,{every})),scale=240:-1,tile={cols}x{int(math.ceil(min(48, math.ceil(n/every))/cols))}"
        sheet = out/"contact_sheet.jpg"
        sc = ["ffmpeg","-v","error","-y","-i",str(video),"-vf",sel,"-frames:v","1","-q:v","3",str(sheet)]
        r = subprocess.run(sc, capture_output=True, text=True)
        if r.returncode == 0: summary["contact_sheet"] = {"path": str(sheet), "every_frames": every, "cols": cols}
        else: summary["contact_sheet_error"] = r.stderr.strip()[-400:]
        with open(out/"summary.json", "w", encoding="utf-8") as f:
            json.dump(summary, f, ensure_ascii=False, indent=2)
    # ---- console report (ASCII-only keys)
    print(json.dumps({k: v for k, v in summary.items() if k not in ("frames","diff_peaks","band_activity_spans","longest_holds")}, ensure_ascii=False))
    print("peaks:", [(p["frame"], p["t"], p["diff"]) for p in peaks[:20]])
    print("longest holds:", summary["longest_holds"][:8])
    print("OUT:", str(out))

if __name__ == "__main__":
    main()


