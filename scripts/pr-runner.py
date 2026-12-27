#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Adobe Premiere Pro one-shot runner (via pymiere / CEP bridge).

Contract
--------
The JSX handed to --jsx is produced by lib/core.js buildFileWrapper(), which
executes the user's ExtendScript and then writes a UTF-8 JSON envelope
{ ok, result, error } to a file path embedded inside the script itself.
So this runner does NOT parse stdout: it only drives pymiere to eval the JSX,
then reads the result file (--out) that the JSX wrote.

If pymiere is unavailable, Premiere is not running, or the JSX did not produce
a result file, we still write a well-formed envelope so the Node side always
gets an answer instead of a hang.

Usage
-----
    python pr-runner.py --jsx /path/to/script.jsx --out /path/to/result.json
"""

import argparse
import io
import json
import os
import sys
import traceback


def write_payload(out_path, obj):
    try:
        d = os.path.dirname(os.path.abspath(out_path))
        if d and not os.path.isdir(d):
            os.makedirs(d, exist_ok=True)
        with io.open(out_path, "w", encoding="utf-8", newline="") as f:
            f.write(json.dumps(obj, ensure_ascii=False))
    except Exception as e:  # noqa: BLE001
        sys.stderr.write("write_payload failed: %s\n" % e)


def fail(out_path, msg):
    write_payload(out_path, {"ok": False, "result": None, "error": msg})


def run_jsx(jsx_text):
    """Execute ExtendScript in Premiere via pymiere.

    入口顺序按「本机实测存在」排：pymiere.core.eval_script 是真实 API
    （core.py 里签名 eval_script(code=None, filepath=None, decode_json=True)）。
    每条失败都记下来一起报，不要只抛最后一个 —— 否则真因会被后面的 ImportError 覆盖，
    排查会一路跑偏（本文件曾因这个错误归因误判「pymiere 坏」）。
    """
    import pymiere  # raises ImportError if not installed

    core = getattr(pymiere, "core", None)
    attempts = []

    # 1) 首选：pymiere.core.eval_script（decode_json=False，避免把 JSX 返回值当 JSON 解）
    if core is not None:
        fn = getattr(core, "eval_script", None)
        if callable(fn):
            try:
                return fn(jsx_text, decode_json=False)
            except TypeError:
                try:
                    return fn(jsx_text)
                except Exception as e:  # noqa: BLE001
                    attempts.append(("core.eval_script(no-kw)", e))
            except Exception as e:  # noqa: BLE001
                attempts.append(("core.eval_script", e))

    # 2) 兼容：其它可能存在的入口名
    for holder, hname in ((core, "core"), (pymiere, "pymiere")):
        if holder is None:
            continue
        for name in ("execute_script", "evalScript", "executeScript", "jsx"):
            fn = getattr(holder, name, None)
            if callable(fn):
                try:
                    return fn(jsx_text)
                except Exception as e:  # noqa: BLE001
                    attempts.append((hname + "." + name, e))

    if attempts:
        detail = " | ".join("%s -> %s" % (n, e) for n, e in attempts)
        raise RuntimeError("所有脚本执行入口都失败: " + detail)
    raise RuntimeError("pymiere 已安装但没有任何可用的脚本执行入口")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--jsx", required=False, default=None)
    ap.add_argument("--out", required=True)
    ap.add_argument("--probe", action="store_true")
    args = ap.parse_args()

    out_path = args.out

    if args.probe:
        # 轻探针：①pymiere 能装 ②PR 进程在跑（is_premiere_running）③桥能调通（eval_script 取版本）。
        # 三段分开报，缺哪段一眼看得出，不要笼统说「桥未就绪」。
        try:
            import pymiere
        except Exception as e:  # noqa: BLE001
            write_payload(out_path, {"ok": False, "probe": True, "stage": "import",
                                     "error": "pymiere 未安装: %s" % e})
            return 0

        core = getattr(pymiere, "core", None)
        running = None
        for name in ("is_premiere_running",):
            fn = getattr(core, name, None) if core is not None else None
            if callable(fn):
                try:
                    running = bool(fn())
                except Exception as e:  # noqa: BLE001
                    running = None
                    write_payload(out_path, {"ok": False, "probe": True, "stage": "is_running",
                                             "error": "is_premiere_running 抛错: %s" % e})
                    return 0
        # 注意：is_premiere_running() 在本机实测会假阳性（返回 True 而 eval_script
        # 报 "Premiere Pro is not running"）。所以它只当提示，真正的判据是 eval 是否成功。
        if running is False:
            write_payload(out_path, {"ok": False, "probe": True, "stage": "process",
                                     "running": False,
                                     "error": "Premiere 进程未运行（或 CEP 面板未加载）",
                                     "note": "is_premiere_running=False 是硬否定；为 True 时不代表桥可用"})
            return 0

        try:
            r = run_jsx("String(app.version)")
            write_payload(out_path, {"ok": True, "probe": True, "stage": "eval",
                                     "running": True,
                                     "version": (str(r)[:80] if r is not None else 'unknown')})
        except Exception as e:  # noqa: BLE001
            write_payload(out_path, {"ok": False, "probe": True, "stage": "eval",
                                     "running": (running if running is not None else "unknown"),
                                     "error": "eval 失败: %s" % e})
        return 0

    if not args.jsx or not os.path.isfile(args.jsx):
        fail(out_path, "JSX 文件不存在: %s" % args.jsx)
        return 0

    try:
        with io.open(args.jsx, "r", encoding="utf-8") as f:
            jsx_text = f.read()
    except Exception as e:  # noqa: BLE001
        fail(out_path, "读取 JSX 失败: %s" % e)
        return 0

    try:
        import pymiere  # noqa: F401
    except Exception as e:  # noqa: BLE001
        fail(
            out_path,
            "需要 pymiere：python -m pip install pymiere 并运行 "
            "python -c \"import pymiere; pymiere.install()\"，且 Premiere Pro 正在运行（%s）" % e,
        )
        return 0

    try:
        run_jsx(jsx_text)
    except Exception as e:  # noqa: BLE001
        fail(out_path, "PR 执行异常: %s | %s" % (e, traceback.format_exc(limit=2)))
        return 0

    # The JSX writes the result file itself; verify it landed.
    if (not os.path.isfile(out_path)) or os.path.getsize(out_path) == 0:
        fail(
            out_path,
            "PR 未回传结果：JSX 已执行但未写出结果文件。请确认 Premiere Pro 正在运行、"
            "且 pymiere 已安装（python -m pymiere install）。",
        )
        return 0

    # The JSX already produced a valid envelope; nothing more to do.
    return 0


if __name__ == "__main__":
    sys.exit(main())
