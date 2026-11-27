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
- [x] The window remembers its size and position

## 2. Data layer

- [x] Vault = a root directory chosen on first run (remembered in settings)
- [x] Notebooks are folders; notes are `.md` files anywhere in the vault
- [x] Note frontmatter: `title` (falls back to first `#` heading / filename),
      `tags`, `status`, `created`, `updated`
- [x] File watcher picks up external edits (nvim!) and reloads affected notes
- [x] Trash = moving to `.trash/` inside the vault
- [x] Statuses: `none`, `active`, `on-hold`, `completed`, `dropped` — one per
      note, editable in the app
- [x] `pinned: true` in frontmatter; pinned notes sort above the rest
- [x] `.vault/tags.json` holds tag colors — 14 named colors (default, red,
      orange, yellow, olive, green, teal, blue, violet, purple, pink, brown,
      grey, black); unknown tags fall back to `default`
- [x] `.vault/notebooks.json` holds notebook icons; unknown folders get a
      plain folder icon
- [x] Empty trash, and restore a single note back out of `.trash/`
- [x] Note operations: rename, move to another notebook, duplicate
- [x] Full-text index over title + body, rebuilt at startup and kept current
      by the watcher; powers global search
- [x] The settings file holds vault path, window geometry, appearance, view
      mode, sort order and editor preferences — never note content

## 3. Editor

- [x] CodeMirror 6 with GFM: tables, task lists, strikethrough
- [x] Fenced code blocks with attributes (`filename=`, `line=`, `title=`)
- [x] Save on type (debounced) — no separate save action
- [x] Wikilink-free: note links are plain markdown links
- [x] Editable title bar above the editor — writes `title:` in frontmatter and
      leaves the body untouched
- [x] Meta line: the note's notebook path (click to move the note) and its tags
- [x] Tags bar: chips with a remove affordance, plus an input with a dropdown
      of existing tags; writes `tags:` in frontmatter
- [x] Status picker in the editor header; the five statuses also get keyboard
      shortcuts
- [x] Formatting toolbar: bold, italic, strikethrough, inline code, link,
      H1–H4, bulleted / numbered / task list, quote, horizontal rule, code
      block, an alert submenu (5 kinds) and table
- [x] Markup continuation: Enter keeps lists, quotes and task items going;
      Tab / Shift-Tab indent and outdent list items
- [x] Pasting a URL over a selection turns it into `[text](url)`
- [x] Find and replace in the editor: next / prev, replace, replace all, with
      regex and case-sensitive toggles
- [x] Editor preferences, read from the settings file: line numbers, line
      wrapping, readable line length, scroll past end, show invisibles,
      highlight active line, highlight trailing whitespace, tab size, indent
      unit, font family / size / weight, line height, cursor scroll margin,
      spellcheck, inline images, toolbar visibility
- [x] Distraction-free mode hides the sidebar and note list (`mod-shift-d`)

## 4. Preview

- [x] Side-by-side preview toggle; scroll sync is a stretch goal
- [x] GFM alerts (`> [!NOTE]` etc.), checkboxes rendered clickable
- [x] Code blocks show the `filename`/`title` attributes as a header bar
- [x] Three view modes instead of a boolean — edit only / side by side /
      preview only — persisted in settings, with floating toggles that appear
      when the mouse moves
- [x] Find in the preview: its own bar, next / prev, no replace
- [x] Images render; a resize handle writes the width back into the markdown
- [x] Internal links open the target note in the app; external links go to the
      system browser
- [x] Scroll sync (stretch goal, still last)

## 5. UI shell

- [x] Three panes: notebook tree | note list | editor+preview
- [x] Note list filters: by notebook, tag, status; active by default
- [x] Theme engine: `palette.json` tokens (colors, fonts, corner shape) with
      `default-dark`/`default-light` equivalents written from scratch (MIT
      structure as the guide); dark and light built in
- [x] Sidebar sections: All notes · notebook tree (icons, expand / collapse,
      per-subtree counts) · Tags (colored dot + count) · Templates · Trash
- [x] Sidebar keyboard navigation: arrows move, Enter opens, Tab jumps to the
      note list
