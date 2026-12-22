# open-coDEV Shop

Status: complete for catalog, Languages, MCP, and Skills tabs. Automated checks
cover catalogs, CLI helpers, the webview contract, and CSP; the manual editor
smoke test is below.

## Open it

- activity bar → **open-coDEV** → **Shop**
- command palette → `open-coDEV: Open Shop`

## What it shows

Three tabs generated from the repository manifests:

- **Languages** — C, Python, optional Rust, Go, Bash, Markdown, Java; extensions, snippets, templates,
  and prerequisites.
- **MCP** — browser, context7, filesystem, github, jcodemunch, kubernetes,
  proxmox; requirements and secrets.
- **Skills** — pinned catalog entries, repo, commit, and license.

Search filters the current tab. The refresh button reloads the catalog.

## Languages actions

Each language card shows one of:

- **Installed** — extensions, managed settings, and snippets are present
- **Partial** — extensions are present but settings/snippets are missing or changed
- **Not installed** — at least one extension is missing

Actions:

- **Install / Repair** — installs missing extensions through VS Code, then applies
  the pack settings and snippets with `scripts/apply_lang.py`. System tools are
  never installed: when `cargo`, `go`, `shfmt`... are missing, the card shows them
  with the install command for your distro.
- **Remove** — uninstalls the pack extensions, except those another installed
  pack needs (CodeLLDB for C and Rust), and removes only settings/snippets
  that still match the pack; modified values and snippets are kept. Projects are
  never deleted.
- **Create project** — asks for a folder and name, then runs
  `scripts/new-project.sh`. C, Python, Rust, Go, and Bash have templates;
  Markdown and Java do not.

The extension finds the repo in this order: `openCodev.repoPath`, the path
`install.sh` saved in `~/.config/opencode/open-codev.repo` (any clone
location works, e.g. `~/Progetti/open-coDEV`), the open workspace folders, and
`~/open-coDEV`. `ocupdate` uses the same saved path.

## MCP actions

Each MCP card shows type, prerequisites, missing items, secrets, and runtime
status:

- **Connected** — `opencode mcp list` reports the server connected
- **Disabled** — configured but missing a prerequisite or rejected token
- **Available** — not configured yet
- **Configured** — configured, runtime status not available
- **Error** — runtime reports an error

Actions:

- **Enable / Repair** — if a required token is missing (or was rejected), asks
  for it with a password input and saves it through `scripts/secrets.py set
  NAME --stdin`; then runs `./install.sh --mcp-only --with-mcp <id>
  --non-interactive`. Missing prerequisites still write the server with
  `disabled: true` and a clear reason.
- **Disable** — runs `./install.sh --mcp-only --without-mcp <id>
  --non-interactive`.
- **Set token / Set API key** — updates a required token or optional Context7
  key through the secrets helper. Values are never printed or sent to the
  webview.
- **Setup Proxmox** — asks for host, port, user, API token name, and token value
  (password input; empty keeps the current value). Writes
  `~/.config/proxmox-mcp-plus/config.json` with mode `600` and a backup;
  existing unrelated fields are preserved. The card shows host/user and which
  required fields are missing, never the token.
- **Setup kubeconfig** — file picker for the kubeconfig; saves its path as
  `KUBECONFIG` in `secrets.env` (mode `600`). Use the default `~/.kube/config`
  if you prefer not to set it here.

MCP config changes require a chat server restart (`Srv off`, then `↻`) to be
loaded by the running server.

## Skills actions

Skills come from `skills/catalog.json` and the installed state comes from
`~/.config/opencode/skills.lock.json`:

- **Installed** — lock entries exist and their skill directories are present
- **Partial** — lock entries exist but some directories are missing
- **Not installed** — no lock entries for this catalog entry
- **Plugin** — skill + agents bundle (for example `mechanus`; installs agents
  into OpenCode config)
- **CLI** — installed through the vendor CLI (for example `modern-web`: official
  `modern-web-guidance` CLI, telemetry disabled, Node 22+)
- **Python pack** — copies skill scripts and creates a dedicated venv (for
  example `search-skills`: `search-layer`, `content-extract`, `mineru-extract`;
  `requests`, `trafilatura`, `beautifulsoup4`, `lxml`)
- **External opt-in** — reserved for unmanaged entries with no install action
  (currently none in the default catalog)

Actions:

- **Install / Repair** — runs `scripts/install_skills.py install --ids <id>
  --strict` with the pinned catalog commit. The script copies files only, skips
  `scripts/`, `bin/`, `hooks/`, and strips executable bits. CLI entries such as
  `modern-web` are installed with their official CLI in a temporary HOME, with
  `--telemetry=false`, `DISABLE_TELEMETRY=1`, and `~/.mwgrc` `"telemetry": false`.
  `search-skills` copies its three skills with scripts and creates
  `~/.local/share/open-codev/search-skills-venv`.
- **Setup keys** (search-skills) — asks for Exa, Tavily, Grok, and MinerU values
  with password inputs (empty skips/keeps existing). It writes
  `~/.openclaw/credentials/search.json` and
  `~/.config/opencode/skills/mineru-extract/.env` with mode `600`, and never
  prints values. The card shows which keys are configured (names only).
- **Remove** — runs `scripts/install_skills.py remove --ids <id>`; only skill
  directories listed in the lock for that catalog entry are removed. User-added
  skills are untouched. For `modern-web` the `~/.mwgrc` opt-out is left in place.

Cards show the pinned commit, license, installed skill count, `Auto-invoke: off`
when set, and catalog notes (audit/telemetry warnings for external entries).
Plugins also install and remove agent definitions; see [Plugins](PLUGINS.md).
For `mechanus`, **Setup models** picks a model for each of the four agents from
`opencode models`, with the current/default model preselected.

## Catalogs

```bash
python3 scripts/shop_catalog.py          # regenerate
python3 scripts/shop_catalog.py --check  # fail on drift
```

Do not edit `local-extension/open-codev-shop/catalog/*.json` by hand.

## Security

- CSP `default-src 'none'`; scripts use a nonce.
- No remote resources and no network calls from the webview.
- The webview only reads bundled catalog JSON; it does not receive secrets.
- Actions run local repo scripts. Extension install/uninstall uses the normal VS
  Code extension API and marketplace.

## Tests

```bash
make test
```

Shop coverage includes:

- catalog drift (`shop_catalog.py --check`), duplicate ids, missing manifests
- `apply_lang.py` apply/check/remove and preservation of modified values
- `install_skills.py remove` dry-run/real and user-added skills
- `install.sh --mcp-only --dry-run`, `install_mcp.py list --json`,
  `secrets.py set --stdin`
- `node --check` for extension/webview JS, package JSON contributions, CSP and
  no-remote-resource checks

## Manual smoke test

After `./install.sh` and a full window reload:

1. open **open-coDEV** in the activity bar → **Shop**
2. **Languages**: check status; Create project (C and Python); Repair/Remove
3. **MCP**: Enable/Disable; Kubernetes should stay disabled with a kubeconfig
   reason; set a token through the password prompt; restart the chat server and
   check runtime status
4. **Skills**: Install/Remove a skill; confirm a user-added skill directory is
   untouched; external entries have no action buttons
5. confirm the webview makes no external requests and shows no secret values

Screenshots are not stored in the repo yet.
