#!/usr/bin/env bash
# Static and functional checks. Used locally and by GitHub Actions.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

export PYTHONDONTWRITEBYTECODE=1
# Run the same checks on WSL and plain Linux; WSL cases set it to 1 explicitly.
export OPEN_CODEV_WSL=0
# Do not depend on the OpenCode installed on the test machine; the
# "OpenCode version" section checks it with fake binaries.
export OPEN_CODEV_SKIP_OPENCODE_CHECK=1
TMP_HOME="$(mktemp -d)"
trap 'if [[ -n "${TMP_HOME:-}" ]]; then rm -rf "$TMP_HOME"; fi' EXIT

echo "==> shell syntax"
bash -n install.sh
bash -n scripts/new-project.sh
bash -n scripts/test.sh
bash -n scripts/mcp-toggle.sh
bash -n scripts/ocdeps
bash -n scripts/ocsecrets
bash -n scripts/ocdoctor
bash -n scripts/ocsmoke
bash -n scripts/ocupdate
for script in mcp/bin/*.sh; do
  bash -n "$script"
done
bash -n dotfiles/shell/bashrc.snippet
if command -v zsh >/dev/null 2>&1; then
  zsh -n dotfiles/shell/zshrc.snippet
else
  echo "    zsh not installed, skipping"
fi
if command -v fish >/dev/null 2>&1; then
  fish -n dotfiles/shell/fish.conf
else
  echo "    fish not installed, skipping"
fi

echo "==> fish secrets loader"
if command -v fish >/dev/null 2>&1; then
  FISH_HOME="$TMP_HOME/fish-secrets"
  mkdir -p "$FISH_HOME/.config/opencode" "$FISH_HOME/.config/fish/conf.d"
  cp dotfiles/shell/fish.conf "$FISH_HOME/.config/fish/conf.d/open-coDEV.fish"
  HOME="$FISH_HOME" python3 - "$FISH_HOME" <<'PY'
import os
import subprocess
import sys

home = sys.argv[1]
env = dict(os.environ, HOME=home)
long_value = "0123456789abcdef" * 64 + "'\"\\$HOME ~ end" + "tail" * 300
quotes_value = ("it's " * 100).rstrip()
values = {
    "FISH_APOSTROPHE": "it's",
    "FISH_DOLLAR": "a$b",
    "FISH_DQUOTE": 'x"y',
    "FISH_BACKSLASH": "back\\slash",
    "FISH_HOME_TEXT": "c$HOME",
    "FISH_TILDE": "~start",
    "FISH_SPACE": "sp ace",
    "FISH_LONG": long_value,
    "FISH_QUOTES": quotes_value,
}
for name, value in values.items():
    subprocess.run(
        ["python3", "scripts/secrets.py", "set", name, "--stdin"],
        input=value, text=True, env=env, check=True, stdout=subprocess.DEVNULL,
    )
PY
  # shellcheck disable=SC2016
  HOME="$FISH_HOME" XDG_CONFIG_HOME="$FISH_HOME/.config" \
    fish --interactive --command='printf "%s\t%s\n" FISH_APOSTROPHE "$FISH_APOSTROPHE" FISH_DOLLAR "$FISH_DOLLAR" FISH_DQUOTE "$FISH_DQUOTE" FISH_BACKSLASH "$FISH_BACKSLASH" FISH_HOME_TEXT "$FISH_HOME_TEXT" FISH_TILDE "$FISH_TILDE" FISH_SPACE "$FISH_SPACE" FISH_LONG "$FISH_LONG" FISH_QUOTES "$FISH_QUOTES"' \
    > "$FISH_HOME/values.txt"
  python3 - "$FISH_HOME/values.txt" <<'PY'
import sys

long_value = "0123456789abcdef" * 64 + "'\"\\$HOME ~ end" + "tail" * 300
quotes_value = ("it's " * 100).rstrip()
expected = {
    "FISH_APOSTROPHE": "it's",
    "FISH_DOLLAR": "a$b",
    "FISH_DQUOTE": 'x"y',
    "FISH_BACKSLASH": "back\\slash",
    "FISH_HOME_TEXT": "c$HOME",
    "FISH_TILDE": "~start",
    "FISH_SPACE": "sp ace",
    "FISH_LONG": long_value,
    "FISH_QUOTES": quotes_value,
}
with open(sys.argv[1], encoding="utf-8") as handle:
    lines = handle.read().splitlines()
actual = {}
for line in lines:
    name, value = line.split("\t", 1)
    actual[name] = value
assert actual == expected, actual
assert len(actual["FISH_LONG"]) >= 2000, len(actual["FISH_LONG"])
PY
  FISH_HAND="$TMP_HOME/fish-hand-written"
  mkdir -p "$FISH_HAND/.config/opencode" "$FISH_HAND/.config/fish/conf.d"
  cp dotfiles/shell/fish.conf "$FISH_HAND/.config/fish/conf.d/open-coDEV.fish"
  # shellcheck disable=SC2016,SC2088
  for form in '"$HOME/x"' '$HOME/x' '~/x'; do
    printf 'K=%s\n' "$form" > "$FISH_HAND/.config/opencode/secrets.env"
    # shellcheck disable=SC2016
    HOME="$FISH_HAND" XDG_CONFIG_HOME="$FISH_HAND/.config" \
      fish --interactive --command='printf "%s" "$K"' > "$FISH_HAND/value.txt"
    if [[ "$(cat "$FISH_HAND/value.txt")" != "$FISH_HAND/x" ]]; then
      echo "    fish did not expand: K=$form"
      exit 1
    fi
  done
  cat > "$FISH_HAND/.config/opencode/secrets.env" <<EOF
K_SINGLE='\$HOME/x'
K_NOEXEC=\$(touch $FISH_HAND/pwned)
K_BACKTICK=\`touch $FISH_HAND/pwned-backtick\`
K_PAREN=(touch $FISH_HAND/pwned-paren)
export K_EXPORT="ex port"
K_JOIN='a'"'"'b'" c"
K_EMPTY=
K_EMPTY_SQ=''
K_EMPTY_DQ=""
K_DASH=-foo
K_TILDE_ALONE=~
K_UNSET=\$OPEN_CODEV_FISH_UNSET_57
K_UNSET_BRACED=\${OPEN_CODEV_FISH_UNSET_57}/x
K_BRACED=\${HOME}/x
K_BRACED_DQ="\${HOME}/x"
K_BRACED_ALONE=\${HOME}
K_BRACED_TWICE=\${HOME}\${HOME}
K_ESCAPE="a\"b"
K_ADJ1='a''b'
K_ADJ2=''a
K_ADJ3='it'"'"'s it'"'"'s'

# comment
not an assignment
1BAD=x
INVALID-KEY=y
EOF
  cat >> "$FISH_HAND/.config/opencode/secrets.env" <<'EOF'
K_UNQ_BS1=a\b
K_UNQ_BS2=a\tb
K_UNQ_BS3=a\nb
K_UNQ_PATH=C:\Users\name
K_UNQ_BSBS=a\\b
K_UNQ_SPACE=a\ b
K_UNQ_DOLLAR=a\$b
K_UNQ_DQ=a\"b
K_UNQ_SQ=a\'b
K_UNQ_BT=a\`b
EOF
  printf 'K_UNQ_ENDSPACE=a\\ \n' >> "$FISH_HAND/.config/opencode/secrets.env"
  # shellcheck disable=SC2016
  # TERM: without it (CI containers) fish prints warnings on stderr.
  env -u OPEN_CODEV_FISH_UNSET_57 -u XDG_CONFIG_HOME TERM=dumb HOME="$FISH_HAND" \
    fish --interactive --command='printf "%s\t%s\n" K_SINGLE "$K_SINGLE" K_NOEXEC "$K_NOEXEC" K_BACKTICK "$K_BACKTICK" K_PAREN "$K_PAREN" K_EXPORT "$K_EXPORT" K_JOIN "$K_JOIN" K_EMPTY "$K_EMPTY" K_EMPTY_SQ "$K_EMPTY_SQ" K_EMPTY_DQ "$K_EMPTY_DQ" K_DASH "$K_DASH" K_TILDE_ALONE "$K_TILDE_ALONE" K_UNSET "$K_UNSET" K_UNSET_BRACED "$K_UNSET_BRACED" K_BRACED "$K_BRACED" K_BRACED_DQ "$K_BRACED_DQ" K_BRACED_ALONE "$K_BRACED_ALONE" K_BRACED_TWICE "$K_BRACED_TWICE" K_ESCAPE "$K_ESCAPE" K_ADJ1 "$K_ADJ1" K_ADJ2 "$K_ADJ2" K_ADJ3 "$K_ADJ3" K_UNQ_BS1 "$K_UNQ_BS1" K_UNQ_BS2 "$K_UNQ_BS2" K_UNQ_BS3 "$K_UNQ_BS3" K_UNQ_PATH "$K_UNQ_PATH" K_UNQ_BSBS "$K_UNQ_BSBS" K_UNQ_SPACE "$K_UNQ_SPACE" K_UNQ_DOLLAR "$K_UNQ_DOLLAR" K_UNQ_DQ "$K_UNQ_DQ" K_UNQ_SQ "$K_UNQ_SQ" K_UNQ_BT "$K_UNQ_BT" K_UNQ_ENDSPACE "$K_UNQ_ENDSPACE"; if set -q 1BAD; echo INVALID_1BAD; end; if set -q INVALID-KEY; echo INVALID_KEY; end; true' \
    > "$FISH_HAND/literals.txt" 2> "$FISH_HAND/stderr.txt"
  if [[ -s "$FISH_HAND/stderr.txt" ]]; then
    echo "    fish reported errors loading secrets.env"
    cat "$FISH_HAND/stderr.txt"
    exit 1
  fi
  python3 - "$FISH_HAND/literals.txt" "$FISH_HAND" <<'PY'
import pathlib
import sys

home = sys.argv[2]
lines = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8").splitlines()
expected = {
    "K_SINGLE": "$HOME/x",
    "K_NOEXEC": f"$(touch {home}/pwned)",
    "K_BACKTICK": f"`touch {home}/pwned-backtick`",
    "K_PAREN": f"(touch {home}/pwned-paren)",
    "K_EXPORT": "ex port",
    "K_JOIN": "a'b c",
    "K_EMPTY": "",
    "K_EMPTY_SQ": "",
    "K_EMPTY_DQ": "",
    "K_DASH": "-foo",
    "K_TILDE_ALONE": home,
    "K_UNSET": "",
    "K_UNSET_BRACED": "/x",
    "K_BRACED": f"{home}/x",
    "K_BRACED_DQ": f"{home}/x",
    "K_BRACED_ALONE": home,
    "K_BRACED_TWICE": f"{home}{home}",
    "K_ESCAPE": 'a"b',
    "K_ADJ1": "ab",
    "K_ADJ2": "a",
    "K_ADJ3": "it's it's",
    "K_UNQ_BS1": "ab",
    "K_UNQ_BS2": "atb",
    "K_UNQ_BS3": "anb",
    "K_UNQ_PATH": "C:Usersname",
    "K_UNQ_BSBS": "a\\b",
    "K_UNQ_SPACE": "a b",
    "K_UNQ_ENDSPACE": "a ",
    "K_UNQ_DOLLAR": "a$b",
    "K_UNQ_DQ": 'a"b',
    "K_UNQ_SQ": "a'b",
    "K_UNQ_BT": "a`b",
}
actual = {}
for line in lines:
    assert not line.startswith("INVALID_"), line
    name, value = line.split("\t", 1)
    actual[name] = value
assert actual == expected, actual
for name in ("pwned", "pwned-backtick", "pwned-paren"):
    assert not pathlib.Path(home, name).exists(), f"command substitution ran: {name}"
PY
else
  echo "    fish not installed, skipping"
fi

echo "==> executable bits"
# ruff checks this too (EXE001), but not on WSL.
for file in install.sh scripts/* mcp/bin/*; do
  if [[ -f "$file" && ! -x "$file" && "$(head -c 2 "$file")" == "#!" ]]; then
    echo "    not executable: $file (chmod +x)"
    exit 1
  fi
done

echo "==> shellcheck"
if command -v shellcheck >/dev/null 2>&1; then
  shellcheck -x install.sh scripts/new-project.sh scripts/test.sh scripts/mcp-toggle.sh scripts/ocdeps scripts/ocsecrets scripts/ocdoctor scripts/ocsmoke scripts/ocupdate mcp/bin/*.sh
else
  echo "    shellcheck not installed, skipping"
fi

echo "==> ruff"
if command -v ruff >/dev/null 2>&1; then
  ruff check --no-cache scripts
else
  echo "    ruff not installed, skipping"
fi

echo "==> python syntax"
python3 - <<'PY'
import glob

for path in sorted(glob.glob("scripts/*.py")):
    with open(path, encoding="utf-8") as handle:
        compile(handle.read(), path, "exec")
print("    python syntax OK")
PY

echo "==> JSON / JSONC"
python3 - <<'PY'
import glob
import json
import sys

sys.path.insert(0, "scripts")
from oc_lib import load_jsonc

json_files = (
    glob.glob("languages/*/language.json")
    + glob.glob("languages/*/settings.json")
    + [
        "settings.template.json",
        "settings.defaults.json",
        "skills/catalog.json",
        "mcp/catalog.json",
        "local-extension/opencode-chat/package.json",
        "local-extension/opencode-add-to-chat/package.json",
        "local-extension/opencode-python-debug/package.json",
        "local-extension/open-codev-shop/package.json",
    ]
    + glob.glob("local-extension/open-codev-shop/catalog/*.json")
)
for path in json_files:
    with open(path, encoding="utf-8") as handle:
        json.load(handle)

jsonc_files = (
    glob.glob("languages/*/snippets/*.json")
    + ["dotfiles/opencode-privacy.jsonc", "keybindings.json"]
)
for path in jsonc_files:
    load_jsonc(path)

print("    JSON / JSONC OK")
PY

echo "==> README links"
python3 - <<'PY'
import pathlib
import re
import sys

files = [pathlib.Path("README.md"), pathlib.Path("README.it.md")]
files += sorted(pathlib.Path("docs").rglob("*.md"))
for path in files:
    text = path.read_text(encoding="utf-8")
    links = re.findall(r"\]\(([^)]+)\)", text)
    links += re.findall(r'(?:src|href)="([^"]+)"', text)
    for link in links:
        if link.startswith(("http://", "https://", "#", "mailto:")):
            continue
        target = link.split("#", 1)[0]
        if not target or target.startswith("/"):
            continue
        if not (path.parent / target).resolve().exists():
            print(f"    {path}: missing link: {link}")
            sys.exit(1)
print("    README/docs links OK")
PY

echo "==> skill dry-run"
SKILL_DEST="$TMP_HOME/skills"
SKILL_LOCK="$TMP_HOME/skills.lock.json"
python3 scripts/install_skills.py install --ids find-skills --dest "$SKILL_DEST" --lock "$SKILL_LOCK" --dry-run >/dev/null
if [[ -e "$SKILL_DEST" || -e "$SKILL_LOCK" ]]; then
  echo "    skill dry-run wrote files"
  exit 1
fi

echo "==> CLI lists"
./install.sh --list-langs >/dev/null
./install.sh --list-skills >/dev/null
./install.sh --list-mcp >/dev/null

echo "==> MCP dry-run does not write"
HOME="$TMP_HOME" ./install.sh --dry-run --skip-extensions --skip-skills --skip-shell --with-mcp context7 >/dev/null
HOME="$TMP_HOME" ./install.sh --dry-run --skip-extensions --skip-skills --skip-shell --with-mcp filesystem >/dev/null
if [[ -e "$TMP_HOME/.config/opencode/opencode.jsonc" ]]; then
  echo "    MCP dry-run wrote the config"
  exit 1
fi
HOME="$TMP_HOME" python3 scripts/deps.py status >/dev/null
HOME="$TMP_HOME" python3 scripts/secrets.py list >/dev/null
printf 'secret_via_stdin_12345\n' | HOME="$TMP_HOME" python3 scripts/secrets.py set TEST_STDIN --stdin >/dev/null
HOME="$TMP_HOME" python3 scripts/secrets.py check TEST_STDIN >/dev/null
python3 scripts/install_mcp.py list --json >/dev/null
HOME="$TMP_HOME" ./install.sh --mcp-only --with-mcp context7 --dry-run >/dev/null
if [[ -e "$TMP_HOME/.config/opencode/opencode.jsonc" ]]; then
  echo "    MCP-only dry-run wrote the config"
  exit 1
fi

# Readers undo shlex.quote and accept the existing quoting forms (issue #70).
APOS_HOME="$TMP_HOME/apos-home"
mkdir -p "$APOS_HOME/.config/opencode" "$APOS_HOME/Ann's docs" "$APOS_HOME/b"
printf '%s\n' "$APOS_HOME/Ann's docs:$APOS_HOME/b" | \
  HOME="$APOS_HOME" python3 scripts/secrets.py set OPENCODE_MCP_FS_DIRS --stdin >/dev/null
echo x > "$APOS_HOME/Ann's docs/kc"
printf '%s\n' "$APOS_HOME/Ann's docs/kc" | \
  HOME="$APOS_HOME" python3 scripts/secrets.py set KUBECONFIG --stdin >/dev/null
HOME="$APOS_HOME" python3 scripts/install_mcp.py list --json >"$APOS_HOME/list.json"
HOME="$APOS_HOME" python3 scripts/install_mcp.py list >"$APOS_HOME/list.txt"
cat > "$APOS_HOME/quoted.env" <<'ENV'
PLAIN=value
DOUBLE="value"
SINGLE='value'
PATHS="$HOME/a:$HOME/b"
ENV
python3 - "$APOS_HOME" <<'PY'
import json
import os
import sys

home = sys.argv[1]
entries = json.load(open(os.path.join(home, "list.json"), encoding="utf-8"))
filesystem = next(item for item in entries if item["id"] == "filesystem")
folders = os.path.join(home, "Ann's docs") + os.pathsep + os.path.join(home, "b")
assert filesystem["settings"]["folders"] == folders, filesystem
kubernetes = next(item for item in entries if item["id"] == "kubernetes")
assert "kubeconfig" not in kubernetes["missing"], kubernetes
text = open(os.path.join(home, "list.txt"), encoding="utf-8").read()
line = next(line for line in text.splitlines() if "kubernetes" in line)
assert "kubeconfig" not in line, line
sys.path.insert(0, "scripts")
import doctor
import install_mcp
import mcp_smoke
import secrets

path = os.path.join(home, "quoted.env")
want = {"PLAIN": "value", "DOUBLE": "value", "SINGLE": "value", "PATHS": "$HOME/a:$HOME/b"}
secrets.SECRETS = path
assert secrets.read_values() == want, secrets.read_values()
assert install_mcp.read_secrets(path) == want, install_mcp.read_secrets(path)
assert doctor.read_env(path) == want, doctor.read_env(path)
assert mcp_smoke.read_env_file(path) == want, mcp_smoke.read_env_file(path)
print("    secrets readers OK")
PY
# ocsecrets and ocdoctor start from the bin copies without oc_lib.py.
BIN_HOME="$TMP_HOME/bin-home"
mkdir -p "$BIN_HOME/.config/opencode/bin"
install -m 755 scripts/secrets.py "$BIN_HOME/.config/opencode/bin/open-codev-secrets.py"
install -m 755 scripts/doctor.py "$BIN_HOME/.config/opencode/bin/open-codev-doctor.py"
install -m 755 scripts/ocsecrets "$BIN_HOME/.config/opencode/bin/ocsecrets"
install -m 755 scripts/ocdoctor "$BIN_HOME/.config/opencode/bin/ocdoctor"
HOME="$BIN_HOME" "$BIN_HOME/.config/opencode/bin/ocsecrets" list >/dev/null
HOME="$BIN_HOME" "$BIN_HOME/.config/opencode/bin/ocdoctor" --help >/dev/null
echo "    bin commands OK"

echo "==> doctor"
if HOME="$TMP_HOME" python3 scripts/doctor.py --no-network --json >"$TMP_HOME/doctor.json"; then
  echo "    expected doctor to report the missing config"
  exit 1
fi
python3 - "$TMP_HOME/doctor.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    report = json.load(handle)
assert report["checks"], "doctor produced no checks"
assert report["summary"]["error"] >= 1, "doctor did not flag the missing config"
print("    doctor output OK")
PY
# Cold OpenCode service: the MCP list is empty, then pending, then connected.
COLD="$TMP_HOME/cold-mcp"
mkdir -p "$COLD/bin" "$COLD/home/.config/opencode"
cat > "$COLD/bin/opencode" <<'SH'
#!/bin/sh
case "$1 $2" in
  "mcp list"|"api GET") ;;
  *) echo 2.5.1; exit 0 ;;
esac
echo x >> "$COLD_CALLS"
case "$(wc -l < "$COLD_CALLS" | tr -d ' ')" in
  1) state="" ;;
  2) state=pending ;;
  *) state=connected ;;
esac
[ -n "$COLD_EMPTY" ] && state=""
if [ "$1" = api ]; then
  [ -n "$state" ] && row="{\"name\": \"context7\", \"status\": {\"status\": \"$state\"}}"
  echo "{\"data\": [$row]}"
elif [ -n "$state" ]; then
  echo "* context7  $state"
else
  echo "No MCP servers configured"
fi
SH
chmod +x "$COLD/bin/opencode"
export COLD_CALLS="$COLD/calls"
cold_doctor() {
  rm -f "$COLD_CALLS"
  PATH="$COLD/bin:$PATH" HOME="$COLD/home" python3 scripts/doctor.py --no-network --json || true
}
echo '{"mcp": {"servers": {"context7": {"type": "remote", "url": "http://127.0.0.1:1"}}}}' \
  > "$COLD/home/.config/opencode/opencode.jsonc"
cold_doctor > "$COLD/one.json"
rm -f "$COLD_CALLS"
PATH="$COLD/bin:$PATH" bash scripts/mcp-toggle.sh status > "$COLD/ocmcp.txt"
grep -Eq 'context7 +connected' "$COLD/ocmcp.txt"
rm -f "$COLD_CALLS"
grep -q 'no MCP configured' < <(COLD_EMPTY=1 PATH="$COLD/bin:$PATH" bash scripts/mcp-toggle.sh status)
echo '{}' > "$COLD/home/.config/opencode/opencode.jsonc"
cold_doctor > "$COLD/none.json"
[[ "$(wc -l < "$COLD_CALLS")" -eq 1 ]]
python3 - "$COLD/one.json" "$COLD/none.json" <<'PY'
import json
import sys


def mcp(path):
    checks = json.load(open(path, encoding="utf-8"))["checks"]
    return next((c["status"], c["message"]) for c in checks if c["name"] == "mcp")


assert mcp(sys.argv[1]) == ("ok", "1 connected"), mcp(sys.argv[1])
assert mcp(sys.argv[2]) == ("info", "no servers configured"), mcp(sys.argv[2])
print("    MCP status on a cold service OK")
PY

echo "==> mcp toggle restart"
MCP_RESTART="$TMP_HOME/mcp-restart"
mkdir -p "$MCP_RESTART/bin" "$MCP_RESTART/home"
cat > "$MCP_RESTART/bin/opencode" <<'SH'
#!/bin/sh
set -eu
exec python3 - "$FAKE_MCP_STATE" "$FAKE_MCP_CALLS" "${FAKE_MCP_FAIL:-}" "$@" <<'PY'
import json
import sys

state_path, calls_path, fail, *args = sys.argv[1:]
with open(state_path, encoding="utf-8") as handle:
    states = json.load(handle)
if args[:3] == ["api", "GET", "/api/mcp"]:
    rows = [{"name": name, "status": {"status": status}} for name, status in states.items()]
    print(json.dumps({"data": rows}))
    raise SystemExit(0)
if len(args) == 3 and args[0] == "api" and args[1] == "POST":
    parts = args[2].split("/")
    action, name = parts[-1], parts[-2]
    if action not in ("connect", "disconnect") or name not in states:
        raise SystemExit(2)
    if fail == f"{action} {name}":
        raise SystemExit(1)
    with open(calls_path, "a", encoding="utf-8") as handle:
        handle.write(f"{action} {name}\n")
    states[name] = "connected" if action == "connect" else "disabled"
    with open(state_path, "w", encoding="utf-8") as handle:
        json.dump(states, handle)
    raise SystemExit(0)
print("2.5.1")
PY
SH
chmod +x "$MCP_RESTART/bin/opencode"
RESTART_STATE="$MCP_RESTART/state.json"
RESTART_CALLS="$MCP_RESTART/calls"
mcp_toggle() {
  PATH="$MCP_RESTART/bin:$PATH" HOME="$MCP_RESTART/home" \
    FAKE_MCP_STATE="$RESTART_STATE" FAKE_MCP_CALLS="$RESTART_CALLS" \
    bash scripts/mcp-toggle.sh "$@"
}
mcp_setup() {
  printf '%s\n' "$1" > "$RESTART_STATE"
  : > "$RESTART_CALLS"
}
mcp_expect() {
  python3 - "$RESTART_STATE" "$RESTART_CALLS" "$1" "$2" <<'PY'
import json
import sys

state_path, calls_path, want_calls, want_state = sys.argv[1:]
calls = [line.split() for line in open(calls_path, encoding="utf-8") if line.strip()]
assert calls == json.loads(want_calls), calls
state = json.load(open(state_path, encoding="utf-8"))
assert state == json.loads(want_state), state
PY
}
mcp_setup '{"github": "connected", "context7": "connected", "browser": "connected"}'
mcp_toggle restart github >/dev/null
mcp_expect \
  '[["disconnect", "github"], ["connect", "github"]]' \
  '{"github": "connected", "context7": "connected", "browser": "connected"}'
mcp_setup '{"github": "connected", "context7": "connected", "browser": "connected"}'
if mcp_toggle restart githb >"$MCP_RESTART/out" 2>"$MCP_RESTART/err"; then
  echo "    expected restart with an unknown MCP to fail"
  exit 1
fi
grep -qx 'warning: unknown MCP: githb' "$MCP_RESTART/err"
mcp_expect \
  '[]' \
  '{"github": "connected", "context7": "connected", "browser": "connected"}'
mcp_setup '{"github": "connected", "context7": "disabled", "browser": "connected"}'
mcp_toggle restart context7 >/dev/null
mcp_expect \
  '[["connect", "context7"]]' \
  '{"github": "connected", "context7": "connected", "browser": "connected"}'
mcp_setup '{"github": "connected", "context7": "connected", "browser": "disabled"}'
mcp_toggle restart >/dev/null
mcp_expect \
  '[["disconnect", "github"], ["disconnect", "context7"], ["connect", "github"], ["connect", "context7"], ["connect", "browser"]]' \
  '{"github": "connected", "context7": "connected", "browser": "connected"}'
mcp_setup '{"github": "connected", "context7": "connected", "browser": "connected"}'
if mcp_toggle restart github nope >"$MCP_RESTART/out" 2>"$MCP_RESTART/err"; then
  echo "    expected restart with a mixed unknown MCP to fail"
  exit 1
fi
grep -qx 'warning: unknown MCP: nope' "$MCP_RESTART/err"
mcp_expect \
  '[]' \
  '{"github": "connected", "context7": "connected", "browser": "connected"}'
mcp_setup '{"github": "connected", "context7": "connected", "browser": "connected"}'
mcp_toggle restart github github >/dev/null
mcp_expect \
  '[["disconnect", "github"], ["connect", "github"]]' \
  '{"github": "connected", "context7": "connected", "browser": "connected"}'
mcp_setup '{"github": "connected", "context7": "connected", "browser": "connected"}'
if FAKE_MCP_FAIL='disconnect github' mcp_toggle restart github >/dev/null 2>"$MCP_RESTART/err"; then
  echo "    expected restart to fail when disconnect fails"
  exit 1
fi
mcp_expect \
  '[]' \
  '{"github": "connected", "context7": "connected", "browser": "connected"}'
mcp_setup '{"github": "connected", "context7": "connected", "browser": "connected"}'
if FAKE_MCP_FAIL='connect github' mcp_toggle restart github >/dev/null 2>"$MCP_RESTART/err"; then
  echo "    expected restart to fail when connect fails"
  exit 1
fi
mcp_expect \
  '[["disconnect", "github"]]' \
  '{"github": "disabled", "context7": "connected", "browser": "connected"}'
mcp_setup '{"github": "connected", "context7": "disabled", "browser": "connected"}'
if FAKE_MCP_FAIL='connect context7' mcp_toggle restart context7 >/dev/null 2>"$MCP_RESTART/err"; then
  echo "    expected restart to fail when connecting a disabled server fails"
  exit 1
fi
mcp_expect \
  '[]' \
  '{"github": "connected", "context7": "disabled", "browser": "connected"}'
echo "    restart calls and states OK"

echo "==> mcp smoke"
SMOKE_HOME="$TMP_HOME/smoke"
mkdir -p "$SMOKE_HOME"
cat > "$SMOKE_HOME/fake_mcp.py" <<'PY'
import json
import sys

fail = "fail" in sys.argv
for line in sys.stdin:
    message = json.loads(line)
    method = message.get("method")
    if method == "initialize":
        print(json.dumps({
            "jsonrpc": "2.0",
            "id": message["id"],
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "serverInfo": {"name": "fake", "version": "1"},
            },
        }), flush=True)
    elif method == "tools/call":
        if fail:
            result = {"isError": True, "content": [{"type": "text", "text": "fake failure"}]}
        else:
            result = {"content": [{"type": "text", "text": "ok"}]}
        print(json.dumps({"jsonrpc": "2.0", "id": message["id"], "result": result}), flush=True)
PY
cat > "$SMOKE_HOME/config.jsonc" <<JSON
{"mcp": {"servers": {"filesystem": {"type": "local", "command": ["python3", "$SMOKE_HOME/fake_mcp.py"]}, "context7": {"type": "remote", "url": "http://127.0.0.1:1"}}}}
JSON
printf '{"managed": {}}' > "$SMOKE_HOME/manifest.json"
: > "$SMOKE_HOME/secrets.env"
python3 scripts/mcp_smoke.py --config "$SMOKE_HOME/config.jsonc" \
  --manifest "$SMOKE_HOME/manifest.json" --secrets "$SMOKE_HOME/secrets.env" \
  --only filesystem --timeout 5 --json > "$SMOKE_HOME/ok.json"
python3 - "$SMOKE_HOME/ok.json" <<'PY'
import json
import sys

report = json.load(open(sys.argv[1], encoding="utf-8"))
assert report["summary"]["ok"] == 1, report
assert report["results"][0]["server"] == "filesystem"
PY
python3 scripts/mcp_smoke.py --config "$SMOKE_HOME/config.jsonc" \
  --manifest "$SMOKE_HOME/manifest.json" --secrets "$SMOKE_HOME/secrets.env" \
  --only context7 --no-network --json > "$SMOKE_HOME/skip.json"
python3 - "$SMOKE_HOME/skip.json" <<'PY'
import json
import sys

report = json.load(open(sys.argv[1], encoding="utf-8"))
assert report["summary"]["skipped"] == 1, report
assert report["results"][0]["detail"] == "--no-network"
PY
cat > "$SMOKE_HOME/config-fail.jsonc" <<JSON
{"mcp": {"servers": {"filesystem": {"type": "local", "command": ["python3", "$SMOKE_HOME/fake_mcp.py", "fail"]}}}}
JSON
if python3 scripts/mcp_smoke.py --config "$SMOKE_HOME/config-fail.jsonc" \
  --manifest "$SMOKE_HOME/manifest.json" --secrets "$SMOKE_HOME/secrets.env" \
  --only filesystem --timeout 5 --json > "$SMOKE_HOME/fail.json"; then
  echo "    expected smoke test failure"
  exit 1
fi
python3 - "$SMOKE_HOME/fail.json" <<'PY'
import json
import sys

report = json.load(open(sys.argv[1], encoding="utf-8"))
assert report["summary"]["failed"] == 1, report
assert "fake failure" in report["results"][0]["detail"]
PY
cat > "$SMOKE_HOME/env_test.py" <<'PY'
import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

