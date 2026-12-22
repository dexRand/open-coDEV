#!/usr/bin/env bash
# Start an imported MCP server with only its own secrets.
#   run.sh [VARIABLE=SECRET_NAME ...] -- command [args...]
# Values come from secrets.env at every start; {secret:NAME} in an argument is
# replaced too. The other names of secrets.env are removed from the environment:
# OpenCode passes all of its own to every server. This keeps tokens from being
# handed over by accident; it is not a sandbox, the server runs as you.
set -euo pipefail

mcp_dir="$HOME/.config/opencode/mcp"
secrets_file="$HOME/.config/opencode/secrets.env"

fail() {
  echo "open-codev MCP: $1" >&2
  exit 1
}

declare -A oc_secret=()
if [[ -f "$secrets_file" ]]; then
  # shellcheck disable=SC1090
  . "$secrets_file"
  while IFS= read -r oc_name; do
    case "$oc_name" in
      oc_*) continue ;;
      PATH|HOME|DISABLE_TELEMETRY|*_proxy|*_PROXY)
        export "${oc_name?}"
        continue
        ;;
    esac
    oc_secret[$oc_name]="${!oc_name-}"
    unset "$oc_name"
  done < <(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=.*/\2/p' "$secrets_file")
fi

while (($#)) && [[ "$1" != "--" ]]; do
  [[ "$1" =~ ^([A-Za-z_][A-Za-z0-9_]*)=([A-Za-z_][A-Za-z0-9_]*)$ ]] || fail "invalid mapping"
  oc_value="${oc_secret[${BASH_REMATCH[2]}]:-}"
  [[ -n "$oc_value" ]] || fail "${BASH_REMATCH[2]} missing from secrets.env"
  export "${BASH_REMATCH[1]}=$oc_value"
  shift
done
[[ "${1:-}" == "--" ]] || fail "no command"
shift
(($#)) || fail "no command"

oc_args=()
for oc_arg in "$@"; do
  while [[ "$oc_arg" =~ \{secret:([A-Za-z_][A-Za-z0-9_]*)\} ]]; do
    oc_value="${oc_secret[${BASH_REMATCH[1]}]:-}"
    [[ -n "$oc_value" ]] || fail "${BASH_REMATCH[1]} missing from secrets.env"
    # Split instead of ${//}: the value is never read as a pattern, or again.
    oc_args_head="${oc_args_head:-}${oc_arg%%"${BASH_REMATCH[0]}"*}$oc_value"
    oc_arg="${oc_arg#*"${BASH_REMATCH[0]}"}"
  done
  oc_args+=("${oc_args_head:-}$oc_arg")
  oc_args_head=""
done

export PATH="$HOME/.local/bin:$PATH"
if [[ -f "$mcp_dir/deps-env.sh" ]]; then
  # shellcheck source=/dev/null
  . "$mcp_dir/deps-env.sh"
fi
command -v "${oc_args[0]}" >/dev/null 2>&1 || fail "${oc_args[0]} not found"
exec "${oc_args[@]}"
