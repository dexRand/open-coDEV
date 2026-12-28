#!/usr/bin/env python3
"""Health check for the open-coDEV setup (OpenCode, MCP, secrets, deps)."""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import shutil
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.request
from glob import glob

HOME = os.path.expanduser("~")
OPENCODE_DIR = os.path.join(HOME, ".config", "opencode")
CONFIG = os.path.join(OPENCODE_DIR, "opencode.jsonc")
SECRETS = os.path.join(OPENCODE_DIR, "secrets.env")
MCP_MANIFEST = os.path.join(OPENCODE_DIR, "mcp-managed.json")
SKILLS_DIR = os.path.join(OPENCODE_DIR, "skills")
SKILLS_LOCK = os.path.join(OPENCODE_DIR, "skills.lock.json")
DEPS_LOCK = os.path.join(HOME, ".local", "share", "open-codev", "deps.lock.json")
GITHUB_API = "https://api.github.com/user"
LOCAL_EXTENSIONS = (
    "local.opencode-chat",
    "local.opencode-add-to-chat",
    "local.opencode-python-debug",
    "local.open-codev-shop",
)
BACKUP_BASES = (
    CONFIG,
    SECRETS,
    SKILLS_LOCK,
    os.path.join(HOME, ".bashrc"),
    os.path.join(HOME, ".zshrc"),
    os.path.join(HOME, ".config", "fish", "conf.d", "open-coDEV.fish"),
)
BACKUP_GLOBS = (
    os.path.join(HOME, ".config", "Code*", "User", "settings.json"),
    os.path.join(HOME, ".config", "Code*", "User", "keybindings.json"),
    os.path.join(HOME, ".config", "VSCodium", "User", "settings.json"),
    os.path.join(HOME, ".config", "VSCodium", "User", "keybindings.json"),
    os.path.join(HOME, ".config", "Code*", "User", "snippets", "*.json"),
    os.path.join(HOME, ".config", "VSCodium", "User", "snippets", "*.json"),
    os.path.join(HOME, ".vscode*", "extensions", "extensions.json"),
)
BACKUP_WARN = 20
SECRET_RE = re.compile(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$")
MCP_LINE_RE = re.compile(r"^\S+\s+([A-Za-z0-9_-]+)\s+([a-z_]+)\b")
MCP_STATES = ("connected", "disabled", "error", "failed", "pending")
MCP_SETTLE_SECONDS = 12
URL_RE = re.compile(r"https?://\S+")

MARKERS = {"ok": "[ ok ]", "info": "[info]", "warn": "[warn]", "error": "[fail]"}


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


def load_jsonc(path: str) -> dict:
    with open(path, encoding="utf-8") as handle:
        raw = handle.read().strip()
    if not raw:
        return {}
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return json.loads(strip_trailing_commas(strip_jsonc(raw)))


def unquote_env(raw: str) -> str:
    try:
        words = shlex.split(raw)
    except ValueError:
        words = None
    if words is not None:
        if len(words) == 1:
            return words[0]
        if not words:
            return ""
    if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "\"'":
        return raw[1:-1]
    return raw


def read_env(path: str) -> dict[str, str]:
    values: dict[str, str] = {}
    if not os.path.exists(path):
        return values
    with open(path, encoding="utf-8") as handle:
        for line in handle:
            match = SECRET_RE.match(line.strip())
            if not match:
                continue
            values[match.group(1)] = unquote_env(match.group(2).strip())
    return values


def run(command: list[str], timeout: int = 20) -> tuple[int, str]:
    try:
        proc = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        return 127, str(error)
    return proc.returncode, (proc.stdout or "") + (proc.stderr or "")


def github_login(token: str) -> str:
    request = urllib.request.Request(
        GITHUB_API,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "User-Agent": "open-coDEV-doctor",
        },
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        payload = json.loads(response.read().decode("utf-8"))
    return str(payload.get("login") or "unknown")


class Report:
    def __init__(self) -> None:
        self.checks: list[dict[str, str]] = []

    def add(self, name: str, status: str, message: str) -> None:
        self.checks.append({"name": name, "status": status, "message": message})

    def count(self, status: str) -> int:
        return sum(1 for check in self.checks if check["status"] == status)


def check_python(report: Report, _context: dict) -> None:
    version = ".".join(str(part) for part in sys.version_info[:3])
    status = "ok" if sys.version_info >= (3, 10) else "error"
    report.add("python", status, version)


def check_opencode(report: Report, context: dict) -> None:
    binary = shutil.which("opencode")
    context["opencode"] = binary
    if not binary:
        report.add("opencode", "error", "not found in PATH")
        return
    code, output = run([binary, "--version"], timeout=10)
    version = output.strip().splitlines()[0] if output.strip() else "unknown"
    if code == 0:
        report.add("opencode", "ok", version)
    else:
        report.add("opencode", "warn", f"version check failed: {version[:80]}")


def check_config(report: Report, context: dict) -> None:
    if not os.path.exists(CONFIG):
        report.add("config", "error", f"missing {CONFIG}")
        return
    try:
        data = load_jsonc(CONFIG)
    except (OSError, json.JSONDecodeError) as error:
        report.add("config", "error", f"invalid JSONC: {error}")
        return
    context["config"] = data
    context["config_ok"] = True
    servers = data.get("mcp", {}).get("servers", {}) or {}
    report.add("config", "ok", f"{len(servers)} MCPs")


def check_secrets(report: Report, context: dict) -> None:
    if not os.path.exists(SECRETS):
        report.add("secrets", "warn", f"missing {SECRETS}")
        context["secrets"] = {}
        return
    mode = stat.S_IMODE(os.stat(SECRETS).st_mode)
    context["secrets"] = read_env(SECRETS)
    if mode == 0o600:
        report.add("secrets", "ok", "mode 600")
    else:
        report.add("secrets", "warn", f"mode {mode:o}, expected 600")


def check_guardrails(report: Report, context: dict) -> None:
    if not context.get("config_ok"):
        return
    data = context.get("config") or {}
    policies = data.get("policies") or []
    permissions = data.get("permissions") or []
    agents = data.get("agents") or {}
    if not policies or not permissions:
        report.add("guardrails", "warn", "permission policy is incomplete")
        return
    auto = "auto" in agents
    report.add(
        "guardrails",
        "ok",
        f"{len(policies)} deny rules, {len(permissions)} permission rules, auto agent "
        f"{'present' if auto else 'missing'}",
    )


def check_service(report: Report, context: dict) -> None:
    binary = context.get("opencode")
    if not binary or not context.get("config_ok"):
        return
    _code, output = run([binary, "service", "status"], timeout=10)
    match = URL_RE.search(output)
    if match:
        report.add("service", "ok", match.group(0))
    else:
        report.add("service", "info", "not running")


def mcp_states(binary: str, expected: set[str]) -> tuple[int, str, dict[str, str]]:
    """`opencode mcp list` once the expected servers are past "pending".

    OpenCode starts MCP servers lazily: when this call also starts the
    background service, the list is empty at first and then "pending" for some
    seconds. Without expected servers there is nothing to wait for.
    """
    deadline = time.monotonic() + MCP_SETTLE_SECONDS
    while True:
        code, output = run([binary, "mcp", "list"], timeout=30)
        states: dict[str, str] = {}
        for line in output.splitlines():
            match = MCP_LINE_RE.match(line.strip())
            if match and (match.group(2) in MCP_STATES or match.group(1) in expected):
                states[match.group(1)] = match.group(2)
        settled = all(states.get(name, "pending") != "pending" for name in expected)
        if code != 0 or settled or time.monotonic() >= deadline:
            return code, output, states
        time.sleep(1)


def check_mcp(report: Report, context: dict) -> None:
    binary = context.get("opencode")
    if not binary or not context.get("config_ok"):
        return
    mcp_config = (context.get("config") or {}).get("mcp") or {}
    expected = set(mcp_config.get("servers") or {})
    code, output, states = mcp_states(binary, expected)
    if code != 0:
        report.add("mcp", "warn", f"list failed: {output.strip()[:100]}")
        return
    if not states and expected:
        report.add("mcp", "warn", f"{len(expected)} configured, but OpenCode lists none")
        return
    if not states:
        report.add("mcp", "info", "no servers configured")
        return
    connected = sum(1 for state in states.values() if state == "connected")
    broken = [name for name, state in states.items() if state in ("error", "failed")]
    disabled = [name for name, state in states.items() if state == "disabled"]
    pending = [name for name, state in states.items() if state == "pending"]
    managed = {}
    if os.path.exists(MCP_MANIFEST):
        try:
            managed = load_jsonc(MCP_MANIFEST).get("managed", {}) or {}
        except (OSError, json.JSONDecodeError):
            managed = {}
    details = []
    for name in disabled:
        missing = managed.get(name, {}).get("missing") or []
        details.append(f"{name}: {', '.join(missing)}" if missing else name)
    message = f"{connected} connected"
    if disabled:
        message += f", {len(disabled)} disabled ({'; '.join(details)})"
    if pending:
        message += f", {len(pending)} still starting ({', '.join(pending)})"
    if broken:
        report.add("mcp", "error", message + f", {len(broken)} error ({', '.join(broken)})")
    else:
        report.add("mcp", "ok", message)


def check_github(report: Report, context: dict) -> None:
    token = (context.get("secrets") or {}).get("GITHUB_PERSONAL_ACCESS_TOKEN", "")
    managed = "github" in ((context.get("config") or {}).get("mcp", {}).get("servers", {}) or {})
    if not token:
        report.add("github token", "warn" if managed else "info", "not set")
        return
    if context.get("no_network"):
        report.add("github token", "info", "set; verification skipped")
        return
    try:
        login = github_login(token)
    except urllib.error.HTTPError as error:
        status = "error" if error.code in (401, 403) else "warn"
        report.add("github token", status, f"GitHub rejected the token (HTTP {error.code})")
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        report.add("github token", "warn", f"cannot verify: {error}")
    else:
        report.add("github token", "ok", f"accepted for @{login}")


def check_context7(report: Report, context: dict) -> None:
    token = (context.get("secrets") or {}).get("CONTEXT7_API_KEY", "")
    report.add("context7 key", "info", "set" if token else "not set (anonymous)")


def check_deps(report: Report, context: dict) -> None:
    if not os.path.exists(DEPS_LOCK):
        report.add("deps", "info", "no user-space dependencies installed")
        return
    try:
        lock = load_jsonc(DEPS_LOCK)
    except (OSError, json.JSONDecodeError) as error:
        report.add("deps", "warn", f"invalid lock: {error}")
        return
    labels = (("node", "node"), ("kubectl", "kubectl"), ("playwright", "playwright"))
    parts = []
    missing_paths = []
    for key, label in labels:
        entry = lock.get(key)
        if not entry:
            parts.append(f"{label}: not installed")
            continue
        version = entry.get("version") or entry.get("mcpVersion") or "?"
        path = entry.get("path")
        if path and not os.path.exists(path):
            missing_paths.append(label)
        parts.append(f"{label} {version}")
    if missing_paths:
        report.add("deps", "warn", ", ".join(parts) + f"; missing path: {', '.join(missing_paths)}")
    else:
        report.add("deps", "ok", ", ".join(parts))


def in_wsl() -> bool:
    override = os.environ.get("OPEN_CODEV_WSL")
    if override in ("0", "1"):
        return override == "1"
    if os.environ.get("WSL_DISTRO_NAME"):
        return True
    try:
        with open("/proc/sys/kernel/osrelease", encoding="utf-8") as handle:
            return "microsoft" in handle.read().lower()
    except OSError:
        return False


def windows_shim(path: str) -> bool:
    """Inside WSL, /mnt/<drive>/ binaries are Windows programs (e.g. VS Code)."""
    return path.startswith("/mnt/")


WSL_EDITOR_CONFIG = os.path.expanduser("~/.config/opencode/wsl-editor.json")
WSL_INTEROP_FIX = (
    "echo ':WSLInterop:M::MZ::/init:PF' | sudo tee /etc/binfmt.d/WSLInterop.conf "
    "&& sudo systemctl restart systemd-binfmt"
)


def interop_enabled() -> bool:
    override = os.environ.get("OPEN_CODEV_WSL_INTEROP")
    if override in ("0", "1"):
        return override == "1"
    return bool(glob("/proc/sys/fs/binfmt_misc/WSLInterop*"))


def windows_editor() -> dict | None:
    """The VSCodium for Windows set up by install.sh inside WSL, if any."""
    try:
        data = load_jsonc(WSL_EDITOR_CONFIG)
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) and data.get("exe") else None


