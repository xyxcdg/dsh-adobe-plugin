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
    """Execute ExtendScript in Premiere via pymiere, trying several entry points."""
    import pymiere  # raises ImportError if not installed

    # 1) documented-ish helper functions, in order of preference
    core = getattr(pymiere, "core", None)
    candidates = []
    if core is not None:
        for name in ("execute_script", "evalScript", "executeScript", "jsx", "eval_script"):
            fn = getattr(core, name, None)
            if callable(fn):
                candidates.append(fn)
    for name in ("execute_script", "evalScript", "executeScript"):
        fn = getattr(pymiere, name, None)
        if callable(fn):
            candidates.append(fn)

    last_err = None
    for fn in candidates:
        try:
            return fn(jsx_text)
        except Exception as e:  # noqa: BLE001
            last_err = e
            continue

    # 2) raw CEP bridge object if exposed
    try:
        from pymiere.core import get_bridge  # type: ignore
        bridge = get_bridge()
        if hasattr(bridge, "evalScript"):
            return bridge.evalScript(jsx_text)
    except Exception as e:  # noqa: BLE001
        last_err = e

    if last_err is not None:
        raise last_err
    raise RuntimeError("pymiere 已安装但找不到可用的脚本执行入口")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--jsx", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    out_path = args.out

    if not os.path.isfile(args.jsx):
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
