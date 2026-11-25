# voidnotes — a personal, file-native notes app

My own note-taking app in the shape of Inkdrop: notebooks, tags, statuses,
templates, a command palette, and a CodeMirror 6 markdown editor — but storing
**plain markdown files** so agents, nvim, and git work on them natively.

Stack: Electron + React + TypeScript + Vite + CodeMirror 6.

Reference material: `~/Inkdrop Internals/` (see its README — MIT theme
structure, command registry shape, menu and keymap formats) and
`~/Inkdrop Templates/` (template structure only). Mirror Inkdrop's *behavior*,
never its text: its UI copy, prompts, templates and demo notes are reference
only. Its themes are MIT; use their structure, write our own values.

## Ground rules

- Plain markdown files on disk. Frontmatter carries `tags`, `status`,
  `template`, `pinned`. No database; the file tree is the source of truth.
- The app is a *view and editor* over those files — nvim must be able to edit
  the same files without the app complaining.
- Steps are implemented one at a time, verified, then committed with git-cz.
- Original wording everywhere (UI copy, templates, prompts). Inkdrop's text is
  reference, never shipped.
- Anything Inkdrop keeps in its database gets a file or a setting here.
  Nothing stateful lives only in memory, except the search index.

### Storage map

| What | Where |
| --- | --- |
| Note | a `.md` file anywhere in the vault |
| Notebook | the folder the note sits in (nested = subfolders) |
| Status | `status:` in frontmatter |
| Tags | `tags:` in frontmatter |
| Pinned | `pinned: true` in frontmatter |
| Notebook icon | `.vault/notebooks.json` — `{ "<path>": "<icon>" }` |
| Tag color | `.vault/tags.json` — `{ "<tag>": "<color>" }` |
| Trash | `.trash/` inside the vault |
| Templates | `.vault/templates/*.md` |
| Sort, view mode, appearance, editor prefs, window geometry | `~/.config/voidnotes/settings.json` |
| Search index | in memory, rebuilt at startup, kept current by the watcher |
| Revision history | git — the vault is a repo if you want history |

## 1. Skeleton

- [x] Electron + Vite + React + TS scaffold; one window opens with HMR
- [x] `npm run dev` / `npm run build` / `npm run start` work
- [x] Strict TypeScript, ESLint, prettier; tabs for indentation
- [ ] The window remembers its size and position

## 2. Data layer

- [x] Vault = a root directory chosen on first run (remembered in settings)
- [x] Notebooks are folders; notes are `.md` files anywhere in the vault
- [x] Note frontmatter: `title` (falls back to first `#` heading / filename),
      `tags`, `status`, `created`, `updated`
- [x] File watcher picks up external edits (nvim!) and reloads affected notes
- [x] Trash = moving to `.trash/` inside the vault
- [ ] Statuses: `none`, `active`, `on-hold`, `completed`, `dropped` — one per
      note, editable in the app
- [ ] `pinned: true` in frontmatter; pinned notes sort above the rest
- [ ] `.vault/tags.json` holds tag colors — 14 named colors (default, red,
      orange, yellow, olive, green, teal, blue, violet, purple, pink, brown,
      grey, black); unknown tags fall back to `default`
- [ ] `.vault/notebooks.json` holds notebook icons; unknown folders get a
      plain folder icon
- [ ] Empty trash, and restore a single note back out of `.trash/`
- [ ] Note operations: rename, move to another notebook, duplicate
- [ ] Full-text index over title + body, rebuilt at startup and kept current
      by the watcher; powers global search
- [ ] The settings file holds vault path, window geometry, appearance, view
      mode, sort order and editor preferences — never note content

## 3. Editor

- [x] CodeMirror 6 with GFM: tables, task lists, strikethrough
- [x] Fenced code blocks with attributes (`filename=`, `line=`, `title=`)
- [x] Save on type (debounced) — no separate save action
- [x] Wikilink-free: note links are plain markdown links
- [ ] Editable title bar above the editor — writes `title:` in frontmatter and
      leaves the body untouched
- [ ] Meta line: the note's notebook path (click to move the note) and its tags
- [ ] Tags bar: chips with a remove affordance, plus an input with a dropdown
      of existing tags; writes `tags:` in frontmatter
- [ ] Status picker in the editor header; the five statuses also get keyboard
      shortcuts
- [ ] Formatting toolbar: bold, italic, strikethrough, inline code, link,
      H1–H4, bulleted / numbered / task list, quote, horizontal rule, code
      block, an alert submenu (5 kinds) and table
- [ ] Markup continuation: Enter keeps lists, quotes and task items going;
      Tab / Shift-Tab indent and outdent list items
- [ ] Pasting a URL over a selection turns it into `[text](url)`
- [ ] Find and replace in the editor: next / prev, replace, replace all, with
      regex and case-sensitive toggles
- [ ] Editor preferences, read from the settings file: line numbers, line
      wrapping, readable line length, scroll past end, show invisibles,
      highlight active line, highlight trailing whitespace, tab size, indent
      unit, font family / size / weight, line height, cursor scroll margin,
      spellcheck, inline images, toolbar visibility
- [ ] Distraction-free mode hides the sidebar and note list (`mod-shift-d`)

## 4. Preview

- [x] Side-by-side preview toggle; scroll sync is a stretch goal
- [x] GFM alerts (`> [!NOTE]` etc.), checkboxes rendered clickable
- [x] Code blocks show the `filename`/`title` attributes as a header bar
- [ ] Three view modes instead of a boolean — edit only / side by side /
      preview only — persisted in settings, with floating toggles that appear
      when the mouse moves