- [x] Note list header: context title with a note count, a sort menu (title /
      created / updated, each ascending and descending) and a search field
      that filters the current list
- [x] Seven list contexts: all, notebook, status, tag, template, trash, pinned
- [x] A pinned section above the rest, with its own header
- [x] Note rows: title, one-line excerpt, tags, updated date, status icon and
      pin icon
- [x] Multi-select (Shift / Cmd-click) with bulk actions: pin, move, trash
- [x] Empty states for an empty vault, an empty notebook, an empty trash and
      no search results
- [x] Appearance follows the OS by default; the Light / Dark toggle overrides
      it
- [x] Theme tokens cover every surface we ship — window, sidebar, note list,
      editor, preview, buttons, inputs, dropdowns, menus, tooltips, chips,
      alerts, code blocks — one token per surface, not per element

## 6. Command layer

- [x] Command registry: every action is an id'd command (`note:new`,
      `notebook:new`, …) in one registry
- [x] Fuzzy command palette (`Ctrl+Shift+P`) + `keys.json` user keymap file
- [x] Default keymap file written and loaded at startup
- [x] Command ids are namespaced by area: `note:`, `notebook:`, `tag:`,
      `editor:`, `view:`, `app:`; each command carries a title, a category and
      an enabled-when check
- [x] The palette shows the category and the bound keystroke, and ranks recent
      commands first
- [x] Go-to pickers for notebooks and tags — the same fuzzy list, different
      sources
- [x] `keys.json` is selector-scoped:
      `{ "body": { "mod-shift-p": "palette:toggle" }, ".note-list": { … } }`;
      `mod` means Cmd on macOS and Ctrl elsewhere
- [x] `unset!` removes an inherited binding inside a narrower scope
- [x] The keymap file is watched, so edits apply without a restart
- [x] A read-only keybinding reference — a searchable keystroke → command
      list — reachable from the palette

## 7. Templates + plankeeper hook

