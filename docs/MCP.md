# MCP

No MCP is active by default. Each server is opt-in: only selected servers are
written to `opencode.jsonc`. Servers with missing prerequisites are configured
with `"disabled": true` instead of failing the install.

## Catalog

| Server | Requires | Notes |
|---|---|---|
| `proxmox` | `uvx`, `~/.config/proxmox-mcp-plus/config.json` | VM/container management |
| `context7` | network | documentation lookup; API key optional |
| `jcodemunch` | `uvx` | `share_savings=false`, `tokenizer_download=false` |
| `github` | Docker + token | `GITHUB_PERSONAL_ACCESS_TOKEN` in `secrets.env` |
| `filesystem` | Node/npx | writable workspace + `/tmp` + `OPENCODE_MCP_FS_DIRS`; read-only `/etc`, `/var/log`, `/usr`, `/var/lib` |
| `kubernetes` | Node/npx + kubectl + kubeconfig | cluster tools |
| `browser` | Node/npx + Playwright browser | Chromium/Firefox/WebKit; no system Chrome |

Catalog: `mcp/catalog.json`. Manager: `scripts/install_mcp.py`.

Any other server can be added from a GitHub repository, the JSON of a README, a
URL, or a command, in the Shop or with `scripts/mcp_import.py`:
[Import an MCP server](SHOP.md#import-an-mcp-server). `--with-mcp` and
`--without-mcp` then accept its id too.

## Select

```bash
./install.sh --list-mcp
./install.sh --with-mcp proxmox,context7,jcodemunch
./install.sh --with-mcp filesystem
./install.sh --with-mcp browser --browser firefox
./install.sh --without-mcp context7
./install.sh --only-mcp proxmox
```

`--with-mcp` installs missing **user-space** dependencies automatically:

- Node LTS in `~/.local/share/open-codev/node`
- kubectl in `~/.local/share/open-codev/bin`
- Playwright browser in `~/.cache/ms-playwright`

No sudo is needed. Use `--no-deps` to skip this and leave the server disabled.
System packages (gcc/clang/gdb/uv, Docker) remain OS prerequisites.

## Context7 API key

Context7 works anonymously with lower rate limits. To add the free key later:

```bash
ocsecrets set CONTEXT7_API_KEY
./install.sh --with-mcp context7
opencode service restart
```

The first command writes `~/.config/opencode/secrets.env` (600). The second
regenerates the MCP config with the `CONTEXT7_API_KEY` header. Remove it with
`ocsecrets unset CONTEXT7_API_KEY` and rerun the installer. For the chat, also
restart its server (`Srv off`, then `↻`). In the Shop: **Set API key**, then
**Enable** or **Repair** (if it is already connected, **Disable** and **Enable**).

## Filesystem policy

Writable:

- current workspace
- `/tmp`
- directories in `OPENCODE_MCP_FS_DIRS` (colon-separated): Shop → MCP →
  Filesystem → **Configure**, or `ocsecrets set OPENCODE_MCP_FS_DIRS`; then
  restart the server

Read-only:

- `/etc`
- `/var/log`
- `/usr`
- `/var/lib`

The server is started with `--read-only-dir` for the protected paths. Writes into
them fail at the server level even if the agent has permission. To edit system
files, use shell + `sudo` (with approval) or add the directory explicitly.

`$HOME` is **not** included by default, to avoid `.ssh` and other secrets.

## GitHub

`github` runs the official GitHub MCP server in Docker:

```text
docker run -i --rm -e GITHUB_PERSONAL_ACCESS_TOKEN ghcr.io/github/github-mcp-server
```

The wrapper sources `secrets.env`. If the token is missing, the server is
configured disabled. Add it interactively with:

```bash
./install.sh --with-mcp github
```

**No username is needed**: a GitHub PAT identifies the account. The token prompt
shows the pasted value by default, so you can verify it. Use `--hide-secrets` to
hide it. The installer verifies the token against the GitHub API, prints
`GitHub token accepted for @login`, and leaves GitHub `disabled: true` when the
token is rejected.

To re-enter an existing token (the prompt now works even when a token is already
saved):

```bash
./install.sh --with-mcp github --replace-secrets
```

Non-interactive mode leaves GitHub disabled if the token is missing or rejected:

```bash
./install.sh --with-mcp github --non-interactive
```

## Browser

`browser` uses **Playwright MCP**, not Google Chrome:

- default: Playwright Chromium
- `--browser firefox`: Playwright Firefox
- `--browser webkit`: WebKit

In the Shop: Browser → **Configure**. From the command line repeat `--browser`
every time: without it, `--with-mcp browser` goes back to Chromium.

The browser is downloaded by Playwright and lives in `~/.cache/ms-playwright`.
No system Chrome is needed. An old `chrome-devtools` entry is removed only if it
points to a `/usr/bin/node` that no longer exists.

## Runtime toggle

This does not edit the config; it only connects/disconnects a running server.

| Where | Command |
|---|---|
| Web UI | `/mcps` for individual servers |
| Web/native chat toolbar | `MCP 1/3`: a panel with one switch per server, plus *All on* / *All off* |
| VS Code keyboard | `Ctrl+Alt+M`: pick the servers to keep connected |
| Command palette | `OpenCode: Choose MCP Servers…`, `Connect/Disconnect All MCPs`, `MCP Status` |
| Chat toolbar | `Srv off` stops the chat server (and, if you choose, the background service) |
| Terminal / background service | `ocmcp off`, `on`, `status`, `toggle` |

The chat remembers, per workspace, which servers you switched off and turns
them off again after every chat server restart. To turn a server off for good,
use **Disable** in the Shop or `./install.sh --mcp-only --without-mcp <id>`: both
remove it from the config. If your last full install had `--with-mcp <id>`,
`ocupdate` adds it again: rerun `./install.sh` without it.

OpenCode starts MCP servers lazily: right after a server starts, the list can
be empty for a moment. The chat retries for a few seconds before showing it.

The chat and terminal use separate servers. Use `ocmcp` for the background
service (`opencode serve --service`, started by terminal commands such as
`opencode mcp list`), the toolbar for the chat. `Srv off` frees every MCP and
browser process started by the chat; when the background service is running,
its dialog also offers *Stop chat + background service*. `↻` restarts the chat.

The runtime toggle uses OpenCode's experimental
`/api/experimental/mcp/<name>/connect|disconnect` API. If upstream changes it,
the commands report an error.

## Dependencies and updates

Dependencies are explicit and auditable:

```bash
ocdeps status
ocdeps check
ocdeps check --strict
ocdeps update
ocdeps audit
```

- lock: `~/.local/share/open-codev/deps.lock.json`
- Node/kubectl: official downloads with SHA256
- Playwright MCP: pinned in `~/.config/opencode/mcp/versions.env`
- OSV audit for Playwright npm packages
- old Node versions remain on disk for rollback

See [Dependencies](DEPENDENCIES.md) for the full policy and a systemd timer.
For a single health check of every server and prerequisite, run `ocdoctor`
(see [Install](INSTALL.md#verify)).

## Smoke tests

`ocdoctor` checks handshakes; `ocsmoke` (or `make smoke`) calls one harmless
read-only tool on each configured server of this table (`kubernetes` and imported
servers have no smoke test; `ocdoctor` covers them):

```bash
ocsmoke
ocsmoke --json
ocsmoke --only filesystem,github
ocsmoke --no-network
```

| Server | Tool |
|---|---|
| `filesystem` | `list_allowed_directories` |
| `github` | `get_me` |
| `context7` | `resolve-library-id` |
| `jcodemunch` | `route` |
| `proxmox` | `get_nodes` |
| `browser` | navigate a local `data:` page, snapshot, close |

Disabled servers, unconfigured servers, `--no-network` network servers, and a
missing Playwright browser are skipped with a reason, not failed. Tool output
is not printed; errors are truncated and token-like strings are masked.

Server-specific details:

- `browser` uses the configured Playwright browser (default Chromium); no system
  Chrome. It runs headless and closes the page and server process.
- `github` uses the Docker wrapper and token from `secrets.env`; it never prints
  the token.
- `proxmox` may need the configured target to be reachable; a timeout is
  reported as a failure without printing credentials.
- Shop → MCP can configure Proxmox (`Setup Proxmox`: host, port, user, API token
  name/value) and pick a kubeconfig (`Setup kubeconfig`, saved as `KUBECONFIG`
  in `secrets.env`); both files are mode `600` and values are never printed.

## Version history

See the [Changelog](../CHANGELOG.md).
