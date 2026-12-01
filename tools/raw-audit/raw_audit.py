#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
raw_audit.py — 原生素材审计与原生剪辑配方（dsh-adobe-plugin）

合规基线（2026-11-30 起）：Adobe 层吃两类素材——
  (a) 一手原始素材：动画原片帧 / 漫画原页 / 游戏 CV / 影视源（verdict=raw）；
  (b) 别人已剪辑的成品，但**已获得授权**（verdict=licensed，source_type=authorized_derivative）。
未经授权的他人成品仍判 suspect/rejected。授权是显式声明（授权清单 manifest 或
--allow-edited），不从像素推断——本脚本只负责把「声明为已授权」的成品放行并留痕。

本脚本给这一层做三件事：
  1) 判定一段素材是「原生素材 / 已授权成品 / 可疑 / 未授权成品」（可解释、可回读，不黑箱）；
  2) 扫描素材池、给出原始性 + 授权体检清单；
  3) 生成「原生剪辑配方」——beat 网格 → 切点，可直接喂给 PR/AE 的时间线动作。

纯 python + numpy + Pillow + ffprobe，不启动任何 Adobe 应用。

用法:
  python raw_audit.py probe  <file>
  python raw_audit.py verify <file> [<file> ...] [--strict] [--license L.json] [--allow-edited] [--auth-note "…"]
  python raw_audit.py scan   <dir> [--strict] [--recursive] [--max N] [--license L.json] [--allow-edited] [--auth-note "…"]
  python raw_audit.py plan   --bpm B --duration D [--offset O] [--beat-step N] [--sources a,b,c]

输出: 单个 JSON 对象到 stdout。退出码恒为 0（即使出现 rejected 也在 JSON 里如实标注，
      调用方以 JSON 里的 verdict 为准，不以退出码为准）。
