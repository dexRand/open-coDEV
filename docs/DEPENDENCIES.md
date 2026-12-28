# Dependencies and updates

open-coDEV installs MCP dependencies **in user space**, under
`~/.local/share/open-codev`, without `sudo` and without touching `/usr`.

## What is managed

| Component | Source | Verification | Path |
|---|---|---|---|
| Node LTS (node/npm/npx) | `nodejs.org/dist` | SHA256 from official `SHASUMS256.txt` | `~/.local/share/open-codev/node/current` |
| kubectl stable | `dl.k8s.io` | SHA256 from official `.sha256` | `~/.local/share/open-codev/bin/kubectl` |
| Playwright browser | Playwright CDN | Playwright-managed | `~/.cache/ms-playwright` |
| Playwright MCP | npm | npm package integrity | pinned in `~/.config/opencode/mcp/versions.env` |

System packages (`gcc`, `clang`, `gdb`, `make`, `uv`, and the tools of the selected
[language packs](LANGUAGES.md#missing-tools)) are separate: use
`./install.sh --with-system-deps` to print the distro command and confirm before
`sudo`. Without the flag, install them with the OS package manager.

State is recorded in `~/.local/share/open-codev/deps.lock.json`.

If kubectl is already installed by the OS package manager, open-coDEV uses the
system version and records `source: system`; it does not replace it. For Node it
uses the system version only when it is 22 or newer: with an older system Node
the installer downloads a user-space Node, falling back to the system one with a
warning if that is not possible. System packages must be updated with the OS
package manager.

## Install

`./install.sh --with-mcp <server>` installs only what that server needs:

- `filesystem` → Node
- `browser` → Node + Playwright browser
- `kubernetes` → Node + kubectl
- `github` → Docker + token (no Node)
- `proxmox`, `jcodemunch` → nothing; `uvx` (from `uv`) must be there
- imported servers → Node when they use `npx`; install `uvx`, Docker, or other
  programs yourself

Use `--no-deps` to skip automatic installation and leave the server
`disabled: true`.

## Update workflow

```bash
ocdeps status          # installed versions and lock
ocdeps check           # compare with upstream LTS/stable/latest
ocdeps check --strict  # exit 1 when an update is available (for cron/CI)
ocdeps audit           # OSV check for Playwright npm packages
ocdeps update          # update local Node, kubectl, Playwright browser
```

`ocdeps update`:

- updates only dependencies installed in user space;
- keeps old Node versions on disk for rollback;
- stays on the previous Node LTS when the newest needs a system library that is
  missing (Node 26 and `libatomic`); install the library and rerun it to move up;
- re-pins the Playwright MCP version and downloads the new browser;
- never edits system-managed Node/kubectl.

`ocdeps audit` returns exit code 1 when OSV reports a known vulnerability. It
covers the npm packages used by Playwright. Node and kubectl do not have an OSV
npm audit path; they are covered by the freshness check in `ocdeps check`.

Imported MCP servers are not covered. To fix a version, put it in the command with
Shop → **Configure** (for example `npx -y some-mcp-server@1.2.3`).

## Suggested schedule

Weekly, from the repository:

```bash
cd ~/open-coDEV
python3 scripts/deps.py check --strict
python3 scripts/deps.py audit
```

If either returns non-zero, review and run:

```bash
python3 scripts/deps.py update
```

Example `systemd --user` timer:

```ini
# ~/.config/systemd/user/open-codev-deps-check.service
[Unit]
Description=open-coDEV dependency check

[Service]
Type=oneshot
WorkingDirectory=%h/open-coDEV
# audit first: systemd stops at the first command that fails
ExecStart=/usr/bin/python3 scripts/deps.py audit
ExecStart=/usr/bin/python3 scripts/deps.py check --strict
```

```ini
# ~/.config/systemd/user/open-codev-deps-check.timer
[Unit]
Description=Weekly open-coDEV dependency check

[Timer]
OnCalendar=weekly
Persistent=true

[Install]
WantedBy=timers.target
```

Enable with:

```bash
systemctl --user enable --now open-codev-deps-check.timer
```

## Policy

- No silent auto-updates: updates are explicit and logged.
- Verify official checksums for Node and kubectl.
- Keep the lock file for reproducibility and rollback.
- Treat `ocdeps audit` failures as release blockers for the affected MCP.
- After changing MCP binaries or versions, restart both servers: `Srv off` then `↻`
  in the chat, and `opencode service restart` for the terminal.
