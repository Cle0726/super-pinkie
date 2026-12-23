#!/usr/bin/env python3
"""Retired compatibility entry point for Work First preparation."""

import argparse
from pathlib import Path
import sys


RETIREMENT_NOTICE = (
    "此工具已退役：Work First 功能已随 #841 迁入 cle-core 内核，不再打补丁。"
    "请使用包含该迁移的正常产品发布包。本工具不会创建暂存副本或修改已安装的 App。"
)


def prepare(out, plugin_candidate):
    """Keep the old import signature without acting on either argument."""
    print(RETIREMENT_NOTICE, file=sys.stderr)
    raise SystemExit(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=RETIREMENT_NOTICE)
    parser.add_argument("--out", type=Path, help="旧参数，已不再使用")
    parser.add_argument("--plugin-candidate", type=Path, help="旧参数，已不再使用")
    args = parser.parse_args()
    prepare(args.out, args.plugin_candidate)
