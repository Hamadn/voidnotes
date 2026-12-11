import { mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import matter from 'gray-matter'
import { atomicWrite, isNotFound, quarantineCorrupt, rejectSymlinks } from './fs'
import { SearchIndex } from './search-index'
import {
	applyFrontmatter,
	buildNoteMeta,
	bodyHashOf,
	byUpdatedDesc,
	claimUniquePath,
	decodeNote,
	ensureNoteId,
	newNoteId,
	noteIdForPath,
	parseNote,
	scanDirectory,
	scanNotebooks,
	scanVault,
	slugifyFilename,
	uniqueWrite,
	withNoteId,
	type MetaCacheEntry
} from './notes'
import type { ChangeRecord, NoteMeta, NoteWriteResult } from '../shared/types'

const SELF_WRITE_WINDOW_MS = 2000
const CHANGE_DEBOUNCE_MS = 150

/**
 * True when `since` cannot be served contiguously: it predates the retained
 * window, or it is ahead of this session's feed — a cursor carried over
 * from before a vault reopen/switch, where seq restarted at 0.
 */
export function feedGap(since: number, oldestSeq: number, lastSeq: number): boolean {
	return since < oldestSeq - 1 || since > lastSeq
}

/** This app's atomic-write temp name: `.note.md.<uuid>.tmp`. */
const TEMP_FILE = /^\..+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i

/** CodeMirror edits with LF; an untouched CRLF note must still count as unchanged. */
function sameBody(a: string, b: string): boolean {
	const strip = (body: string): string => body.replace(/\r\n?/g, '\n').replace(/\n$/, '')
	return strip(a) === strip(b)
}

/** Owns one open vault: scans, note operations, search index and the watcher. */
export class VaultStore {
	private root: string
	private watcher: FSWatcher | null = null
	/** Absolute paths main itself just wrote — their watcher events are ours. */
	private selfWrites = new Map<string, number>()
	private debounce: ReturnType<typeof setTimeout> | null = null
	/** The only state kept purely in memory, rebuilt from disk on open. */
	private index = new SearchIndex()
	/** Session-scoped change feed; `seq` restarts when the app opens a vault. */
	private sequence = 0
	private changeLog: ChangeRecord[] = []
	/** Per-note gates: a read-check-write must not interleave with another writer. */
	private noteLocks = new Map<string, Promise<void>>()
	/** Whole-file read-modify-write operations must not interleave. */
	private writeQueue: Promise<unknown> = Promise.resolve()
	/** Notes the last scans had to skip (unreadable/unparseable), per surface. */
	private skippedMain: string[] = []
	private skippedSide: string[] = []
	/** Parsed meta keyed by relPath, validated by mtime+size in scanVault. */
	private metaCache = new Map<string, MetaCacheEntry>()
	/** Separate queue for .vault/*.json read-modify-write; never nested inside writeQueue. */
	private metaQueue: Promise<unknown> = Promise.resolve()

	constructor(
		root: string,
		private onExternalChange: () => void
	) {
		this.root = resolve(root)
	}

	get path(): string {
		return this.root
	}

	get lastSeq(): number {
		return this.sequence
	}

	/** Oldest seq still retained in the feed; consumers behind this have a gap. */
	get oldestSeq(): number {
		return this.changeLog[0]?.seq ?? this.sequence + 1
	}

	/** True when `since` predates the retained window and changes were dropped. */
	changesGap(since = 0): boolean {
		return feedGap(since, this.oldestSeq, this.sequence)
	}

	/** Vault-relative paths skipped by the latest scans because they could not be read. */
	get corruptNotes(): string[] {
		return [...new Set([...this.skippedMain, ...this.skippedSide])].sort()
	}

	/** Changes after `since`, oldest first. The feed is session-scoped. */
	getChanges(since = 0, limit = 50): ChangeRecord[] {
		return this.changeLog.filter((change) => change.seq > since).slice(0, limit)
	}

	private recordChange(
		note: NoteMeta | string,
		kind: ChangeRecord['kind'] = 'note',
		deleted = false
	): void {
		const path = typeof note === 'string' ? note : note.path
		const id = typeof note === 'string' ? noteIdForPath(path) : note.id
		this.sequence += 1
		this.changeLog.push({ seq: this.sequence, id, path, kind, ...(deleted ? { deleted: true } : {}) })
		if (this.changeLog.length > 500) this.changeLog.shift()
	}

	/**
	 * Serialize whole-file read-modify-write operations. IPC and HTTP can call
	 * the store concurrently (two windows, or an agent editing an open note);
	 * without this queue one write can clobber another's frontmatter update.
	 */
	private serializeWrite<T>(fn: () => Promise<T>): Promise<T> {
		const run = this.writeQueue.then(fn, fn)
		this.writeQueue = run.then(() => undefined, () => undefined)
		return run
	}

	/** Serialize .vault/*.json read-modify-write (tags colours, notebook icons). */
	private serializeMeta<T>(fn: () => Promise<T>): Promise<T> {
		const run = this.metaQueue.then(fn, fn)
		this.metaQueue = run.then(() => undefined, () => undefined)
		return run
	}

	private async finish(relPath: string, record = true): Promise<NoteMeta> {
		const meta = await this.metaFor(relPath)
		if (record) this.recordChange(meta)
		return meta
	}

	/** Starts the watcher immediately and resolves once the index is ready. */
	open(): Promise<void> {
		this.sequence = 0
		this.changeLog = []
		this.metaCache.clear()
		void this.sweepStaleTemps().catch((err: unknown) => console.error('[vault] temp sweep failed', err))
		const ready = this.rebuildIndex().catch((err: unknown) => console.error('[vault] index rebuild failed', err))
		this.watcher = watch(this.root, {
			ignoreInitial: true,
			// Only .trash and .vault matter to the app. .git and other dot-dirs
			// are invisible on purpose, including a vault nested in a dot-dir.
			ignored: (candidate: string) => {
				const rel = this.rel(candidate)
				return rel.split('/').some((part) =>
					part.startsWith('.') && part !== '.trash' && part !== '.vault'
				)
			}
		})
		this.watcher.on('all', (event, absPath) => {
			if (!this.watcher || this.isSelfWrite(absPath)) return
			const rel = this.rel(absPath)
			this.metaCache.delete(rel)
			// Templates are listed but deliberately not part of full-text search.
			if (!rel.startsWith('.vault/templates/')) {
				void this.reindexPath(rel).catch((err: unknown) => console.error('[vault] reindex failed', err))
			}
			void this.recordExternal(rel, event).catch((err: unknown) => console.error('[vault] record external failed', err))
			this.scheduleChange()
		})
		return ready
	}

	async close(): Promise<void> {
		if (this.debounce) {
			clearTimeout(this.debounce)
			this.debounce = null
		}
		// Let queued writes land before tearing state down under them.
		await this.writeQueue
		await this.metaQueue
		const watcher = this.watcher
		this.watcher = null
		this.selfWrites.clear()
		this.metaCache.clear()
		this.index.clear()
		await watcher?.close()
	}

	// ── listing and search ──────────────────────────────────────────────────

	async list(): Promise<NoteMeta[]> {
		const skipped: string[] = []
		const notes = await scanVault(this.root, (rel) => skipped.push(rel), this.metaCache)
		this.skippedMain = skipped
		return notes
	}

	/** Folders that are notebooks, including ones without notes yet. */
	async listNotebooks(): Promise<string[]> {
		return scanNotebooks(this.root)
	}

	/** Notes moved out of the vault into `.trash/`. */
	async listTrash(): Promise<NoteMeta[]> {
		return this.scanSide('.trash')
	}

	/** Template files kept in `.vault/templates/` (may not exist yet). */
	async listTemplates(): Promise<NoteMeta[]> {
		return this.scanSide('.vault/templates')
	}

	private async scanSide(relDir: string): Promise<NoteMeta[]> {
		const skipped: string[] = []
		const notes = await scanDirectory(this.root, relDir, (rel) => skipped.push(rel))
		// Both side surfaces share one slot; the renderer refreshes them together.
		this.skippedSide = [...this.skippedSide.filter((rel) => !rel.startsWith(`${relDir}/`)), ...skipped]
		return notes
	}

	/** Tag colors and notebook icons live in small JSON files under `.vault/`. */
	async readMeta(kind: 'tags' | 'notebooks'): Promise<Record<string, string>> {
		return this.readMetaUnlocked(kind)
	}

	private async readMetaUnlocked(kind: 'tags' | 'notebooks'): Promise<Record<string, string>> {
		const file = join(this.root, '.vault', `${kind}.json`)
		try {
			const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
			if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('meta file is not an object')
			return Object.fromEntries(
				Object.entries(parsed).filter(([, value]) => typeof value === 'string')
			) as Record<string, string>
		} catch (err) {
			if (isNotFound(err)) return {}
			console.error(`[vault] cannot read .vault/${kind}.json`, err)
			// Quarantine instead of letting the next write overwrite the only copy with {}.
			await quarantineCorrupt(file, 'corrupt').catch((qerr: unknown) =>
				console.error(`[vault] cannot quarantine .vault/${kind}.json`, qerr)
			)
			return {}
		}
	}

	private async writeMetaUnlocked(kind: 'tags' | 'notebooks', values: Record<string, string>): Promise<void> {
		const dir = join(this.root, '.vault')
		await mkdir(dir, { recursive: true })
		const file = join(dir, `${kind}.json`)
		this.markSelfWrite(file)
		await atomicWrite(file, JSON.stringify(values, null, '\t') + '\n', 'utf8')
	}

	async writeMeta(kind: 'tags' | 'notebooks', values: Record<string, string>): Promise<void> {
		await this.serializeMeta(() => this.writeMetaUnlocked(kind, values))
		this.recordChange(`.vault/${kind}.json`, kind === 'tags' ? 'tags' : 'notebook')
	}

	/** Serialized read-modify-write for meta maps; `fn` mutates and may return a value. */
	private async mutateMeta<T>(
		kind: 'tags' | 'notebooks',
		fn: (values: Record<string, string>) => T
	): Promise<T> {
		return this.serializeMeta(async () => {
			const values = await this.readMetaUnlocked(kind)
			const result = fn(values)
			await this.writeMetaUnlocked(kind, values)
			return result
		})
	}

	/** Full-text search over title + body; every term must be present. */
	async search(query: string): Promise<NoteMeta[]> {
		const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
		if (terms.length === 0) return []
		// Build metadata only for matches: a full list() would re-read and parse
		// every note in the vault on each keystroke of global search.
		// Trashed notes stay indexed (the trash view lists them) but never
		// surface in search — matching the HTTP/MCP exclusion.
		const hits = [...this.index.matching(terms)].filter((path) => !path.startsWith('.trash/'))
		const found = await Promise.all(hits.map(async (path) => {
			try {
				return await this.metaFor(path)
			} catch (err) {
				if (!isNotFound(err)) console.error(`[vault] cannot index search hit ${path}`, err)
				return null
			}
		}))
		return found.filter((note): note is NoteMeta => note !== null).sort(byUpdatedDesc)
	}

	async read(relPath: string): Promise<string> {
		return decodeNote(await readFile(this.abs(relPath)))
	}

	/** Serialize read-check-write for one note without blocking other notes. */
	async withNoteLock<T>(relPath: string, run: () => Promise<T>): Promise<T> {
		const previous = this.noteLocks.get(relPath) ?? Promise.resolve()
		let release = (): void => {}
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		const chain = previous.then(() => gate)
		this.noteLocks.set(relPath, chain)
		await previous
		try {
			return await run()
		} finally {
			release()
			void chain.then(() => {
				if (this.noteLocks.get(relPath) === chain) this.noteLocks.delete(relPath)
			})
		}
	}

	// ── note operations ─────────────────────────────────────────────────────

	/**
	 * Replace a note's body, preserving its frontmatter and bumping `updated`.
	 * The editor edits the body only; frontmatter stays canonical here.
	 */
	async write(relPath: string, body: string): Promise<NoteMeta> {
		return this.serializeWrite(() => this.writeUnlocked(relPath, body))
	}

	private async writeUnlocked(relPath: string, body: string, record = true): Promise<NoteMeta> {
		const abs = this.abs(relPath)
		let frontmatter: Record<string, unknown> = {}
		try {
			const raw = decodeNote(await readFile(abs))
			const parsed = parseNote(raw)
			frontmatter = parsed.data
			// A save with an unchanged body must not rewrite the file or bump `updated`.
			if (sameBody(parsed.content, body)) return this.metaFor(relPath)
		} catch (err) {
			// Only a missing file may be recreated. A parse or permission error
			// must never turn into an overwrite of the note we failed to read.
			if (!isNotFound(err)) throw err
		}
		frontmatter['updated'] = new Date().toISOString().slice(0, 10)
		ensureNoteId(frontmatter, relPath)
		this.markSelfWrite(abs)
		await atomicWrite(abs, matter.stringify(body, frontmatter), 'utf8')
		await this.reindexPath(relPath)
		const saved = await this.metaFor(relPath)
		if (record) this.recordChange(saved)
		return saved
	}

	/**
	 * Guarded body write: when `expectedBodyHash` is given, fail instead of
	 * writing if the body changed since that version was read. The check and
	 * write share the note's lock, so no other writer can slip in between.
	 * Frontmatter-only changes are not a conflict; `write` keeps them.
	 */
	async writeIfUnchanged(relPath: string, body: string, expectedBodyHash?: string): Promise<NoteWriteResult> {
		return this.withNoteLock(relPath, async () => {
			if (expectedBodyHash !== undefined) {
				const current = bodyHashOf(parseNote(await this.read(relPath)).content)
				if (current !== expectedBodyHash) return { ok: false, conflict: true, bodyHash: current }
			}
			return { ok: true, note: await this.write(relPath, body), bodyHash: bodyHashOf(body) }
		})
	}

	/** Replace a file's raw contents (used by history restore), keeping the index fresh. */
	async writeRaw(relPath: string, raw: string): Promise<NoteMeta> {
		return this.serializeWrite(() => this.writeRawUnlocked(relPath, raw))
	}

	private async writeRawUnlocked(relPath: string, raw: string): Promise<NoteMeta> {
		const abs = this.abs(relPath)
		this.markSelfWrite(abs)
		await atomicWrite(abs, raw, 'utf8')
		await this.reindexPath(relPath)
		const saved = await this.metaFor(relPath)
		this.recordChange(saved)
		return saved
	}

	/** Create a note in `notebook` (relative dir, '' = vault root). */
	async create(notebook: string, title: string): Promise<NoteMeta> {
		const rel = notebook.replace(/\\/g, '/').replace(/\/+$/, '')
		if (rel && rel.split('/').some((part) => !part || part === '..' || part.startsWith('.'))) {
			throw new Error(`invalid notebook: ${notebook}`)
		}
		const dir = rel ? this.abs(rel) : this.root
		await mkdir(dir, { recursive: true })
		const today = new Date().toISOString().slice(0, 10)
		const body = matter.stringify('', {
			id: newNoteId(),
			title,
			tags: [],
			status: 'active',
			created: today,
			updated: today
		})
		// Exclusive creation avoids two concurrent creates choosing one path.
		// Claim the path before writing so the watcher never reports it as external.
		const abs = await uniqueWrite(dir, slugifyFilename(title), body, (candidate) => this.markSelfWrite(candidate))
		const created = this.rel(abs)
		await this.reindexPath(created)
		const meta = await this.metaFor(created)
		this.recordChange(meta)
		return meta
	}

	/** Merge fields into frontmatter; `undefined` removes a field. */
	async updateFrontmatter(relPath: string, patch: Record<string, unknown>): Promise<NoteMeta> {
		return this.serializeWrite(() => this.updateFrontmatterUnlocked(relPath, patch))
	}

	private async updateFrontmatterUnlocked(relPath: string, patch: Record<string, unknown>, record = true): Promise<NoteMeta> {
		const abs = this.abs(relPath)
		// `applyFrontmatter` refuses to change `id`; `withNoteId` upgrades older
		// files that predate persisted identities on their first write.
		const merged = withNoteId(applyFrontmatter(decodeNote(await readFile(abs)), patch), relPath)
		this.markSelfWrite(abs)
		await atomicWrite(abs, merged, 'utf8')
		await this.reindexPath(relPath)
		return this.finish(relPath, record)
	}

	/**
	 * Apply a body and/or frontmatter patch as one logical update: a single
	 * change-feed event, instead of one per step (which would make feed
	 * consumers see the same note change twice for one HTTP PUT).
	 */
	async updateNote(relPath: string, body: string | undefined, patch: Record<string, unknown> | null): Promise<NoteMeta> {
		return this.serializeWrite(async () => {
			// Single-change updates keep their own recording (including the
			// unchanged-body no-op in `writeUnlocked`).
			if (patch === null) return this.writeUnlocked(relPath, body as string)
			if (body === undefined) return this.updateFrontmatterUnlocked(relPath, patch)
			await this.writeUnlocked(relPath, body, false)
			const saved = await this.updateFrontmatterUnlocked(relPath, patch, false)
			this.recordChange(saved)
			return saved
		})
	}

	/** Change the title field and the file name together. */
	async rename(relPath: string, title: string): Promise<NoteMeta> {
		return this.serializeWrite(() => this.renameUnlocked(relPath, title))
	}

	private async renameUnlocked(relPath: string, title: string): Promise<NoteMeta> {
		const from = this.abs(relPath)
		const dir = dirname(from)
		const stem = slugifyFilename(title)
		// Renaming to the current title should update frontmatter in place, not create "-2.md".
		if (stem === basename(from).replace(/\.md$/i, '')) {
			return this.updateFrontmatterUnlocked(relPath, { title })
		}
		// Persist a legacy note's id BEFORE the rename, derived from the old
		// path, so its identity survives the filename change (as move does).
		const raw = decodeNote(await readFile(from))
		const withId = withNoteId(raw, relPath)
		if (withId !== raw) {
			this.markSelfWrite(from)
			await atomicWrite(from, withId, 'utf8')
		}
		const to = await claimUniquePath(dir, stem, (candidate) => this.markSelfWrite(candidate))
		const next = this.rel(to)
		try {
			this.markSelfWrite(from)
			this.markSelfWrite(to)
			await rename(from, to)
		} catch (err) {
			await rm(to, { force: true }).catch(() => {})
			throw err
		}
		try {
			const merged = applyFrontmatter(decodeNote(await readFile(to)), { title })
			await atomicWrite(to, merged, 'utf8')
		} catch (err) {
			// The file moved but the title update failed; surface it — the note
			// is findable at its new path and a retry via rename fixes the title.
			console.error(`[vault] renamed ${relPath} but title update failed`, err)
		}
		this.index.remove(relPath)
		this.metaCache.delete(relPath)
		await this.reindexPath(next)
		return this.finish(next)
	}

	/** Copy a note beside itself with a distinct title and filename. */
	async duplicate(relPath: string): Promise<NoteMeta> {
		return this.serializeWrite(() => this.duplicateUnlocked(relPath))
	}

	private async duplicateUnlocked(relPath: string): Promise<NoteMeta> {
		const abs = this.abs(relPath)
		const meta = await this.metaFor(relPath)
		const parsed = parseNote(decodeNote(await readFile(abs)))
		// A copy is a new note: it must not share the source's identity.
		const copy = { ...parsed.data, id: newNoteId(), title: `${meta.title} (copy)` }
		const content = matter.stringify(parsed.content, copy)
		const to = await uniqueWrite(dirname(abs), `${basename(abs, '.md')}-copy`, content, (candidate) =>
			this.markSelfWrite(candidate)
		)
		const next = this.rel(to)
		await this.reindexPath(next)
		return this.finish(next)
	}

	/** Move a note into the vault's `.trash/`, remembering where it came from. */
	async trash(relPath: string): Promise<string> {
		return this.serializeWrite(() => this.trashUnlocked(relPath))
	}

	private async trashUnlocked(relPath: string): Promise<string> {
		const abs = this.abs(relPath)
		const trashDir = join(this.root, '.trash')
		await mkdir(trashDir, { recursive: true })
		const fromNotebook = dirname(relPath) === '.' ? '' : dirname(relPath)
		const stem = basename(abs).replace(/\.md$/i, '')
		const dest = await claimUniquePath(trashDir, stem, (candidate) => this.markSelfWrite(candidate))
		let markedWritten = false
		try {
			const raw = decodeNote(await readFile(abs))
			const marked = withNoteId(applyFrontmatter(raw, { trashed_from: fromNotebook }), relPath)
			this.markSelfWrite(abs)
			this.markSelfWrite(dest)
			await atomicWrite(abs, marked, 'utf8')
			markedWritten = true
			try {
				await rename(abs, dest)
			} catch (err) {
				// Without rollback the note stays put but claims to be trashed.
				await atomicWrite(abs, raw, 'utf8').catch(() => {})
				throw err
			}
		} catch (err) {
			await rm(dest, { force: true }).catch(() => {})
			if (markedWritten) {
				// Best effort: leave the note unmarked if we can; never mask the original error.
				try {
					const current = decodeNote(await readFile(abs))
					await atomicWrite(abs, withNoteId(applyFrontmatter(current, { trashed_from: undefined }), relPath), 'utf8')
				} catch {
					// best effort only — the original error is what matters
				}
			}
			throw err
		}
		this.index.remove(relPath)
		this.metaCache.delete(relPath)
		const trashedPath = this.rel(dest)
		await this.reindexPath(trashedPath)
		this.recordChange(await this.metaFor(trashedPath), 'trash')
		return trashedPath
	}

	/** Restore one trashed note to the notebook it came from. */
	async restore(relPath: string): Promise<NoteMeta> {
		return this.serializeWrite(() => this.restoreUnlocked(relPath))
	}

	private async restoreUnlocked(relPath: string): Promise<NoteMeta> {
		if (!relPath.startsWith('.trash/')) throw new Error('only trashed notes can be restored')
		const abs = this.abs(relPath)
		const raw = decodeNote(await readFile(abs))
		const parsed = parseNote(raw)
		const original = typeof parsed.data['trashed_from'] === 'string' ? parsed.data['trashed_from'] : ''
		const originalRel = original.replace(/\\/g, '/')
		if (originalRel && originalRel.split('/').some((part) => part === '..')) {
			throw new Error(`invalid original notebook: ${original}`)
		}
		// Reuse the same containment check as every other path.
		const dir = originalRel ? this.abs(originalRel) : this.root
		await mkdir(dir, { recursive: true })
		const to = await claimUniquePath(dir, basename(abs).replace(/\.md$/i, ''), (candidate) =>
			this.markSelfWrite(candidate)
		)
		try {
			const cleared = withNoteId(applyFrontmatter(raw, { trashed_from: undefined }), relPath)
			this.markSelfWrite(abs)
			this.markSelfWrite(to)
			await atomicWrite(abs, cleared, 'utf8')
			try {
				await rename(abs, to)
			} catch (err) {
				// Restore the marker so a later retry still knows the original folder.
				await atomicWrite(abs, raw, 'utf8').catch(() => {})
				throw err
			}
		} catch (err) {
			await rm(to, { force: true }).catch(() => {})
			throw err
		}
		this.index.remove(relPath)
		this.metaCache.delete(relPath)
		const next = this.rel(to)
		await this.reindexPath(next)
		return this.finish(next)
	}

	/** Permanently delete one note from `.trash/`. */
	async deletePermanently(relPath: string): Promise<void> {
		return this.serializeWrite(() => this.deletePermanentlyUnlocked(relPath))
	}

	private async deletePermanentlyUnlocked(relPath: string): Promise<void> {
		if (!relPath.startsWith('.trash/')) throw new Error('only trashed notes can be deleted permanently')
		const abs = this.abs(relPath)
		this.markSelfWrite(abs)
		await rm(abs)
		this.index.remove(relPath)
		this.metaCache.delete(relPath)
		this.recordChange(relPath, 'trash', true)
	}

	/** Delete every note in `.trash/` — not just hide them. */
	async emptyTrash(): Promise<number> {
		return this.serializeWrite(() => this.emptyTrashUnlocked())
	}

	private async emptyTrashUnlocked(): Promise<number> {
		let entries
		try {
			entries = await readdir(join(this.root, '.trash'), { withFileTypes: true })
		} catch (err) {
			if (!isNotFound(err)) console.error('[vault] cannot read .trash', err)
			return 0
		}
		let count = 0
		for (const entry of entries) {
			if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue
			const path = `.trash/${entry.name}`
			this.index.remove(path)
			this.metaCache.delete(path)
			await rm(join(this.root, '.trash', entry.name))
			this.recordChange(path, 'trash', true)
			count++
		}
		return count
	}

	/** Move a note into another notebook, keeping its name unless it collides. */
	async move(relPath: string, notebook: string): Promise<NoteMeta> {
		return this.serializeWrite(() => this.moveUnlocked(relPath, notebook))
	}

	private async moveUnlocked(relPath: string, notebook: string): Promise<NoteMeta> {
		const notebookRel = notebook.replace(/\\/g, '/')
		if (notebookRel && notebookRel.split('/').some((part) => part === '' || part === '..' || part.startsWith('.'))) {
			throw new Error(`invalid notebook: ${notebook}`)
		}
		const currentNotebook = dirname(relPath.replace(/\\/g, '/')) === '.' ? '' : dirname(relPath.replace(/\\/g, '/'))
		if (currentNotebook === notebookRel) return this.metaFor(relPath)
		const dir = notebookRel ? this.abs(notebookRel) : this.root
		await mkdir(dir, { recursive: true })
		const from = this.abs(relPath)
		const to = await claimUniquePath(dir, basename(from).replace(/\.md$/i, ''), (candidate) =>
			this.markSelfWrite(candidate)
		)
		try {
			// Persist an id before moving so an older note's identity survives the
			// filename change instead of being re-derived from the new path.
			const raw = decodeNote(await readFile(from))
			this.markSelfWrite(from)
			await atomicWrite(from, withNoteId(raw, relPath), 'utf8')
			this.markSelfWrite(to)
			await rename(from, to)
		} catch (err) {
			await rm(to, { force: true }).catch(() => {})
			throw err
		}
		this.index.remove(relPath)
		this.metaCache.delete(relPath)
		const next = this.rel(to)
		await this.reindexPath(next)
		return this.finish(next)
	}

	/** Set or clear `pinned` in frontmatter; the body and `updated` stay put. */
	async setPinned(relPath: string, pinned: boolean): Promise<NoteMeta> {
		return this.updateFrontmatter(relPath, { pinned: pinned ? true : undefined })
	}

	/** A note created from a template loses the template-only frontmatter. */
	async createFromTemplate(templatePath: string, notebook: string, title: string): Promise<NoteMeta> {
		const raw = decodeNote(await readFile(this.abs(templatePath)))
		const parsed = parseNote(raw)
		const data = parsed.data as Record<string, unknown>
		delete data['_template']
		const today = new Date().toISOString().slice(0, 10)
		const dir = this.abs(notebook)
		await mkdir(dir, { recursive: true })
		// Write the final content once — creating a blank note and immediately
		// overwriting it doubles the disk I/O and leaves a needless watcher event.
		const content = matter.stringify(parsed.content, {
			...data,
			id: newNoteId(),
			title,
			created: today,
			updated: today,
			status: data['status'] ?? 'active',
			template: templatePath
		})
		const at = await uniqueWrite(dir, slugifyFilename(title), content, (candidate) => this.markSelfWrite(candidate))
		const next = this.rel(at)
		await this.reindexPath(next)
		return this.finish(next)
	}

	/** Fill an existing note from a template, keeping its path and identity. */
	async applyTemplate(relPath: string, templatePath: string): Promise<NoteMeta> {
		return this.serializeWrite(() => this.applyTemplateUnlocked(relPath, templatePath))
	}

	private async applyTemplateUnlocked(relPath: string, templatePath: string): Promise<NoteMeta> {
		const target = this.abs(relPath)
		const template = parseNote(decodeNote(await readFile(this.abs(templatePath))))
		const current = parseNote(decodeNote(await readFile(target)))
		const data: Record<string, unknown> = { ...current.data }
		for (const [key, value] of Object.entries(template.data)) {
			if (key !== '_template' && key !== 'id' && data[key] === undefined) data[key] = value
		}
		ensureNoteId(data, relPath)
		data['template'] = templatePath
		data['updated'] = new Date().toISOString().slice(0, 10)
		this.markSelfWrite(target)
		await atomicWrite(target, matter.stringify(template.content, data), 'utf8')
		await this.reindexPath(relPath)
		return this.finish(relPath)
	}

	/** Write a plan into another project's `.plans/active/` directory. */
	async createPlan(projectDir: string, notePath: string): Promise<string> {
		return this.serializeWrite(() => this.createPlanUnlocked(projectDir, notePath))
	}

	private async createPlanUnlocked(projectDir: string, notePath: string): Promise<string> {
		const root = resolve(projectDir)
		if (!(await stat(root)).isDirectory()) throw new Error(`not a directory: ${projectDir}`)
		const raw = decodeNote(await readFile(this.abs(notePath)))
		const parsed = parseNote(raw)
		delete parsed.data['_template']
		const meta = await this.metaFor(notePath)
		const dir = join(root, '.plans', 'active')
		await mkdir(dir, { recursive: true })
		const slug = meta.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'plan'
		const file = await claimUniquePath(dir, `${new Date().toISOString().slice(0, 10)}-${slug}`)
		const frontmatter = {
			title: meta.title,
			created: new Date().toISOString().slice(0, 10),
			updated: new Date().toISOString().slice(0, 10),
			status: 'active',
			tags: meta.tags
		}
		try {
			await atomicWrite(file, matter.stringify(parsed.content, frontmatter), 'utf8')
		} catch (err) {
			await rm(file, { force: true }).catch(() => {})
			throw err
		}
		return file
	}

	// ── notebooks and tags ───────────────────────────────────────────────────

	private notebookRel(value: string): string {
		const rel = value.replace(/\\/g, '/').replace(/\/+$/, '')
		if (!rel || rel.split('/').some((part) => !part || part === '..' || part.startsWith('.'))) {
			throw new Error(`invalid notebook: ${value}`)
		}
		return rel
	}

	/** Notebooks are folders: creating one is just making the directory. */
	async createNotebook(notebook: string): Promise<string> {
		const rel = this.notebookRel(notebook)
		await mkdir(this.abs(rel), { recursive: true })
		this.recordChange(rel, 'notebook')
		return rel
	}

	/** Rename or nest a notebook, keeping its icon setting and all its notes. */
	async renameNotebook(notebook: string, to: string): Promise<string> {
		return this.serializeWrite(() => this.renameNotebookUnlocked(notebook, to))
	}

	private async renameNotebookUnlocked(notebook: string, to: string): Promise<string> {
		const fromRel = this.notebookRel(notebook)
		const toRel = this.notebookRel(to)
		const from = this.abs(fromRel)
		const toDir = this.abs(toRel)
		if (from === toDir) return toRel
		const st = await stat(from)
		if (!st.isDirectory()) throw new Error(`not a notebook: ${notebook}`)
		await mkdir(dirname(toDir), { recursive: true })
		try {
			await stat(toDir)
			throw new Error(`notebook already exists: ${toRel}`)
		} catch (err) {
			if (!isNotFound(err)) throw err
		}
		const affected = (await this.list()).filter(
			(note) => note.notebook === fromRel || note.notebook.startsWith(`${fromRel}/`)
		)
		// Persist legacy ids under their current paths first, so the folder
		// rename does not silently mint new path-derived identities.
		for (const note of affected) await this.persistNoteId(note.path)
		await rename(from, toDir)
		// Move index entries explicitly; don't rely on watcher events to
		// retire the old paths.
		for (const note of affected) {
			const next = `${toRel}${note.path.slice(fromRel.length)}`
			this.index.remove(note.path)
			this.metaCache.delete(note.path)
			await this.reindexPath(next)
		}
		await this.mutateMeta('notebooks', (icons) => {
			const icon = icons[fromRel]
			if (icon !== undefined) {
				delete icons[fromRel]
				icons[toRel] = icon
			}
		})
		this.recordChange(toRel, 'notebook')
		return toRel
	}

	/** Persist a note's path-derived id in its frontmatter if it has none yet. */
	private async persistNoteId(relPath: string): Promise<void> {
		const abs = this.abs(relPath)
		const raw = decodeNote(await readFile(abs))
		const persisted = withNoteId(raw, relPath)
		if (persisted === raw) return
		this.markSelfWrite(abs)
		await atomicWrite(abs, persisted, 'utf8')
		this.metaCache.delete(relPath)
	}

	/** Delete a notebook: its notes (including descendants) go to trash first. */
	async deleteNotebook(notebook: string): Promise<number> {
		const rel = this.notebookRel(notebook)
		const affected = (await this.list()).filter(
			(note) => note.notebook === rel || note.notebook.startsWith(`${rel}/`)
		)
		const failed: string[] = []
		let trashed = 0
		for (const note of affected) {
			try {
				await this.trash(note.path)
				trashed++
			} catch (err) {
				console.error(`[vault] cannot trash ${note.path} while deleting notebook ${rel}`, err)
				failed.push(note.path)
			}
		}
		if (failed.length > 0) {
			throw new Error(
				`deleteNotebook partially failed: trashed ${trashed}, failed ${failed.length} (${failed.join(', ')})`
			)
		}
		await rm(this.abs(rel), { recursive: true, force: true })
		await this.mutateMeta('notebooks', (icons) => {
			delete icons[rel]
		})
		this.recordChange(rel, 'notebook', true)
		return affected.length
	}

	private async allNotes(): Promise<NoteMeta[]> {
		return [...(await this.list()), ...(await this.listTrash()), ...(await this.listTemplates())]
	}

	/** Tags have no entity file; a color entry makes one visible to the API. */
	async createTag(name: string, color = 'default'): Promise<{ name: string; color: string }> {
		const chosen = await this.mutateMeta('tags', (colors) => {
			const value = colors[name] ?? color
			colors[name] = value
			return value
		})
		this.recordChange('.vault/tags.json', 'tags')
		return { name, color: chosen }
	}

	async setTagColor(name: string, color: string): Promise<void> {
		await this.mutateMeta('tags', (colors) => {
			colors[name] = color
		})
		this.recordChange('.vault/tags.json', 'tags')
	}

	/** Rename a tag across notes and its color entry. Returns notes updated. */
	async renameTag(from: string, to: string): Promise<number> {
		if (from === to) return 0
		let updated = 0
		const failed: string[] = []
		for (const note of await this.allNotes()) {
			if (!note.tags.includes(from)) continue
			try {
				const tags = [...new Set(note.tags.map((tag) => (tag === from ? to : tag)))]
				await this.updateFrontmatter(note.path, { tags })
				updated++
			} catch (err) {
				console.error(`[vault] cannot rename tag ${from} in ${note.path}`, err)
				failed.push(note.path)
			}
		}
		if (failed.length > 0) {
			throw new Error(
				`renameTag partially failed: updated ${updated} note(s), failed ${failed.length} (${failed.join(', ')})`
			)
		}
		await this.mutateMeta('tags', (colors) => {
			const color = colors[from]
			if (color !== undefined) {
				delete colors[from]
				colors[to] = color
			}
		})
		this.recordChange('.vault/tags.json', 'tags')
		return updated
	}

	/** Delete a tag, de-associating it from every note that carries it. */
	async deleteTag(name: string): Promise<number> {
		let updated = 0
		const failed: string[] = []
		for (const note of await this.allNotes()) {
			if (!note.tags.includes(name)) continue
			try {
				await this.updateFrontmatter(note.path, { tags: note.tags.filter((tag) => tag !== name) })
				updated++
			} catch (err) {
				console.error(`[vault] cannot delete tag ${name} in ${note.path}`, err)
				failed.push(note.path)
			}
		}
		if (failed.length > 0) {
			throw new Error(
				`deleteTag partially failed: updated ${updated} note(s), failed ${failed.length} (${failed.join(', ')})`
			)
		}
		await this.mutateMeta('tags', (colors) => {
			delete colors[name]
		})
		this.recordChange('.vault/tags.json', 'tags')
		return updated
	}

	// ── internals ────────────────────────────────────────────────────────────

	private abs(relPath: string): string {
		// Normalize both separators so Windows and POSIX agree on what `..` means.
		const normalized = relPath.replace(/\\/g, '/')
		if (normalized.split('/').includes('..')) {
			throw new Error(`path escapes the vault: ${relPath}`)
		}
		const abs = resolve(this.root, normalized)
		// `sep` (not '/') is required here: resolve() uses platform separators.
		if (abs !== this.root && !abs.startsWith(this.root + sep)) {
			throw new Error(`path escapes the vault: ${relPath}`)
		}
		rejectSymlinks(this.root, normalized)
		return abs
	}

	private rel(absPath: string): string {
		return absPath.slice(this.root.length + 1).replaceAll('\\', '/')
	}

	private async metaFor(relPath: string): Promise<NoteMeta> {
		const abs = this.abs(relPath)
		const [bytes, st] = await Promise.all([readFile(abs), stat(abs)])
		const meta = buildNoteMeta(relPath, decodeNote(bytes), st.birthtime, st.mtime)
		this.metaCache.set(relPath, { mtimeMs: st.mtimeMs, size: st.size, meta })
		return meta
	}

	private async rebuildIndex(): Promise<void> {
		await this.index.rebuild(this.root)
		if (!this.watcher) this.index.clear() // closed while the scan was running
	}

	private async reindexPath(relPath: string): Promise<void> {
		// Only notes belong in full-text search. The watcher also reports other
		// vault files (.vault/*.json, attachments); indexing them would surface
		// non-notes as search hits, with their path standing in for a title.
		if (!relPath.toLowerCase().endsWith('.md') || relPath.startsWith('.vault/')) {
			this.index.remove(relPath)
			return
		}
		try {
			await this.index.update(this.abs(relPath), relPath)
		} catch (err) {
			// A deleted file is a normal watcher event, not an error.
			if (!isNotFound(err)) console.error(`[vault] cannot index ${relPath}`, err)
			this.index.remove(relPath)
		}
	}

	private markSelfWrite(absPath: string): void {
		const now = Date.now()
		// Markers are only read when a matching watcher event arrives, so an
		// untouched path could keep its entry forever. Sweep on every mark.
		for (const [path, at] of this.selfWrites) {
			if (now - at >= SELF_WRITE_WINDOW_MS || path === absPath) this.selfWrites.delete(path)
		}
		this.selfWrites.set(absPath, now)
	}

	private isSelfWrite(absPath: string): boolean {
		const at = this.selfWrites.get(absPath)
		if (at === undefined) return false
		if (Date.now() - at < SELF_WRITE_WINDOW_MS) return true
		this.selfWrites.delete(absPath)
		return false
	}

	private scheduleChange(): void {
		if (!this.watcher) return
		if (this.debounce) clearTimeout(this.debounce)
		this.debounce = setTimeout(() => {
			this.debounce = null
			this.onExternalChange()
		}, CHANGE_DEBOUNCE_MS)
	}

	/** Record watcher-detected external edits in the change feed (in-app ops record themselves). */
	private async recordExternal(rel: string, event: string): Promise<void> {
		if (rel === '.vault/tags.json' || rel === '.vault/notebooks.json') {
			this.recordChange(rel, rel.endsWith('tags.json') ? 'tags' : 'notebook')
			return
		}
		// Directory events are not feed entries: in-app ops already record
		// the notes they create/delete, and per-file events cover external ones.
		if (!rel.toLowerCase().endsWith('.md') || rel.startsWith('.vault/')) return
		if (event === 'unlink') {
			this.recordChange(rel, 'note', true)
			return
		}
		if (event !== 'add' && event !== 'change') return
		try {
			this.recordChange(await this.metaFor(rel))
		} catch (err) {
			// Deleted between event and read, or unparseable — list() reports corrupt notes.
			if (!isNotFound(err)) console.error(`[vault] cannot record external change ${rel}`, err)
		}
	}

	/** Delete leftover atomic-write temp files from a previous crashed run. */
	private async sweepStaleTemps(): Promise<void> {
		const walk = async (rel: string): Promise<void> => {
			let entries
			try {
				entries = await readdir(rel ? join(this.root, rel) : this.root, { withFileTypes: true })
			} catch {
				return
			}
			for (const entry of entries) {
				const child = rel ? `${rel}/${entry.name}` : entry.name
				if (entry.isDirectory()) {
					if (entry.name !== '.git') await walk(child)
				} else if (entry.isFile() && TEMP_FILE.test(entry.name)) {
					await rm(join(this.root, child), { force: true }).catch(() => {})
				}
			}
		}
		await walk('')
	}
}
