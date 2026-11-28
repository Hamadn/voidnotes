import { mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import matter from 'gray-matter'
import { atomicWrite, isNotFound, rejectSymlinks } from './fs'
import {
	applyFrontmatter,
	buildNoteMeta,
	scanDirectory,
	scanFull,
	scanVault,
	searchableText,
	slugifyFilename,
	uniquePath,
	uniqueWrite
} from './notes'
import type { NoteMeta } from '../shared/types'

const SELF_WRITE_WINDOW_MS = 2000
const CHANGE_DEBOUNCE_MS = 150

/** CodeMirror edits with LF; an untouched CRLF note must still count as unchanged. */
function sameBody(a: string, b: string): boolean {
	return a.replace(/\r\n?/g, '\n') === b.replace(/\r\n?/g, '\n')
}

/** Owns one open vault: scans, note operations, search index and the watcher. */
export class VaultStore {
	private root: string
	private watcher: FSWatcher | null = null
	/** Absolute paths main itself just wrote — their watcher events are ours. */
	private selfWrites = new Map<string, number>()
	private debounce: ReturnType<typeof setTimeout> | null = null
	/** The only state kept purely in memory, rebuilt from disk on open. */
	private index = new Map<string, string>()

	constructor(
		root: string,
		private onExternalChange: () => void
	) {
		this.root = resolve(root)
	}

	get path(): string {
		return this.root
	}

	open(): void {
		void this.rebuildIndex().catch((err: unknown) => console.error('[vault] index rebuild failed', err))
		this.watcher = watch(this.root, {
			ignoreInitial: true,
			ignored: /(^|[/\\])\./ // dot-dirs: .trash, .git, …
		})
		this.watcher.on('all', (_event, absPath) => {
			if (!this.watcher || this.isSelfWrite(absPath)) return
			void this.reindexPath(this.rel(absPath)).catch((err: unknown) => console.error('[vault] reindex failed', err))
			this.scheduleChange()
		})
	}

	async close(): Promise<void> {
		if (this.debounce) {
			clearTimeout(this.debounce)
			this.debounce = null
		}
		const watcher = this.watcher
		this.watcher = null
		this.selfWrites.clear()
		this.index.clear()
		await watcher?.close()
	}

	// ── listing and search ──────────────────────────────────────────────────

	async list(): Promise<NoteMeta[]> {
		return scanVault(this.root)
	}

	/** Notes moved out of the vault into `.trash/`. */
	async listTrash(): Promise<NoteMeta[]> {
		return scanDirectory(this.root, '.trash')
	}

	/** Template files kept in `.vault/templates/` (may not exist yet). */
	async listTemplates(): Promise<NoteMeta[]> {
		return scanDirectory(this.root, '.vault/templates')
	}

	/** Tag colors and notebook icons live in small JSON files under `.vault/`. */
	async readMeta(kind: 'tags' | 'notebooks'): Promise<Record<string, string>> {
		try {
			const parsed: unknown = JSON.parse(await readFile(join(this.root, '.vault', `${kind}.json`), 'utf8'))
			if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
			return Object.fromEntries(
				Object.entries(parsed).filter(([, value]) => typeof value === 'string')
			) as Record<string, string>
		} catch (err) {
			if (!isNotFound(err)) console.error(`[vault] cannot read .vault/${kind}.json`, err)
			return {}
		}
	}

	async writeMeta(kind: 'tags' | 'notebooks', values: Record<string, string>): Promise<void> {
		const dir = join(this.root, '.vault')
		await mkdir(dir, { recursive: true })
		await atomicWrite(join(dir, `${kind}.json`), JSON.stringify(values, null, '\t') + '\n', 'utf8')
	}

	/** Full-text search over title + body; every term must be present. */
	async search(query: string): Promise<NoteMeta[]> {
		const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
		if (terms.length === 0) return []
		const hits = new Set(
			[...this.index]
				.filter(([, text]) => terms.every((term) => text.includes(term)))
				.map(([path]) => path)
		)
		const notes = [...(await this.list()), ...(await this.listTrash())]
		return notes.filter((note) => hits.has(note.path))
	}

	async read(relPath: string): Promise<string> {
		return readFile(this.abs(relPath), 'utf8')
	}

	// ── note operations ─────────────────────────────────────────────────────

	/**
	 * Replace a note's body, preserving its frontmatter and bumping `updated`.
	 * The editor edits the body only; frontmatter stays canonical here.
	 */
	async write(relPath: string, body: string): Promise<NoteMeta> {
		const abs = this.abs(relPath)
		let frontmatter: Record<string, unknown> = {}
		try {
			const raw = await readFile(abs, 'utf8')
			const parsed = matter(raw)
			frontmatter = parsed.data
			// A save with an unchanged body must not rewrite the file or bump `updated`.
			if (sameBody(parsed.content, body)) return this.metaFor(relPath)
		} catch (err) {
			// Only a missing file may be recreated. A parse or permission error
			// must never turn into an overwrite of the note we failed to read.
			if (!isNotFound(err)) throw err
		}
		frontmatter['updated'] = new Date().toISOString().slice(0, 10)
		this.markSelfWrite(abs)
		await atomicWrite(abs, matter.stringify(body, frontmatter), 'utf8')
		await this.reindexPath(relPath)
		return this.metaFor(relPath)
	}

	/** Replace a file's raw contents (used by history restore), keeping the index fresh. */
	async writeRaw(relPath: string, raw: string): Promise<NoteMeta> {
		const abs = this.abs(relPath)
		this.markSelfWrite(abs)
		await atomicWrite(abs, raw, 'utf8')
		await this.reindexPath(relPath)
		return this.metaFor(relPath)
	}

	/** Create a note in `notebook` (relative dir, '' = vault root). */
	async create(notebook: string, title: string): Promise<NoteMeta> {
		const dir = this.abs(notebook)
		await mkdir(dir, { recursive: true })
		const today = new Date().toISOString().slice(0, 10)
		const body = matter.stringify('', {
			title,
			tags: [],
			status: 'active',
			created: today,
			updated: today
		})
		// Exclusive creation avoids two concurrent creates choosing one path.
		// Claim the path before writing so the watcher never reports it as external.
		const abs = await uniqueWrite(dir, slugifyFilename(title), body, (candidate) => this.markSelfWrite(candidate))
		await this.reindexPath(this.rel(abs))
		return this.metaFor(this.rel(abs))
	}

	/** Merge fields into frontmatter; `undefined` removes a field. */
	async updateFrontmatter(relPath: string, patch: Record<string, unknown>): Promise<NoteMeta> {
		const abs = this.abs(relPath)
		this.markSelfWrite(abs)
		await atomicWrite(abs, applyFrontmatter(await readFile(abs, 'utf8'), patch), 'utf8')
		await this.reindexPath(relPath)
		return this.metaFor(relPath)
	}

	/** Change the title field and the file name together. */
	async rename(relPath: string, title: string): Promise<NoteMeta> {
		const from = this.abs(relPath)
		const dir = dirname(from)
		const stem = slugifyFilename(title)
		// Renaming to the current title should update frontmatter in place, not create "-2.md".
		if (stem === basename(from).replace(/\.md$/i, '')) {
			return this.updateFrontmatter(relPath, { title })
		}
		const to = await uniquePath(dir, stem)
		this.markSelfWrite(from)
		this.markSelfWrite(to)
		await rename(from, to)
		await atomicWrite(to, applyFrontmatter(await readFile(to, 'utf8'), { title }), 'utf8')
		this.index.delete(relPath)
		const next = this.rel(to)
		await this.reindexPath(next)
		return this.metaFor(next)
	}

	/** Copy a note beside itself with a distinct title and filename. */
	async duplicate(relPath: string): Promise<NoteMeta> {
		const abs = this.abs(relPath)
		const meta = await this.metaFor(relPath)
		const content = applyFrontmatter(await readFile(abs, 'utf8'), { title: `${meta.title} (copy)` })
		const to = await uniqueWrite(dirname(abs), `${basename(abs, '.md')}-copy`, content, (candidate) =>
			this.markSelfWrite(candidate)
		)
		const next = this.rel(to)
		await this.reindexPath(next)
		return this.metaFor(next)
	}

	/** Move a note into the vault's `.trash/`, remembering where it came from. */
	async trash(relPath: string): Promise<void> {
		const abs = this.abs(relPath)
		const trashDir = join(this.root, '.trash')
		await mkdir(trashDir, { recursive: true })
		const fromNotebook = dirname(relPath) === '.' ? '' : dirname(relPath)
		const stem = basename(abs).replace(/\.md$/i, '')
		const dest = await uniquePath(trashDir, stem)
		const raw = await readFile(abs, 'utf8')
		const marked = applyFrontmatter(raw, { trashed_from: fromNotebook })
		this.markSelfWrite(abs)
		this.markSelfWrite(dest)
		await atomicWrite(abs, marked, 'utf8')
		try {
			await rename(abs, dest)
		} catch (err) {
			// Without rollback the note stays put but claims to be trashed.
			await atomicWrite(abs, raw, 'utf8')
			throw err
		}
		this.index.delete(relPath)
		await this.reindexPath(this.rel(dest))
	}

	/** Restore one trashed note to the notebook it came from. */
	async restore(relPath: string): Promise<NoteMeta> {
		if (!relPath.startsWith('.trash/')) throw new Error('only trashed notes can be restored')
		const abs = this.abs(relPath)
		const raw = await readFile(abs, 'utf8')
		const parsed = matter(raw)
		const original = typeof parsed.data['trashed_from'] === 'string' ? parsed.data['trashed_from'] : ''
		const originalRel = original.replace(/\\/g, '/')
		if (originalRel && originalRel.split('/').some((part) => part === '..')) {
			throw new Error(`invalid original notebook: ${original}`)
		}
		// Reuse the same containment check as every other path.
		const dir = originalRel ? this.abs(originalRel) : this.root
		await mkdir(dir, { recursive: true })
		const to = await uniquePath(dir, basename(abs).replace(/\.md$/i, ''))
		const cleared = applyFrontmatter(raw, { trashed_from: undefined })
		this.markSelfWrite(abs)
		this.markSelfWrite(to)
		await atomicWrite(abs, cleared, 'utf8')
		try {
			await rename(abs, to)
		} catch (err) {
			// Restore the marker so a later retry still knows the original folder.
			await atomicWrite(abs, raw, 'utf8')
			throw err
		}
		this.index.delete(relPath)
		const next = this.rel(to)
		await this.reindexPath(next)
		return this.metaFor(next)
	}

	/** Delete every note in `.trash/` — not just hide them. */
	async emptyTrash(): Promise<number> {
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
			this.index.delete(`.trash/${entry.name}`)
			await rm(join(this.root, '.trash', entry.name))
			count++
		}
		return count
	}

	/** Move a note into another notebook, keeping its name unless it collides. */
	async move(relPath: string, notebook: string): Promise<NoteMeta> {
		const notebookRel = notebook.replace(/\\/g, '/')
		if (notebookRel && notebookRel.split('/').some((part) => part === '' || part === '..')) {
			throw new Error(`invalid notebook: ${notebook}`)
		}
		const dir = notebookRel ? this.abs(notebookRel) : this.root
		await mkdir(dir, { recursive: true })
		const from = this.abs(relPath)
		const to = await uniquePath(dir, basename(from).replace(/\.md$/i, ''))
		if (from === to) return this.metaFor(relPath)
		this.markSelfWrite(from)
		this.markSelfWrite(to)
		await rename(from, to)
		this.index.delete(relPath)
		const next = this.rel(to)
		await this.reindexPath(next)
		return this.metaFor(next)
	}

	/** Set or clear `pinned` in frontmatter; the body and `updated` stay put. */
	async setPinned(relPath: string, pinned: boolean): Promise<NoteMeta> {
		return this.updateFrontmatter(relPath, { pinned: pinned ? true : undefined })
	}

	/** A note created from a template loses the template-only frontmatter. */
	async createFromTemplate(templatePath: string, notebook: string, title: string): Promise<NoteMeta> {
		const raw = await readFile(this.abs(templatePath), 'utf8')
		const parsed = matter(raw)
		delete parsed.data['_template']
		const today = new Date().toISOString().slice(0, 10)
		const dir = this.abs(notebook)
		await mkdir(dir, { recursive: true })
		// Write the final content once — creating a blank note and immediately
		// overwriting it doubles the disk I/O and leaves a needless watcher event.
		const content = matter.stringify(parsed.content, {
			...parsed.data,
			title,
			created: today,
			updated: today,
			status: parsed.data['status'] ?? 'active',
			template: templatePath
		})
		const at = await uniqueWrite(dir, slugifyFilename(title), content, (candidate) => this.markSelfWrite(candidate))
		const next = this.rel(at)
		await this.reindexPath(next)
		return this.metaFor(next)
	}

	/** Fill an existing note from a template, keeping its path and identity. */
	async applyTemplate(relPath: string, templatePath: string): Promise<NoteMeta> {
		const target = this.abs(relPath)
		const template = matter(await readFile(this.abs(templatePath), 'utf8'))
		const current = matter(await readFile(target, 'utf8'))
		const data: Record<string, unknown> = { ...current.data }
		for (const [key, value] of Object.entries(template.data)) {
			if (key !== '_template' && data[key] === undefined) data[key] = value
		}
		data['template'] = templatePath
		data['updated'] = new Date().toISOString().slice(0, 10)
		this.markSelfWrite(target)
		await atomicWrite(target, matter.stringify(template.content, data), 'utf8')
		await this.reindexPath(relPath)
		return this.metaFor(relPath)
	}

	/** Write a plan into another project's `.plans/active/` directory. */
	async createPlan(projectDir: string, notePath: string): Promise<string> {
		const root = resolve(projectDir)
		if (!(await stat(root)).isDirectory()) throw new Error(`not a directory: ${projectDir}`)
		const raw = await readFile(this.abs(notePath), 'utf8')
		const parsed = matter(raw)
		delete parsed.data['_template']
		const meta = await this.metaFor(notePath)
		const dir = join(root, '.plans', 'active')
		await mkdir(dir, { recursive: true })
		const slug = meta.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'plan'
		const file = await uniquePath(dir, `${new Date().toISOString().slice(0, 10)}-${slug}`)
		const frontmatter = {
			title: meta.title,
			created: new Date().toISOString().slice(0, 10),
			updated: new Date().toISOString().slice(0, 10),
			status: 'active',
			tags: meta.tags
		}
		await atomicWrite(file, matter.stringify(parsed.content, frontmatter), 'utf8')
		return file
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
		const [raw, st] = await Promise.all([readFile(abs, 'utf8'), stat(abs)])
		return buildNoteMeta(relPath, raw, st.birthtime, st.mtime)
	}

	private async rebuildIndex(): Promise<void> {
		const entries = await scanFull(this.root)
		if (!this.watcher) return // closed while the scan was running
		this.index = new Map(entries.map((entry) => [entry.path, entry.text]))
	}

	private async reindexPath(relPath: string): Promise<void> {
		try {
			const parsed = matter(await readFile(this.abs(relPath), 'utf8'))
			const title = typeof parsed.data['title'] === 'string' ? parsed.data['title'] : relPath
			// scanFull() lowercases indexed text; in-app edits must do the same.
			this.index.set(relPath, `${title} ${searchableText(parsed.content)}`.toLowerCase())
		} catch (err) {
			console.error(`[vault] cannot index ${relPath}`, err)
			this.index.delete(relPath)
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
}