def check_wsl(report: Report, context: dict) -> None:
    if not in_wsl():
        return
    context["wsl"] = True
    distro = os.environ.get("WSL_DISTRO_NAME") or "unknown distro"
    gui = os.path.isdir("/mnt/wslg") or bool(
        os.environ.get("WAYLAND_DISPLAY") or os.environ.get("DISPLAY")
    )
    interop = interop_enabled()
    systemd = os.path.isdir("/run/systemd/system")
    windows = windows_editor() is not None
    parts = [
        distro,
        f"editor {'VSCodium for Windows' if windows else 'Linux (WSLg)'}",
        f"WSLg {'yes' if gui else 'no'}",
        f"interop {'yes' if interop else 'no'}",
        f"systemd {'yes' if systemd else 'no'}",
    ]
    if not interop:
        # systemd-binfmt can drop the handler (microsoft/WSL#8843).
        fix = f"fix: {WSL_INTEROP_FIX}" if systemd else "fix: wsl --shutdown from Windows"
        what = "VSCodium for Windows cannot start" if windows else "Windows launcher cannot be installed"
        report.add("wsl", "warn" if windows else "info", "; ".join(parts) + f" ({what}; {fix})")
    elif not gui and not windows:
        report.add("wsl", "warn", "; ".join(parts) + " (Linux GUI editors cannot open)")
    else:
        report.add("wsl", "ok", "; ".join(parts))


