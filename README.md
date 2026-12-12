# voidnotes

A personal, file-native notes app. Your notes are plain Markdown files in a
folder you choose — no account, no database, no lock-in. Any text editor (or
`git`) can read and edit the same vault.

## Download

Downloads are published on the [Releases page](https://github.com/Hamadn/voidnotes/releases)
as tagged releases become available (with SHA-256 checksums). Until the
first release is published, build from source — see Development below.

voidnotes is maintained by one person in spare time. Contributions are
welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Please report
vulnerabilities privately per the [Security Policy](SECURITY.md), never as
a public issue.

## Features

- **Markdown editing** with a split/edit/preview editor, live preview,
  templates, tags and status workflow in YAML frontmatter.
- **Full-text search** over titles and bodies, notebook tree, pinned notes,
  trash with restore.
- **Local history**: optional per-note revision history backed by a Git repo
  inside the vault (snapshots stage only notes and vault metadata).
- **Backups**: one-click vault snapshots (notes + `.vault/` metadata) kept
  privately, rotated to the 10 most recent, restorable from Preferences.
- **Local server & MCP**: an optional loopback-only HTTP API and an MCP
  server (`pnpm mcp`) so other local tools/agents can read and write notes.
  The server password is stored encrypted with the OS keychain when
  available, and is never shown in the app window.
- **Themes & packages**: importable palettes and packages, custom keybindings.
- **Privacy by default**: crash reports stay on your machine, logging goes to
  a local log file (Preferences → Advanced shows where), and the renderer is
  sandboxed with a strict CSP. Error reporting to Sentry is strictly opt-in
  (Preferences → Advanced, restart required; DSN from the `SENTRY_DSN`
  environment variable at launch or baked in at build time); when off,
  nothing leaves the machine.

## Requirements

- Node.js ≥ 22 and pnpm 12 for development.
- `git` (optional, only for the history feature).

## Development

```sh
pnpm install
pnpm dev          # run the app with hot reload
pnpm typecheck
pnpm lint
pnpm test:unit    # data/logic suites, no display needed
pnpm test:e2e     # built-app UI suites (headless)
pnpm test         # everything
pnpm build        # production bundle into out/
pnpm dist         # package installers into dist/ (via electron-builder)
```

## How your data is stored

- **Notes**: `.md` files in your vault, with YAML frontmatter (`title`,
  `tags`, `status`, `pinned`, note id, and similar).
- **Vault internals**: `.vault/` (templates, tag colours, notebook icons),
  `.trash/` (deleted notes, restorable).
- **App settings**: a private JSON file in Electron's `userData` directory,
  written `0600`; the local-server password is OS-encrypted when possible.
- **Backups & logs**: under `userData` (`backups/`, `logs/voidnotes.log`),
  also private. Nothing is uploaded automatically.

## License

MIT — see [LICENSE](LICENSE). Bundled third-party software is listed in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