work = sys.argv[1]
secret = "ctx7-smoke-good-key-123456"
state = {
    "expected": {},
    "seen": {},
    "requests": 0,
    "echo": False,
    "reason": "invalid credentials",
}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        state["requests"] += 1
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length)
        for name, value in state["expected"].items():
            state["seen"][name] = self.headers.get(name)
            if self.headers.get(name) != value:
                if state["echo"]:
                    received = self.headers.get(name) or ""
                    payload = json.dumps({"error": f"invalid api key {received}"}).encode()
                else:
                    payload = json.dumps({"error": state["reason"]}).encode()
                self.send_response(401)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return
        message = json.loads(body.decode("utf-8"))
        if message.get("method", "").startswith("notifications/"):
            self.send_response(202)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if message.get("method") == "initialize":
            result = {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "serverInfo": {"name": "fake", "version": "1"},
            }
        else:
            result = {"content": [{"type": "text", "text": "ok"}]}
        payload = json.dumps({"jsonrpc": "2.0", "id": message.get("id"), "result": result}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_address[1]}/mcp"

secrets_path = os.path.join(work, "env-secrets.env")
with open(secrets_path, "w", encoding="utf-8") as handle:
    handle.write(f"CONTEXT7_API_KEY={secret}\n")

home = os.path.join(work, "env-home")
config = os.path.join(home, ".config", "opencode", "opencode.jsonc")
manifest = os.path.join(home, ".config", "opencode", "mcp-managed.json")
bindir = os.path.join(home, ".config", "opencode", "mcp")
install_env = os.environ.copy()
install_env["HOME"] = home
subprocess.run(
    [
        "python3", "scripts/install_mcp.py", "install",
        "--with-mcp", "context7", "--no-deps", "--non-interactive",
        "--config", config, "--manifest", manifest,
        "--secrets", secrets_path, "--bin", bindir,
    ],
    env=install_env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
)
with open(config, encoding="utf-8") as handle:
    installed = json.load(handle)
server_cfg = installed["mcp"]["servers"]["context7"]
assert server_cfg["headers"] == {"CONTEXT7_API_KEY": "{env:CONTEXT7_API_KEY}"}, server_cfg
server_cfg["url"] = url

smoke_env = os.environ.copy()
smoke_env["HOME"] = home
smoke_env["CONTEXT7_API_KEY"] = "ctx7-wrong-process-key"
smoke_env["SMOKE_PROC_TOKEN"] = "proc-only-value"
smoke_env["SMOKE_PROC_ONLY"] = "plain-setting-value-123"


def write_config(name, server):
    path = os.path.join(work, name)
    with open(path, "w", encoding="utf-8") as handle:
        json.dump({"mcp": {"servers": {"context7": server}}}, handle)
    return path


def invoke_smoke(config_path, only="context7", timeout="5"):
    return subprocess.run(
        [
            "python3", "scripts/mcp_smoke.py",
            "--config", config_path, "--manifest", manifest,
            "--secrets", secrets_path, "--only", only, "--timeout", timeout, "--json",
        ],
        env=smoke_env, capture_output=True, text=True,
    )


def run_smoke(config_path, only="context7"):
    proc = invoke_smoke(config_path, only)
    output = proc.stdout + proc.stderr
    assert secret not in output, "resolved secret leaked into smoke output"
    assert proc.returncode == 0, (proc.returncode, output)
    report = json.loads(proc.stdout)
    assert report["summary"]["ok"] == 1, report
    return report


installed_path = os.path.join(work, "env-installed.jsonc")
with open(installed_path, "w", encoding="utf-8") as handle:
    json.dump(installed, handle)

# install_mcp.py writes {env:CONTEXT7_API_KEY}; secrets.env wins over process env.
state["expected"] = {"CONTEXT7_API_KEY": secret}
run_smoke(installed_path)
assert state["seen"].get("CONTEXT7_API_KEY") == secret, "header did not carry the secret"
assert state["requests"] > 0

# Placeholder inside a longer header value.
bearer = write_config(
    "env-bearer.json",
    {"type": "remote", "url": url, "headers": {"Authorization": "Bearer {env:CONTEXT7_API_KEY}"}},
)
state["expected"] = {"Authorization": f"Bearer {secret}"}
run_smoke(bearer)
assert state["seen"].get("Authorization") == f"Bearer {secret}", "Bearer header mismatch"

# Legacy ${env:NAME} form still works.
legacy = write_config(
    "env-legacy.json",
    {"type": "remote", "url": url, "headers": {"CONTEXT7_API_KEY": "${env:CONTEXT7_API_KEY}"}},
)
state["expected"] = {"CONTEXT7_API_KEY": secret}
run_smoke(legacy)
assert state["seen"].get("CONTEXT7_API_KEY") == secret, "legacy header mismatch"

# Placeholder inside a longer environment entry, plus process-env fallback.
fake_env = os.path.join(work, "fake_env_mcp.py")
with open(fake_env, "w", encoding="utf-8") as handle:
    handle.write(
        "import json, os, sys\n"
        f"if os.environ.get('SMOKE_TOKEN') != {'Bearer ' + secret!r}:\n"
        "    sys.stderr.write('token mismatch\\n'); sys.exit(1)\n"
        "if os.environ.get('PROC_TOKEN') != 'proc-only-value':\n"
        "    sys.stderr.write('proc token mismatch\\n'); sys.exit(1)\n"
        "for line in sys.stdin:\n"
        "    message = json.loads(line)\n"
        "    if message.get('method') == 'initialize':\n"
        "        print(json.dumps({'jsonrpc': '2.0', 'id': message['id'], 'result': {'protocolVersion': '2024-11-05', 'capabilities': {}, 'serverInfo': {'name': 'fake', 'version': '1'}}}), flush=True)\n"
        "    elif message.get('method') == 'tools/call':\n"
        "        print(json.dumps({'jsonrpc': '2.0', 'id': message['id'], 'result': {'content': [{'type': 'text', 'text': 'ok'}]}}), flush=True)\n"
    )
env_config = os.path.join(work, "env-local.json")
with open(env_config, "w", encoding="utf-8") as handle:
    json.dump(
        {"mcp": {"servers": {"filesystem": {
            "type": "local",
            "command": ["python3", fake_env],
            "environment": {
                "SMOKE_TOKEN": "Bearer {env:CONTEXT7_API_KEY}",
                "PROC_TOKEN": "{env:SMOKE_PROC_TOKEN}",
            },
        }}}},
        handle,
    )
run_smoke(env_config, only="filesystem")

# 401 body echoing the resolved header must not leak the secret.
echo_config = write_config(
    "env-echo.json",
    {"type": "remote", "url": url, "headers": {"CONTEXT7_API_KEY": "{env:CONTEXT7_API_KEY}"}},
)
state["echo"] = True
state["expected"] = {"CONTEXT7_API_KEY": "force-unauthorized"}
proc = invoke_smoke(echo_config)
state["echo"] = False
combined = proc.stdout + proc.stderr
assert proc.returncode == 1, proc.returncode
assert secret not in combined, "resolved secret leaked into smoke output"
report = json.loads(proc.stdout)
assert report["summary"]["failed"] == 1, report
detail = report["results"][0]["detail"]
assert "***" in detail, detail
assert secret not in detail, "resolved secret leaked into JSON detail"

# Local stderr echoing resolved environment entries must be redacted.
fake_leak = os.path.join(work, "fake_leak_mcp.py")
with open(fake_leak, "w", encoding="utf-8") as handle:
    handle.write(
        "import os, sys\n"
        "sys.stderr.write(os.environ.get('SMOKE_TOKEN', '') + ' ' + os.environ.get('PROC_TOKEN', '') + '\\n')\n"
        "sys.stderr.flush()\n"
        "sys.exit(1)\n"
    )
leak_config = os.path.join(work, "env-leak-local.json")
with open(leak_config, "w", encoding="utf-8") as handle:
    json.dump(
        {"mcp": {"servers": {"filesystem": {
            "type": "local",
            "command": ["python3", fake_leak],
            "environment": {
                "SMOKE_TOKEN": "{env:CONTEXT7_API_KEY}",
                "PROC_TOKEN": "{env:SMOKE_PROC_TOKEN}",
            },
        }}}},
        handle,
    )
proc = invoke_smoke(leak_config, only="filesystem", timeout="1")
combined = proc.stdout + proc.stderr
assert proc.returncode == 1, proc.returncode
assert secret not in combined and "proc-only-value" not in combined, "local stderr leaked"
report = json.loads(proc.stdout)
assert report["summary"]["failed"] == 1, report
detail = report["results"][0]["detail"]
assert "***" in detail, detail
assert secret not in detail and "proc-only-value" not in detail, "detail leaked"

# Single pass, multiple placeholders, unknown and malformed names.
sys.path.insert(0, "scripts")
from mcp_smoke import resolve_env

assert resolve_env("{env:OPEN_CODEV_TEST_UNSET_VAR}", {}) == ""
assert resolve_env("${env:OPEN_CODEV_TEST_UNSET_VAR}", {}) == ""
assert resolve_env("{env:NAME", {"NAME": "x"}) == "{env:NAME"
assert resolve_env("${env:NAME", {"NAME": "x"}) == "${env:NAME"
assert resolve_env("{env:}", {"": "x"}) == "{env:}"
assert resolve_env("${env:}", {"": "x"}) == "${env:}"
assert resolve_env("${env:A}-{env:B}", {"A": "1", "B": "2"}) == "1-2"
assert resolve_env("{env:A}/{env:A}", {"A": "1"}) == "1/1"
assert resolve_env("{env:A}", {"A": "{env:B}", "B": "x"}) == "{env:B}"
assert resolve_env("Bearer {env:BAD-NAME}", {}) == "Bearer {env:BAD-NAME}"

# Human-readable output on a failing smoke run must redact the secret too.
state["echo"] = True
state["expected"] = {"CONTEXT7_API_KEY": "force-unauthorized"}
human = subprocess.run(
    [
        "python3", "scripts/mcp_smoke.py",
        "--config", echo_config, "--manifest", manifest,
        "--secrets", secrets_path, "--only", "context7", "--timeout", "5",
    ],
    env=smoke_env, capture_output=True, text=True,
)
state["echo"] = False
human_output = human.stdout + human.stderr
assert human.returncode == 1, human.returncode
assert secret not in human_output, "resolved secret leaked into text output"
assert "***" in human.stdout, human.stdout

# Remote header resolved from process env only must be redacted as well.
proc_echo = write_config(
    "env-proc-echo.json",
    {"type": "remote", "url": url, "headers": {"X-Token": "{env:SMOKE_PROC_TOKEN}"}},
)
state["echo"] = True
state["expected"] = {"X-Token": "force-unauthorized"}
proc = invoke_smoke(proc_echo)
state["echo"] = False
combined = proc.stdout + proc.stderr
assert proc.returncode == 1, proc.returncode
assert "proc-only-value" not in combined, "process env secret leaked"
report = json.loads(proc.stdout)
assert "***" in report["results"][0]["detail"], report

# JSON-escaped secrets echoed in a JSON body must be redacted.
json_secret = 'ctx-"7\\key-999'
with open(secrets_path, "a", encoding="utf-8") as handle:
    handle.write(f"JSON_KEY={json_secret}\n")
json_echo = write_config(
    "env-json-echo.json",
    {"type": "remote", "url": url, "headers": {"CONTEXT7_API_KEY": "{env:JSON_KEY}"}},
)
state["echo"] = True
state["expected"] = {"CONTEXT7_API_KEY": "force-unauthorized"}
proc = invoke_smoke(json_echo)
state["echo"] = False
combined = proc.stdout + proc.stderr
assert proc.returncode == 1, proc.returncode
report = json.loads(proc.stdout)
detail = report["results"][0]["detail"]
assert json_secret not in detail, "raw secret leaked"
assert json.dumps(json_secret)[1:-1] not in detail, "escaped secret leaked"
assert "***" in detail, detail

# tool_error and JSON-RPC error messages must redact the secret.
fake_proto = os.path.join(work, "fake_proto_mcp.py")
with open(fake_proto, "w", encoding="utf-8") as handle:
    handle.write(
        "import json, os, sys\n"
        "mode = sys.argv[1]\n"
        "secret = os.environ.get('SMOKE_TOKEN', '')\n"
        "for line in sys.stdin:\n"
        "    message = json.loads(line)\n"
        "    method = message.get('method')\n"
        "    if method == 'initialize':\n"
        "        print(json.dumps({'jsonrpc': '2.0', 'id': message['id'], 'result': {'protocolVersion': '2024-11-05', 'capabilities': {}, 'serverInfo': {'name': 'fake', 'version': '1'}}}), flush=True)\n"
        "    elif method == 'tools/call':\n"
        "        if mode == 'tool':\n"
        "            result = {'isError': True, 'content': [{'type': 'text', 'text': 'bad ' + secret}]}\n"
        "            print(json.dumps({'jsonrpc': '2.0', 'id': message['id'], 'result': result}), flush=True)\n"
        "        else:\n"
        "            print(json.dumps({'jsonrpc': '2.0', 'id': message['id'], 'error': {'message': 'bad ' + secret}}), flush=True)\n"
    )
for mode in ("tool", "rpc"):
    proto_config = os.path.join(work, f"env-proto-{mode}.json")
    with open(proto_config, "w", encoding="utf-8") as handle:
        json.dump(
            {"mcp": {"servers": {"filesystem": {
                "type": "local",
                "command": ["python3", fake_proto, mode],
                "environment": {"SMOKE_TOKEN": "{env:CONTEXT7_API_KEY}"},
            }}}},
            handle,
        )
    proc = invoke_smoke(proto_config, only="filesystem")
    combined = proc.stdout + proc.stderr
    assert proc.returncode == 1, (mode, proc.returncode)
    assert secret not in combined, (mode, "secret leaked")
    report = json.loads(proc.stdout)
    detail = report["results"][0]["detail"]
    assert "***" in detail and secret not in detail, (mode, detail)

# Malformed headers/environment must report a failed server, not crash the run.
malformed = os.path.join(work, "env-malformed.json")
with open(malformed, "w", encoding="utf-8") as handle:
    json.dump(
        {"mcp": {"servers": {
            "context7": {"type": "remote", "url": url, "headers": ["X"]},
            "filesystem": {
                "type": "local",
                "command": ["python3", fake_env],
                "environment": "nope",
            },
        }}},
        handle,
    )
proc = invoke_smoke(malformed, only="context7,filesystem")
combined = proc.stdout + proc.stderr
assert proc.returncode == 1, (proc.returncode, combined)
report = json.loads(proc.stdout)
assert report["summary"]["failed"] == 2, report
assert {item["server"] for item in report["results"]} == {"context7", "filesystem"}

# Non-secret names and short values must not be redacted.
with open(secrets_path, "a", encoding="utf-8") as handle:
    handle.write("SHORT_KEY=abcde\nSMOKE_PLAIN_ONLY=plain-secret-long-value\n")

plain_config = write_config(
    "env-plain.json",
    {"type": "remote", "url": url, "headers": {
        "X-Setting": "{env:SMOKE_PLAIN_ONLY}:{env:SMOKE_PROC_ONLY}",
    }},
)
state["echo"] = True
state["expected"] = {"X-Setting": "force-unauthorized"}
proc = invoke_smoke(plain_config)
state["echo"] = False
assert proc.returncode == 1, proc.returncode
report = json.loads(proc.stdout)
detail = report["results"][0]["detail"]
assert "plain-secret-long-value" in detail, detail
assert "plain-setting-value-123" in detail, detail
assert "***" not in detail, detail

short_config = write_config(
    "env-short.json",
    {"type": "remote", "url": url, "headers": {"X-Short": "{env:SHORT_KEY}"}},
)
state["echo"] = True
state["expected"] = {"X-Short": "force-unauthorized"}
proc = invoke_smoke(short_config)
state["echo"] = False
assert proc.returncode == 1, proc.returncode
report = json.loads(proc.stdout)
detail = report["results"][0]["detail"]
assert "abcde" in detail, detail
assert "***" not in detail, detail

# Joined, plural and numbered secret names are redacted end to end.
joined_key = "ctx7-joined-key-999"
with open(secrets_path, "a", encoding="utf-8") as handle:
    handle.write(f"CONTEXT7_APIKEY={joined_key}\n")
joined_config = write_config(
    "env-joined.json",
    {"type": "remote", "url": url, "headers": {"CONTEXT7_API_KEY": "{env:CONTEXT7_APIKEY}"}},
)
state["echo"] = True
state["expected"] = {"CONTEXT7_API_KEY": "force-unauthorized"}
proc = invoke_smoke(joined_config)
state["echo"] = False
combined = proc.stdout + proc.stderr
assert proc.returncode == 1, proc.returncode
assert joined_key not in combined, "joined key leaked into smoke output"
report = json.loads(proc.stdout)
detail = report["results"][0]["detail"]
assert joined_key not in detail, "joined key leaked into detail"
assert "***" in detail, detail

# Shipped example secrets (non-secret 0/1 values) must not break diagnostics.
example_secrets = os.path.abspath("dotfiles/opencode-secrets.env.example")
hang = os.path.join(work, "hang_mcp.py")
with open(hang, "w", encoding="utf-8") as handle:
    handle.write("import time\ntime.sleep(30)\n")
example_config = os.path.join(work, "env-example.json")
with open(example_config, "w", encoding="utf-8") as handle:
    json.dump(
        {"mcp": {"servers": {
            "context7": {
                "type": "remote",
                "url": url,
                "headers": {"CONTEXT7_API_KEY": "{env:CONTEXT7_API_KEY}"},
            },
            "filesystem": {"type": "local", "command": ["python3", hang]},
        }}},
        handle,
    )
example_env = {
    key: value
    for key, value in os.environ.items()
    if key not in ("CONTEXT7_API_KEY", "SMOKE_PROC_TOKEN")
}
example_env["HOME"] = home
state["expected"] = {"CONTEXT7_API_KEY": "force-unauthorized"}
state["reason"] = "invalid credentials, retry in 210s"
json_proc = subprocess.run(
    [
        "python3", "scripts/mcp_smoke.py",
        "--config", example_config, "--manifest", manifest,
        "--secrets", example_secrets, "--only", "context7,filesystem",
        "--timeout", "2", "--json",
    ],
    env=example_env, capture_output=True, text=True,
)
combined = json_proc.stdout + json_proc.stderr
assert json_proc.returncode == 1, json_proc.returncode
assert "***" not in combined, combined
report = json.loads(json_proc.stdout)
assert report["summary"]["failed"] == 2, report
details = {item["server"]: item["detail"] for item in report["results"]}
assert details["context7"].startswith("HTTP 401:"), details["context7"]
assert "retry in 210s" in details["context7"], details["context7"]
assert details["filesystem"] == "timed out after 2s", details["filesystem"]

text_proc = subprocess.run(
    [
        "python3", "scripts/mcp_smoke.py",
        "--config", example_config, "--manifest", manifest,
        "--secrets", example_secrets, "--only", "context7,filesystem",
        "--timeout", "2",
    ],
    env=example_env, capture_output=True, text=True,
)
text_output = text_proc.stdout + text_proc.stderr
assert text_proc.returncode == 1, text_proc.returncode
assert "HTTP 401" in text_proc.stdout, text_proc.stdout
assert "retry in 210s" in text_proc.stdout, text_proc.stdout
assert "timed out after 2s" in text_proc.stdout, text_proc.stdout
assert "***" not in text_output, text_output
state["reason"] = "invalid credentials"

# Secret-name recognition table and minimum value length.
sys.path.insert(0, "scripts")
from mcp_smoke import is_secret_name, known_secrets

for name in (
    "CONTEXT7_API_KEY", "JSON_KEY", "SMOKE_PROC_TOKEN", "GITHUB_PERSONAL_ACCESS_TOKEN",
    "CONTEXT7_APIKEY", "CONTEXT7_API_KEYS", "CONTEXT7_KEY2", "GITHUB_TOKENS",
    "GITHUB_PAT", "DB_PASSPHRASE", "CONTEXT7_AUTH", "DB_PASSWORD", "APP_CREDENTIALS",
    "MY_SECRET", "DB_PWD",
):
    assert is_secret_name(name), name
for name in (
    "DISABLE_TELEMETRY", "JCODEMUNCH_TOKENIZER_DOWNLOAD", "KUBECONFIG",
    "PROXMOX_MCP_CONFIG", "OPENCODE_MCP_FS_DIRS", "SMOKE_PROC_ONLY", "SMOKE_PLAIN_ONLY",
):
    assert not is_secret_name(name), name
assert known_secrets({}, {
    "CONTEXT7_APIKEY": "abcdef",
    "CONTEXT7_AUTH": "abcde",
    "DISABLE_TELEMETRY": "123456",
}) == ("abcdef",)
os.environ["SMOKE_TABLE_KEY2"] = "proc-table-secret"
try:
    assert "proc-table-secret" in known_secrets(
        {"headers": {"X-Key": "{env:SMOKE_TABLE_KEY2}"}}, {}
    )
    os.environ["JCODEMUNCH_TOKENIZER_DOWNLOAD"] = "proc-table-plain"
    try:
        assert "proc-table-plain" not in known_secrets(
            {"environment": {"X": "{env:JCODEMUNCH_TOKENIZER_DOWNLOAD}"}}, {}
        )
    finally:
        del os.environ["JCODEMUNCH_TOKENIZER_DOWNLOAD"]
finally:
    del os.environ["SMOKE_TABLE_KEY2"]

server.shutdown()
PY
python3 "$SMOKE_HOME/env_test.py" "$SMOKE_HOME"
python3 - <<'PY'
text = open("mcp/bin/browser.sh", encoding="utf-8").read()
assert 'chromium|firefox|webkit) args+=(--browser "$browser")' in text
PY

echo "==> shop webview"
NODE_BIN="$(command -v node 2>/dev/null || true)"
if [[ -z "$NODE_BIN" && -x "$HOME/.local/share/open-codev/node/current/bin/node" ]]; then
  NODE_BIN="$HOME/.local/share/open-codev/node/current/bin/node"
fi
# No Node: use the one of the VSCodium server (WSL), or the Electron of an
# installed editor, which can run plain Node scripts.
NODE_ENV_PREFIX=()
if [[ -z "$NODE_BIN" ]]; then
  for node in "$HOME"/.vscodium-server/bin/*/node; do
    [[ -x "$node" ]] && NODE_BIN="$node"
  done
fi
if [[ -z "$NODE_BIN" ]]; then
  for editor in /usr/share/codium/codium /usr/share/code/code /usr/lib/code/code.js; do
    if [[ -x "$editor" ]]; then
      NODE_BIN="$editor"
      NODE_ENV_PREFIX=(env ELECTRON_RUN_AS_NODE=1)
      break
    fi
  done
fi
if [[ -n "$NODE_BIN" ]]; then
  "${NODE_ENV_PREFIX[@]}" "$NODE_BIN" --check local-extension/open-codev-shop/extension.js
  "${NODE_ENV_PREFIX[@]}" "$NODE_BIN" --check local-extension/open-codev-shop/media/shop.js
else
  echo "    node not installed, skipping JS syntax"
fi
python3 - <<'PY'
import json

with open("local-extension/open-codev-shop/package.json", encoding="utf-8") as handle:
    package = json.load(handle)
contributes = package["contributes"]
assert contributes["viewsContainers"]["activitybar"][0]["id"] == "openCodev"
assert contributes["views"]["openCodev"][0]["type"] == "webview"
commands = {item["command"] for item in contributes["commands"]}
assert {"openCodev.openShop", "openCodev.refresh"} <= commands
assert "view/title" not in contributes.get("menus", {}), "the Shop has its own refresh button"
config = contributes["configuration"]["properties"]
assert "openCodev.repoPath" in config
with open("local-extension/open-codev-shop/extension.js", encoding="utf-8") as handle:
    source = handle.read()
assert "default-src 'none'" in source
assert "nonce-" in source
assert "https://" not in source
assert "http://" not in source
assert "updateSelf" in source
assert "update.py" in source
assert "update-self" in source
assert "Update open-coDEV" in source
assert "Show output" in source
assert "selfUpdateBusy" in source
assert "Retry" in source
assert "apply_lang.py" in source
assert "installLanguage" in source
assert "createProject" in source
assert "enableMcp" in source
assert "disableMcp" in source
assert "setSecret" in source
assert "installSkill" in source
assert "removeSkill" in source
assert "importSkill" in source
assert "updateSkill" in source
assert "setupSearchSkills" in source
assert "setupMechanusModels" in source
assert "setupProxmox" in source
assert "setupKubernetes" in source
assert "open-codev.repo" in source
assert "search_skills_setup.py" in source
assert "proxmox_setup.py" in source
assert "mechanus_setup.py" in source
assert "skills.lock.json" in source
assert "install_mcp.py" in source
for asset in (
    "local-extension/open-codev-shop/media/shop.js",
    "local-extension/open-codev-shop/media/shop.css",
):
    with open(asset, encoding="utf-8") as handle:
        content = handle.read()
    assert "http://" not in content and "https://" not in content, asset
with open("local-extension/open-codev-shop/media/shop.js", encoding="utf-8") as handle:
    webview = handle.read()
assert "data-action" in webview
assert "installLanguage" in webview
assert "createProject" in webview
assert "enableMcp" in webview
assert "disableMcp" in webview
assert "setSecret" in webview
assert "installSkill" in webview
assert "removeSkill" in webview
assert "importSkill" in webview
assert "updateSkill" in webview
assert "setupSearchSkills" in webview
assert "setupMechanusModels" in webview
assert "setupProxmox" in webview
assert "setupKubernetes" in webview
assert "updateSelf" in webview
assert "update-self" in webview
assert "selfUpdateBusy" in webview
print("    webview contract OK")
PY

echo "==> language apply/remove"
LANG_USER="$TMP_HOME/lang-user"
python3 scripts/apply_lang.py --lang c --user-dir "$LANG_USER" --json \
  >"$TMP_HOME/lang-c.json"
python3 scripts/apply_lang.py --lang python --user-dir "$LANG_USER" --json \
  >"$TMP_HOME/lang-python.json"
python3 - "$LANG_USER" <<'PY'
import json
import os
import sys

root = sys.argv[1]
settings = json.load(open(os.path.join(root, "settings.json"), encoding="utf-8"))
assert "clangd.arguments" in settings
assert settings["code-runner.executorMap"]["c"]
assert settings["code-runner.executorMap"]["python"]
for name in ("c.json", "python.json"):
    assert os.path.exists(os.path.join(root, "snippets", name))
PY
python3 scripts/apply_lang.py --lang c --user-dir "$LANG_USER" --remove --json \
  >"$TMP_HOME/lang-remove-c.json"
python3 - "$LANG_USER" <<'PY'
import json
import os
import sys

root = sys.argv[1]
settings = json.load(open(os.path.join(root, "settings.json"), encoding="utf-8"))
assert "clangd.arguments" not in settings
assert "c" not in settings["code-runner.executorMap"]
assert "python" in settings["code-runner.executorMap"]
assert not os.path.exists(os.path.join(root, "snippets", "c.json"))
assert os.path.exists(os.path.join(root, "snippets", "python.json"))
PY
echo "// custom" >> "$LANG_USER/snippets/python.json"
python3 - "$LANG_USER" <<'PY'
import json
import os
import sys

path = os.path.join(sys.argv[1], "settings.json")
settings = json.load(open(path, encoding="utf-8"))
settings["python.languageServer"] = "Pylance"
with open(path, "w", encoding="utf-8") as handle:
    json.dump(settings, handle, indent=4)
PY
python3 scripts/apply_lang.py --lang python --user-dir "$LANG_USER" --remove --json \
  >"$TMP_HOME/lang-remove-python.json"
python3 - "$LANG_USER" <<'PY'
import json
import os
import sys

root = sys.argv[1]
settings = json.load(open(os.path.join(root, "settings.json"), encoding="utf-8"))
assert settings["python.languageServer"] == "Pylance"
assert os.path.exists(os.path.join(root, "snippets", "python.json"))
PY
DRY_USER="$TMP_HOME/lang-dry"
python3 scripts/apply_lang.py --lang c --user-dir "$DRY_USER" --dry-run --json >/dev/null
if [[ -e "$DRY_USER/settings.json" ]]; then
  echo "    language dry-run wrote settings"
  exit 1
fi
# Installing a language pack must keep user settings outside the pack.
SETTINGS_USER="$TMP_HOME/lang-user-settings"
mkdir -p "$SETTINGS_USER"
cat > "$SETTINGS_USER/settings.json" <<'JSON'
{
  "terminal.integrated.defaultProfile.linux": "fish",
  "opencodeChat.agent": "plan",
  "opencodeChat.theme": "dark",
  "opencodeChat.delivery": "immediate",
  "opencodeChat.startInSession": false,
  "code-runner.runInTerminal": false,
  "code-runner.clearPreviousOutput": false,
  "code-runner.preserveFocus": true,
  "telemetry.telemetryLevel": "all",
  "chat.disableAIFeatures": false,
  "terminal.integrated.commandsToSkipShell": ["workbench.action.terminal.clear"],
  "[go]": {"editor.tabSize": 2}
}
JSON
python3 scripts/apply_lang.py --lang go --user-dir "$SETTINGS_USER" --json \
  >"$TMP_HOME/lang-user-settings.json"
python3 - "$SETTINGS_USER" <<'PY'
import json
import os
import sys

root = sys.argv[1]
settings = json.load(open(os.path.join(root, "settings.json"), encoding="utf-8"))
assert settings["terminal.integrated.defaultProfile.linux"] == "fish"
assert settings["opencodeChat.agent"] == "plan"
assert settings["opencodeChat.theme"] == "dark"
assert settings["opencodeChat.delivery"] == "immediate"
assert settings["opencodeChat.startInSession"] is False
assert settings["code-runner.runInTerminal"] is False
assert settings["code-runner.clearPreviousOutput"] is False
assert settings["code-runner.preserveFocus"] is True
assert settings["telemetry.telemetryLevel"] == "all"
assert settings["chat.disableAIFeatures"] is False
assert settings["terminal.integrated.commandsToSkipShell"] == [
    "workbench.action.terminal.clear"
]
assert settings["go.survey.prompt"] is False
assert settings["go.toolsManagement.checkForUpdates"] == "off"
assert settings["[go]"] == {
    "editor.defaultFormatter": "golang.go",
    "editor.formatOnSave": True,
    "editor.tabSize": 2,
}
PY
# Repair restores the pack's own settings and keeps the rest.
python3 - "$SETTINGS_USER" <<'PY'
import json
import os
import sys

path = os.path.join(sys.argv[1], "settings.json")
settings = json.load(open(path, encoding="utf-8"))
settings["go.survey.prompt"] = True
settings["[go]"]["editor.formatOnSave"] = False
with open(path, "w", encoding="utf-8") as handle:
    json.dump(settings, handle, indent=4)
PY
python3 scripts/apply_lang.py --lang go --user-dir "$SETTINGS_USER" --json >/dev/null
python3 scripts/apply_lang.py --lang go --user-dir "$SETTINGS_USER" --check --json \
  >"$TMP_HOME/lang-user-settings-check.json"
python3 - "$SETTINGS_USER" "$TMP_HOME" <<'PY'
import json
import os
import sys

user, tmp = sys.argv[1:3]
settings = json.load(open(os.path.join(user, "settings.json"), encoding="utf-8"))
assert settings["go.survey.prompt"] is False
assert settings["[go]"]["editor.formatOnSave"] is True
assert settings["[go]"]["editor.tabSize"] == 2
assert settings["terminal.integrated.defaultProfile.linux"] == "fish"
assert settings["opencodeChat.agent"] == "plan"
assert settings["terminal.integrated.commandsToSkipShell"] == [
    "workbench.action.terminal.clear"
]
status = json.load(open(os.path.join(tmp, "lang-user-settings-check.json"), encoding="utf-8"))
assert status["settingsMissing"] == [], status
PY
# An empty user folder still gets every key of the template and of the pack.
EMPTY_USER="$TMP_HOME/lang-empty"
python3 scripts/apply_lang.py --lang go --user-dir "$EMPTY_USER" --json >/dev/null
python3 - "$EMPTY_USER" <<'PY'
import json
import os
import sys

settings = json.load(open(os.path.join(sys.argv[1], "settings.json"), encoding="utf-8"))
template = json.load(open("settings.template.json", encoding="utf-8"))
pack = json.load(open("languages/go/settings.json", encoding="utf-8"))
expected = dict(template)
for key, value in pack.items():
    if isinstance(value, dict) and isinstance(expected.get(key), dict):
        expected[key] = {**expected[key], **value}
    else:
        expected[key] = value
assert settings == expected, settings
PY

echo "==> optional language packs (rust, go, bash, markdown)"
[[ "$(python3 scripts/lang.py resolve)" == "c python" ]]
[[ "$(python3 scripts/lang.py resolve --with-lang rust,go,bash,markdown)" == "c python bash go markdown rust" ]]
PACK_USER="$TMP_HOME/lang-optional"
mkdir -p "$PACK_USER"
printf '{"editor.fontSize": 15, "[rust]": {"editor.tabSize": 2}}\n' > "$PACK_USER/settings.json"
for lang in rust go bash markdown; do
  python3 scripts/apply_lang.py --lang "$lang" --user-dir "$PACK_USER" --json >/dev/null
  python3 scripts/apply_lang.py --lang "$lang" --user-dir "$PACK_USER" --check --json \
    >"$TMP_HOME/lang-check-$lang.json"
done
python3 - "$PACK_USER" "$TMP_HOME" <<'PY'
import json
import os
import sys

user, tmp = sys.argv[1:3]
path = os.path.join(user, "settings.json")
settings = json.load(open(path, encoding="utf-8"))
for lang, section in (("rust", "[rust]"), ("go", "[go]"), ("bash", "[shellscript]"), ("markdown", "[markdown]")):
    status = json.load(open(os.path.join(tmp, f"lang-check-{lang}.json"), encoding="utf-8"))
    assert status["settingsMissing"] == [] and status["snippetsMissing"] == [], status
    meta = json.load(open(f"languages/{lang}/language.json", encoding="utf-8"))
    assert meta["default"] is False
    if lang == "markdown":  # a formatter on save rewrote "#tag" as a heading
        assert "editor.formatOnSave" not in settings[section]
        assert "**/.*/**/*" in settings["foam.files.exclude"]
        continue
    assert settings[section]["editor.formatOnSave"] is True
    assert settings[section]["editor.defaultFormatter"] in meta["extensions"]
