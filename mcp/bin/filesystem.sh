#!/usr/bin/env bash
# Filesystem MCP: workspace + /tmp + OPENCODE_MCP_FS_DIRS writable;
# /etc, /var/log, /usr, /var/lib read-only.
set -euo pipefail

if [[ -f "$HOME/.config/opencode/secrets.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  . "$HOME/.config/opencode/secrets.env"
  set +a
fi
if [[ -f "$HOME/.config/opencode/mcp/deps-env.sh" ]]; then
  # shellcheck source=/dev/null
  . "$HOME/.config/opencode/mcp/deps-env.sh"
fi

if ! command -v npx >/dev/null 2>&1; then
  echo "open-codev filesystem MCP: npx not found (install Node.js)" >&2
  exit 1
fi

workspace="${OPENCODE_MCP_WORKSPACE:-$PWD}"
[[ -d "$workspace" ]] || workspace="$PWD"

declare -A seen=()
roots=()

add_root() {
  local dir="${1:-}"
  [[ -n "$dir" && -d "$dir" ]] || return 0
  dir="$(cd "$dir" && pwd -P)"
  [[ -n "${seen[$dir]:-}" ]] && return 0
  seen[$dir]=1
  roots+=("$dir")
}

add_root "$workspace"
add_root "/tmp"

IFS=':' read -r -a extra_dirs <<< "${OPENCODE_MCP_FS_DIRS:-}"
for dir in "${extra_dirs[@]}"; do
  [[ -n "$dir" ]] || continue
  dir="${dir/#\~/$HOME}"
  add_root "$dir"
done

readonly_dirs=()
for dir in /etc /var/log /usr /var/lib; do
  [[ -d "$dir" ]] && readonly_dirs+=("$dir")
done

args=()
for dir in "${roots[@]}"; do
  args+=("$dir")
done
for dir in "${readonly_dirs[@]}"; do
  args+=("--read-only-dir" "$dir")
done

exec npx -y @modelcontextprotocol/server-filesystem "${args[@]}"
