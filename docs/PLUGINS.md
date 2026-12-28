# Plugins and bundles

open-coDEV can install **plugin bundles**: a pinned skill plus OpenCode agent
definitions from the same repository. This is separate from OpenCode's
`plugins` package API; the bundle is installed as skill files plus agents merged
into `~/.config/opencode/opencode.jsonc`.

## Mechanus

[MECHANUS](https://github.com/dexRand/mechanus) is the first available bundle.
It is a skill plus four agents:

- `MONOLITH-00` — primary orchestrator
- `ASU-001` — builder subagent
- `ARBITER` — reviewer subagent (editing denied)
- `RECON` — visual reconnaissance subagent (editing denied)

The bundle is pinned to commit `caa0742b...` and licensed **AGPL-3.0**.

After a `git pull` moves the pin in `skills/catalog.json`, the Shop card shows
**Update**: use **Shop → Skills → mechanus → Update** to install the new bundle
version.

### Install

From the Shop: **open-coDEV → Shop → Skills → mechanus → Install**.

Or with the installer:

```bash
./install.sh --with-skill mechanus
```

The install copies:

- `skills/mechanus/` to `~/.config/opencode/skills/mechanus/`
- the prompts of `agents/*.md` to `~/.config/opencode/agents/mechanus/`
- merges `MONOLITH-00`, `ASU-001`, `ARBITER`, and `RECON` into
  `~/.config/opencode/opencode.jsonc` (config backup created), with the model, limits,
  and permissions written at the top of each agent file
- sets `default_agent: "MONOLITH-00"` if no default agent was configured

### Enable and use

1. Reload all Code - OSS windows so the new skill and catalog are visible.
2. In the sidebar chat, set `opencodeChat.agent` to `MONOLITH-00` (or choose
   `MONOLITH-00` in the TUI/web agent picker). The chat setting currently
   defaults to `build`, which overrides `default_agent` for new sessions.
   `install.sh` and `ocupdate` set it back to `build`: choose it again after them.
3. Ask for the method, for example: *"work issue #42 with mechanus"*.
   The skill can also be invoked explicitly as `@mechanus` / `mechanus`.
4. All four agents default to `deepseek/deepseek-flash` (MONOLITH-00 with `#high`
   reasoning effort, ASU-001 and ARBITER with `#low`). In Shop → Skills → mechanus use
   **Setup models** to pick a model per agent from `opencode models`; the current
   model, including any effort suffix such as `#high` / `#low`, is preselected,
   and the plain models are still available to choose. Entries containing `free`
   are marked `free` (OpenCode free models such as
   `opencode/deepseek-v4.1-flash-free` and `opencode/nemotron-3.5-super-vl-free`
   are listed when available). Changes are written to
   `~/.config/opencode/opencode.jsonc` with a backup. You can also edit the
   `model` fields manually. A model chosen with Setup models (or edited
   manually) survives reinstalling, updating, or repairing the bundle; any agent
   you have not touched follows the bundle's shipped model.

### Remove

`./install.sh --uninstall` (and `--uninstall --purge`) also removes installed
plugin bundles: it deletes the agent files, removes the bundle agents from
`opencode.jsonc`, restores the previous agent entries and `default_agent`, and
leaves your own files in `~/.config/opencode/agents` untouched. If a plugin
cannot be removed, the uninstall prints a warning and keeps `skills.lock.json`
so the previous agents are not lost. `--uninstall --dry-run` lists each plugin
it would remove.

You can also remove Mechanus alone from Shop → Skills → mechanus → **Remove**, or:

```bash
python3 scripts/install_skills.py remove --ids mechanus \
  --dest ~/.config/opencode/skills \
  --lock ~/.config/opencode/skills.lock.json \
  --config ~/.config/opencode/opencode.jsonc \
  --agents ~/.config/opencode/agents
```

Removal deletes the installed skill and agent files and removes the bundle
agents/default agent from the OpenCode config, restoring previous agent entries
when they existed.
