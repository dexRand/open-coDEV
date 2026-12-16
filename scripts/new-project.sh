#!/usr/bin/env bash
# Create a project from the open-coDEV templates.
#
#   ./scripts/new-project.sh --lang c myapp
#   ./scripts/new-project.sh --lang python myapp
#
# Python uses `uv init` (official src/<name>/ layout), then adds dev dependencies.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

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

usage() {
  cat <<'EOF'
Usage: scripts/new-project.sh --lang <c|python> NAME [options]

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
[[ -d "$TEMPLATE" ]] || die "missing template: $TEMPLATE"

case "$LANG" in
  python)
    command -v uv >/dev/null 2>&1 || die "uv not found: install uv (https://docs.astral.sh/uv/)"
    uv init "$NAME" --author-from none --no-workspace
    MODULE="${NAME//-/_}"
    MODULE="${MODULE//./_}"
    cp -R "$TEMPLATE/." "$NAME/"
    python3 - "$NAME" "$MODULE" <<'PY'
import pathlib, sys

root = pathlib.Path(sys.argv[1])
module = sys.argv[2]
for path in (root / ".vscode").glob("*.json"):
    text = path.read_text(encoding="utf-8")
    path.write_text(
        text.replace("{{MODULE}}", module).replace("{{NAME}}", root.name),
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
    info "  uv run $NAME"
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
  *)
    mkdir -p "$NAME"
    cp -R "$TEMPLATE/." "$NAME/"
    info "$LANG project created: $NAME"
    ;;
esac
