import type { Keymap } from './keymap'

/** Tag colors shared by the theme engine, preferences and the local API. */
export const TAG_COLORS = [
	'default', 'red', 'orange', 'yellow', 'olive', 'green', 'teal',
	'blue', 'violet', 'purple', 'pink', 'brown', 'grey', 'black'
] as const
export type TagColor = (typeof TAG_COLORS)[number]

/** Note status values, as stored in frontmatter. */
export const NOTE_STATUSES = ['none', 'active', 'on-hold', 'completed', 'dropped'] as const

export type NoteStatus = (typeof NOTE_STATUSES)[number]

export const VIEW_MODES = ['edit', 'split', 'preview'] as const
export type ViewMode = (typeof VIEW_MODES)[number]

export interface EditorPreferences {
	lineNumbers: boolean
	lineWrapping: boolean
	readableLineLength: boolean
	scrollPastEnd: boolean
	showInvisibles: boolean
	styleActiveLine: boolean
	highlightTrailingWhitespace: boolean
	tabSize: number
	indentUnit: number
	fontFamily: string
	fontSize: number
	fontWeight: string
	lineHeight: number
	cursorScrollMargin: number
	spellcheck: boolean
	inlineImages: boolean
	toolbarHidden: boolean
}

export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
	lineNumbers: false,
	lineWrapping: true,
	readableLineLength: false,
	scrollPastEnd: false,
	showInvisibles: false,
	styleActiveLine: true,
	highlightTrailingWhitespace: false,
	tabSize: 2,
	indentUnit: 2,
	fontFamily: '',
	fontSize: 15,
	fontWeight: 'normal',
	lineHeight: 1.6,
	cursorScrollMargin: 40,
	spellcheck: false,
	inlineImages: true,
	toolbarHidden: false
}

/** Everything the note list needs; content is fetched separately. */
/** A crash-recovery draft awaiting review at startup. */
export interface DraftInfo {
	path: string
	updated: string
}

export interface NoteMeta {
	/** Vault-relative path, e.g. `projects/voidnotes/ideas.md` */
	path: string
	/** Stable identity from frontmatter `id`; `path:<hash>` for legacy files that have no id yet. */
	id: string
	/** SHA-256 of the raw file. Sent as an HTTP `ETag` and accepted as `If-Match`. */
	etag: string
	/** Folder the note lives in, relative to the vault (`''` = root) */
	notebook: string
	/** frontmatter title → first `#` heading → file name */
	title: string
	tags: string[]
	status: NoteStatus
	/** frontmatter `pinned: true` */
	pinned: boolean
	/** One-line summary of the body, whitespace collapsed */
	excerpt: string
	/** Template description from `_template.description` */
	description?: string
	/** Path of the template this note was created from */
	template?: string
	/** ISO date (YYYY-MM-DD); falls back to file stat times */
	created: string
	updated: string
}

/** One entry in the vault's session-scoped change feed. */
export interface ChangeRecord {
	seq: number
	id: string
	path: string
	kind: 'note' | 'trash' | 'notebook' | 'tags'
	deleted?: boolean
}

export interface NoteQuery {
	keyword: string
	notebooks: string[]
	tags: string[]
	statuses: NoteStatus[]
	includeChildren: boolean
	pinnedFirst: boolean
	sort: 'updatedAt' | 'createdAt' | 'title' | 'tagCount'
	descending: boolean
	limit: number | null
	skip: number
}

export interface NoteQueryResult {
	query: NoteQuery
	totalRows: number
	cursor: { skip: number; limit: number | null } | null
	rows: NoteMeta[]
}

/** Which slice of the vault the note list is showing. */
export type ListContext =
	| { kind: 'all' }
	| { kind: 'notebook'; path: string }
	| { kind: 'status'; status: NoteStatus }
	| { kind: 'tag'; tag: string }
	| { kind: 'template' }
	| { kind: 'trash' }
	| { kind: 'pinned' }

export const SORT_ORDERS = [
	'title-asc', 'title-desc', 'created-desc', 'created-asc', 'updated-desc', 'updated-asc'
] as const
export type SortOrder = (typeof SORT_ORDERS)[number]

export interface WindowBounds {
	x: number
	y: number
	width: number
	height: number
}