def windows_editor_cli(report: Report, editor: dict) -> str | None:
    """Server CLI of VSCodium for Windows + Open Remote - WSL, after checks."""
    exe = editor.get("exe", "")
    if not os.path.isfile(exe):
        report.add("extensions", "warn", f"VSCodium for Windows not found ({exe}); run ./install.sh")
        return None
    product = os.path.join(os.path.dirname(exe), "resources", "app", "product.json")
    try:
        commit = str(load_jsonc(product).get("commit") or "")
    except (OSError, ValueError):
        commit = ""
    user_dir = editor.get("user_dir", "")
    profile = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(user_dir))))
    if not glob(os.path.join(profile, ".vscode-oss", "extensions", "jeanp413.open-remote-wsl-*")):
        report.add("extensions", "warn", "jeanp413.open-remote-wsl missing in VSCodium for Windows; run ./install.sh")
        return None
    cli = os.path.expanduser(f"~/.vscodium-server/bin/{commit}/bin/codium-server")
    if not commit or not os.path.isfile(cli):
        report.add("extensions", "warn", "no WSL server for this VSCodium yet; run ./install.sh or ocode")
        return None
    return cli


def check_extensions(report: Report, context: dict) -> None:
    binaries: list[str] = []
    shims: list[str] = []
    wsl = in_wsl()
    editor = windows_editor() if wsl else None
    if editor:
        binary = windows_editor_cli(report, editor)
        if not binary:
            return
        binaries.append(binary)
    else:
        # Same order as install.sh (plus EDITOR_CLI=code-insiders); other
        # custom EDITOR_CLI paths outside PATH stay uncovered.
        for candidate in ("code-oss", "codium", "code", "code-insiders"):
            found = shutil.which(candidate)
            if found and wsl and windows_shim(found):
                shims.append(found)
                continue
            if found:
                binaries.append(found)
    if not binaries:
        if shims:
            report.add(
                "extensions",
                "warn",
                f"only the Windows editor is in PATH ({shims[0]}); install VSCodium inside WSL",
            )
        else:
            report.add("extensions", "info", "no Code CLI in PATH")
        return
    if wsl:
        # Otherwise the Linux code/codium CLI waits on a "[y/N]" WSL prompt.
        os.environ["DONT_PROMPT_WSL_INSTALL"] = "1"
    listings: list[set[str]] = []
    failures: list[str] = []
    for binary in binaries:
        code, output = run([binary, "--list-extensions"], timeout=30)
        if code != 0:
            failures.append(output)
            continue
        listings.append(
            {line.strip().lower() for line in output.splitlines() if line.strip()}
        )
    if not listings:
        report.add("extensions", "warn", f"list failed: {failures[0].strip()[-100:]}")
        return
    installed = next(
        (
            listing
            for listing in listings
            if any(ext in listing for ext in LOCAL_EXTENSIONS)
        ),
        listings[0],
    )
    missing = [item for item in LOCAL_EXTENSIONS if item not in installed]
    required = [
        item for item in LOCAL_EXTENSIONS if item != "local.opencode-python-debug"
    ]
    missing_required = [item for item in missing if item in required]
    if missing_required:
        report.add("extensions", "warn", f"missing: {', '.join(missing_required)}")
    elif "local.opencode-python-debug" in missing:
        report.add(
            "extensions",
            "ok",
            "3 local extensions (python-debug not installed: "
            "it comes with the Python pack)",
        )
    else:
        report.add("extensions", "ok", f"{len(LOCAL_EXTENSIONS)} local extensions")


