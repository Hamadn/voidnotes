# Changelog

All notable changes to voidnotes are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-09

First tagged release.

### Added

- File-native Markdown vault: notebooks, tags, statuses, templates, pinned
  notes, trash/restore, full-text search.
- Editor with edit/split/preview modes, themes, packages, and custom
  keybindings.
- Optional Git-backed note history (snapshots stage only notes and vault
  metadata).
- Vault backups with restore, rotated to the 10 most recent.
- Loopback-only local HTTP server and MCP server for local tooling; server
  password stored OS-encrypted where available and never exposed to the
  renderer.
- Local file logging and local-only crash reports (no automatic upload).
- Packaged Linux AppImage metadata (icon, desktop entry, category).

### Fixed

- Trashed notes no longer appear in IPC search results (HTTP/MCP already
  excluded them).
- Corrupt/unreadable notes are reported in the UI instead of silently
  disappearing, and a gray-matter cache-poisoning path that hid them on
  repeat scans is fixed.
- History snapshots no longer stage unrelated files (e.g. secrets) that may
  sit in the vault folder.
