# Languages

Default packs: **C** and **Python**. **Rust**, **Go**, **Bash**, **Markdown**, and
**Java/Spring** are optional:

```bash
./install.sh --with-lang rust,go,bash,markdown
```

or Shop → **Languages** → **Install**. To remove a pack use **Remove** on its card:
`--without-lang` only skips it, it does not uninstall it.

## C

Extensions:

- `llvm-vs-code-extensions.vscode-clangd`
- `formulahendry.code-runner`
- `vadimcn.vscode-lldb`

Settings:

- clangd completion tuned for less noise
- Code Runner builds with `gcc -std=c17 -Wall -Wextra -g` into `build/`

Snippets: `main`, `mainargs`, `pr`/`printf`, `for`.

Project template (`languages/c/template/`):

```text
.vscode/compile_flags.txt
.vscode/tasks.json
.vscode/launch.json
.gitignore
main.c
```

Use:

```bash
cd ~/Projects   # any folder outside the open-coDEV clone
~/open-coDEV/scripts/new-project.sh --lang c myapp
cd myapp
```

or Shop → **Languages** → **Create project**, which asks for the folder. The same
holds for the other languages.

Open `main.c`:

- `F6` builds into `build/` and runs
- `F5` starts LLDB
- `Ctrl+Shift+B` builds only

## Python

Extensions:

- `charliermarsh.ruff` — lint/format
- `detachhead.basedpyright` — type checking/LSP
- `tamasfe.even-better-toml` — `pyproject.toml`

Deliberately **not** included:

- Pylance
- `ms-python.python`

The debugger is local:

- extension `local.opencode-python-debug`
- debugger type `open-codev-python`
- adapter `/path/to/project/.venv/bin/python -m debugpy.adapter`
- `debugpy` is a dev dependency of the project

### Create a project

```bash
./scripts/new-project.sh --lang python myapp
cd myapp
```

The generator uses the official `uv init` command (`src/<module>/` layout) with
`--author-from none`, so no personal name/email ends up in `pyproject.toml`.

It then adds:

- `src/<module>/__main__.py` → `uv run python -m <module>`
- a guard in `__init__.py` for the Run CodeLens
- a typed `tests/test_smoke.py`
- `.vscode/tasks.json` with sync/run/app/pytest/ruff/basedpyright
- `.vscode/launch.json` with file debug and module debug (`open-codev-python`)

Commands:

```bash
uv run myapp
uv run python -m myapp
uv run pytest
uv run ruff check .
uv run basedpyright .
```

Existing project without the debugger:

```bash
uv add --dev debugpy
uv sync
```

### Debug

`launch.json` contains:

- **Python: debug (uv)** — active file, `.venv/bin/python`, `preLaunchTask` runs
  `uv sync`
- **Python: debug module** — `python -m <module>`

If `.venv` is missing, `F5` runs `uv sync` first.

## Rust (optional)

Extensions:

- `rust-lang.rust-analyzer` — includes the `rust-analyzer` server
- `vadimcn.vscode-lldb` — debugger, shared with C
- `tamasfe.even-better-toml` — `Cargo.toml`, shared with Python

Tools: `cargo`, `rustfmt`. Settings: format on save, CodeLLDB as debug engine,
Code Runner uses `cargo run`. Snippets: `main`, `mainres`, `tests`, `struct`.

```bash
./scripts/new-project.sh --lang rust myapp
```

The generator runs `cargo init` and adds `.vscode/` tasks (build, run, test,
clippy) and the LLDB launch configuration. Dots in the name become hyphens in
the package name, because Cargo does not accept them.

## Go (optional)

Extension: `golang.go`. Tools: `go`, `gopls`, `dlv` (Delve).

Settings: format on save with gopls, survey prompts and tool update checks off.
Snippets: `main`, `errw` (wrap an error), `ttest` (table test); the extension
adds its own.

```bash
./scripts/new-project.sh --lang go myapp
```

The generator runs `go mod init myapp` and adds `main.go`, `.gitignore`, and
`.vscode/` with build (into `bin/`), run, test, vet, and the Delve launch
configuration.

## Bash (optional)

Extensions:

- `mads-hartmann.bash-ide-vscode` — completion, ShellCheck diagnostics, shfmt
  formatting
- `rogalmic.bash-debug` — debugger, includes `bashdb`

Tools: `bash`, `shellcheck`, `shfmt`. Without `shellcheck` there are no
diagnostics; without `shfmt` format on save does nothing.
Snippets: `main`, `need`, `opts`, `tmpdir`.

```bash
./scripts/new-project.sh --lang bash myapp
```

