#!/usr/bin/env bash
# Create a project from the open-coDEV templates.
#
#   ./scripts/new-project.sh --lang c myapp
#   ./scripts/new-project.sh --lang python myapp
#   ./scripts/new-project.sh --lang rust|go|bash myapp
#
# Python uses `uv init` (official src/<name>/ layout), then adds dev dependencies.
# Rust uses `cargo init`, Go uses `go mod init`.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# A toolchain installed after the editor started is not in its PATH yet.
export PATH="$PATH:$HOME/.cargo/bin:$HOME/go/bin:/usr/local/go/bin"

LANG=""
NAME=""
OFFLINE=0
SYNC=1

info() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 2; }

require_arg() {
  local flag="$1" count="$2"
  ((count >= 2)) || die "missing value for $flag"
}

# Missing tools of the selected pack as "tools<TAB>install command", or nothing.
missing_tools() {
  python3 "$ROOT/scripts/lang.py" missing --only-lang "$LANG" | cut -f2,3
}

require_tool() {
  local tool="$1" found hint
  command -v "$tool" >/dev/null 2>&1 && return
  IFS=$'\t' read -r found hint < <(missing_tools) || true
  die "$tool not found (missing: ${found:-$tool}). Install with: ${hint:-your package manager}"
}

# Tools the project can start without (formatter, linter, debugger).
warn_missing_tools() {
  local found hint
  IFS=$'\t' read -r found hint < <(missing_tools) || return 0
  info "  missing tools: $found"
  info "  install with: $hint"
}

usage() {
  cat <<'EOF'
Usage: scripts/new-project.sh --lang <c|python|rust|go|bash> NAME [options]

Options:
  --lang <id>   Template language (required)
  --offline     Do not use the network: skip uv add/sync
  --no-sync     Create the project but do not run uv sync
  -h, --help    This help
EOF
}

while (($#)); do
  case "$1" in
    --lang) require_arg "$1" "$#"; LANG="$2"; shift 2 ;;
    --offline) OFFLINE=1; shift ;;
    --no-sync) SYNC=0; shift ;;
    -h|--help) usage; exit 0 ;;
    --*) die "unknown option: $1" ;;
    *)
      if [[ -n "$NAME" ]]; then die "too many arguments: $1"; fi
      NAME="$1"; shift ;;
  esac
done

[[ -n "$LANG" ]] || { usage >&2; die "missing --lang"; }
[[ -n "$NAME" ]] || { usage >&2; die "missing project name"; }

command -v python3 >/dev/null 2>&1 || die "python3 is required"

MANIFEST="$ROOT/languages/$LANG/language.json"
[[ -f "$MANIFEST" ]] || {
  available="$(python3 "$ROOT/scripts/lang.py" list --json | python3 -c 'import json,sys;print(", ".join(json.load(sys.stdin)))')"
  die "unknown language: $LANG (available: $available)"
}

if [[ ! "$NAME" =~ ^[A-Za-z][A-Za-z0-9._-]*$ ]]; then
  die "invalid name: $NAME (use letters, numbers, dot, underscore, hyphen)"
fi

if [[ -e "$NAME" ]]; then
  if [[ -d "$NAME" && -z "$(ls -A "$NAME" 2>/dev/null)" ]]; then
    :
  else
    die "destination already exists and is not empty: $NAME"
  fi
fi

TEMPLATE="$ROOT/languages/$LANG/template"
[[ -d "$TEMPLATE" ]] || die "$LANG has no project template"

case "$LANG" in
  python)
    command -v uv >/dev/null 2>&1 || die "uv not found: install uv (https://docs.astral.sh/uv/)"
    uv init "$NAME" --author-from none --no-workspace
    # uv normalises the project/script name: lowercase, each run of ., _, -
    # collapsed to a single -; the module replaces - with _.
    SCRIPT_NAME="$(printf '%s' "$NAME" | tr '[:upper:]' '[:lower:]' | sed -E 's/[._-]+/-/g')"
    MODULE="${SCRIPT_NAME//-/_}"
    cp -R "$TEMPLATE/." "$NAME/"
    python3 - "$NAME" "$MODULE" "$SCRIPT_NAME" <<'PY'
