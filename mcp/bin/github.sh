#!/usr/bin/env bash
# Official GitHub MCP in Docker. The token is read from secrets.env.
set -euo pipefail

if [[ -f "$HOME/.config/opencode/secrets.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  . "$HOME/.config/opencode/secrets.env"
  set +a
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "open-codev github MCP: docker not found" >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "open-codev github MCP: the Docker daemon is not responding" >&2
  exit 1
fi
if [[ -z "${GITHUB_PERSONAL_ACCESS_TOKEN:-}" ]]; then
  echo "open-codev github MCP: GITHUB_PERSONAL_ACCESS_TOKEN missing from secrets.env" >&2
  exit 1
fi

exec docker run -i --rm \
  -e GITHUB_PERSONAL_ACCESS_TOKEN \
  ghcr.io/github/github-mcp-server
