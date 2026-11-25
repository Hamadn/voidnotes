import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { resolve } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import matter from 'gray-matter'
import { buildNoteMeta, scanDirectory, scanVault, slugifyFilename, uniquePath } from './notes'
import type { NoteMeta } from '../shared/types'

const SELF_WRITE_WINDOW_MS = 2000
const CHANGE_DEBOUNCE_MS = 150

/** Owns one open vault: scans, note operations, and the external-edit watcher. */
export class VaultStore {
	private root: string
	private watcher: FSWatcher | null = null
	/** Absolute paths main itself just wrote — their watcher events are ours. */
	private selfWrites = new Map<string, number>()
	private debounce: ReturnType<typeof setTimeout> | null = null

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
		this.watcher = watch(this.root, {
			ignoreInitial: true,
			ignored: /(^|[/\\])\./ // dot-dirs: .trash, .git, …
		})
		this.watcher.on('all', (_event, absPath) => {
			if (this.isSelfWrite(absPath)) return
			this.scheduleChange()
		})
	}

	close(): void {
		return void this.watcher?.close()
	}

	// ── operations ───────────────────────────────────────────────────────────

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

	async read(relPath: string): Promise<string> {
		return readFile(this.abs(relPath), 'utf8')
	}

	/**
	 * Replace a note's body, preserving its frontmatter and bumping `updated`.
	 * The editor edits the body only; frontmatter stays canonical here.
	 */
	async write(relPath: string, body: string): Promise<NoteMeta> {
		const abs = this.abs(relPath)
		let frontmatter: Record<string, unknown> = {}
		try {
			const raw = await readFile(abs, 'utf8')
			frontmatter = matter(raw).data
		} catch {
			// file vanished (trashed/renamed externally) — recreate with fresh frontmatter
		}
		frontmatter['updated'] = new Date().toISOString().slice(0, 10)
		this.markSelfWrite(abs) // before the write: no watcher event can precede the mark
		await writeFile(abs, matter.stringify(body, frontmatter), 'utf8')
		return this.metaFor(this.rel(abs))
	}

	/** Create a note in `notebook` (relative dir, '' = vault root). */
	async create(notebook: string, title: string): Promise<NoteMeta> {
		const dir = notebook ? join(this.root, notebook) : this.root
		await mkdir(dir, { recursive: true })
		const abs = await uniquePath(dir, slugifyFilename(title))
		const today = new Date().toISOString().slice(0, 10)
		const body = matter.stringify('', {
			title,
			tags: [],
			status: 'active',
			created: today,
			updated: today
		})
		await writeFile(abs, body, 'utf8')
		this.markSelfWrite(abs)
		return this.metaFor(this.rel(abs))
	}

	/** Move a note into the vault's `.trash/` directory. */
	async trash(relPath: string): Promise<void> {
		const abs = this.abs(relPath)
		const trashDir = join(this.root, '.trash')
		await mkdir(trashDir, { recursive: true })
		const stem = basename(abs).replace(/\.md$/i, '')
		const dest = await uniquePath(trashDir, stem)
		await rename(abs, dest)
		this.markSelfWrite(abs)
		this.markSelfWrite(dest)
	}

	/** Set or clear `pinned` in frontmatter; the body and `updated` stay put. */
	async setPinned(relPath: string, pinned: boolean): Promise<NoteMeta> {
		const abs = this.abs(relPath)
		const parsed = matter(await readFile(abs, 'utf8'))
		if (pinned) parsed.data['pinned'] = true
		else delete parsed.data['pinned']
		this.markSelfWrite(abs)
		await writeFile(abs, matter.stringify(parsed.content, parsed.data), 'utf8')
		return this.metaFor(relPath)
	}

	/** Move a note into another notebook, keeping its name unless it collides. */
	async move(relPath: string, notebook: string): Promise<NoteMeta> {
		if (notebook && notebook.split('/').some((part) => part === '' || part === '..')) {
			throw new Error(`invalid notebook: ${notebook}`)
		}
		const dir = notebook ? join(this.root, notebook) : this.root
		await mkdir(dir, { recursive: true })
		const from = this.abs(relPath)
		const to = await uniquePath(dir, basename(from).replace(/\.md$/i, ''))
		if (from === to) return this.metaFor(relPath)
		await rename(from, to)
		this.markSelfWrite(from)
		this.markSelfWrite(to)
		return this.metaFor(this.rel(to))
	}

	// ── internals ────────────────────────────────────────────────────────────

	private abs(relPath: string): string {
		const abs = resolve(this.root, relPath)
		if (abs !== this.root && !abs.startsWith(this.root + '/')) {
			throw new Error(`path escapes the vault: ${relPath}`)
		}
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

	private markSelfWrite(absPath: string): void {
		this.selfWrites.set(absPath, Date.now())
	}

	private isSelfWrite(absPath: string): boolean {
		const at = this.selfWrites.get(absPath)
		if (at === undefined) return false
		if (Date.now() - at < SELF_WRITE_WINDOW_MS) return true
		this.selfWrites.delete(absPath)
		return false
	}

	private scheduleChange(): void {
		if (this.debounce) clearTimeout(this.debounce)
		this.debounce = setTimeout(() => {
			this.debounce = null
			this.onExternalChange()
		}, CHANGE_DEBOUNCE_MS)
	}
}
