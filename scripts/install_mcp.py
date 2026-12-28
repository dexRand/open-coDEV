#!/usr/bin/env python3
"""Manage MCP servers in ~/.config/opencode/opencode.jsonc.

No MCP is active by default. Selected servers with missing prerequisites are
written with `disabled: true`, so they stay visible and can be enabled after the
prerequisite is installed.
"""

from __future__ import annotations

import argparse
import datetime as dt
import getpass
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request

import install_deps
import mcp_import
from oc_lib import load_jsonc, parse_list, resolve_selection, write_json

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CATALOG = os.path.join(ROOT, "mcp", "catalog.json")
BIN_SRC = os.path.join(ROOT, "mcp", "bin")

SECRET_RE = re.compile(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$")
USER_AGENT = "open-coDEV"


def default_config() -> str:
    return os.path.expanduser("~/.config/opencode/opencode.jsonc")


def default_manifest() -> str:
    return os.path.expanduser("~/.config/opencode/mcp-managed.json")


def default_secrets() -> str:
    return os.path.expanduser("~/.config/opencode/secrets.env")


def default_bin() -> str:
    return os.path.expanduser("~/.config/opencode/mcp")


def proxmox_config() -> str:
    return os.path.expanduser("~/.config/proxmox-mcp-plus/config.json")


def jcodemunch_config() -> str:
    return os.path.expanduser("~/.code-index/config.jsonc")


def load_catalog() -> dict:
    """The bundled servers and the ones the user imported (mcp_import.py)."""
    data = load_jsonc(CATALOG)
    catalog = {item["id"]: item for item in data.get("servers", [])}
    try:
        imported = mcp_import.load_user()
    except (mcp_import.McpImportError, ValueError, OSError) as error:
        warn(f"imported MCP servers not read: {error}")
        imported = []
    for item in imported:
        catalog.setdefault(item["id"], {**item, "imported": True})
    return catalog


def configured_browser(config: str) -> str:
    """The browser chosen for the browser MCP, so Repair does not reset it."""
    try:
        server = load_jsonc(config, {})["mcp"]["servers"]["browser"]
        value = server["environment"]["OPENCODE_MCP_BROWSER"]
    except (KeyError, TypeError, ValueError):
        return "chromium"
    return value if value in ("chromium", "firefox", "webkit") else "chromium"


def warn(message: str) -> None:
    print(f"warning: {message}", file=sys.stderr)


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


def read_secrets(path: str) -> dict[str, str]:
    values: dict[str, str] = {}
    if not os.path.exists(path):
        return values
    with open(path, encoding="utf-8") as handle:
        for line in handle:
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            match = SECRET_RE.match(stripped)
            if not match:
                continue
            values[match.group(1)] = unquote_env(match.group(2).strip())
    return values


def write_secret(path: str, name: str, value: str) -> None:
    if "\n" in value or "\r" in value:
        raise ValueError("the secret cannot contain newlines")
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    existing = ""
    if os.path.exists(path):
        with open(path, encoding="utf-8") as handle:
            existing = handle.read()
    prefix = re.compile(rf"^(?:export\s+)?{re.escape(name)}\s*=")
    lines = [line for line in existing.splitlines() if not prefix.match(line.strip())]
    lines.append(f"{name}={shlex.quote(value)}")
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as handle:
            handle.write("\n".join(lines).rstrip() + "\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def ensure_secret(
    path: str,
    name: str,
    description: str,
    non_interactive: bool,
    hide: bool = False,
    replace: bool = False,
) -> bool:
    if read_secrets(path).get(name) and not replace:
        return True
    if non_interactive:
        return False
    prompt = f"{description} ({name}), empty to skip: "
    try:
        value = getpass.getpass(prompt) if hide else input(prompt)
    except (EOFError, KeyboardInterrupt):
        return False
    value = value.strip()
    if not value:
        return False
    write_secret(path, name, value)
    preview = f"{value[:4]}…{value[-4:]}" if len(value) > 8 else "***"
    print(f"    + {name} saved to {path} (600, len={len(value)}, {preview})")
    return True


def verify_github_token(token: str) -> tuple[bool | None, str]:
    request = urllib.request.Request(
        "https://api.github.com/user",
        headers={
            "Authorization": f"Bearer {token}",
            "User-Agent": USER_AGENT,
            "Accept": "application/vnd.github+json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            data = json.loads(response.read().decode("utf-8"))
            return True, str(data.get("login", ""))
    except urllib.error.HTTPError as error:
        if error.code in (401, 403):
            return False, ""
        return None, ""
    except Exception:  # noqa: BLE001
        return None, ""


def uvx_path() -> str:
    return shutil.which("uvx") or ""


def npx_path() -> str:
    local = install_deps.local_npx()
    if local and os.path.exists(local):
        return local
    return shutil.which("npx") or ""


def kubectl_path() -> str:
    local = install_deps.BIN_ROOT / "kubectl"
    if local.exists():
        return str(local)
    return shutil.which("kubectl") or ""


def docker_ready() -> bool:
    if not shutil.which("docker"):
        return False
    try:
        result = subprocess.run(
            ["docker", "info"],
            capture_output=True,
            text=True,
            check=False,
            timeout=6,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def kubeconfig_ready(secrets: dict[str, str] | None = None) -> bool:
    configured: list[str] = []
    if secrets:
        home = os.path.expanduser("~")
        for entry in secrets.get("KUBECONFIG", "").split(os.pathsep):
            entry = re.sub(
                r"\$\{HOME\}|\$HOME(?![A-Za-z0-9_])",
                lambda _: home,
                entry,
            )
            configured.append(os.path.expanduser(entry))
    configured += os.environ.get("KUBECONFIG", "").split(os.pathsep)
    if any(path and os.path.exists(path) for path in configured):
        return True
    return os.path.exists(os.path.expanduser("~/.kube/config"))


def missing_prereqs(
    entry: dict, secrets: dict[str, str], browser: str = "chromium"
) -> list[str]:
    missing: list[str] = []
    for requirement in entry.get("requires", []):
        if requirement == "uvx" and not uvx_path():
            missing.append("uvx")
        elif requirement == "npx" and not npx_path():
            missing.append("npx (Node.js)")
        elif requirement == "docker" and not shutil.which("docker"):
            missing.append("docker")
        elif requirement == "docker-daemon" and not docker_ready():
            missing.append("Docker daemon")
        elif requirement == "kubectl" and not kubectl_path():
            missing.append("kubectl")
        elif requirement == "kubeconfig" and not kubeconfig_ready(secrets):
            missing.append("kubeconfig")
        elif requirement == "playwright-browser" and not install_deps.playwright_browser_available(browser):
            missing.append(f"Playwright {browser}")
        elif requirement == "proxmox-config" and not os.path.exists(proxmox_config()):
            missing.append(proxmox_config())
        elif requirement.startswith("command:"):
            command = os.path.expanduser(requirement.split(":", 1)[1])
            path = os.pathsep.join([os.path.expanduser("~/.local/bin"), os.environ.get("PATH", "")])
            if not shutil.which(command, path=path):
                missing.append(command)
        elif requirement.startswith("setting:"):
            missing.append(requirement.split(":", 1)[1])
        elif requirement.startswith("secret:"):
            secret = requirement.split(":", 1)[1]
            if not secrets.get(secret):
                missing.append(secret)
    return missing


def wrapper_command(name: str) -> list[str]:
    return ["bash", "-c", f'exec "$HOME/.config/opencode/mcp/{name}.sh"']


def build_server(
    entry: dict, secrets: dict[str, str], browser: str = "chromium"
) -> tuple[dict, list[str]]:
    server_id = entry["id"]
    missing = missing_prereqs(entry, secrets, browser)

    if entry.get("imported"):
        server = mcp_import.server_config(entry)
    elif server_id == "proxmox":
        uvx = uvx_path() or "uvx"
        config_dir = os.path.expanduser("~/.config/proxmox-mcp-plus")
        server = {
            "type": "local",
            "command": [uvx, "proxmox-mcp-plus"],
            "cwd": config_dir,
            "environment": {"PROXMOX_MCP_CONFIG": proxmox_config()},
            "timeout": {"startup": 90000},
        }
    elif server_id == "context7":
        server = {
            "type": "remote",
            "url": "https://mcp.context7.com/mcp",
            "oauth": False,
        }
        if secrets.get("CONTEXT7_API_KEY"):
            server["headers"] = {"CONTEXT7_API_KEY": "{env:CONTEXT7_API_KEY}"}
    elif server_id == "jcodemunch":
        server = {
            "type": "local",
            "command": [uvx_path() or "uvx", "jcodemunch-mcp", "serve"],
            "timeout": {"startup": 90000},
        }
    elif server_id in ("github", "filesystem", "kubernetes", "browser"):
        server = {
            "type": "local",
            "command": wrapper_command(server_id),
            "timeout": {"startup": 90000},
        }
        if server_id == "github":
            server["protocol"] = "legacy"
        if server_id == "browser":
            server["environment"] = {"OPENCODE_MCP_BROWSER": browser}
    else:
        raise ValueError(f"server MCP sconosciuto: {server_id}")

    if missing:
        server["disabled"] = True
    return server, missing


def install_wrappers(dest: str, dry_run: bool) -> None:
    if not os.path.isdir(BIN_SRC):
        return
    for name in sorted(os.listdir(BIN_SRC)):
        if not name.endswith(".sh"):
            continue
        source = os.path.join(BIN_SRC, name)
        target = os.path.join(dest, name)
        if dry_run:
            print(f"    ~ would copy {name} -> {target}")
            continue
        os.makedirs(dest, exist_ok=True)
        tmp = target + ".tmp"
        shutil.copy2(source, tmp)
        os.chmod(tmp, 0o755)
        os.replace(tmp, target)
        print(f"    + {name} -> {target}")


def cleanup_legacy(config: dict, dry_run: bool) -> bool:
    servers = config.get("mcp", {}).get("servers", {})
    chrome = servers.get("chrome-devtools")
    if not isinstance(chrome, dict):
        return False
    command = chrome.get("command") or []
    broken_node = any(
        str(part).startswith("/usr/bin/node") and not os.path.exists(str(part))
        for part in command
    )
    if not broken_node:
        return False
    if not dry_run:
        print("    - removing legacy chrome-devtools (invalid Node/Chrome)")
        del servers["chrome-devtools"]
    return True


def update_jcodemunch_config(path: str, dry_run: bool) -> None:
    current = load_jsonc(path, {})
    if not isinstance(current, dict):
        current = {}
    updated = dict(current)
    updated["share_savings"] = False
    updated["tokenizer_download"] = False
    if updated == current:
        return
    if dry_run:
        print(f"    ~ would update {path}: share_savings=false, tokenizer_download=false")
        return
    if os.path.exists(path):
        shutil.copy2(path, path + ".bak." + str(int(time.time())))
    write_json(path, updated, indent=2)
    print(f"    + {path}: share_savings=false, tokenizer_download=false")


def backup(path: str) -> None:
    if os.path.exists(path):
        shutil.copy2(path, path + ".bak." + str(int(time.time())))


def cmd_list(args) -> int:
    catalog = load_catalog()
    secrets = read_secrets(args.secrets)
    browser = args.browser or configured_browser(args.config)
    settings = {
        "filesystem": {"folders": secrets.get("OPENCODE_MCP_FS_DIRS", "")},
        "browser": {"browser": browser},
    }
    entries = []
    for entry in catalog.values():
        missing = missing_prereqs(entry, secrets, browser)
        extra = {"settings": settings[entry["id"]]} if entry["id"] in settings else {}
        entries.append({**entry, **extra, "missing": missing, "ready": not missing})
        if args.json:
            continue
        status = "ready" if not missing else "missing: " + ", ".join(missing)
        print(
            f"  {entry['id']:<12} {entry.get('type', '?'):<6} {status}"
        )
        print(f"      {entry.get('description', '')}")
    if args.json:
        print(json.dumps(entries, indent=2, ensure_ascii=False))
        return 0
    print("\nNo MCP is active until you select one with --with-mcp/--only-mcp.")
    return 0


def cmd_resolve(args) -> int:
    catalog = load_catalog()
    chosen, unknown = resolve_selection(
        [],
        list(catalog),
        args.with_mcp,
        args.without_mcp,
        args.only_mcp,
    )
    if unknown:
        print(f"error: unknown MCPs: {', '.join(unknown)}", file=sys.stderr)
        return 2
    print(" ".join(chosen))
    return 0


def cmd_cleanup(args) -> int:
    config = load_jsonc(args.config, {})
    if not isinstance(config, dict):
        config = {}
    if cleanup_legacy(config, args.dry_run):
        if args.dry_run:
            print("    ~ would remove legacy chrome-devtools")
        else:
            backup(args.config)
            write_json(args.config, config, indent=2)
    return 0


def cmd_install(args) -> int:
    catalog = load_catalog()
    available = list(catalog)

    if args.only_mcp and (args.with_mcp or args.without_mcp):
        print(
            "error: --only-mcp cannot be combined with --with-mcp/--without-mcp",
            file=sys.stderr,
        )
        return 2

    chosen, unknown = resolve_selection(
        [],
        available,
        args.with_mcp,
        args.without_mcp,
        args.only_mcp,
    )
    if unknown:
        print(f"error: unknown MCPs: {', '.join(unknown)}", file=sys.stderr)
        return 2

    only_ids = parse_list(args.only_mcp)
    without_ids = parse_list(args.without_mcp)
    with_ids = parse_list(args.with_mcp)

    config = load_jsonc(args.config, {})
    if not isinstance(config, dict):
        config = {}
    mcp = config.setdefault("mcp", {})
    if not isinstance(mcp, dict):
        mcp = {}
        config["mcp"] = mcp
    servers = mcp.setdefault("servers", {})
    if not isinstance(servers, dict):
        servers = {}
        mcp["servers"] = servers

    manifest = load_jsonc(args.manifest, {"version": 1, "managed": {}})
    if not isinstance(manifest, dict):
        manifest = {"version": 1, "managed": {}}
    managed = manifest.setdefault("managed", {})
    if not isinstance(managed, dict):
        managed = {}
        manifest["managed"] = managed

    if chosen and not args.no_deps:
        install_deps.ensure_for_ids(chosen, args.browser, args.dry_run)
        imported = [catalog[item] for item in chosen if catalog[item].get("imported")]
        if any("npx" in item.get("requires", []) for item in imported):
            install_deps.ensure_node(args.dry_run)

    secrets = read_secrets(args.secrets)
    if "github" in chosen and (
        args.replace_secrets or not secrets.get("GITHUB_PERSONAL_ACCESS_TOKEN")
    ):
        ensure_secret(
            args.secrets,
            "GITHUB_PERSONAL_ACCESS_TOKEN",
            "GitHub token (minimum scopes, hidden)"
            if args.hide_secrets
            else "GitHub token (minimum scopes, visible)",
            args.non_interactive,
            args.hide_secrets,
            args.replace_secrets,
        )
        secrets = read_secrets(args.secrets)

    github_valid: bool | None = None
    github_login = ""
    if "github" in chosen and secrets.get("GITHUB_PERSONAL_ACCESS_TOKEN"):
        github_valid, github_login = verify_github_token(
            secrets["GITHUB_PERSONAL_ACCESS_TOKEN"]
        )
        if github_valid is False:
            warn(
                "GitHub token was rejected (401/403); GitHub will be configured disabled"
            )
        elif github_valid:
            print(f"    + GitHub token accepted for @{github_login}")

    before_config = json.dumps(config, sort_keys=True, ensure_ascii=False)
    before_manifest = json.dumps(manifest, sort_keys=True, ensure_ascii=False)

    cleaned = cleanup_legacy(config, args.dry_run)
    if cleaned and args.dry_run:
        print("    ~ would remove legacy chrome-devtools")

    if chosen:
        install_wrappers(args.bin, args.dry_run)

    for server_id in chosen:
        entry = catalog[server_id]
        server, missing = build_server(entry, secrets, args.browser)
        if server_id == "github" and github_valid is False:
            missing.append("GITHUB_PERSONAL_ACCESS_TOKEN (rejected)")
            server["disabled"] = True
        if args.dry_run:
            state = "disabled" if missing else "enabled"
            print(f"    ~ {server_id}: {state}")
            if missing:
                print(f"      missing: {', '.join(missing)}")
            continue
        servers[server_id] = server
        managed[server_id] = {
            "installedAt": dt.datetime.now(dt.timezone.utc).isoformat(),  # noqa: UP017
            "disabled": bool(missing),
            "missing": missing,
        }
        if missing:
            print(f"    + {server_id}: configured but disabled (missing: {', '.join(missing)})")
        else:
            print(f"    + {server_id}: enabled")

    if only_ids:
        remove_ids = [item for item in managed if item not in set(chosen)]
    elif without_ids:
        remove_ids = [item for item in without_ids if item in managed]
    else:
        remove_ids = []

    for server_id in remove_ids:
        if server_id in servers:
            del servers[server_id]
            print(f"    - {server_id}: removed")
        managed.pop(server_id, None)

    if "jcodemunch" in chosen:
        update_jcodemunch_config(args.jcodemunch_config, args.dry_run)

    if args.dry_run:
        return 0

    if json.dumps(config, sort_keys=True, ensure_ascii=False) != before_config:
        backup(args.config)
        write_json(args.config, config, indent=2)
        print(f"    config: {args.config}")
    if json.dumps(manifest, sort_keys=True, ensure_ascii=False) != before_manifest:
        write_json(args.manifest, manifest, indent=2)
        print(f"    manifest: {args.manifest}")

    if not (with_ids or without_ids or only_ids) and not cleaned:
        print("    no MCP selection: config unchanged")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    list_cmd = sub.add_parser("list")
    list_cmd.add_argument("--secrets", default=default_secrets())
    list_cmd.add_argument("--config", default=default_config())
    list_cmd.add_argument(
        "--browser", choices=("chromium", "firefox", "webkit"), help="default: the configured one"
    )
    list_cmd.add_argument("--json", action="store_true")

    resolve = sub.add_parser("resolve")
    resolve.add_argument("--with-mcp", default="")
    resolve.add_argument("--without-mcp", default="")
    resolve.add_argument("--only-mcp", default="")

    cleanup = sub.add_parser("cleanup")
    cleanup.add_argument("--config", default=default_config())
    cleanup.add_argument("--dry-run", action="store_true")

    install = sub.add_parser("install")
    install.add_argument("--with-mcp", default="")
    install.add_argument("--without-mcp", default="")
    install.add_argument("--only-mcp", default="")
    install.add_argument("--config", default=default_config())
    install.add_argument("--manifest", default=default_manifest())
    install.add_argument("--secrets", default=default_secrets())
    install.add_argument("--bin", default=default_bin())
    install.add_argument("--jcodemunch-config", default=jcodemunch_config())
    install.add_argument("--browser", choices=("chromium", "firefox", "webkit"), default="chromium")
    install.add_argument("--no-deps", action="store_true")
    install.add_argument("--dry-run", action="store_true")
    install.add_argument("--non-interactive", action="store_true")
    install.add_argument("--hide-secrets", action="store_true")
    install.add_argument("--replace-secrets", action="store_true")

    args = parser.parse_args()
    if args.command == "list":
        return cmd_list(args)
    if args.command == "resolve":
        return cmd_resolve(args)
    if args.command == "cleanup":
        return cmd_cleanup(args)
    return cmd_install(args)


if __name__ == "__main__":
    raise SystemExit(main())
