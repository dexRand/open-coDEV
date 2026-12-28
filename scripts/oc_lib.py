"""Small helpers shared by open-coDEV scripts (stdlib only)."""

from __future__ import annotations

import json
import os
import re
import shutil
import sys


def strip_jsonc(text: str) -> str:
    """Remove // and /* */ comments outside strings without touching content."""
    out: list[str] = []
    i = 0
    n = len(text)
    in_string = False
    escape = False
    while i < n:
        char = text[i]
        if in_string:
            out.append(char)
            if escape:
                escape = False
            elif char == "\\":
                escape = True
            elif char == '"':
                in_string = False
            i += 1
            continue
        if char == '"':
            in_string = True
            out.append(char)
            i += 1
            continue
        if char == "/" and i + 1 < n and text[i + 1] == "/":
            while i < n and text[i] != "\n":
                i += 1
            continue
        if char == "/" and i + 1 < n and text[i + 1] == "*":
            i += 2
            while i + 1 < n and not (text[i] == "*" and text[i + 1] == "/"):
                i += 1
            i += 2
            continue
        out.append(char)
        i += 1
    return "".join(out)


def strip_trailing_commas(text: str) -> str:
    """Remove trailing commas in objects/arrays outside strings."""
    out: list[str] = []
    i = 0
    n = len(text)
    in_string = False
    escape = False
    while i < n:
        char = text[i]
        if in_string:
            out.append(char)
            if escape:
                escape = False
            elif char == "\\":
                escape = True
            elif char == '"':
                in_string = False
            i += 1
            continue
        if char == '"':
            in_string = True
            out.append(char)
            i += 1
            continue
        if char == ",":
            j = i + 1
            while j < n and text[j] in " \t\r\n":
                j += 1
            if j < n and text[j] in "}]":
                i += 1
                continue
        out.append(char)
        i += 1
    return "".join(out)


def load_jsonc(path: str | None, default=None):
    if not path or not os.path.exists(path):
        return {} if default is None else default
    with open(path, encoding="utf-8") as handle:
        raw = handle.read().strip()
    if not raw:
        return {} if default is None else default
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return json.loads(strip_trailing_commas(strip_jsonc(raw)))


def write_json(path: str, data, indent: int = 2) -> None:
    target = os.path.realpath(path)
    if os.path.islink(target):
        print(
            f"error: cannot write {target}: too many levels of symbolic links",
            file=sys.stderr,
        )
        raise SystemExit(1)
    parent = os.path.dirname(target)
    tmp = target + ".tmp"
    try:
        os.makedirs(parent, exist_ok=True)
        mode = None
        if os.path.exists(target):
            try:
                mode = os.stat(target).st_mode & 0o777
            except OSError:
                pass
        with open(tmp, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent=indent, ensure_ascii=False)
            handle.write("\n")
        if mode is not None:
            os.chmod(tmp, mode)
        os.replace(tmp, target)
    except OSError as exc:
        reason = exc.strerror or str(exc)
        print(f"error: cannot write {target}: {reason}", file=sys.stderr)
        raise SystemExit(1) from None
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass


def deep_merge(base, override):
    """Oggetti: merge ricorsivo. Array e scalari: vince override."""
    if isinstance(base, dict) and isinstance(override, dict):
        merged = dict(base)
        for key, value in override.items():
            merged[key] = deep_merge(merged[key], value) if key in merged else value
        return merged
    return override


def parse_list(value: str) -> list[str]:
    return [item for item in re.split(r"[,\s]+", value or "") if item]


def language_root() -> str:
    return os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "languages"))


LANGUAGE_ORDER = {"c": 0, "python": 1, "java": 2}


def read_languages(root: str | None = None) -> dict:
    root = root or language_root()
    languages: dict[str, dict] = {}
    if not os.path.isdir(root):
        return languages
    for entry in sorted(os.listdir(root)):
        manifest = os.path.join(root, entry, "language.json")
        if not os.path.isfile(manifest):
            continue
        meta = load_jsonc(manifest)
        meta.setdefault("id", entry)
        languages[meta["id"]] = meta
    return dict(
        sorted(
            languages.items(),
            key=lambda item: (LANGUAGE_ORDER.get(item[0], 99), item[0]),
        )
    )


# Where language toolchains land before a new login shell adds them to PATH.
TOOL_DIRS = ("~/.cargo/bin", "~/go/bin", "/usr/local/go/bin", "~/.local/bin")

# Same order as install.sh: id used in language.json, command, install command.
PACKAGE_MANAGERS = (
    ("pacman", "pacman", "sudo pacman -S --needed"),
    ("apt", "apt-get", "sudo apt install -y"),
    ("dnf", "dnf", "sudo dnf install -y"),
    ("zypper", "zypper", "sudo zypper install -y"),
    ("apk", "apk", "sudo apk add"),
)


def missing_tools(meta: dict) -> dict:
    """Missing prerequisites of a pack with a "system" section, and how to install them."""
    result = {"tools": [], "packages": [], "command": "", "hint": ""}
    system = meta.get("system")
    if not system:
        return result
    path = os.pathsep.join(
        [os.environ.get("PATH", os.defpath), *(os.path.expanduser(item) for item in TOOL_DIRS)]
    )
    tools = [tool for tool in meta.get("prerequisites") or [] if not shutil.which(tool, path=path)]
    if not tools:
        return result
    result["tools"] = tools
    result["hint"] = f"install manually: {', '.join(tools)}"
    for ident, command, install in PACKAGE_MANAGERS:
        if not shutil.which(command):
            continue
        entry = system.get(ident)
        if entry:
            result["packages"] = entry["packages"]
            result["command"] = entry.get("command", "")
            steps = [f"{install} {' '.join(entry['packages'])}", result["command"]]
            result["hint"] = " && ".join(step for step in steps if step)
        break
    return result


def resolve_selection(
    defaults: list[str],
    available: list[str],
    with_arg: str = "",
    without_arg: str = "",
    only_arg: str = "",
) -> tuple[list[str], list[str]]:
    """Restituisce (selezionati, sconosciuti)."""
    if only_arg:
        requested = parse_list(only_arg)
        if "all" in requested:
            requested = list(available)
    else:
        requested = list(defaults)
        with_items = parse_list(with_arg)
        if "all" in with_items:
            requested = list(available)
        else:
            requested += with_items
        if without_arg:
            without_items = parse_list(without_arg)
            if "all" in without_items:
                excluded = set(available)
            else:
                excluded = set(without_items)
            requested = [item for item in requested if item not in excluded]

    unknown = [item for item in requested if item not in available]
    known = [item for item in available if item in set(requested)]
    return known, unknown
