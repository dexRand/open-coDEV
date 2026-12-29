#!/usr/bin/env bash
# open-coDEV — reproducible Code - OSS bootstrap for Linux.
#
#   ./install.sh                          # base + C + Python + default skills
#   ./install.sh --only-lang python       # Python only
#   ./install.sh --with-lang java         # default + Java
#   ./install.sh --with-lang rust,go,bash,markdown
#   ./install.sh --without-lang c         # Python only
#   ./install.sh --without-skill caveman  # default skills minus caveman
#   ./install.sh --list-langs --list-skills
#   ./install.sh --mcp-only --with-mcp context7
#   ./install.sh --uninstall [--remove-extensions] [--purge]
#   EDITOR_CLI=code ./install.sh          # default: first Linux code-oss/codium/code
#
# MCPs: off by default; use --list-mcp / --with-mcp / --only-mcp.
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EDITOR_CLI="${EDITOR_CLI:-}"
EDITOR_CHOICE="$EDITOR_CLI"   # what the user asked for, before auto-detection
INSTALL_ARGS=("$@")

# ---------- arguments ----------
LANGS_WITH=""
LANGS_WITHOUT=""
LANGS_ONLY=""
SKILLS_WITH=""
SKILLS_WITHOUT=""
SKILLS_ONLY=""
MCP_WITH=""
MCP_WITHOUT=""
MCP_ONLY=""
MCP_BROWSER="chromium"
NO_DEPS=0
HIDE_SECRETS=0
REPLACE_SECRETS=0
SHELL_MODE="auto"
DO_EXTENSIONS=1
DO_SKILLS=1
DO_SHELL=1
DRY_RUN=0
NON_INTERACTIVE=0
LIST_LANGS=0
LIST_SKILLS=0
LIST_MCP=0
UNINSTALL=0
PURGE=0
REMOVE_EXTENSIONS=0
WITH_WSL_LAUNCHER=0
WSL_DISTRO=""
WSL_EDITOR=""
WITH_SYSTEM_DEPS=0
MCP_ONLY_MODE=0

usage() {
  cat <<'EOF'
Usage: ./install.sh [options]

Languages:
  --with-lang <lista|all>      Add packs to the default (c,python)
  --without-lang <lista>       Exclude packs from the default
  --only-lang <lista>          Install only the listed packs
  --list-langs                 Show available language packs

Skills:
  --with-skill <lista|all>     Add skills to the default set
  --without-skill <lista>      Exclude skills from the default set
  --only-skill <lista>         Install only the listed skills
  --list-skills                Show the skill catalog
  --skip-skills                Do not install skills

MCP:
  --with-mcp <lista|all>       Add MCPs to the managed set
  --without-mcp <lista>        Remove managed MCPs
  --only-mcp <lista>           Install exactly the listed MCPs
  --mcp-only                   Only apply MCP changes (skip everything else)
  --list-mcp                   Show the MCP catalog and prerequisites
  --browser <tipo>             Browser for the browser MCP: chromium, firefox, webkit
  --no-deps                    Do not install Node/kubectl/Playwright browser
  --hide-secrets               Hide MCP token input (default: visible)
  --replace-secrets            Prompt again even if a token is already saved

Shell / secrets:
  --shell <auto|all|bash|zsh|fish|none>
                               Where to install the secrets.env loader
  --skip-shell                 Do not touch shell files

WSL:
  --with-wsl-launcher         Generate a Windows .cmd launcher; inside WSL also
                              install it with Desktop/Start Menu shortcuts
  --wsl-distro <name>         WSL distro name (default: $WSL_DISTRO_NAME or Ubuntu)
  --wsl-editor <windows|linux>
                              Inside WSL: VSCodium for Windows + Open Remote - WSL
                              (default), or a Linux editor shown through WSLg

System packages:
  --with-system-deps          Offer to install gcc/clang/gdb/make/uv and the tools
                               of the selected packs with sudo

Other:
  --skip-extensions            Skip marketplace and local extensions
  --dry-run                    Show what it would do without writing
  --non-interactive            Do not prompt for MCP tokens; skip missing items

Uninstall:
  --uninstall                  Remove open-coDEV integration; keep secrets/settings
  --remove-extensions          With --uninstall: also remove marketplace extensions
  --purge                      With --uninstall: also remove secrets.env, deps, import list

  -h, --help                   This help

Default: no MCP active. Use --list-mcp for the catalog.
After install: ocmcp, ocdeps, ocsecrets, ocdoctor, ocsmoke, ocupdate.
EOF
}

info() { printf '%s\n' "$*"; }
step() { printf '==> %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 2; }

require_arg() {
  local flag="$1" count="$2"
  ((count >= 2)) || die "missing value for $flag"
}

while (($#)); do
  case "$1" in
    --with-lang) require_arg "$1" "$#"; LANGS_WITH="$2"; shift 2 ;;
    --without-lang) require_arg "$1" "$#"; LANGS_WITHOUT="$2"; shift 2 ;;
    --only-lang) require_arg "$1" "$#"; LANGS_ONLY="$2"; shift 2 ;;
    --with-skill) require_arg "$1" "$#"; SKILLS_WITH="$2"; shift 2 ;;
    --without-skill) require_arg "$1" "$#"; SKILLS_WITHOUT="$2"; shift 2 ;;
    --only-skill) require_arg "$1" "$#"; SKILLS_ONLY="$2"; shift 2 ;;
    --with-mcp) require_arg "$1" "$#"; MCP_WITH="$2"; shift 2 ;;
    --without-mcp) require_arg "$1" "$#"; MCP_WITHOUT="$2"; shift 2 ;;
    --only-mcp) require_arg "$1" "$#"; MCP_ONLY="$2"; shift 2 ;;
    --browser) require_arg "$1" "$#"; MCP_BROWSER="$2"; shift 2 ;;
    --no-deps) NO_DEPS=1; shift ;;
    --hide-secrets) HIDE_SECRETS=1; shift ;;
    --replace-secrets) REPLACE_SECRETS=1; shift ;;
    --shell) require_arg "$1" "$#"; SHELL_MODE="$2"; shift 2 ;;
    --skip-extensions) DO_EXTENSIONS=0; shift ;;
    --skip-skills) DO_SKILLS=0; shift ;;
    --skip-shell) DO_SHELL=0; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --non-interactive) NON_INTERACTIVE=1; shift ;;
    --list-langs) LIST_LANGS=1; shift ;;
    --list-skills) LIST_SKILLS=1; shift ;;
    --list-mcp) LIST_MCP=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --remove-extensions) REMOVE_EXTENSIONS=1; shift ;;
    --purge) PURGE=1; shift ;;
    --with-wsl-launcher) WITH_WSL_LAUNCHER=1; shift ;;
    --wsl-distro) require_arg "$1" "$#"; WSL_DISTRO="$2"; shift 2 ;;
    --wsl-editor) require_arg "$1" "$#"; WSL_EDITOR="$2"; shift 2 ;;
    --with-system-deps) WITH_SYSTEM_DEPS=1; shift ;;
    --mcp-only) MCP_ONLY_MODE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --*) die "unknown option: $1" ;;
    *) die "unexpected argument: $1" ;;
  esac
done

case "$SHELL_MODE" in
  auto|all|bash|zsh|fish|none) ;;
  *) die "--shell must be auto|all|bash|zsh|fish|none" ;;
esac
case "$MCP_BROWSER" in
  chromium|firefox|webkit) ;;
  *) die "--browser must be chromium|firefox|webkit" ;;
esac
case "$WSL_EDITOR" in
  ""|windows|linux) ;;
  *) die "--wsl-editor must be windows|linux" ;;
esac
if ((UNINSTALL)); then
  if [[ -n "$LANGS_WITH$LANGS_WITHOUT$LANGS_ONLY$SKILLS_WITH$SKILLS_WITHOUT$SKILLS_ONLY$MCP_WITH$MCP_WITHOUT$MCP_ONLY" ]]; then
    die "--uninstall cannot be combined with language, skill, or MCP selections"
  fi
  if ((REPLACE_SECRETS || HIDE_SECRETS || NO_DEPS || WITH_SYSTEM_DEPS || MCP_ONLY_MODE)); then
    die "--uninstall cannot be combined with install-only flags"
  fi
else
  if ((PURGE || REMOVE_EXTENSIONS)); then
    die "--purge and --remove-extensions require --uninstall"
  fi
fi
if [[ -n "$WSL_DISTRO" ]] && ((WITH_WSL_LAUNCHER == 0)); then
  die "--wsl-distro requires --with-wsl-launcher"