assert settings["telemetry.telemetryLevel"] == "off"
for name in ("rust", "go", "shellscript", "markdown"):
    assert os.path.exists(os.path.join(user, "snippets", f"{name}.json"))
# Changed by the user: removing the pack must keep it.
settings["[go]"]["editor.formatOnSave"] = False
with open(path, "w", encoding="utf-8") as handle:
    json.dump(settings, handle, indent=4)
PY
echo "// custom" >> "$PACK_USER/snippets/shellscript.json"
for lang in rust go bash markdown; do
  python3 scripts/apply_lang.py --lang "$lang" --user-dir "$PACK_USER" --remove --json >/dev/null
done
python3 - "$PACK_USER" <<'PY'
import json
import os
import sys

user = sys.argv[1]
settings = json.load(open(os.path.join(user, "settings.json"), encoding="utf-8"))
assert settings["editor.fontSize"] == 15
assert settings["[rust]"] == {"editor.tabSize": 2}
assert settings["[go]"] == {"editor.formatOnSave": False}
for key in ("[shellscript]", "[markdown]", "foam.files.exclude", "go.survey.prompt", "code-runner.executorMap"):
    assert key not in settings, key
assert sorted(name for name in os.listdir(os.path.join(user, "snippets")) if ".bak." not in name) == [
    "shellscript.json"
]
PY

echo "==> missing tools and install hints"
python3 - "$TMP_HOME/hints" <<'PY'
import os
import pathlib
import sys

sys.path.insert(0, "scripts")
import oc_lib

root = pathlib.Path(sys.argv[1])
os.environ["HOME"] = str(root / "home")
oc_lib.TOOL_DIRS = ("~/.cargo/bin",)


def fake(folder, name):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_text("#!/bin/sh\n", encoding="utf-8")
    (folder / name).chmod(0o755)


languages = oc_lib.read_languages()
expected = {
    "pacman": ("pacman", "sudo pacman -S --needed go gopls delve"),
    "apt": ("apt-get", "sudo apt install -y golang-go gopls delve"),
    "dnf": ("dnf", "sudo dnf install -y golang gopls delve"),
    "zypper": ("zypper", "sudo zypper install -y go gopls delve"),
    "apk": ("apk", "sudo apk add go gopls delve"),
}
for ident, (command, hint) in expected.items():
    fake(root / ident, command)
    os.environ["PATH"] = str(root / ident)
    assert oc_lib.missing_tools(languages["go"])["hint"] == hint
    for lang in ("rust", "go", "bash"):
        info = oc_lib.missing_tools(languages[lang])
        assert info["tools"] == languages[lang]["prerequisites"], info
        assert info["packages"] == languages[lang]["system"][ident]["packages"]
    assert oc_lib.missing_tools(languages["markdown"])["tools"] == []
os.environ["PATH"] = str(root / "apt")
assert "rustup.rs" in oc_lib.missing_tools(languages["rust"])["hint"]
# Installed by rustup, not in PATH yet: not missing.
fake(root / "home/.cargo/bin", "cargo")
assert oc_lib.missing_tools(languages["rust"])["tools"] == ["rustfmt"]
os.environ["PATH"] = str(root / "none")
assert oc_lib.missing_tools(languages["go"])["hint"] == "install manually: go, gopls, dlv"
print("    install hints OK")
PY

echo "==> project templates with fake toolchains"
TOOLS_BIN="$TMP_HOME/toolchains"
PROJECTS="$TMP_HOME/projects"
mkdir -p "$TOOLS_BIN" "$PROJECTS"
cat > "$TOOLS_BIN/cargo" <<'SH'
#!/usr/bin/env bash
[[ "$1 $2" == "init --name" ]] || exit 2
mkdir -p "$4/src"
printf '[package]\nname = "%s"\n' "$3" > "$4/Cargo.toml"
echo 'fn main() {}' > "$4/src/main.rs"
SH
cat > "$TOOLS_BIN/go" <<'SH'
#!/usr/bin/env bash
[[ "$1 $2" == "mod init" ]] || exit 2
printf 'module %s\n' "$3" > go.mod
SH
cat > "$TOOLS_BIN/uv" <<'SH'
#!/usr/bin/env bash
[[ "${1:-}" == "init" ]] || exit 2
name="$2"
script="$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]' | sed -E 's/[._-]+/-/g')"
module="${script//-/_}"
mkdir -p "$name/src/$module"
printf '[project]\nname = "%s"\nversion = "0.1.0"\n\n[project.scripts]\n%s = "%s:main"\n' \
  "$script" "$script" "$module" > "$name/pyproject.toml"
printf 'def main() -> None:\n    print("Hello from %s!")\n' "$module" \
  > "$name/src/$module/__init__.py"
SH
chmod +x "$TOOLS_BIN/cargo" "$TOOLS_BIN/go" "$TOOLS_BIN/uv"
for lang in rust go bash; do
  (cd "$PROJECTS" && PATH="$TOOLS_BIN:$PATH" "$ROOT/scripts/new-project.sh" --lang "$lang" "my.$lang-app" >/dev/null)
done
for name in MyApp my--app my.app myapp my-app my_app; do
  (cd "$PROJECTS" && HOME="$TMP_HOME" PATH="$TOOLS_BIN:$PATH" \
    "$ROOT/scripts/new-project.sh" --lang python --offline "$name" >"$TMP_HOME/python-$name.out")
done
python3 - "$PROJECTS" <<'PY'
import json
import os
import pathlib
import sys

projects = pathlib.Path(sys.argv[1])
rust, go, bash = (projects / f"my.{lang}-app" for lang in ("rust", "go", "bash"))
assert 'name = "my-rust-app"' in (rust / "Cargo.toml").read_text(encoding="utf-8")
assert (go / "go.mod").read_text(encoding="utf-8") == "module my.go-app\n"
assert (go / "main.go").is_file() and (go / ".gitignore").is_file()
assert os.access(bash / "main.sh", os.X_OK)
for project in (rust, go, bash):
    tasks = json.loads((project / ".vscode/tasks.json").read_text(encoding="utf-8"))["tasks"]
    launch = (project / ".vscode/launch.json").read_text(encoding="utf-8")
    assert "{{" not in launch
    # F6 is the default test task, Ctrl+Shift+B the default build task.
    defaults = {task["group"]["kind"]: task["label"] for task in tasks if "group" in task}
    assert defaults["test"].endswith(": run") and "build" in defaults, defaults
    before = json.loads(launch)["configurations"][0].get("preLaunchTask")
    assert before is None or before in {task["label"] for task in tasks}
assert "target/debug/my-rust-app" in (rust / ".vscode/launch.json").read_text(encoding="utf-8")
PY
python3 - "$PROJECTS" "$TMP_HOME" <<'PY'
import json
import pathlib
import sys

projects, tmp = (pathlib.Path(item) for item in sys.argv[1:3])
cases = {
    "MyApp": ("myapp", "myapp"),
    "my--app": ("my-app", "my_app"),
    "my.app": ("my-app", "my_app"),
    "myapp": ("myapp", "myapp"),
    "my-app": ("my-app", "my_app"),
    "my_app": ("my-app", "my_app"),
}
for name, (script, module) in cases.items():
    project = projects / name
    assert (project / "src" / module / "__main__.py").is_file(), (name, module)
    smoke = (project / "tests/test_smoke.py").read_text(encoding="utf-8")
    assert f"from {module} import main" in smoke, (name, smoke)
    pyproject = (project / "pyproject.toml").read_text(encoding="utf-8")
    assert f'name = "{script}"' in pyproject, (name, pyproject)
    assert f'{script} = "{module}:main"' in pyproject, (name, pyproject)
    launch_text = (project / ".vscode/launch.json").read_text(encoding="utf-8")
    tasks_text = (project / ".vscode/tasks.json").read_text(encoding="utf-8")
    settings_text = (project / ".vscode/settings.json").read_text(encoding="utf-8")
    for text in (launch_text, tasks_text, settings_text):
        assert "{{" not in text, name
    launch = json.loads(launch_text)
    module_cfg = next(c for c in launch["configurations"] if c["name"] == "Python: debug module")
    assert module_cfg["module"] == module, (name, module_cfg)
    tasks = json.loads(tasks_text)["tasks"]
    app = next(t for t in tasks if t["label"] == "Python: app")
    assert app["command"] == f"uv run {script}", (name, app)
    lines = (tmp / f"python-{name}.out").read_text(encoding="utf-8").splitlines()
    assert f"  uv run {script}" in lines, (name, lines)
    assert f"  uv run python -m {module}" in lines, (name, lines)
    assert f"Python project created: {name} (module {module})" in lines, (name, lines)
print("    Python project layouts OK")
PY
[[ "$(bash "$PROJECTS/my.bash-app/main.sh" test)" == "Hello from test" ]]
if command -v shellcheck >/dev/null 2>&1; then
  shellcheck "$PROJECTS/my.bash-app/main.sh"
fi
# No toolchain: one clear error, nothing created.
MINI_BIN="$TMP_HOME/minibin"
mkdir -p "$MINI_BIN"
for tool in bash dirname cut python3 ls; do
  ln -sf "$(command -v "$tool")" "$MINI_BIN/$tool"
done
if (cd "$PROJECTS" && HOME="$TMP_HOME/no-tools" PATH="$MINI_BIN" \
  bash "$ROOT/scripts/new-project.sh" --lang rust missing) 2>"$TMP_HOME/no-cargo.log"; then
  echo "    expected Rust project creation to fail without cargo"
  exit 1
fi
grep -q 'error: cargo not found (missing: cargo rustfmt). Install with: ' "$TMP_HOME/no-cargo.log"
[[ ! -e "$PROJECTS/missing" ]]
if (cd "$PROJECTS" && "$ROOT/scripts/new-project.sh" --lang markdown notes) 2>"$TMP_HOME/no-template.log"; then
  echo "    expected Markdown project creation to fail"
  exit 1
fi
grep -q 'markdown has no project template' "$TMP_HOME/no-template.log"

echo "==> skills remove"
SKILL_RM="$TMP_HOME/skills-rm"
mkdir -p "$SKILL_RM/dest/caveman" "$SKILL_RM/dest/user-skill"
printf '{"skills": {"caveman": {"pack": "caveman"}, "user-skill": {"pack": "other"}}}' \
  > "$SKILL_RM/lock.json"
python3 scripts/install_skills.py remove --ids caveman \
  --dest "$SKILL_RM/dest" --lock "$SKILL_RM/lock.json" --dry-run >/dev/null
[[ -d "$SKILL_RM/dest/caveman" ]]
python3 scripts/install_skills.py remove --ids caveman \
  --dest "$SKILL_RM/dest" --lock "$SKILL_RM/lock.json" >/dev/null
[[ ! -e "$SKILL_RM/dest/caveman" ]]
[[ -d "$SKILL_RM/dest/user-skill" ]]
python3 - "$SKILL_RM/lock.json" <<'PY'
import json
import sys

lock = json.load(open(sys.argv[1], encoding="utf-8"))
assert "caveman" not in lock["skills"]
assert "user-skill" in lock["skills"]
PY

echo "==> plugin bundle"
PLUGIN_TEST="$TMP_HOME/plugin"
mkdir -p "$PLUGIN_TEST/src/agents" "$PLUGIN_TEST/src/skills/demo" "$PLUGIN_TEST/home"
printf '# agent\n' > "$PLUGIN_TEST/src/agents/AG1.md"
printf '# skill\n' > "$PLUGIN_TEST/src/skills/demo/SKILL.md"
cat > "$PLUGIN_TEST/src/opencode.json" <<'JSON'
{"default_agent":"AG1","agents":{"AG1":{"description":"demo","mode":"primary","model":"deepseek/deepseek-flash","system":"{file:/workspace/demo/agents/AG1.md}","permissions":[{"action":"edit","resource":"*","effect":"deny"}]}}}
JSON
cat > "$PLUGIN_TEST/config.jsonc" <<'JSON'
{"model":"deepseek/deepseek-flash","agents":{"auto":{"description":"auto","mode":"primary"}}}
JSON
python3 - "$PLUGIN_TEST" <<'PY'
import json
import os
import sys

sys.path.insert(0, "scripts")
import install_skills

root = sys.argv[1]
entry = {
    "id": "demo",
    "plugin": {"agents": "agents", "config": "opencode.json", "default_agent": "AG1"},
}
catalog = install_skills.load_catalog()
assert catalog["modern-web"]["kind"] == "cli"
assert catalog["mechanus"]["kind"] == "plugin"
assert catalog["search-skills"]["kind"] == "pack"
source = os.path.join(root, "src", "skills", "demo")
os.makedirs(os.path.join(source, "scripts"), exist_ok=True)
open(os.path.join(source, "scripts", "x.py"), "w", encoding="utf-8").write("print('x')\n")
plain = os.path.join(root, "plain")
with_scripts = os.path.join(root, "with-scripts")
install_skills.copy_skill(source, plain)
install_skills.copy_skill(source, with_scripts, allow_scripts=True)
assert not os.path.exists(os.path.join(plain, "scripts", "x.py"))
assert os.path.isfile(os.path.join(with_scripts, "scripts", "x.py"))
assert not os.stat(os.path.join(with_scripts, "scripts", "x.py")).st_mode & 0o111
config = os.path.join(root, "config.jsonc")
agents = os.path.join(root, "home", "agents")
record = install_skills.install_plugin(entry, os.path.join(root, "src"), config, agents)
assert record["agents"] == ["AG1"]
merged = json.load(open(config, encoding="utf-8"))
assert merged["default_agent"] == "AG1"
assert "AG1" in merged["agents"]
system = merged["agents"]["AG1"]["system"]
assert system.startswith("{file:") and os.path.isfile(system[6:-1])
install_skills.remove_plugin(entry, record, config, agents)
merged = json.load(open(config, encoding="utf-8"))
assert "AG1" not in merged["agents"]
assert "default_agent" not in merged
assert not os.path.exists(os.path.join(agents, "demo"))

# double install on an empty config leaves nothing behind
cfg2 = os.path.join(root, "double-empty.jsonc")
open(cfg2, "w", encoding="utf-8").write("{}\n")
agents2 = os.path.join(root, "agents-empty")
first = install_skills.install_plugin(entry, os.path.join(root, "src"), cfg2, agents2)
second = install_skills.install_plugin(
    entry, os.path.join(root, "src"), cfg2, agents2, previous_record=first
)
install_skills.remove_plugin(entry, second, cfg2, agents2)
merged = json.load(open(cfg2, encoding="utf-8"))
assert merged == {}, merged
assert not os.path.exists(os.path.join(agents2, "demo"))

# pre-existing user agent with the same name and user default_agent survive
cfg3 = os.path.join(root, "double-user.jsonc")
user_config = {"default_agent": "build", "agents": {"AG1": {"model": "mine/asu"}}}
json.dump(user_config, open(cfg3, "w", encoding="utf-8"))
agents3 = os.path.join(root, "agents-user")
first = install_skills.install_plugin(entry, os.path.join(root, "src"), cfg3, agents3)
second = install_skills.install_plugin(
    entry, os.path.join(root, "src"), cfg3, agents3, previous_record=first
)
assert json.load(open(cfg3, encoding="utf-8"))["default_agent"] == "build"
install_skills.remove_plugin(entry, second, cfg3, agents3)
assert json.load(open(cfg3, encoding="utf-8")) == user_config

# pre-existing user default_agent alone is unchanged after two installs + remove
cfg4 = os.path.join(root, "double-default.jsonc")
user_default = {"default_agent": "build", "agents": {"auto": {"description": "auto"}}}
json.dump(user_default, open(cfg4, "w", encoding="utf-8"))
agents4 = os.path.join(root, "agents-default")
first = install_skills.install_plugin(entry, os.path.join(root, "src"), cfg4, agents4)
second = install_skills.install_plugin(
    entry, os.path.join(root, "src"), cfg4, agents4, previous_record=first
)
install_skills.remove_plugin(entry, second, cfg4, agents4)
assert json.load(open(cfg4, encoding="utf-8")) == user_default

# newer plugin version adds AG2: record/restore the user's value or absence
src2 = os.path.join(root, "src2")
os.makedirs(os.path.join(src2, "agents"), exist_ok=True)
open(os.path.join(src2, "agents", "AG1.md"), "w", encoding="utf-8").write("# agent\n")
open(os.path.join(src2, "agents", "AG2.md"), "w", encoding="utf-8").write("# agent 2\n")
v2_config = json.load(open(os.path.join(root, "src", "opencode.json"), encoding="utf-8"))
v2_config["agents"]["AG2"] = {
    "description": "new",
    "mode": "primary",
    "model": "deepseek/deepseek-flash",
    "system": "{file:/workspace/demo/agents/AG2.md}",
}
json.dump(v2_config, open(os.path.join(src2, "opencode.json"), "w", encoding="utf-8"))
for keep_user_ag2 in (True, False):
    cfg5 = os.path.join(root, f"upgrade-{keep_user_ag2}.jsonc")
    if keep_user_ag2:
        initial5 = {"agents": {"AG2": {"model": "mine/ag2"}}}
    else:
        initial5 = {}
    json.dump(initial5, open(cfg5, "w", encoding="utf-8"))
    agents5 = os.path.join(root, f"agents-upgrade-{keep_user_ag2}")
    first = install_skills.install_plugin(entry, os.path.join(root, "src"), cfg5, agents5)
    second = install_skills.install_plugin(
        entry, src2, cfg5, agents5, previous_record=first
    )
    install_skills.remove_plugin(entry, second, cfg5, agents5)
    assert json.load(open(cfg5, encoding="utf-8")) == initial5

# install() persists the plugin record in the lock and passes it on reinstall
import shutil

skill_src = os.path.join(root, "src", "skill-lock")
os.makedirs(skill_src, exist_ok=True)
open(os.path.join(skill_src, "SKILL.md"), "w", encoding="utf-8").write("# demo\n")
install_skills.skill_import.USER_CATALOG = os.path.join(root, "skills.user.json")


def fake_clone(entry, dest):
    for item in ("agents", "opencode.json", "skill-lock"):
        src = os.path.join(root, "src", item)
        dst = os.path.join(dest, item)
        if os.path.isdir(src):
            shutil.copytree(src, dst)
        else:
            shutil.copy2(src, dst)
    return "a" * 40


install_skills.clone_skill_source = fake_clone
lock_entry = {
    "id": "demo-lock",
    "kind": "skill",
    "repo": "local/demo",
    "path": "skill-lock",
    "plugin": entry["plugin"],
}
cfg6 = os.path.join(root, "lock.jsonc")
open(cfg6, "w", encoding="utf-8").write("{}\n")
agents6 = os.path.join(root, "agents-lock")
lock6 = {"skills": {}, "plugins": {}}
dest6 = os.path.join(root, "skills-lock")
for _ in range(2):
    install_skills.install(
        lock_entry, dest6, False, False, config_path=cfg6, agents_root=agents6, lock=lock6
    )
assert json.load(open(cfg6, encoding="utf-8"))["default_agent"] == "AG1"
install_skills.remove_plugin(lock_entry, lock6["plugins"]["demo-lock"], cfg6, agents6)
assert json.load(open(cfg6, encoding="utf-8")) == {}

# reinstall drops AG2: settle it once, restore user value or drop it
for keep_user_ag2 in (True, False):
    cfg7 = os.path.join(root, f"drop-{keep_user_ag2}.jsonc")
    if keep_user_ag2:
        initial7 = {"agents": {"AG2": {"model": "mine/ag2"}}}
    else:
        initial7 = {}
    json.dump(initial7, open(cfg7, "w", encoding="utf-8"))
    agents7 = os.path.join(root, f"agents-drop-{keep_user_ag2}")
    first = install_skills.install_plugin(entry, src2, cfg7, agents7)
    second = install_skills.install_plugin(
        entry, os.path.join(root, "src"), cfg7, agents7, previous_record=first
    )
    assert second["agents"] == ["AG1"], second
    assert "AG2" not in second["previous_agents"], second
    install_skills.remove_plugin(entry, second, cfg7, agents7)
    assert json.load(open(cfg7, encoding="utf-8")) == initial7

# changed plugin default_agent is still owned and removed cleanly
entry_ag2 = {"id": "demo", "plugin": {**entry["plugin"], "default_agent": "AG2"}}
cfg8 = os.path.join(root, "default-change.jsonc")
open(cfg8, "w", encoding="utf-8").write("{}\n")
agents8 = os.path.join(root, "agents-default-change")
first = install_skills.install_plugin(entry, src2, cfg8, agents8)
second = install_skills.install_plugin(
    entry_ag2, src2, cfg8, agents8, previous_record=first
)
assert json.load(open(cfg8, encoding="utf-8"))["default_agent"] == "AG2"
install_skills.remove_plugin(entry, second, cfg8, agents8)
assert json.load(open(cfg8, encoding="utf-8")) == {}

# user-changed default_agent after first install is preserved on reinstall and remove
cfg9 = os.path.join(root, "user-changed-default.jsonc")
open(cfg9, "w", encoding="utf-8").write("{}\n")
agents9 = os.path.join(root, "agents-user-changed-default")
first = install_skills.install_plugin(entry, os.path.join(root, "src"), cfg9, agents9)
changed = json.load(open(cfg9, encoding="utf-8"))
changed["default_agent"] = "mine"
json.dump(changed, open(cfg9, "w", encoding="utf-8"))
second = install_skills.install_plugin(
    entry, os.path.join(root, "src"), cfg9, agents9, previous_record=first
)
assert json.load(open(cfg9, encoding="utf-8"))["default_agent"] == "mine"
install_skills.remove_plugin(entry, second, cfg9, agents9)
assert json.load(open(cfg9, encoding="utf-8")) == {"default_agent": "mine"}

# heal a lock damaged by the old code (plugin values saved as previous state)
cfg10 = os.path.join(root, "heal-lock.jsonc")
agents_root10 = os.path.join(root, "agents-heal")
agent_dir10 = os.path.join(agents_root10, "demo")
os.makedirs(agent_dir10, exist_ok=True)
agent_file10 = os.path.join(agent_dir10, "AG1.md")
open(agent_file10, "w", encoding="utf-8").write("# agent\n")
plugin_merged = dict(
    json.load(open(os.path.join(root, "src", "opencode.json"), encoding="utf-8"))["agents"][
        "AG1"
    ]
)
plugin_merged["system"] = f"{{file:{agent_file10}}}"
json.dump(
    {"agents": {"AG1": plugin_merged}, "default_agent": "AG1"},
    open(cfg10, "w", encoding="utf-8"),
)
damaged = {
    "agents": ["AG1"],
    "installed_agents": {"AG1": plugin_merged},
    "previous_agents": {"AG1": plugin_merged},
    "default_agent": "AG1",
    "previous_default_agent": "AG1",
    "agents_dir": agent_dir10,
}
healed = install_skills.install_plugin(
    entry, os.path.join(root, "src"), cfg10, agents_root10, previous_record=damaged
)
assert healed["previous_agents"]["AG1"] is None, healed
assert healed["previous_default_agent"] is None, healed
install_skills.remove_plugin(entry, healed, cfg10, agents_root10)
assert json.load(open(cfg10, encoding="utf-8")) == {}

# remove_plugin heals a damaged old-style record directly, without a reinstall
cfg11 = os.path.join(root, "heal-remove.jsonc")
agents_root11 = os.path.join(root, "agents-heal-remove")
agent_dir11 = os.path.join(agents_root11, "demo")
os.makedirs(agent_dir11, exist_ok=True)
agent_file11 = os.path.join(agent_dir11, "AG1.md")
open(agent_file11, "w", encoding="utf-8").write("# agent\n")
plugin_merged11 = dict(
    json.load(open(os.path.join(root, "src", "opencode.json"), encoding="utf-8"))["agents"][
        "AG1"
    ]
)
plugin_merged11["system"] = f"{{file:{agent_file11}}}"
json.dump(
    {"agents": {"AG1": plugin_merged11}, "default_agent": "AG1"},
    open(cfg11, "w", encoding="utf-8"),
)
damaged11 = {
    "agents": ["AG1"],
    "installed_agents": {"AG1": plugin_merged11},
    "previous_agents": {"AG1": plugin_merged11},
    "default_agent": "AG1",
    "previous_default_agent": "AG1",
    "agents_dir": agent_dir11,
}
install_skills.remove_plugin(entry, damaged11, cfg11, agents_root11)
assert json.load(open(cfg11, encoding="utf-8")) == {}
assert not os.path.exists(agent_dir11)

# direct remove still restores a genuine user agent and default
cfg12 = os.path.join(root, "heal-remove-user.jsonc")
agents_root12 = os.path.join(root, "agents-heal-remove-user")
agent_dir12 = os.path.join(agents_root12, "demo")
plugin_merged12 = dict(plugin_merged11)
plugin_merged12["system"] = f"{{file:{os.path.join(agent_dir12, 'AG1.md')}}}"
json.dump(
    {"agents": {"AG1": plugin_merged12}, "default_agent": "AG1"},
    open(cfg12, "w", encoding="utf-8"),
)
user_remove_record = {
    "agents": ["AG1"],
    "previous_agents": {"AG1": {"model": "mine/asu"}},
    "default_agent": "AG1",
    "previous_default_agent": "build",
    "agents_dir": agent_dir12,
}
install_skills.remove_plugin(entry, user_remove_record, cfg12, agents_root12)
assert json.load(open(cfg12, encoding="utf-8")) == {
    "agents": {"AG1": {"model": "mine/asu"}},
    "default_agent": "build",
}

# newer plugin drops default_agent entirely: original config restored on remove
entry_no_default = {"id": "demo", "plugin": {"agents": "agents", "config": "opencode.json"}}
for user_changed_default in (False, True):
    cfg13 = os.path.join(root, f"drop-default-{user_changed_default}.jsonc")
    open(cfg13, "w", encoding="utf-8").write("{}\n")
    agents13 = os.path.join(root, f"agents-drop-default-{user_changed_default}")
    first = install_skills.install_plugin(entry, os.path.join(root, "src"), cfg13, agents13)
    assert json.load(open(cfg13, encoding="utf-8"))["default_agent"] == "AG1"
    if user_changed_default:
        data13 = json.load(open(cfg13, encoding="utf-8"))
        data13["default_agent"] = "mine"
        json.dump(data13, open(cfg13, "w", encoding="utf-8"))
    second = install_skills.install_plugin(
        entry_no_default,
        os.path.join(root, "src"),
        cfg13,
        agents13,
        previous_record=first,
    )
    assert second["default_agent"] is None, second
    install_skills.remove_plugin(entry_no_default, second, cfg13, agents13)
    expected13 = {"default_agent": "mine"} if user_changed_default else {}
    assert json.load(open(cfg13, encoding="utf-8")) == expected13

# healthy old-code lock: user default equals plugin default, user agent file outside
user_healthy_agent = {
    "description": "user",
    "mode": "primary",
    "model": "mine/ag1",
    "system": "{file:/workspace/user/agents/AG1.md}",
}
base_plugin_agent = json.load(
    open(os.path.join(root, "src", "opencode.json"), encoding="utf-8")
)["agents"]["AG1"]
cfg14 = os.path.join(root, "healthy-remove.jsonc")
agents_root14 = os.path.join(root, "agents-healthy-remove")
agent_dir14 = os.path.join(agents_root14, "demo")
os.makedirs(agent_dir14, exist_ok=True)
agent_file14 = os.path.join(agent_dir14, "AG1.md")
open(agent_file14, "w", encoding="utf-8").write("# agent\n")
installed_agent14 = dict(base_plugin_agent)
installed_agent14["system"] = f"{{file:{agent_file14}}}"
json.dump(
    {"agents": {"AG1": installed_agent14}, "default_agent": "AG1"},
    open(cfg14, "w", encoding="utf-8"),
)
healthy_record14 = {
    "agents": ["AG1"],
    "installed_agents": {"AG1": installed_agent14},
    "previous_agents": {"AG1": user_healthy_agent},
    "default_agent": "AG1",
    "previous_default_agent": "AG1",
    "agents_dir": agent_dir14,
}
install_skills.remove_plugin(entry, healthy_record14, cfg14, agents_root14)
assert json.load(open(cfg14, encoding="utf-8")) == {
    "agents": {"AG1": user_healthy_agent},
    "default_agent": "AG1",
}

# healthy old-code lock reinstalled with fixed code keeps the user default and agent
cfg15 = os.path.join(root, "healthy-reinstall.jsonc")
agents_root15 = os.path.join(root, "agents-healthy-reinstall")
agent_dir15 = os.path.join(agents_root15, "demo")
installed_agent15 = dict(base_plugin_agent)
installed_agent15["system"] = f"{{file:{os.path.join(agent_dir15, 'AG1.md')}}}"
json.dump(
    {"agents": {"AG1": installed_agent15}, "default_agent": "AG1"},
    open(cfg15, "w", encoding="utf-8"),
)
healthy_record15 = {
    "agents": ["AG1"],
    "installed_agents": {"AG1": installed_agent15},
    "previous_agents": {"AG1": user_healthy_agent},
    "default_agent": "AG1",
    "previous_default_agent": "AG1",
    "agents_dir": agent_dir15,
}
reinstalled = install_skills.install_plugin(
    entry, os.path.join(root, "src"), cfg15, agents_root15, previous_record=healthy_record15
)
assert reinstalled["previous_agents"]["AG1"] == user_healthy_agent, reinstalled
assert reinstalled["previous_default_agent"] == "AG1", reinstalled
install_skills.remove_plugin(entry, reinstalled, cfg15, agents_root15)
assert json.load(open(cfg15, encoding="utf-8")) == {
    "agents": {"AG1": user_healthy_agent},
    "default_agent": "AG1",
}

# user-picked model survives reinstall/repair while untouched agents follow the bundle
import contextlib
import io

cfg16 = os.path.join(root, "keep-model.jsonc")
agents_root16 = os.path.join(root, "agents-keep-model")
first = install_skills.install_plugin(
    entry, os.path.join(root, "src"), cfg16, agents_root16
)
data16 = json.load(open(cfg16, encoding="utf-8"))
assert data16["agents"]["AG1"]["model"] == "deepseek/deepseek-flash", data16
data16["agents"]["AG1"]["model"] = "mine/picked#high"
json.dump(data16, open(cfg16, "w", encoding="utf-8"))
out16 = io.StringIO()
with contextlib.redirect_stdout(out16):
    second = install_skills.install_plugin(
        entry, os.path.join(root, "src"), cfg16, agents_root16, previous_record=first
    )
assert "~ AG1: kept your model mine/picked#high" in out16.getvalue(), out16.getvalue()
data16 = json.load(open(cfg16, encoding="utf-8"))
assert data16["agents"]["AG1"]["model"] == "mine/picked#high", data16
assert data16["agents"]["AG1"]["description"] == "demo", data16
assert data16["agents"]["AG1"]["mode"] == "primary", data16
assert data16["agents"]["AG1"]["permissions"] == [
    {"action": "edit", "resource": "*", "effect": "deny"}
], data16
assert data16["agents"]["AG1"]["system"].startswith("{file:"), data16
assert second["installed_agents"]["AG1"]["model"] == "deepseek/deepseek-flash", second
third = install_skills.install_plugin(
    entry, os.path.join(root, "src"), cfg16, agents_root16, previous_record=second
)
data16 = json.load(open(cfg16, encoding="utf-8"))
assert data16["agents"]["AG1"]["model"] == "mine/picked#high", data16
assert third["installed_agents"]["AG1"]["model"] == "deepseek/deepseek-flash", third
install_skills.remove_plugin(entry, third, cfg16, agents_root16)
assert json.load(open(cfg16, encoding="utf-8")) == {}

