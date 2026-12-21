#!/usr/bin/env python3
"""Repair a VSCodium/Code - OSS window state that WSLg cannot maximize.

Under WSLg, when the editor restores a maximized window whose saved "normal"
bounds are almost as large as the screen, WSLg does not really maximize it:
the window ends up a bit larger than the work area, shifted off screen, and
the title bar buttons show the maximized state (Electron/Wayland bug with an
early maximize(), see open-coDEV issue #16). With smaller normal bounds the
same restore works.

Before the editor starts, saved normal bounds that cover at least NEAR_FULL of
their monitor's work area become SHRINK of that work area, centred. The work
areas come from WSLg's own log, in the editor's coordinates, so this follows
any monitor layout and DPI; outside WSLg it does nothing. The maximized flag is kept, so the
editor still opens maximized. Run it only while the editor is closed.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
from pathlib import Path

SHRINK = 0.75  # new normal size, as a share of the monitor work area
NEAR_FULL = 0.9  # saved normal bounds at least this share count as "full"
WESTON_LOG = Path("/mnt/wslg/weston.log")
WORKAREA_RE = re.compile(r"Translated workarea:\((-?\d+),(-?\d+)\)-\((-?\d+),(-?\d+)\) at (\S+?):")

EDITORS = {
    "codium": "VSCodium",
    "code-oss": "Code - OSS",
    "code": "Code",
}


def work_areas(log: Path = WESTON_LOG) -> list[tuple[int, int, int, int]]:
    """Latest WSLg work area per monitor, in the editor's (Linux) coordinates."""
    try:
        text = log.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []
    latest: dict[str, tuple[int, int, int, int]] = {}
    for match in WORKAREA_RE.finditer(text):
        x1, y1, x2, y2 = (int(v) for v in match.groups()[:4])
        if x2 > x1 and y2 > y1:
            latest[match.group(5)] = (x1, y1, x2 - x1, y2 - y1)
    return list(latest.values())


def storage_path(editor: str) -> Path:
    folder = EDITORS.get(editor, "VSCodium")
    return Path.home() / ".config" / folder / "User" / "globalStorage" / "storage.json"


def states(data: dict) -> list[dict]:
    windows = data.get("windowsState")
    if not isinstance(windows, dict):
        return []
    found = []
    for key in ("lastActiveWindow", "lastPluginDevelopmentHostWindow"):
        item = windows.get(key)
        if isinstance(item, dict) and isinstance(item.get("uiState"), dict):
            found.append(item["uiState"])
    for item in windows.get("openedWindows") or []:
        if isinstance(item, dict) and isinstance(item.get("uiState"), dict):
            found.append(item["uiState"])
    return found


def fix_state(state: dict, areas: list[tuple[int, int, int, int]]) -> bool:
    try:
        x, y = int(state["x"]), int(state["y"])
        width, height = int(state["width"]), int(state["height"])
    except (KeyError, TypeError, ValueError):
        return False
    cx, cy = x + width // 2, y + height // 2
    area = next(
        (a for a in areas if a[0] <= cx < a[0] + a[2] and a[1] <= cy < a[1] + a[3]),
        None,
    )
    if not area:
        return False
    ax, ay, aw, ah = area
    if width < aw * NEAR_FULL or height < ah * NEAR_FULL:
        return False
    new_w, new_h = int(aw * SHRINK), int(ah * SHRINK)
    state["x"] = ax + (aw - new_w) // 2
    state["y"] = ay + (ah - new_h) // 2
    state["width"] = new_w
    state["height"] = new_h
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--editor", default="codium", help="editor command (codium, code-oss, code)")
    parser.add_argument("--storage", help="storage.json path (default: the editor's)")
    parser.add_argument("--weston-log", default=str(WESTON_LOG), help=argparse.SUPPRESS)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    path = Path(args.storage) if args.storage else storage_path(args.editor)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return 0  # first start or unreadable: nothing to repair
    areas = work_areas(Path(args.weston_log))
    if not areas:
        return 0  # not WSLg, or no monitor info yet
    changed = [item for item in states(data) if fix_state(item, areas)]
    if not changed:
        return 0
    if args.dry_run:
        print(f"would shrink {len(changed)} saved window(s) in {path}")
        return 0
    fd, tmp = tempfile.mkstemp(prefix=".storage.", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent="\t")
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    print(f"shrunk {len(changed)} saved window(s) in {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