/** Options passed to a newly created BrowserWindow (Inkdrop-style slots). */
export interface WindowOptions {
	notePath?: string
	newNote?: boolean
	simple?: boolean
	viewMode?: ViewMode
	slot?: number
}

export interface WindowState {
	bounds: WindowBounds
	simple?: boolean
}

/** A partial palette contributed by a theme package. */
export interface PackagePalette {
	colors?: Record<string, string>
	tags?: string[]
	syntax?: Record<string, string>
	font?: { ui?: string; monospace?: string }
	corner?: { radius?: string }
}

/** A palette command alias: it runs an existing voidnotes command. */
export interface PackageCommand {
	id: string
	title: string
	category?: string
	run: string
}

/** Data-only package manifest; packages never execute code. */
export interface PackageManifest {
	id: string
	name: string
	version: string
	kind: 'theme' | 'plugin'
	appearance?: 'dark' | 'light'
	palette?: string
	styles?: string[]
	keymap?: string
	commands?: PackageCommand[]
}

/** What Preferences shows for one installed package. */
export interface PackageInfo {
	id: string
	name: string
	version: string
	kind: 'theme' | 'plugin'
	appearance?: 'dark' | 'light'
	enabled: boolean
	error?: string
}

/** Everything enabled packages contribute to the running app. */
export interface PackageContributions {
	themes: Array<{
		id: string
		name: string
		appearance: 'dark' | 'light'
		palette: PackagePalette
	}>
	css: string
	keymap: Keymap
	commands: PackageCommand[]
}

/** One theme available in the public catalog. */
export interface RegistryTheme {
	id: string
	name: string
	version: string
	appearance: 'dark' | 'light'
	license?: string
}

/** Credentials and listen options for the main-process local HTTP server. */
export interface LocalServerSettings {
	enabled?: boolean
	port?: number
	bind?: string
	username?: string
	password?: string
	/** Response-only (settings:get/update): whether a password is stored. Never persisted. */
	passwordConfigured?: boolean
	/** Response-only: whether OS credential encryption is available right now. Never persisted. */
	encryptionAvailable?: boolean
	/** Refuse to store/start the server credential when OS encryption is unavailable. */
	requireEncryption?: boolean
}

/** Settings persisted next to Electron's userData. Note content never lives here. */
export interface Settings {
	/** On-disk settings format version, migrated on load. */
	schemaVersion?: number
	/** Opt-in Sentry error reporting (off by default; applied at startup). */
	errorReporting?: boolean
	vaultPath?: string
	window?: WindowBounds
	windows?: Record<string, WindowState>
	appearance?: 'system' | 'dark' | 'light'
	viewMode?: ViewMode
	sort?: SortOrder
	editor?: Partial<EditorPreferences>
	preview?: { fontSize?: number; scrollPastEnd?: boolean }
	markdown?: { bullet?: string; wrapping?: 'wrap' | 'prose' }
	/** Id of the selected theme package; built-in palettes are used when unset. */
	theme?: string
	disabledPackages?: string[]
	localServer?: LocalServerSettings
}

/** One vault snapshot in the backups area. */
export interface BackupInfo {
	id: string
	createdAt: string
	files: number
}

/** A note split into its frontmatter (parsed YAML) and body. */
export interface NoteContent {
	frontmatter: Record<string, unknown>
	body: string
	/** Hash of the body the editor based this buffer on; the base for a guarded write. */
	bodyHash: string
}

/**
 * Result of a guarded body write. `conflict` means the body changed on disk
 * since the caller loaded that version; nothing was written.
 */
export type NoteWriteResult =
	| { ok: true; note: NoteMeta; bodyHash: string }
	| { ok: false; conflict: true; bodyHash: string }

/** One commit touching a note in the vault's own git repository. */
export interface Revision {
	hash: string
	short: string
	author: string
	email: string
	date: string
	subject: string
}

/** An image saved inside the vault, with a URL relative to the note. */
export interface SavedImage {
	relPath: string
	url: string
	reused: boolean
}

export interface HistoryStatus {
	git: boolean
	repo: boolean
	branch: string | null
	commits: number
	/** Uncommitted changes anywhere in the vault. */
	dirty: boolean
}