Creates `main.sh` (`set -euo pipefail`) and `.vscode/`. Tasks work on the open
file: run (`F6`), check (`Ctrl+Shift+B`: `bash -n` + ShellCheck), and trace
(`bash -x`). `F5` stops at the first line, then at your breakpoints.

## Markdown (optional)

Notes that work like in Obsidian. Obsidian itself is closed source and cannot run
inside the editor; the same notes folder can be open in both.

Extensions:

- `foam.foam-vscode` — `[[links]]` with completion, `[[note#section]]`, `![[embeds]]`,
  backlinks, tags, daily notes, graph; renaming a note updates its links
- `yzhang.markdown-all-in-one` — aligns tables, continues lists on `Enter`,
  `Ctrl+B` / `Ctrl+I`

| Do | How |
|---|---|
| Link a note | type `[[` and pick it; `Ctrl+Click` opens it, or creates it if missing |
| Backlinks, tags, orphans | *Connections*, *Tag Explorer*, *Orphans* at the bottom of the Explorer |
| Graph | `F1` → *Foam: Show Graph* |
| Daily note | `Alt+D` |
| Go to a note | `Ctrl+Alt+P` |
| Table | type `table`, then `Tab`; *Format Document* aligns it |
| Preview | `Ctrl+K`, then `V` (Mermaid diagrams and math included) |

Open the **notes folder** (your Obsidian vault works), not your whole home: Foam
indexes every note in the open folder. Hidden folders and build output are skipped.
Obsidian plugins, Canvas, and Bases do not exist here. No linter is included: it
rewrote `#tag` as a heading on save. No tools to install, no project template.

## Missing tools

The installer, the Shop card, and `new-project.sh` list the missing tools of the
Rust, Go, and Bash packs with the install command for your distro. Nothing is
installed with `sudo` on its own: `./install.sh --with-system-deps` shows the
commands and asks first.

| Distro | Rust | Go | Bash |
|---|---|---|---|
| Arch | `rust rust-src` | `go gopls delve` | `shellcheck shfmt` |
| Debian/Ubuntu | `build-essential` + [rustup](https://rustup.rs) | `golang-go gopls delve` | `shellcheck shfmt` |
| Fedora | `cargo rustfmt clippy rust-src` | `golang gopls delve` | `ShellCheck shfmt` |
| openSUSE | `gcc rustup`, then `rustup default stable && rustup component add rust-src` | `go gopls delve` | `ShellCheck shfmt` |
| Alpine | `cargo rustfmt rust-clippy rust-src` | `go gopls delve` | `shellcheck shfmt` |

Debian and Ubuntu use rustup because their Rust packages are too old for the
current rust-analyzer. After installing a toolchain, close and reopen the editor
so it sees the new `PATH`; on WSL, `wsl --shutdown` also restarts the editor server.

## Java (optional)

```bash
./install.sh --with-lang java
```

Installs Java/Spring extensions. No template is provided.

## Snippets

### C

Type `main` (or `cmain`) and press **Tab**:

```c
#include <stdio.h>

int main(void)
{

    return 0;
}
```

Others: `mainargs`, `pr`/`printf`, `for`.

### Python

- `main` / `pymain` → `def main()` + guard
- `ifmain` / `pyguard` → `if __name__ == "__main__":`
- `def`, `class`, `for`, `try`, `print`

Snippets live in `languages/<lang>/snippets/` and are copied to
`.../User/snippets/`.

## Daily workflow

| Task | C | Python |
|---|---|---|
| Run | `F6` | `F6` |
| Debug | `F5` (LLDB) | `F5` (debugpy in `.venv`) |
| Build / sync | `Ctrl+Shift+B` | `Ctrl+Shift+B` (`uv sync`) |
| Test | — | `uv run pytest` |
| Lint / types | — | `uv run ruff check .` / `uv run basedpyright .` |
| New project | `new-project.sh --lang c NAME` | `new-project.sh --lang python NAME` |

| Task | Rust | Go | Bash |
|---|---|---|---|
| Run | `F6` | `F6` | `F6` |
| Debug | `F5` (LLDB) | `F5` (Delve) | `F5` (bashdb) |
| Build / check | `Ctrl+Shift+B` | `Ctrl+Shift+B` | `Ctrl+Shift+B` (ShellCheck) |
| Test | `cargo test` | `go test ./...` | — |
| New project | `new-project.sh --lang rust NAME` | `new-project.sh --lang go NAME` | `new-project.sh --lang bash NAME` |

## Related

- [Install](INSTALL.md)
- [Architecture](ARCHITECTURE.md#python-debug-flow)
- [Troubleshooting](TROUBLESHOOTING.md)
