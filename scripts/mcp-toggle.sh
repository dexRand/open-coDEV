#!/usr/bin/env bash
# Enable/disable MCPs on the background OpenCode service.
#
#   mcp-toggle.sh status
#   mcp-toggle.sh off [server...]
#   mcp-toggle.sh on  [server...]
#   mcp-toggle.sh toggle
#   mcp-toggle.sh restart [server...]
#
# With no argument it toggles. Names come from `opencode mcp list`.
set -euo pipefail

info() { printf '%s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 2; }

usage() {
  cat <<'EOF'
Usage: mcp-toggle.sh [status|off|on|toggle|restart] [server...]

  status    show state and names
  off       disconnect all connected servers (or the listed ones)
  on        connect all configured servers (or the listed ones)
  toggle    if anything is connected turn it off, otherwise turn it on
  restart   off followed by on
EOF
}

command -v opencode >/dev/null 2>&1 || die "opencode not found"

# OpenCode starts MCP servers lazily: when this call also starts the background
# service the list is empty for a moment, then "pending" for some seconds.
mcp_json() {
  local attempt json state
  for attempt in 1 2 3 4 5 6 7 8 9 10 11 12; do
    json="$(opencode api GET /api/mcp)" || return 1
    state="$(python3 -c '
import json, sys
rows = json.load(sys.stdin).get("data", [])
pending = any((row.get("status") or {}).get("status") == "pending" for row in rows)
print("empty" if not rows else "pending" if pending else "ready")
' <<< "$json")" || return 1
    [[ "$state" == ready ]] && break
    # Really no MCP configured: do not wait as long as for a slow server.
    [[ "$state" == empty ]] && ((attempt >= 3)) && break
    sleep 1
  done
  printf '%s\n' "$json"
}

all_names() {
  mcp_json | python3 -c '
import json, sys
data = json.load(sys.stdin).get("data", [])
for row in data:
    print(row.get("name", ""))
'
}

connected_names() {
  mcp_json | python3 -c '
import json, sys
data = json.load(sys.stdin).get("data", [])
for row in data:
    if (row.get("status") or {}).get("status") == "connected":
        print(row.get("name", ""))
'
}

show_status() {
  mcp_json | python3 -c '
import json, sys
rows = json.load(sys.stdin).get("data", [])
if not rows:
    print("no MCP configured")
    raise SystemExit(0)
for row in rows:
    status = row.get("status") or {}
    name = row.get("name", "?")
    state = status.get("status", "?")
    error = status.get("error", "")
    line = f"  {name:<16} {state}"
    if error:
        line += f"  ({error[:120]})"
    print(line)
'
}

is_known() {
  local name="$1"
  grep -Fxq "$name" < <(all_names)
}

action="toggle"
if (($#)); then
  action="$1"
  shift
fi

case "$action" in
  status)
    show_status
    ;;
  off)
    targets=("$@")
    if ((${#targets[@]} == 0)); then
      mapfile -t targets < <(connected_names)
    fi
    if ((${#targets[@]} == 0)); then
      info "no MCP connected"
      exit 0
    fi
    failed=0
    for name in "${targets[@]}"; do
      is_known "$name" || { warn "unknown MCP: $name"; failed=1; continue; }
      if opencode api POST "/api/experimental/mcp/$name/disconnect" >/dev/null 2>&1; then
        info "  off: $name"
      else
        warn "disconnect failed: $name"
        failed=1
      fi
    done
    exit "$failed"
    ;;
  on)
    targets=("$@")
    if ((${#targets[@]} == 0)); then
      mapfile -t targets < <(all_names)
    fi
    if ((${#targets[@]} == 0)); then
      info "no MCP configured"
      exit 0
    fi
    connected="$(connected_names)"
    failed=0
    for name in "${targets[@]}"; do
      is_known "$name" || { warn "unknown MCP: $name"; failed=1; continue; }
      if grep -Fxq "$name" <<< "$connected"; then
        info "  already connected: $name"
        continue
      fi
      if opencode api POST "/api/experimental/mcp/$name/connect" >/dev/null 2>&1; then
        info "  on: $name"
      else
        warn "connection failed: $name"
        failed=1
      fi
    done
    exit "$failed"
    ;;
  toggle)
    mapfile -t connected < <(connected_names)
    if ((${#connected[@]} > 0)); then
      "$0" off "${connected[@]}"
    else
      "$0" on
    fi
    ;;
  restart)
    if (($# == 0)); then
      mapfile -t connected < <(connected_names)
      if ((${#connected[@]} > 0)); then
        "$0" off "${connected[@]}" || true
      fi
      "$0" on
    else
      failed=0
      names=()
      for name in "$@"; do
        is_known "$name" || { warn "unknown MCP: $name"; failed=1; }
        found=0
        for prev in "${names[@]}"; do
          [[ "$prev" == "$name" ]] && { found=1; break; }
        done
        ((found)) || names+=("$name")
      done
      if ((failed)); then
        exit 1
      fi
      online="$(connected_names)"
      targets=()
      for name in "${names[@]}"; do
        if grep -Fxq "$name" <<< "$online"; then
          targets+=("$name")
        fi
      done
      failed=0
      if ((${#targets[@]} > 0)); then
        "$0" off "${targets[@]}" || failed=$?
      fi
      "$0" on "${names[@]}" || failed=$?
      exit "$failed"
    fi
    ;;
  -h|--help|help)
    usage
    ;;
  *)
    usage >&2
    die "unknown action: $action"
    ;;
esac