# untouched agent takes the new shipped model from a v2 bundle
src3 = os.path.join(root, "src3")
os.makedirs(os.path.join(src3, "agents"), exist_ok=True)
open(os.path.join(src3, "agents", "AG1.md"), "w", encoding="utf-8").write("# agent\n")
open(os.path.join(src3, "agents", "AG2.md"), "w", encoding="utf-8").write("# agent 2\n")
v3_config = json.load(open(os.path.join(root, "src2", "opencode.json"), encoding="utf-8"))
v3_config["agents"]["AG1"]["model"] = "shipped/ag1#low"
v3_config["agents"]["AG2"]["model"] = "shipped/ag2"
json.dump(v3_config, open(os.path.join(src3, "opencode.json"), "w", encoding="utf-8"))
cfg17 = os.path.join(root, "keep-model-upgrade.jsonc")
initial17 = {"agents": {"AG1": {"model": "mine/old"}}}
json.dump(initial17, open(cfg17, "w", encoding="utf-8"))
agents_root17 = os.path.join(root, "agents-keep-model-upgrade")
first = install_skills.install_plugin(
    entry, os.path.join(root, "src"), cfg17, agents_root17
)
data17 = json.load(open(cfg17, encoding="utf-8"))
data17["agents"]["AG1"]["model"] = "mine/picked#high"
json.dump(data17, open(cfg17, "w", encoding="utf-8"))
second = install_skills.install_plugin(
    entry, src3, cfg17, agents_root17, previous_record=first
)
data17 = json.load(open(cfg17, encoding="utf-8"))
assert data17["agents"]["AG1"]["model"] == "mine/picked#high", data17
assert data17["agents"]["AG2"]["model"] == "shipped/ag2", data17
assert second["installed_agents"]["AG1"]["model"] == "shipped/ag1#low", second
assert second["installed_agents"]["AG2"]["model"] == "shipped/ag2", second
install_skills.remove_plugin(entry, second, cfg17, agents_root17)
assert json.load(open(cfg17, encoding="utf-8")) == initial17

# tracked agent whose model the user never changed follows the new shipped model
cfg18 = os.path.join(root, "keep-model-untouched.jsonc")
open(cfg18, "w", encoding="utf-8").write("{}\n")
agents_root18 = os.path.join(root, "agents-keep-model-untouched")
first = install_skills.install_plugin(
    entry, os.path.join(root, "src"), cfg18, agents_root18
)
second = install_skills.install_plugin(
    entry, src3, cfg18, agents_root18, previous_record=first
)
data18 = json.load(open(cfg18, encoding="utf-8"))
assert data18["agents"]["AG1"]["model"] == "shipped/ag1#low", data18
assert data18["agents"]["AG2"]["model"] == "shipped/ag2", data18
assert second["installed_agents"]["AG1"]["model"] == "shipped/ag1#low", second
install_skills.remove_plugin(entry, second, cfg18, agents_root18)
assert json.load(open(cfg18, encoding="utf-8")) == {}

# no previous installed_agents entry: do not preserve, use the shipped model
cfg19 = os.path.join(root, "keep-model-no-record.jsonc")
open(cfg19, "w", encoding="utf-8").write("{}\n")
agents_root19 = os.path.join(root, "agents-keep-model-no-record")
first = install_skills.install_plugin(
    entry, os.path.join(root, "src"), cfg19, agents_root19
)
data19 = json.load(open(cfg19, encoding="utf-8"))
data19["agents"]["AG1"]["model"] = "mine/picked#high"
json.dump(data19, open(cfg19, "w", encoding="utf-8"))
no_record = {key: value for key, value in first.items() if key != "installed_agents"}
second = install_skills.install_plugin(
    entry, os.path.join(root, "src"), cfg19, agents_root19, previous_record=no_record
)
data19 = json.load(open(cfg19, encoding="utf-8"))
assert data19["agents"]["AG1"]["model"] == "deepseek/deepseek-flash", data19
assert second["installed_agents"]["AG1"]["model"] == "deepseek/deepseek-flash", second
install_skills.remove_plugin(entry, second, cfg19, agents_root19)
assert json.load(open(cfg19, encoding="utf-8")) == {}

# bundle agent without a model key: a user-set model still survives reinstalls
src4 = os.path.join(root, "src4")
os.makedirs(os.path.join(src4, "agents"), exist_ok=True)
open(os.path.join(src4, "agents", "AG1.md"), "w", encoding="utf-8").write("# agent\n")
v4_config = json.load(open(os.path.join(root, "src", "opencode.json"), encoding="utf-8"))
v4_config["agents"]["AG1"].pop("model")
json.dump(v4_config, open(os.path.join(src4, "opencode.json"), "w", encoding="utf-8"))
cfg20 = os.path.join(root, "keep-model-no-shipped.jsonc")
open(cfg20, "w", encoding="utf-8").write("{}\n")
agents_root20 = os.path.join(root, "agents-keep-model-no-shipped")
first = install_skills.install_plugin(entry, src4, cfg20, agents_root20)
data20 = json.load(open(cfg20, encoding="utf-8"))
assert "model" not in data20["agents"]["AG1"], data20
data20["agents"]["AG1"]["model"] = "mine/picked#high"
json.dump(data20, open(cfg20, "w", encoding="utf-8"))
second = install_skills.install_plugin(
    entry, src4, cfg20, agents_root20, previous_record=first
)
data20 = json.load(open(cfg20, encoding="utf-8"))
assert data20["agents"]["AG1"]["model"] == "mine/picked#high", data20
assert "model" not in second["installed_agents"]["AG1"], second
third = install_skills.install_plugin(
    entry, src4, cfg20, agents_root20, previous_record=second
)
data20 = json.load(open(cfg20, encoding="utf-8"))
assert data20["agents"]["AG1"]["model"] == "mine/picked#high", data20
install_skills.remove_plugin(entry, third, cfg20, agents_root20)
assert json.load(open(cfg20, encoding="utf-8")) == {}
PY

echo "==> skill import"
python3 scripts/test_skill_import.py 2>"$TMP_HOME/skill-import.log" || {
  cat "$TMP_HOME/skill-import.log"
  exit 1
}
echo "    skill import OK"

echo "==> MCP import"
python3 scripts/test_mcp_import.py 2>"$TMP_HOME/mcp-import.log" || {
  cat "$TMP_HOME/mcp-import.log"
  exit 1
}
echo "    MCP import OK"

echo "==> search-skills setup"
SETUP_HOME="$TMP_HOME/search-setup"
printf '{"exa":"exa_test_value","tavily":"tavily_test_value","grok":"grok_test_value","mineru":"mineru_test_value"}' |
  HOME="$SETUP_HOME" python3 scripts/search_skills_setup.py >"$TMP_HOME/search-setup.out"
if grep -q 'test_value' "$TMP_HOME/search-setup.out"; then
  echo "    search-skills setup leaked a secret"
  exit 1
fi
python3 - "$SETUP_HOME" "$TMP_HOME/search-setup.out" <<'PY'
import json
import os
import stat
import sys

root = sys.argv[1]
cred_path = os.path.join(root, ".openclaw", "credentials", "search.json")
env_path = os.path.join(root, ".config", "opencode", "skills", "mineru-extract", ".env")
cred = json.load(open(cred_path, encoding="utf-8"))
assert cred["exa"] == "exa_test_value"
assert cred["tavily"] == "tavily_test_value"
assert cred["grok"]["apiKey"] == "grok_test_value"
assert stat.S_IMODE(os.stat(cred_path).st_mode) == 0o600
assert "MINERU_TOKEN=mineru_test_value" in open(env_path, encoding="utf-8").read()
assert stat.S_IMODE(os.stat(env_path).st_mode) == 0o600
assert "mineru_test_value" not in open(sys.argv[2], encoding="utf-8").read()
PY
printf '{"mineru":"mineru_new_value"}' |
  HOME="$SETUP_HOME" python3 scripts/search_skills_setup.py >/dev/null
HOME="$SETUP_HOME" python3 scripts/search_skills_setup.py --status --json >"$TMP_HOME/search-status.json"
python3 - "$TMP_HOME/search-status.json" <<'PY'
import json
import sys

state = json.load(open(sys.argv[1], encoding="utf-8"))
assert state == {"exa": True, "tavily": True, "grok": True, "mineru": True}
PY

echo "==> proxmox setup"
PX_SETUP="$TMP_HOME/proxmox-setup"
mkdir -p "$PX_SETUP"
printf '{"host":"pve.example","port":"8006","user":"root@pam","token_name":"opencode","token_value":"px_secret_token"}' |
  python3 scripts/proxmox_setup.py --config "$PX_SETUP/config.json" >"$PX_SETUP/out.txt"
if grep -q 'px_secret_token' "$PX_SETUP/out.txt"; then
  echo "    proxmox setup leaked a secret"
  exit 1
fi
python3 - "$PX_SETUP" <<'PY'
import json
import os
import stat
import sys

root = sys.argv[1]
path = os.path.join(root, "config.json")
data = json.load(open(path, encoding="utf-8"))
assert data["proxmox"]["host"] == "pve.example"
assert data["auth"]["token_name"] == "opencode"
assert data["auth"]["token_value"] == "px_secret_token"
assert stat.S_IMODE(os.stat(path).st_mode) == 0o600
PY
printf '{"token_name":"rotated"}' |
  python3 scripts/proxmox_setup.py --config "$PX_SETUP/config.json" >/dev/null
python3 scripts/proxmox_setup.py --config "$PX_SETUP/config.json" --status --json \
  >"$PX_SETUP/status.json"
python3 - "$PX_SETUP/status.json" "$PX_SETUP/config.json" <<'PY'
import json
import sys

state = json.load(open(sys.argv[1], encoding="utf-8"))
config = json.load(open(sys.argv[2], encoding="utf-8"))
assert state["configured"] is True
assert config["auth"]["token_name"] == "rotated"
assert config["auth"]["token_value"] == "px_secret_token"
PY
KUBE_TEST="$TMP_HOME/kube-test"
mkdir -p "$KUBE_TEST/work" "${KUBE_TEST}work" "${KUBE_TEST}_DIR"
touch "$KUBE_TEST/config" "$KUBE_TEST/work/a.yaml" "$KUBE_TEST/work/b.yaml" \
  "${KUBE_TEST}work/a.yaml" "${KUBE_TEST}_DIR/a.yaml"
KUBE_TILDE="~"
check_kubeconfig() {
  local value="$1" expected="$2"
  printf 'KUBECONFIG=%s\n' "$value" > "$KUBE_TEST/secrets.env"
  env -u KUBECONFIG HOME="$KUBE_TEST" python3 scripts/install_mcp.py list \
    --secrets "$KUBE_TEST/secrets.env" --json > "$KUBE_TEST/list.json"
  python3 - "$KUBE_TEST/list.json" "$expected" <<'PY'
import json
import sys

rows = json.load(open(sys.argv[1], encoding="utf-8"))
kube = next(item for item in rows if item["id"] == "kubernetes")
if sys.argv[2] == "missing":
    assert "kubeconfig" in kube["missing"], kube
else:
    assert "kubeconfig" not in kube["missing"], kube
PY
}
check_kubeconfig "$KUBE_TEST/config" present
check_kubeconfig "\$HOME/work/a.yaml" present
check_kubeconfig "\"\$HOME/work/a.yaml\"" present
check_kubeconfig "\${HOME}/work/a.yaml" present
check_kubeconfig "$KUBE_TILDE/work/a.yaml" present
check_kubeconfig "$KUBE_TEST/work/missing.yaml:$KUBE_TEST/work/a.yaml" present
check_kubeconfig "\$HOME/work/a.yaml:$KUBE_TEST/work/b.yaml" present
check_kubeconfig "$KUBE_TEST/work/missing.yaml:$KUBE_TILDE/work/b.yaml" present
check_kubeconfig "$KUBE_TEST/work/missing.yaml" missing
check_kubeconfig "$KUBE_TEST/work/missing.yaml:$KUBE_TEST/work/other.yaml" missing
check_kubeconfig "\${HOME}/work/missing.yaml" missing
check_kubeconfig "\$HOMEwork/a.yaml" missing
check_kubeconfig "\$HOME_DIR/a.yaml" missing
export OTHER="$KUBE_TEST"
check_kubeconfig "\$OTHER/work/a.yaml" missing
unset OTHER
KUBE_PWNED="$KUBE_TEST/should-not-exist"
check_kubeconfig "\$(touch $KUBE_PWNED)" missing
test ! -e "$KUBE_PWNED"
KUBE_BACKTICK="$(printf '\140')"
check_kubeconfig "${KUBE_BACKTICK}touch $KUBE_PWNED${KUBE_BACKTICK}" missing
test ! -e "$KUBE_PWNED"

echo "==> mechanus models"
MECH_SETUP="$TMP_HOME/mechanus-setup"
mkdir -p "$MECH_SETUP"
cat > "$MECH_SETUP/config.jsonc" <<'JSON'
{"agents":{"auto":{"mode":"primary"},"MONOLITH-00":{"model":"deepseek/deepseek-v4-pro"},"ASU-001":{"model":"deepseek/deepseek-flash"},"ARBITER":{"model":"deepseek/deepseek-v4-pro"},"RECON":{"model":"deepseek/deepseek-flash"}}}
JSON
python3 scripts/mechanus_setup.py --config "$MECH_SETUP/config.jsonc" --status --json \
  >"$MECH_SETUP/status.json"
python3 - "$MECH_SETUP/status.json" <<'PY'
import json
import sys

models = json.load(open(sys.argv[1], encoding="utf-8"))
assert models["MONOLITH-00"] == "deepseek/deepseek-v4-pro"
assert models["RECON"] == "deepseek/deepseek-flash"
PY
printf '{"ASU-001":"opencode/deepseek-v4.1-flash-free","RECON":"opencode/flint-v1.1-free"}' |
  python3 scripts/mechanus_setup.py --config "$MECH_SETUP/config.jsonc" >/dev/null
python3 scripts/mechanus_setup.py --config "$MECH_SETUP/config.jsonc" --status --json \
  >"$MECH_SETUP/status2.json"
python3 - "$MECH_SETUP/status2.json" <<'PY'
import json
import sys

models = json.load(open(sys.argv[1], encoding="utf-8"))
assert models["ASU-001"] == "opencode/deepseek-v4.1-flash-free"
assert models["RECON"] == "opencode/flint-v1.1-free"
assert models["MONOLITH-00"] == "deepseek/deepseek-v4-pro"
PY

echo "==> shop catalogs"
python3 scripts/shop_catalog.py --check >/dev/null
python3 - <<'PY'
import json

skills = json.load(open("local-extension/open-codev-shop/catalog/skills.json", encoding="utf-8"))
by_id = {item["id"]: item for item in skills["skills"]}
assert by_id["caveman"]["autoinvoke"] is False
assert by_id["modern-web"]["kind"] == "cli"
assert by_id["modern-web"]["note"]
assert by_id["mechanus"]["kind"] == "plugin"
assert by_id["mechanus"]["plugin"]["default_agent"] == "MONOLITH-00"
assert by_id["modern-web"]["kind"] == "cli"
assert by_id["modern-web"]["cli"]["skill"] == "modern-web-guidance"
assert by_id["search-skills"]["kind"] == "pack"
assert by_id["search-skills"]["python_deps"]
assert by_id["search-skills"]["license"] == "MIT"
PY
SHOP_ROOT="$TMP_HOME/shop-root"
mkdir -p "$SHOP_ROOT/languages/a" "$SHOP_ROOT/languages/b" "$SHOP_ROOT/mcp" "$SHOP_ROOT/skills"
printf '{"id": "dup", "name": "A"}' > "$SHOP_ROOT/languages/a/language.json"
printf '{"id": "dup", "name": "B"}' > "$SHOP_ROOT/languages/b/language.json"
printf '{"servers": []}' > "$SHOP_ROOT/mcp/catalog.json"
printf '{"skills": []}' > "$SHOP_ROOT/skills/catalog.json"
if python3 scripts/shop_catalog.py --root "$SHOP_ROOT" --dest "$TMP_HOME/shop-out" >/dev/null 2>&1; then
  echo "    expected duplicate language id to fail"
  exit 1
fi
rm -rf "$SHOP_ROOT/languages/a" "$SHOP_ROOT/languages/b"
if python3 scripts/shop_catalog.py --root "$SHOP_ROOT" --dest "$TMP_HOME/shop-out" >/dev/null 2>&1; then
  echo "    expected missing language manifests to fail"
  exit 1
fi

echo "==> backup retention"
BK_HOME="$TMP_HOME/backups"
mkdir -p "$BK_HOME/.config/opencode"
for ts in 100 200 300; do
  echo x > "$BK_HOME/.config/opencode/opencode.jsonc.bak.$ts"
done
python3 - "$BK_HOME" <<'PY'
import os
import sys

root = sys.argv[1]
for ts in (100, 200, 300):
    path = os.path.join(root, ".config/opencode", f"opencode.jsonc.bak.{ts}")
    os.utime(path, (ts, ts))
PY
echo keep > "$BK_HOME/.config/opencode/notes.bak.100"
HOME="$BK_HOME" python3 scripts/doctor.py --no-network --json \
  --prune-backups 2 --dry-run >"$TMP_HOME/backup-dry.json" || true
python3 - "$TMP_HOME/backup-dry.json" "$BK_HOME" <<'PY'
import json
import os
import sys

report = json.load(open(sys.argv[1], encoding="utf-8"))
assert report["prune"]["dry_run"] is True
assert len(report["prune"]["removed"]) == 1, report["prune"]
root = sys.argv[2]
for ts in (100, 200, 300):
    assert os.path.exists(os.path.join(root, ".config/opencode", f"opencode.jsonc.bak.{ts}"))
PY
HOME="$BK_HOME" python3 scripts/doctor.py --no-network --json \
  --prune-backups 2 >"$TMP_HOME/backup-real.json" || true
python3 - "$BK_HOME" <<'PY'
import os
import sys

root = sys.argv[1]
assert not os.path.exists(os.path.join(root, ".config/opencode/opencode.jsonc.bak.100"))
assert os.path.exists(os.path.join(root, ".config/opencode/opencode.jsonc.bak.200"))
assert os.path.exists(os.path.join(root, ".config/opencode/opencode.jsonc.bak.300"))
assert os.path.exists(os.path.join(root, ".config/opencode/notes.bak.100"))
PY
for i in $(seq 1 21); do
  echo x > "$BK_HOME/.config/opencode/opencode.jsonc.bak.$((1000 + i))"
done
HOME="$BK_HOME" python3 scripts/doctor.py --no-network --json \
  >"$TMP_HOME/backup-warn.json" || true
python3 - "$TMP_HOME/backup-warn.json" <<'PY'
import json
import sys

report = json.load(open(sys.argv[1], encoding="utf-8"))
checks = {check["name"]: check for check in report["checks"]}
assert checks["backups"]["status"] == "warn", checks.get("backups")
PY

SNIP_BK_HOME="$TMP_HOME/snippet-backup-prune"
SNIP_BK_DIRS=(
  "$SNIP_BK_HOME/.config/Code - OSS/User/snippets"
  "$SNIP_BK_HOME/.config/VSCodium/User/snippets"
)
for dir in "${SNIP_BK_DIRS[@]}"; do
  mkdir -p "$dir"
  printf '{"mine":{"prefix":"mine","body":["x"]}}\n' > "$dir/python.json"
  for ts in 100 200 300 400 500; do
    echo x > "$dir/python.json.bak.$ts"
  done
done
echo keep > "${SNIP_BK_DIRS[0]}/python.json.bak.old"
ln -s "${SNIP_BK_DIRS[0]}/python.json" "${SNIP_BK_DIRS[0]}/python.json.bak.999"
echo keep > "${SNIP_BK_DIRS[1]}/python.json.bak.old"
ln -s "${SNIP_BK_DIRS[1]}/python.json" "${SNIP_BK_DIRS[1]}/python.json.bak.999"
python3 - "$SNIP_BK_HOME" <<'PY'
import os
import sys

root = sys.argv[1]
for sub in (".config/Code - OSS/User/snippets", ".config/VSCodium/User/snippets"):
    for ts in (100, 200, 300, 400, 500):
        path = os.path.join(root, sub, f"python.json.bak.{ts}")
        os.utime(path, (ts, ts))
PY
HOME="$SNIP_BK_HOME" python3 scripts/doctor.py --no-network --json \
  --prune-backups 2 --dry-run >"$TMP_HOME/snippet-bk-dry.json" || true
python3 - "$TMP_HOME/snippet-bk-dry.json" "$SNIP_BK_HOME" <<'PY'
import json
import os
import sys

report = json.load(open(sys.argv[1], encoding="utf-8"))
assert report["prune"]["dry_run"] is True
assert len(report["prune"]["removed"]) == 6, report["prune"]
expected = '{"mine":{"prefix":"mine","body":["x"]}}\n'
root = sys.argv[2]
for sub in (".config/Code - OSS/User/snippets", ".config/VSCodium/User/snippets"):
    folder = os.path.join(root, sub)
    for ts in (100, 200, 300, 400, 500):
        assert os.path.exists(os.path.join(folder, f"python.json.bak.{ts}"))
    assert open(os.path.join(folder, "python.json"), encoding="utf-8").read() == expected
PY
HOME="$SNIP_BK_HOME" python3 scripts/doctor.py --no-network --json \
  --prune-backups 2 >"$TMP_HOME/snippet-bk-real.json" || true
python3 - "$SNIP_BK_HOME" <<'PY'
import os
import sys

root = sys.argv[1]
expected = '{"mine":{"prefix":"mine","body":["x"]}}\n'
for sub in (".config/Code - OSS/User/snippets", ".config/VSCodium/User/snippets"):
    folder = os.path.join(root, sub)
    for ts in (100, 200, 300):
        assert not os.path.exists(os.path.join(folder, f"python.json.bak.{ts}"))
    for ts in (400, 500):
        assert os.path.exists(os.path.join(folder, f"python.json.bak.{ts}"))
    assert open(os.path.join(folder, "python.json"), encoding="utf-8").read() == expected
    assert os.path.exists(os.path.join(folder, "python.json.bak.old"))
    link = os.path.join(folder, "python.json.bak.999")
    assert os.path.islink(link), link
PY
HOME="$SNIP_BK_HOME" python3 scripts/doctor.py --no-network --json \
  --prune-backups 0 >"$TMP_HOME/snippet-bk-zero.json" || true
python3 - "$SNIP_BK_HOME" <<'PY'
import os
import sys

root = sys.argv[1]
for sub in (".config/Code - OSS/User/snippets", ".config/VSCodium/User/snippets"):
    folder = os.path.join(root, sub)
    for ts in (100, 200, 300, 400, 500):
        assert not os.path.exists(os.path.join(folder, f"python.json.bak.{ts}"))
    old = os.path.join(folder, "python.json.bak.old")
    assert os.path.isfile(old), old
    link = os.path.join(folder, "python.json.bak.999")
    assert os.path.islink(link), link
PY
SNIP_WARN_HOME="$TMP_HOME/snippet-backup-warn"
mkdir -p "$SNIP_WARN_HOME/.config/VSCodium/User/snippets"
printf '{"mine":{"prefix":"mine","body":["x"]}}\n' \
  > "$SNIP_WARN_HOME/.config/VSCodium/User/snippets/python.json"
for i in $(seq 1 21); do
  echo x > "$SNIP_WARN_HOME/.config/VSCodium/User/snippets/python.json.bak.$((1000 + i))"
done
HOME="$SNIP_WARN_HOME" python3 scripts/doctor.py --no-network --json \
  >"$TMP_HOME/snippet-bk-warn.json" || true
python3 - "$TMP_HOME/snippet-bk-warn.json" <<'PY'
import json
import sys

report = json.load(open(sys.argv[1], encoding="utf-8"))
checks = {check["name"]: check for check in report["checks"]}
assert checks["backups"]["status"] == "warn", checks.get("backups")
PY

echo "==> uninstall"
UN_HOME="$TMP_HOME/uninstall"
mkdir -p "$UN_HOME/.config/opencode/bin" "$UN_HOME/.config/opencode/mcp" \
  "$UN_HOME/.config/opencode/commands/permissions" \
  "$UN_HOME/.config/opencode/skills/keep-skill" \
  "$UN_HOME/.config/opencode/skills/managed-skill" \
  "$UN_HOME/.vscode-oss/extensions/local.opencode-chat-1.0.0" \
  "$UN_HOME/.local/share/open-codev"
cat > "$UN_HOME/.config/opencode/opencode.jsonc" <<'JSON'
{
  "model": "user/model",
  "share": "disabled",
  "update": "notify",
  "websearch": false,
  "mcp": {"servers": {"github": {"type": "local"}, "mine": {"type": "local"}}}
}
JSON
cat > "$UN_HOME/.config/opencode/mcp-managed.json" <<'JSON'
{"managed": {"github": {"disabled": false}}}
JSON
cat > "$UN_HOME/.config/opencode/skills.lock.json" <<'JSON'
{"skills": {"managed-skill": {"commit": "abc"}}}
JSON
printf 'SECRET=1\n' > "$UN_HOME/.config/opencode/secrets.env"
chmod 600 "$UN_HOME/.config/opencode/secrets.env"
printf '{"skills": []}\n' > "$UN_HOME/.config/opencode/skills.user.json"
printf '{"servers": []}\n' > "$UN_HOME/.config/opencode/mcp.user.json"
touch "$UN_HOME/.config/opencode/bin/ocdoctor" \
  "$UN_HOME/.config/opencode/mcp/github.sh" \
  "$UN_HOME/.config/opencode/commands/permissions.md" \
  "$UN_HOME/.config/opencode/commands/permissions/auto.md" \
  "$UN_HOME/.config/opencode/skills/keep-skill/SKILL.md" \
  "$UN_HOME/.config/opencode/skills/managed-skill/SKILL.md"
cat > "$UN_HOME/.vscode-oss/extensions/extensions.json" <<'JSON'
[{"identifier": {"id": "local.opencode-chat"}}, {"identifier": {"id": "user.keep"}}]
JSON
cat > "$UN_HOME/.bashrc" <<'EOF'
# user line
# >>> open-coDEV >>>
alias ocdeps='x'
# <<< open-coDEV <<<
# after line
EOF
cp "$UN_HOME/.bashrc" "$UN_HOME/.zshrc"
mkdir -p "$UN_HOME/.config/fish/conf.d"
touch "$UN_HOME/.config/fish/conf.d/open-coDEV.fish"
touch "$UN_HOME/.local/share/open-codev/deps.lock.json"
mkdir -p "$UN_HOME/.local/share/open-codev/wsl-launcher"
touch "$UN_HOME/.local/share/open-codev/wsl-launcher/open-coDEV.cmd"
HOME="$UN_HOME" EDITOR_CLI=code-does-not-exist ./install.sh --uninstall >/dev/null
if grep -q '# >>> open-coDEV >>>' "$UN_HOME/.bashrc"; then
  echo "    uninstall left the shell block"
  exit 1
fi
grep -q '# user line' "$UN_HOME/.bashrc"
grep -q '# after line' "$UN_HOME/.bashrc"
[[ -f "$UN_HOME/.config/opencode/secrets.env" ]]
[[ -f "$UN_HOME/.config/opencode/skills.user.json" ]]
[[ -f "$UN_HOME/.config/opencode/mcp.user.json" ]]
[[ -d "$UN_HOME/.local/share/open-codev" ]]
[[ ! -e "$UN_HOME/.local/share/open-codev/wsl-launcher" ]]
[[ ! -e "$UN_HOME/.config/opencode/mcp" ]]
[[ ! -e "$UN_HOME/.config/opencode/mcp-managed.json" ]]
[[ ! -e "$UN_HOME/.config/opencode/skills/managed-skill" ]]
[[ -d "$UN_HOME/.config/opencode/skills/keep-skill" ]]
[[ ! -e "$UN_HOME/.vscode-oss/extensions/local.opencode-chat-1.0.0" ]]
python3 - "$UN_HOME/.config/opencode/opencode.jsonc" "$UN_HOME/.vscode-oss/extensions/extensions.json" <<'PY'
import json
import sys

config = json.load(open(sys.argv[1], encoding="utf-8"))
servers = config.get("mcp", {}).get("servers", {})
assert "github" not in servers, "managed MCP was not removed"
assert "mine" in servers, "user MCP was removed"
assert "share" not in config, "default privacy key was not removed"
extensions = json.load(open(sys.argv[2], encoding="utf-8"))
ids = {item["identifier"]["id"] for item in extensions}
assert ids == {"user.keep"}, extensions
print("    uninstall cleanup OK")
PY
HOME="$UN_HOME" EDITOR_CLI=code-does-not-exist ./install.sh --uninstall --purge >/dev/null
[[ ! -e "$UN_HOME/.config/opencode/secrets.env" ]]
[[ ! -e "$UN_HOME/.config/opencode/skills.user.json" ]]
[[ ! -e "$UN_HOME/.config/opencode/mcp.user.json" ]]
[[ ! -e "$UN_HOME/.local/share/open-codev" ]]

# cmp is missing on a minimal Fedora.
un_same() { [[ "$(cat "$1")" == "$(cat "$2")" ]]; }
UN_PLUGIN_SRC="$TMP_HOME/uninstall-plugin-src"
mkdir -p "$UN_PLUGIN_SRC/agents" "$UN_PLUGIN_SRC/skills/mechanus"
printf '# monolith\n' > "$UN_PLUGIN_SRC/agents/MONOLITH-00.md"
printf '# arbiter\n' > "$UN_PLUGIN_SRC/agents/ARBITER.md"
printf '# mechanus\n' > "$UN_PLUGIN_SRC/skills/mechanus/SKILL.md"
cat > "$UN_PLUGIN_SRC/opencode.json" <<'JSON'
{"default_agent":"MONOLITH-00","agents":{"MONOLITH-00":{"description":"orchestrator","mode":"primary","model":"a/b","system":"{file:/workspace/mechanus/agents/MONOLITH-00.md}"},"ARBITER":{"description":"reviewer","mode":"subagent","model":"a/b","system":"{file:/workspace/mechanus/agents/ARBITER.md}"}}}
JSON
install_fake_mechanus() {
  local home="$1"
  HOME="$home" python3 - "$UN_PLUGIN_SRC" "$home" <<'PY'
import os
import shutil
import sys

sys.path.insert(0, "scripts")
import install_skills

src, home = sys.argv[1:3]


def fake_clone(entry, dest):
    for item in ("agents", "opencode.json", "skills"):
        source = os.path.join(src, item)
        target = os.path.join(dest, item)
        if os.path.isdir(source):
            shutil.copytree(source, target)
        else:
            shutil.copy2(source, target)
    return "b" * 40


install_skills.clone_skill_source = fake_clone
base = os.path.join(home, ".config", "opencode")
os.makedirs(base, exist_ok=True)
sys.argv = [
    "install_skills.py", "install", "--ids", "mechanus",
    "--dest", os.path.join(base, "skills"),
    "--lock", os.path.join(base, "skills.lock.json"),
    "--config", os.path.join(base, "opencode.jsonc"),
    "--agents", os.path.join(base, "agents"),
    "--no-audit",
]
assert install_skills.main() == 0
PY
}
# One file per agent, with its settings at the top (mechanus since 2026-12-28).
python3 - "$UN_PLUGIN_SRC" "$TMP_HOME/agent-files" <<'PY'
import json
import os
import shutil
import sys

sys.path.insert(0, "scripts")
import install_skills

old, base = sys.argv[1:3]
new = os.path.join(base, "src")
shutil.copytree(old, new)
config = os.path.join(base, "opencode.jsonc")
agents = os.path.join(base, "agents")
entry = {"id": "mechanus", "plugin": {"default_agent": "MONOLITH-00"}}
with open(os.path.join(new, "opencode.json"), "w", encoding="utf-8") as handle:
    handle.write('{"default_agent": "MONOLITH-00"}')
HEAD = {
    "MONOLITH-00": '---\ndescription: "Talks: plans"\nmode: primary\nmodel: c/d#high\n---\n# monolith\n\n---\nend\n',
    "ARBITER": '---\ndescription: "reviewer"\nmode: subagent\nmodel: c/d#low\nsteps: 80\n'
    'permissions:\n  - action: edit\n    resource: "*"\n    effect: deny\n---\n\n# arbiter\n',
}


