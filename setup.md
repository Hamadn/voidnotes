# voidnotes — setup and development

A personal, file-native notes app: notebooks, tags, statuses, templates, a
command palette and a CodeMirror 6 markdown editor. Notes are plain markdown
files, so nvim, git and agents work on them without an export step.

Stack: Electron + React + TypeScript + Vite + CodeMirror 6.

## Prerequisites

- Node.js 22 or newer (the project targets Node's built-in TypeScript stripping
  for tests where possible)
- `pnpm` 12 (the lockfile is pnpm's)
- `git` — optional, but revision history requires it
- A display for the Electron UI; on a headless Linux host use `xvfb-run`

No account, service or cloud credentials are needed.

## Install and run

```sh
pnpm install --frozen-lockfile
pnpm dev        # electron-vite dev server with hot reload
pnpm build      # output in out/
pnpm start      # run the built app
```

On a headless Linux machine:

```sh
xvfb-run -a pnpm dev
```

## Checks

```sh
pnpm typecheck  # both node and web TypeScript projects
pnpm lint       # ESLint
pnpm test:unit  # data-layer suites, no Electron needed
pnpm test       # unit suites, build, then all E2E suites
pnpm test:e2e   # E2E only (builds first)
```

Use `node tests/run.mjs --filter=<name>` to run one suite, and `--keep` to keep
`tests/tmp/` for inspection. `TZ=UTC` is forced so date-derived metadata is
deterministic. E2E suites launch one isolated Electron process each, with a
throwaway vault and userData directory — your own notes are never touched.
See `tests/README.md` for details.

## Your vault

On first run choose any folder as the vault. It can already contain markdown
files; the app indexes them and leaves them where they are.

| Data | Location |
| --- | --- |
| Notes | `.md` files anywhere in the vault |
| Notebook | the containing folder (nested folders allowed) |
| Frontmatter | `title`, `tags`, `status`, `created`, `updated`, `pinned` |
| Trash | `.trash/` inside the vault |
| Templates | `.vault/templates/*.md` |
| Tag colors / notebook icons | `.vault/tags.json`, `.vault/notebooks.json` |
| Search index | in memory, rebuilt at startup, kept fresh by the watcher |
| Revision history | the vault's own git repository |

Application settings (window geometry, appearance, view mode, keymap path and
optional local-server credentials) live in Electron's `userData` directory:

- Linux: `~/.config/voidnotes/`
- macOS: `~/Library/Application Support/voidnotes/`
- Windows: `%APPDATA%\voidnotes\`

The exact directory is always shown in Preferences → Open config folder.

## Optional: local HTTP server and MCP

The app can expose a loopback-only HTTP API so the bundled MCP server can edit
the open vault. Enable it in Preferences → Local server, set a username and
password, then point `voidnotes-mcp` at the displayed base URL:

```sh
pnpm mcp
```

The server refuses to leave `127.0.0.1` / `::1`, and credentials are stored
with `0600` permissions. You do not need it for normal use or for the test
suite.

## Project layout

| Path | Contents |
| --- | --- |
| `src/main/` | Electron main process: vault, IPC, settings, packages, export, history |
| `src/renderer/` | React UI and editors |
| `src/preload/` | The explicit, guarded bridge exposed to the renderer |
| `src/shared/` | Types, schemas, keymap, markdown rendering, URL and token helpers |
| `tests/unit/` | Data-layer and pure-helper regression suites |
| `tests/e2e/` | CDP-driven Electron UI suites |
| `mcp/` | Model Context Protocol server using the local HTTP API |

## Contributing conventions

- One focused change per commit, conventional-commit messages
  (`fix(security): …`, `refactor(renderer): …`).
- Regression test for every behavioral fix.
- `pnpm typecheck`, `pnpm lint` and `pnpm test` must pass before committing.
- Tabs for indentation; the repo has a Prettier config.
- Never ship copied product copy or templates from other apps; structure is
  a reference, wording is our own.

## Troubleshooting

- **Nothing appears when starting the built app:** run `pnpm build` first;
  E2E suites require `out/main/index.js`.
- **Tests hang or time out:** check that no stale Electron process from a
  previous suite is holding a debug port, then rerun with a clean
  `tests/tmp/`.
- **History commands are unavailable:** install `git`, or skip history suites.
- **External edits do not show up:** the watcher ignores dot-directories, so
  files under `.trash/`, `.git/` or `.vault/` are not notebooks.
