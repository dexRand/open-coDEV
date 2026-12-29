# Release

open-coDEV is distributed as source only. There are no native packages, no
auto-publish workflow, and no binaries attached to releases.

## Versioning

Semantic Versioning: `MAJOR.MINOR.PATCH`. Before `1.0`, a minor release may
contain a feature set; patch releases contain fixes and documentation updates.

## Checklist

1. Confirm the work tree is clean and all issues planned for the release are
   closed or explicitly moved.
2. Move `[Unreleased]` entries in `CHANGELOG.md` under
   `[X.Y.Z] - YYYY-MM-DD`; leave a fresh empty `[Unreleased]` section.
3. Run the full checks:

   ```bash
   make test
   ```

4. Verify a temporary-home install:

   ```bash
   tmp="$(mktemp -d)"
   HOME="$tmp" OPEN_CODEV_WSL=0 ./install.sh --non-interactive --skip-extensions --skip-skills --skip-shell
   HOME="$tmp" ./install.sh --list-langs --list-skills --list-mcp
   rm -rf "$tmp"
   ```

5. Update the version in the Status section of `README.md` and `README.it.md`, in
   `docs/HANDOFF.md`, and in "Current release" below, then commit:

   ```bash
   git add CHANGELOG.md README.md README.it.md docs/HANDOFF.md docs/RELEASE.md
   git commit -m "Release vX.Y.Z"
   ```

6. Create and push an annotated tag. The lines that start with `- ` are what the Shop
   shows to who is on the stable channel: few, and about what changes for them.

   ```bash
   git tag -a vX.Y.Z -m "open-coDEV vX.Y.Z" -m "- First highlight
   - Second highlight"
   git push origin main --follow-tags
   ```

   Then move the stable channel to it. It must go forward, never force it:

   ```bash
   git push origin 'vX.Y.Z^{}:refs/heads/stable'
   ```

7. Create a GitHub release from the tag. Use the `[X.Y.Z]` changelog section as
   the body and link the relevant issues. Attach no binaries.

8. Verify a clean install from the tag:

   ```bash
   git clone --branch vX.Y.Z https://github.com/dexRand/open-coDEV.git /tmp/open-codev-release
   cd /tmp/open-codev-release
   ./install.sh --list-mcp
   make test
   ```

9. Leave the next `[Unreleased]` section ready for the following changes.

## Current release

- **v0.5.1** (2026-12-29) — the full OpenCode page in the chat works with OpenCode 2.6.3
  and later, 2.7 included; fixes to skill packs and to messages sent while the
  server stops.

## Previous releases

- **v0.5.0** (2026-12-29) — updates from the Shop with a notice, **stable** and
  **latest** channels, Rust, Go, Bash and Markdown packs, import of skills and MCP
  servers, much faster updates, and many fixes to chat, Shop and WSL.
- **v0.4.0** (2026-12-22) — WSL support on Windows (launcher, VSCodium for
  Windows with Open Remote - WSL, interop repair), per-server MCP switches in
  the chat, OpenCode 2 check and 2.6 compatibility, dark theme by default, and
  Shop, Node, and MCP status fixes.
- **v0.3.0** (2026-12-16) — Shop (catalogs, webview, Languages/MCP/Skills),
  MCP smoke tests, browser wrapper fix, `ocupdate`, `--with-system-deps`,
  backup retention, `ocdoctor`, uninstall, and WSL launcher generation.