def write(name, text):
    with open(os.path.join(new, "agents", name + ".md"), "w", encoding="utf-8") as handle:
        handle.write(text)


def read(path=config):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


for name, text in HEAD.items():
    write(name, text)
mine = {"agents": {"ARBITER": {"model": "my/model", "system": "my own"}}}
with open(config, "w", encoding="utf-8") as handle:
    json.dump(mine, handle)

# Older form first, a model chosen by the user, then the new form.
record = install_skills.install_plugin(entry, old, config, agents)
changed = read()
changed["agents"]["MONOLITH-00"]["model"] = "chosen/one"
with open(config, "w", encoding="utf-8") as handle:
    json.dump(changed, handle)
record = install_skills.install_plugin(entry, new, config, agents, previous_record=record)
got = read()["agents"]
prompt = os.path.join(agents, "mechanus", "ARBITER.md")
assert got["ARBITER"] == {
    "description": "reviewer",
    "mode": "subagent",
    "model": "c/d#low",
    "steps": 80,
    "permissions": [{"action": "edit", "resource": "*", "effect": "deny"}],
    "system": "{file:" + prompt + "}",
}, got
assert got["MONOLITH-00"]["model"] == "chosen/one", got
assert got["MONOLITH-00"]["description"] == "Talks: plans", got
with open(prompt, encoding="utf-8") as handle:
    assert handle.read() == "# arbiter\n"
with open(os.path.join(agents, "mechanus", "MONOLITH-00.md"), encoding="utf-8") as handle:
    assert handle.read() == "# monolith\n\n---\nend\n"

# Settings that cannot be read stop the install before anything changes.
before = read()
for bad in (
    "# no header\n",
    "---\nmode: subagent\n---\n",
    "---\nmodel: a/b\n---\n# x\n",
    "---\nmode: subagent\npermissions:\n---\n# x\n",
    "---\nmode: subagent\npermissions: {edit: deny}\n---\n# x\n",
    "---\nmode: subagent\npermissions:\n- action: edit\n---\n# x\n",
    "---\nmode: subagent\nmode: primary\n---\n# x\n",
    '---\nmode: subagent\ndescription: "open\n---\n# x\n',
    "---\nmode: subagent\n    effect: deny\n---\n# x\n",
    "---\nmode: subagent\nhidden: False\n---\n# x\n",
    "---\nmode: subagent\nsteps: 0x10\n---\n# x\n",
    "---\nmode: subagent\npermissions:\n  - action: edit\n    effect: deny\t# no\n---\n# x\n",
):
    write("ARBITER", bad)
    try:
        install_skills.install_plugin(entry, new, config, agents, previous_record=record)
    except RuntimeError as error:
        assert "ARBITER.md" in str(error), error
    else:
        raise AssertionError(f"accepted: {bad!r}")
    assert read() == before
    assert os.path.isfile(prompt)

# Settings in both places, or a broken user config: the same.
write("ARBITER", HEAD["ARBITER"])
both = os.path.join(base, "both")
shutil.copytree(new, both)
shutil.copy2(os.path.join(old, "opencode.json"), both)
broken = os.path.join(base, "broken.jsonc")
with open(broken, "w", encoding="utf-8") as handle:
    handle.write('{"agents": ')
os.utime(prompt, (1, 1))
for source, path in ((both, config), (new, broken)):
    try:
        install_skills.install_plugin(entry, source, path, agents, previous_record=record)
    except (RuntimeError, ValueError, SystemExit):
        pass
    else:
        raise AssertionError(f"accepted: {source} {path}")
    assert read() == before
    assert os.stat(prompt).st_mtime == 1, "agent files replaced"

install_skills.remove_plugin(entry, record, config, agents)
assert read() == mine, read()
assert not os.path.exists(os.path.join(agents, "mechanus"))
PY
UN_P1="$TMP_HOME/uninstall-plugin"
mkdir -p "$UN_P1/.config/opencode/agents"
printf 'user agent file\n' > "$UN_P1/.config/opencode/agents/user-agent.md"
cat > "$UN_P1/.config/opencode/opencode.jsonc" <<'JSON'
{"agents":{"ARBITER":{"model":"my/model","system":"my own"}}}
JSON
install_fake_mechanus "$UN_P1"
python3 - "$UN_P1/.config/opencode/opencode.jsonc" <<'PY'
import json
import sys

config = json.load(open(sys.argv[1], encoding="utf-8"))
assert config["default_agent"] == "MONOLITH-00", config
assert config["agents"]["ARBITER"]["model"] == "a/b", config
assert "MONOLITH-00" in config["agents"]
PY
cp "$UN_P1/.config/opencode/opencode.jsonc" "$TMP_HOME/uninstall-plugin-before.jsonc"
(cd "$UN_P1" && find . -type f -exec sha256sum {} + | sort) \
  > "$TMP_HOME/uninstall-plugin-dry-before.txt"
HOME="$UN_P1" EDITOR_CLI=none ./install.sh --uninstall --dry-run \
  > "$TMP_HOME/uninstall-plugin-dry.log" 2>&1
grep -q '~ would remove plugin mechanus' "$TMP_HOME/uninstall-plugin-dry.log"
(cd "$UN_P1" && find . -type f -exec sha256sum {} + | sort) \
  > "$TMP_HOME/uninstall-plugin-dry-after.txt"
un_same "$TMP_HOME/uninstall-plugin-dry-before.txt" "$TMP_HOME/uninstall-plugin-dry-after.txt"
[[ -d "$UN_P1/.config/opencode/agents/mechanus" ]]
[[ -f "$UN_P1/.config/opencode/skills.lock.json" ]]
[[ -d "$UN_P1/.config/opencode/skills/mechanus" ]]
chmod 600 "$UN_P1/.config/opencode/"opencode.jsonc*
HOME="$UN_P1" EDITOR_CLI=none ./install.sh --uninstall \
  > "$TMP_HOME/uninstall-plugin.log" 2>&1
if [[ -n "$(find "$UN_P1/.config/opencode" -name 'opencode.jsonc.bak.*' -perm /077)" ]]; then
  echo "    uninstall left a config backup readable by others"
  exit 1
fi
[[ -n "$(find "$UN_P1/.config/opencode" -name 'opencode.jsonc.bak.*')" ]]
[[ ! -e "$UN_P1/.config/opencode/agents/mechanus" ]]
[[ -f "$UN_P1/.config/opencode/agents/user-agent.md" ]]
[[ ! -e "$UN_P1/.config/opencode/skills.lock.json" ]]
[[ ! -e "$UN_P1/.config/opencode/skills/mechanus" ]]
python3 - "$UN_P1/.config/opencode" "$TMP_HOME/uninstall-plugin-before.jsonc" <<'PY'
import glob
import json
import os
import sys

root, before = sys.argv[1:3]
config = json.load(open(os.path.join(root, "opencode.jsonc"), encoding="utf-8"))
assert config.get("agents") == {
    "ARBITER": {"model": "my/model", "system": "my own"}
}, config
assert "default_agent" not in config, config
expected = open(before, "rb").read()
backups = glob.glob(os.path.join(root, "opencode.jsonc.bak.*"))
assert any(open(path, "rb").read() == expected for path in backups), backups
PY
UN_P2="$TMP_HOME/uninstall-plugin-default"
mkdir -p "$UN_P2/.config/opencode"
cat > "$UN_P2/.config/opencode/opencode.jsonc" <<'JSON'
{"agents":{"ARBITER":{"model":"my/model","system":"my own"}}}
JSON
install_fake_mechanus "$UN_P2"
python3 - "$UN_P2/.config/opencode/opencode.jsonc" <<'PY'
import json
import sys

path = sys.argv[1]
config = json.load(open(path, encoding="utf-8"))
config["default_agent"] = "mine"
json.dump(config, open(path, "w", encoding="utf-8"))
PY
printf 'SECRET=1\n' > "$UN_P2/.config/opencode/secrets.env"
HOME="$UN_P2" EDITOR_CLI=none ./install.sh --uninstall --purge >/dev/null
[[ ! -e "$UN_P2/.config/opencode/agents/mechanus" ]]
[[ ! -e "$UN_P2/.config/opencode/agents" ]]
[[ ! -e "$UN_P2/.config/opencode/skills.lock.json" ]]
[[ ! -e "$UN_P2/.config/opencode/secrets.env" ]]
python3 - "$UN_P2/.config/opencode/opencode.jsonc" <<'PY'
import json
import sys

config = json.load(open(sys.argv[1], encoding="utf-8"))
assert config.get("default_agent") == "mine", config
assert "MONOLITH-00" not in config.get("agents", {}), config
assert config["agents"]["ARBITER"] == {
    "model": "my/model",
    "system": "my own",
}, config
PY
UN_P3="$TMP_HOME/uninstall-plugin-fail"
mkdir -p "$UN_P3/.config/opencode"
cat > "$UN_P3/.config/opencode/opencode.jsonc" <<'JSON'
{"agents":{"ARBITER":{"model":"my/model","system":"my own"}}}
JSON
install_fake_mechanus "$UN_P3"
touch "$UN_P3/.config/opencode/mcp-managed.json"
python3 - "$UN_P3/.config/opencode/skills.lock.json" <<'PY'
import json
import sys

path = sys.argv[1]
lock = json.load(open(path, encoding="utf-8"))
lock["plugins"]["mechanus"]["agents"] = 5
json.dump(lock, open(path, "w", encoding="utf-8"))
PY
HOME="$UN_P3" EDITOR_CLI=none ./install.sh --uninstall \
  > "$TMP_HOME/uninstall-plugin-fail.log" 2>&1
grep -q 'warning: could not remove plugin mechanus' "$TMP_HOME/uninstall-plugin-fail.log"
[[ -f "$UN_P3/.config/opencode/skills.lock.json" ]]
[[ ! -e "$UN_P3/.config/opencode/skills/mechanus" ]]
[[ ! -e "$UN_P3/.config/opencode/mcp-managed.json" ]]
python3 - "$UN_P3/.config/opencode/skills.lock.json" <<'PY'
import json
import sys

lock = json.load(open(sys.argv[1], encoding="utf-8"))
assert lock["plugins"]["mechanus"]["previous_agents"]["ARBITER"] == {
    "model": "my/model",
    "system": "my own",
}, lock
PY
UN_P4="$TMP_HOME/uninstall-plugin-double"
mkdir -p "$UN_P4/.config/opencode"
cat > "$UN_P4/.config/opencode/opencode.jsonc" <<'JSON'
{
  "model": "user/model",
  "share": "disabled",
  "update": "notify",
  "websearch": false,
  "mcp": {"servers": {"github": {"type": "local"}, "mine": {"type": "local"}}},
  "agents": {"ARBITER": {"model": "my/model", "system": "my own"}}
}
JSON
cat > "$UN_P4/.config/opencode/mcp-managed.json" <<'JSON'
{"managed": {"github": {"disabled": false}}}
JSON
install_fake_mechanus "$UN_P4"
cp "$UN_P4/.config/opencode/opencode.jsonc" "$TMP_HOME/uninstall-plugin-double-before.jsonc"
NOW=$(python3 -c 'import time; print(int(time.time()))')
for offset in 0 1 2 3 4 5; do
  printf 'pre-existing backup\n' > "$UN_P4/.config/opencode/opencode.jsonc.bak.$((NOW + offset))"
done
HOME="$UN_P4" EDITOR_CLI=none ./install.sh --uninstall >/dev/null
python3 - "$UN_P4/.config/opencode" "$TMP_HOME/uninstall-plugin-double-before.jsonc" "$NOW" <<'PY'
import glob
import json
import os
import sys

root, before, now = sys.argv[1], sys.argv[2], int(sys.argv[3])
config = json.load(open(os.path.join(root, "opencode.jsonc"), encoding="utf-8"))
assert config.get("agents") == {
    "ARBITER": {"model": "my/model", "system": "my own"}
}, config
assert "default_agent" not in config, config
assert "share" not in config and "update" not in config and "websearch" not in config, config
servers = config.get("mcp", {}).get("servers", {})
assert "github" not in servers and "mine" in servers, config
protected = {f"opencode.jsonc.bak.{now + i}" for i in range(6)}
for name in protected:
    path = os.path.join(root, name)
    assert open(path, "rb").read() == b"pre-existing backup\n", path
expected = open(before, "rb").read()
backups = [
    path
    for path in glob.glob(os.path.join(root, "opencode.jsonc.bak.*"))
    if os.path.basename(path) not in protected
]
assert any(open(path, "rb").read() == expected for path in backups), backups
PY
UN_P5="$TMP_HOME/uninstall-plugin-corrupt"
mkdir -p "$UN_P5/.config/opencode"
cat > "$UN_P5/.config/opencode/opencode.jsonc" <<'JSON'
{"agents":{"ARBITER":{"model":"my/model","system":"my own"}}}
JSON
install_fake_mechanus "$UN_P5"
printf 'SECRET=1\n' > "$UN_P5/.config/opencode/secrets.env"
python3 - "$UN_P5/.config/opencode/skills.lock.json" <<'PY'
import json
import sys

path = sys.argv[1]
lock = json.load(open(path, encoding="utf-8"))
old = lock["plugins"].pop("mechanus")
lock["plugins"] = {"corrupt": "not-a-record", "mechanus": old}
json.dump(lock, open(path, "w", encoding="utf-8"))
PY
HOME="$UN_P5" EDITOR_CLI=none ./install.sh --uninstall --purge \
  > "$TMP_HOME/uninstall-plugin-corrupt.log" 2>&1
grep -q 'warning: could not remove plugin corrupt' "$TMP_HOME/uninstall-plugin-corrupt.log"
[[ -f "$UN_P5/.config/opencode/skills.lock.json" ]]
[[ ! -e "$UN_P5/.config/opencode/agents/mechanus" ]]
[[ ! -e "$UN_P5/.config/opencode/skills/mechanus" ]]
[[ ! -e "$UN_P5/.config/opencode/secrets.env" ]]
python3 - "$UN_P5/.config/opencode/opencode.jsonc" <<'PY'
import json
import sys

config = json.load(open(sys.argv[1], encoding="utf-8"))
assert config.get("agents") == {
    "ARBITER": {"model": "my/model", "system": "my own"}
}, config
assert "default_agent" not in config, config
PY
UN_P6="$TMP_HOME/uninstall-plugin-manifest"
mkdir -p "$UN_P6/.config/opencode"
cat > "$UN_P6/.config/opencode/opencode.jsonc" <<'JSON'
{"agents":{"ARBITER":{"model":"my/model","system":"my own"}}}
JSON
printf '{bad\n' > "$UN_P6/.config/opencode/mcp-managed.json"
install_fake_mechanus "$UN_P6"
cp "$UN_P6/.config/opencode/opencode.jsonc" \
  "$TMP_HOME/uninstall-plugin-manifest-before.jsonc"
HOME="$UN_P6" EDITOR_CLI=none ./install.sh --uninstall \
  > "$TMP_HOME/uninstall-plugin-manifest.log" 2>&1
python3 - "$UN_P6/.config/opencode" "$TMP_HOME/uninstall-plugin-manifest-before.jsonc" <<'PY'
import glob
import json
import os
import sys

root, before = sys.argv[1:3]
config = json.load(open(os.path.join(root, "opencode.jsonc"), encoding="utf-8"))
assert config.get("agents") == {
    "ARBITER": {"model": "my/model", "system": "my own"}
}, config
assert "default_agent" not in config, config
expected = open(before, "rb").read()
backups = glob.glob(os.path.join(root, "opencode.jsonc.bak.*"))
assert any(open(path, "rb").read() == expected for path in backups), backups
PY
UN_P7="$TMP_HOME/uninstall-plugin-noskills"
mkdir -p "$UN_P7/.config/opencode/agents/ghost-plugin"
printf '# agent\n' > "$UN_P7/.config/opencode/agents/ghost-plugin/MONOLITH-00.md"
cat > "$UN_P7/.config/opencode/opencode.jsonc" <<'JSON'
{"agents":{"ARBITER":{"model":"my/model","system":"my own"},"MONOLITH-00":{"model":"a/b"}},"default_agent":"MONOLITH-00"}
JSON
python3 - "$UN_P7" <<'PY'
import json
import os
import sys

base = os.path.join(sys.argv[1], ".config", "opencode")
lock = {
    "plugins": {
        "ghost-plugin": {
            "agents": ["MONOLITH-00", "ARBITER"],
            "previous_agents": {"ARBITER": {"model": "my/model", "system": "my own"}},
            "default_agent": "MONOLITH-00",
            "previous_default_agent": None,
            "agents_dir": os.path.join(base, "agents", "ghost-plugin"),
        }
    }
}
json.dump(lock, open(os.path.join(base, "skills.lock.json"), "w", encoding="utf-8"))
PY
HOME="$UN_P7" EDITOR_CLI=none ./install.sh --uninstall >/dev/null
[[ ! -e "$UN_P7/.config/opencode/agents/ghost-plugin" ]]
[[ ! -e "$UN_P7/.config/opencode/skills.lock.json" ]]
python3 - "$UN_P7/.config/opencode/opencode.jsonc" <<'PY'
import json
import sys

config = json.load(open(sys.argv[1], encoding="utf-8"))
assert config == {
    "agents": {"ARBITER": {"model": "my/model", "system": "my own"}}
}, config
PY
UN_P8="$TMP_HOME/uninstall-plugin-dry-empty"
mkdir -p "$UN_P8/.config/opencode/skills/managed-skill"
cat > "$UN_P8/.config/opencode/opencode.jsonc" <<'JSON'
{"model":"user/model"}
JSON
printf '# skill\n' > "$UN_P8/.config/opencode/skills/managed-skill/SKILL.md"
(cd "$UN_P8" && find . -type f -exec sha256sum {} + | sort) \
  > "$TMP_HOME/uninstall-plugin-dry-empty-before1.txt"
HOME="$UN_P8" EDITOR_CLI=none ./install.sh --uninstall --dry-run \
  > "$TMP_HOME/uninstall-plugin-dry-empty1.log" 2>&1
if grep -q '~ would remove plugin' "$TMP_HOME/uninstall-plugin-dry-empty1.log"; then
  echo "    dry-run listed a plugin without a lock"
  exit 1
fi
(cd "$UN_P8" && find . -type f -exec sha256sum {} + | sort) \
  > "$TMP_HOME/uninstall-plugin-dry-empty-after1.txt"
un_same "$TMP_HOME/uninstall-plugin-dry-empty-before1.txt" \
  "$TMP_HOME/uninstall-plugin-dry-empty-after1.txt"
cat > "$UN_P8/.config/opencode/skills.lock.json" <<'JSON'
{"skills": {"managed-skill": {"commit": "abc"}}}
JSON
(cd "$UN_P8" && find . -type f -exec sha256sum {} + | sort) \
  > "$TMP_HOME/uninstall-plugin-dry-empty-before2.txt"
HOME="$UN_P8" EDITOR_CLI=none ./install.sh --uninstall --dry-run \
  > "$TMP_HOME/uninstall-plugin-dry-empty2.log" 2>&1
if grep -q '~ would remove plugin' "$TMP_HOME/uninstall-plugin-dry-empty2.log"; then
  echo "    dry-run listed a plugin without a plugins map"
  exit 1
fi
(cd "$UN_P8" && find . -type f -exec sha256sum {} + | sort) \
  > "$TMP_HOME/uninstall-plugin-dry-empty-after2.txt"
un_same "$TMP_HOME/uninstall-plugin-dry-empty-before2.txt" \
  "$TMP_HOME/uninstall-plugin-dry-empty-after2.txt"
UN_P9="$TMP_HOME/uninstall-plugin-badconfig"
mkdir -p "$UN_P9/.config/opencode"
printf '{bad\n' > "$UN_P9/.config/opencode/opencode.jsonc"
printf '{"skills": {}}\n' > "$UN_P9/.config/opencode/skills.lock.json"
touch "$UN_P9/.config/opencode/mcp-managed.json"
HOME="$UN_P9" EDITOR_CLI=none ./install.sh --uninstall \
  > "$TMP_HOME/uninstall-plugin-badconfig.log" 2>&1
if grep -q 'Traceback' "$TMP_HOME/uninstall-plugin-badconfig.log"; then
  echo "    malformed config raised a traceback"
  exit 1
fi
grep -q 'warning: could not read' "$TMP_HOME/uninstall-plugin-badconfig.log"
[[ -f "$UN_P9/.config/opencode/skills.lock.json" ]]
[[ ! -e "$UN_P9/.config/opencode/mcp-managed.json" ]]
if compgen -G "$UN_P9/.config/opencode/opencode.jsonc.bak.*" >/dev/null; then
  echo "    backup created for an unchanged malformed config"
  exit 1
fi
UN_P10="$TMP_HOME/uninstall-plugin-unchanged"
mkdir -p "$UN_P10/.config/opencode"
printf '{"model":"user/model"}\n' > "$UN_P10/.config/opencode/opencode.jsonc"
printf '{"skills": {}}\n' > "$UN_P10/.config/opencode/skills.lock.json"
HOME="$UN_P10" EDITOR_CLI=none ./install.sh --uninstall >/dev/null
if compgen -G "$UN_P10/.config/opencode/opencode.jsonc.bak.*" >/dev/null; then
  echo "    backup created for an unchanged config"
  exit 1
fi
grep -q '"model":"user/model"' "$UN_P10/.config/opencode/opencode.jsonc"
[[ ! -e "$UN_P10/.config/opencode/skills.lock.json" ]]
UN_P11="$TMP_HOME/uninstall-plugin-badid"
mkdir -p "$UN_P11/.config/opencode"
printf '{"model":"user/model"}\n' > "$UN_P11/.config/opencode/opencode.jsonc"
printf '{"plugins": {"": {"agents": [], "previous_agents": {}}}}\n' \
  > "$UN_P11/.config/opencode/skills.lock.json"
HOME="$UN_P11" EDITOR_CLI=none ./install.sh --uninstall \
  > "$TMP_HOME/uninstall-plugin-badid.log" 2>&1
grep -q 'invalid plugin id' "$TMP_HOME/uninstall-plugin-badid.log"
[[ -f "$UN_P11/.config/opencode/skills.lock.json" ]]
if compgen -G "$UN_P11/.config/opencode/opencode.jsonc.bak.*" >/dev/null; then
  echo "    backup created for an unchanged config with bad plugin id"
  exit 1
fi
UN_P12="$TMP_HOME/uninstall-plugin-badconfig-plugin"
mkdir -p "$UN_P12/.config/opencode"
printf '{"agents":{"ARBITER":{"model":"my/model","system":"my own"}}}\n' \
  > "$UN_P12/.config/opencode/opencode.jsonc"
install_fake_mechanus "$UN_P12"
printf '{bad\n' > "$UN_P12/.config/opencode/opencode.jsonc"
rm -f "$UN_P12/.config/opencode/opencode.jsonc.bak."*
cp "$UN_P12/.config/opencode/opencode.jsonc" "${TMP_HOME}/uninstall-plugin-badconfig-plugin.orig"
HOME="$UN_P12" EDITOR_CLI=none ./install.sh --uninstall \
  > "$TMP_HOME/uninstall-plugin-badconfig-plugin.log" 2>&1
if grep -q 'Traceback' "$TMP_HOME/uninstall-plugin-badconfig-plugin.log"; then
  echo "    malformed config with a plugin raised a traceback"
  exit 1
fi
grep -q 'warning: could not read' \
  "$TMP_HOME/uninstall-plugin-badconfig-plugin.log"
grep -q 'warning: could not remove plugin mechanus' \
  "$TMP_HOME/uninstall-plugin-badconfig-plugin.log"
[[ -f "$UN_P12/.config/opencode/skills.lock.json" ]]
if compgen -G "$UN_P12/.config/opencode/opencode.jsonc.bak.*" >/dev/null; then
  echo "    backup created for an unchanged malformed config with a plugin"
  exit 1
fi
un_same "${TMP_HOME}/uninstall-plugin-badconfig-plugin.orig" \
  "$UN_P12/.config/opencode/opencode.jsonc"

echo "==> WSL launcher"
WSL_HOME="$TMP_HOME/wsl"
HOME="$WSL_HOME" ./install.sh --with-wsl-launcher --wsl-distro TestDistro \
  --dry-run --skip-extensions --skip-skills --skip-shell >/dev/null
if [[ -e "$WSL_HOME/.local/share/open-codev/wsl-launcher" ]]; then
  echo "    WSL dry-run wrote files"
  exit 1
fi
HOME="$WSL_HOME" EDITOR_CLI=code-oss ./install.sh --with-wsl-launcher --wsl-distro TestDistro \
  --non-interactive --skip-extensions --skip-skills --skip-shell >/dev/null
python3 - "$WSL_HOME/.local/share/open-codev/wsl-launcher" <<'PY'
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
cmd = root / "open-coDEV.cmd"
ps1 = root / "install-shortcut.ps1"
unps1 = root / "uninstall-shortcut.ps1"
readme = root / "README.txt"
for path in (cmd, ps1, unps1, readme):
    assert path.is_file(), path
    raw = path.read_bytes()
    assert b"\r\n" in raw and b"\n" not in raw.replace(b"\r\n", b""), path
text = cmd.read_text(encoding="utf-8")
assert 'set "DISTRO=TestDistro"' in text
assert 'set "EDITOR=code-oss"' in text
assert "wslg.exe" in text and "wsl.exe" in text
assert '--cd "%TARGET%"' in text and "wslpath" not in text
assert "DONT_PROMPT_WSL_INSTALL=1" in text
assert "open-codev-wsl-window.py --editor %EDITOR%;" in text
# Windows pins a shortcut to the taskbar only when its target is a program.
link = '"/d /c @`"$target`""'
made, removed = (f.read_text(encoding="utf-8") for f in (ps1, unps1))
assert r"TargetPath = Join-Path $env:SystemRoot 'System32\cmd.exe'" in made
assert f"Arguments = {link}" in made and f"Arguments -ne {link}" in removed
assert "TargetPath -ne $target" in removed, "removes the shortcuts of v0.4.0 too"
assert "Remove-Item" in removed
assert r"\\wsl$\TestDistro" in readme.read_text(encoding="utf-8")
print("    WSL launcher output OK")
PY
if ./install.sh --wsl-distro TestDistro --dry-run --skip-extensions \
  --skip-skills --skip-shell >/dev/null 2>&1; then
  echo "    expected --wsl-distro without --with-wsl-launcher to fail"
  exit 1
fi
if python3 scripts/wsl_launcher.py generate --dest "$TMP_HOME/bad" \
  --distro 'bad name' >/dev/null 2>&1; then
  echo "    expected an invalid distro name to fail"
  exit 1
fi

echo "==> WSL install on Windows (fake interop)"
WIN_ROOT="$TMP_HOME/win"
WIN_BIN="$TMP_HOME/winbin"
mkdir -p "$WIN_ROOT/LocalAppData" "$WIN_BIN"
cat > "$WIN_BIN/powershell.exe" <<SH
#!/usr/bin/env bash
case "\$*" in
  *-Command*) printf 'C:\\\\Users\\\\Test\\\\AppData\\\\Local\\r\\n' ;;
  *-File*) printf '%s\n' "\${@: -1}" >> "$WIN_ROOT/ps.log"; printf 'Created shortcut\\r\\n' ;;
esac
SH
cat > "$WIN_BIN/wslpath" <<SH
#!/usr/bin/env bash
case "\$2" in
  'C:\\Users\\Test\\AppData\\Local\\open-coDEV') printf '%s\n' "$WIN_ROOT/LocalAppData/open-coDEV" ;;
  *) exit 1 ;;
esac
SH
# wsl.exe -l -q prints UTF-16LE with a BOM.
printf '#!/usr/bin/env bash\nprintf "\\xff\\xfeT\\0e\\0s\\0t\\0D\\0i\\0s\\0t\\0r\\0o\\0\\r\\0\\n\\0"\n' \
  > "$WIN_BIN/wsl.exe"
# A Linux editor: without it `codium` can be the one of Windows, in PATH on WSL.
printf '#!/bin/sh\nexit 0\n' > "$WIN_BIN/codium"
chmod +x "$WIN_BIN"/*
if PATH="$WIN_BIN:$PATH" python3 scripts/wsl_launcher.py install-windows \
  --distro Missing >"$TMP_HOME/wsl-missing.log" 2>&1; then
  echo "    expected an unknown WSL distro to fail"
  exit 1
fi
grep -q "available: TestDistro" "$TMP_HOME/wsl-missing.log"
[[ ! -e "$WIN_ROOT/LocalAppData/open-coDEV" ]]
WIN_HOME="$TMP_HOME/wsl-win"
PATH="$WIN_BIN:$PATH" HOME="$WIN_HOME" OPEN_CODEV_WSL=1 WSL_DISTRO_NAME=TestDistro \
  EDITOR_CLI=codium ./install.sh --with-wsl-launcher --non-interactive \
  --skip-extensions --skip-skills --skip-shell >"$TMP_HOME/wsl-win.log" 2>&1
grep -q 'set "DISTRO=TestDistro"' "$WIN_ROOT/LocalAppData/open-coDEV/open-coDEV.cmd"
grep -q 'set "EDITOR=codium"' "$WIN_ROOT/LocalAppData/open-coDEV/open-coDEV.cmd"
grep -qx 'C:\\Users\\Test\\AppData\\Local\\open-coDEV\\install-shortcut.ps1' "$WIN_ROOT/ps.log"
grep -q 'Created shortcut' "$TMP_HOME/wsl-win.log"
# The Shop and ocupdate find the checkout through this file.
[[ "$(cat "$WIN_HOME/.config/opencode/open-codev.repo")" == "$ROOT" ]]
[[ "$(cat "$WIN_HOME/.config/opencode/install.editor")" == codium ]]
if git rev-parse HEAD >/dev/null 2>&1; then
  [[ "$(cat "$WIN_HOME/.config/opencode/install.commit")" == "$(git rev-parse HEAD)" ]]
fi
grep -qx -- --non-interactive "$WIN_HOME/.config/opencode/install.args"
# An update leaves alone what Windows already has; a change or a missing file does not wait.
win_launcher() { PATH="$WIN_BIN:$PATH" HOME="$WIN_HOME" python3 scripts/wsl_launcher.py install-windows --distro TestDistro --editor "$@"; }
starts="$(wc -l < "$WIN_ROOT/ps.log")"
win_out="$(win_launcher codium --if-changed)"
grep -q "already up to date" <<< "$win_out"
[[ "$(wc -l < "$WIN_ROOT/ps.log")" -eq "$starts" ]]
win_launcher codium >/dev/null
[[ "$(wc -l < "$WIN_ROOT/ps.log")" -eq $((starts + 1)) ]]
rm "$WIN_ROOT/LocalAppData/open-coDEV/README.txt"
win_launcher codium --if-changed >/dev/null
[[ -e "$WIN_ROOT/LocalAppData/open-coDEV/README.txt" ]]
win_launcher code-oss --if-changed >/dev/null
grep -q 'set "EDITOR=code-oss"' "$WIN_ROOT/LocalAppData/open-coDEV/open-coDEV.cmd"
win_launcher codium --if-changed >/dev/null
[[ "$(wc -l < "$WIN_ROOT/ps.log")" -eq $((starts + 4)) ]]
touch "$WIN_ROOT/LocalAppData/open-coDEV/user-file.txt"
PATH="$WIN_BIN:$PATH" HOME="$WIN_HOME" OPEN_CODEV_WSL=1 EDITOR_CLI=codium \
  ./install.sh --uninstall >"$TMP_HOME/wsl-un.log" 2>&1
grep -qx 'C:\\Users\\Test\\AppData\\Local\\open-coDEV\\uninstall-shortcut.ps1' "$WIN_ROOT/ps.log"
[[ ! -e "$WIN_ROOT/LocalAppData/open-coDEV/open-coDEV.cmd" ]]
[[ ! -e "$WIN_HOME/.config/opencode/open-codev.repo" ]]
[[ ! -e "$WIN_HOME/.config/opencode/install.commit" ]]
[[ ! -e "$WIN_HOME/.config/opencode/install.editor" ]]
[[ -f "$WIN_ROOT/LocalAppData/open-coDEV/user-file.txt" ]]
rm "$WIN_ROOT/LocalAppData/open-coDEV/user-file.txt"
PATH="$WIN_BIN:$PATH" HOME="$WIN_HOME" OPEN_CODEV_WSL=1 EDITOR_CLI=codium \
  ./install.sh --uninstall >/dev/null 2>&1
[[ ! -e "$WIN_ROOT/LocalAppData/open-coDEV" ]]
echo "    Windows install/uninstall OK"

echo "==> WSL editor: VSCodium for Windows (fake interop)"
VW="$TMP_HOME/vw"
VW_BIN="$VW/bin"
VW_PROFILE="$VW/Users/T"
VW_LOCAL="$VW_PROFILE/AppData/Local"
VW_ROAMING="$VW_PROFILE/AppData/Roaming"
VW_HOME="$VW/home"
mkdir -p "$VW_BIN" "$VW_LOCAL" "$VW_ROAMING" "$VW/ProgramFiles" "$VW_HOME/.config/VSCodium/User"
cp "$WIN_BIN/wsl.exe" "$VW_BIN/wsl.exe"
# VSCodium tree as the user installer lays it out; winget.exe creates it.
cat > "$VW_BIN/winget.exe" <<SH
#!/usr/bin/env bash
app="$VW_LOCAL/Programs/VSCodium"
mkdir -p "\$app/bin" "\$app/resources/app"
: > "\$app/VSCodium.exe"
: > "\$app/bin/codium.cmd"
printf '{"commit": "c0ffee", "version": "1.2.34"}\n' > "\$app/resources/app/product.json"
printf '%s\n' "\$*" >> "$VW/winget.log"
SH
cat > "$VW_BIN/powershell.exe" <<SH
#!/usr/bin/env bash
case "\$*" in
  *"'ApplicationData'"*) printf 'C:\\\\L\\r\\nC:\\\\R\\r\\nC:\\\\P\\r\\n' ;;
  *Start-Process*) printf '%s\n' "\${@: -1}" >> "$VW/start.log" ;;
  *MessageBox*) printf '%s\n' "\${@: -1}" >> "$VW/message.log" ;;
  *-Command*) printf 'C:\\\\L\\r\\n' ;;
  *-File*) printf 'Created shortcut\\r\\n' ;;
esac
SH
cat > "$VW_BIN/wslpath" <<SH
#!/usr/bin/env bash
if [[ "\$1" == -w ]]; then printf 'W:%s\n' "\$2"; exit 0; fi
case "\$2" in
  'C:\\L') printf '%s\n' "$VW_LOCAL" ;;
  'C:\\R') printf '%s\n' "$VW_ROAMING" ;;
  'C:\\P') printf '%s\n' "$VW/ProgramFiles" ;;
  'C:\\L\\open-coDEV') printf '%s\n' "$VW_LOCAL/open-coDEV" ;;
  *) exit 1 ;;
esac
SH
# codium.cmd through cmd.exe: list/install the Windows-side extensions.
cat > "$VW_BIN/cmd.exe" <<SH
#!/usr/bin/env bash
shift 3
case "\$1" in
  --list-extensions) cat "$VW/win-ext.txt" 2>/dev/null || true ;;
  --install-extension) printf '%s\n' "\$2" >> "$VW/win-ext.txt"
    mkdir -p "$VW_PROFILE/.vscode-oss/extensions/\$2-0.0.5-universal" ;;
esac
SH
chmod +x "$VW_BIN"/*
# The server archive: one top folder, like vscodium-reh-linux-*.tar.gz.
mkdir -p "$VW/reh/vscodium-reh/bin"
cat > "$VW/reh/vscodium-reh/bin/codium-server" <<'SH'
#!/usr/bin/env bash
ext="$HOME/.vscodium-server/extensions"
# install.sh asks for all the extensions in one start.
[[ "$1" == --install-extension ]] && echo "$*" >> "$HOME/ext-starts.log"
while [[ "$1" == --install-extension ]]; do
  [[ "$2" != "$(cat "$HOME/ext-broken" 2>/dev/null)" ]] || exit 1
  mkdir -p "$ext/$2-9.9.9"
  shift 2
done
case "$1" in
  --uninstall-extension) rm -rf "$ext/$2"-* ;;
  --start-server) echo "Extension host agent listening on 4242"; sleep 60 ;;
  --list-extensions) for dir in "$ext"/*/; do [[ -d "$dir" ]] && basename "${dir%-*}"; done ;;
