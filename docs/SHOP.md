# open-coDEV Shop

Status: complete for catalog, Languages, MCP, and Skills tabs. Automated checks
cover catalogs, CLI helpers, the webview contract, and CSP; the manual editor
smoke test is below.

## Open it

- activity bar → **open-coDEV** → **Shop**
- command palette → `open-coDEV: Open Shop`

### Open a path

The command palette also has `open-coDEV: Open Path (Windows or Linux)…` (no need to
open the Shop first). It accepts a Windows drive path (`C:\x` or `C:/x`), a WSL share
(`\\wsl$\Ubuntu\home\me` or `\\wsl.localhost\Ubuntu\home\me`), a Linux absolute path,
and `~` or `~/x`. Surrounding spaces and one pair of double quotes (as copied by
Explorer's *Copy as path*) are ignored. Windows paths are converted with
`wslpath -u`, so they work only inside WSL; Linux and `~` paths never call it. A
folder opens with **Open Folder**, a file opens in an editor tab; missing paths and
relative paths show an error and open nothing.

## What it shows

Three tabs generated from the repository manifests:

- **Languages** — C, Python, optional Rust, Go, Bash, Markdown, Java; extensions, snippets, templates,
  and prerequisites.
- **MCP** — browser, context7, filesystem, github, jcodemunch, kubernetes,
  proxmox; requirements and secrets.
- **Skills** — pinned catalog entries, repo, commit, and license, plus the
  skills you import (badge **imported**). The MCP tab does the same with servers.

Search filters the current tab. The refresh button reloads the catalog.

The header also has a button for open-coDEV itself: **Check for updates**, that turns into a
blue **Update** when there is a new version.

You do not have to remember it. When the editor opens or its window gets the focus, and a day
has passed since the last check, open-coDEV runs `git fetch` once. There is no timer: nothing
runs while you do not use the editor. If there is a new version you get one notification, an
item in the status bar, and a number on the Shop icon (once the Shop has been opened). The Shop
lists the changes under its header; so does the item when you point at it, and a click updates. Offline it stays silent. The setting
`openCodev.checkForUpdates` turns it off.

**Updates: latest** under the title chooses between every change and releases only (stable).

When you click:

- Up to date: a notice says so and nothing is installed.
- Update available: the changes appear in the Shop and the button becomes **Update**. Press
  it: a confirmation dialog shows the number of new commits and their
  titles (at most 10). Cancel pulls and installs nothing. If the last install failed
  after the download, it says so and installs it again.
- Local changes in tracked files: the check reports a dirty tree and the Shop asks
  you to commit or stash them before updating; there is no confirmation and
  nothing is installed. `--force` is never used.
- Confirm: runs `python3 <repo>/scripts/update.py --repo <repo> --non-interactive`
  with a progress notification (limit 30 minutes) and writes both stdout and
  stderr to Output → **open-coDEV Shop**.
- At the end it says to close and reopen all editor windows, both in the Shop and
  as an editor notification, because reloading is not enough. It never closes or
  reloads a window by itself.
- On failure the reason is the last `error:` line (or `update failed (exit N)`
  when there is none, never a warning), shown in a notice and an error dialog
  with **Retry** and **Show output**. Show output opens the channel with both
  streams. After a failed check, Retry checks again and then asks as usual; after
  a failed install, already confirmed, it runs the install again. Local changes are never discarded: `--force` is not used.
- While the check or update runs the button is disabled and a second click does
  nothing; messages from other actions do not re-enable it, and it stays disabled
  during a retry.

## Languages actions

Each language card shows one of:

- **Installed** — extensions, managed settings, and snippets are present
- **Partial** — extensions are present but settings/snippets are missing or changed
- **Not installed** — at least one extension is missing

Actions:

- **Install / Repair** — installs missing extensions through VS Code, then applies
  the pack settings and snippets with `scripts/apply_lang.py`. Settings outside the
  pack that you already set (default terminal, chat agent, chat theme, Code Runner,
  telemetry...) are left unchanged; the pack's own settings are restored on Repair.
  System tools are never installed: when `cargo`, `go`, `shfmt`... are missing, the
  card shows them with the install command for your distro.
  In a WSL window of VSCodium for Windows, settings and snippets go to the Windows
  profile (`%APPDATA%\VSCodium\User`); for packs installed from the Shop with
  v0.4.0, press **Repair**.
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
- **Error** — runtime reports an error; the card shows the reason
- **Sign-in needed** — a remote server wants a login: press **Sign in**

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

- **Configure** (Filesystem) — folders the agent can write to, besides the
  workspace and `/tmp`.
- **Configure** (Browser) — Chromium, Firefox, or WebKit; enables the server and
  downloads the browser if missing.
- **Open config** (top of the tab) — opens `~/.config/opencode/opencode.jsonc`.

## Import an MCP server

**Import MCP…** at the top of the MCP tab adds a server that is not in the
catalog:

| Source | Example |
|---|---|
| GitHub repository | `microsoft/playwright-mcp` |
| GitHub folder or file link | `https://github.com/modelcontextprotocol/servers/tree/main/src/git` |
| JSON of a README | `{"mcpServers": {"name": {"command": "npx", ...}}}` |
| Remote server | `https://mcp.example.com/mcp` |
| Command | `npx -y some-mcp-server`, `uvx some-server`, `docker run -i ...` |
| JSON file | `~/mcp.json` |

1. For a GitHub repository the Shop reads the configuration blocks of the README
   and lists every variant (npx, Docker, remote...): choose one. If the README has
   none, paste its command instead. Private repositories cannot be read.
2. A dialog shows the whole command or URL, its settings, and the warnings.
3. **Import and enable** asks for the missing values, tokens in a hidden field,
   and enables the server. **Import** only adds the card.

The card works like the others, with these actions:

- **Configure** — command or URL, variables, headers, and tokens; add or remove
  them. An enabled server is updated at once; restart the chat server to load it.
- **Sign in** — for a remote server that asks for it: runs
  `opencode mcp auth <id>` in a terminal.
- **Disable** — removes it from the config and keeps the card.
- **Forget** — also deletes the card and the tokens saved for it.

A server that does not start shows the reason OpenCode gives. The same from the
command line:

```bash
python3 scripts/mcp_import.py import owner/repo              # preview, confirm
python3 scripts/mcp_import.py import owner/repo --select a --name b
python3 scripts/mcp_import.py config <id> [--set env:NAME | --unset env:NAME]
python3 scripts/mcp_import.py forget <id>
./install.sh --mcp-only --with-mcp <id>
```

Keys for `--set`: `command`, `url`, `env:NAME`, `header:NAME` (`--unset` takes the
last two). Without `--value`, `--set` reads the value from stdin. Imports are listed in
`~/.config/opencode/mcp.user.json`, outside the repo; `--uninstall` keeps it,
`--purge` deletes it. What is checked:
[Security policy](../SECURITY.md#imported-mcp-servers).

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

- **Update** — shown as a primary button on an installed catalog skill when
  its lock commit differs from the reference commit in the repository's
  `skills/catalog.json` (falling back to the bundled catalog if that file is
  missing or unreadable). It runs the same `scripts/install_skills.py install
  --ids <id> --strict` command as Install and installs the newer bundle version
  after a pin change. It is not shown when Repair is shown for missing files;
  entries without a commit (such as `modern-web`) are never outdated, and
  imported skills keep their own Update. The meta line shows the installed and
  available commit in short form, and `Pinned:` shows the reference commit.
- **Install / Repair** — runs `scripts/install_skills.py install --ids <id>
  --strict` with the pinned catalog commit. The script copies files only, skips
  `scripts/`, `bin/`, `hooks/`, and strips executable bits. CLI entries such as
  `modern-web` are installed with their official CLI in a temporary HOME, with
  `--telemetry=false`, `DISABLE_TELEMETRY=1`, and `~/.mwgrc` `"telemetry": false`.
  `search-skills` copies its three skills with scripts and creates
  `~/.local/share/open-codev/search-skills-venv`.
  A catalog install/repair never overwrites a skill folder it did not create
  (recorded in the lock) and never follows or replaces a symlink at the
  destination: the folder or link is left untouched and a warning names the
  skill. A pack skips only the clashing skill and installs and locks the rest;
  when nothing could be installed the entry counts as failed, so `--strict`
  exits with code 1. Failed installs roll back the folders copied in that run
  and restore any previously installed ones, leaving no partial folders.
  The `.env`-only `mineru-extract` folder created by **Setup keys** is not a
  user skill: the skill is installed into it and `.env` (and its backups) are
  kept. The `modern-web` CLI entry checks its destination the same way before
  running the vendor CLI.
- **Setup keys** (search-skills) — asks for Exa, Tavily, Grok, and MinerU values
  with password inputs (empty skips/keeps existing). It writes
  `~/.openclaw/credentials/search.json` and
  `~/.config/opencode/skills/mineru-extract/.env` with mode `600`, and never
  prints values. The card shows which keys are configured (names only).
- **Remove** — runs `scripts/install_skills.py remove --ids <id>`; only skill
  directories listed in the lock for that catalog entry are removed. User-added
  skills are untouched. For `modern-web` the `~/.mwgrc` opt-out is left in place.

Cards show the pinned commit (the reference commit of the repository catalog),
license, installed skill count, the installed and available commits in short
form when an Update is available, `Auto-invoke: off` when set, and catalog notes
(audit/telemetry warnings for external entries).
Plugins also install and remove agent definitions; see [Plugins](PLUGINS.md).
For `mechanus`, **Setup models** picks a model for each of the four agents from
`opencode models`, with the current/default model preselected.

## Import a skill

**Import skill…** at the top of the Skills tab adds skills from a source you
choose:

| Source | Example |
|---|---|
| GitHub repository | `owner/repo` |
| GitHub folder link | `https://github.com/owner/repo/tree/main/skills/my-skill` |
| Git URL (`https`, `ssh`, `file`) | `git@host:group/repo.git` |
| Local folder | `~/my-skills` |

1. The source is read without installing anything. If it holds several
   `SKILL.md`, choose the ones you want.
2. A dialog shows the commit, the files that would be copied, what is left out,
   and any warning. The full list is in Output → **open-coDEV Shop**.
3. **Import** installs exactly the content you saw; if the source changed in the
   meantime, the import stops.

The card then works like the others, with two more actions:

- **Install / Repair** — reinstalls the pinned commit. For a local folder the
  pin is a hash of its content: if the folder changed, use Update.
- **Update** — reads the branch or tag again, shows old and new commit and the
  changed files, and asks before replacing.
- **Remove** — deletes the installed files and keeps the card.
- **Forget** — also deletes the card. For an installed skill it is in the **Remove**
  dialog.

A skill with the name of a catalog skill, of an installed one, or of a folder
you made in `~/.config/opencode/skills` is refused, never overwritten. Catalog
installs are protected in the other direction too: a skill, pack, or CLI entry
never overwrites a folder it did not create (including a symlink); a pack skips
only the clashing skill and warns about it, and your imported skills are still
skipped when a catalog pack has a skill with the same name.

The same from the command line:

```bash
python3 scripts/install_skills.py import owner/repo              # choose, preview, confirm
python3 scripts/install_skills.py import owner/repo --select a,b
python3 scripts/install_skills.py import owner/repo --dry-run    # preview only
python3 scripts/install_skills.py update [--ids a,b]
```

`--yes` skips the question (needed without a terminal). `--json` prints the
preview and writes nothing. `--select` also takes a folder path, for a source
with two skills of the same name.

Imports are listed in `~/.config/opencode/skills.user.json`, outside the repo,
so `ocupdate` never conflicts with them. `--uninstall` keeps that list,
`--purge` deletes it. What is copied and what is not:
[Security policy](../SECURITY.md#imported-skills).

## Catalogs

```bash
python3 scripts/shop_catalog.py          # regenerate
python3 scripts/shop_catalog.py --check  # fail on drift
```

Do not edit `local-extension/open-codev-shop/catalog/*.json` by hand.

## Security

- CSP `default-src 'none'`; scripts use a nonce.
- No remote resources and no network calls from the webview.
- The webview gets the bundled catalogs, the imported skills and MCP servers, their
  status, and non-secret settings (for example commands, folders, browser, models,
  Proxmox host, user, and token name). It gets the names of secrets, never their
  values.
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
- `test_mcp_import.py`: MCP sources, refusals, secrets kept out of config and
  output, the environment a server gets, settings, removal
- `test_skill_import.py`: every source type, choice, clashes, symlinks, path
  traversal, limits, update, and removal, with local git repositories
- `test_shop_extension.js`: import, update, and removal through the real
  extension, the rendered cards, and self-update (header button, cancel,
  confirmation, progress, failure reasons and both streams, Retry, Show output,
  dirty tree, no check on open, real `update.py` flow with local git repos)
- `ocupdate`: dirty check ignores untracked files, tracked changes stop the
  update, a conflicting untracked file is kept, and `--check` lists commit titles
- `install.sh --mcp-only --dry-run`, `install_mcp.py list --json`,
  `secrets.py set --stdin`
- `node --check` for extension/webview JS, package JSON contributions, CSP and
  no-remote-resource checks

## Manual smoke test

After `./install.sh` and a full window reload:

1. open **open-coDEV** in the activity bar → **Shop**
   Press **Check for updates**: up to date gives a notice, new commits turn it into **Update**, that asks for
   confirmation (cancel, then confirm), and after updating close and reopen all
   windows; local changes ask to commit or stash; a failure shows the error line
   or exit code with **Retry** and **Show output**
2. **Languages**: check status; Create project (C and Python); Repair/Remove
3. **MCP**: Enable/Disable; Kubernetes should stay disabled with a kubeconfig
   reason; set a token through the password prompt; restart the chat server and
   check runtime status
   **Import MCP…** with a GitHub repository; Configure; Disable; Forget
4. **Skills**: Install/Remove a skill; confirm a user-added skill directory is
   untouched; external entries have no action buttons
   **Import skill…** with a repository that holds several skills; Update; Forget
5. confirm the webview makes no external requests and shows no secret values

Screenshots are not stored in the repo yet.
