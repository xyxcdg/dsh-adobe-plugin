# -*- coding: utf-8 -*-
"""source_value.py — 素材用法决策的测量层（BGM 结构 / 台词区间 / 字幕检索）

用法:
  python source_value.py bgm   --file song.wav|mp3|mp4
  python source_value.py line  --file dialogue.wav|mp4 [--query "你的名字"]
  python source_value.py line  --file subs.srt   [--query "你的名字"]

输出: 单行 JSON。全部为对信号的实测，不是猜的秒数。

BGM:
  energyPeakSec  平滑能量包络的全局峰
  sections       能量持续高于阈值的连续段（>=1.5s），每段 {startSec,endSec,peakSec,mean}
  afterPeak      高潮之后段 = 从能量峰开始、持续高于阈值的右边界
  bpmEst         自相关粗估（可选，仅参考）

line:
  audio: 以噪声底线的倍数做语音活动检测 → firstLineSec / lastLineSec / segments
  srt/vtt: 解析时间码；有 --query 时只回命中该文本的条目
"""
import sys, os, json, subprocess, tempfile, math, re, wave

import numpy as np

FFMPEG = os.environ.get("FFMPEG") or r"C:\Tools\ffmpeg\bin\ffmpeg.exe"
SR = 22050
HOP = 0.02
WIN = 0.05


def _fail(msg):
    print(json.dumps({"ok": False, "error": msg}, ensure_ascii=False))
    sys.exit(0)


def _decode(path, sr=SR):
    """用 ffmpeg 解成 16bit mono wav 再读，避免格式支持差异。"""
    if not os.path.exists(path):
        _fail("文件不存在: " + path)
    tmp = tempfile.NamedTemporaryFile(suffix=".wav", delete=False)
    tmp.close()
    try:
        r = subprocess.run(
            [FFMPEG, "-y", "-v", "error", "-i", path, "-ac", "1", "-ar", str(sr), "-f", "wav", tmp.name],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=300)
        if r.returncode != 0:
            _fail("ffmpeg 解码失败: " + (r.stderr or b"").decode("utf-8", "ignore")[-300:])
        with wave.open(tmp.name, "rb") as w:
            n = w.getnframes()
            raw = w.readframes(n)
        x = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        return x
    finally:
        try: os.unlink(tmp.name)
        except Exception: pass


def _rms_env(x, sr=SR, hop=HOP, win=WIN):
    h = max(1, int(hop * sr)); w = max(1, int(win * sr))
    if len(x) < w:
        return np.zeros(1, dtype=np.float32), h
    idx = np.arange(0, len(x) - w, h)
    # 逐窗平方均值，向量化
    cum = np.concatenate(([0.0], np.cumsum(x.astype(np.float64) ** 2)))
    p = (cum[idx + w] - cum[idx]) / w
    return np.sqrt(np.maximum(p, 0)).astype(np.float32), h


def _smooth(env, sr_hop):
    """1 秒滑动平均（按 hop 秒换算窗长）"""
    k = max(1, int(round(1.0 / sr_hop)))
    if len(env) <= k:
        return env
    ker = np.ones(k, dtype=np.float32) / k
    return np.convolve(env, ker, mode="same")


def _regions(mask, sec_per_frame):
    """连续 True 段 → (start_sec, end_sec)"""
    out = []
    n = len(mask)
    i = 0
    while i < n:
        if mask[i]:
            j = i
            while j < n and mask[j]:
                j += 1
            out.append((i * sec_per_frame, j * sec_per_frame))
            i = j
        else:
            i += 1
    return out


def cmd_bgm(args):
    path = _get(args, "--file")
    if not path:
        _fail("bgm 缺 --file")
    x = _decode(path)
    if len(x) < SR * 0.5:
        _fail("音频太短")
    dur = len(x) / float(SR)
    env, h = _rms_env(x)
    sec_per_frame = h / float(SR)
    env_s = _smooth(env, sec_per_frame)
    if env_s.size == 0 or float(env_s.max()) <= 1e-9:
        _fail("音频为静音")

    peak_i = int(np.argmax(env_s))
    peak_sec = peak_i * sec_per_frame
    peak_val = float(env_s[peak_i])

    thr_hi = 0.55 * peak_val
    thr_lo = 0.30 * peak_val
    above = env_s >= thr_hi

    # 连续段（>=1.5s）
    sections = []
    for (s, e) in _regions(above, sec_per_frame):
        if e - s < 1.5:
            continue
        a = int(s / sec_per_frame); b = min(len(env_s), int(e / sec_per_frame))
        seg = env_s[a:b]
        if seg.size == 0:
            continue
        sections.append({
            "startSec": round(s, 2), "endSec": round(e, 2),
            "peakSec": round((a + int(np.argmax(seg))) * sec_per_frame, 2),
            "mean": round(float(seg.mean()), 4),
            "level": "high" if float(seg.mean()) >= 0.75 * peak_val else "mid",
        })
    sections.sort(key=lambda s: s["startSec"])

    # afterPeak：从峰开始向右延展（允许 0.5s 以内的短暂回落）
    gap_frames = int(round(0.5 / sec_per_frame))
    i = peak_i
    end_i = peak_i
    gap = 0
    while i < len(env_s):
        if env_s[i] >= thr_lo:
            end_i = i
            gap = 0
        else:
            gap += 1
            if gap > gap_frames and i > peak_i + gap_frames:
                break
        i += 1
    after = {"startSec": round(peak_sec, 2), "endSec": round(end_i * sec_per_frame, 2)}
    if after["endSec"] <= after["startSec"]:
        after["endSec"] = round(min(dur, after["startSec"] + 2.0), 2)

    # 粗估 bpm（自相关，可选参考）
    bpm = None
    try:
        e = env_s - env_s.mean()
        if e.size > 200:
            ac = np.correlate(e, e, mode="full")[e.size - 1:]
            lo = int(round((60.0 / 200.0) / sec_per_frame))  # 200bpm
            hi = int(round((60.0 / 60.0) / sec_per_frame))   # 60bpm
            if hi < ac.size:
                k = lo + int(np.argmax(ac[lo:hi]))
                bpm = round(60.0 / (k * sec_per_frame), 1)
    except Exception:
        pass

    print(json.dumps({
        "ok": True, "kind": "bgm", "file": os.path.basename(path),
        "durationSec": round(dur, 2), "sampleRate": SR,
        "energyPeakSec": round(peak_sec, 2),
        "afterPeak": after,
        "sections": sections,
        "bpmEst": bpm,
        "note": "能量峰来自 1s 平滑 RMS 包络；afterPeak 为峰后持续高于 30% 峰值的区间，可作高潮之后段的参考。",
    }, ensure_ascii=False))
    sys.exit(0)