esac
SH
chmod +x "$VW/reh/vscodium-reh/bin/codium-server"
tar -czf "$VW/reh-1.2.34.tar.gz" -C "$VW/reh" vscodium-reh
VW_ENV=(PATH="$VW_BIN:$PATH" HOME="$VW_HOME" OPEN_CODEV_WSL=1 OPEN_CODEV_WSL_INTEROP=1
  WSL_DISTRO_NAME=TestDistro OPEN_CODEV_VSCODIUM_SERVER_URL="file://$VW/reh-{version}.tar.gz")
printf '{"opencodeChat.ui": "web", "window.zoomLevel": 2}\n' > "$VW_HOME/.config/VSCodium/User/settings.json"
# Missing editor + --non-interactive: stop with the winget command, write nothing.
if env "${VW_ENV[@]}" ./install.sh --non-interactive --skip-skills --skip-shell \
  >"$VW/missing.log" 2>&1; then
  echo "    expected a missing VSCodium for Windows to stop the install"
  exit 1
fi
grep -q 'winget install -e --id VSCodium.VSCodium' "$VW/missing.log"
[[ ! -e "$VW_HOME/.config/opencode/wsl-editor.json" ]]
# Interop off: the install stops and explains the fix.
if env "${VW_ENV[@]}" OPEN_CODEV_WSL_INTEROP=0 ./install.sh --non-interactive --skip-skills \
  --skip-shell >"$VW/interop.log" 2>&1; then
  echo "    expected the install to stop without WSL interop"
  exit 1
fi
grep -q 'WSL interop is off' "$VW/interop.log"
# The helper installs the editor (winget), the WSL extension and the server.
env "${VW_ENV[@]}" python3 scripts/wsl_editor.py setup --install-editor >"$VW/setup.out" 2>"$VW/setup.err"
grep -q -- '--id VSCodium.VSCodium --scope user' "$VW/winget.log"
grep -qx "SERVER_CLI=$VW_HOME/.vscodium-server/bin/c0ffee/bin/codium-server" "$VW/setup.out"
grep -qx "USER_DIR=$VW_ROAMING/VSCodium/User" "$VW/setup.out"
[[ -x "$VW_HOME/.vscodium-server/bin/c0ffee/bin/codium-server" ]]
grep -qx 'jeanp413.open-remote-wsl' "$VW/win-ext.txt"
# Full install: settings in the Windows profile, extensions in the WSL server.
env "${VW_ENV[@]}" ./install.sh --non-interactive --skip-skills --skip-shell --with-wsl-launcher \
  >"$VW/install.log" 2>&1 || { cat "$VW/install.log"; exit 1; }
python3 - "$VW" "$VW_HOME" "$VW_ROAMING" "$VW_LOCAL" <<'PY'
import json
import pathlib
import sys

vw, home, roaming, local = (pathlib.Path(item) for item in sys.argv[1:])
user = roaming / "VSCodium" / "User"
settings = json.loads((user / "settings.json").read_text(encoding="utf-8"))
assert settings["opencodeChat.ui"] == "web", "Linux editor setting imported"
assert "window.zoomLevel" not in settings, "window.* stays with the Linux editor"
assert settings["opencodeChat.agent"] == "build", "template merged"
assert (user / "keybindings.json").is_file()
ext = home / ".vscodium-server" / "extensions"
assert list(ext.glob("local.opencode-chat-*")), "local extensions in the WSL server"
assert (ext / "shardulm94.trailing-spaces-9.9.9").is_dir(), "marketplace via server CLI"
assert "local.opencode-chat" in (ext / "extensions.json").read_text(encoding="utf-8")
assert not (home / ".config" / "VSCodium" / "User" / "keybindings.json").exists()
assert (home / ".config/opencode/bin/open-codev-wsl-editor.py").is_file()
cmd = (local / "open-coDEV" / "open-coDEV.cmd").read_text(encoding="utf-8")
assert "open-codev-wsl-editor.py open --keep" in cmd and 'set "EDITOR=' not in cmd, cmd
assert 'set "DISTRO=TestDistro"' in cmd
print("    Windows editor install OK")
PY
grep -q 'imported 1 keys' "$VW/install.log"
# Open: Windows starts the editor (Start-Process), the folder stays a WSL path.
mkdir -p "$VW/dir with space"
env "${VW_ENV[@]}" python3 scripts/wsl_editor.py open "$VW/dir with space"
grep -q "Start-Process -FilePath 'W:$VW_LOCAL/Programs/VSCodium/VSCodium.exe'" "$VW/start.log"
grep -qF -- "'--remote','wsl+TestDistro','\"$VW/dir with space\"'" "$VW/start.log"
# open started the WSL server in its own session, with the extension's files.
VW_PID="$(cat "$VW_HOME/.vscodium-server/.c0ffee.pid")"
[[ -d "/proc/$VW_PID" ]]
grep -q 'listening on 4242' "$VW_HOME/.vscodium-server/.c0ffee.log"
[[ "$(stat -c %a "$VW_HOME/.vscodium-server/.c0ffee.token")" == 600 ]]
grep -q -- '--enable-remote-auto-shutdown' "/proc/$VW_PID/cmdline"
env "${VW_ENV[@]}" python3 scripts/wsl_editor.py open "$VW"
[[ "$(cat "$VW_HOME/.vscodium-server/.c0ffee.pid")" == "$VW_PID" ]]
kill "$VW_PID"
env "${VW_ENV[@]}" python3 scripts/doctor.py --no-network --json >"$VW/doctor.json" || true
# Without the WSLInterop entry Windows programs start through /init. If the shortcut
# (--keep) cannot open the editor, a Windows message says why; a terminal is enough otherwise.
cat > "$VW_BIN/init" <<SH
#!/usr/bin/env bash
echo "\$1" >> "$VW/init.log"
exec "\$@"
SH
chmod +x "$VW_BIN/init"
vw_open() { # <1: the editor is there> [args]
  env "${VW_ENV[@]}" OPEN_CODEV_WSL_INTEROP=0 python3 - "$VW_BIN/init" "$@" <<'PY'
import sys

sys.path.insert(0, "scripts")
import wsl_editor

wsl_editor.WSL_INIT = sys.argv[1]
if sys.argv[2] == "0":
    wsl_editor.locate = lambda *_: None
sys.argv = ["wsl_editor.py", "open", *sys.argv[3:]]
raise SystemExit(wsl_editor.main())
PY
}
rm -f "$VW/start.log"
vw_open 1 "$VW"
grep -q "Start-Process.*VSCodium.exe" "$VW/start.log"
grep -q 'powershell.exe$' "$VW/init.log"
kill "$(cat "$VW_HOME/.vscodium-server/.c0ffee.pid")"
if vw_open 0 "$VW" 2>"$VW/open-error.log"; then echo "    expected open to fail"; exit 1; fi
grep -qx 'error: VSCodium for Windows not found; run ./install.sh again' "$VW/open-error.log"
[[ ! -e "$VW/message.log" ]]
if vw_open 0 --keep "$VW" 2>/dev/null; then echo "    expected open --keep to fail"; exit 1; fi
grep -q "Show('VSCodium could not be opened" "$VW/message.log"
grep -q 'VSCodium for Windows not found' "$VW/message.log"
# Curly quotes close a PowerShell string too.
python3 - <<'PY'
import sys

sys.path.insert(0, "scripts")
import wsl_editor

assert wsl_editor.ps_quote("/a/L\u2019app's") == "'/a/L\u2019\u2019app''s'"
assert wsl_editor.ps_quote("/a b") == "'\"/a b\"'"
PY
env "${VW_ENV[@]}" OPEN_CODEV_WSL_INTEROP=0 python3 scripts/doctor.py --no-network --json \
  >"$VW/doctor-nointerop.json" || true
python3 - "$VW/doctor.json" "$VW/doctor-nointerop.json" <<'PY'
import json
import sys

def checks(path):
    return {item["name"]: item for item in json.load(open(path, encoding="utf-8"))["checks"]}

ok, off = checks(sys.argv[1]), checks(sys.argv[2])
assert ok["extensions"]["status"] == "ok", ok["extensions"]
assert "VSCodium for Windows" in ok["wsl"]["message"], ok["wsl"]
assert off["wsl"]["status"] == "warn", off["wsl"]
assert "WSLInterop" in off["wsl"]["message"] or "wsl --shutdown" in off["wsl"]["message"], off["wsl"]
print("    Windows editor doctor OK")
PY
# python-debug comes only with the Python pack, so it is optional.
rm -rf "$VW_HOME"/.vscodium-server/extensions/local.opencode-python-debug-*
env "${VW_ENV[@]}" python3 scripts/doctor.py --no-network --json >"$VW/doctor-optional.json" || true
python3 - "$VW/doctor-optional.json" <<'PY'
import json
import sys

checks = {item["name"]: item for item in json.load(open(sys.argv[1], encoding="utf-8"))["checks"]}
ext = checks["extensions"]
assert ext["status"] == "ok", ext
assert "python-debug not installed" in ext["message"], ext
print("    Windows editor doctor without python-debug OK")
PY
env "${VW_ENV[@]}" ./install.sh --uninstall >"$VW/uninstall.log" 2>&1
[[ ! -e "$VW_HOME/.config/opencode/bin/open-codev-wsl-editor.py" ]]
[[ ! -e "$VW_HOME/.config/opencode/wsl-editor.json" ]]
grep -q "removed: $VW_HOME/.config/opencode/wsl-editor.json" "$VW/uninstall.log"
for ext in local.opencode-chat local.opencode-add-to-chat local.opencode-python-debug \
  local.open-codev-shop; do
  if compgen -G "$VW_HOME/.vscodium-server/extensions/$ext-*" >/dev/null; then
    echo "    uninstall left the local extensions in the WSL server"
    exit 1
  fi
done
echo "    Windows editor open/doctor/uninstall OK"

# A second Windows-mode install writes wsl-editor.json again, and doctor sees it.
env "${VW_ENV[@]}" ./install.sh --non-interactive --skip-skills --skip-shell \
  >"$VW/win2.log" 2>&1 || { cat "$VW/win2.log"; exit 1; }
[[ -f "$VW_HOME/.config/opencode/wsl-editor.json" ]]
env "${VW_ENV[@]}" python3 scripts/doctor.py --no-network --json >"$VW/doctor-win2.json" || true
python3 - "$VW/doctor-win2.json" <<'PY'
import json
import sys

checks = {item["name"]: item for item in json.load(open(sys.argv[1], encoding="utf-8"))["checks"]}
assert checks["extensions"]["status"] == "ok", checks["extensions"]
assert "VSCodium for Windows" in checks["wsl"]["message"], checks["wsl"]
print("    Windows editor reinstalled OK")
PY

# Deterministic Linux editor PATH: system tools without any host code CLI,
# plus a stub codium that lists/installs extensions in ~/.vscode-oss/extensions.
VW_LIN_BIN="$VW/linbin"
VW_SYSBIN="$VW/sysbin"
mkdir -p "$VW_LIN_BIN" "$VW_SYSBIN" "$VW_HOME/.vscode-oss/extensions"
for dir in /usr/local/bin /usr/bin /bin; do
  for file in "$dir"/*; do
    [[ -e "$file" && ! -d "$file" && -x "$file" ]] || continue
    name="$(basename "$file")"
    case "$name" in
      code|code-oss|codium|code-insiders) continue ;;
    esac
    [[ -e "$VW_SYSBIN/$name" ]] || ln -s "$file" "$VW_SYSBIN/$name" 2>/dev/null || true
  done
done
ln -sf "$(command -v python3)" "$VW_SYSBIN/python3"
cat > "$VW_LIN_BIN/codium" <<'SH'
#!/usr/bin/env bash
ext="$HOME/.vscode-oss/extensions"
# install.sh asks for all the extensions in one start.
[[ "$1" == --install-extension ]] && echo "$*" >> "$HOME/ext-starts.log"
while [[ "$1" == --install-extension ]]; do
  [[ "$2" != "$(cat "$HOME/ext-broken" 2>/dev/null)" ]] || exit 1
  mkdir -p "$ext/$2-9.9.9"
  shift 2
done
case "$1" in
  --uninstall-extension) rm -rf "$ext/$2"-* ;;
  --list-extensions)
    for dir in "$ext"/*/; do
      [[ -d "$dir" ]] && basename "${dir%-*}"
    done ;;
esac
SH
chmod +x "$VW_LIN_BIN/codium"
VW_L_ENV=(PATH="$VW_LIN_BIN:$VW_BIN:$VW_SYSBIN" HOME="$VW_HOME" OPEN_CODEV_WSL=1
  OPEN_CODEV_WSL_INTEROP=1 WSL_DISTRO_NAME=TestDistro)
linux_doctor_ok() { # doctor-json label
  python3 - "$1" <<'PY'
import json
import sys

checks = {item["name"]: item for item in json.load(open(sys.argv[1], encoding="utf-8"))["checks"]}
assert checks["extensions"]["status"] == "ok", checks["extensions"]
assert "4 local extensions" in checks["extensions"]["message"], checks["extensions"]
assert "editor Linux (WSLg)" in checks["wsl"]["message"], checks["wsl"]
PY
}
# Dry-run, invalid selections, and MCP-only/list commands keep the file.
env "${VW_L_ENV[@]}" ./install.sh --wsl-editor linux --dry-run --non-interactive \
  --skip-skills --skip-shell >"$VW/linux-dry.log" 2>&1 || { cat "$VW/linux-dry.log"; exit 1; }
[[ -f "$VW_HOME/.config/opencode/wsl-editor.json" ]]
if grep -q 'removed stale Windows editor state' "$VW/linux-dry.log"; then
  echo "    Linux dry-run removed wsl-editor.json"
  exit 1
fi
if env "${VW_L_ENV[@]}" ./install.sh --wsl-editor linux --with-lang nosuchlang \
  --non-interactive --skip-skills --skip-shell >"$VW/linux-badlang.log" 2>&1; then
  echo "    expected an invalid language selection to fail"
  exit 1
fi
[[ -f "$VW_HOME/.config/opencode/wsl-editor.json" ]]
if env "${VW_L_ENV[@]}" ./install.sh --wsl-editor linux --with-skill nosuchskill \
  --non-interactive --skip-shell >"$VW/linux-badskill.log" 2>&1; then
  echo "    expected an invalid skill selection to fail"
  exit 1
fi
[[ -f "$VW_HOME/.config/opencode/wsl-editor.json" ]]
env "${VW_L_ENV[@]}" ./install.sh --wsl-editor linux --mcp-only --non-interactive \
  >"$VW/linux-mcp-only.log" 2>&1 || { cat "$VW/linux-mcp-only.log"; exit 1; }
[[ -f "$VW_HOME/.config/opencode/wsl-editor.json" ]]
for flag in --list-langs --list-skills --list-mcp; do
  env "${VW_L_ENV[@]}" ./install.sh --wsl-editor linux "$flag" \
    >"$VW/linux$flag.log" 2>&1 || { cat "$VW/linux$flag.log"; exit 1; }
  [[ -f "$VW_HOME/.config/opencode/wsl-editor.json" ]]
done
# Switching to the Linux editor removes the stale file and doctor checks Linux.
rm -f "$VW_HOME/ext-starts.log"
env "${VW_L_ENV[@]}" ./install.sh --wsl-editor linux --non-interactive \
  --skip-skills --skip-shell >"$VW/linux-switch.log" 2>&1 || { cat "$VW/linux-switch.log"; exit 1; }
[[ "$(wc -l < "$VW_HOME/ext-starts.log")" -eq 1 ]] # one start for all the extensions
[[ ! -e "$VW_HOME/.config/opencode/wsl-editor.json" ]]
grep -q 'removed stale Windows editor state' "$VW/linux-switch.log"
for ext in local.opencode-chat local.opencode-add-to-chat local.opencode-python-debug \
  local.open-codev-shop; do
  compgen -G "$VW_HOME/.vscode-oss/extensions/$ext-*" >/dev/null || {
    echo "    Linux install did not copy $ext"
    exit 1
  }
done
env "${VW_L_ENV[@]}" python3 scripts/doctor.py --no-network --json >"$VW/doctor-linux.json" || true
linux_doctor_ok "$VW/doctor-linux.json"
# No stale file: no removal line.
# One extension that fails is named, and the others are installed.
echo streetsidesoftware.code-spell-checker > "$VW_HOME/ext-broken"
rm -rf "$VW_HOME"/.vscode-oss/extensions/*-9.9.9
env "${VW_L_ENV[@]}" ./install.sh --wsl-editor linux --non-interactive \
  --skip-skills --skip-shell >"$VW/linux-again.log" 2>&1 || { cat "$VW/linux-again.log"; exit 1; }
rm "$VW_HOME/ext-broken"
[[ "$(grep -c 'installation of .* failed' "$VW/linux-again.log")" -eq 1 ]]
grep -q 'installation of streetsidesoftware.code-spell-checker failed' "$VW/linux-again.log"
[[ "$(compgen -G "$VW_HOME/.vscode-oss/extensions/*-9.9.9" | wc -l)" -eq "$(($(grep -c '^      - ' "$VW/linux-again.log") - 1))" ]]
if grep -q 'removed stale Windows editor state' "$VW/linux-again.log"; then
  echo "    Linux install removed a missing wsl-editor.json"
  exit 1
fi
# EDITOR_CLI=codium inside WSL also switches away from the Windows editor.
env "${VW_ENV[@]}" ./install.sh --non-interactive --skip-skills --skip-shell \
  >"$VW/win3.log" 2>&1 || { cat "$VW/win3.log"; exit 1; }
[[ -f "$VW_HOME/.config/opencode/wsl-editor.json" ]]
env "${VW_L_ENV[@]}" EDITOR_CLI=codium ./install.sh --non-interactive \
  --skip-skills --skip-shell >"$VW/linux-editor-cli.log" 2>&1 || {
  cat "$VW/linux-editor-cli.log"
  exit 1
}
[[ ! -e "$VW_HOME/.config/opencode/wsl-editor.json" ]]
grep -q 'removed stale Windows editor state' "$VW/linux-editor-cli.log"
env "${VW_L_ENV[@]}" python3 scripts/doctor.py --no-network --json >"$VW/doctor-editor-cli.json" || true
linux_doctor_ok "$VW/doctor-editor-cli.json"
# Non-WSL uninstall leaves the file alone and prints no wsl-editor line.
NU="$TMP_HOME/uninstall-nowsl-wsl-editor"
mkdir -p "$NU/.config/opencode"
printf '{}\n' > "$NU/.config/opencode/wsl-editor.json"
HOME="$NU" OPEN_CODEV_WSL=0 EDITOR_CLI=none ./install.sh --uninstall --dry-run \
  >"$VW/uninstall-nowsl-dry.log" 2>&1
if grep -q 'wsl-editor.json' "$VW/uninstall-nowsl-dry.log"; then
  echo "    non-WSL uninstall dry-run mentioned wsl-editor.json"
  exit 1
fi
[[ -f "$NU/.config/opencode/wsl-editor.json" ]]
HOME="$NU" OPEN_CODEV_WSL=0 EDITOR_CLI=none ./install.sh --uninstall \
  >"$VW/uninstall-nowsl.log" 2>&1
[[ -f "$NU/.config/opencode/wsl-editor.json" ]]
echo "    Linux editor switch OK"

echo "==> editor detection"
EDIT_BIN="$TMP_HOME/editbin"
mkdir -p "$EDIT_BIN"
for file in /usr/bin/* /bin/*; do
  name="$(basename "$file")"
  case "$name" in
    code|code-oss|codium|code-insiders) continue ;;
  esac
  if [[ -x "$file" && ! -d "$file" && ! -e "$EDIT_BIN/$name" ]]; then
    ln -sf "$file" "$EDIT_BIN/$name" 2>/dev/null || true
  fi
done
ln -sf "$(command -v python3)" "$EDIT_BIN/python3"
printf '#!/bin/sh\nexit 0\n' > "$EDIT_BIN/codium"
chmod +x "$EDIT_BIN/codium"
PATH="$EDIT_BIN" HOME="$TMP_HOME/edit" ./install.sh --dry-run --skip-extensions \
  --skip-skills --skip-shell >"$TMP_HOME/edit.log" 2>&1
grep -q '/.config/VSCodium/User/settings.json' "$TMP_HOME/edit.log"
# A Windows editor under /mnt/<drive> must be refused inside WSL. Needs a
# writable /mnt (true on WSL), so CI skips it.
SHIM_DIR=""
for mount in /mnt/*/; do
  if [[ -w "$mount" ]]; then
    SHIM_DIR="$(mktemp -d "${mount}open-codev-test.XXXXXX" 2>/dev/null)" || SHIM_DIR=""
    [[ -n "$SHIM_DIR" ]] && break
  fi
done
if [[ -n "$SHIM_DIR" ]]; then
  printf '#!/bin/sh\nexit 0\n' > "$SHIM_DIR/code"
  chmod +x "$SHIM_DIR/code"
  rm -f "$EDIT_BIN/codium"
  if PATH="$EDIT_BIN:$SHIM_DIR" HOME="$TMP_HOME/shim" OPEN_CODEV_WSL=1 EDITOR_CLI=code \
    ./install.sh --dry-run --skip-extensions --skip-skills --skip-shell \
    >"$TMP_HOME/shim.log" 2>&1; then
    rm -rf "$SHIM_DIR"
    echo "    expected the Windows editor to be refused inside WSL"
    exit 1
  fi
  grep -q 'is the Windows editor' "$TMP_HOME/shim.log"
  PATH="$EDIT_BIN:$SHIM_DIR" HOME="$TMP_HOME/shim" OPEN_CODEV_WSL=1 \
    ./install.sh --wsl-editor linux --dry-run --skip-extensions --skip-skills --skip-shell \
    >"$TMP_HOME/shim-auto.log" 2>&1
  grep -q '/.config/Code - OSS/User/settings.json' "$TMP_HOME/shim-auto.log"
  PATH="$EDIT_BIN:$SHIM_DIR" HOME="$TMP_HOME/shim" OPEN_CODEV_WSL=1 \
    python3 scripts/doctor.py --no-network --json >"$TMP_HOME/shim-doctor.json" || true
  rm -rf "$SHIM_DIR"
  python3 - "$TMP_HOME/shim-doctor.json" <<'PY'
import json
import sys

checks = {item["name"]: item for item in json.load(open(sys.argv[1], encoding="utf-8"))["checks"]}
assert checks["extensions"]["status"] == "warn", checks["extensions"]
assert "Windows editor" in checks["extensions"]["message"], checks["extensions"]
assert "wsl" in checks, checks
print("    Windows editor shim refused OK")
PY
else
  echo "    no writable /mnt, skipping the Windows shim check"
fi
OPEN_CODEV_WSL=0 python3 scripts/doctor.py --no-network --json >"$TMP_HOME/nowsl.json" || true
python3 -c 'import json,sys; assert "wsl" not in {c["name"] for c in json.load(open(sys.argv[1]))["checks"]}' "$TMP_HOME/nowsl.json"