fi
if ((WITH_WSL_LAUNCHER)); then
  if [[ -z "$WSL_DISTRO" ]]; then
    if [[ -n "${WSL_DISTRO_NAME:-}" ]]; then
      WSL_DISTRO="$WSL_DISTRO_NAME"
    else
      WSL_DISTRO="Ubuntu"
      warn "not running inside WSL; assuming distro 'Ubuntu' (use --wsl-distro NAME)"
    fi
  fi
fi

if [[ -n "$LANGS_ONLY" && ( -n "$LANGS_WITH" || -n "$LANGS_WITHOUT" ) ]]; then
  die "--only-lang cannot be combined with --with-lang/--without-lang"
fi
if [[ -n "$SKILLS_ONLY" && ( -n "$SKILLS_WITH" || -n "$SKILLS_WITHOUT" ) ]]; then
  die "--only-skill cannot be combined with --with-skill/--without-skill"
fi
if [[ -n "$MCP_ONLY" && ( -n "$MCP_WITH" || -n "$MCP_WITHOUT" ) ]]; then
  die "--only-mcp cannot be combined with --with-mcp/--without-mcp"
fi

command -v python3 >/dev/null 2>&1 || die "python3 is required"
python3 -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)' \
  || die "python3 >= 3.10 is required"

# ---------- WSL + editor detection ----------
# OPEN_CODEV_WSL=0|1 overrides the detection (used by the tests).
is_wsl() {
  case "${OPEN_CODEV_WSL:-}" in
    1) return 0 ;;
    0) return 1 ;;
  esac
  [[ -n "${WSL_DISTRO_NAME:-}" ]] && return 0
  grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null
}

