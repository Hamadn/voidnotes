import { createHash, randomUUID } from 'node:crypto'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { join, basename, dirname, extname } from 'node:path'
import matter from 'gray-matter'
import { isNotFound } from './fs'
import { NOTE_STATUSES, type NoteMeta, type NoteStatus } from '../shared/types'

/**
 * Parse a note bypassing gray-matter's cache. Passing options skips both the
 * cache read and write — important because gray-matter caches the file object
 * *before* parsing, so a note whose YAML throws once would otherwise reparse
 * "successfully" (empty frontmatter) on every later scan in this process.
 */
export function parseNote(raw: string): ReturnType<typeof matter> {
	return matter(raw, {})
}

/** Fresh identity for a created note. Copies and template instances get their own. */
export function newNoteId(): string {
	return `note:${randomUUID()}`
}

/**
 * Identity for files written before `id` frontmatter existed. Derived from the
 * vault-relative path so the same file always reports the same id until it is
 * upgraded to a persisted one on its next write.
 */
export function noteIdForPath(relPath: string): string {
	return `path:${createHash('sha256').update(relPath.replace(/\\/g, '/')).digest('hex').slice(0, 16)}`
}

/** Strong validator for a note's raw bytes; also used as the HTTP `ETag`. */
export function etagOf(raw: string): string {
	return createHash('sha256').update(raw).digest('hex')
}

/**
 * Version of a body, ignoring line endings and the trailing newline the file
 * format adds. The editor writes bodies, so this — not the raw file — is what a
 * guarded save compares: a frontmatter-only edit must not fail the save.
 */
export function bodyHashOf(body: string): string {
	const canonical = body.replace(/\r\n?/g, '\n').replace(/\n$/, '')
	return createHash('sha256').update(canonical).digest('hex')
}

function noteIdentity(data: Record<string, unknown>, relPath: string): string {
	const value = data['id']
	return typeof value === 'string' && value.trim() ? value.trim() : noteIdForPath(relPath)
}

/** Make sure a note that is about to be written carries a persisted id. */
export function ensureNoteId(data: Record<string, unknown>, relPath: string): string {
	const existing = data['id']
	if (typeof existing === 'string' && existing.trim()) return existing.trim()
	// A legacy file keeps the deterministic id it already reported to clients.
	const id = noteIdForPath(relPath)
	data['id'] = id
	return id
}

/** Add `id` frontmatter to a raw note without touching its body. */
export function withNoteId(raw: string, relPath: string): string {
	const parsed = parseNote(raw)
	const data = parsed.data
	ensureNoteId(data, relPath)
	return matter.stringify(parsed.content, data)
}

/** Characters Windows (and common sense) forbid in file names. */
const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f]/g

const WINDOWS_RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9]|lpt[1-9])$/i

export function slugifyFilename(title: string): string {
	let slug = title
		.replace(FORBIDDEN, '-')
		.replace(/-+/g, '-')
		.replace(/^[-. ]+|[-. ]+$/g, '')
	// slice by code point so a surrogate pair is never split
	slug = [...slug].slice(0, 60).join('')
		.replace(/[-. ]+$/g, '')
	if (!slug) return 'untitled'
	// Windows device names cannot be file stems (CON.md, COM1.md, …)
	if (WINDOWS_RESERVED.test(slug.split('.')[0] ?? slug)) slug += '_'
	return slug
}

/** First path in `dir` whose name doesn't exist yet: `name.md`, `name-2.md`, … */
export async function uniquePath(dir: string, nameWithoutExt: string): Promise<string> {
	for (let n = 1; ; n++) {
		const candidate = join(dir, nameWithoutExt + (n === 1 ? '' : `-${n}`) + '.md')
		try {
			await stat(candidate)
		} catch (err) {
			// Any stat error other than ENOENT (EACCES, …) must not be read as "free".
			if (err instanceof Error && 'code' in err && (err as NodeJS.ErrnoException).code === 'ENOENT') return candidate
			throw err
		}
	}
}

/**
 * Claim the first free path with an exclusive empty placeholder, so a later
 * rename onto it can never overwrite a file somebody else created meanwhile.
 */
export function claimUniquePath(
	dir: string,
	nameWithoutExt: string,
	onClaim?: (candidate: string) => void
): Promise<string> {
	return uniqueWrite(dir, nameWithoutExt, '', onClaim)
}

/**
 * Create a uniquely named file with an exclusive open, so two concurrent
 * creates can never claim the same path.
 */
