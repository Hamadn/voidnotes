import { NOTE_STATUSES, type NoteMeta, type NoteQuery, type NoteQueryResult } from '../shared/types'

/**
 * Parse /notes query parameters into a typed query. Returns null when
 * `limit` is present but not a positive number — the HTTP layer maps that
 * to a 400; the query engine itself stays transport-free.
 */
export function parseNoteQuery(params: URLSearchParams): NoteQuery | null {
	const values = (...names: string[]): string[] =>
		[...new Set(names.flatMap((name) => params.getAll(name).flatMap((value) => value.split(','))))].filter(Boolean)
	const notebooks = values('bookId', 'notebook')
	const tags = values('tagId', 'tag')
	const statuses = values('status').filter((value): value is NoteQuery['statuses'][number] =>
		(NOTE_STATUSES as readonly string[]).includes(value)
	)
	const includeChildren = params.get('includeChildren') === 'true'
	const pinnedFirst = params.get('pinnedFirst') === 'true'

	const requested = params.get('sort') ?? 'updatedAt'
	const sort: NoteQuery['sort'] = requested === 'title' || requested === 'tagCount' || requested === 'createdAt'
		? requested
		: 'updatedAt'
	const descending = params.get('descending') !== 'false'
	const skip = Math.max(0, Number(params.get('skip') ?? 0) || 0)

	const rawLimit = params.get('limit')
	let limit: number | null = null
	if (rawLimit !== null) {
		const parsed = Number(rawLimit)
		if (!Number.isFinite(parsed) || parsed < 1) return null
		limit = Math.floor(parsed)
	}
	return {
		keyword: params.get('keyword') ?? '',
		notebooks, tags, statuses, includeChildren, pinnedFirst,
		sort, descending, limit, skip
	}
}

/** Filter, sort and page already-fetched rows (keyword search happens in the store). Pure. */
export function runNoteQuery(rows: NoteMeta[], query: NoteQuery): NoteQueryResult {
	const { notebooks, tags, statuses, includeChildren, pinnedFirst, sort, descending, limit, skip } = query
	let filtered = rows.filter((note) => !note.path.startsWith('.trash/'))
	if (notebooks.length) {
		filtered = filtered.filter((note) => notebooks.some((book) =>
			note.notebook === book || (includeChildren && note.notebook.startsWith(`${book}/`))
		))
	}
	if (tags.length) filtered = filtered.filter((note) => tags.some((tag) => note.tags.includes(tag)))
	if (statuses.length) filtered = filtered.filter((note) => statuses.includes(note.status))

	const tagCounts = new Map<string, number>()
	if (sort === 'tagCount') {
		for (const note of filtered) for (const tag of note.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
	}
	const score = (note: NoteMeta): string | number =>
		sort === 'tagCount'
			? note.tags.reduce((sum, tag) => sum + (tagCounts.get(tag) ?? 0), 0)
			: sort === 'title' ? note.title.toLowerCase() : note[sort === 'createdAt' ? 'created' : 'updated']
	filtered = [...filtered].sort((a, b) => {
		if (pinnedFirst && a.pinned !== b.pinned) return a.pinned ? -1 : 1
		const left = score(a)
		const right = score(b)
		const comparison = typeof left === 'number' && typeof right === 'number'
			? left - right
			: String(left).localeCompare(String(right))
		return descending ? -comparison : comparison
	})

	const totalRows = filtered.length
	const page = limit === null ? filtered.slice(skip) : filtered.slice(skip, skip + limit)
	const cursor = limit === null || skip + page.length >= totalRows
		? null
		: { skip: skip + page.length, limit }
	return { query, totalRows, cursor, rows: page }
}
