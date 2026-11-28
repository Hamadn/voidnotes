import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { atomicWrite, isNotFound } from './fs'
import { DEFAULT_KEYMAP, parseKeymap, type Keymap } from '../shared/keymap'

const SELF_WRITE_WINDOW_MS = 2000

/**
 * Keep the user's bindings and overrides, but add defaults introduced in
 * later versions. Otherwise an old keys.json silently loses new shortcuts.
 */
function mergeDefaults(user: Keymap): Keymap {
	const merged: Keymap = {}
	for (const [selector, defaults] of Object.entries(DEFAULT_KEYMAP)) {
		merged[selector] = { ...defaults, ...user[selector] }
	}
	for (const [selector, bindings] of Object.entries(user)) {
		if (!(selector in merged)) merged[selector] = { ...bindings }
	}
	return merged
}

/**
 * Owns the user's keys.json: creates it on first run, reloads it when it
 * changes on disk (it is meant to be edited by hand), and broadcasts it.
 */
export class KeymapStore {
	private current: Keymap = structuredClone(DEFAULT_KEYMAP)
	private watcher: FSWatcher | null = null
	private listeners = new Set<(keymap: Keymap) => void>()
	private selfWriteAt = 0

	constructor(private readonly file: string) {}

	get path(): string {
		return this.file
	}

	get(): Keymap {
		return this.current
	}

	async open(): Promise<void> {
		let raw: string | null = null
		try {
			raw = await readFile(this.file, 'utf8')
		} catch (err) {
			if (isNotFound(err)) {
				// first run — write the documented defaults
				await this.write(DEFAULT_KEYMAP)
			} else {
				// A permission or I/O error must never replace the user's file.
				console.error('[keymap] could not read', this.file, err)
			}
		}
		if (raw !== null) {
			try {
				const user = parseKeymap(raw)
				const merged = mergeDefaults(user)
				this.current = merged
				if (JSON.stringify(merged) !== JSON.stringify(user)) await this.write(merged)
			} catch (err) {
				// keep the last good map; the file stays untouched for editing
				console.error('[keymap] invalid keys.json, keeping the previous map', err)
			}
		}
		this.watcher = watch(this.file, { ignoreInitial: true })
		this.watcher.on('change', () => {
			if (Date.now() - this.selfWriteAt < SELF_WRITE_WINDOW_MS) return
			void this.reload().catch((err: unknown) => console.error('[keymap] reload failed', err))
		})
	}

	close(): void {
		void this.watcher?.close().catch((err: unknown) => console.error('[keymap] watcher close failed', err))
		this.watcher = null
	}

	onChange(listener: (keymap: Keymap) => void): () => void {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	async reset(): Promise<Keymap> {
		await this.write(DEFAULT_KEYMAP)
		this.current = structuredClone(DEFAULT_KEYMAP)
		this.emit()
		return this.current
	}

	private async reload(): Promise<void> {
		try {
			const user = parseKeymap(await readFile(this.file, 'utf8'))
			const merged = mergeDefaults(user)
			this.current = merged
			if (JSON.stringify(merged) !== JSON.stringify(user)) await this.write(merged)
			this.emit()
		} catch (err) {
			// invalid edit — keep the previous map until the user fixes it
			console.error('[keymap] invalid edit, keeping the previous map', err)
		}
	}

	private emit(): void {
		for (const listener of this.listeners) listener(this.current)
	}

	private async write(keymap: Keymap): Promise<void> {
		await mkdir(dirname(this.file), { recursive: true })
		this.selfWriteAt = Date.now()
		await atomicWrite(this.file, JSON.stringify(keymap, null, '\t') + '\n', 'utf8')
	}
}
