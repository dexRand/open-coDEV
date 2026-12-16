# shellcheck shell=bash
# Add open-coDEV user-space dependencies to PATH.
if [[ -d "$HOME/.local/share/open-codev/node/current/bin" ]]; then
  PATH="$HOME/.local/share/open-codev/node/current/bin:$PATH"
fi
if [[ -d "$HOME/.local/share/open-codev/bin" ]]; then
  PATH="$HOME/.local/share/open-codev/bin:$PATH"
fi
export PATH
