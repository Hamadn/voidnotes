/** Note status values, as stored in frontmatter. */
export const NOTE_STATUSES = ['none', 'active', 'on-hold', 'completed', 'dropped'] as const

export type NoteStatus = (typeof NOTE_STATUSES)[number]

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
	/** ISO date (YYYY-MM-DD); falls back to file stat times */
	created: string
	updated: string
}

/** Settings persisted next to Electron's userData. */
export interface Settings {
	vaultPath?: string
}

/** A note split into its frontmatter (parsed YAML) and body. */
export interface NoteContent {
	frontmatter: Record<string, unknown>
	body: string
}
