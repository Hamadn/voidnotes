# voidnotes — a personal, file-native notes app

My own note-taking app in the shape of Inkdrop: notebooks, tags, statuses,
templates, a command palette, and a CodeMirror 6 markdown editor — but storing
**plain markdown files** so agents, nvim, and git work on them natively.

Stack: Electron + React + TypeScript + Vite + CodeMirror 6.
Reference material: `~/Inkdrop Internals/` (MIT theme structure, command
registry shape) and `~/Inkdrop Templates/` (template structure only — write
original wording).

## Ground rules

- Plain markdown files on disk. Frontmatter carries `tags`, `status`,
  `template`. No database; the file tree is the source of truth.
- The app is a *view and editor* over those files — nvim must be able to edit
  the same files without the app complaining.
- Steps are implemented one at a time, verified, then committed with git-cz.
- Original wording everywhere (UI copy, templates, prompts). Inkdrop's text is
  reference, never shipped.

## 1. Skeleton

- [ ] Electron + Vite + React + TS scaffold; one window opens with HMR
- [ ] `npm run dev` / `npm run build` / `npm run start` work
- [ ] Strict TypeScript, ESLint, prettier; tabs for indentation

## 2. Data layer

- [x] Vault = a root directory chosen on first run (remembered in settings)
- [x] Notebooks are folders; notes are `.md` files anywhere in the vault
- [x] Note frontmatter: `title` (falls back to first `#` heading / filename),
      `tags`, `status` (none | active | on-hold | completed | dropped),
      `created`, `updated`
- [x] File watcher picks up external edits (nvim!) and reloads affected notes
- [x] Trash = moving to `.trash/` inside the vault

## 3. Editor

- [x] CodeMirror 6 with GFM: tables, task lists, strikethrough
- [x] Fenced code blocks with attributes (`filename=`, `line=`, `title=`)
- [x] Save on type (debounced) — no separate save action
- [x] Wikilink-free: note links are plain markdown links

## 4. Preview

- [ ] Side-by-side preview toggle; scroll sync is a stretch goal
- [ ] GFM alerts (`> [!NOTE]` etc.), checkboxes rendered clickable
- [ ] Code blocks show the `filename`/`title` attributes as a header bar

## 5. UI shell

- [ ] Three panes: notebook tree | note list | editor+preview
- [ ] Note list filters: by notebook, tag, status; active by default
- [ ] Theme engine: `palette.json` tokens (colors, fonts, corner shape) with
      `default-dark`/`default-light` equivalents written from scratch (MIT
      structure as the guide); dark and light built in

## 6. Command layer

- [ ] Command registry: every action is an id'd command (`notes:new`,
      `notebooks:new`, …) in one registry
- [ ] Fuzzy command palette (`Ctrl+Shift+P`) + `keys.json` user keymap file
- [ ] Default keymap file written and loaded at startup

## 7. Templates + plankeeper hook

- [ ] Note templates: `.vault/templates/*.md`, "New note from template" picker
- [ ] `> # !Instructions` blocks hidden in the editor and preview
- [ ] Button/command: convert a note into a plankeeper plan (moves/copies it
      into the project's `.plans/active/` via a directory picker)

## 8. Later (not in this spec's scope)

- Inline AI assistant/autocomplete (own prompt words, techniques from the
  reference extraction)
- Sync (files make Syncthing/git the zero-effort default)
- Mobile, plugins, publish/export
