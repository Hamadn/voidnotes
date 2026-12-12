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
| Frontmatter | `id`, `title`, `tags`, `status`, `created`, `updated`, `pinned` |
| Trash | `.trash/` inside the vault |
| Templates | `.vault/templates/*.md` |
| Tag colors / notebook icons | `.vault/tags.json`, `.vault/notebooks.json` |
| Search index | in memory, rebuilt at startup, kept fresh by the watcher |
| Revision history | the vault's own git repository |

Every note carries a stable `id` in frontmatter (`note:<uuid>` for new notes).
Files written before this field existed report a deterministic `path:<hash>`
id and get it persisted on their next write; copies and template instances get
their own id. `id` is immutable through the UI, IPC and HTTP APIs. Note
metadata and single-note reads also expose an `etag` — a SHA-256 of the raw
file — which the local HTTP API returns as `ETag` and accepts as `If-Match`
(`412` on a stale write). The MCP `read_note`, `update_note` and `patch_note`
tools pass it through, so agents get optimistic concurrency without a database.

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

Besides notes, the HTTP API exposes notebooks (`GET/POST /notebooks`,
`PATCH/DELETE /notebooks/<path>`), tags (`GET/POST /tags`,
`GET/PATCH/DELETE /tags/<name>`), the trash (`GET/DELETE /trash`,
`POST/DELETE /trash/<path>`), note actions (`POST /note-actions/<path>` with
`rename`, `move` or `duplicate`), and batches (`POST /notes/batch` with
`trash`, `pin`, `unpin`, `move`, `status`, `tag` or `untag`). Deleting a
notebook trashes its notes; deleting a tag removes it from every note. The MCP
server wraps these as `voidnotes_create_notebook`, `voidnotes_rename_notebook`,
`voidnotes_delete_notebook`, `voidnotes_create_tag`, `voidnotes_rename_tag`,
`voidnotes_delete_tag`, `voidnotes_list_trash`, `voidnotes_restore_note`,
`voidnotes_delete_trashed_note`, `voidnotes_rename_note`, `voidnotes_move_note`,
`voidnotes_duplicate_note` and `voidnotes_batch_notes`.

Queries accept `keyword`, `notebook`, `tag`, `status`, `includeChildren`,
`pinnedFirst`, `sort` (`updatedAt`, `createdAt`, `title`, `tagCount`),
`descending`, `skip` and `limit`. `GET /notes` stays a plain array and returns
`X-Total-Rows` / `X-Cursor` headers; `GET /notes/query` returns
`{ query, totalRows, cursor, rows }` and `GET /notes/count` returns `{ count }`.
`GET /_changes?since=<seq>` exposes a session-scoped, seq-ordered change feed
with optional `include_docs` — its checkpoint resets when a vault is reopened.
The MCP equivalents are `voidnotes_query_notes`, `voidnotes_count_notes` and
`voidnotes_changes`.

`GET /notes/<path>?from=N&to=M` returns only that line range (the ETag still
covers the whole file). `POST /note-actions/<path>` with `action: "patch"` and
an `edits` array applies exact-string replacements on the server in one
serialized write, with literal `$&`/`$1` handling and optional `If-Match`.
MCP's `read_note` and `patch_note` now use these endpoints instead of
downloading a whole note to slice or edit it locally.

The default port is **19841** (19840 is Inkdrop's default). Every route is
available both unprefixed and under `/v1`, and responses carry
`X-API-Version: v1`; the MCP server defaults to `http://127.0.0.1:19841/v1`.
The local-server password is encrypted with Electron's OS-backed `safeStorage`
before being written to `settings.json` — if no OS key is available, the app
logs a warning and falls back to a plaintext file with `0600` permissions.

## Optional: Sentry releases

Error reporting itself is opt-in per user (Preferences → Advanced; see the
README privacy section). This is about *your* builds reporting to the
`hamad-vg/voidnotes` Sentry project so AI-made bugs show up there:

- **Dev:** enable “Send error reports to Sentry” in Preferences → Advanced
  (restart required). Events land with `environment: development`.
- **Release builds:** set `SENTRY_DSN` in the environment *before*
  `pnpm build` so it is baked into the bundle, verify with
  `grep -q "${SENTRY_DSN##*/}" out/main/index.js`, then run
  `pnpm sentry:release` (creates the `voidnotes@<version>-<short-sha>`
  release, associates the last 50 commits, uploads sourcemaps, finalizes)
  **before** `pnpm dist` so the injected debug IDs ship. Needs the Sentry
  CLI (`sentry auth login` or `SENTRY_AUTH_TOKEN`).
- **CI:** the `dist-linux` job packages AppImages only on `v*` release tags
  or manual dispatch. On release tags it fails if `SENTRY_DSN` is missing,
  and when the `SENTRY_DSN`/`SENTRY_AUTH_TOKEN` secrets are set it bakes in
  the DSN and runs the release steps above. Manual dispatch without secrets
  still packages, just with no baked DSN and no release steps.
- **Check it worked:** trigger an error in dev, then
  `sentry issue list hamad-vg/voidnotes --query "firstSeen:-1h"`.

### Publishing a GitHub Release

CI packages on `v*` tags only and uploads a workflow artifact — it does not
create the GitHub Release. The manual tail:

1. Bump `version` in `package.json`, curate the `CHANGELOG.md` section for
   the release, and add compare links at the bottom of `CHANGELOG.md`
   (`[Unreleased]: …/compare/vX.Y.Z...HEAD`, `[X.Y.Z]: …/releases/tag/vX.Y.Z`).
2. Regenerate third-party notices and commit if changed:
   `pnpm notices`.
3. Make sure the `SENTRY_DSN` and `SENTRY_AUTH_TOKEN` repo secrets are set
   (the tag build refuses to run blind without a DSN), then tag and push:
   `git tag vX.Y.Z && git push origin vX.Y.Z`.
4. When the `dist-linux` job finishes, download its AppImage artifact,
   compute `sha256sum voidnotes-*.AppImage > SHA256SUMS`.
5. Create a draft GitHub Release at the tag, attach the AppImage,
   `SHA256SUMS`, and `THIRD-PARTY-NOTICES.md`, paste the curated changelog
   section as the release notes, then publish.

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