"""

import sys
import os
import json
import math
import subprocess
import tempfile
import glob
import shutil

try:
    import numpy as np
    from PIL import Image
except Exception as e:  # pragma: no cover
    print(json.dumps({"ok": False, "error": "缺少依赖 numpy/Pillow: %s" % e}))
    sys.exit(0)

FFPROBE = os.environ.get("FFPROBE", r"C:\Tools\ffmpeg\bin\ffprobe.exe")
FFMPEG = os.environ.get("FFMPEG", r"C:\Tools\ffmpeg\bin\ffmpeg.exe")

IMG_EXT = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"}
VID_EXT = {".mp4", ".mov", ".mkv", ".avi", ".webm", ".flv", ".m4v"}

# 扣分与判级（score = 100 - Σpenalty，clamp 0..100）
PEN = {"high": 35, "medium": 18, "low": 6}
THRESH = {"raw": 85.0, "reject": 60.0}
THRESH_STRICT = {"raw": 92.0, "reject": 80.0}


# ------------------------------------------------------------------ 基础工具
def _run(cmd):
    try:
        p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           timeout=120)
        return {"code": p.returncode,
                "stdout": p.stdout.decode("utf-8", "replace"),
                "stderr": p.stderr.decode("utf-8", "replace")}
    except FileNotFoundError as e:
        return {"code": -1, "stdout": "", "stderr": "找不到可执行文件: %s" % e}
    except subprocess.TimeoutExpired:
        return {"code": -2, "stdout": "", "stderr": "命令超时"}
    except Exception as e:  # pragma: no cover
        return {"code": -3, "stdout": "", "stderr": str(e)}


def _load_rgb(path, maxdim=1200):
    im = Image.open(path).convert("RGB")
    w, h = im.size
    scale = min(1.0, float(maxdim) / max(w, h))
    if scale < 1.0:
        im = im.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.BILINEAR)
    return np.asarray(im, dtype=np.float32)


def _gray(a):
    return (0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2])


def _edge_mag(g):
    # 中心差分：单位对比硬边 ≈ 127.5，用于相对量（字幕带/拼接线），阈值按此标定
    gx = np.gradient(g, axis=1)
    gy = np.gradient(g, axis=0)
    return np.hypot(gx, gy)


def _edge_mag_sobel(g):
    # 3x3 Sobel 并归一化到「单位对比硬边 ≈ 255」，用于角落水印的绝对强度判定
    # （np.gradient 的 1/2 系数会把 0->255 硬边压到 127.5，p99 永远到不了 200）
    p = np.pad(g, 1, mode="edge")
    gx = ((p[:-2, 2:] + 2 * p[1:-1, 2:] + p[2:, 2:]) -
          (p[:-2, :-2] + 2 * p[1:-1, :-2] + p[2:, :-2]))
    gy = ((p[2:, :-2] + 2 * p[2:, 1:-1] + p[2:, 2:]) -
          (p[:-2, :-2] + 2 * p[:-2, 1:-1] + p[:-2, 2:]))
    return np.hypot(gx, gy) / 4.0


# ------------------------------------------------------------------ 探测
def probe_media(file):
    if not os.path.exists(file):
        return {"ok": False, "file": file, "error": "文件不存在"}
    ext = os.path.splitext(file)[1].lower()
    kind = "video" if ext in VID_EXT else ("image" if ext in IMG_EXT else "other")
    info = {"ok": True, "file": file, "kind": kind}
    if kind == "image":
        try:
            im = Image.open(file)
            im.load()
            info.update({"width": im.width, "height": im.height, "mode": im.mode})
        except Exception as e:
            info.update({"ok": False, "error": "打开图片失败: %s" % e})
        return info
    if kind == "other":
        return info
    r = _run([FFPROBE, "-v", "error", "-print_format", "json",
              "-show_format", "-show_streams", file])
    if r["code"] != 0:
        info.update({"ok": False, "error": "ffprobe 失败: " + r["stderr"][-300:]})
        return info
    try:
        data = json.loads(r["stdout"])
    except Exception as e:
        info.update({"ok": False, "error": "ffprobe 输出无法解析: %s" % e})
        return info
    vstream = None
    astream = None
    for s in data.get("streams", []):
        if s.get("codec_type") == "video" and vstream is None:
            vstream = s
        elif s.get("codec_type") == "audio" and astream is None:
            astream = s
    fmt = data.get("format", {})
    if vstream:
        fr = vstream.get("avg_frame_rate") or vstream.get("r_frame_rate") or "0/1"
        try:
            num, den = fr.split("/")
            fps = round(float(num) / float(den), 3) if float(den) else None
        except Exception:
            fps = None
        info.update({
            "width": vstream.get("width"),
            "height": vstream.get("height"),
            "codec": vstream.get("codec_name"),
            "fps": fps,
            "nbFrames": vstream.get("nb_frames"),
            "duration": _to_float(fmt.get("duration") or vstream.get("duration")),
            "bitRate": _to_int(fmt.get("bit_rate")),
            "hasAudio": astream is not None,
        })
    return info


def _to_float(v):
    try:
        return round(float(v), 3)
    except Exception:
        return None


def _to_int(v):
    try:
        return int(float(v))
    except Exception:
        return None


# ------------------------------------------------------------------ 单帧图像检查
def _check_bars(a):
    h, w, _ = a.shape
    strip_h = max(1, int(h * 0.06))
    strip_w = max(1, int(w * 0.06))
    top, bot = a[:strip_h], a[-strip_h:]
    left, right = a[:, :strip_w], a[:, -strip_w:]

    def st(blk):
        return float(blk.mean()), float(blk.std())

    tm, ts = st(top); bm, bs = st(bot)
    lm, ls = st(left); rm, rs = st(right)
    issues = []
    metrics = {"border": {
        "top": [round(tm, 1), round(ts, 1)], "bottom": [round(bm, 1), round(bs, 1)],
        "left": [round(lm, 1), round(ls, 1)], "right": [round(rm, 1), round(rs, 1)]}}
    # 上下黑边：源生黑边（letterbox）属正常，不算加工痕迹，只记 low 供参考
    if ts < 8 and bs < 8 and tm < 30 and bm < 30:
        issues.append({"code": "letterbox", "level": "low",
                       "detail": "上下黑边均匀，可能是源生黑边，非加工痕迹"})
    elif ts < 8 and bs < 8 and tm > 225 and bm > 225:
        issues.append({"code": "white_border", "level": "medium",
                       "detail": "上下白边均匀，相框/白底加工嫌疑"})
    # 左右黑边（竖屏/横屏比例）
    if ls < 8 and rs < 8 and lm < 30 and rm < 30:
        issues.append({"code": "pillarbox", "level": "low",
                       "detail": "左右黑边均匀，源生比例，非加工痕迹"})
    return issues, metrics


def _check_corner(a):
    g = _gray(a)
    mag = _edge_mag_sobel(g)
    h, w = mag.shape
    cw = max(8, int(w * 0.18)); ch = max(8, int(h * 0.18))
    corners = {"tl": mag[:ch, :cw], "tr": mag[:ch, -cw:],
               "bl": mag[-ch:, :cw], "br": mag[-ch:, -cw:]}
    res = {}
    worst = 0.0; worstc = None
    for k, blk in corners.items():
        p99 = float(np.percentile(blk, 99))
        res[k] = round(p99, 1)
        if p99 > worst:
            worst = p99; worstc = k
    issues = []
    if worst > 200:
        issues.append({"code": "corner_watermark", "level": "high",
                       "detail": "角落边缘密度 p99=%.0f(%s)，水印/角标特征" % (worst, worstc)})
    return issues, {"cornerEdgeP99": res, "worst": round(worst, 1)}


def _check_subtitle(a):
    g = _gray(a)
    mag = _edge_mag(g)
    h, w = g.shape
    band = max(6, int(h * 0.12))
    b = g[-band:]
    bright = float(b.mean())
    edgeden = float((mag[-band:] > 60).mean())
    base_bright = float(g.mean())
    base_edge = float((mag > 60).mean())
    issues = []
    if edgeden > 0.16 and edgeden > base_edge * 1.6 and bright > base_bright + 8:
        issues.append({"code": "burnin_subtitle", "level": "medium",
                       "detail": "底部字幕带边缘密(%.2f)亮(%.0f)高于全图，疑似烧伤字幕/汉化嵌字"
                                 % (edgeden, bright)})
    return issues, {"subtitleBand": {
        "edgeDensity": round(edgeden, 3), "brightness": round(bright, 1),
        "baseEdge": round(base_edge, 3), "baseBright": round(base_bright, 1)}}


def _check_panels(a):
    g = _gray(a)
    mag = _edge_mag(g)
    col = np.mean(mag, axis=0)
    row = np.mean(mag, axis=1)

    def spike(arr):
        idx = int(np.argmax(arr))
        peak = float(arr[idx])
        med = float(np.median(arr)) + 1e-6
        return peak, peak / med

    cp, cr = spike(col)
    rp, rr = spike(row)
    issues = []
    metrics = {"colSpikeRatio": round(cr, 2), "rowSpikeRatio": round(rr, 2)}
    if cr > 6 and cp > 40:
        issues.append({"code": "vertical_gutter", "level": "low",
                       "detail": "存在贯穿竖线(列边缘峰 %.1fx中位)，疑似多格拼接/分屏" % cr})
    if rr > 6 and rp > 40:
        issues.append({"code": "horizontal_gutter", "level": "low",
                       "detail": "存在贯穿横线(行边缘峰 %.1fx中位)，疑似多格拼接/分屏" % rr})
    return issues, metrics


# ------------------------------------------------------------------ 视频时序检查
def _extract_frames(file, max_sec, fps=1.0, maxdim=480):
    tmp = tempfile.mkdtemp(prefix="rawaudit_")
    pattern = os.path.join(tmp, "f_%04d.png")
    args = [FFMPEG, "-v", "error", "-i", file]
    if max_sec and max_sec > 0:
        args += ["-t", str(max_sec)]
    args += ["-vf", "fps=%s,scale=%d:-1" % (fps, maxdim), pattern]
    r = _run(args)
    frames = sorted(glob.glob(os.path.join(tmp, "f_*.png")))
    return tmp, frames, r


def _video_checks(file, max_sec=12.0):
    tmp, frames, r = _extract_frames(file, max_sec, fps=2.0, maxdim=480)
    issues = []
    metrics = {}
    try:
        if r["code"] != 0 or len(frames) < 3:
            return ([{"code": "frame_extract_fail", "level": "low",
                      "detail": "抽帧失败或帧数不足: " + r["stderr"][-200:]}],
                    {"frames": len(frames)})
        arrs = []
        for f in frames:
            im = Image.open(f).convert("L")
            arrs.append(np.asarray(im, dtype=np.float32))
        h = min(a.shape[0] for a in arrs)
        w = min(a.shape[1] for a in arrs)
        arrs = [a[:h, :w] for a in arrs]
        stack = np.stack(arrs, axis=0)
        tstd = np.std(stack, axis=0)
        cell_std = []
        gy, gx = 3, 3
        for iy in range(gy):
            for ix in range(gx):
                y0 = iy * h // gy; y1 = (iy + 1) * h // gy
                x0 = ix * w // gx; x1 = (ix + 1) * w // gx
                cell_std.append(float(tstd[y0:y1, x0:x1].mean()))
        maxc = max(cell_std)
        metrics["temporalStd"] = {"cells": [round(c, 1) for c in cell_std],
                                  "max": round(maxc, 1),
                                  "mean": round(float(np.mean(cell_std)), 1)}
        if maxc > 6:  # 有运动
            lowcells = [i for i, c in enumerate(cell_std) if c < max(1.5, maxc * 0.25)]
            if lowcells:
                issues.append({"code": "static_overlay", "level": "high",
                               "detail": "画面有运动但有 %d 个区域几乎静止(静态水印/角标叠加特征)"
                                         % len(lowcells)})
        elif maxc < 1.5:
            issues.append({"code": "still_sequence", "level": "medium",
                           "detail": "整片几乎静止(静止系/PPT式二次加工)"})
        diff = [float(np.mean(np.abs(stack[i + 1] - stack[i])))
                for i in range(len(stack) - 1)]
        dup = sum(1 for d in diff if d < 1.0)
        ratio = dup / max(1, len(diff))
        metrics["dupFrameRatio"] = round(ratio, 3)
        if ratio > 0.4:
            issues.append({"code": "freeze_frames", "level": "medium",
                           "detail": "%.0f%% 相邻帧完全重复(静止/冻帧)" % (ratio * 100)})
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return issues, metrics


# ------------------------------------------------------------------ 授权清单（licensed 维度）
def _sha256_file(path, maxb=2 * 1024 * 1024 * 1024):
    """流式算 sha256；文件超过 maxb（默认 2GB）或读取失败时返回 None
    （超大视频只按路径匹配，不阻塞）。"""
    import hashlib
    try:
        if os.path.getsize(path) > maxb:
            return None
    except Exception:
        return None
    h = hashlib.sha256()
    try:
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1024 * 1024), b""):
                h.update(chunk)
    except Exception:
        return None
    return h.hexdigest()


def _norm(p):
    try:
        return os.path.realpath(os.path.abspath(p))
    except Exception:
        return os.path.abspath(str(p))


def load_license(manifest_path):
    """读取「他人剪辑成品·已授权」清单，返回 {paths, hashes, note, manifest}。
    paths 生效需绝对路径一致；hashes 生效按 sha256 匹配（路径变了也能认）。
    支持两种格式：
      {"note": "...", "files": [{"path": "...", "sha256": "...", "note": "..."}, ...]}
      [{"path": "...", "sha256": "..."}, ...]      # 纯数组等价 files
    """
    if not manifest_path:
        return None
    with open(manifest_path, "r", encoding="utf-8-sig") as f:
        data = json.load(f)
    note = ""
    entries = []
    if isinstance(data, dict):
        note = data.get("note") or data.get("license") or ""
        entries = data.get("files") or data.get("items") or []
    elif isinstance(data, list):
        entries = data
    paths, hashes = {}, {}
    for e in entries:
        if isinstance(e, str):
            paths[_norm(e)] = {"note": ""}
            continue
        if not isinstance(e, dict):
            continue
        en = {"note": e.get("note", "")}
        if e.get("path"):
            paths[_norm(e["path"])] = en
        hh = e.get("sha256") or e.get("hash")
        if hh:
            hashes[str(hh).strip().lower()] = en
    return {"paths": paths, "hashes": hashes, "note": note, "manifest": manifest_path}


def _license_match(file, lic):
    """返回 {authorized, matched, note}；matched 取值 path|sha256|None。"""
    if not lic:
        return {"authorized": False, "matched": None, "note": ""}
    p = _norm(file)
    if p in lic["paths"]:
        return {"authorized": True, "matched": "path", "note": lic["paths"][p].get("note", "")}
    hh = _sha256_file(file)
    if hh and hh.lower() in lic["hashes"]:
        return {"authorized": True, "matched": "sha256", "note": lic["hashes"][hh.lower()].get("note", "")}
    return {"authorized": False, "matched": None, "note": ""}


# ------------------------------------------------------------------ 单文件判定
def verify_file(file, strict=False, lic=None, allow_edited=False, auth_note=None):
    _nolic = {"authorized": False, "matched": None, "note": ""}
    p = probe_media(file)
    if not p.get("ok"):
        return {"file": file, "ok": False, "error": p.get("error"),
                "verdict": "unknown", "score": None, "issues": [],
                "source_type": "unknown", "license": _nolic}
    kind = p["kind"]
    issues = []
    metrics = {}
    if kind == "image":
        try:
            a = _load_rgb(file, maxdim=1600)
        except Exception as e:
            return {"file": file, "ok": False, "error": "读图失败: %s" % e,
                    "verdict": "unknown", "score": None, "issues": [],
                    "source_type": "unknown", "license": _nolic}
        for fn in (_check_bars, _check_corner, _check_subtitle, _check_panels):
            iss, met = fn(a)
            issues += iss
            metrics.update(met)
        metrics["size"] = [int(a.shape[1]), int(a.shape[0])]
    elif kind == "video":
        tmp, frames, r = _extract_frames(file, 12.0, fps=1.0, maxdim=640)
        try:
            if frames:
                a = _load_rgb(frames[len(frames) // 2])
                for fn in (_check_bars, _check_corner, _check_subtitle, _check_panels):
                    iss, met = fn(a)
                    issues += iss
                    metrics.update(met)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        viss, vmet = _video_checks(file, max_sec=12.0)
        issues += viss
        metrics.update(vmet)
        metrics["spec"] = {k: p.get(k) for k in
                           ("width", "height", "fps", "duration", "codec", "hasAudio", "bitRate")}
    else:
        return {"file": file, "ok": True, "kind": kind, "verdict": "unknown", "score": None,
                "issues": [{"code": "unsupported", "level": "low",
                            "detail": "非图片/视频，不做原生性判定"}], "metrics": {},
                "source_type": "unknown", "license": _nolic}

    penalty = sum(PEN.get(i["level"], 0) for i in issues)
    score = max(0.0, min(100.0, 100.0 - penalty))
    t = THRESH_STRICT if strict else THRESH
    if score >= t["raw"]:
        verdict = "raw"
    elif score >= t["reject"]:
        verdict = "suspect"
    else:
        verdict = "rejected"

    # 授权维度：显式声明（清单命中 或 --allow-edited）→ 判 licensed（已授权成品），
    # 检测项仍如实列出（scores/issues 不掩盖），但不再因「是成品」而 rejected。
    lic_res = _license_match(file, lic)
    authorized = bool(allow_edited) or bool(lic_res.get("authorized"))
    if authorized:
        verdict = "licensed"
        source_type = "authorized_derivative"
        note = lic_res.get("note") or (auth_note or ("inline --allow-edited" if allow_edited else ""))
    else:
        source_type = {"raw": "raw", "suspect": "unverified",
                       "rejected": "processed_unlicensed"}[verdict]
        note = ""
    return {"file": file, "ok": True, "kind": kind, "score": round(score, 1),
            "verdict": verdict, "source_type": source_type,
            "license": {"authorized": authorized, "matched": lic_res.get("matched"), "note": note},
            "issues": issues, "metrics": metrics}


def scan_dir(d, strict=False, recursive=False, maxn=200,
             lic=None, allow_edited=False, auth_note=None):
    if not os.path.isdir(d):
        return {"ok": False, "error": "目录不存在: %s" % d}
    files = []
    if recursive:
        for root, _, fs in os.walk(d):
            for f in fs:
                if os.path.splitext(f)[1].lower() in (IMG_EXT | VID_EXT):
                    files.append(os.path.join(root, f))
    else:
        for f in os.listdir(d):
            pp = os.path.join(d, f)
            if os.path.isfile(pp) and os.path.splitext(f)[1].lower() in (IMG_EXT | VID_EXT):
                files.append(pp)
    files = sorted(files)[:maxn]
    items = [verify_file(f, strict, lic, allow_edited, auth_note) for f in files]
    summary = {"total": len(items), "raw": 0, "licensed": 0,
               "suspect": 0, "rejected": 0, "unknown": 0}
    for it in items:
        v = it.get("verdict", "unknown")
        if v not in summary:
            v = "unknown"
        summary[v] += 1
    return {"ok": True, "dir": d, "strict": strict, "summary": summary, "items": items}


# ------------------------------------------------------------------ 原生剪辑配方
def make_plan(bpm, duration, offset=0.0, beat_step=2, sources=None):
    if not bpm or bpm <= 0:
        raise ValueError("bpm 必须为正数")
    if not duration or duration <= 0:
        raise ValueError("duration 必须为正数")
    beat = 60.0 / bpm
    step = beat * beat_step
    cuts = [round(offset, 3)]
    t = offset + step
    while t < offset + duration - 1e-6:
        cuts.append(round(t, 3))
        t += step
    cuts.append(round(offset + duration, 3))
    cuts = sorted(set(c for c in cuts if c <= offset + duration + 1e-6))
    intervals = [round(cuts[i + 1] - cuts[i], 3) for i in range(len(cuts) - 1)]
    plan = {
        "ok": True, "bpm": bpm, "offset": offset, "duration": duration,
        "beat": round(beat, 4), "beatStep": beat_step,
        "totalBeats": int(math.floor(duration / beat)),
        "shotCount": len(intervals),
        "cutTimes": cuts, "intervals": intervals,
        "avgShotLen": round(sum(intervals) / len(intervals), 3) if intervals else 0,
    }
    if sources:
        clips = []
        for i, iv in enumerate(intervals):
            clips.append({"index": i, "source": sources[i % len(sources)],
                          "start": cuts[i], "duration": iv})
        plan["clips"] = clips
        plan["note"] = "cutTimes 可直接喂 pr.seq.autocut；clips 可逐条喂 pr.seq.place(start=start)"
    return plan


# ------------------------------------------------------------------ CLI
def _parse(argv):
    pos = []
    opt = {}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a.startswith("--"):
            k = a[2:]
            if i + 1 < len(argv) and not argv[i + 1].startswith("--"):
                opt[k] = argv[i + 1]
                i += 2
            else:
                opt[k] = True
                i += 1
        else:
            pos.append(a)
            i += 1
    return pos, opt


def _emit(obj):
    print(json.dumps(obj, ensure_ascii=False))


def main():
    argv = sys.argv[1:]
    if not argv:
        _emit({"ok": False, "error": "用法: probe|verify|scan|plan ..."})
        return
    cmd = argv[0]
    pos, opt = _parse(argv[1:])
    try:
        if cmd == "probe":
            if not pos:
                raise ValueError("probe 需要文件路径")
            _emit(probe_media(pos[0]))
        elif cmd == "verify":
            strict = bool(opt.get("strict"))
            files = pos
            if not files:
                raise ValueError("verify 需要至少一个文件")
            lic = load_license(opt.get("license"))
            allow_edited = bool(opt.get("allow-edited"))
            note = opt.get("auth-note")
            auth_note = note if isinstance(note, str) else None
            res = [verify_file(f, strict, lic, allow_edited, auth_note) for f in files]
            if len(res) == 1:
                _emit(res[0])
            else:
                _emit({"ok": True, "count": len(res), "items": res})
        elif cmd == "scan":
            if not pos:
                raise ValueError("scan 需要目录")
            d = pos[0]
            strict = bool(opt.get("strict"))
            rec = bool(opt.get("recursive"))
            maxn = int(opt.get("max", 200))
            lic = load_license(opt.get("license"))
            allow_edited = bool(opt.get("allow-edited"))
            note = opt.get("auth-note")
            auth_note = note if isinstance(note, str) else None
            _emit(scan_dir(d, strict, rec, maxn, lic, allow_edited, auth_note))
        elif cmd == "plan":
            bpm = float(opt.get("bpm"))
            duration = float(opt.get("duration"))
            offset = float(opt.get("offset", 0) or 0)
            beat_step = int(opt.get("beat-step", 2) or 2)
            src = opt.get("sources")
            sources = [s for s in src.split(",") if s] if isinstance(src, str) else None
            _emit(make_plan(bpm, duration, offset, beat_step, sources))
        else:
            _emit({"ok": False, "error": "未知子命令: " + cmd})
    except Exception as e:
        _emit({"ok": False, "error": str(e)})


if __name__ == "__main__":
    main()