import pathlib, sys

root = pathlib.Path(sys.argv[1])
module = sys.argv[2]
script = sys.argv[3]
for path in (root / ".vscode").glob("*.json"):
    text = path.read_text(encoding="utf-8")
    path.write_text(
        text.replace("{{MODULE}}", module).replace("{{NAME}}", script),
        encoding="utf-8",
    )

# uv init creates only __init__.py; add the guard for the Run CodeLens
# and a __main__.py for `python -m <module>` / "debug module" launch.
package = root / "src" / module
init = package / "__init__.py"
if init.is_file():
    text = init.read_text(encoding="utf-8")
    if "__name__" not in text:
        init.write_text(
            text.rstrip() + '\n\n\nif __name__ == "__main__":\n    main()\n',
            encoding="utf-8",
        )
main_py = package / "__main__.py"
if not main_py.exists():
    main_py.write_text(
        "from . import main\n\nif __name__ == \"__main__\":\n    main()\n",
        encoding="utf-8",
    )

tests = root / "tests"
tests.mkdir(exist_ok=True)
smoke = tests / "test_smoke.py"
if not smoke.exists():
    smoke.write_text(
        "import pytest\n\n"
        f"from {module} import main\n\n\n"
        "def test_main(capsys: pytest.CaptureFixture[str]) -> None:\n"
        "    main()\n"
        "    assert \"Hello\" in capsys.readouterr().out\n",
        encoding="utf-8",
    )
PY
    if (( OFFLINE )); then
      info "    offline: skipping uv add/uv sync"
    else
      ( cd "$NAME" && uv add --dev pytest ruff basedpyright debugpy --no-sync )
      if (( SYNC )); then
        ( cd "$NAME" && uv sync )
      fi
    fi
    echo
    info "Python project created: $NAME (module $MODULE)"
    info "  cd $NAME"
    info "  uv run $SCRIPT_NAME"
    info "  uv run python -m $MODULE"
    info "  uv run pytest / uv run ruff check . / uv run basedpyright ."
    info "  F6 = run, F5 = debug (debugpy from .venv/bin/python)"
    ;;
  c)
    mkdir -p "$NAME"
    cp -R "$TEMPLATE/." "$NAME/"
    echo
    info "C project created: $NAME"
    info "  cd $NAME"
    info "  open main.c, F6 = build and run, F5 = LLDB debug"
    ;;
  rust)
    require_tool cargo
    # Cargo package names cannot contain dots.
    CRATE="${NAME//./-}"
    cargo init --name "$CRATE" "$NAME"
    cp -R "$TEMPLATE/." "$NAME/"
    sed -i "s/{{NAME}}/$CRATE/g" "$NAME/.vscode/launch.json"
    echo
    info "Rust project created: $NAME (package $CRATE)"
    info "  cd $NAME"
    info "  cargo run / cargo test / cargo clippy"
    info "  F6 = run, F5 = LLDB debug, Ctrl+Shift+B = build"
    warn_missing_tools
    ;;
  go)
    require_tool go
    mkdir -p "$NAME"
    ( cd "$NAME" && go mod init "$NAME" )
    cp -R "$TEMPLATE/." "$NAME/"
    echo
    info "Go project created: $NAME (module $NAME)"
    info "  cd $NAME"
    info "  go run . / go test ./... / go vet ./..."
    info "  F6 = run, F5 = Delve debug, Ctrl+Shift+B = build into bin/"
    warn_missing_tools
    ;;
  bash)
    mkdir -p "$NAME"
    cp -R "$TEMPLATE/." "$NAME/"
    echo
    info "Bash project created: $NAME"
    info "  cd $NAME"
    info "  open main.sh, F6 = run, F5 = bashdb debug, Ctrl+Shift+B = bash -n + shellcheck"
    warn_missing_tools
    ;;
  *)
    mkdir -p "$NAME"
    cp -R "$TEMPLATE/." "$NAME/"
    info "$LANG project created: $NAME"
    ;;
esac