export async function uniqueWrite(
	dir: string,
	nameWithoutExt: string,
	content: string,
	onClaim?: (candidate: string) => void
): Promise<string> {
	for (let n = 1; ; n++) {
		const candidate = join(dir, nameWithoutExt + (n === 1 ? '' : `-${n}`) + '.md')
		try {
			onClaim?.(candidate)
			await writeFile(candidate, content, { flag: 'wx', mode: 0o600 })
			return candidate
		} catch (err) {
			if (err instanceof Error && 'code' in err && err.code === 'EEXIST') continue
			throw err
		}
	}
}

function normalizeTags(value: unknown): string[] {
	const raw = Array.isArray(value)
		? value.filter((t): t is string => typeof t === 'string').map((t) => t.trim()).filter(Boolean)
		: typeof value === 'string'
			? value.split(',').map((t) => t.trim()).filter(Boolean)
			: []
	// Dedupe case-insensitively, keeping the first-seen display form.
	const seen = new Set<string>()
	return raw.filter((tag) => {
		const key = tag.toLowerCase()
		if (seen.has(key)) return false
		seen.add(key)
		return true
	})
}

function normalizeStatus(value: unknown): NoteStatus {
	return typeof value === 'string' && (NOTE_STATUSES as readonly string[]).includes(value)
		? (value as NoteStatus)
		: 'none'
}

function isoDate(d: Date): string {
	return d.toISOString().slice(0, 10)
}

/** Split a body into lines outside fenced code blocks (``` or ~~~, 3+ chars). */
function outsideFences(body: string): string[] {
	const lines: string[] = []
	let fence: string | null = null
	for (const line of body.split('\n')) {
		const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
		if (m) {
			const marker = m[1] as string
			// A closing fence has nothing after the markers (CommonMark), so
			// "```js" inside a fence is code, not the end of the block.
			if (fence === null) fence = marker
			else if (marker[0] === fence[0] && marker.length >= fence.length && line.slice(m[0].length).trim() === '') fence = null
			continue
		}
		if (fence === null) lines.push(line)
	}
	return lines
}

export function firstHeading(body: string): string | undefined {
	for (const line of outsideFences(body)) {
		const m = /^#\s+(.+?)\s*$/.exec(line)
		if (m) return m[1]
	}
	return undefined
}

/** Display title: frontmatter title, else first heading, else the filename fallback. One rule for list, scans and search. */
export function noteTitle(data: Record<string, unknown>, content: string, fallback: string): string {
	const title = data['title']
	return typeof title === 'string' && title.trim() ? title.trim() : (firstHeading(content) ?? fallback)
}

/** Drop fenced code blocks (``` or ~~~, 3+ markers) from a body. */
function stripFences(body: string): string {
	return outsideFences(body).join('\n')
}