echo "==> doctor extensions"
DX="$TMP_HOME/doctor-ext"
mkdir -p "$DX"
ALL_EXT=(local.opencode-chat local.opencode-add-to-chat local.opencode-python-debug local.open-codev-shop)
REQ_EXT=(local.opencode-chat local.opencode-add-to-chat local.open-codev-shop)
dx_bin_reset() {
  rm -rf "${DX:?}/bin"
  mkdir -p "$DX/bin"
  ln -sf "$(command -v python3)" "$DX/bin/python3"
}
# Stub CLI: --list-extensions lists extension dirs in its config folder.
dx_stub() { # name folder
  cat > "$DX/bin/$1" <<SH
#!/bin/sh
case "\$1" in
  --list-extensions)
    for dir in "\$HOME/$2"/*/; do
      if [ -d "\$dir" ]; then basename "\${dir%-*}"; fi
    done ;;
esac
SH
  chmod +x "$DX/bin/$1"
}
dx_fail_stub() { # name
  cat > "$DX/bin/$1" <<'SH'
#!/bin/sh
echo "cannot list extensions" >&2
exit 1
SH
  chmod +x "$DX/bin/$1"
}
dx_ext() { # home folder ext-id...
  local home="$1" folder="$2"
  shift 2
  local id
  for id in "$@"; do
    mkdir -p "$home/$folder/$id-1.0.0"
  done
}
dx_doctor() { # home out-file
  HOME="$1" PATH="$DX/bin:/usr/bin:/bin" OPEN_CODEV_WSL=0 \
    python3 scripts/doctor.py --no-network --json >"$2" || true
}
dx_assert() { # file status [=exact | substring | !absent]...
  python3 - "$@" <<'PY'
import json
import sys

path, status, *checks = sys.argv[1:]
ext = next(
    item
    for item in json.load(open(path, encoding="utf-8"))["checks"]
    if item["name"] == "extensions"
)
assert ext["status"] == status, ext
for check in checks:
    if check.startswith("!"):
        assert check[1:] not in ext["message"], ext
    elif check.startswith("="):
        assert ext["message"] == check[1:], ext
    else:
        assert check in ext["message"], ext
print(f"    extensions {status}: {ext['message']}")
PY
}
# Both code and codium: the install went into codium's extension folder.
dx_bin_reset
dx_stub codium ".vscode-oss/extensions"
dx_stub code ".vscode/extensions"
dx_ext "$DX/a" ".vscode-oss/extensions" "${ALL_EXT[@]}"
dx_doctor "$DX/a" "$DX/a.json"
dx_assert "$DX/a.json" ok "=4 local extensions"
# Both, but only code has the extensions (install with EDITOR_CLI=code).
dx_bin_reset
dx_stub codium ".vscode-oss/extensions"
dx_stub code ".vscode/extensions"
dx_ext "$DX/b" ".vscode/extensions" "${ALL_EXT[@]}"
dx_doctor "$DX/b" "$DX/b.json"
dx_assert "$DX/b.json" ok "=4 local extensions"
# python-debug is optional (--only-lang c or --without-lang python).
dx_bin_reset
dx_stub codium ".vscode-oss/extensions"
dx_ext "$DX/c" ".vscode-oss/extensions" "${REQ_EXT[@]}"
dx_doctor "$DX/c" "$DX/c.json"
dx_assert "$DX/c.json" ok \
  "=3 local extensions (python-debug not installed: it comes with the Python pack)"
# A required extension is still reported, and python-debug is not named.
dx_bin_reset
dx_stub codium ".vscode-oss/extensions"
dx_ext "$DX/d" ".vscode-oss/extensions" \
  local.opencode-add-to-chat local.opencode-python-debug local.open-codev-shop
dx_doctor "$DX/d" "$DX/d.json"
dx_assert "$DX/d.json" warn "=missing: local.opencode-chat" "!python-debug"
# No local extensions anywhere: only the three required ones are named.
dx_bin_reset
dx_stub codium ".vscode-oss/extensions"
dx_stub code ".vscode/extensions"
mkdir -p "$DX/e"
dx_doctor "$DX/e" "$DX/e.json"
dx_assert "$DX/e.json" warn \
  "=missing: local.opencode-chat, local.opencode-add-to-chat, local.open-codev-shop" \
  "!python-debug"
# A failing CLI is skipped; list failed only when all of them fail.
dx_bin_reset
dx_fail_stub code-oss
dx_stub codium ".vscode-oss/extensions"
dx_ext "$DX/f" ".vscode-oss/extensions" "${ALL_EXT[@]}"
dx_doctor "$DX/f" "$DX/f.json"
dx_assert "$DX/f.json" ok "=4 local extensions" "!list failed"
dx_bin_reset
dx_fail_stub code-oss
dx_fail_stub codium
dx_fail_stub code
dx_fail_stub code-insiders
dx_doctor "$DX/f" "$DX/f2.json"
dx_assert "$DX/f2.json" warn "list failed" "cannot list extensions"
# code-insiders (supported as EDITOR_CLI by install.sh) is a candidate too.
dx_bin_reset
dx_stub code-insiders ".vscode-insiders/extensions"
dx_ext "$DX/g" ".vscode-insiders/extensions" "${ALL_EXT[@]}"
dx_doctor "$DX/g" "$DX/g.json"
dx_assert "$DX/g.json" ok "=4 local extensions"
# Extension ids are matched case-insensitively.
dx_bin_reset
dx_stub codium ".vscode-oss/extensions"
for id in "${ALL_EXT[@]}"; do
  mkdir -p "$DX/h/.vscode-oss/extensions/${id^^}-1.0.0"
done
dx_doctor "$DX/h" "$DX/h.json"
dx_assert "$DX/h.json" ok "=4 local extensions"
# A listing without local extensions is skipped in favour of a later one.
dx_bin_reset
dx_stub codium ".vscode-oss/extensions"
dx_stub code ".vscode/extensions"
dx_ext "$DX/i" ".vscode-oss/extensions" publisher.unrelated
dx_ext "$DX/i" ".vscode/extensions" "${ALL_EXT[@]}"
dx_doctor "$DX/i" "$DX/i.json"
dx_assert "$DX/i.json" ok "=4 local extensions"

echo "==> chat extension"
if [[ -n "$NODE_BIN" ]]; then
  for file in local-extension/opencode-chat/extension.js local-extension/opencode-chat/media/*.js; do
    "${NODE_ENV_PREFIX[@]}" "$NODE_BIN" --check "$file"
  done
  "${NODE_ENV_PREFIX[@]}" "$NODE_BIN" scripts/test_chat_extension.js
  "${NODE_ENV_PREFIX[@]}" "$NODE_BIN" scripts/test_shop_extension.js
else
  echo "    node not installed, skipping the chat extension test"
fi
python3 - <<'PY'
import re

for name in ("web", "chat"):
    html = open(f"local-extension/opencode-chat/media/{name}.html", encoding="utf-8").read()
    assert "{{mcpJsUri}}" in html and "{{mcpCssUri}}" in html, name
    scripts = re.findall(r"<script[^>]*>", html)
    assert all('nonce="{{nonce}}"' in tag for tag in scripts), scripts
print("    chat webview templates OK")
PY

echo "==> settings defaults"
SET_DIR="$TMP_HOME/settings-defaults"
mkdir -p "$SET_DIR"
python3 scripts/merge_settings.py --defaults settings.defaults.json \
  "$SET_DIR/new.json" settings.template.json >/dev/null
printf '{"workbench.colorTheme": "Default Light Modern", "telemetry.telemetryLevel": "all"}\n' \
  > "$SET_DIR/user.json"
python3 scripts/merge_settings.py --defaults settings.defaults.json \
  "$SET_DIR/user.json" settings.template.json >/dev/null
python3 - "$SET_DIR" <<'PY'
import json
import sys

root = sys.argv[1]
new = json.load(open(f"{root}/new.json", encoding="utf-8"))
user = json.load(open(f"{root}/user.json", encoding="utf-8"))
assert new["workbench.colorTheme"] == "Default Dark Modern", new
assert user["workbench.colorTheme"] == "Default Light Modern", "user theme overwritten"
assert user["telemetry.telemetryLevel"] == "off", "template must still win"
print("    settings defaults OK")
PY

echo "==> write_json symlinks"
WL_HOME="$TMP_HOME/write-json-home"
WL_BIN="$TMP_HOME/write-json-bin"
WL_DOT="$TMP_HOME/write-json-dotfiles"
mkdir -p "$WL_HOME/.config/VSCodium/User" "$WL_HOME/.config/opencode" "$WL_BIN" "$WL_DOT"
printf '#!/bin/sh\nexit 0\n' > "$WL_BIN/codium"
chmod +x "$WL_BIN/codium"
printf '{"editor.fontSize":15}\n' > "$WL_DOT/settings.json"
printf '{"model":"a/b"}\n' > "$WL_DOT/opencode.jsonc"
chmod 600 "$WL_DOT/settings.json" "$WL_DOT/opencode.jsonc"
ln -s "$WL_DOT/settings.json" "$WL_HOME/.config/VSCodium/User/settings.json"
ln -s "$WL_DOT/opencode.jsonc" "$WL_HOME/.config/opencode/opencode.jsonc"
wl_install() {
  local wl_home="$1"
  shift
  PATH="$WL_BIN:$PATH" HOME="$wl_home" env -u WSL_DISTRO_NAME \
    OPEN_CODEV_WSL=0 OPEN_CODEV_SKIP_OPENCODE_CHECK=1 EDITOR_CLI=codium \
    ./install.sh --only-lang python --skip-extensions --skip-skills --shell bash \
    --non-interactive --no-deps "$@"
}
wl_install "$WL_HOME" >"$TMP_HOME/write-json-install.log" 2>&1 || {
  cat "$TMP_HOME/write-json-install.log"
  exit 1
}
HOME="$WL_HOME" python3 scripts/install_mcp.py install \
  --with-mcp context7 --no-deps --non-interactive \
  --config "$WL_HOME/.config/opencode/opencode.jsonc" \
  --manifest "$WL_HOME/.config/opencode/mcp-managed.json" \
  --secrets "$WL_HOME/.config/opencode/secrets.env" \
  --bin "$WL_HOME/.config/opencode/mcp" >"$TMP_HOME/write-json-mcp.log" 2>&1 || {
  cat "$TMP_HOME/write-json-mcp.log"
  exit 1
}
python3 - "$WL_HOME" "$WL_DOT" <<'PY'
import json
import os
import stat
import sys

home, dot = sys.argv[1:3]
settings_link = os.path.join(home, ".config", "VSCodium", "User", "settings.json")
opencode_link = os.path.join(home, ".config", "opencode", "opencode.jsonc")
settings_target = os.path.join(dot, "settings.json")
opencode_target = os.path.join(dot, "opencode.jsonc")
assert os.path.islink(settings_link) and os.readlink(settings_link) == settings_target
assert os.path.islink(opencode_link) and os.readlink(opencode_link) == opencode_target
settings = json.load(open(settings_target, encoding="utf-8"))
assert settings["editor.fontSize"] == 15, settings
assert settings["telemetry.telemetryLevel"] == "off", settings
opencode = json.load(open(opencode_target, encoding="utf-8"))
assert opencode["model"] == "a/b", opencode
assert opencode["share"] == "disabled", opencode
assert opencode["permissions"] and opencode["policies"], opencode
assert "context7" in opencode["mcp"]["servers"], opencode
assert stat.S_IMODE(os.stat(settings_target).st_mode) == 0o600
assert stat.S_IMODE(os.stat(opencode_target).st_mode) == 0o600
assert not os.path.exists(settings_target + ".tmp")
assert not os.path.exists(opencode_target + ".tmp")
print("    symlinked settings and opencode.jsonc OK")
PY
python3 - "$TMP_HOME" <<'PY'
import json
import os
import stat
import sys

tmp = sys.argv[1]
sys.path.insert(0, "scripts")
from oc_lib import write_json

regular_dir = os.path.join(tmp, "write-json-regular")
os.makedirs(regular_dir)
regular = os.path.join(regular_dir, "settings.json")
with open(regular, "w", encoding="utf-8") as handle:
    handle.write('{"old": 1}\n')
os.chmod(regular, 0o640)
before_inode = os.stat(regular).st_ino
write_json(regular, {"new": 2})
assert json.load(open(regular, encoding="utf-8")) == {"new": 2}
assert stat.S_IMODE(os.stat(regular).st_mode) == 0o640
assert os.stat(regular).st_ino != before_inode, "replace was not atomic"
assert os.listdir(regular_dir) == ["settings.json"], os.listdir(regular_dir)

broken = os.path.join(tmp, "write-json-broken")
os.makedirs(os.path.join(broken, "config"))
os.makedirs(os.path.join(broken, "dot"))
link = os.path.join(broken, "config", "settings.json")
relative = os.path.join("..", "dot", "nested", "settings.json")
os.symlink(relative, link)
write_json(link, {"created": True})
assert os.path.islink(link) and os.readlink(link) == relative
target = os.path.join(broken, "dot", "nested", "settings.json")
assert json.load(open(target, encoding="utf-8")) == {"created": True}
assert not os.path.exists(target + ".tmp")

loop_dir = os.path.join(tmp, "write-json-loop")
os.makedirs(loop_dir)
loop = os.path.join(loop_dir, "a.json")
other = os.path.join(loop_dir, "b.json")
os.symlink(other, loop)
os.symlink(loop, other)
try:
    write_json(loop, {"loop": True})
except SystemExit as exc:
    assert exc.code == 1
else:
    raise AssertionError("symlink loop should fail")
assert os.path.islink(loop)
assert sorted(os.listdir(loop_dir)) == ["a.json", "b.json"]
print("    write_json regular file, broken symlink and loop OK")
PY
if [[ "$(id -u)" -eq 0 ]]; then
  echo "    running as root, skipping read-only target check"
else
  python3 - "$TMP_HOME" <<'PY'
import os
import subprocess
import sys

tmp = sys.argv[1]
ro = os.path.join(tmp, "write-json-readonly")
real_dir = os.path.join(ro, "real")
os.makedirs(real_dir)
os.makedirs(os.path.join(ro, "config"))
target = os.path.join(real_dir, "settings.json")
with open(target, "w", encoding="utf-8") as handle:
    handle.write('{"keep": 1}\n')
link = os.path.join(ro, "config", "settings.json")
os.symlink(target, link)
os.chmod(real_dir, 0o500)
try:
    proc = subprocess.run(
        [sys.executable, "scripts/merge_settings.py", link, "settings.template.json"],
        capture_output=True, text=True, check=False,
    )
    assert proc.returncode != 0, proc
    assert target in proc.stderr, proc.stderr
    assert "Traceback" not in proc.stderr, proc.stderr
    assert os.path.islink(link), "symlink replaced"
    assert open(target, encoding="utf-8").read() == '{"keep": 1}\n'
    assert not os.path.exists(target + ".tmp")
finally:
    os.chmod(real_dir, 0o700)
print("    write_json read-only target error OK")
PY
  RO_HOME="$TMP_HOME/write-json-ro-home"
  RO_REAL="$TMP_HOME/write-json-ro-real"
  mkdir -p "$RO_HOME/.config/VSCodium/User" "$RO_HOME/.config/opencode" "$RO_REAL"
  printf '{"editor.fontSize":15}\n' > "$RO_REAL/settings.json"
  ln -s "$RO_REAL/settings.json" "$RO_HOME/.config/VSCodium/User/settings.json"
  chmod 500 "$RO_REAL"
  if wl_install "$RO_HOME" >"$TMP_HOME/write-json-ro-install.log" 2>&1; then
    chmod 700 "$RO_REAL"
    echo "    expected install.sh to fail on a read-only symlink target"
    exit 1
  fi
  chmod 700 "$RO_REAL"
  python3 - "$RO_HOME" "$RO_REAL" "$TMP_HOME/write-json-ro-install.log" <<'PY'
import os
import sys

home, real, log_path = sys.argv[1:4]
link = os.path.join(home, ".config", "VSCodium", "User", "settings.json")
target = os.path.join(real, "settings.json")
log = open(log_path, encoding="utf-8").read()
assert "error: cannot write" in log, log
assert target in log, log
assert "Traceback" not in log, log
assert os.path.islink(link), "symlink replaced"
assert open(target, encoding="utf-8").read() == '{"editor.fontSize":15}\n'
assert not os.path.exists(target + ".tmp")
PY
  echo "    install.sh read-only target error OK"
fi

echo "==> OpenCode version"
OC_BIN="$TMP_HOME/ocbin"
mkdir -p "$OC_BIN"
printf '#!/bin/sh\necho 1.18.34\n' > "$OC_BIN/opencode"
chmod +x "$OC_BIN/opencode"
OC_HOME="$TMP_HOME/oc-old"
if PATH="$OC_BIN:$PATH" HOME="$OC_HOME" OPEN_CODEV_SKIP_OPENCODE_CHECK=0 \
  ./install.sh --non-interactive --skip-extensions --skip-skills --skip-shell \
  >"$TMP_HOME/oc-old.log" 2>&1; then
  echo "    expected OpenCode 1.x to stop the installer"
  exit 1
fi
grep -q 'OpenCode 1.18.34 is too old' "$TMP_HOME/oc-old.log"
grep -q 'opencode.ai/v2/install' "$TMP_HOME/oc-old.log"
if [[ -e "$OC_HOME/.config/opencode/opencode.jsonc" ]]; then
  echo "    OpenCode 1.x check ran after writing the config"
  exit 1
fi
PATH="$OC_BIN:$PATH" HOME="$OC_HOME" OPEN_CODEV_SKIP_OPENCODE_CHECK=0 \
  ./install.sh --dry-run --skip-extensions --skip-skills --skip-shell \
  >"$TMP_HOME/oc-dry.log" 2>&1
grep -q 'would offer the upgrade' "$TMP_HOME/oc-dry.log"
printf '#!/bin/sh\necho 2.5.1\n' > "$OC_BIN/opencode"
PATH="$OC_BIN:$PATH" HOME="$OC_HOME" OPEN_CODEV_SKIP_OPENCODE_CHECK=0 \
  ./install.sh --dry-run --skip-extensions --skip-skills --skip-shell \
  >"$TMP_HOME/oc-new.log" 2>&1
grep -q 'OpenCode CLI OK (2.5.1)' "$TMP_HOME/oc-new.log"
echo "    OpenCode version check OK"

echo "==> WSL window state repair"
WIN_FIX="$TMP_HOME/winfix"
mkdir -p "$WIN_FIX"
cat > "$WIN_FIX/weston.log" <<'LOG'
[12:00:00.000] Translated workarea:(1,0)-(1921,1032) at rdp-2:(1,0)-(1921,1080)
[12:00:00.000] Translated workarea:(0,1080)-(1920,2100) at rdp-0:(0,1080)-(1920,2160)
LOG
cat > "$WIN_FIX/storage.json" <<'JSON'
{"windowsState": {"lastActiveWindow": {"uiState": {"mode": 0, "x": 0, "y": 1080, "width": 1908, "height": 999}},
 "openedWindows": [{"uiState": {"mode": 1, "x": 200, "y": 100, "width": 1440, "height": 900}}]}}
JSON
python3 scripts/wsl_window_fix.py --storage "$WIN_FIX/storage.json" --weston-log "$WIN_FIX/weston.log" >/dev/null
cp "$WIN_FIX/storage.json" "$WIN_FIX/once.json"
python3 scripts/wsl_window_fix.py --storage "$WIN_FIX/storage.json" --weston-log "$WIN_FIX/weston.log" >/dev/null
# Python, not cmp: the Fedora image has no diffutils.
python3 -c 'import sys; a, b = (open(p, "rb").read() for p in sys.argv[1:]); sys.exit(a != b)' \
  "$WIN_FIX/storage.json" "$WIN_FIX/once.json" || { echo "    window repair is not idempotent"; exit 1; }
python3 scripts/wsl_window_fix.py --storage "$WIN_FIX/storage.json" --weston-log "$WIN_FIX/missing.log" >/dev/null
python3 - "$WIN_FIX/storage.json" <<'PY'
import json
import sys

state = json.load(open(sys.argv[1], encoding="utf-8"))["windowsState"]
full = state["lastActiveWindow"]["uiState"]
normal = state["openedWindows"][0]["uiState"]
assert full == {"mode": 0, "x": 240, "y": 1207, "width": 1440, "height": 765}, full
assert normal == {"mode": 1, "x": 200, "y": 100, "width": 1440, "height": 900}, normal
print("    WSL window state repair OK")
PY

echo "==> user-space Node install"
NODE_HOME="$TMP_HOME/node-home"
mkdir -p "$NODE_HOME"
HOME="$NODE_HOME" python3 - <<'PY'
import contextlib
import hashlib
import http.client
import importlib.util
import io
import json
import pathlib
import shutil
import sys
import tarfile

sys.path.insert(0, "scripts")
import install_deps as deps  # noqa: E402

# Offline fake release: a tar.xz with node-vX-linux-ARCH/bin/{node,npx}.
version = "v99.0.0"
arch = deps.node_arch()
top = f"node-{version}-linux-{arch}"
buffer = io.BytesIO()
with tarfile.open(fileobj=buffer, mode="w:xz") as tar:
    for name, body in (("node", "echo v99.0.0"), ("npx", "echo 10.0.0")):
        data = f"#!/bin/sh\n{body}\n".encode()
        info = tarfile.TarInfo(f"{top}/bin/{name}")
        info.size = len(data)
        info.mode = 0o755
        tar.addfile(info, io.BytesIO(data))
archive = buffer.getvalue()
digest = hashlib.sha256(archive).hexdigest()

deps.node_lts_versions = lambda: [version]
deps.fetch_text = lambda url: f"{digest}  {top}.tar.xz\n"
deps.download = lambda url, dest: pathlib.Path(dest).write_bytes(archive)
deps.shutil.which = lambda name: None  # ignore any system npx

# The archive and the extracted folder share the "node-" prefix; list the
# archive first, as some filesystems do, to keep the regression covered.
original_iterdir = pathlib.Path.iterdir
pathlib.Path.iterdir = lambda self: iter(sorted(original_iterdir(self), reverse=True))

# Leftover from the old bug: the archive moved in place of the folder.
deps.NODE_ROOT.mkdir(parents=True)
(deps.NODE_ROOT / version).write_bytes(b"not a directory")

npx = deps.ensure_node()
pathlib.Path.iterdir = original_iterdir
assert (deps.NODE_ROOT / version).is_dir(), "Node version folder is not a directory"
assert npx.endswith("current/bin/npx") and deps.npx_works(npx), npx


# Newest LTS needs a library the system lacks: use the previous LTS, no sudo.
def fake_node(name: str, body: str) -> None:
    folder = deps.NODE_ROOT / name / "bin"
    folder.mkdir(parents=True)
    for tool in ("node", "npx"):
        (folder / tool).write_text(f"#!/bin/sh\n{body}\n")
        (folder / tool).chmod(0o755)


loader = "node: error while loading shared libraries: libatomic.so.1: cannot open"
fake_node("v101.0.0", f"echo '{loader}' >&2; exit 127")
current = deps.NODE_ROOT / "current"
current.unlink()
current.symlink_to("v101.0.0")
deps.node_lts_versions = lambda: ["v101.0.0", version]
npx = deps.ensure_node()
assert deps.npx_works(npx) and deps.local_node_version() == version, npx
assert deps.read_lock()["node"]["version"] == version
deps.ensure_node(force=True)
assert deps.local_node_version() == version
import deps as cli  # noqa: E402

assert cli.check(strict=True) == 0, "the held-back LTS is reported as outdated"


def refused() -> str:
    errors = io.StringIO()
    with contextlib.redirect_stderr(errors):
        try:
            deps.ensure_node(force=True)
        except SystemExit:
            return errors.getvalue()
    raise AssertionError("a Node that does not run was accepted")


# No line runs: name the package. Any other failure: no pointless fallback.
deps.node_lts_versions = lambda: ["v101.0.0"]
assert "libatomic1" in refused()
fake_node("v102.0.0", "echo boom >&2; exit 1")
deps.node_lts_versions = lambda: ["v102.0.0", version]
assert "boom" in refused()
assert deps.local_node_version() == version, "a refused Node replaced the working one"

# Only LTS lines from NODE_MIN_MAJOR on, newest release of each.
spec = importlib.util.spec_from_file_location("deps_fresh", "scripts/install_deps.py")
fresh = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fresh)
names = [("v27.1.0", False), ("v26.2.0", "A"), ("v26.1.0", "A"), ("v24.9.0", "B"), ("v20.1.0", "C")]
fresh.fetch_text = lambda url: json.dumps(
    [{"version": v, "lts": lts, "files": [f"linux-{arch}"]} for v, lts in names]
)
assert fresh.node_lts_versions() == ["v26.2.0", "v24.9.0"]


# System Node is accepted only when its major is NODE_MIN_MAJOR or newer.
def clear_local() -> None:
    shutil.rmtree(deps.ROOT, ignore_errors=True)


def local_release_ok() -> None:
    deps.node_lts_versions = lambda: [version]
    deps.fetch_text = lambda url: f"{digest}  {top}.tar.xz\n"
    deps.download = lambda url, dest: pathlib.Path(dest).write_bytes(archive)


def set_system(node_version, npx=True, npx_ok=True):
    bin_dir = deps.ROOT.parent / "system-bin"
    shutil.rmtree(bin_dir, ignore_errors=True)
    bin_dir.mkdir(parents=True)
    mapping = {}
    if node_version is not None:
        node = bin_dir / "node"
        body = f"echo '{node_version}'\n" if node_version else "exit 1\n"
        node.write_text(f"#!/bin/sh\n{body}", encoding="utf-8")
        node.chmod(0o755)
        mapping["node"] = str(node)
    if npx:
        npx_path = bin_dir / "npx"
        npx_path.write_text(
            "#!/bin/sh\n" + ("echo 10.0.0\n" if npx_ok else "exit 1\n"),
            encoding="utf-8",
        )
        npx_path.chmod(0o755)
        mapping["npx"] = str(npx_path)
    deps.shutil.which = lambda name: mapping.get(name)
    return mapping.get("npx", "")


def run_ensure_node(*args, **kwargs):
    out = io.StringIO()
    err = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        result = deps.ensure_node(*args, **kwargs)
    return result, out.getvalue(), err.getvalue()


def raising(error):
    def fail():
        raise error

    return fail


# Old system Node: an MCP needing Node installs the user-space LTS, replacing
# any lock entry that still points at the system Node.
for old_version in ("v12.22.9", "v20.1.0"):
    clear_local()
    local_release_ok()
    old_npx = set_system(old_version)
    deps.write_lock(
        {"node": {"source": "system", "version": old_version, "path": old_npx}}
    )
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        deps.ensure_for_ids(["filesystem"], "chromium")
    installed = deps.local_npx()
    assert installed and deps.npx_works(installed), installed
    node_lock = deps.read_lock()["node"]
    assert node_lock["source"] == "local" and node_lock["version"] == version, node_lock
    assert (
        f"system Node {old_version} is too old (22 or newer needed): "
        "using a user-space Node"
    ) in out.getvalue(), out.getvalue()

# New enough system Node: system npx is used and nothing is downloaded.
clear_local()
system_npx = set_system("v22.0.0")
deps.node_lts_versions = raising(AssertionError("Node download attempted"))
result, out, err = run_ensure_node()
assert result == system_npx, result
assert deps.read_lock()["node"] == {
    "source": "system",
    "version": "v22.0.0",
    "path": system_npx,
}, deps.read_lock()["node"]
assert "too old" not in out and err == "", (out, err)
assert not deps.NODE_ROOT.exists(), "user-space Node created for system v22"

# npx present but no working node: user-space Node is installed.
for node_version in (None, ""):
    clear_local()
    local_release_ok()
    system_npx = set_system(node_version)
    result, out, err = run_ensure_node()
    assert result == deps.local_npx() and result != system_npx, result
    assert deps.npx_works(result)
    assert deps.read_lock()["node"]["source"] == "local"
    assert "system Node version not detected (22 or newer needed)" in out, out
    assert err == "", err

# Dry-run with an old system Node: reasons and would-download, writes nothing.
clear_local()
set_system("v12.22.9")
result, out, err = run_ensure_node(dry_run=True)
assert result == str(deps.local_node_bin() / "npx"), result
assert "system Node v12.22.9 is too old (22 or newer needed)" in out, out
assert "~ would download Node LTS (npm/npx)" in out, out
assert err == "", err
assert not deps.ROOT.exists(), "dry-run wrote files"

# A broken download (wrong page, truncated answer) also falls back to the system Node.
for error in (ValueError("not JSON"), http.client.IncompleteRead(b"")):
    clear_local()
    system_npx = set_system("v20.1.0")
    deps.node_lts_versions = raising(error)
    result, out, err = run_ensure_node()
    assert result == system_npx, result
    assert "using system Node v20.1.0" in err, err

# Existing working user-space Node wins over an old system Node, no download.
clear_local()
local_release_ok()
set_system(None)
existing_local = deps.ensure_node()
assert existing_local == deps.local_npx()
set_system("v12.22.9")
probes = []
system_which = deps.shutil.which


def tracked_which(name):
    probes.append(name)
    return system_which(name)


deps.shutil.which = tracked_which
deps.node_lts_versions = raising(AssertionError("Node download attempted"))
result, out, err = run_ensure_node()
assert result == existing_local, result
assert probes == [], probes
assert "too old" not in out and err == "", (out, err)
assert deps.read_lock()["node"]["source"] == "local"

# Old system Node and a failed user-space install: warn and fall back.
import urllib.error  # noqa: E402

for label, failure in (
    ("network", raising(urllib.error.URLError("offline"))),
    ("die", lambda: deps.die("no Node LTS release found for this architecture")),
):
    clear_local()
    system_npx = set_system("v20.1.0")
    deps.node_lts_versions = failure
    result, out, err = run_ensure_node()
    assert result == system_npx, (label, result)
    assert deps.read_lock()["node"] == {
        "source": "system",
        "version": "v20.1.0",
        "path": system_npx,
    }, (label, deps.read_lock()["node"])
    assert "system Node v20.1.0 is too old (22 or newer needed)" in out, (label, out)
    assert "warning:" in err and "using system Node v20.1.0" in err, (label, err)
    assert not deps.local_npx(), label


def bad_archive(body: str):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:xz") as tar:
        for name, script in (("node", body), ("npx", "echo 10.0.0")):
            data = f"#!/bin/sh\n{script}\n".encode()
            info = tarfile.TarInfo(f"{top}/bin/{name}")
            info.size = len(data)
            info.mode = 0o755
            tar.addfile(info, io.BytesIO(data))
    raw = buffer.getvalue()
    return raw, hashlib.sha256(raw).hexdigest()


# The archive downloads but the build does not run or fails verification.
for label, mode in (("broken", "broken"), ("checksum", "checksum")):
    clear_local()
    system_npx = set_system("v20.1.0")
    deps.node_lts_versions = lambda: [version]
    if mode == "broken":
        broken, broken_digest = bad_archive("echo boom >&2; exit 1")
        deps.fetch_text = lambda url: f"{broken_digest}  {top}.tar.xz\n"
        deps.download = lambda url, dest: pathlib.Path(dest).write_bytes(broken)
    else:
        deps.fetch_text = lambda url: f"{'0' * 64}  {top}.tar.xz\n"
        deps.download = lambda url, dest: pathlib.Path(dest).write_bytes(archive)
    result, out, err = run_ensure_node()
    assert result == system_npx, (label, result)
    assert deps.read_lock()["node"] == {
        "source": "system",
        "version": "v20.1.0",
        "path": system_npx,
    }, (label, deps.read_lock()["node"])
    assert "warning:" in err and "using system Node v20.1.0" in err, (label, err)
    assert "boom" in err if label == "broken" else "invalid Node checksum" in err, (
        label,
        err,
    )
    current = deps.NODE_ROOT / "current"
    assert not current.exists() and not current.is_symlink(), label

# Dry-run through an MCP entry point: old system Node, nothing written.
clear_local()
set_system("v12.22.9")
deps.node_lts_versions = raising(AssertionError("Node download attempted"))
out = io.StringIO()
err = io.StringIO()
with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
    deps.ensure_for_ids(["browser"], "chromium", dry_run=True)
assert "system Node v12.22.9 is too old (22 or newer needed)" in out.getvalue(), out
assert "~ would download Node LTS (npm/npx)" in out.getvalue(), out.getvalue()
assert "~ would install Playwright browser 'chromium'" in out.getvalue(), out.getvalue()
assert err.getvalue() == "", err.getvalue()
assert not deps.ROOT.exists(), "dry-run wrote files"

# No fallback when node is missing/failing or npx is absent/failing.
for index, (node_version, npx, npx_ok, label) in enumerate(
    (
        (None, True, True, "node missing"),
        ("", True, True, "node fails"),
        ("v20.1.0", True, False, "npx fails"),
        ("v20.1.0", False, True, "npx missing"),
    )
):
    clear_local()
    set_system(node_version, npx=npx, npx_ok=npx_ok)
    deps.node_lts_versions = (
        raising(OSError("network down"))
        if index % 2 == 0
        else lambda: deps.die("no Node LTS release found for this architecture")
    )
    out = io.StringIO()
    err = io.StringIO()
    raised = False
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            deps.ensure_node()
        except (SystemExit, OSError):
            raised = True
    assert raised, f"{label}: failure was swallowed"
    assert "warning:" not in err.getvalue(), (label, err.getvalue())
    assert not deps.LOCK.exists(), f"{label}: lock written on failed install"

# A node that prints a version but exits non-zero does not count as running.
clear_local()
set_system("v20.1.0")
node_stub = deps.ROOT.parent / "system-bin" / "node"
node_stub.write_text("#!/bin/sh\necho v20.1.0\nexit 1\n", encoding="utf-8")
node_stub.chmod(0o755)
deps.node_lts_versions = raising(OSError("network down"))
out = io.StringIO()
err = io.StringIO()
raised = False
with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
    try:
        deps.ensure_node()
    except OSError:
        raised = True
assert raised, "a node exiting non-zero was accepted"
assert "warning:" not in err.getvalue(), err.getvalue()
assert not deps.LOCK.exists(), "lock written on failed install"
print("    user-space Node install OK")
PY

echo "==> system dependencies dry-run"
FAKE_BIN="$TMP_HOME/fakebin"
mkdir -p "$FAKE_BIN"
ln -sf "$(command -v python3)" "$FAKE_BIN/python3"
for file in /usr/bin/*; do
  name="$(basename "$file")"
  case "$name" in
    gcc|gcc-*|cc) continue ;;
  esac
  if [[ -x "$file" && ! -d "$file" ]]; then
    ln -sf "$file" "$FAKE_BIN/$name" 2>/dev/null || true
  fi
done
SYSTEM_HOME="$TMP_HOME/system-deps"
PATH="$FAKE_BIN" HOME="$SYSTEM_HOME" ./install.sh --with-system-deps \
  --dry-run --skip-extensions --skip-skills --skip-shell >"$TMP_HOME/system.log" 2>&1
grep -Eq 'system packages: (sudo )?(pacman|apt-get|dnf|zypper|apk)' "$TMP_HOME/system.log"
grep -q 'uv:' "$TMP_HOME/system.log"
if [[ -e "$SYSTEM_HOME/.config/opencode/opencode.jsonc" ]]; then
  echo "    system-deps dry-run wrote files"
  exit 1
fi
PATH="$FAKE_BIN" HOME="$SYSTEM_HOME" ./install.sh --with-system-deps \
  --non-interactive --skip-extensions --skip-skills --skip-shell >"$TMP_HOME/system-ni.log" 2>&1
grep -q 'skipping system package installation in --non-interactive' "$TMP_HOME/system-ni.log"
rm -f "$FAKE_BIN/cargo" "$FAKE_BIN/rustfmt"
# The base tools count as missing C/Python packages: provide them everywhere.
for tool in git curl; do
  [[ -e "$FAKE_BIN/$tool" ]] || ln -s "$(command -v true)" "$FAKE_BIN/$tool"
done
PATH="$FAKE_BIN" HOME="$SYSTEM_HOME" ./install.sh --only-lang rust --with-system-deps \
  --dry-run --skip-extensions --skip-skills --skip-shell >"$TMP_HOME/system-rust.log" 2>&1
grep -Eq 'system packages: .*(rust|build-essential)' "$TMP_HOME/system-rust.log"
grep -Eq '^    rust: sudo ' "$TMP_HOME/system-rust.log"
if grep -Eq 'clangd|astral' "$TMP_HOME/system-rust.log"; then
  echo "    Rust only: unexpected C/Python packages"
  exit 1
fi

echo "==> ocupdate"
UPD="$TMP_HOME/update"
mkdir -p "$UPD/home/.config/opencode"
git init --bare -b main "$UPD/remote.git" >/dev/null 2>&1
git clone "$UPD/remote.git" "$UPD/work" >/dev/null 2>&1
git -C "$UPD/work" config user.email test@example.com
git -C "$UPD/work" config user.name Test
cat > "$UPD/work/install.sh" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" > install-ran.txt
SH
git -C "$UPD/work" add install.sh
git -C "$UPD/work" commit -m initial >/dev/null
git -C "$UPD/work" push -u origin main >/dev/null 2>&1
printf '%s\n' '--skip-skills' '--non-interactive' \
  > "$UPD/home/.config/opencode/install.args"
HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --check >/dev/null
# Without --repo, from another directory: the path saved by install.sh wins.
printf '%s\n' "$UPD/work" > "$UPD/home/.config/opencode/open-codev.repo"
grep -qx "repo: $UPD/work" < <(cd / && HOME="$UPD/home" python3 "$ROOT/scripts/update.py" --check)
rm "$UPD/home/.config/opencode/open-codev.repo"
echo dirty >> "$UPD/work/install.sh"
if HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" >/dev/null 2>&1; then
  echo "    expected ocupdate to refuse a dirty tree"
  exit 1
fi
git -C "$UPD/work" checkout -- install.sh
git clone "$UPD/remote.git" "$UPD/up" >/dev/null 2>&1
git -C "$UPD/up" config user.email test@example.com
git -C "$UPD/up" config user.name Test
echo new > "$UPD/up/newfile.txt"
git -C "$UPD/up" add newfile.txt
git -C "$UPD/up" commit -m update >/dev/null
git -C "$UPD/up" push >/dev/null 2>&1
if HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --check >/dev/null; then
  echo "    expected --check to report an available update"
  exit 1
fi
[[ ! -e "$UPD/work/newfile.txt" ]]
dry="$(HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --dry-run | tail -n 1)"
[[ "$dry" == "would run: bash install.sh --skip-skills --non-interactive" ]]
[[ ! -e "$UPD/work/newfile.txt" ]]
HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" >/dev/null
[[ -f "$UPD/work/newfile.txt" ]]
grep -q -- '--skip-skills --non-interactive' "$UPD/work/install-ran.txt"
# --non-interactive keeps the saved flags instead of dropping them.
printf '%s\n' '--skip-skills' > "$UPD/home/.config/opencode/install.args"
rm -f "$UPD/work/install-ran.txt"
dry="$(HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --dry-run | tail -n 1)"
[[ "$dry" == "would run: bash install.sh --skip-skills" ]]
dry="$(HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --non-interactive --dry-run | tail -n 1)"
[[ "$dry" == "would run: bash install.sh --skip-skills --non-interactive" ]]
HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --non-interactive >/dev/null
[[ "$(cat "$UPD/work/install-ran.txt")" == "--skip-skills --non-interactive" ]]
# A saved --non-interactive is not appended twice.
printf '%s\n' '--skip-skills' '--non-interactive' > "$UPD/home/.config/opencode/install.args"
rm -f "$UPD/work/install-ran.txt"
dry="$(HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --non-interactive --dry-run | tail -n 1)"
[[ "$dry" == "would run: bash install.sh --skip-skills --non-interactive" ]]
HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --non-interactive >/dev/null
[[ "$(cat "$UPD/work/install-ran.txt")" == "--skip-skills --non-interactive" ]]
# Flags after -- replace the saved ones without --non-interactive.
rm -f "$UPD/work/install-ran.txt"
dry="$(HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" \
  --dry-run -- --with-mcp context7 | tail -n 1)"
[[ "$dry" == "would run: bash install.sh --with-mcp context7" ]]
HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" \
  -- --with-mcp context7 >/dev/null
[[ "$(cat "$UPD/work/install-ran.txt")" == "--with-mcp context7" ]]
# Flags after -- replace the saved ones; --non-interactive is appended.
rm -f "$UPD/work/install-ran.txt"
dry="$(HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" \
  --non-interactive --dry-run -- --with-mcp context7 | tail -n 1)"
[[ "$dry" == "would run: bash install.sh --with-mcp context7 --non-interactive" ]]
HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" \
  --non-interactive -- --with-mcp context7 >/dev/null
[[ "$(cat "$UPD/work/install-ran.txt")" == "--with-mcp context7 --non-interactive" ]]
# An untracked folder is not dirty: update pulls and installs.
mkdir -p "$UPD/work/.claude"
echo keep > "$UPD/work/.claude/keep.txt"
echo two > "$UPD/up/two.txt"
git -C "$UPD/up" add two.txt
git -C "$UPD/up" commit -m "second update" >/dev/null
git -C "$UPD/up" push >/dev/null 2>&1
rm -f "$UPD/work/install-ran.txt"
HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --non-interactive >/dev/null
[[ -f "$UPD/work/two.txt" ]]
[[ "$(cat "$UPD/work/.claude/keep.txt")" == "keep" ]]
grep -q -- '--non-interactive' "$UPD/work/install-ran.txt"
# A local change to a tracked file still stops the update.
echo dirty >> "$UPD/work/install.sh"
if HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --non-interactive >/dev/null 2>&1; then
  echo "    expected ocupdate to refuse tracked local changes"
  exit 1
fi
[[ "$(git -C "$UPD/work" diff --name-only)" == "install.sh" ]]
git -C "$UPD/work" checkout -- install.sh
# An untracked file that upstream adds stops the update and is kept.
echo local > "$UPD/work/conflict.txt"
echo upstream > "$UPD/up/conflict.txt"
git -C "$UPD/up" add conflict.txt
git -C "$UPD/up" commit -m "add conflict" >/dev/null
git -C "$UPD/up" push >/dev/null 2>&1
if HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" \
  --non-interactive >"$UPD/out" 2>"$UPD/err"; then
  echo "    expected ocupdate to stop on a conflicting untracked file"
  exit 1
fi
[[ "$(cat "$UPD/work/conflict.txt")" == "local" ]]
grep -q conflict.txt "$UPD/err"
rm "$UPD/work/conflict.txt"
HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --non-interactive >/dev/null
[[ "$(cat "$UPD/work/conflict.txt")" == "upstream" ]]
# --check lists new commit titles, newest first, at most 10.
for n in 01 02 03 04 05 06 07 08 09 10 11 12; do
  echo "$n" > "$UPD/up/change-$n.txt"
  git -C "$UPD/up" add "change-$n.txt"
  git -C "$UPD/up" commit -m "change $n" >/dev/null
done
git -C "$UPD/up" push >/dev/null 2>&1
set +e
check_out="$(HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --check)"
check_rc=$?
set -e
[[ "$check_rc" -eq 1 ]]
grep -qx "update available" <<< "$check_out"
[[ "$(grep -c '^  \* ' <<< "$check_out")" -eq 10 ]]
[[ "$(grep '^  \* ' <<< "$check_out" | sed -n '1p')" == "  * change 12" ]]
[[ "$(grep '^  \* ' <<< "$check_out" | sed -n '10p')" == "  * change 03" ]]
# Pulled but not installed (the last install.sh failed): still an update.
HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" >/dev/null
git -C "$UPD/work" rev-parse HEAD > "$UPD/home/.config/opencode/install.commit"
check_out="$(HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --check)"
grep -qx "up to date" <<< "$check_out"
git -C "$UPD/work" rev-parse HEAD~1 > "$UPD/home/.config/opencode/install.commit"
set +e
check_out="$(HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" --check)"
check_rc=$?
set -e
[[ "$check_rc" -eq 1 ]]
grep -qx "update available" <<< "$check_out"
grep -qx "the downloaded version is not installed yet" <<< "$check_out"
rm "$UPD/home/.config/opencode/install.commit"
# The editor chosen with EDITOR_CLI is kept; another choice for this run wins.
echo code > "$UPD/home/.config/opencode/install.editor"
upd_editor() { # <EDITOR_CLI of this run> [flags]
  local cli="$1"
  shift
  HOME="$UPD/home" EDITOR_CLI="$cli" python3 scripts/update.py --repo "$UPD/work" --dry-run "$@" | \
    sed -n 's/^editor: //p'
}
[[ "$(upd_editor "")" == code ]]
[[ "$(upd_editor codium)" == codium ]]
[[ -z "$(upd_editor "" -- --wsl-editor windows)" ]]
rm "$UPD/home/.config/opencode/install.editor"
# Local commits and new upstream commits: one clear error, nothing changes.
git -C "$UPD/work" commit --allow-empty -m local >/dev/null
echo diverged > "$UPD/up/diverged.txt"
git -C "$UPD/up" add diverged.txt
git -C "$UPD/up" commit -m diverged >/dev/null
git -C "$UPD/up" push >/dev/null 2>&1
if HOME="$UPD/home" python3 scripts/update.py --repo "$UPD/work" >/dev/null 2>"$UPD/err"; then
  echo "    expected ocupdate to stop on diverged branches"
  exit 1
fi
grep -qx 'error: main has local commits that are not in origin/main; rebase or merge them, then update again' "$UPD/err"
[[ ! -e "$UPD/work/diverged.txt" ]]
# Channels: stable is a branch that moves only with a release.
CH="$TMP_HOME/channel"
mkdir -p "$CH/home/.config/opencode"
git init --bare -q -b main "$CH/remote.git"
git clone -q "$CH/remote.git" "$CH/up" 2>/dev/null
git -C "$CH/up" config user.email test@example.com
git -C "$CH/up" config user.name Test
cat > "$CH/up/install.sh" <<'SH'
git rev-parse HEAD > "$HOME/.config/opencode/install.commit"
SH
ch_commit() { echo "$1" > "$CH/up/version"; git -C "$CH/up" add .; git -C "$CH/up" commit -qm "$1"; git -C "$CH/up" push -q origin HEAD:main; }
ch_release() { git -C "$CH/up" tag -a "$1" -m "open-coDEV $1" -m "- $2"; git -C "$CH/up" push -q origin "$1" "$1^{}:refs/heads/stable"; }
ch() { HOME="$CH/home" python3 scripts/update.py --repo "$CH/work" "$@"; }
ch_commit one
git clone -q --single-branch "$CH/remote.git" "$CH/work"
if ch --channel stable >/dev/null 2>"$CH/err"; then echo "    expected no stable yet"; exit 1; fi
grep -q 'stable channel is not published yet' "$CH/err"
[[ "$(git -C "$CH/work" branch --show-current)" == main ]]
ch >/dev/null # updates still work
ch_release v1.0.0 "First"
ch_commit two
ch >/dev/null
[[ "$(cat "$CH/work/version")" == two ]]
# Local changes stop the switch; then it installs the release, older than main.
echo mine >> "$CH/work/version"
if ch --channel stable >/dev/null 2>"$CH/err"; then echo "    expected a dirty tree to stop"; exit 1; fi
grep -q 'dirty' "$CH/err"
git -C "$CH/work" checkout -q -- version
ch --channel stable >/dev/null
[[ "$(cat "$CH/work/version")" == one ]]
[[ "$(cat "$CH/home/.config/opencode/install.commit")" == "$(git -C "$CH/up" rev-parse "v1.0.0^{}")" ]]
# Commits on no branch, or another branch called like the channel: nothing moves.
git clone -q "$CH/remote.git" "$CH/other"
ch_other() { HOME="$CH/home2" python3 scripts/update.py --repo "$CH/other" "$@"; }
mkdir -p "$CH/home2/.config/opencode"
git -C "$CH/other" switch -q --detach
git -C "$CH/other" -c user.name=T -c user.email=t@example.com commit -q --allow-empty -m mine
if ch_other --channel stable >/dev/null 2>"$CH/err"; then echo "    expected loose commits to stop"; exit 1; fi
grep -q 'commits on no branch' "$CH/err"
git -C "$CH/other" switch -q -C stable --no-track main
git -C "$CH/other" switch -q main
if ch_other --channel stable >/dev/null 2>"$CH/err"; then echo "    expected another stable to stop"; exit 1; fi
grep -q 'rename it first' "$CH/err"
[[ "$(git -C "$CH/other" branch --show-current)" == main ]]
# New changes are not news on stable; a release is, with its highlights.
ch_commit three
ch_out="$(ch --check)"
grep -qx "up to date" <<< "$ch_out"
ch_release v1.1.0-rc1 "Almost"
ch_release v1.1.0 "Three things"
ch_commit four
ch_out="$(ch --check || true)"
grep -qx "release: v1.1.0" <<< "$ch_out"
[[ "$(grep '^  \* ' <<< "$ch_out")" == "  * Three things" ]]
ch >/dev/null
[[ "$(cat "$CH/work/version")" == three ]]
# Back to latest, and again: the branches exist now.
ch --channel latest >/dev/null
[[ "$(cat "$CH/work/version")" == four ]]
ch --channel stable >/dev/null
[[ "$(cat "$CH/work/version")" == three ]]
if ch --channel stable --check >/dev/null 2>&1; then echo "    expected --channel --check to fail"; exit 1; fi
# Not a repository: --check exits 2 (error), not 1 (update available).
mkdir -p "$UPD/notrepo/scripts"
cp scripts/update.py "$UPD/notrepo/scripts/update.py"
set +e
(cd / && HOME="$UPD/home" python3 "$UPD/notrepo/scripts/update.py" \
  --repo "$UPD/notrepo" --check >/dev/null 2>"$UPD/notrepo.err")
notrepo_rc=$?
set -e
[[ "$notrepo_rc" -eq 2 ]]
grep -q 'repository not found' "$UPD/notrepo.err"

echo "==> snippet backup"
SNIP_HOME="$TMP_HOME/snippet-backup"
SNIP_BIN="$TMP_HOME/snippet-bin"
SNIP_DIR="$SNIP_HOME/.config/Code - OSS/User/snippets"
SNIP_PACK="languages/python/snippets/python.json"
mkdir -p "$SNIP_DIR" "$SNIP_BIN"
printf '#!/bin/sh\nexit 0\n' > "$SNIP_BIN/code-oss"
chmod +x "$SNIP_BIN/code-oss"
printf '{"mine":{"prefix":"mine","body":["x"]}}\n' > "$SNIP_HOME/original.json"
cp "$SNIP_HOME/original.json" "$SNIP_DIR/python.json"
snip_same() {
  if ! python3 - "$1" "$2" <<'PY'
import sys

try:
    with open(sys.argv[1], "rb") as first, open(sys.argv[2], "rb") as second:
        same = first.read() == second.read()
except OSError:
    same = False
raise SystemExit(0 if same else 1)
PY
  then
    echo "    snippet content mismatch: $1 != $2"
    exit 1
  fi
}
snip_install() {
  local snip_home="$1"
  shift
  PATH="$SNIP_BIN:$PATH" HOME="$snip_home" env -u WSL_DISTRO_NAME \
    OPEN_CODEV_WSL=0 OPEN_CODEV_SKIP_OPENCODE_CHECK=1 EDITOR_CLI=code-oss \
    ./install.sh --only-lang "${SNIP_LANGS:-python}" --skip-extensions --skip-skills --shell bash \
    --non-interactive --no-deps "$@"
}
snip_install "$SNIP_HOME" >/dev/null
shopt -s nullglob
snip_backups=("$SNIP_DIR"/python.json.bak.*)
shopt -u nullglob
if (( ${#snip_backups[@]} != 1 )); then
  echo "    expected one snippet backup, found ${#snip_backups[@]}"
  exit 1
fi
snip_same "$SNIP_HOME/original.json" "${snip_backups[0]}"
snip_same "$SNIP_PACK" "$SNIP_DIR/python.json"
snip_install "$SNIP_HOME" >"$TMP_HOME/snippet-second.log"
shopt -s nullglob
snip_backups=("$SNIP_DIR"/python.json.bak.*)
shopt -u nullglob
if (( ${#snip_backups[@]} != 1 )); then
  echo "    second install created another snippet backup"
  exit 1
fi
grep -q "already up to date: $SNIP_DIR/python.json" "$TMP_HOME/snippet-second.log"
SNIP_DRY_HOME="$TMP_HOME/snippet-dry"
mkdir -p "$SNIP_DRY_HOME"
snip_install "$SNIP_DRY_HOME" --dry-run >/dev/null
if [[ -e "$SNIP_DRY_HOME/.config/Code - OSS/User/snippets" ]]; then
  echo "    snippet dry-run wrote files"
  exit 1
fi
snip_install "$SNIP_DRY_HOME" >/dev/null
snip_same "$SNIP_PACK" "$SNIP_DRY_HOME/.config/Code - OSS/User/snippets/python.json"
shopt -s nullglob
snip_backups=("$SNIP_DRY_HOME/.config/Code - OSS/User/snippets/python.json.bak."*)
shopt -u nullglob
if (( ${#snip_backups[@]} != 0 )); then
  echo "    installing a missing snippet created a backup"
  exit 1
fi
SNIP_DRY_DIFF="$TMP_HOME/snippet-dry-diff"
mkdir -p "$SNIP_DRY_DIFF/.config/Code - OSS/User/snippets"
cp "$SNIP_HOME/original.json" "$SNIP_DRY_DIFF/.config/Code - OSS/User/snippets/python.json"
snip_install "$SNIP_DRY_DIFF" --dry-run >/dev/null
snip_same "$SNIP_HOME/original.json" "$SNIP_DRY_DIFF/.config/Code - OSS/User/snippets/python.json"
shopt -s nullglob
snip_backups=("$SNIP_DRY_DIFF/.config/Code - OSS/User/snippets/python.json.bak."*)
shopt -u nullglob
if (( ${#snip_backups[@]} != 0 )); then
  echo "    snippet dry-run created a backup"
  exit 1
fi
SNIP_TWO_HOME="$TMP_HOME/snippet-two"
mkdir -p "$SNIP_TWO_HOME/.config/Code - OSS/User/snippets"
cp "$SNIP_HOME/original.json" "$SNIP_TWO_HOME/.config/Code - OSS/User/snippets/python.json"
cp "$SNIP_HOME/original.json" "$SNIP_TWO_HOME/.config/Code - OSS/User/snippets/c.json"
SNIP_LANGS="python,c" snip_install "$SNIP_TWO_HOME" >/dev/null
shopt -s nullglob
python_backups=("$SNIP_TWO_HOME/.config/Code - OSS/User/snippets/python.json.bak."*)
c_backups=("$SNIP_TWO_HOME/.config/Code - OSS/User/snippets/c.json.bak."*)
shopt -u nullglob
if (( ${#python_backups[@]} != 1 || ${#c_backups[@]} != 1 )); then
  echo "    expected one backup per selected language"
  exit 1
fi
snip_same "$SNIP_HOME/original.json" "${python_backups[0]}"
snip_same "$SNIP_HOME/original.json" "${c_backups[0]}"
snip_same languages/c/snippets/c.json "$SNIP_TWO_HOME/.config/Code - OSS/User/snippets/c.json"
SNIP_NOCMP_BIN="$TMP_HOME/snippet-nocmp-bin"
SNIP_NOCMP_HOME="$TMP_HOME/snippet-nocmp"
mkdir -p "$SNIP_NOCMP_BIN" "$SNIP_NOCMP_HOME/.config/Code - OSS/User/snippets"
cp "$SNIP_BIN/code-oss" "$SNIP_NOCMP_BIN/code-oss"
IFS=: read -ra snip_path_dirs <<< "$PATH"
for snip_dir in "${snip_path_dirs[@]}"; do
  # Windows folders on the WSL PATH hold thousands of files and are not needed.
  [[ -d "$snip_dir" && "$snip_dir" != /mnt/* ]] || continue
  for entry in "$snip_dir"/*; do
    [[ -e "$entry" ]] || continue
    snip_name="${entry##*/}"
    case "$snip_name" in
      cmp|diff|code-oss) continue ;;
    esac
    [[ -e "$SNIP_NOCMP_BIN/$snip_name" ]] || ln -s "$entry" "$SNIP_NOCMP_BIN/$snip_name"
  done
