# OpenCode in the editor

The chat is a local extension in `local-extension/opencode-chat/`, installed by
`install.sh` (no marketplace). It starts `opencode serve` on `127.0.0.1` and
uses the same agent, provider, and config as the CLI.

## Modes

Default: `opencodeChat.ui: "native"`; set `"web"` for the sessions list and
the full UI. Only on OpenCode 2.6.0-2.6.2 the web mode falls back to the native
view (their web UI can freeze the webview) unless
`opencodeChat.webOnNewServers` is `true`.

- **web** — official OpenCode web UI embedded in an iframe in the secondary
  sidebar: sessions, tabs, tool cards, diffs, model/agent picker, permissions,
  Stop, Steer/Queue, review, attachments.
- **native** — minimal chat implemented by the extension, useful as a light
  fallback.

## Behavior

- On open it goes to the last session for the open folder (or creates a new
  one): `opencodeChat.startInSession: true`.
- The extension passes an `auth_token` to the web UI: no manual login.
- `Ctrl+Alt+S` puts the selected code in the message box; in web mode it starts a
  new session and sends the code as its first message.
- Optional fixed port: `opencodeChat.server.port` (keeps web UI theme/settings).
- `secrets.env` is loaded before starting `opencode serve`; values are never
  logged.

## Main settings

| Setting | Meaning |
|---|---|
| `opencodeChat.ui` | `web` or `native` |
| `opencodeChat.webOnNewServers` | keep the web UI in the webview on OpenCode 2.6.0-2.6.2 too (can freeze the editor) |
| `opencodeChat.startInSession` | open the last session for the folder |
| `opencodeChat.server.command` | OpenCode executable |
| `opencodeChat.server.url` | use an existing server instead of spawning one |
| `opencodeChat.server.password` | password for an existing server |
| `opencodeChat.server.port` | fixed port for the local server (0 = random) |
| `opencodeChat.server.envFile` | secrets file loaded before spawn |
| `opencodeChat.agent` | default agent (`build`) |
| `opencodeChat.model` | default model |
| `opencodeChat.delivery` | `queue` or `steer` |
| `opencodeChat.theme` / `fontFamily` / `fontSize` | native appearance |

## Sidebar controls

The web toolbar has all of these. The native one has no `⧉` (use `OpenCode: Open UI
in Editor Tab`) and shows `↻` only when the server is stopped or fails (otherwise
`OpenCode: Restart Server`):

| Control | Action |
|---|---|
| `MCP 1/3` | open the MCP panel: one switch per server, *All on* / *All off* |
| `Srv off` | stop the chat's `opencode serve` process (optionally the background service too) |
| `↻` | restart/reload the chat server |
| `⧉` | open the web UI in an editor tab (Simple Browser); on OpenCode 2.6.0-2.6.2 in the system browser |

Keyboard: `Ctrl+Alt+M` opens a checklist of MCP servers; checked ones stay
connected. The choice is remembered for the workspace and re-applied when the
chat server restarts. `Srv off` asks for confirmation and shows a “server
stopped” panel until you press `↻`; if the OpenCode background service is
running, the dialog can stop it too.

Command palette:

- `OpenCode: Choose MCP Servers…`
- `OpenCode: Connect All MCPs`
- `OpenCode: Disconnect All MCPs`
- `OpenCode: MCP Status`
- `OpenCode: Stop Server`
- `OpenCode: Restart Server`

The VS Code chat and the terminal use separate OpenCode servers. The toolbar
acts on the chat; `ocmcp` acts on the background service. Point
`opencodeChat.server.url` at the background service to share one server.

## Permissions

| Command | Behavior |
|---|---|
| `/permissions` | show the commands |
| `/permissions/guarded` | default `build`: `sudo`, `rm`, push, pacman, systemctl, external writes → **ask** |
| `/permissions/auto` | `auto` agent: no asks, only catastrophic hard-denies |

Hard-denies in `auto`: `rm -rf /`, `/etc*`, `/usr*`, `/boot*`, `/var/lib*`,
`mkfs`, `dd` to devices, `shutdown`/`reboot`/`poweroff`, `chmod`/`chown` on
root.

The mode applies to the current session. Commands live in
`~/.config/opencode/commands/` and are copied by `install.sh`.

The guardrails are best-effort, not a sandbox. See [Privacy](PRIVACY.md).

## Skills

Default skills:

| Skill | Source | Notes |
|---|---|---|
| `find-skills` | `vercel-labs/skills` | skills.sh catalog |
| DEV pack (26) | `addyosmani/agent-skills` | includes `interview-me` |
| `caveman` | `JuliusBrussee/caveman` | `opencode/autoinvoke: false` |
| `ponytail` | `DietrichGebert/ponytail` | `opencode/autoinvoke: false` |
| `impeccable` | `pbakaus/impeccable` | guidelines only; engine/scripts excluded |

Opt-in (Shop → Skills, or `./install.sh --with-skill <id>`):

- `modern-web` — installs `modern-web-guidance`; needs Node 22+, telemetry off
- `search-skills` — scripts and a Python venv, remote search
- `mechanus` — skill plus four agents: [Plugins](PLUGINS.md)

Rules:

- install path `~/.config/opencode/skills/<name>/`
- pinned commits in `skills/catalog.json`
- lock in `~/.config/opencode/skills.lock.json`
- your own sources: [Import a skill](SHOP.md#import-a-skill)
- no hooks; behavioral skills do not auto-activate; only `mechanus` adds agents
- `x` bit removed from every file; `scripts/`/`bin/`/`hooks/` excluded (opt-in
  exception: `search-skills` keeps its `scripts/`)

## Layout

The view is declared in `secondarySidebar` in the extension's `package.json`, so
it opens on the right. If an old install put it on the left, drag it once: the
position is saved in VS Code state (not in `settings.json`).

## Troubleshooting

See [Troubleshooting](TROUBLESHOOTING.md#opencode-chat).
