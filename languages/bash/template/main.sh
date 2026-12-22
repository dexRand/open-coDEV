#!/usr/bin/env bash
set -euo pipefail

main() {
  local name="${1:-open-coDEV}"
  printf 'Hello from %s\n' "$name"
}

main "$@"
