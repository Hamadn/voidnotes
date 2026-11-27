/** Note status values, as stored in frontmatter. */
export const NOTE_STATUSES = ['none', 'active', 'on-hold', 'completed', 'dropped'] as const

export type NoteStatus = (typeof NOTE_STATUSES)[number]

export type ViewMode = 'edit' | 'split' | 'preview'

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
export interface NoteMeta {
	/** Vault-relative path, e.g. `projects/voidnotes/ideas.md` */
	path: string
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

/** Which slice of the vault the note list is showing. */
export type ListContext =
	| { kind: 'all' }
	| { kind: 'notebook'; path: string }
	| { kind: 'status'; status: NoteStatus }
	| { kind: 'tag'; tag: string }
	| { kind: 'template' }
	| { kind: 'trash' }
	| { kind: 'pinned' }

export type SortOrder =
	| 'title-asc'
	| 'title-desc'
	| 'created-desc'
	| 'created-asc'
	| 'updated-desc'
	| 'updated-asc'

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

/** Credentials and listen options for the main-process local HTTP server. */
export interface LocalServerSettings {
	enabled?: boolean
	port?: number
	bind?: string
	username?: string
	password?: string
}

/** Settings persisted next to Electron's userData. Note content never lives here. */
export interface Settings {
	vaultPath?: string
	window?: WindowBounds
	windows?: Record<string, WindowState>
	appearance?: 'system' | 'dark' | 'light'
	viewMode?: ViewMode
	sort?: SortOrder
	editor?: Partial<EditorPreferences>
	preview?: { fontSize?: number; scrollPastEnd?: boolean }
	markdown?: { bullet?: string; wrapping?: 'wrap' | 'prose' }
	localServer?: LocalServerSettings
}

/** A note split into its frontmatter (parsed YAML) and body. */
export interface NoteContent {
	frontmatter: Record<string, unknown>
	body: string
}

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
