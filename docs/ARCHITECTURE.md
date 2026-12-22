# Architecture

open-coDEV is a thin, reproducible layer around four things:

- **Code - OSS / VSCodium** as the editor
- **OpenCode** as the agent runtime and web UI
- **uv / Ruff / BasedPyright / debugpy** for Python
- **clangd / CodeLLDB** for C

It does not fork the editor and does not embed an AI runtime in the webview.

## Components

| Component | Role |
|---|---|
| `install.sh` | resolves packs and flags, installs extensions, merges settings, writes shell/secrets, manages MCP config |
| `languages/*` | per-language metadata, extensions, settings, snippets, templates |
| `local-extension/opencode-chat` | OpenCode chat in the secondary sidebar (native by default, web UI with `opencodeChat.ui`), per-server MCP switches, stop server |
| `local-extension/opencode-add-to-chat` | selection → chat and C/Python CodeLens |
| `local-extension/opencode-python-debug` | `open-codev-python` debug adapter using the project's `.venv` |
| `local-extension/open-codev-shop` | catalog webview for languages, MCPs, and skills |
| `scripts/install_skills.py` + `scripts/skill_import.py` | pinned catalog skills; import and update of skills from the user's sources |
| `scripts/mcp_import.py` + `mcp/bin/run.sh` | import and settings of MCP servers from the user's sources; start them with only their own secrets |
| `mcp/catalog.json` + `scripts/install_mcp.py` | MCP catalog, config merge, `disabled` state, wrappers |
| `scripts/install_deps.py` | user-space Node/kubectl/Playwright installer, SHA256 for Node and kubectl |
| `scripts/deps.py` / `ocdeps` | dependency status, check, update, OSV audit |
| `scripts/doctor.py` / `ocdoctor` | health check: OpenCode, config, secrets, MCP, token, deps, extensions; backup retention |
| `scripts/wsl_editor.py` / `ocode` + `scripts/wsl_launcher.py` | inside WSL: VSCodium for Windows through Open Remote - WSL (default); Windows launcher and shortcuts |
| `dotfiles/opencode-privacy.jsonc` | guardrails, `auto` agent, hard-deny policies |
| `dotfiles/opencode-commands/` | `/permissions*` commands |

## Process model

```mermaid
flowchart LR
  subgraph E["Editor"]
    Chat["OpenCode Chat<br/>secondary sidebar"]
    Lens["Add to Chat<br/>CodeLens"]
    Debug["open-codev-python<br/>debug adapter"]
    Settings["settings · keybindings<br/>snippets"]
  end

  subgraph L["Local machine"]
    Server["opencode serve<br/>127.0.0.1"]
    Config["opencode.jsonc<br/>guardrails"]
    Skills["~/.config/opencode/skills"]
    Secrets["secrets.env<br/>chmod 600"]
    Venv[".venv<br/>debugpy"]
    MCP["MCP processes<br/>uvx · npx · docker"]
    Deps["~/.local/share/open-codev<br/>Node · kubectl"]
    Browser["~/.cache/ms-playwright<br/>Playwright browser"]
  end

  Provider["AI provider<br/>DeepSeek · Ollama · ..."]

  Chat <-->|HTTP + auth_token| Server
  Lens --> Chat
  Debug --> Venv
  Server --> Config
  Server --> Skills
  Server --> Secrets
  Server --> MCP
  MCP --> Deps
  MCP --> Browser
  Server <-->|prompts + code| Provider
  Settings -.-> Chat
```

The VS Code chat starts its own `opencode serve` for the open workspace. The
terminal uses the background OpenCode service. They share the same config but
are separate processes, so MCP toggles and stop-server actions have separate
scopes. Set `opencodeChat.server.url` to the background service if you want one
server for both.

Inside WSL the editor is VSCodium for Windows by default: extensions, terminal, and
OpenCode run in the distro through Open Remote - WSL, while settings, keybindings,
and snippets (Shop packs included) are in the Windows profile. See
[Install](INSTALL.md#wsl).

## Bootstrap flow

```mermaid
flowchart TD
  A["./install.sh"] --> B["Parse flags"]
  B --> C["Resolve language packs"]
  B --> D["Resolve skills"]
  B --> E["Resolve MCPs"]
  C --> F["Install extensions"]
  C --> G["Deep-merge settings"]
  C --> H["Install snippets"]
  D --> I["Clone pinned skills"]
  E --> J["Install user-space deps<br/>Node · kubectl · Playwright"]
  E --> K["Merge MCP config"]
  F --> L["Copy local extensions"]
  G --> M["Install shell + secrets loaders"]
  I --> N["Write skills.lock.json"]
  K --> O["Write mcp-managed.json"]
  J --> K
  L --> P["Reopen editor"]
  M --> P
  N --> P
  O --> P
```

## Python debug flow

```mermaid
flowchart LR
  A["./scripts/new-project.sh --lang python demo"] --> B["uv init demo"]
  B --> C["src/demo/"]
  B --> D["pyproject.toml"]
  C --> E["__init__.py + __main__.py"]
  D --> F["uv add --dev pytest ruff basedpyright debugpy"]
  F --> G[".venv"]
  G --> H["F5: open-codev-python"]
  H --> I[".venv/bin/python -m debugpy.adapter"]
  I --> J["debug session"]
```

The debugger is intentionally project-local. It does not depend on
`ms-python.python` or Pylance.

## Permission model

```mermaid
flowchart LR
  subgraph Guarded["build / guarded"]
    G1["sudo · rm · push · pacman · systemctl"] --> Ask["ask"]
    G2["workspace edits"] --> Allow["allow"]
  end

  subgraph Auto["auto"]
    A1["normal tools"] --> Allow2["allow"]
  end

  Deny["hard-deny<br/>rm -rf / · mkfs · dd to devices<br/>shutdown/reboot · chmod/chown root"]

  Guarded -->|catastrophic commands| Deny
  Auto -->|catastrophic commands| Deny
```

See [OpenCode → Permissions](OPENCODE.md#permissions) for the command list.

## Design principles

- **One command, idempotent**: every run is safe, with timestamped backups.
- **User-space by default**: MCP dependencies go under `~/.local/share/open-codev`
  and never need sudo. System packages stay a prerequisite.
- **Pinned and auditable**: skill commits are pinned (except `modern-web`, installed
  with its official CLI), Playwright MCP is pinned,
  Node/kubectl downloads are checksum-verified.
- **No silent updates**: `ocdeps check|update` is explicit.
- **No telemetry**: see [Privacy](PRIVACY.md).
- **Small surface**: Markdown skills, no hooks, no auto-activation for
  behavioral skills. Agents (`mechanus`) and scripts (`search-skills`) are opt-in.
- **Stop when not needed**: MCPs can be disconnected per server, all at once, or
  the whole chat server can be stopped.