- [ ] Find in the preview: its own bar, next / prev, no replace
- [ ] Images render; a resize handle writes the width back into the markdown
- [ ] Internal links open the target note in the app; external links go to the
      system browser
- [ ] Scroll sync (stretch goal, still last)

## 5. UI shell

- [x] Three panes: notebook tree | note list | editor+preview
- [x] Note list filters: by notebook, tag, status; active by default
- [x] Theme engine: `palette.json` tokens (colors, fonts, corner shape) with
      `default-dark`/`default-light` equivalents written from scratch (MIT
      structure as the guide); dark and light built in
- [ ] Sidebar sections: All notes · notebook tree (icons, expand / collapse,
      per-subtree counts) · Tags (colored dot + count) · Templates · Trash
- [ ] Sidebar keyboard navigation: arrows move, Enter opens, Tab jumps to the
      note list
- [ ] Note list header: context title with a note count, a sort menu (title /
      created / updated, each ascending and descending) and a search field
      that filters the current list
- [ ] Seven list contexts: all, notebook, status, tag, template, trash, pinned
- [ ] A pinned section above the rest, with its own header
- [ ] Note rows: title, one-line excerpt, tags, updated date, status icon and
      pin icon
- [ ] Multi-select (Shift / Cmd-click) with bulk actions: pin, move, trash
- [ ] Empty states for an empty vault, an empty notebook, an empty trash and
      no search results
- [ ] Appearance follows the OS by default; the Light / Dark toggle overrides
      it
- [ ] Theme tokens cover every surface we ship — window, sidebar, note list,
      editor, preview, buttons, inputs, dropdowns, menus, tooltips, chips,
      alerts, code blocks — one token per surface, not per element

## 6. Command layer

- [ ] Command registry: every action is an id'd command (`note:new`,
      `notebook:new`, …) in one registry
- [ ] Fuzzy command palette (`Ctrl+Shift+P`) + `keys.json` user keymap file
- [ ] Default keymap file written and loaded at startup
- [ ] Command ids are namespaced by area: `note:`, `notebook:`, `tag:`,
      `editor:`, `view:`, `app:`; each command carries a title, a category and
      an enabled-when check
- [ ] The palette shows the category and the bound keystroke, and ranks recent
      commands first
- [ ] Go-to pickers for notebooks and tags — the same fuzzy list, different
      sources
- [ ] `keys.json` is selector-scoped:
      `{ "body": { "mod-shift-p": "palette:toggle" }, ".note-list": { … } }`;
      `mod` means Cmd on macOS and Ctrl elsewhere
- [ ] `unset!` removes an inherited binding inside a narrower scope
- [ ] The keymap file is watched, so edits apply without a restart
- [ ] A read-only keybinding reference — a searchable keystroke → command
      list — reachable from the palette

## 7. Templates + plankeeper hook

- [ ] Note templates: `.vault/templates/*.md`, "New note from template" picker
- [ ] `> # !Instructions` blocks hidden in the editor and preview
- [ ] Button/command: convert a note into a plankeeper plan (moves/copies it
      into the project's `.plans/active/` via a directory picker)
- [ ] Template frontmatter is `_template: { title, description }` — metadata
      only, dropped when the template is applied (same convention plankeeper
      already uses)
- [ ] `> # !Example` blocks are hidden alongside `!Instructions`
- [ ] The picker is searchable and lists each template's title and description
- [ ] An empty note offers "Choose a template" in place of the editor
- [ ] Notes made from a template show a template icon in the title bar
- [ ] Conversion writes `<project>/.plans/active/YYYY-MM-DD-<slug>.md`, strips
      `_template`, and keeps the body verbatim

## 8. Settings

- [ ] A preferences window, reachable from the palette and the sidebar
- [ ] Appearance: theme (dark / light / follow system) and editor + preview
      font size
- [ ] Editing: the §3 editor preferences, each with a one-line description
- [ ] Markdown: unordered list bullet, line wrapping mode (wrap / prose only —
      code blocks and tables stay on one line each), readable line length
- [ ] Preview: font size, scroll past end
- [ ] Keybindings: the searchable keystroke → command list, with a reset
- [ ] Advanced: vault path, open the config folder, reset to defaults

## 9. Later (not in this spec's scope)

- Inline AI assistant / autocomplete (own prompt words; the technique to study
  is one editable region between markers, a caret marker, related notes as
  read-only context, and matching the surrounding GFM construct)
- Revision history via git (`git log -p -- <file>`) with a field-level diff
  view
- Table editing mode: cell navigation, column alignment, row / column moves
- Images: paste / insert, inline widgets in the editor, resize handles in the
  preview
- Hover previews for internal links
- Export (HTML, Markdown, PDF / print) and import from a markdown folder
- Multiple windows, note tabs
- Plugins and themes as installable packages
- A local HTTP server and an MCP server
- Sync (files make Syncthing / git the zero-effort default)
- Mobile, publish / export

## Reference index

Where to look when a step needs detail:

| Question | File |
| --- | --- |
| Which commands exist, and their ids | `~/Inkdrop Internals/commands/core-commands.txt` |
| Menu structure, context menus, command labels | `~/Inkdrop Internals/packages/*/menus/*.json` |
| Keymap format and scoping | `~/Inkdrop Internals/packages/export-print/keymaps/export-print.json`; the full default keymap lives in the app bundle (`renderer/assets/app-*.js`) |
| Theme token vocabulary | `~/Inkdrop Internals/themes/*/palette.json` |
| Template shape | `~/Inkdrop Templates/*.md` — structure only |
| AI prompt technique | `~/Inkdrop Internals/ai-prompts/*.md` — technique only |
| License boundaries | `~/Inkdrop Internals/README.md` |