def check_skills(report: Report, context: dict) -> None:
    if not os.path.isdir(SKILLS_DIR):
        report.add("skills", "info", "not installed")
        return
    count = sum(
        1
        for name in os.listdir(SKILLS_DIR)
        if os.path.isdir(os.path.join(SKILLS_DIR, name)) and not name.startswith(".")
    )
    message = f"{count} installed"
    if os.path.exists(SKILLS_LOCK):
        try:
            locked = len(load_jsonc(SKILLS_LOCK).get("skills", {}))
        except (OSError, json.JSONDecodeError):
            locked = 0
        if locked and locked != count:
            report.add("skills", "warn", f"{count} installed, {locked} in lock")
            return
        message += f", {locked} locked"
    report.add("skills", "ok" if count else "warn", message)


def check_toolchain(report: Report, context: dict) -> None:
    tools = ("gcc", "clang", "gdb", "make", "uv", "python3")
    missing = [tool for tool in tools if not shutil.which(tool)]
    if missing:
        report.add("toolchain", "info", f"missing: {', '.join(missing)}")
    else:
        report.add("toolchain", "ok", ", ".join(tools))


def backup_groups() -> dict[str, list[str]]:
    bases = list(BACKUP_BASES)
    for pattern in BACKUP_GLOBS:
        bases.extend(glob(pattern))
    groups: dict[str, list[str]] = {}
    for base in dict.fromkeys(bases):
        prefix = os.path.basename(base) + ".bak."
        paths = []
        for path in glob(base + ".bak.*"):
            name = os.path.basename(path)
            if not name.startswith(prefix):
                continue
            if not name[len(prefix) :].isdigit():
                continue
            if os.path.isfile(path) and not os.path.islink(path):
                paths.append(path)
        if paths:
            groups[base] = sorted(paths, key=os.path.getmtime, reverse=True)
    return groups


