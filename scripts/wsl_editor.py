#!/usr/bin/env python3
"""VSCodium for Windows editing WSL folders through Open Remote - WSL.

Under WSLg a Linux editor with the custom title bar cannot maximize or
restore correctly (Electron frameless windows keep their shadow insets when
maximized, issue #16). A Windows editor has a real Windows window, so inside
WSL open-coDEV uses VSCodium for Windows and runs the extensions, terminal
and OpenCode in WSL through the jeanp413.open-remote-wsl extension.

  locate   print the Windows editor, its user folder and the matching server
  setup    install the editor (--install-editor), the WSL extension and the
           server for this distro; print KEY=VALUE lines for install.sh
  open     open a WSL folder (default: the current one) in the Windows editor;
           it starts the WSL server first (own session, login PATH)

The server is downloaded here, before the editor asks for it: on a first
connection the extension's own install script can fail ("Could not establish
connection to WSL distro") while the server is still starting.
"""

from __future__ import annotations

import argparse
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
import urllib.request
import uuid
from glob import glob
from pathlib import Path

EXTENSION = "jeanp413.open-remote-wsl"
WINGET_ID = "VSCodium.VSCodium"
SERVER_URL = (
    "https://github.com/VSCodium/vscodium/releases/download/"
    "{version}/vscodium-reh-linux-{arch}-{version}.tar.gz"
)
ARCHES = {
    "x86_64": "x64",
    "amd64": "x64",
    "aarch64": "arm64",
    "arm64": "arm64",
    "armv7l": "armhf",
    "armv8l": "armhf",
}
POWERSHELL_FALLBACK = "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"
CMD_FALLBACK = "/mnt/c/Windows/System32/cmd.exe"
WSL_INIT = "/init"
FOLDERS_QUERY = (
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8; "
    "[Environment]::GetFolderPath('LocalApplicationData'); "
    "[Environment]::GetFolderPath('ApplicationData'); "
    "[Environment]::GetFolderPath('ProgramFiles')"
)


EXIT_NO_INTEROP = 3


class SetupError(RuntimeError):
    pass


def home() -> Path:
    return Path(os.environ.get("HOME") or Path.home())


def config_path() -> Path:
    return home() / ".config" / "opencode" / "wsl-editor.json"


def server_root() -> Path:
    return home() / ".vscodium-server"


def interop_enabled() -> bool:
    override = os.environ.get("OPEN_CODEV_WSL_INTEROP")
    if override in ("0", "1"):
        return override == "1"
    return bool(glob("/proc/sys/fs/binfmt_misc/WSLInterop*"))


