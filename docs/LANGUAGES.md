# Languages

Default packs: **C** and **Python**. **Java/Spring** is optional.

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
./scripts/new-project.sh --lang c myapp
cd myapp
```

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

## Related

- [Install](INSTALL.md)
- [Architecture](ARCHITECTURE.md#python-debug-flow)
- [Troubleshooting](TROUBLESHOOTING.md)
