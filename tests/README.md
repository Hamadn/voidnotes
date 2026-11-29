# Tests

Committed regression suite for voidnotes. No browser-automation framework: the
E2E suites talk to the built app over Chrome DevTools Protocol using Node's
built-in `fetch`/`WebSocket`, and the data suites import compiled copies of the
TypeScript modules.

## Run

```sh
pnpm test              # everything: data suites, build, then UI suites
pnpm test:unit         # data suites only (no build, no Electron)
pnpm test:e2e          # UI suites only (builds first)
node tests/run.mjs --filter=palette
node tests/e2e/palette.mjs   # one suite, if the app is already built
```

`TZ=UTC` is forced in the runner so date-derived metadata is deterministic.

## Layout

| Path | What it does |
| --- | --- |
| `run.mjs` | Sequential runner, one exit code, `--filter`, `--keep` |
| `helpers/check.mjs` | `check(name, cond, detail)` + `summary()` |
| `helpers/bundle.mjs` | Compiles `src/**/*.ts` with esbuild so Node can import it |
| `helpers/cdp.mjs` | Renderer helpers: `js`, `press`, `type`, `setSelect`, `click`, `waitFor` |
| `helpers/app.mjs` | Starts Electron with a throwaway vault, userData and random debug port |
| `helpers/vault.mjs` | The fixed fixture vault shared by every UI suite |
| `unit/` | Data layer, pure helpers, keymap, history, images, inline images, export, tables, IPC parity |
| `e2e/` | One Electron process per suite, so state cannot leak |

Preview images are loaded through `images:read` as `data:` URLs rather than
`file:` URLs, so they work when the renderer is served over `http://` in dev
mode as well as from the packaged app's `voidnotes://` custom protocol.

The history suites need a `git` binary; `unit/history.mjs` skips itself when
git is missing. The history E2E suite initializes git inside its throwaway
vault, so it never touches a repository on your machine.

Scratch output goes to `tests/tmp/` (gitignored). It deliberately has no
dot-prefixed segment: `VaultStore` ignores dot-paths in its watcher, so a vault
under `.tmp` would silently stop emitting change events.

## The IPC guard

`unit/ipc-parity.mjs` reads `src/main/ipc.ts` and `src/preload/index.ts` and
checks that every `ipcRenderer.invoke` has an `ipcMain.handle`, every handler has
a caller, and render events have matching listeners. This catches the class of
regression where a preload method lost its main-process handler.

## Adding a suite

Data suite: create `tests/unit/<name>.mjs`, import `loadModule` for any TS
source, use `check`, call `summary()`.

UI suite: create `tests/e2e/<name>.mjs`:

```js
import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('my-suite')
const { vault, userData } = app
const { js, press, type } = app.cdp

check('renders', await js('!!document.querySelector(".shell")'))
await app.close()
summary()
```

`startApp` recreates the suite's vault and userData on every run, writes
`settings.json`, starts the built app (under `xvfb-run` when `DISPLAY` is unset),
waits for the renderer, and kills the process tree on exit or error. Pass
`{ keys: <keymap> }` to seed an old-style `keys.json`.

## Debugging

- `node tests/run.mjs --keep` leaves `tests/tmp/` intact for inspection.
- Set `DISPLAY=` to force the headless `xvfb-run` path.
- On failure, Electron's stdout/stderr is included in the thrown error.
- Suites are sequential by design; do not add a test framework that runs them
  in parallel against the same fixture layout without reworking `startApp`.