def prune_backups(keep: int, dry_run: bool) -> list[str]:
    removed = []
    for paths in backup_groups().values():
        for path in paths[keep:]:
            if dry_run:
                removed.append(path)
                continue
            try:
                os.remove(path)
            except OSError:
                continue
            removed.append(path)
    return removed


def positive_int(value: str) -> int:
    try:
        number = int(value)
    except ValueError:
        raise argparse.ArgumentTypeError("must be an integer") from None
    if number < 0:
        raise argparse.ArgumentTypeError("must be zero or greater")
    return number


def check_backups(report: Report, context: dict) -> None:
    total = sum(len(paths) for paths in backup_groups().values())
    if not total:
        return
    if total > BACKUP_WARN:
        report.add(
            "backups",
            "warn",
            f"{total} config backups; run ocdoctor --prune-backups 10",
        )
    else:
        report.add("backups", "info", f"{total} config backups")


def collect(report: Report, no_network: bool) -> None:
    context: dict = {"no_network": no_network}
    steps = (
        ("python", check_python),
        ("opencode", check_opencode),
        ("config", check_config),
        ("secrets", check_secrets),
        ("guardrails", check_guardrails),
        ("service", check_service),
        ("mcp", check_mcp),
        ("github", check_github),
        ("context7", check_context7),
        ("deps", check_deps),
        ("extensions", check_extensions),
        ("skills", check_skills),
        ("toolchain", check_toolchain),
        ("wsl", check_wsl),
        ("backups", check_backups),
    )
    for label, check in steps:
        try:
            check(report, context)
        except Exception as error:  # noqa: BLE001
            report.add(label, "error", f"check failed: {error}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="machine-readable output")
    parser.add_argument(
        "--strict",
        action="store_true",
        help="exit 1 when there are warnings, not only errors",
    )
    parser.add_argument(
        "--no-network",
        action="store_true",
        help="skip GitHub token verification",
    )
    parser.add_argument(
        "--prune-backups",
        nargs="?",
        const=10,
        type=positive_int,
        metavar="N",
        help="keep the newest N backups per file (default: 10)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="with --prune-backups, only list what would be removed",
    )
    args = parser.parse_args()
    if args.dry_run and args.prune_backups is None:
        parser.error("--dry-run requires --prune-backups")

    pruned: list[str] = []
    if args.prune_backups is not None:
        pruned = prune_backups(args.prune_backups, args.dry_run)
        if not args.json:
            action = "would remove" if args.dry_run else "removed"
            print(f"backups: keep newest {args.prune_backups} per file")
            if pruned:
                for path in pruned:
                    print(f"  {action}: {path}")
            else:
                print("  nothing to prune")
            print()

    report = Report()
    collect(report, no_network=args.no_network)
    warnings = report.count("warn")
    errors = report.count("error")

    if args.json:
        print(
            json.dumps(
                {
                    "checks": report.checks,
                    "summary": {
                        "ok": report.count("ok"),
                        "info": report.count("info"),
                        "warn": warnings,
                        "error": errors,
                    },
                    **(
                        {
                            "prune": {
                                "keep": args.prune_backups,
                                "dry_run": args.dry_run,
                                "removed": pruned,
                            }
                        }
                        if args.prune_backups is not None
                        else {}
                    ),
                },
                ensure_ascii=False,
            )
        )
    else:
        print("open-coDEV doctor")
        for check in report.checks:
            marker = MARKERS.get(check["status"], "[????]")
            print(f"{marker} {check['name']:<13} {check['message']}")
        if errors:
            print(f"\nresult: {errors} error(s), {warnings} warning(s)")
        elif warnings:
            print(f"\nresult: {warnings} warning(s)")
        else:
            print("\nresult: healthy")

    if errors:
        return 1
    if args.strict and warnings:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