done
if env PATH="$SNIP_NOCMP_BIN" sh -c 'command -v cmp' >/dev/null 2>&1; then
  echo "    filtered PATH still finds cmp"
  exit 1
fi
cp "$SNIP_HOME/original.json" "$SNIP_NOCMP_HOME/.config/Code - OSS/User/snippets/python.json"
PATH="$SNIP_NOCMP_BIN" HOME="$SNIP_NOCMP_HOME" env -u WSL_DISTRO_NAME \
  OPEN_CODEV_WSL=0 OPEN_CODEV_SKIP_OPENCODE_CHECK=1 EDITOR_CLI=code-oss \
  ./install.sh --only-lang python --skip-extensions --skip-skills --shell bash \
  --non-interactive --no-deps >"$TMP_HOME/snippet-nocmp-first.log" 2>&1
if grep -q "command not found" "$TMP_HOME/snippet-nocmp-first.log"; then
  echo "    snippet install needs a command missing from the minimal PATH"
  exit 1
fi
shopt -s nullglob
snip_backups=("$SNIP_NOCMP_HOME/.config/Code - OSS/User/snippets/python.json.bak."*)
shopt -u nullglob
if (( ${#snip_backups[@]} != 1 )); then
  echo "    no-cmp run expected one snippet backup, found ${#snip_backups[@]}"
  exit 1
fi
snip_same "$SNIP_HOME/original.json" "${snip_backups[0]}"
snip_same "$SNIP_PACK" "$SNIP_NOCMP_HOME/.config/Code - OSS/User/snippets/python.json"
PATH="$SNIP_NOCMP_BIN" HOME="$SNIP_NOCMP_HOME" env -u WSL_DISTRO_NAME \
  OPEN_CODEV_WSL=0 OPEN_CODEV_SKIP_OPENCODE_CHECK=1 EDITOR_CLI=code-oss \
  ./install.sh --only-lang python --skip-extensions --skip-skills --shell bash \
  --non-interactive --no-deps >"$TMP_HOME/snippet-nocmp-second.log" 2>&1
grep -q "already up to date: $SNIP_NOCMP_HOME/.config/Code - OSS/User/snippets/python.json" \
  "$TMP_HOME/snippet-nocmp-second.log"
shopt -s nullglob
snip_backups=("$SNIP_NOCMP_HOME/.config/Code - OSS/User/snippets/python.json.bak."*)
shopt -u nullglob
if (( ${#snip_backups[@]} != 1 )); then
  echo "    no-cmp second install created another snippet backup"
  exit 1
fi
snip_same "$SNIP_HOME/original.json" "${snip_backups[0]}"
snip_same "$SNIP_PACK" "$SNIP_NOCMP_HOME/.config/Code - OSS/User/snippets/python.json"

echo "==> keybindings backup"
if grep -qw cmp install.sh; then
  echo "    install.sh still invokes cmp"
  exit 1
fi
KB_BIN="$TMP_HOME/keybindings-bin"
KB_NOCMP_BIN="$TMP_HOME/keybindings-nocmp-bin"
mkdir -p "$KB_BIN" "$KB_NOCMP_BIN"
printf '#!/bin/sh\nexit 0\n' > "$KB_BIN/code-oss"
chmod +x "$KB_BIN/code-oss"
cp "$KB_BIN/code-oss" "$KB_NOCMP_BIN/code-oss"
kb_install() {
  local kb_home="$1"
  shift
  PATH="$KB_BIN:$PATH" HOME="$kb_home" env -u WSL_DISTRO_NAME \
    OPEN_CODEV_WSL=0 OPEN_CODEV_SKIP_OPENCODE_CHECK=1 EDITOR_CLI=code-oss \
    ./install.sh --skip-extensions --skip-skills --skip-shell \
    --non-interactive --no-deps "$@"
}
KB_HOME="$TMP_HOME/keybindings-backup"
KB_DIR="$KB_HOME/.config/Code - OSS/User"
mkdir -p "$KB_DIR"
printf '{"old":true}\n' > "$KB_HOME/original.json"
cp "$KB_HOME/original.json" "$KB_DIR/keybindings.json"
IFS=: read -ra kb_path_dirs <<< "$PATH"
for kb_path_dir in "${kb_path_dirs[@]}"; do
  # Windows folders on the WSL PATH hold thousands of files and are not needed.
  [[ -d "$kb_path_dir" && "$kb_path_dir" != /mnt/* ]] || continue
  for entry in "$kb_path_dir"/*; do
    [[ -e "$entry" ]] || continue
    kb_name="${entry##*/}"
    case "$kb_name" in
      cmp|diff|code-oss) continue ;;
    esac
    [[ -e "$KB_NOCMP_BIN/$kb_name" ]] || ln -s "$entry" "$KB_NOCMP_BIN/$kb_name"
  done
done
if env PATH="$KB_NOCMP_BIN" sh -c 'command -v cmp' >/dev/null 2>&1; then
  echo "    filtered keybindings PATH still finds cmp"
  exit 1
fi
PATH="$KB_NOCMP_BIN" HOME="$KB_HOME" env -u WSL_DISTRO_NAME \
  OPEN_CODEV_WSL=0 OPEN_CODEV_SKIP_OPENCODE_CHECK=1 EDITOR_CLI=code-oss \
  ./install.sh --skip-extensions --skip-skills --skip-shell \
  --non-interactive --no-deps >"$TMP_HOME/keybindings-nocmp-first.log" 2>&1
if grep -q "command not found" "$TMP_HOME/keybindings-nocmp-first.log"; then
  echo "    keybindings install needs a command missing from the minimal PATH"
  exit 1
fi
shopt -s nullglob
kb_backups=("$KB_DIR"/keybindings.json.bak.*)
shopt -u nullglob
if (( ${#kb_backups[@]} != 1 )); then
  echo "    no-cmp install expected one keybindings backup, found ${#kb_backups[@]}"
  exit 1
fi
snip_same "$KB_HOME/original.json" "${kb_backups[0]}"
snip_same keybindings.json "$KB_DIR/keybindings.json"
PATH="$KB_NOCMP_BIN" HOME="$KB_HOME" env -u WSL_DISTRO_NAME \
  OPEN_CODEV_WSL=0 OPEN_CODEV_SKIP_OPENCODE_CHECK=1 EDITOR_CLI=code-oss \
  ./install.sh --skip-extensions --skip-skills --skip-shell \
  --non-interactive --no-deps >"$TMP_HOME/keybindings-nocmp-second.log" 2>&1
grep -q "already up to date: $KB_DIR/keybindings.json" "$TMP_HOME/keybindings-nocmp-second.log"
shopt -s nullglob
kb_backups=("$KB_DIR"/keybindings.json.bak.*)
shopt -u nullglob
if (( ${#kb_backups[@]} != 1 )); then
  echo "    no-cmp second install created another keybindings backup"
  exit 1
fi
snip_same "$KB_HOME/original.json" "${kb_backups[0]}"
snip_same keybindings.json "$KB_DIR/keybindings.json"
KB_MISSING_HOME="$TMP_HOME/keybindings-missing"
mkdir -p "$KB_MISSING_HOME"
kb_install "$KB_MISSING_HOME" >/dev/null
snip_same keybindings.json "$KB_MISSING_HOME/.config/Code - OSS/User/keybindings.json"
shopt -s nullglob
kb_backups=("$KB_MISSING_HOME/.config/Code - OSS/User"/keybindings.json.bak.*)
shopt -u nullglob
if (( ${#kb_backups[@]} != 0 )); then
  echo "    installing a missing keybindings.json created a backup"
  exit 1
fi
KB_MISSING_NOCMP_HOME="$TMP_HOME/keybindings-missing-nocmp"
mkdir -p "$KB_MISSING_NOCMP_HOME"
PATH="$KB_NOCMP_BIN" HOME="$KB_MISSING_NOCMP_HOME" env -u WSL_DISTRO_NAME \
  OPEN_CODEV_WSL=0 OPEN_CODEV_SKIP_OPENCODE_CHECK=1 EDITOR_CLI=code-oss \
  ./install.sh --skip-extensions --skip-skills --skip-shell \
  --non-interactive --no-deps >/dev/null
snip_same keybindings.json \
  "$KB_MISSING_NOCMP_HOME/.config/Code - OSS/User/keybindings.json"
shopt -s nullglob
kb_backups=("$KB_MISSING_NOCMP_HOME/.config/Code - OSS/User"/keybindings.json.bak.*)
shopt -u nullglob
if (( ${#kb_backups[@]} != 0 )); then
  echo "    no-cmp install of a missing keybindings.json created a backup"
  exit 1
fi
KB_DRY_HOME="$TMP_HOME/keybindings-dry"
mkdir -p "$KB_DRY_HOME"
kb_install "$KB_DRY_HOME" --dry-run >/dev/null
if [[ -e "$KB_DRY_HOME/.config/Code - OSS/User/keybindings.json" ]]; then
  echo "    keybindings dry-run wrote keybindings.json"
  exit 1
fi
shopt -s nullglob
kb_backups=("$KB_DRY_HOME/.config/Code - OSS/User"/keybindings.json.bak.*)
shopt -u nullglob
if (( ${#kb_backups[@]} != 0 )); then
  echo "    keybindings dry-run created a backup"
  exit 1
fi
KB_DRY_DIFF_HOME="$TMP_HOME/keybindings-dry-diff"
mkdir -p "$KB_DRY_DIFF_HOME/.config/Code - OSS/User"
cp "$KB_HOME/original.json" "$KB_DRY_DIFF_HOME/.config/Code - OSS/User/keybindings.json"
kb_install "$KB_DRY_DIFF_HOME" --dry-run >/dev/null
snip_same "$KB_HOME/original.json" \
  "$KB_DRY_DIFF_HOME/.config/Code - OSS/User/keybindings.json"
shopt -s nullglob
kb_backups=("$KB_DRY_DIFF_HOME/.config/Code - OSS/User"/keybindings.json.bak.*)
shopt -u nullglob
if (( ${#kb_backups[@]} != 0 )); then
  echo "    keybindings dry-run with a differing file created a backup"
  exit 1
fi

echo "==> ocdeps update"
DEPS_HOME="$TMP_HOME/ocdeps-update"
mkdir -p "$DEPS_HOME"
HOME="$DEPS_HOME" python3 - "$TMP_HOME/ocdeps-update" <<'PY'
import contextlib
import io
import os
import pathlib
import sys

os.environ.pop("PLAYWRIGHT_BROWSERS_PATH", None)
sys.path.insert(0, "scripts")
import deps  # noqa: E402
import install_deps  # noqa: E402

root = pathlib.Path(sys.argv[1])


def stub_npx(name: str, body: str) -> str:
    path = root / name
    path.write_text(f"#!/bin/sh\n{body}\n", encoding="utf-8")
    path.chmod(0o755)
    return str(path)


bad_npx = stub_npx("npx-fail", "echo ECONNRESET >&2\nexit 1")
silent_npx = stub_npx("npx-silent", "exit 0")
good_npx = stub_npx(
    "npx-ok", 'mkdir -p "$HOME/.cache/ms-playwright/chromium-stub"\nexit 0'
)
install_deps.latest_npm = lambda package: {
    "version": "0.0.2",
    "dependencies": {"playwright": "1"},
}
sys.argv = ["deps.py", "update"]


def run_update():
    out = io.StringIO()
    err = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = deps.main()
    return code, out.getvalue(), err.getvalue()


# Failed browser download: non-zero exit, incomplete message, old lock entry.
install_deps.write_lock(
    {"playwright": {"mcpVersion": "0.0.1", "browser": "chromium"}}
)
install_deps.ensure_node = lambda *a, **k: bad_npx
code, out, err = run_update()
assert code == 1, f"expected exit 1, got {code}"
assert "warning: update incomplete" in err, err
assert "update complete" not in out + err, out + err
assert install_deps.read_lock()["playwright"]["mcpVersion"] == "0.0.1"

# npx exits 0 but leaves no browser: still a failed update.
install_deps.write_lock(
    {"playwright": {"mcpVersion": "0.0.1", "browser": "chromium"}}
)
install_deps.ensure_node = lambda *a, **k: silent_npx
code, out, err = run_update()
assert code == 1, f"expected exit 1, got {code}"
assert "warning: update incomplete" in err, err
assert "update complete" not in out + err, out + err
assert install_deps.read_lock()["playwright"]["mcpVersion"] == "0.0.1"

# Successful browser update: exit 0, complete message, lock updated.
install_deps.write_lock(
    {"playwright": {"mcpVersion": "0.0.1", "browser": "chromium"}}
)
install_deps.ensure_node = lambda *a, **k: good_npx
code, out, err = run_update()
assert code == 0, (code, out, err)
assert "update complete" in out, out
assert "update incomplete" not in out + err, out + err
assert install_deps.read_lock()["playwright"]["mcpVersion"] == "0.0.2"

# No dependencies installed: exit 0 and the existing message.
install_deps.write_lock({})
code, out, err = run_update()
assert code == 0, (code, out, err)
assert "no dependencies installed" in out, out
assert "update complete" not in out + err, out + err
assert "update incomplete" not in out + err, out + err
print("    ocdeps update OK")
PY

echo "==> dry-run in a temporary HOME"
HOME="$TMP_HOME" ./install.sh --dry-run --skip-extensions --skip-skills --skip-shell >/dev/null
HOME="$TMP_HOME" ./install.sh --only-lang python --dry-run --skip-extensions --skip-skills --skip-shell >/dev/null
HOME="$TMP_HOME" ./install.sh --with-lang java --dry-run --skip-extensions --skip-skills --skip-shell >/dev/null
HOME="$TMP_HOME" ./install.sh --with-lang rust,go,bash,markdown --dry-run --skip-skills --skip-shell >"$TMP_HOME/packs.log"
for ext in rust-lang.rust-analyzer golang.go mads-hartmann.bash-ide-vscode rogalmic.bash-debug \
  foam.foam-vscode yzhang.markdown-all-in-one; do
  grep -q -- "- $ext\$" "$TMP_HOME/packs.log"
done

echo "==> expected conflict error"
if HOME="$TMP_HOME" ./install.sh --only-lang python --with-lang c --dry-run >/dev/null 2>&1; then
  echo "    expected --only-lang/--with-lang to fail"
  exit 1
fi

echo "all checks passed"
