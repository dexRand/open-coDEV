#!/usr/bin/env python3
"""Install and update MCP dependencies without sudo.

Everything lives under ~/.local/share/open-codev:
- official Node LTS (SHA256, with npm/npx);
- official stable kubectl (SHA256);
- Playwright browser (chromium/firefox/webkit).

It does not use the system package manager and never touches /usr.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path.home() / ".local" / "share" / "open-codev"
NODE_ROOT = ROOT / "node"
BIN_ROOT = ROOT / "bin"
LOCK = ROOT / "deps.lock.json"
MCP_CONFIG = Path.home() / ".config" / "opencode" / "mcp"
VERSIONS_ENV = MCP_CONFIG / "versions.env"
NODE_INDEX = "https://nodejs.org/dist/index.json"
KUBECTL_STABLE = "https://dl.k8s.io/release/stable.txt"
NPM_REGISTRY = "https://registry.npmjs.org"
USER_AGENT = "open-coDEV"


def info(message: str) -> None:
    print(message)


def warn(message: str) -> None:
    print(f"warning: {message}", file=sys.stderr)


def die(message: str) -> None:
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(2)


def fetch_text(url: str) -> str:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read().decode("utf-8")


def download(url: str, dest: Path) -> None:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=120) as response, open(
        dest, "wb"
    ) as handle:
        shutil.copyfileobj(response, handle)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_lock() -> dict:
    if not LOCK.exists():
        return {"version": 1}
    try:
        with open(LOCK, encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError) as error:
        warn(f"deps.lock.json non leggibile: {error}")
        return {"version": 1}
    return data if isinstance(data, dict) else {"version": 1}


def write_lock(data: dict) -> None:
    ROOT.mkdir(parents=True, exist_ok=True)
    data["version"] = 1
    data["updatedAt"] = int(time.time())
    tmp = LOCK.with_suffix(".tmp")
    try:
        with open(tmp, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2, ensure_ascii=False)
            handle.write("\n")
        os.replace(tmp, LOCK)
    finally:
        if tmp.exists():
            tmp.unlink()


def update_lock(section: str, data: dict) -> None:
    lock = read_lock()
    lock[section] = data
    write_lock(lock)


def write_versions_env(mcp_version: str) -> None:
    MCP_CONFIG.mkdir(parents=True, exist_ok=True)
    tmp = VERSIONS_ENV.with_suffix(".tmp")
    try:
        with open(tmp, "w", encoding="utf-8") as handle:
            handle.write(f"OPENCODE_PLAYWRIGHT_MCP_VERSION={mcp_version}\n")
        os.replace(tmp, VERSIONS_ENV)
    finally:
        if tmp.exists():
            tmp.unlink()


def node_arch() -> str:
    machine = platform.machine().lower()
    if machine in ("x86_64", "amd64"):
        return "x64"
    if machine in ("aarch64", "arm64"):
        return "arm64"
    die(f"architettura Node non supportata: {machine}")
    return "x64"


def k8s_arch() -> str:
    machine = platform.machine().lower()
    if machine in ("x86_64", "amd64"):
        return "amd64"
    if machine in ("aarch64", "arm64"):
        return "arm64"
    die(f"architettura kubectl non supportata: {machine}")
    return "amd64"


def npx_works(path: str) -> bool:
    env = os.environ.copy()
    env["PATH"] = str(Path(path).parent) + os.pathsep + env.get("PATH", "")
    try:
        result = subprocess.run(
            [path, "--version"],
            capture_output=True,
            text=True,
            check=False,
            timeout=15,
            env=env,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def local_node_bin() -> Path:
    return NODE_ROOT / "current" / "bin"


def local_npx() -> str:
    candidate = local_node_bin() / "npx"
    return str(candidate) if candidate.exists() else ""


def local_node_version() -> str:
    current = NODE_ROOT / "current"
    if current.is_symlink():
        return current.resolve().name
    if current.is_dir():
        return current.name
    return ""


def system_node_version() -> str:
    node = shutil.which("node")
    if not node:
        return ""
    try:
        result = subprocess.run(
            [node, "--version"],
            capture_output=True,
            text=True,
            check=False,
            timeout=15,
        )
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return result.stdout.strip()


def latest_node_lts() -> str:
    arch = node_arch()
    data = json.loads(fetch_text(NODE_INDEX))
    entry = next(
        (
            item
            for item in data
            if item.get("lts") and f"linux-{arch}" in item.get("files", [])
        ),
        None,
    )
    if not entry:
        die("no Node LTS release found for this architecture")
    return entry["version"]


def latest_npm(package: str) -> dict:
    encoded = urllib.parse.quote(package, safe="@")
    return json.loads(fetch_text(f"{NPM_REGISTRY}/{encoded}/latest"))


def latest_npm_version(package: str) -> str:
    return str(latest_npm(package).get("version", ""))


# Shared libraries the official Node build needs beyond glibc, by distro.
NODE_LIB_PACKAGES = {
    "libatomic.so.1": "Debian/Ubuntu/openSUSE: libatomic1, Fedora/Alpine: libatomic",
}


def node_problem(bin_dir: Path) -> str:
    """Why `node --version` fails in bin_dir, or "" when it runs."""
    try:
        result = subprocess.run(
            [str(bin_dir / "node"), "--version"],
            capture_output=True,
            text=True,
            check=False,
            timeout=15,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        return str(error)
    if result.returncode == 0:
        return ""
    lines = (result.stderr or result.stdout or "").strip().splitlines()
    return lines[0] if lines else f"exit code {result.returncode}"


def die_node_broken(version: str) -> None:
    problem = node_problem(local_node_bin())
    match = re.search(r"(lib[\w.+-]+\.so[.\d]*)", problem)
    hint = ""
    if match:
        library = match.group(1)
        package = NODE_LIB_PACKAGES.get(library, f"the package that provides {library}")
        hint = f"; install the system library ({package}), then retry"
    die(f"user-space Node {version} does not run: {problem or 'npx failed'}{hint}")


def ensure_node(dry_run: bool = False, force: bool = False) -> str:
    local = local_npx()
    if local and npx_works(local) and not force:
        if not dry_run:
            update_lock(
                "node",
                {
                    "source": "local",
                    "version": local_node_version(),
                    "path": str(local_node_bin().parent),
                },
            )
        return local

    system = shutil.which("npx")
    if system and npx_works(system) and not force:
        if not dry_run:
            update_lock(
                "node",
                {
                    "source": "system",
                    "version": system_node_version(),
                    "path": system,
                },
            )
        return system

    if dry_run:
        info(
            "    ~ would download Node LTS (npm/npx) to "
            "~/.local/share/open-codev/node"
        )
        return str(local_node_bin() / "npx")

    version = latest_node_lts()
    target = NODE_ROOT / version
    if target.is_dir() and local and not force:
        # Already installed but npx did not run above: a fresh download of
        # the same build would fail the same way (e.g. a missing system lib).
        die_node_broken(version)
    if target.is_dir() and local and force:
        current = local_node_version()
        if current == version:
            return local

    arch = node_arch()
    tarball = f"node-{version}-linux-{arch}.tar.xz"
    info(f"    Node {version} ({arch}): downloading…")
    NODE_ROOT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="open-codev-node-") as temp:
        temp_path = Path(temp)
        archive = temp_path / tarball
        base = f"https://nodejs.org/dist/{version}/"
        shasums = fetch_text(base + "SHASUMS256.txt")
        expected = ""
        for line in shasums.splitlines():
            parts = line.split()
            if len(parts) == 2 and parts[1] == tarball:
                expected = parts[0]
                break
        if not expected:
            die(f"Node checksum not found for {tarball}")
        download(base + tarball, archive)
        actual = sha256(archive)
        if actual != expected:
            die(f"invalid Node checksum: expected {expected}, got {actual}")
        with tarfile.open(archive, "r:xz") as tar:
            root = temp_path.resolve()
            for member in tar.getmembers():
                target_path = (temp_path / member.name).resolve()
                if not (target_path == root or root in target_path.parents):
                    die("unsafe Node archive")
            tar.extractall(temp_path)
        # The downloaded archive (node-vX-linux-ARCH.tar.xz) sits in the same
        # folder and also starts with "node-": only a directory will do.
        extracted = next(
            (
                path
                for path in temp_path.iterdir()
                if path.is_dir() and path.name.startswith("node-")
            ),
            None,
        )
        if not extracted:
            die("Node archive without a top-level directory")
        if target.is_dir() and not target.is_symlink():
            shutil.rmtree(target)
        elif target.exists() or target.is_symlink():
            # left by an older broken install (the archive moved as a file)
            target.unlink()
        shutil.move(str(extracted), str(target))

    current = NODE_ROOT / "current"
    if current.is_symlink() or current.exists():
        if current.is_dir() and not current.is_symlink():
            shutil.rmtree(current)
        else:
            current.unlink()
    os.symlink(version, current)
    npx = str(local_node_bin() / "npx")
    if not npx_works(npx):
        die_node_broken(version)
    update_lock(
        "node",
        {
            "source": "local",
            "version": version,
            "path": str(local_node_bin().parent),
            "sha256": actual,
        },
    )
    info(f"    Node installed: {target}")
    return npx


def kubectl_version(path: str) -> str:
    try:
        result = subprocess.run(
            [path, "version", "--client", "-o", "json"],
            capture_output=True,
            text=True,
            check=False,
            timeout=20,
        )
    except (OSError, subprocess.TimeoutExpired):
        return ""
    if result.returncode != 0:
        return ""
    try:
        data = json.loads(result.stdout)
    except ValueError:
        return ""
    return str((data.get("clientVersion") or {}).get("gitVersion", ""))


def latest_kubectl() -> str:
    return fetch_text(KUBECTL_STABLE).strip()


def ensure_kubectl(dry_run: bool = False, force: bool = False) -> str:
    system = shutil.which("kubectl")
    if system and not force:
        if not dry_run:
            update_lock(
                "kubectl",
                {
                    "source": "system",
                    "version": kubectl_version(system),
                    "path": system,
                },
            )
        return system
    local = BIN_ROOT / "kubectl"
    if local.exists() and not force:
        if not dry_run:
            update_lock(
                "kubectl",
                {
                    "source": "local",
                    "version": kubectl_version(str(local)),
                    "path": str(local),
                },
            )
        return str(local)

    if dry_run:
        info("    ~ would download stable kubectl to ~/.local/share/open-codev/bin")
        return str(local)

    arch = k8s_arch()
    version = latest_kubectl()
    if not version:
        die("stable kubectl version not found")
    if local.exists() and kubectl_version(str(local)) == version and force:
        return str(local)
    url = f"https://dl.k8s.io/release/{version}/bin/linux/{arch}/kubectl"

    info(f"    kubectl {version} ({arch}): downloading…")
    BIN_ROOT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="open-codev-kubectl-") as temp:
        temp_path = Path(temp)
        binary = temp_path / "kubectl"
        download(url, binary)
        expected = fetch_text(url + ".sha256").strip().split()[0]
        actual = sha256(binary)
        if actual != expected:
            die(f"invalid kubectl checksum: expected {expected}, got {actual}")
        os.chmod(binary, 0o755)
        shutil.move(str(binary), str(local))
    update_lock(
        "kubectl",
        {
            "source": "local",
            "version": version,
            "path": str(local),
            "sha256": actual,
        },
    )
    info(f"    kubectl installed: {local}")
    return str(local)


def playwright_cache() -> Path:
    configured = os.environ.get("PLAYWRIGHT_BROWSERS_PATH", "")
    return Path(configured) if configured else Path.home() / ".cache" / "ms-playwright"


def playwright_browser_available(browser: str) -> bool:
    cache = playwright_cache()
    if not cache.is_dir():
        return False
    prefixes = {
        "chromium": ("chromium-", "chromium_headless_shell-"),
        "firefox": ("firefox-",),
        "webkit": ("webkit-",),
    }.get(browser, (f"{browser}-",))
    return any(
        entry.is_dir() and entry.name.startswith(prefixes)
        for entry in cache.iterdir()
    )


def ensure_playwright_browser(
    browser: str, dry_run: bool = False, force: bool = False
) -> bool:
    lock = read_lock()
    installed = lock.get("playwright", {})
    if playwright_browser_available(browser) and not force:
        version = installed.get("mcpVersion")
        if version and not dry_run:
            write_versions_env(str(version))
        return True

    npx = ensure_node(dry_run)
    if dry_run:
        info(f"    ~ would install Playwright browser '{browser}'")
        return True

    package = latest_npm("@playwright/mcp")
    mcp_version = str(package.get("version", ""))
    if not mcp_version:
        die("@playwright/mcp version not found")
    if (
        playwright_browser_available(browser)
        and installed.get("mcpVersion") == mcp_version
    ):
        write_versions_env(mcp_version)
        info(f"    Playwright {browser} already up to date (@playwright/mcp {mcp_version})")
        return True
    playwright_version = str(
        (package.get("dependencies") or {}).get("playwright", "unknown")
    )
    info(f"    Playwright {browser}: downloading browser…")
    env = os.environ.copy()
    env["PATH"] = str(Path(npx).parent) + os.pathsep + env.get("PATH", "")
    result = subprocess.run(
        [
            npx,
            "-y",
            f"@playwright/mcp@{mcp_version}",
            "install-browser",
            browser,
        ],
        env=env,
        capture_output=True,
        text=True,
        check=False,
        timeout=900,
    )
    if result.returncode != 0:
        warn(f"Playwright browser installation failed: {result.stderr.strip()[:400]}")
        return False
    if not playwright_browser_available(browser):
        warn(f"Playwright browser '{browser}' not found after installation")
        return False
    write_versions_env(mcp_version)
    update_lock(
        "playwright",
        {
            "mcpVersion": mcp_version,
            "playwrightVersion": playwright_version,
            "browser": browser,
            "path": str(playwright_cache()),
        },
    )
    info(f"    Playwright browser installed: {browser} (@playwright/mcp {mcp_version})")
    return True


def ensure_for_ids(ids: list[str], browser: str, dry_run: bool = False) -> None:
    node_users = {"filesystem", "browser", "kubernetes"}
    if node_users.intersection(ids):
        ensure_node(dry_run)
    if "kubernetes" in ids:
        ensure_kubectl(dry_run)
    if "browser" in ids:
        ensure_playwright_browser(browser, dry_run)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("node", "kubectl"):
        cmd = sub.add_parser(name)
        cmd.add_argument("--dry-run", action="store_true")
    browser = sub.add_parser("browser")
    browser.add_argument(
        "--browser", choices=("chromium", "firefox", "webkit"), default="chromium"
    )
    browser.add_argument("--dry-run", action="store_true")
    for_cmd = sub.add_parser("for")
    for_cmd.add_argument("--ids", required=True)
    for_cmd.add_argument(
        "--browser", choices=("chromium", "firefox", "webkit"), default="chromium"
    )
    for_cmd.add_argument("--dry-run", action="store_true")

    args = parser.parse_args()
    if args.command == "node":
        ensure_node(args.dry_run)
    elif args.command == "kubectl":
        ensure_kubectl(args.dry_run)
    elif args.command == "browser":
        ensure_playwright_browser(args.browser, args.dry_run)
    else:
        ids = [item for item in args.ids.replace(",", " ").split() if item]
        ensure_for_ids(ids, args.browser, args.dry_run)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
