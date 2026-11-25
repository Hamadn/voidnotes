import type { ListContext, NoteMeta, SortOrder } from '../../shared/types'

/** The sort orders offered in the note-list header. */
export const SORT_ORDERS: Array<{ value: SortOrder; label: string }> = [
	{ value: 'updated-desc', label: 'Updated: new → old' },
	{ value: 'updated-asc', label: 'Updated: old → new' },
	{ value: 'created-desc', label: 'Created: new → old' },
	{ value: 'created-asc', label: 'Created: old → new' },
	{ value: 'title-asc', label: 'Title: A → Z' },
	{ value: 'title-desc', label: 'Title: Z → A' }
]

const STATUS_LABELS: Record<string, string> = {
	none: 'No status',
	active: 'Active',
	'on-hold': 'On hold',
	completed: 'Completed',
	dropped: 'Dropped'
}

export function contextTitle(context: ListContext): string {
	switch (context.kind) {
		case 'all':
			return 'All notes'
		case 'notebook':
			return context.path
		case 'status':
			return STATUS_LABELS[context.status] ?? context.status
		case 'tag':
			return `#${context.tag}`
		case 'template':
			return 'Templates'
		case 'trash':
			return 'Trash'
		case 'pinned':
			return 'Pinned'
	}
}

/** Pick the notes belonging to a context. Trash and templates are separate stores. */
export function contextNotes(
	notes: NoteMeta[],
	trashed: NoteMeta[],
	templates: NoteMeta[],
	context: ListContext
): NoteMeta[] {
	switch (context.kind) {
		case 'all':
			return notes
		case 'notebook':
			return notes.filter(
				(note) => note.notebook === context.path || note.notebook.startsWith(`${context.path}/`)
			)
		case 'status':
			return notes.filter((note) => note.status === context.status)
		case 'tag':
			return notes.filter((note) => note.tags.includes(context.tag))
		case 'template':
			return templates
		case 'trash':
			return trashed
		case 'pinned':
			return notes.filter((note) => note.pinned)
	}
}

export function sortNotes(notes: NoteMeta[], order: SortOrder): NoteMeta[] {
	const [field, direction] = order.split('-') as ['title' | 'created' | 'updated', 'asc' | 'desc']
	const sign = direction === 'asc' ? 1 : -1
	return [...notes].sort((a, b) => {
		const left = a[field]
		const right = b[field]
		const primary =
			field === 'title' ? left.localeCompare(right) : left < right ? -1 : left > right ? 1 : 0
		return primary ? primary * sign : a.title.localeCompare(b.title) || a.path.localeCompare(b.path)
	})
}

/** Every whitespace-separated term must match a title, tag or excerpt. */
export function searchNotes(notes: NoteMeta[], query: string): NoteMeta[] {
	const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
	if (terms.length === 0) return notes
	return notes.filter((note) => {
		const haystack = `${note.title} ${note.tags.join(' ')} ${note.excerpt}`.toLowerCase()
		return terms.every((term) => haystack.includes(term))
	})
}

export function splitPinned(notes: NoteMeta[]): { pinned: NoteMeta[]; rest: NoteMeta[] } {
	return {
		pinned: notes.filter((note) => note.pinned),
		rest: notes.filter((note) => !note.pinned)
	}
}

/** Shift-click selects the whole span from the anchor to the clicked row. */
export function rangeSelection(
	visible: NoteMeta[],
	anchorPath: string | null,
	targetPath: string
): string[] {
	const anchorIndex = anchorPath === null ? -1 : visible.findIndex((note) => note.path === anchorPath)
	const targetIndex = visible.findIndex((note) => note.path === targetPath)
	if (anchorIndex < 0 || targetIndex < 0) return [targetPath]
	const [from, to] = anchorIndex < targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex]
	return visible.slice(from, to + 1).map((note) => note.path)
}

/** One of the 14 named tag colors, chosen deterministically from the tag name. */
export function tagColorIndex(tag: string): number {
	let hash = 0
	for (const char of tag) hash = (hash * 31 + char.charCodeAt(0)) % 1000003
	return hash % 14
}

export function emptyMessage(
	context: ListContext,
	query: string,
	vaultHasNotes: boolean
): string {
	if (query.trim()) return `No notes match “${query.trim()}”.`
	switch (context.kind) {
		case 'trash':
			return 'Trash is empty.'
		case 'template':
			return 'No templates yet.'
		case 'pinned':
			return 'Nothing is pinned yet.'
		case 'all':
			return vaultHasNotes ? 'Nothing here.' : 'No notes yet — create one above.'
		case 'notebook':
			return `Nothing in “${context.path}” yet.`
		case 'tag':
			return `No notes tagged #${context.tag}.`
		case 'status':
			return `No notes marked “${contextTitle(context)}”.`
	}
}