- [x] Note templates: `.vault/templates/*.md`, "New note from template" picker
- [x] `> # !Instructions` blocks hidden in the editor and preview
- [x] Button/command: convert a note into a plankeeper plan (moves/copies it
      into the project's `.plans/active/` via a directory picker)
- [x] Template frontmatter is `_template: { title, description }` — metadata
      only, dropped when the template is applied (same convention plankeeper
      already uses)
- [x] `> # !Example` blocks are hidden alongside `!Instructions`
- [x] The picker is searchable and lists each template's title and description
- [x] An empty note offers "Choose a template" in place of the editor
- [x] Notes made from a template show a template icon in the title bar
- [x] Conversion writes `<project>/.plans/active/YYYY-MM-DD-<slug>.md`, strips
      `_template`, and keeps the body verbatim

## 8. Settings

- [x] A preferences window, reachable from the palette and the sidebar
- [x] Appearance: theme (dark / light / follow system) and editor + preview
      font size
- [x] Editing: the §3 editor preferences, each with a one-line description
- [x] Markdown: unordered list bullet, line wrapping mode (wrap / prose only —
      code blocks and tables stay on one line each), readable line length
- [x] Preview: font size, scroll past end
- [x] Keybindings: the searchable keystroke → command list, with a reset
- [x] Advanced: vault path, open the config folder, reset to defaults

## 9. Later (not in this spec's scope)

- Inline AI assistant / autocomplete (own prompt words; the technique to study
  is one editable region between markers, a caret marker, related notes as
  read-only context, and matching the surrounding GFM construct)
- Plugins and themes as installable packages
- A local HTTP server and an MCP server
- Sync (files make Syncthing / git the zero-effort default)
- Mobile, publish / export

## 10. Revision history

- [x] History lives in the vault's own git repo — no separate snapshot store;
      `.git` stays out of the watcher, search index and note list
- [x] Revisions panel for the selected note: short hash, date, author and
      subject, newest first
- [x] Diff view for a selected commit, with added / removed lines marked
- [x] Open a past version read-only
- [x] Restore a past version into the current file; warn when the working tree
      has uncommitted changes, then refresh editor, list and search
- [x] Snapshot now: commit all vault changes with a generated message;
      disabled when the tree is clean
- [x] Initialize history: `git init` plus a first snapshot when the vault is
      not a repo
- [x] Explicit empty / error states: git missing, not a repo, no commits for
      this note, note not yet tracked
- [x] Commands: History: Show revisions, Snapshot now, Initialize history;
      `mod-shift-h` opens revisions
- [x] Tests: HistoryStore unit suite against a temp repo, one E2E flow, IPC
      parity for the new channels

## 11. Images: paste and insert

- [x] Paste an image from the clipboard into the editor: save the bytes inside
      the vault and insert a relative markdown image link at the caret
- [x] Drag and drop image files into the editor at the drop position
- [x] Insert image button in the toolbar and an `image:insert` command backed
      by an image file picker
- [x] Images live in `assets/` at the vault root under content-hash filenames;
      identical bytes reuse the file already there
- [x] Relative links in pasted markdown resolve in the preview, including
      notes in nested notebooks
- [x] Preview resize writes the width into the markdown without changing the
      link
- [x] Non-image clipboard content keeps the existing URL-over-selection
      behavior
- [x] Images are never written outside the vault; unsupported image types are
      rejected with a clear error
- [x] Tests: unit suite for hash naming, dedupe and relative links, one E2E
      paste / insert flow, IPC parity for the new channels

## 12. Link hover previews

- [x] Hovering an internal markdown link in the preview shows a card with the
      target note's title, notebook, tags and excerpt
- [x] The card appears after a short delay and stays open while the pointer
      moves onto it
- [x] Scrolling, moving away or pressing Escape closes the card
- [x] Keyboard focus on a link shows the same card
- [x] External links, missing notes and links in trash / templates do not
      show a card
- [x] The card has a read-only Open note button that opens the target in the
      app
- [x] The card stays inside the viewport at narrow widths
- [x] Tests: an E2E hover / focus / dismiss flow and no new IPC surface

## 13. Inline image widgets

- [x] When the `inlineImages` preference is on, the editor renders images
      inline instead of showing their raw `![alt](src)` markdown
- [x] The widget uses the width stored by preview resize
- [x] Turning the preference off restores the raw markdown immediately
- [x] Images use the same vault-safe loader as the preview, not `file:` URLs
- [x] Editing around a widget keeps the markdown source intact and saving
      still works
- [x] Tests: a unit suite for image-range scanning, one E2E toggle flow, IPC
      parity unchanged

## 14. Export and import

- [x] Palette commands to export the current note as Markdown, HTML and PDF,
      each with a save dialog
- [x] Exported HTML is self-contained: rendered note, preview styling and
      images embedded as data URLs
- [x] PDF export uses Electron's `printToPDF`, without a print dialog
- [x] Export all notes as plain markdown to a chosen folder, preserving
      notebook folders and skipping trash, templates and metadata
- [x] Import copies `.md` files from a chosen folder into the vault with
      collision-safe names and never overwrites existing notes
- [x] Imported notes appear in the list and search index after a refresh
- [x] Cancelled dialogs and empty folders are no-ops with no partial writes
- [x] Tests: unit suite for HTML rendering and path helpers, E2E command
      availability, IPC parity for the new channels

## 15. Table editing mode

- [x] Table editing follows Inkdrop's structure: a cell/row/table model with
      raw text and padding, a line-based `TextEditor` adapter, a command engine
      and a CodeMirror view plugin that owns the `.table-editor-active` scope
- [x] Formatting is alignment-aware (left / right / center), respects display
      width for wide characters, preserves escaped pipes, backtick spans and
      row margins, and inserts a missing separator row
- [x] `table-editor:*` commands (Tab, Enter, mod+arrows, palette) format the
      table as part of each operation; plain typing leaves it alone, as in
      Inkdrop
- [x] The toolbar's Table action inserts a table with aligned columns
- [x] Unit tests cover parsing, display width, formatting, the line diff and
      every command against an in-memory editor
- [x] E2E uses real clicks, typing, keystrokes and palette commands to check
      the scope class, cell navigation, row creation, alignment and escape

## 16. Multiple windows

- [x] New window, new note in a separate window and open note in a separate
      window commands, following Inkdrop's simple-window model
- [x] Window options (note path, new-note flag, simple flag, view mode and
      slot) are passed to the renderer as a startup argument
- [x] Each window keeps its own back/forward note history (alt+arrows) and can
      close the current note
- [x] Secondary windows remember their bounds in settings; the main window
      keeps its existing geometry behaviour
- [x] E2E opens real secondary windows over CDP and checks the note, simple
      mode, remembered bounds, navigation and close-note state; IPC parity
      unchanged

## 17. Local HTTP server and MCP server

- [x] A local HTTP server owned by the main process, off by default, with
      Preferences → Local Server settings for enabled, port, bind address and
      Basic auth credentials; only loopback clients are accepted
- [x] The API reads and writes the open vault as files: a root status response,
      note listing with search / limit / skip / sort, note read, create, update
      and trash, and notebook and tag listings
- [x] Server lifecycle follows settings changes without an app restart; failed
      binds and bad settings surface as an error, and access lines go to the
      app log
- [x] A separate stdio MCP server connects to the HTTP API with credentials
      from environment variables, with original tools for listing, reading,
      searching, creating, updating and patching notes, plus notebooks and
      tags; listings carry short excerpts and reads carry full bodies
- [x] Unit tests cover routing, auth, path safety and the tool surface; E2E
      starts the server against a temp vault over HTTP and drives the MCP
      process over stdio; IPC parity unchanged

## 18. Installable themes and plugins

- [x] Packages are folders under the app data directory, each with a small
      `manifest.json` declaring id, name, version and kind; no package code is
      executed — every contribution is data
- [x] A theme package contributes a `palette.json` merged over the built-in
      dark or light palette; Preferences → Appearance can select an installed
      theme and it replaces the current palette immediately
- [x] A plugin package contributes optional CSS, keymap bindings and command
      aliases that run existing voidnotes commands; the user's own keymap
      always wins
- [x] Preferences → Packages lists installed packages with enable / disable and
      uninstall, and installs one by copying a chosen folder into the app data
      directory after validating its manifest and paths
- [x] Package changes are broadcast to every window and applied without an app
      restart; invalid or conflicting packages are skipped and reported
- [x] Unit tests cover manifest validation, palette merging, keymap precedence
      and path safety; E2E installs a fixture package and checks theme and
      plugin effects; IPC parity unchanged

## 19. Theme catalog importer

- [x] A main-process importer reads the public theme catalog over HTTPS and
      lists theme name, version, appearance and license without installing
- [x] Importing a theme downloads its published palette data and maps the
      relevant CSS variables into voidnotes' own partial palette format
- [x] Imported themes become ordinary theme packages, so enable/disable,
      selection and uninstall work through the same Preferences surfaces
- [x] Imports never copy plugin code and never overwrite unrelated packages;
      network and malformed-data failures are reported to the caller
- [x] Unit tests cover catalog parsing, palette mapping and package creation;
      IPC parity unchanged

## 20. Markdown renderer extensions

- [x] Inline math (`$…$`, `$$…$$` and `math` code blocks) renders through KaTeX
      in the preview and in exported HTML
- [x] GitHub-style `:emoji:` shortcodes render as emoji in the preview and in
      exported HTML
- [x] Single newlines inside a paragraph render as line breaks
- [x] A command inserts a table of contents built from the note's headings
- [x] Unit tests cover the transforms and E2E checks preview rendering and the
      insert command; IPC parity unchanged

## 21. YouTube embeds

- [x] Standalone YouTube links in the preview and exported HTML render as
      privacy-enhanced video embeds
- [x] `youtube.com/watch?v=`, `youtu.be/` and `youtube.com/embed/` links are
      supported; malformed links remain ordinary text
- [x] Embeds use a responsive frame and load no scripts or third-party wrapper
- [x] YouTube requests use a normal browser user-agent, and every embed has a
      "Watch on YouTube" fallback link for player or bot checks
- [x] Unit tests cover URL parsing and rendering; E2E checks the preview frame

## 22. Mermaid diagrams

- [x] Fenced `mermaid` blocks render as SVG diagrams in the preview and in
      exported HTML
- [x] Rendering uses Mermaid with strict security and follows light/dark
      appearance
- [x] Diagrams never execute scripts and stay within the note width
- [x] Unit tests cover extraction and rendering; E2E checks the preview SVG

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