/** A short, single-line summary for note rows. */
export function excerptOf(body: string, limit = 160): string {
	const text = stripFences(body)
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/^\s{0,3}#{1,6}\s+.*$/gm, ' ')
		.replace(/[*_~`>]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
	return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text
}

/** Frontmatter date field: a real YYYY-MM-DD (or YAML Date), else undefined. */
function asDateString(value: unknown): string | undefined {
	if (value instanceof Date) return isoDate(value)
	if (typeof value !== 'string') return undefined
	const trimmed = value.trim()
	const datePart = trimmed.slice(0, 10)
	const rest = trimmed.slice(10)
	if (rest !== '' && rest[0] !== 'T' && rest[0] !== ' ') return undefined
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart)
	if (!m) return undefined
	const [, y, mo, d] = m as unknown as [string, string, string, string]
	const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)))
	if (date.getUTCFullYear() !== Number(y) || date.getUTCMonth() !== Number(mo) - 1 || date.getUTCDate() !== Number(d)) return undefined
	return `${y}-${mo}-${d}`
}

/** Build NoteMeta from a note's raw file content plus its stat times. */
export function buildNoteMeta(relPath: string, raw: string, born: Date, modified: Date): NoteMeta {
	const parsed = parseNote(raw)
	const data = parsed.data as Record<string, unknown>
	const content = parsed.content
	const fileName = relPath.split('/').pop() ?? relPath
	const fallbackTitle = fileName.replace(/\.md$/i, '')
	const title = noteTitle(data, content, fallbackTitle)
	const template = data['_template']
	const description =
		typeof template === 'object' && template !== null && typeof (template as Record<string, unknown>)['description'] === 'string'
			? ((template as Record<string, unknown>)['description'] as string)
			: undefined
	return {
		path: relPath,
		id: noteIdentity(data, relPath),
		etag: etagOf(raw),
		notebook: dirname(relPath) === '.' ? '' : dirname(relPath),
		title,
		...(description !== undefined ? { description } : {}),
		...(typeof data['template'] === 'string' ? { template: data['template'] } : {}),
		tags: normalizeTags(data['tags']),
		status: normalizeStatus(data['status']),
		pinned: data['pinned'] === true,
		excerpt: excerptOf(content),
		created: asDateString(data['created']) ?? isoDate(born),
		updated: asDateString(data['updated']) ?? isoDate(modified)
	}
}

export function byUpdatedDesc(a: NoteMeta, b: NoteMeta): number {
	return a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : a.path.localeCompare(b.path)
}

/** Split raw note file into parsed frontmatter and markdown body. */
export function splitNote(raw: string): { frontmatter: Record<string, unknown>; body: string } {
	const parsed = parseNote(raw)
	return { frontmatter: parsed.data, body: parsed.content }
}

/** Merge frontmatter fields into a raw file, leaving the body verbatim. `id` is immutable. */
export function applyFrontmatter(raw: string, patch: Record<string, unknown>): string {
	const parsed = parseNote(raw)
	const data: Record<string, unknown> = { ...parsed.data }
	for (const [key, value] of Object.entries(patch)) {
		if (key === 'id') continue
		if (value === undefined) delete data[key]
		else data[key] = value
	}
	return matter.stringify(parsed.content, data)
}

/**
 * Plain words from a body, used by the in-memory full-text index.
 * Code inside fences stays searchable (symbols are worth finding); only the
 * fence marker lines are dropped.
 */
export function searchableText(body: string): string {
	return body
		.replace(/^\s{0,3}(?:`{3,}|~{3,})[^\n]*$/gm, ' ')
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/[*_~`>#|[\]()]/g, ' ')
		.toLowerCase()
}

/** Notes larger than this are skipped (and reported) instead of OOMing a scan. */
export const MAX_NOTE_BYTES = 10 * 1024 * 1024

/** stat before read: an oversized note is rejected without loading it into memory. */
async function readNoteFile(abs: string): Promise<{ bytes: Buffer; st: Stats }> {
	const st = await stat(abs)
	if (st.size > MAX_NOTE_BYTES) throw new Error(`note exceeds ${MAX_NOTE_BYTES} bytes`)
	return { bytes: await readFile(abs), st }
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: true })
const utf16leDecoder = new TextDecoder('utf-16le', { fatal: true })
const utf16beDecoder = new TextDecoder('utf-16be', { fatal: true })
const cp1252Decoder = new TextDecoder('windows-1252')

/** Binary noise must not pass as text: NULs or many control bytes mean it is not a note. */
function looksLikeText(bytes: Buffer): boolean {
	const sample = bytes.subarray(0, 8192)
	let controls = 0
	for (const byte of sample) {
		if (byte === 0) return false
		if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0b && byte !== 0x0c && byte !== 0x0d) controls++
	}
	return controls / Math.max(1, sample.length) <= 0.02
}

/**
 * Decode note bytes. UTF-8 first (BOM consumed); a UTF-16 BOM selects that
 * decoder; otherwise plausible text falls back to windows-1252 so legacy
 * notes open correctly instead of hiding as corrupt. Binary garbage still
 * throws. Saving writes UTF-8, which migrates legacy files on first edit.
 */
export function decodeNote(bytes: Buffer): string {
	if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return utf16leDecoder.decode(bytes)
	if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return utf16beDecoder.decode(bytes)
	try {
		return utf8Decoder.decode(bytes)
	} catch (err) {
		if (!looksLikeText(bytes)) throw err
		return cp1252Decoder.decode(bytes)
	}
}

/** Read every note's full text to build the search index, including `.trash/`. */
/**
 * Walk the vault from `relDir`, skipping dot entries unless `includeDots` is
 * set. One walker for every scan so the ENOENT handling cannot drift.
 */
async function walkTree(
	root: string,
	relDir: string,
	includeDots: boolean,
	visit: { onDir?: (relPath: string) => void; onFile?: (relPath: string) => Promise<void> }
): Promise<void> {
	let entries
	try {
		entries = await readdir(join(root, relDir), { withFileTypes: true })
	} catch (err) {
		// The directory may not exist yet (`.trash` on a fresh vault).
		if (!isNotFound(err)) console.error(`[notes] cannot scan ${relDir || '.'}`, err)
		return
	}
	for (const entry of entries) {
		if (!includeDots && entry.name.startsWith('.')) continue
		const child = relDir ? `${relDir}/${entry.name}` : entry.name
		if (entry.isDirectory()) {
			visit.onDir?.(child)
			await walkTree(root, child, includeDots, visit)
		} else if (entry.isFile() && extname(entry.name).toLowerCase() === '.md') {
			await visit.onFile?.(child)
		}
	}
}

export async function scanFull(root: string): Promise<Array<{ path: string; text: string }>> {
	const out: Array<{ path: string; text: string }> = []
	const index = async (child: string): Promise<void> => {
		try {
			const { bytes } = await readNoteFile(join(root, child))
			const { data, content } = parseNote(decodeNote(bytes))
			const fallback = basename(child).replace(/\.md$/i, '')
			const title = noteTitle(data, content, fallback)
			out.push({ path: child, text: `${title} ${fallback} ${searchableText(content)}`.toLowerCase() })
		} catch (err) {
			// One corrupt note must not make the whole search index fail.
			console.error(`[notes] cannot index ${child}`, err)
		}
	}
	await walkTree(root, '', false, { onFile: index })
	// Trashed notes stay indexed so the trash view can find them; search() filters them out.
	await walkTree(root, '.trash', true, { onFile: index })
	return out
}

/** Notes in one directory (used for `.trash/` and `.vault/templates/`). */
export async function scanDirectory(root: string, relDir: string, onSkip?: (relPath: string) => void): Promise<NoteMeta[]> {
	const notes: NoteMeta[] = []
	let entries
	try {
		entries = await readdir(join(root, relDir), { withFileTypes: true })
	} catch (err) {
		if (!isNotFound(err)) console.error(`[notes] cannot scan ${relDir}`, err)
		return notes // the directory does not exist yet
	}
	for (const entry of entries) {
		if (!entry.isFile() || extname(entry.name).toLowerCase() !== '.md') continue
		const relPath = `${relDir}/${entry.name}`
		const abs = join(root, relPath)
		try {
			const { bytes, st } = await readNoteFile(abs)
			notes.push(buildNoteMeta(relPath, decodeNote(bytes), st.birthtime, st.mtime))
		} catch (err) {
			console.error(`[notes] cannot read ${relPath}`, err)
			onSkip?.(relPath)
		}
	}
	return notes.sort(byUpdatedDesc)
}

/** Every real folder in the vault, excluding dot-directories. */
export async function scanNotebooks(root: string): Promise<string[]> {
	const out: string[] = []
	await walkTree(root, '', false, { onDir: (relPath) => out.push(relPath) })
	return out.sort()
}

export interface MetaCacheEntry {
	mtimeMs: number
	size: number
	meta: NoteMeta
}

/**
 * Walk the vault for markdown notes. Dot-directories (.trash, .vault, .git, …)
 * are not notebooks and never scanned here. When `cache` is given, unchanged
 * files (same mtime+size) reuse their parsed meta instead of being re-read —
 * shortcut: an edit preserving both mtime and size is served stale until the
 * next size/mtime change; upgrade to content-hash checks if that ever bites.
 */
export async function scanVault(
	root: string,
	onSkip?: (relPath: string) => void,
	cache?: Map<string, MetaCacheEntry>
): Promise<NoteMeta[]> {
	const notes: NoteMeta[] = []
	const seen = cache ? new Set<string>() : null

	await walkTree(root, '', false, {
		onFile: async (childRel) => {
			try {
				const abs = join(root, childRel)
				if (cache) {
					const st = await stat(abs)
					if (st.size > MAX_NOTE_BYTES) throw new Error(`note exceeds ${MAX_NOTE_BYTES} bytes`)
					const hit = cache.get(childRel)
					if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
						seen?.add(childRel)
						notes.push(hit.meta)
						return
					}
					const meta = buildNoteMeta(childRel, decodeNote(await readFile(abs)), st.birthtime, st.mtime)
					cache.set(childRel, { mtimeMs: st.mtimeMs, size: st.size, meta })
					seen?.add(childRel)
					notes.push(meta)
				} else {
					const { bytes, st } = await readNoteFile(abs)
					notes.push(buildNoteMeta(childRel, decodeNote(bytes), st.birthtime, st.mtime))
				}
			} catch (err) {
				console.error(`[notes] cannot read ${childRel}`, err)
				onSkip?.(childRel)
				cache?.delete(childRel)
			}
		}
	})

	if (cache && seen) {
		for (const key of [...cache.keys()]) if (!seen.has(key)) cache.delete(key)
	}
	notes.sort(byUpdatedDesc)
	return notes
}