# Inside WSL, Windows PATH entries expose the Windows VS Code as `code` under
# /mnt/<drive>/. It cannot read the Linux settings/extensions written here.
windows_shim() {
  local path
  path="$(command -v "$1" 2>/dev/null)" || return 1
  is_wsl && [[ "$path" == /mnt/* ]]
}

IN_WSL=0
is_wsl && IN_WSL=1
# The Linux code/codium CLI asks "[y/N]" inside WSL unless this is set; the
# installer must not block on it.
((IN_WSL)) && export DONT_PROMPT_WSL_INSTALL=1

# Inside WSL the editor is VSCodium for Windows with Open Remote - WSL: a Linux
# editor shown through WSLg cannot maximize/restore its custom title bar
# (issue #16). --wsl-editor linux or an explicit EDITOR_CLI keeps the Linux one.
WSL_EDITOR_MODE=""
if ((IN_WSL)); then
  if [[ "$WSL_EDITOR" == windows && -n "$EDITOR_CLI" ]]; then
    die "EDITOR_CLI cannot be combined with --wsl-editor windows"
  elif [[ -n "$WSL_EDITOR" ]]; then
    WSL_EDITOR_MODE="$WSL_EDITOR"
  elif [[ -n "$EDITOR_CLI" ]]; then
    WSL_EDITOR_MODE="linux"
  else
    WSL_EDITOR_MODE="windows"
  fi
elif [[ -n "$WSL_EDITOR" ]]; then
  die "--wsl-editor works only inside WSL"
fi
WSL_EDITOR_HELPER="$SCRIPT_DIR/scripts/wsl_editor.py"
WIN_EDITOR_EXE=""
if [[ "$WSL_EDITOR_MODE" == windows ]]; then
  # Filled in by use_windows_editor once the Windows editor is set up.
  EDITOR_CLI="codium-server"
elif [[ -z "$EDITOR_CLI" ]]; then
  EDITOR_CLI="code-oss"
  for candidate in code-oss codium code; do
    if command -v "$candidate" >/dev/null 2>&1 && ! windows_shim "$candidate"; then
      EDITOR_CLI="$candidate"
      break
    fi
  done
fi
EDITOR_IS_SHIM=0
windows_shim "$EDITOR_CLI" && EDITOR_IS_SHIM=1

editor_hint() {
  if [[ "$WSL_EDITOR_MODE" == windows ]]; then
    printf '%s' "Run ./install.sh again to set up VSCodium for Windows, or use --wsl-editor linux"
  elif ((IN_WSL)); then
    printf '%s' "Inside WSL open-coDEV needs a Linux editor run through WSLg; install VSCodium in WSL (docs/INSTALL.md, section WSL) or use --skip-extensions"
  else
    printf '%s' "Use EDITOR_CLI=<command> ./install.sh or --skip-extensions"
  fi
}

# ---------- editor paths ----------
CLI_NAME="$(basename "$EDITOR_CLI")"
case "$CLI_NAME" in
  code)
    USER_DIR="$HOME/.config/Code/User"
    EXTENSIONS_DIR="$HOME/.vscode/extensions"
    ;;
  code-insiders)
    USER_DIR="$HOME/.config/Code - Insiders/User"
    EXTENSIONS_DIR="$HOME/.vscode-insiders/extensions"
    ;;
  codium)
    USER_DIR="$HOME/.config/VSCodium/User"
    EXTENSIONS_DIR="$HOME/.vscode-oss/extensions"
    ;;
  *)
    USER_DIR="$HOME/.config/Code - OSS/User"
    EXTENSIONS_DIR="$HOME/.vscode-oss/extensions"
    ;;
esac

if [[ "$WSL_EDITOR_MODE" == windows ]]; then
  # Defaults until use_windows_editor reads the real ones.
  USER_DIR="%APPDATA%/VSCodium/User"
  EXTENSIONS_DIR="$HOME/.vscodium-server/extensions"
fi

# Reads the KEY=VALUE lines of scripts/wsl_editor.py (locate --env, setup).
use_windows_editor() {
  local key value
  while IFS='=' read -r key value; do
    case "$key" in
      EXE) WIN_EDITOR_EXE="$value" ;;
      USER_DIR) USER_DIR="$value" ;;
      SERVER_CLI) EDITOR_CLI="$value" ;;
      EXTENSIONS_DIR) EXTENSIONS_DIR="$value" ;;
    esac
  done <<<"$1"
}

# systemd-binfmt can drop the WSLInterop handler, so Windows programs no longer
# start from WSL (microsoft/WSL#8843). Offer the documented fix, with sudo.
WSL_INTEROP_CONF="/etc/binfmt.d/WSLInterop.conf"
WSL_INTEROP_LINE=":WSLInterop:M::MZ::/init:PF"
wsl_interop_ok() {
  case "${OPEN_CODEV_WSL_INTEROP:-}" in
    1) return 0 ;;
    0) return 1 ;;
  esac
  compgen -G "/proc/sys/fs/binfmt_misc/WSLInterop*" >/dev/null
}
offer_wsl_interop_fix() {
  wsl_interop_ok && return 0
  warn "WSL interop is off: Windows programs cannot start from WSL"
  if [[ ! -d /run/systemd/system ]]; then
    info "    Run 'wsl --shutdown' from Windows and open WSL again (docs/TROUBLESHOOTING.md)."
    return 1
  fi
  info "    Fix: write $WSL_INTEROP_CONF ($WSL_INTEROP_LINE) and restart systemd-binfmt"
  if ((DRY_RUN)); then
    info "    ~ would offer to apply it with sudo"
    return 1
  fi
  if ((NON_INTERACTIVE)) || [[ ! -t 0 ]]; then
    info "    Apply it with: echo '$WSL_INTEROP_LINE' | sudo tee $WSL_INTEROP_CONF && sudo systemctl restart systemd-binfmt"
    return 1
  fi
  local answer=""
  read -r -p "Apply it now with sudo? [y/N] " answer || true
  [[ "$answer" =~ ^[Yy]$ ]] || return 1
  printf '%s\n' "$WSL_INTEROP_LINE" | sudo tee "$WSL_INTEROP_CONF" >/dev/null || return 1
  sudo systemctl restart systemd-binfmt || return 1
  wsl_interop_ok
}

OPENCODE_DIR="$HOME/.config/opencode"
OPENCODE_CFG="$OPENCODE_DIR/opencode.jsonc"

run_mcp_install() {
  local -a args=(
    --config "$OPENCODE_CFG"
    --manifest "$OPENCODE_DIR/mcp-managed.json"
    --secrets "$OPENCODE_DIR/secrets.env"
    --bin "$OPENCODE_DIR/mcp"
  )
  ((DRY_RUN)) && args+=(--dry-run)
  ((NON_INTERACTIVE)) && args+=(--non-interactive)
  ((NO_DEPS)) && args+=(--no-deps)
  ((HIDE_SECRETS)) && args+=(--hide-secrets)
  ((REPLACE_SECRETS)) && args+=(--replace-secrets)
  args+=(--browser "$MCP_BROWSER")
  [[ -n "$MCP_WITH" ]] && args+=(--with-mcp "$MCP_WITH")
  [[ -n "$MCP_WITHOUT" ]] && args+=(--without-mcp "$MCP_WITHOUT")
  [[ -n "$MCP_ONLY" ]] && args+=(--only-mcp "$MCP_ONLY")
  python3 "$SCRIPT_DIR/scripts/install_mcp.py" install "${args[@]}"
}

extensions_from_file() {
  local file="$1"
  local line ext
  while IFS= read -r line || [[ -n "$line" ]]; do
    ext="${line%%#*}"
    ext="$(printf '%s' "$ext" | xargs)"
    [[ -n "$ext" ]] && printf '%s\n' "$ext"
  done < "$file"
}

uninstall_remove_file() {
  local path="$1"
  if ((DRY_RUN)); then
    info "    ~ would remove $path"
    return
  fi
  if [[ -e "$path" ]]; then
    rm -f "$path"
    info "    removed: $path"
  fi
}

uninstall_remove_tree() {
  local path="$1"
  if ((DRY_RUN)); then
    info "    ~ would remove $path"
    return
  fi
  if [[ -e "$path" ]]; then
    rm -rf "$path"
    info "    removed: $path"
  fi
}

uninstall_managed_block() {
  local file="$1"
  [[ -f "$file" ]] || return 0
  python3 - "$file" <<'PY'
import os, re, shutil, sys, time

path = sys.argv[1]
with open(path, encoding="utf-8") as handle:
    text = handle.read()
cleaned = re.sub(
    r"\n?# >>> open-coDEV >>>.*?# <<< open-coDEV <<<\n?",
    "\n",
    text,
    flags=re.S,
)
if cleaned == text:
    raise SystemExit(0)
shutil.copy2(path, path + ".bak." + str(int(time.time())))
real_path = os.path.realpath(path)
tmp = real_path + ".tmp"
try:
    with open(tmp, "w", encoding="utf-8") as handle:
        handle.write(cleaned.rstrip() + "\n")
    os.replace(tmp, real_path)
finally:
    if os.path.exists(tmp):
        os.remove(tmp)
print(f"    removed block: {path}")
PY
}

uninstall_extension() {
  local ext="$1"
  if ((DRY_RUN)); then
    info "    ~ would remove extension: $ext"
    return
  fi
  if ((EDITOR_IS_SHIM == 0)) && command -v "$EDITOR_CLI" >/dev/null 2>&1; then
    if grep -qix "$ext" < <("$EDITOR_CLI" --list-extensions 2>/dev/null); then
      "$EDITOR_CLI" --uninstall-extension "$ext" >/dev/null 2>&1 || warn "could not remove $ext"
      info "    removed extension: $ext"
    fi
    return
  fi
  local dir removed=0
  for dir in "$EXTENSIONS_DIR/$ext"-*; do
    [[ -e "$dir" ]] || continue
    rm -rf "$dir"
    removed=1
  done
  ((removed)) && info "    removed extension dir: $ext"
  return 0
}

uninstall_open_codev() {
  step "open-coDEV uninstall"
  ((DRY_RUN)) && info "    mode: dry-run (no writes)"

  local removed_extensions=()
  local plugin_failed=0
  local ext
  for ext in local.opencode-chat local.opencode-add-to-chat local.opencode-python-debug \
    local.open-codev-shop; do
    uninstall_extension "$ext"
    removed_extensions+=("$ext")
  done
  if ((REMOVE_EXTENSIONS)); then
    while IFS= read -r ext; do
      [[ -n "$ext" ]] || continue
      uninstall_extension "$ext"
      removed_extensions+=("$ext")
    done < <({
      extensions_from_file "$SCRIPT_DIR/extensions.txt"
      python3 "$SCRIPT_DIR/scripts/lang.py" extensions --only-lang all
    } | awk 'NF && !seen[$0]++')
  fi

  if ((DRY_RUN)); then
    info "    ~ would remove the open-coDEV block from ~/.bashrc and ~/.zshrc"
    info "    ~ would remove ~/.config/fish/conf.d/open-coDEV.fish"
  else
    uninstall_managed_block "$HOME/.bashrc"
    uninstall_managed_block "$HOME/.zshrc"
    uninstall_remove_file "$HOME/.config/fish/conf.d/open-coDEV.fish"
  fi

  if ((DRY_RUN)); then
    info "    ~ would remove managed MCPs and default guardrails from $OPENCODE_CFG"
    python3 - "$OPENCODE_DIR/skills.lock.json" <<'PY'
import json, sys

try:
    data = json.load(open(sys.argv[1], encoding="utf-8"))
except Exception:
    raise SystemExit(0)
plugins = data.get("plugins") if isinstance(data, dict) else None
if not isinstance(plugins, dict):
    raise SystemExit(0)
for plugin_id in plugins:
    if isinstance(plugin_id, str) and plugin_id:
        print(f"    ~ would remove plugin {plugin_id} agents and config")
PY
  else
    python3 - "$OPENCODE_CFG" "$OPENCODE_DIR/mcp-managed.json" \
      "$SCRIPT_DIR/dotfiles/opencode-privacy.jsonc" "$SCRIPT_DIR/scripts" \
      "$OPENCODE_DIR/skills.lock.json" "$OPENCODE_DIR/agents" <<'PY' || plugin_failed=1
import json, os, sys, time
sys.path.insert(0, sys.argv[4])
from oc_lib import load_jsonc, write_json
import install_skills

cfg, manifest, tpl_path = sys.argv[1:4]
lock_path, agents_root = sys.argv[5:7]
plugin_failed = False
orig_raw = None
config_error = False
if os.path.exists(cfg):
    try:
        with open(cfg, "rb") as handle:
            orig_raw = handle.read()
            orig_mode = os.fstat(handle.fileno()).st_mode & 0o777
    except OSError as error:
        config_error = True
        plugin_failed = True
        print(f"warning: could not read {cfg}: {error}", file=sys.stderr)
before = None
if orig_raw is not None and not config_error:
    try:
        before = load_jsonc(cfg)
    except Exception as error:
        config_error = True
        plugin_failed = True
        print(f"warning: could not read {cfg}: {error}", file=sys.stderr)

try:
    if os.path.exists(lock_path):
        try:
            lock = json.load(open(lock_path, encoding="utf-8"))
        except Exception:
            lock = None
        plugins = lock.get("plugins") if isinstance(lock, dict) else None
        if isinstance(plugins, dict):
            install_skills.backup_file = lambda path: None
            for plugin_id, record in plugins.items():
                if not isinstance(plugin_id, str) or not plugin_id:
                    plugin_failed = True
                    print(
                        f"warning: could not remove plugin {plugin_id}: invalid plugin id",
                        file=sys.stderr,
                    )
                    continue
                if not isinstance(record, dict):
                    plugin_failed = True
                    print(
                        f"warning: could not remove plugin {plugin_id}: invalid plugin record",
                        file=sys.stderr,
                    )
                    continue
                try:
                    install_skills.remove_plugin({"id": plugin_id}, record, cfg, agents_root)
                except Exception as error:
                    plugin_failed = True
                    print(
                        f"warning: could not remove plugin {plugin_id}: {error}",
                        file=sys.stderr,
                    )

    if orig_raw is not None and not config_error:
        try:
            cur = load_jsonc(cfg)
            managed = load_jsonc(manifest).get("managed", {}) or {}
            servers = (cur.get("mcp") or {}).get("servers", {}) or {}
            for name in managed:
                servers.pop(name, None)
            if isinstance(cur.get("mcp"), dict):
                if servers:
                    cur["mcp"]["servers"] = servers
                else:
                    cur["mcp"].pop("servers", None)
                    if not cur["mcp"]:
                        cur.pop("mcp", None)

            tpl = load_jsonc(tpl_path)
            for key in ("share", "update", "websearch", "permissions", "policies"):
                if key in tpl and cur.get(key) == tpl[key]:
                    cur.pop(key, None)
            auto = (tpl.get("agents") or {}).get("auto")
            agents = cur.get("agents") or {}
            if auto is not None and isinstance(agents, dict) and agents.get("auto") == auto:
                agents.pop("auto", None)
                if agents:
                    cur["agents"] = agents
                else:
                    cur.pop("agents", None)

            if cur == before:
                print(f"    no managed config: {cfg}")
            else:
                write_json(cfg, cur)
                print(f"    cleaned config: {cfg}")
        except Exception as error:
            plugin_failed = True
            print(f"warning: could not clean {cfg}: {error}", file=sys.stderr)
finally:
    if orig_raw is not None:
        try:
            changed = True
            if os.path.exists(cfg):
                with open(cfg, "rb") as handle:
                    changed = handle.read() != orig_raw
            if changed:
                ts = int(time.time())
                while os.path.exists(f"{cfg}.bak.{ts}"):
                    ts += 1
                # The config can hold API keys: the copy is never more readable.
                fd = os.open(f"{cfg}.bak.{ts}", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "wb") as handle:
                    os.fchmod(fd, orig_mode)
                    handle.write(orig_raw)
        except OSError as error:
            print(f"warning: could not back up {cfg}: {error}", file=sys.stderr)
if plugin_failed:
    raise SystemExit(4)
PY
  fi
  ((DRY_RUN)) || rmdir "$OPENCODE_DIR/agents" 2>/dev/null || true

  uninstall_remove_tree "$OPENCODE_DIR/mcp"
  uninstall_remove_tree "$HOME/.local/share/open-codev/wsl-launcher"
  if ((IN_WSL)); then
    local -a wsl_args=()
    ((DRY_RUN)) && wsl_args+=(--dry-run)
    python3 "$SCRIPT_DIR/scripts/wsl_launcher.py" uninstall-windows "${wsl_args[@]}" || \
      warn "could not remove the Windows launcher; delete %LOCALAPPDATA%\\open-coDEV and the open-coDEV shortcuts by hand"
    uninstall_remove_file "$OPENCODE_DIR/wsl-editor.json"
  fi
  uninstall_remove_file "$OPENCODE_DIR/mcp-managed.json"
  uninstall_remove_file "$OPENCODE_DIR/open-codev.repo"
  uninstall_remove_file "$OPENCODE_DIR/install.commit"
  uninstall_remove_file "$OPENCODE_DIR/install.editor"
  uninstall_remove_file "$OPENCODE_DIR/update-check.json"
  local name
  for name in mcp-toggle.sh ocdeps open-codev-deps.py install_deps.py \
    ocsecrets open-codev-secrets.py ocdoctor open-codev-doctor.py \
    ocsmoke open-codev-mcp-smoke.py ocupdate open-codev-update.py \
    open-codev-wsl-window.py open-codev-wsl-editor.py; do
    uninstall_remove_file "$OPENCODE_DIR/bin/$name"
  done
  ((DRY_RUN)) || rmdir "$OPENCODE_DIR/bin" 2>/dev/null || true
  for name in permissions.md permissions/auto.md permissions/guarded.md; do
    uninstall_remove_file "$OPENCODE_DIR/commands/$name"
  done
  ((DRY_RUN)) || rmdir "$OPENCODE_DIR/commands/permissions" "$OPENCODE_DIR/commands" 2>/dev/null || true

  if ((DRY_RUN)); then
    info "    ~ would remove skills listed in $OPENCODE_DIR/skills.lock.json"
  else
    python3 - "$OPENCODE_DIR/skills" "$OPENCODE_DIR/skills.lock.json" <<'PY'
import json, os, shutil, sys

skills_dir, lock_path = sys.argv[1:3]
if not os.path.exists(lock_path):
    raise SystemExit(0)
try:
    data = json.load(open(lock_path, encoding="utf-8"))
except Exception:
    raise SystemExit(0)
names = data.get("skills", {})
if isinstance(names, dict):
    names = list(names)
elif isinstance(names, list):
    names = [item.get("id") if isinstance(item, dict) else item for item in names]
else:
    names = []
for name in names:
    if not isinstance(name, str) or not name or "/" in name or name in (".", ".."):
        continue
    path = os.path.join(skills_dir, name)
    if os.path.isdir(path) and not os.path.islink(path):
        shutil.rmtree(path)
        print(f"    removed skill: {name}")
PY
    if ((plugin_failed == 0)); then
      uninstall_remove_file "$OPENCODE_DIR/skills.lock.json"
    fi
    rmdir "$OPENCODE_DIR/skills" 2>/dev/null || true
  fi

  if ((${#removed_extensions[@]})) && ((DRY_RUN == 0)); then
    python3 - "$EXTENSIONS_DIR/extensions.json" "${removed_extensions[@]}" <<'PY'
import json, os, sys, time

path = sys.argv[1]
ids = set(sys.argv[2:])
if not os.path.exists(path):
    raise SystemExit(0)
try:
    data = json.load(open(path, encoding="utf-8"))
except Exception:
    raise SystemExit(0)
if not isinstance(data, list):
    raise SystemExit(0)
kept = [item for item in data if item.get("identifier", {}).get("id") not in ids]
if len(kept) != len(data):
    os.replace(path, path + ".bak." + str(int(time.time())))
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(kept, handle, indent=2)
        handle.write("\n")
    print("    pruned extensions.json")
PY
  fi

  if ((PURGE)); then
    uninstall_remove_file "$OPENCODE_DIR/secrets.env"
    uninstall_remove_file "$OPENCODE_DIR/skills.user.json"
    uninstall_remove_file "$OPENCODE_DIR/mcp.user.json"
    uninstall_remove_tree "$HOME/.local/share/open-codev"
    info "    kept: Playwright cache (~/.cache/ms-playwright)"
  else
    info "    kept: $OPENCODE_DIR/secrets.env"
    if [[ -f "$OPENCODE_DIR/skills.user.json" ]]; then
      info "    kept: $OPENCODE_DIR/skills.user.json (list of your imported skills)"
    fi
    if [[ -f "$OPENCODE_DIR/mcp.user.json" ]]; then
      info "    kept: $OPENCODE_DIR/mcp.user.json (list of your imported MCP servers)"
    fi
    info "    kept: user-space dependencies (~/.local/share/open-codev)"
    info "    hint: --purge removes secrets, dependencies, and the import list too"
  fi

  info "    kept: settings.json, keybindings.json, snippets, projects, backups"
  step "Uninstall complete"
  info "    Stop the chat server: Srv off, or: opencode service stop"
  info "    Restart Code - OSS to unload extensions."
}

if ((UNINSTALL)); then
  if [[ "$WSL_EDITOR_MODE" == windows ]]; then
    WIN_ENV="$(python3 "$WSL_EDITOR_HELPER" locate --env 2>/dev/null)" && use_windows_editor "$WIN_ENV"
  fi
  uninstall_open_codev
  exit 0
fi

if ((MCP_ONLY_MODE)); then
  step "open-coDEV MCP"
  if ! run_mcp_install; then
    warn "MCP installation incomplete"
    exit 1
  fi
  exit 0
fi

if ((LIST_LANGS || LIST_SKILLS || LIST_MCP)); then
  if ((LIST_LANGS)); then
    python3 "$SCRIPT_DIR/scripts/lang.py" list
  fi
  if ((LIST_SKILLS)); then
    python3 "$SCRIPT_DIR/scripts/install_skills.py" list
  fi
  if ((LIST_MCP)); then
    python3 "$SCRIPT_DIR/scripts/install_mcp.py" list --browser "$MCP_BROWSER"
  fi
  exit 0
fi

if ((EDITOR_IS_SHIM)); then
  die "'$EDITOR_CLI' is the Windows editor ($(command -v "$EDITOR_CLI")): it does not read the Linux settings and extensions written here. $(editor_hint)"
fi

if [[ "$WSL_EDITOR_MODE" == windows ]]; then
  step "Editor: VSCodium for Windows + Open Remote - WSL"
  offer_wsl_interop_fix || ((DRY_RUN)) || \
    die "WSL interop is needed to use VSCodium for Windows; fix it or use --wsl-editor linux"
  WIN_SETUP_ARGS=()
  ((DRY_RUN)) && WIN_SETUP_ARGS+=(--dry-run)
  if ! wsl_interop_ok; then
    info "    ~ would set up VSCodium for Windows once interop works"
  elif ! python3 "$WSL_EDITOR_HELPER" locate >/dev/null 2>&1; then
    info "    VSCodium for Windows is not installed."
    if ((DRY_RUN)); then
      WIN_SETUP_ARGS+=(--install-editor)
    elif ((NON_INTERACTIVE)) || [[ ! -t 0 ]]; then
      die "install it (winget install -e --id VSCodium.VSCodium --scope user) and run ./install.sh again, or use --wsl-editor linux"
    else
      answer=""
      read -r -p "Install it now with winget (per user, no admin)? [Y/n] " answer || true
      [[ -z "$answer" || "$answer" =~ ^[Yy]$ ]] || \
        die "VSCodium for Windows is needed; install it, or use --wsl-editor linux"
      WIN_SETUP_ARGS+=(--install-editor)
    fi
  fi
  if wsl_interop_ok; then
    WIN_ENV="$(python3 "$WSL_EDITOR_HELPER" setup "${WIN_SETUP_ARGS[@]}")" || \
      die "could not set up VSCodium for Windows (see above); --wsl-editor linux keeps the Linux editor"
    use_windows_editor "$WIN_ENV"
  fi
  info "    editor:     ${WIN_EDITOR_EXE:-VSCodium for Windows}"
  info "    settings:   $USER_DIR"
  info "    extensions: $EXTENSIONS_DIR (WSL)"
fi

# ---------- language / skill selection ----------
split_words() {
  local value="$1"
  local -n dest_ref="$2"
  dest_ref=()
  local word
  for word in $value; do
    [[ -n "$word" ]] && dest_ref+=("$word")
  done
}

if ! LANGS_OUT="$(python3 "$SCRIPT_DIR/scripts/lang.py" resolve \
  --with-lang "$LANGS_WITH" --without-lang "$LANGS_WITHOUT" --only-lang "$LANGS_ONLY")"; then
  die "invalid language selection"
fi
split_words "$LANGS_OUT" LANGS
((${#LANGS[@]})) || die "no language pack selected"

if ((DO_SKILLS)); then
  if ! SKILLS_OUT="$(python3 "$SCRIPT_DIR/scripts/install_skills.py" resolve \
    --with-skill "$SKILLS_WITH" --without-skill "$SKILLS_WITHOUT" --only-skill "$SKILLS_ONLY")"; then
    die "invalid skill selection"
  fi
  split_words "$SKILLS_OUT" SKILLS
else
  SKILLS=()
fi

lang_selected() {
  local needle="$1"
  local lang
  for lang in "${LANGS[@]}"; do
    [[ "$lang" == "$needle" ]] && return 0
  done
  return 1
}

join_by() {
  local sep="$1"
  shift
  local out=""
  local item
  for item in "$@"; do
    out="${out:+$out$sep}$item"
  done
  printf '%s' "$out"
}

LANGS_CSV="$(join_by , "${LANGS[@]}")"

step "open-coDEV"
info "    languages: ${LANGS[*]}"
if ((DO_SKILLS)); then
  info "    skills:    ${SKILLS[*]:-none}"
fi
((DRY_RUN)) && info "    mode:      dry-run (no writes)"

# ---------- 1/9 toolchain ----------
step "1/9  Toolchain check"
PM=""
if command -v pacman &>/dev/null; then PM=pacman
elif command -v apt-get &>/dev/null; then PM=apt
elif command -v dnf &>/dev/null; then PM=dnf
elif command -v zypper &>/dev/null; then PM=zypper
elif command -v apk &>/dev/null; then PM=apk
fi

MISSING=()
need_cmd() {
  command -v "$1" &>/dev/null || MISSING+=("$1")
}
collect_missing() {
  MISSING=()
  need_cmd git
  need_cmd curl
  for lang in "${LANGS[@]}"; do
    case "$lang" in
      c) need_cmd gcc; need_cmd clangd; need_cmd gdb; need_cmd make ;;
      python) need_cmd uv ;;
    esac
  done
  # Packs with a "system" section in language.json: tools, packages, commands.
  BASE_MISSING=${#MISSING[@]}
  PACK_HINTS=()
  PACK_PACKAGES=()
  PACK_COMMANDS=()
  local id tools hint packages command
  local -a words=()
  while IFS=$'\t' read -r id tools hint packages command; do
    read -ra words <<<"$tools"
    MISSING+=("${words[@]}")
    PACK_HINTS+=("$id: $hint")
    read -ra words <<<"$packages"
    PACK_PACKAGES+=("${words[@]}")
    [[ -z "$command" ]] || PACK_COMMANDS+=("$command")
  done < <(python3 "$SCRIPT_DIR/scripts/lang.py" missing --only-lang "$LANGS_CSV")
}

install_system_deps() {
  local -a packages=()
  local -a install_cmd=()
  local -a update_cmd=()
  local -a sudo_cmd=()
  local need_uv=0 pack_command
  case "$PM" in
    pacman)
      packages=(base-devel gcc clang gdb make git curl python uv)
      install_cmd=(pacman -S --needed)
      ;;
    apt)
      packages=(build-essential gcc clang clangd gdb make git curl python3 libatomic1)
      update_cmd=(apt-get update)
      install_cmd=(apt-get install -y)
      ;;
    dnf)
      packages=(gcc gcc-c++ clang clang-tools-extra gdb make git curl python3 libatomic)
      install_cmd=(dnf install -y)
      ;;
    zypper)
      packages=(gcc gcc-c++ clang clang-tools gdb make git curl python3 libatomic1)
      install_cmd=(zypper install -y)
      ;;
    apk)
      packages=(build-base gcc clang clang-extra-tools gdb make git curl python3 libatomic)
      install_cmd=(apk add)
      ;;
    *)
      warn "unknown package manager; install manually: ${MISSING[*]}"
      return 1
      ;;
  esac
  if ((BASE_MISSING)); then
    command -v uv &>/dev/null || need_uv=1
  else
    packages=()  # only tools of the optional packs are missing
  fi
  packages+=("${PACK_PACKAGES[@]}")

  if ((EUID != 0)); then
    if ! command -v sudo &>/dev/null; then
      warn "sudo not found; install manually: ${packages[*]}"
      return 1
    fi
    sudo_cmd=(sudo)
  fi

  local prefix="${sudo_cmd[*]:-}"
  prefix="${prefix:+$prefix }"
  info "    system packages: ${prefix}${install_cmd[*]} ${packages[*]}"
  if ((${#update_cmd[@]})); then
    info "    package index:   ${prefix}${update_cmd[*]}"
  fi
  if ((need_uv)); then
    info "    uv:              curl -LsSf https://astral.sh/uv/install.sh | sh"
  fi
  for pack_command in "${PACK_COMMANDS[@]}"; do
    info "    then, as user:   $pack_command"
  done

  if ((DRY_RUN)); then
    return 0
  fi
  if ((NON_INTERACTIVE)); then
    warn "skipping system package installation in --non-interactive"
    return 0
  fi
  if [[ ! -t 0 ]]; then
    warn "no TTY; skipping system package installation"
    return 0
  fi

  local answer=""
  read -r -p "Run these commands with sudo? [y/N] " answer || true
  case "$answer" in
    y|Y|yes|YES) ;;
    *) info "    skipped"; return 0 ;;
  esac

  if ((${#update_cmd[@]})); then
    "${sudo_cmd[@]}" "${update_cmd[@]}" || warn "package index update failed"
  fi
  if ! "${sudo_cmd[@]}" "${install_cmd[@]}" "${packages[@]}"; then
    warn "system package installation failed; continuing"
    return 1
  fi
  if ((need_uv)); then
    if ! curl -LsSf https://astral.sh/uv/install.sh | sh; then
      warn "uv installation failed; install it manually"
    fi
  fi
  for pack_command in "${PACK_COMMANDS[@]}"; do
    bash -c "$pack_command" || warn "failed: $pack_command"
  done
  return 0
}

collect_missing
if ((WITH_SYSTEM_DEPS)); then
  if ((${#MISSING[@]})); then
    info "    missing: ${MISSING[*]}"
    install_system_deps || true
    collect_missing
  else
    info "    system dependencies already present"
  fi
fi

# open-coDEV writes OpenCode 2 config (V2 permissions); OpenCode 1 rejects the
# whole file. https://opencode.ai/install still installs 1.x.
OPENCODE_V2_INSTALL="https://opencode.ai/v2/install"

opencode_version() {
  local version
  version="$(opencode --version 2>/dev/null | head -n 1)" || true
  version="${version##* }"
  printf '%s' "${version#v}"
}

upgrade_opencode() {
  local current="$1" bin answer="" script
  bin="$(command -v opencode)"
  warn "OpenCode $current is too old: open-coDEV needs OpenCode 2"
  info "    upgrade: curl -fsSL $OPENCODE_V2_INSTALL | bash"
  info "    it installs into ~/.opencode/bin; a copy of the old binary is kept"
  if ((DRY_RUN)); then
    info "    (dry-run: the installer would offer the upgrade here)"
    return 0
  fi
  if ((NON_INTERACTIVE)) || [[ ! -t 0 ]]; then
    die "OpenCode 2 is required. Upgrade with the command above, then re-run ./install.sh"
  fi
  read -r -p "Upgrade OpenCode to 2 now? [y/N] " answer || true
  case "$answer" in
    y|Y|yes|YES) ;;
    *) die "OpenCode 2 is required. Upgrade with the command above, then re-run ./install.sh" ;;
  esac

  if [[ "$bin" == "$HOME/.opencode/bin/opencode" ]]; then
    cp -p "$bin" "$bin-$current.bak"
    info "    kept: $bin-$current.bak"
  fi
  script="$(mktemp)"
  if ! curl -fsSL "$OPENCODE_V2_INSTALL" -o "$script" || ! bash "$script"; then
    rm -f "$script"
    die "OpenCode upgrade failed; see the output above"
  fi
  rm -f "$script"
  export PATH="$HOME/.opencode/bin:$PATH"
  hash -r
  current="$(opencode_version)"
  if [[ ! "$current" =~ ^([0-9]+)\. ]] || ((BASH_REMATCH[1] < 2)); then
    die "'opencode' is still $current; check PATH (another opencode may come first)"
  fi
  info "    OpenCode upgraded to $current"
}

if command -v opencode &>/dev/null; then
  OPENCODE_VERSION="$(opencode_version)"
  if [[ "${OPEN_CODEV_SKIP_OPENCODE_CHECK:-0}" != 1 && "$OPENCODE_VERSION" =~ ^([0-9]+)\. ]] \
    && ((BASH_REMATCH[1] < 2)); then
    upgrade_opencode "$OPENCODE_VERSION"
  else
    info "    OpenCode CLI OK (${OPENCODE_VERSION:-?})"
  fi
else
  warn "OpenCode CLI missing: curl -fsSL $OPENCODE_V2_INSTALL | bash"
  info "    Then run: opencode auth login"
fi

if ((${#MISSING[@]})); then
  warn "missing: ${MISSING[*]}"
  for hint in "${PACK_HINTS[@]}"; do
    info "    $hint"
  done
  if ((BASE_MISSING)); then
    case "$PM" in
      pacman) info "    Arch:    sudo pacman -S --needed base-devel gcc clang gdb make git curl uv" ;;
      apt) info "    Debian:  sudo apt install -y build-essential gcc clang clangd gdb make git curl libatomic1" ; info "             uv: curl -LsSf https://astral.sh/uv/install.sh | sh" ;;
      dnf) info "    Fedora:  sudo dnf install -y gcc gcc-c++ clang clang-tools-extra gdb make git curl" ; info "             uv: curl -LsSf https://astral.sh/uv/install.sh | sh" ;;
      zypper) info "    openSUSE: sudo zypper install -y gcc gcc-c++ clang clang-tools gdb make git curl" ; info "             uv: curl -LsSf https://astral.sh/uv/install.sh | sh" ;;
      apk) info "    Alpine:  sudo apk add build-base gcc clang clang-extra-tools gdb make git curl" ; info "             uv: curl -LsSf https://astral.sh/uv/install.sh | sh" ;;
      *) info "    Install manually: ${MISSING[*]}" ;;
    esac
  fi
else
  info "    Toolchain OK"
fi

# ---------- 2/9 extensions ----------
step "2/9  Extensions (marketplace + local)"

if ((DO_EXTENSIONS)); then
  mapfile -t SELECTED_EXTENSIONS < <(
    {
      extensions_from_file "$SCRIPT_DIR/extensions.txt"
      python3 "$SCRIPT_DIR/scripts/lang.py" extensions --only-lang "$LANGS_CSV"
    } | awk 'NF && !seen[$0]++'
  )

  info "    to install (${#SELECTED_EXTENSIONS[@]}):"
  for ext in "${SELECTED_EXTENSIONS[@]}"; do
    info "      - $ext"
  done

  if ((DRY_RUN)); then
    info "    (dry-run: skipping extension installation)"
  else
    command -v "$EDITOR_CLI" &>/dev/null || \
      die "command '$EDITOR_CLI' not found. $(editor_hint)"
    # All together: starting the editor is the slow part. One by one only to name
    # the one that fails.
    EXT_ARGS=()
    for ext in "${SELECTED_EXTENSIONS[@]}"; do EXT_ARGS+=(--install-extension "$ext"); done
    if ! "$EDITOR_CLI" "${EXT_ARGS[@]}" --force >/dev/null 2>&1; then
      for ext in "${SELECTED_EXTENSIONS[@]}"; do
        "$EDITOR_CLI" --install-extension "$ext" --force >/dev/null 2>&1 || \
          warn "installation of $ext failed"
      done
    fi
  fi

  # Local extensions: copy + register in extensions.json.
  LOCAL_DIRS=()
  install_local_extension() {
    local src="$1" prefix="$2"
    [[ -f "$src/extension.js" ]] || { warn "source not found: $src"; return; }
    local version
    version="$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['version'])" "$src/package.json")"
    local dst="$EXTENSIONS_DIR/$prefix-$version"
    if ((DRY_RUN)); then
      info "    ~ would copy $src -> $dst"
      return
    fi
    local stage="$EXTENSIONS_DIR/.$prefix-$version.tmp.$$"
    rm -rf "$stage"
    if ! mkdir -p "$stage"; then
      return 1
    fi
    if ! cp -R "$src/." "$stage/"; then
      rm -rf "$stage"
      return 1
    fi
    rm -rf "$EXTENSIONS_DIR/$prefix-"*
    if ! mv "$stage" "$dst"; then
      rm -rf "$stage"
      return 1
    fi
    info "    copied: $dst"
    LOCAL_DIRS+=("$dst")
  }

  install_local_extension "$SCRIPT_DIR/local-extension/opencode-add-to-chat" "local.opencode-add-to-chat"
  install_local_extension "$SCRIPT_DIR/local-extension/opencode-chat" "local.opencode-chat"
  install_local_extension "$SCRIPT_DIR/local-extension/open-codev-shop" "local.open-codev-shop"
  if lang_selected python; then
    install_local_extension "$SCRIPT_DIR/local-extension/opencode-python-debug" "local.opencode-python-debug"
  fi

  if ((${#LOCAL_DIRS[@]})) && ((DRY_RUN == 0)); then
    python3 - "$EXTENSIONS_DIR" "${LOCAL_DIRS[@]}" <<'PY'
import json, os, sys, time

root = sys.argv[1]
dirs = sys.argv[2:]
path = os.path.join(root, "extensions.json")

data = []
if os.path.exists(path):
    try:
        data = json.load(open(path, encoding="utf-8"))
    except Exception:
        data = []
if not isinstance(data, list):
    data = []

entries = {}
for item in data:
    ident = item.get("identifier", {}).get("id")
    if ident:
        entries[ident] = item

changed = False
for folder in dirs:
    pkg_path = os.path.join(folder, "package.json")
    if not os.path.exists(pkg_path):
        continue
    pkg = json.load(open(pkg_path, encoding="utf-8"))
    ident = f"{pkg['publisher']}.{pkg['name']}"
    entry = {
        "identifier": {"id": ident},
        "version": pkg["version"],
        "location": {"$mid": 1, "path": folder, "scheme": "file"},
        "relativeLocation": os.path.basename(folder),
    }
    existing = entries.get(ident)
    merged = {**(existing or {}), **entry}
    merged["identifier"] = {**(existing or {}).get("identifier", {}), **entry["identifier"]}
    if existing != merged:
        entries[ident] = merged
        changed = True

if changed:
    os.makedirs(root, exist_ok=True)
    if os.path.exists(path):
        os.replace(path, path + ".bak." + str(int(time.time())))
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(list(entries.values()), handle, indent=2)
        handle.write("\n")
    print("    registered:", ", ".join(sorted(entries)))
else:
    print("    already registered")
PY
  fi

  # Remove previous AI chat extensions.
  if ((DRY_RUN)); then
    info "    ~ would remove previous AI chat extensions"
  else
    INSTALLED_EXTENSIONS="$("$EDITOR_CLI" --list-extensions 2>/dev/null || true)"
    for ext in omercnet.vscode-acp koarthur.opencode-harness Mrakulis.opencode2-vscode-gui haoyangzeng.opencui; do
      if grep -qix "$ext" <<< "$INSTALLED_EXTENSIONS"; then
        "$EDITOR_CLI" --uninstall-extension "$ext" >/dev/null 2>&1 || true
        info "    removed: $ext"
      fi
    done
  fi
else
  info "    skipped (--skip-extensions)"
fi

install_file_if_changed() {
  local src="$1" dst="$2"
  if ((DRY_RUN)); then
    info "    ~ would copy $src -> $dst"
    return
  fi
  mkdir -p "$(dirname "$dst")"
  if [[ -f "$dst" ]]; then
    if python3 - "$src" "$dst" <<'PY'
import sys

try:
    with open(sys.argv[1], "rb") as src_handle, open(sys.argv[2], "rb") as dst_handle:
        same = src_handle.read() == dst_handle.read()
except OSError:
    same = False
raise SystemExit(0 if same else 1)
PY
    then
      info "    already up to date: $dst"
      return
    fi
  fi
  if [[ -f "$dst" ]]; then
    cp "$dst" "$dst.bak.$(date +%s)"
  fi
  local tmp="$dst.tmp.$$"
  if ! cp "$src" "$tmp"; then
    rm -f "$tmp"
    return 1
  fi
  if ! mv -f "$tmp" "$dst"; then
    rm -f "$tmp"
    return 1
  fi
  info "    installed: $dst"
}

# ---------- 3/9 keybindings ----------
step "3/9  Keybindings"
if ((DRY_RUN)); then
  info "    ~ would copy keybindings.json to $USER_DIR"
else
  install_file_if_changed "$SCRIPT_DIR/keybindings.json" "$USER_DIR/keybindings.json"
fi

# ---------- 4/9 snippet ----------
step "4/9  Snippet"
while IFS=$'\t' read -r src base; do
  [[ -n "$src" ]] || continue
  install_file_if_changed "$src" "$USER_DIR/snippets/$base"
done < <(python3 "$SCRIPT_DIR/scripts/lang.py" snippets --only-lang "$LANGS_CSV")

# ---------- 5/9 shell + secrets ----------
step "5/9  Shell and OpenCode secrets"

install_managed_block() {
  local file="$1" snippet="$2"
  if ((DRY_RUN)); then
    info "    ~ would update $file"
    return
  fi
  mkdir -p "$(dirname "$file")"
  python3 - "$file" "$snippet" <<'PY'
import os, re, shutil, sys, time

path, snippet = sys.argv[1], sys.argv[2]
with open(snippet, encoding="utf-8") as handle:
    block = handle.read().rstrip() + "\n"
text = ""
if os.path.exists(path):
    with open(path, encoding="utf-8") as handle:
        text = handle.read()

cleaned = re.sub(
    r"\n?# >>> open-coDEV >>>.*?# <<< open-coDEV <<<\n?",
    "\n",
    text,
    flags=re.S,
)
updated = (cleaned.rstrip() + "\n\n" + block).lstrip("\n")
if updated == text:
    print(f"    already up to date: {path}")
else:
    if os.path.exists(path):
        shutil.copy2(path, path + ".bak." + str(int(time.time())))
    real_path = os.path.realpath(path)
    tmp = real_path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as handle:
            handle.write(updated)
        os.replace(tmp, real_path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    print(f"    updated: {path}")
PY
}

install_secrets_example() {
  local example="$SCRIPT_DIR/dotfiles/opencode-secrets.env.example"
  local target="$OPENCODE_DIR/secrets.env"
  if ((DRY_RUN)); then
    info "    ~ would create (if missing) $target with mode 600"
    return
  fi
  mkdir -p "$OPENCODE_DIR"
  if [[ ! -f "$target" ]]; then
    install -m 600 "$example" "$target"
    info "    created: $target (put secrets here; chmod 600)"
  else
    chmod 600 "$target"
    info "    existing: $target (chmod 600)"
  fi
}

install_secrets_example

if ((DO_SHELL)) && [[ "$SHELL_MODE" != "none" ]]; then
  want_shell() {
    local shell_name="$1"
    case "$SHELL_MODE" in
      all) return 0 ;;
      auto) command -v "$shell_name" &>/dev/null ;;
      "$shell_name") return 0 ;;
      *) return 1 ;;
    esac
  }

  shell_snippet_ok() {
    local shell_name="$1" file="$2"
    command -v "$shell_name" &>/dev/null || return 0
    "$shell_name" -n "$file" >/dev/null 2>&1
  }

  if want_shell bash; then
    if shell_snippet_ok bash "$SCRIPT_DIR/dotfiles/shell/bashrc.snippet"; then
      install_managed_block "$HOME/.bashrc" "$SCRIPT_DIR/dotfiles/shell/bashrc.snippet"
    else
      warn "invalid bashrc.snippet: skipping bash"
    fi
  fi
  if want_shell zsh; then
    if shell_snippet_ok zsh "$SCRIPT_DIR/dotfiles/shell/zshrc.snippet"; then
      install_managed_block "$HOME/.zshrc" "$SCRIPT_DIR/dotfiles/shell/zshrc.snippet"
    else
      warn "invalid zshrc.snippet: skipping zsh"
    fi
  fi
  if want_shell fish; then
    if shell_snippet_ok fish "$SCRIPT_DIR/dotfiles/shell/fish.conf"; then
      install_file_if_changed "$SCRIPT_DIR/dotfiles/shell/fish.conf" "$HOME/.config/fish/conf.d/open-coDEV.fish"
    else
      warn "invalid fish.conf: skipping fish"
    fi
  fi
else
  info "    shell loader skipped"
fi

# ---------- 6/9 settings (deep merge) ----------
step "6/9  Settings (deep merge)"
if ((DRY_RUN)); then
  info "    ~ would merge settings.template.json + packs: $LANGS_CSV (+ settings.defaults.json if unset)"
else
  mkdir -p "$USER_DIR"
  if [[ -f "$USER_DIR/settings.json" ]]; then
    cp "$USER_DIR/settings.json" "$USER_DIR/settings.json.bak.$(date +%s)"
    info "    backup of existing settings.json"
  fi
  PACK_SETTINGS=()
  while IFS= read -r path; do
    [[ -n "$path" ]] && PACK_SETTINGS+=("$path")
  done < <(python3 "$SCRIPT_DIR/scripts/lang.py" settings --only-lang "$LANGS_CSV")
  MERGE_ARGS=(--defaults "$SCRIPT_DIR/settings.defaults.json")
  if [[ "$WSL_EDITOR_MODE" == windows ]]; then
    # Keep what the Linux editor had (chat UI, theme, fonts...) on the move.
    for dir in "$HOME/.config/VSCodium/User" "$HOME/.config/Code - OSS/User" "$HOME/.config/Code/User"; do
      if [[ -f "$dir/settings.json" ]]; then
        MERGE_ARGS+=(--import "$dir/settings.json")
        break
      fi
    done
  fi
  python3 "$SCRIPT_DIR/scripts/merge_settings.py" \
    "${MERGE_ARGS[@]}" \
    "$USER_DIR/settings.json" \
    "$SCRIPT_DIR/settings.template.json" \
    "${PACK_SETTINGS[@]}"
fi

# ---------- 7/9 OpenCode: commands + privacy ----------
step "7/9  OpenCode (/permissions commands + guardrails)"
if ((DRY_RUN)); then
  info "    ~ would copy commands to $OPENCODE_DIR/commands"
  info "    ~ would apply guardrails to $OPENCODE_DIR/opencode.jsonc"
else
  mkdir -p "$OPENCODE_DIR/commands"
  if [[ -d "$SCRIPT_DIR/dotfiles/opencode-commands" ]]; then
    cp -R "$SCRIPT_DIR/dotfiles/opencode-commands/." "$OPENCODE_DIR/commands/"
    info "    commands copied to $OPENCODE_DIR/commands"
  fi

  if [[ -f "$OPENCODE_CFG" ]]; then
    cp "$OPENCODE_CFG" "$OPENCODE_CFG.bak.$(date +%s)"
    info "    backup of opencode.jsonc"
  fi
  python3 - "$SCRIPT_DIR/dotfiles/opencode-privacy.jsonc" "$OPENCODE_CFG" "$SCRIPT_DIR/scripts" <<'PY'
import json, os, sys
sys.path.insert(0, sys.argv[3])
from oc_lib import load_jsonc, write_json

tpl_path, dst = sys.argv[1], sys.argv[2]
tpl = load_jsonc(tpl_path)
cur = load_jsonc(dst)
for key in ("share", "update", "websearch", "permissions", "policies"):
    if key in tpl:
        cur[key] = tpl[key]
cur.setdefault("agents", {})
if "auto" in tpl.get("agents", {}):
    cur["agents"]["auto"] = tpl["agents"]["auto"]
write_json(dst, cur, indent=2)
print("    guardrails and auto agent applied")
PY
fi

# ---------- 8/9 MCP ----------
step "8/9  MCPs (optional, off by default)"
if ((DRY_RUN)); then
  info "    ~ would install $OPENCODE_DIR/bin/mcp-toggle.sh"
  info "    ~ would install $OPENCODE_DIR/bin/ocdeps (+ deps)"
  info "    ~ would install $OPENCODE_DIR/bin/ocsecrets"
  info "    ~ would install $OPENCODE_DIR/bin/ocdoctor"
  info "    ~ would install $OPENCODE_DIR/bin/ocsmoke"
  info "    ~ would install $OPENCODE_DIR/bin/ocupdate"
else
  mkdir -p "$OPENCODE_DIR/bin"
  install -m 755 "$SCRIPT_DIR/scripts/mcp-toggle.sh" "$OPENCODE_DIR/bin/mcp-toggle.sh"
  install -m 755 "$SCRIPT_DIR/scripts/ocdeps" "$OPENCODE_DIR/bin/ocdeps"
  install -m 755 "$SCRIPT_DIR/scripts/deps.py" "$OPENCODE_DIR/bin/open-codev-deps.py"
  install -m 644 "$SCRIPT_DIR/scripts/install_deps.py" "$OPENCODE_DIR/bin/install_deps.py"
  install -m 755 "$SCRIPT_DIR/scripts/ocsecrets" "$OPENCODE_DIR/bin/ocsecrets"
  install -m 755 "$SCRIPT_DIR/scripts/secrets.py" "$OPENCODE_DIR/bin/open-codev-secrets.py"
  install -m 755 "$SCRIPT_DIR/scripts/ocdoctor" "$OPENCODE_DIR/bin/ocdoctor"
  install -m 755 "$SCRIPT_DIR/scripts/doctor.py" "$OPENCODE_DIR/bin/open-codev-doctor.py"
  install -m 755 "$SCRIPT_DIR/scripts/ocsmoke" "$OPENCODE_DIR/bin/ocsmoke"
  install -m 755 "$SCRIPT_DIR/scripts/mcp_smoke.py" "$OPENCODE_DIR/bin/open-codev-mcp-smoke.py"
  install -m 755 "$SCRIPT_DIR/scripts/ocupdate" "$OPENCODE_DIR/bin/ocupdate"
  install -m 755 "$SCRIPT_DIR/scripts/update.py" "$OPENCODE_DIR/bin/open-codev-update.py"
  install -m 755 "$SCRIPT_DIR/scripts/wsl_window_fix.py" "$OPENCODE_DIR/bin/open-codev-wsl-window.py"
  install -m 755 "$SCRIPT_DIR/scripts/wsl_editor.py" "$OPENCODE_DIR/bin/open-codev-wsl-editor.py"
  info "    installed: $OPENCODE_DIR/bin/mcp-toggle.sh"
  info "    installed: $OPENCODE_DIR/bin/ocdeps"
  info "    installed: $OPENCODE_DIR/bin/ocsecrets"
  info "    installed: $OPENCODE_DIR/bin/ocdoctor"
  info "    installed: $OPENCODE_DIR/bin/ocsmoke"
  info "    installed: $OPENCODE_DIR/bin/ocupdate"
fi
if ! run_mcp_install; then
  warn "MCP installation incomplete"
fi

# ---------- 9/9 skills ----------
step "9/9  OpenCode skills"
if ((DO_SKILLS)); then
  if ((${#SKILLS[@]} == 0)); then
    info "    no skills selected"
  else
    SKILL_ARGS=(
      --ids "$(join_by , "${SKILLS[@]}")"
      --dest "$OPENCODE_DIR/skills"
      --lock "$OPENCODE_DIR/skills.lock.json"
      --skip-current
    )
    ((DRY_RUN)) && SKILL_ARGS+=(--dry-run)
    if ! python3 "$SCRIPT_DIR/scripts/install_skills.py" install "${SKILL_ARGS[@]}"; then
      warn "some skills were not installed; check the network"
    fi
  fi
else
  info "    skipped (--skip-skills)"
fi

if ((WITH_WSL_LAUNCHER)); then
  step "WSL launcher (optional)"
  WSL_DEST="$HOME/.local/share/open-codev/wsl-launcher"
  if ((DRY_RUN)); then
    for name in open-coDEV.cmd install-shortcut.ps1 uninstall-shortcut.ps1 README.txt; do
      info "    ~ would write $WSL_DEST/$name"
    done
    if ((IN_WSL)); then
      info "    ~ would copy them to %LOCALAPPDATA%\\open-coDEV and create Desktop/Start Menu shortcuts"
    fi
  else
    python3 "$SCRIPT_DIR/scripts/wsl_launcher.py" generate \
      --dest "$WSL_DEST" \
      --distro "$WSL_DISTRO" \
      --editor "$(basename "$EDITOR_CLI")" \
      --mode "${WSL_EDITOR_MODE:-linux}"
    if ((IN_WSL)); then
      offer_wsl_interop_fix || true
      LAUNCHER_ARGS=()
      [[ "${OPEN_CODEV_UPDATE:-}" == 1 ]] && LAUNCHER_ARGS+=(--if-changed)
      python3 "$SCRIPT_DIR/scripts/wsl_launcher.py" install-windows "${LAUNCHER_ARGS[@]}" \
        --distro "$WSL_DISTRO" \
        --editor "$(basename "$EDITOR_CLI")" \
        --mode "${WSL_EDITOR_MODE:-linux}" || \
        warn "could not install on Windows; copy $WSL_DEST to Windows and run install-shortcut.ps1"
    else
      info "    copy the folder to Windows and run install-shortcut.ps1"
    fi
  fi
fi

if ((DRY_RUN == 0)); then
  mkdir -p "$OPENCODE_DIR"
  : > "$OPENCODE_DIR/install.args.tmp"
  for arg in "${INSTALL_ARGS[@]}"; do
    [[ "$arg" == "--replace-secrets" ]] && continue
    # Added by ocupdate for this run only: the user did not ask for it.
    [[ "$arg" == "--non-interactive" && "${OPEN_CODEV_NONINTERACTIVE_ONCE:-}" == 1 ]] && continue
    printf '%s\n' "$arg" >> "$OPENCODE_DIR/install.args.tmp"
  done
  chmod 600 "$OPENCODE_DIR/install.args.tmp"
  mv -f "$OPENCODE_DIR/install.args.tmp" "$OPENCODE_DIR/install.args"
  # Where this checkout lives, for the Shop and ocupdate (the repo is not
  # always ~/open-coDEV, and the editor often opens another folder).
  printf '%s\n' "$SCRIPT_DIR" > "$OPENCODE_DIR/open-codev.repo"
fi

# Moving from VSCodium for Windows to the Linux editor: the file would make
# ocdoctor check the Windows editor and the Shop write to the Windows profile.
if ((DRY_RUN == 0)) && ((IN_WSL)) && [[ "$WSL_EDITOR_MODE" == linux && -e "$OPENCODE_DIR/wsl-editor.json" ]]; then
  rm -f "$OPENCODE_DIR/wsl-editor.json"
  info "    removed stale Windows editor state: $OPENCODE_DIR/wsl-editor.json"
fi

# What was installed, and for which editor: ocupdate and the Shop read them.
# Last on purpose: if anything above fails, the update is offered again.
if ((DRY_RUN == 0)); then
  if [[ -n "$EDITOR_CHOICE" ]]; then
    printf '%s\n' "$EDITOR_CHOICE" > "$OPENCODE_DIR/install.editor"
  else
    rm -f "$OPENCODE_DIR/install.editor"
  fi
  git -C "$SCRIPT_DIR" rev-parse HEAD > "$OPENCODE_DIR/install.commit" 2>/dev/null || \
    rm -f "$OPENCODE_DIR/install.commit"
fi

# ---------- done ----------
step "Done"
info "    Languages: ${LANGS[*]}"
info "    Settings:  $USER_DIR/settings.json"
info "    Skills:     $OPENCODE_DIR/skills"
info "    Secrets:   $OPENCODE_DIR/secrets.env (600)"
if ((WITH_WSL_LAUNCHER)); then
  info "    WSL:       $HOME/.local/share/open-codev/wsl-launcher"
  if ((IN_WSL)); then
    info "               + %LOCALAPPDATA%\\open-coDEV, open-coDEV shortcut on Desktop/Start Menu"
  fi
fi
info "    Commands:  /permissions, /permissions/auto, /permissions/guarded"
echo
if [[ "$WSL_EDITOR_MODE" == windows ]]; then
  info "    Close all VSCodium windows and reopen (Reload Window is not enough)."
  info "    Open a WSL folder: the open-coDEV shortcut (--with-wsl-launcher), or"
  info "    'ocode [folder]' in a WSL terminal. Not 'codium .': it would open the"
  info "    folder on the Windows side, without the WSL extensions."
else
  info "    Close all Code - OSS windows and reopen (Reload Window is not enough)."
fi
info "    - Local OpenCode chat:  Ctrl+Alt+O"
info "    - Stop:                  Ctrl+Alt+X"
if lang_selected c; then
  info "    - C: F6 run, F5 debug, Ctrl+Shift+B build"
fi
if lang_selected python; then
  info "    - Python: F6 run, F5 debug (debugpy from .venv/bin/python)"
fi
if lang_selected rust; then
  info "    - Rust: F6 run, F5 debug (LLDB), Ctrl+Shift+B build"
fi
if lang_selected go; then
  info "    - Go: F6 run, F5 debug (Delve), Ctrl+Shift+B build"
fi
if lang_selected bash; then
  info "    - Bash: F6 run, F5 debug (bashdb), Ctrl+Shift+B check"
fi
info "    - New project:          ./scripts/new-project.sh --lang c|python|rust|go|bash NAME"
echo
info "    If you change secrets.env: opencode service restart"
