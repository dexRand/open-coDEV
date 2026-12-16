#!/usr/bin/env bash
# Browser MCP with Playwright: Chromium/Firefox/WebKit, no system Chrome.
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
if [[ -f "$HOME/.config/opencode/mcp/versions.env" ]]; then
  # shellcheck disable=SC1091
  . "$HOME/.config/opencode/mcp/versions.env"
fi

if ! command -v npx >/dev/null 2>&1; then
  echo "open-codev browser MCP: npx not found (rerun install.sh without --no-deps)" >&2
  exit 1
fi

browser="${OPENCODE_MCP_BROWSER:-chromium}"
playwright_version="${OPENCODE_PLAYWRIGHT_MCP_VERSION:-latest}"
args=(--headless --isolated --no-sandbox)
case "$browser" in
  chromium|firefox|webkit) args+=(--browser "$browser") ;;
  *)
    echo "open-codev browser MCP: unsupported browser: $browser" >&2
    exit 1
    ;;
esac

exec npx -y "@playwright/mcp@${playwright_version}" "${args[@]}"