def windows_tool(name: str, fallback: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    return fallback if os.access(fallback, os.X_OK) else None


def windows_cwd() -> str | None:
    # Windows tools warn about a UNC working directory (\\wsl.localhost\...).
    return "/mnt/c" if os.path.isdir("/mnt/c") else None


def run_windows(args: list[str], timeout: int = 120) -> str:
    # Without the WSLInterop entry (a container with systemd can remove it) Linux
    # does not know how to start an .exe. That entry only calls /init: do the same.
    name = Path(args[0]).name
    if not interop_enabled() and os.access(WSL_INIT, os.X_OK):
        args = [WSL_INIT, *args]
    try:
        proc = subprocess.run(
            args, capture_output=True, cwd=windows_cwd(), check=False, timeout=timeout
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise SetupError(f"{name} failed: {error}") from error
    out = proc.stdout.decode("utf-8", "replace").replace("\r", "")
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", "replace").replace("\r", "").strip()
        raise SetupError(f"{name} failed: {err or out.strip()}")
    return out


def to_linux(path: str) -> Path:
    proc = subprocess.run(["wslpath", "-u", path], capture_output=True, text=True, check=False)
    if proc.returncode != 0 or not proc.stdout.strip():
        raise SetupError(f"wslpath could not convert {path}")
    return Path(proc.stdout.strip())


def to_windows(path: Path) -> str:
    proc = subprocess.run(["wslpath", "-w", str(path)], capture_output=True, text=True, check=False)
    if proc.returncode != 0 or not proc.stdout.strip():
        raise SetupError(f"wslpath could not convert {path}")
    return proc.stdout.strip()


def windows_folders() -> tuple[Path, Path, Path]:
    """%LOCALAPPDATA%, %APPDATA% and %ProgramFiles% as Linux paths."""
    exe = windows_tool("powershell.exe", POWERSHELL_FALLBACK)
    if not exe:
        raise SetupError("powershell.exe not reachable: is WSL interop enabled?")
    out = run_windows([exe, "-NoProfile", "-NonInteractive", "-Command", FOLDERS_QUERY], 60)
    lines = [line.strip() for line in out.splitlines() if line.strip()]
    if len(lines) < 3:
        raise SetupError("could not read the Windows user folders")
    local, roaming, program_files = (to_linux(item) for item in lines[-3:])
    return local, roaming, program_files


def find_editor() -> dict | None:
    local, roaming, program_files = windows_folders()
    for exe in (
        local / "Programs" / "VSCodium" / "VSCodium.exe",
        program_files / "VSCodium" / "VSCodium.exe",
    ):
        if exe.is_file():
            return {"exe": str(exe), "user_dir": str(roaming / "VSCodium" / "User")}
    return None


def read_config() -> dict | None:
    try:
        data = json.loads(config_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if isinstance(data, dict) and Path(str(data.get("exe", ""))).is_file():
        return data
    return None


def write_config(data: dict) -> None:
    path = config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def locate(refresh: bool = False) -> dict | None:
    found = None if refresh else read_config()
    return found or find_editor()


def product(exe: Path) -> tuple[str, str]:
    path = exe.parent / "resources" / "app" / "product.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise SetupError(f"cannot read {path}: {error}") from error
    commit, version = data.get("commit"), data.get("version")
    if not isinstance(commit, str) or not isinstance(version, str) or not commit:
        raise SetupError(f"{path} has no commit/version")
    return commit, version


def server_cli(commit: str) -> Path:
    return server_root() / "bin" / commit / "bin" / "codium-server"


def server_url(version: str) -> str:
    arch = ARCHES.get(platform.machine().lower())
    if not arch:
        raise SetupError(f"no VSCodium server for this CPU ({platform.machine()})")
    template = os.environ.get("OPEN_CODEV_VSCODIUM_SERVER_URL") or SERVER_URL
    return template.format(version=version, arch=arch)


def extract_server(archive: Path, dest: Path) -> None:
    with tarfile.open(archive) as tar:
        members = []
        for member in tar.getmembers():
            # Like tar --strip-components 1: the archive holds "./bin/...".
            parts = [part for part in member.name.split("/")[1:] if part]
            if not parts or ".." in parts:
                continue  # the top folder itself, or anything odd
            member.name = "/".join(parts)
            members.append(member)
        if hasattr(tarfile, "data_filter"):
            tar.extractall(dest, members=members, filter="data")
        else:  # Python < 3.10.12 / 3.11.4
            tar.extractall(dest, members=members)  # members checked above


def ensure_server(exe: Path, dry_run: bool = False) -> Path:
    commit, version = product(exe)
    cli = server_cli(commit)
    if cli.is_file():
        return cli
    url = server_url(version)
    if dry_run:
        print(f"    ~ would download the VSCodium server {version} for WSL", file=sys.stderr)
        return cli
    final = cli.parent.parent
    final.parent.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix=f".{commit}.", dir=final.parent))
    try:
        archive = stage / "server.tar.gz"
        print(f"    downloading the VSCodium server {version} for WSL", file=sys.stderr)
        with urllib.request.urlopen(url, timeout=60) as response, archive.open("wb") as out:
            shutil.copyfileobj(response, out)
        tree = stage / "server"
        tree.mkdir()
        extract_server(archive, tree)
        if not (tree / "bin" / "codium-server").is_file():
            raise SetupError(f"{url} does not contain bin/codium-server")
        if final.is_dir() and not any(final.iterdir()):
            final.rmdir()  # an empty folder left by an interrupted setup
        if final.exists():
            if cli.is_file():
                return cli  # the extension installed it meanwhile
            raise SetupError(f"{final} exists but has no server; remove it and retry")
        tree.rename(final)
    except (OSError, tarfile.TarError) as error:
        raise SetupError(f"could not install the VSCodium server: {error}") from error
    finally:
        shutil.rmtree(stage, ignore_errors=True)
    return cli


def windows_cli(exe: Path, args: list[str]) -> str:
    cmd = windows_tool("cmd.exe", CMD_FALLBACK)
    if not cmd:
        raise SetupError("cmd.exe not reachable: is WSL interop enabled?")
    script = to_windows(exe.parent / "bin" / "codium.cmd")
    return run_windows([cmd, "/d", "/c", script, *args], 300)


def ensure_extension(exe: Path, dry_run: bool = False) -> None:
    installed = windows_cli(exe, ["--list-extensions"]).lower().split()
    if EXTENSION in installed:
        return
    if dry_run:
        print(f"    ~ would install {EXTENSION} in VSCodium for Windows", file=sys.stderr)
        return
    windows_cli(exe, ["--install-extension", EXTENSION])
    print(f"    installed {EXTENSION} in VSCodium for Windows", file=sys.stderr)


def install_editor() -> None:
    winget = windows_tool("winget.exe", "")
    if not winget:
        raise SetupError(
            "winget.exe not found: install VSCodium for Windows from https://vscodium.com "
            "(user installer) and run the installer again"
        )
    print("    installing VSCodium for Windows with winget (per user, no admin)", file=sys.stderr)
    run_windows(
        [
            winget, "install", "-e", "--id", WINGET_ID, "--scope", "user", "--silent",
            "--accept-package-agreements", "--accept-source-agreements",
            "--disable-interactivity",
        ],
        900,
    )


def setup(install: bool, dry_run: bool) -> dict:
    if not interop_enabled():
        raise SetupError(
            "WSL interop is off, so Windows programs cannot start from WSL; "
            "see docs/TROUBLESHOOTING.md (WSL interop)"
        )
    found = find_editor()
    if not found:
        if not install:
            raise SetupError("VSCodium for Windows is not installed")
        if dry_run:
            print("    ~ would install VSCodium for Windows with winget", file=sys.stderr)
            return {}
        install_editor()
        found = find_editor()
        if not found:
            raise SetupError("winget finished but VSCodium.exe was not found")
    exe = Path(found["exe"])
    ensure_extension(exe, dry_run)
    cli = ensure_server(exe, dry_run)
    if not dry_run:
        write_config(found)
    return {
        "EXE": found["exe"],
        "USER_DIR": found["user_dir"],
        "SERVER_CLI": str(cli),
        "EXTENSIONS_DIR": str(server_root() / "extensions"),
    }


# Same flags as the server start in Open Remote - WSL's install script.
SERVER_FLAGS = [
    "--start-server", "--host=127.0.0.1", "--port=0",
    "--telemetry-level", "off", "--use-host-proxy", "--disable-websocket-compression",
    "--without-browser-env-var", "--enable-remote-auto-shutdown",
    "--accept-server-license-terms",
]
LISTENING = "Extension host agent listening on "
SERVER_START_TIMEOUT = 60


def server_files(commit: str) -> tuple[Path, Path, Path]:
    root = server_root()
    return (root / f".{commit}.pid", root / f".{commit}.token", root / f".{commit}.log")


def process_alive(pid: int, cli: Path) -> bool:
    try:
        cmdline = Path(f"/proc/{pid}/cmdline").read_bytes()
    except OSError:
        return False
    return str(cli).encode() in cmdline


def running_server(commit: str, cli: Path) -> int | None:
    pid_file, _, _ = server_files(commit)
    try:
        pid = int(pid_file.read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        return None
    return pid if process_alive(pid, cli) else None


def start_server(exe: Path) -> int | None:
    """Start the WSL server for the editor's commit unless it runs already.

    The extension starts the server itself, but in the session of the window
    that connects first: closing that window kills the server for every other
    window, and on a restart the extension gives up after 2.5 s if the server
    is slower. Started here it has its own session and the login PATH; the
    extension finds the pid/token/log files it uses and connects to it.
    Returns the pid when this call started it.
    """
    commit, _ = product(exe)
    cli = server_cli(commit)
    if not cli.is_file() or running_server(commit, cli):
        return None
    pid_file, token_file, log_file = server_files(commit)
    token_file.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(token_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(f"{uuid.uuid4()}\n")
    with log_file.open("w", encoding="utf-8") as log:
        proc = subprocess.Popen(
            [str(cli), *SERVER_FLAGS[:3], "--connection-token-file", str(token_file), *SERVER_FLAGS[3:]],
            cwd=home(),
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
    pid_file.write_text(f"{proc.pid}\n", encoding="utf-8")
    deadline = time.monotonic() + SERVER_START_TIMEOUT
    while time.monotonic() < deadline and proc.poll() is None:
        if LISTENING in log_file.read_text(encoding="utf-8", errors="replace"):
            return proc.pid
        time.sleep(0.25)
    print("warning: the WSL server did not start; the editor will start its own", file=sys.stderr)
    return None


def keep_alive(pid: int) -> None:
    """Hold this WSL session while the server runs.

    WSL stops an idle distro once no wsl.exe session is left, and the
    extension only keeps one when it started the server itself.
    """
    while Path(f"/proc/{pid}").exists():
        time.sleep(30)


def tell_on_windows(message: str) -> None:
    """The shortcut runs in a minimized window that closes: show the error on the desktop."""
    script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        f"[void][Windows.Forms.MessageBox]::Show({ps_text(message)}, 'open-coDEV')"
    )
    powershell = windows_tool("powershell.exe", POWERSHELL_FALLBACK)
    if powershell:
        run_windows([powershell, "-NoProfile", "-NonInteractive", "-Command", script], 600)


def open_folder(folder: Path, print_only: bool, keep: bool = False) -> int:
    found = locate()
    if not found:
        raise SetupError("VSCodium for Windows not found; run ./install.sh again")
    exe = Path(found["exe"])
    started = None
    try:
        ensure_server(exe)
        if not print_only:
            started = start_server(exe)
    except (SetupError, OSError) as error:
        # The extension can still download and start it.
        print(f"warning: {error}", file=sys.stderr)
    distro = os.environ.get("WSL_DISTRO_NAME") or "Ubuntu"
    command = [str(exe), "--remote", f"wsl+{distro}", str(folder)]
    if print_only:
        print(json.dumps(command))
        return 0
    # Windows starts the editor itself: a Windows program started straight from
    # WSL is closed when the launcher's short WSL session ends during startup.
    powershell = windows_tool("powershell.exe", POWERSHELL_FALLBACK)
    if not powershell:
        raise SetupError("powershell.exe not reachable: is WSL interop enabled?")
    script = "Start-Process -FilePath {} -ArgumentList {}".format(
        ps_quote(to_windows(exe)), ",".join(ps_quote(item) for item in command[1:])
    )
    run_windows([powershell, "-NoProfile", "-NonInteractive", "-Command", script], 60)
    if keep and started:
        keep_alive(started)
    return 0


def ps_text(value: str) -> str:
    """A PowerShell single-quoted string. Curly quotes close it too: double them."""
    return "'" + re.sub("(['\u2018\u2019\u201a\u201b])", r"\1\1", value) + "'"


def ps_quote(value: str) -> str:
    """The same for an argument list, which needs quotes around spaces."""
    return ps_text(f'"{value}"' if " " in value else value)


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    sub = parser.add_subparsers(dest="command", required=True)
    loc = sub.add_parser("locate", help="print the Windows editor as JSON")
    loc.add_argument("--refresh", action="store_true", help="ignore the saved location")
    loc.add_argument("--env", action="store_true", help="print KEY=VALUE lines like setup")
    st = sub.add_parser("setup", help="install the editor pieces, print KEY=VALUE lines")
    st.add_argument("--install-editor", action="store_true", help="install VSCodium with winget")
    st.add_argument("--dry-run", action="store_true")
    op = sub.add_parser("open", help="open a WSL folder in the Windows editor")
    op.add_argument("folder", nargs="?", help="folder (default: the current one)")
    op.add_argument("--print", action="store_true", help="print the command instead")
    op.add_argument(
        "--keep",
        action="store_true",
        help="stay running while a server started here runs (the Windows shortcut)",
    )
    args = parser.parse_args()

    try:
        if args.command == "locate":
            if not interop_enabled():
                print("WSL interop is off", file=sys.stderr)
                return EXIT_NO_INTEROP
            found = locate(args.refresh)
            if not found:
                print("VSCodium for Windows not found", file=sys.stderr)
                return 1
            commit, version = product(Path(found["exe"]))
            cli = server_cli(commit)
            if args.env:
                print(f"EXE={found['exe']}\nUSER_DIR={found['user_dir']}\nSERVER_CLI={cli}")
                print(f"EXTENSIONS_DIR={server_root() / 'extensions'}")
                return 0
            found.update(commit=commit, version=version, server_cli=str(cli), server=cli.is_file())
            print(json.dumps(found))
            return 0
        if args.command == "setup":
            for key, value in setup(args.install_editor, args.dry_run).items():
                print(f"{key}={value}")
            return 0
        folder = Path(args.folder).expanduser() if args.folder else Path.cwd()
        return open_folder(folder.resolve(), args.print, args.keep)
    except SetupError as error:
        print(f"error: {error}", file=sys.stderr)
        if args.command == "open" and args.keep:
            try:
                tell_on_windows(f"VSCodium could not be opened.\n\n{error}")
            except SetupError:
                pass
        return 1


if __name__ == "__main__":
    sys.exit(main())