def _parse_subs(path, query):
    txt = open(path, "r", encoding="utf-8-sig", errors="ignore").read()
    items = []
    if path.lower().endswith(".srt"):
        blocks = re.split(r"\n\s*\n", txt.replace("\r\n", "\n"))
        for b in blocks:
            lines = b.strip().split("\n")
            ts = None
            for ln in lines:
                m = re.search(r"(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})", ln)
                if m:
                    g = list(map(int, m.groups()))
                    ts = (g[0] * 3600 + g[1] * 60 + g[2] + g[3] / 1000.0,
                          g[4] * 3600 + g[5] * 60 + g[6] + g[7] / 1000.0)
                    break
            if ts is None:
                continue
            body = " ".join(lines[2:]).strip() if len(lines) > 2 else ""
            items.append({"startSec": round(ts[0], 2), "endSec": round(ts[1], 2), "text": body})
    else:
        for m in re.finditer(r"(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})", txt):
            pass
        for ln in txt.split("\n"):
            if ln.strip():
                items.append({"startSec": None, "endSec": None, "text": ln.strip()})
    if query:
        q = query.strip()
        items = [it for it in items if q and q in (it["text"] or "")]
    return items


def cmd_line(args):
    path = _get(args, "--file")
    query = _get(args, "--query")
    if not path:
        _fail("line 缺 --file")
    if path.lower().endswith((".srt", ".vtt", ".ass", ".txt")):
        items = _parse_subs(path, query)
        valid = [it for it in items if it["startSec"] is not None]
        out = {
            "ok": True, "kind": "line", "source": "subtitle", "file": os.path.basename(path),
            "query": query, "matches": len(items),
            "firstLineSec": valid[0]["startSec"] if valid else None,
            "lastLineSec": valid[-1]["endSec"] if valid else None,
            "segments": items[:40],
        }
        print(json.dumps(out, ensure_ascii=False))
        sys.exit(0)

    x = _decode(path)
    if len(x) < SR * 0.2:
        _fail("音频太短")
    dur = len(x) / float(SR)
    env, h = _rms_env(x)
    sec_per_frame = h / float(SR)
    if env.size == 0 or float(env.max()) <= 1e-9:
        _fail("音频为静音")
    floor = float(np.percentile(env, 15))
    peak = float(env.max())
    thr = max(floor * 4.0, peak * 0.06)
    mask = env >= thr
    segs = [(s, e) for (s, e) in _regions(mask, sec_per_frame) if (e - s) >= 0.25]
    # 合并间隔 <0.35s 的相邻段（同一句里的停顿）
    merged = []
    for s, e in segs:
        if merged and s - merged[-1][1] < 0.35:
            merged[-1] = (merged[-1][0], e)
        else:
            merged.append([s, e])
    out = {
        "ok": True, "kind": "line", "source": "audio", "file": os.path.basename(path),
        "durationSec": round(dur, 2),
        "firstLineSec": round(merged[0][0], 2) if merged else None,
        "lastLineSec": round(merged[-1][1], 2) if merged else None,
        "segments": [{"startSec": round(s, 2), "endSec": round(e, 2)} for s, e in merged][:60],
        "noiseFloor": round(floor, 5), "peak": round(peak, 5), "threshold": round(thr, 5),
        "note": "语音活动检测：阈值 = max(噪声底线×4, 峰值×6%)；段间隔<0.35s 合并。若有字幕请用 --query 检索准确时间码。",
    }
    print(json.dumps(out, ensure_ascii=False))
    sys.exit(0)


def _get(args, key):
    if key in args:
        return args[args.index(key) + 1]
    return None


def main():
    if len(sys.argv) < 2:
        _fail("usage: source_value.py bgm|line --file ...")
    cmd = sys.argv[1]
    args = sys.argv[2:]
    if cmd == "bgm":
        cmd_bgm(args)
    elif cmd == "line":
        cmd_line(args)
    else:
        _fail("未知子命令: " + cmd)


if __name__ == "__main__":
    main()
