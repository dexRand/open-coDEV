#!/usr/bin/env bash
# Kubernetes MCP. KUBECONFIG may come from secrets.env.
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
  echo "open-codev kubernetes MCP: npx not found (install Node.js)" >&2
  exit 1
fi
if ! command -v kubectl >/dev/null 2>&1; then
  echo "open-codev kubernetes MCP: kubectl not found" >&2
  exit 1
fi

if [[ -z "${KUBECONFIG:-}" && -f "$HOME/.kube/config" ]]; then
  export KUBECONFIG="$HOME/.kube/config"
fi

exec npx -y mcp-server-kubernetes
