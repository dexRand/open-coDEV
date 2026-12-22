# Contributing to open-coDEV

Thanks for taking the time to improve the setup.

## Before you start

- Keep the project **Linux-first**. Windows support is WSL-only.
- No telemetry, no analytics, no hidden network calls.
- Do not commit secrets, personal paths, emails, or machine-specific values.
- MCP support is intentionally staged; do not add MCPs to the default install.

## Development loop

```bash
git clone git@github.com:dexRand/open-coDEV.git
cd open-coDEV
make test
```

`make test` runs `scripts/test.sh`:

- `bash -n`, `zsh -n`, `fish -n` on the shell snippets
- `shellcheck` and `ruff` when installed
- Python syntax checks
- JSON / JSONC validation
- `./install.sh --list-langs` and `--list-skills`
- dry-run installs in a temporary `HOME`
- expected error on conflicting flags
- Shop catalogs in sync with the manifests

After changing `languages/`, `skills/catalog.json`, or `mcp/catalog.json`, run
`python3 scripts/shop_catalog.py` and commit the result.

To preview the installer without writing anything:

```bash
./install.sh --dry-run
```

## Adding a language pack

Create `languages/<id>/` with:

```text
languages/<id>/
  language.json
  settings.json
  snippets/<language-id>.json   # VS Code id, e.g. shellscript.json for Bash
  template/            # optional
```

Minimal `language.json`:

```json
{
  "id": "rust",
  "name": "Rust",
  "description": "rust-analyzer + CodeLLDB",
  "default": false,
  "extensions": ["rust-lang.rust-analyzer"],
  "settings": "settings.json",
  "snippets": ["snippets/rust.json"],
  "template": "template",
  "prerequisites": ["cargo"],
  "system": {
    "apt": { "packages": ["cargo"] },
    "pacman": { "packages": ["rust"] }
  }
}
```

`system` is optional: with it, the installer and the Shop report missing
prerequisites with the install command for the distro.

Test it with:

```bash
./install.sh --only-lang rust --dry-run
./install.sh --only-lang rust --skip-extensions --skip-skills
```

## Adding a skill

Edit `skills/catalog.json` and pin a commit:

```json
{
  "id": "my-skill",
  "name": "my-skill",
  "description": "What it does and when to use it.",
  "default": false,
  "kind": "skill",
  "repo": "owner/repo",
  "ref": "main",
  "commit": "<full sha>",
  "path": "skills/my-skill",
  "license": "MIT"
}
```

Rules:

- no hooks or auto-activation; skill + agents bundles use `"kind": "plugin"`
  (see [Plugins](docs/PLUGINS.md));
- no executable payloads (`scripts/`, `bin/`, `hooks/` are excluded; `scripts/` is
  copied only with `"allow_scripts": true`, after review);
- behavioral skills should set `"autoinvoke": false`;
- test with `./install.sh --only-skill my-skill --dry-run` and a real install in a
  temporary `HOME` with `--skip-extensions` (inside WSL also set
  `OPEN_CODEV_WSL=0`, or it writes to the Windows profile).

## Adding an MCP server

1. Add metadata to `mcp/catalog.json` (id, type, requirements, secrets, notes).
2. Add the id to `build_server` in `scripts/install_mcp.py`: a new branch, or the
   list of wrapper servers if it only runs `mcp/bin/<id>.sh`. Unknown ids fail.
   For a server only you need, use
   [Import an MCP server](docs/SHOP.md#import-an-mcp-server) instead.
3. Put secret-loading/prerequisite wrappers in `mcp/bin/`; keep them
   `set -euo pipefail` and source `~/.config/opencode/secrets.env`.
4. Test:
   - `./install.sh --list-mcp`
   - `./install.sh --with-mcp <id> --dry-run`
   - a real temp `HOME` install, including the `disabled: true` path when a
     prerequisite is missing
   - `./scripts/mcp-toggle.sh status` after applying it live.

Never write tokens into `opencode.jsonc`; use `secrets.env` and a wrapper.

## Dependency management

MCP dependencies live in user space and are managed explicitly:

- `scripts/install_deps.py` downloads Node LTS and kubectl stable with checksum
  verification, and Playwright browsers through a pinned `@playwright/mcp`.
- `scripts/deps.py` implements `status`, `check`, `update`, and `audit`.
- `~/.local/share/open-codev/deps.lock.json` records what is installed.
- Never add silent auto-updates; updates must be explicit (`ocdeps update`).
- Tests must not download dependencies or touch the network.

## Shell and Python style

- Bash: `set -euo pipefail`, quote expansions, prefer arrays over word splitting.
- Python: standard library only, 3.10+ syntax, no third-party dependencies.
- Keep comments useful; avoid restating the code.
- Every installer change must be idempotent and must keep backups.

## Commits

- One logical change per commit.
- Imperative subject line, for example `Add Rust language pack`.
- Mention user-visible changes in the body.

## License

By contributing, you agree that your changes are licensed under the MIT license
in [`LICENSE`](LICENSE).
