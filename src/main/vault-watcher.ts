import { watch, type FSWatcher } from 'chokidar'

const SELF_WRITE_WINDOW_MS = 2000
const CHANGE_DEBOUNCE_MS = 150

export interface WatcherHooks {
	/** A non-self change landed on disk: reindex/record it (store-owned). */
	onExternal: (rel: string, event: string) => void
	/** Debounced burst of external changes settled: notify the renderer. */
	onChanged: () => void
}

/**
 * Filesystem watcher for one vault. Owns the chokidar instance, the
 * self-write suppression markers (in-app writes already reindex and
 * record synchronously, so their watcher echo must be dropped), and the
 * change-notification debounce. What an external change *means* (index,
 * feed) stays with the store via hooks.
 */
export class VaultWatcher {
	private watcher: FSWatcher | null = null
	/** Absolute paths the app itself just wrote — their watcher events are ours. */
	private selfWrites = new Map<string, number>()
	private debounce: ReturnType<typeof setTimeout> | null = null

	constructor(
		private root: string,
		private hooks: WatcherHooks
	) {}

	get running(): boolean {
		return this.watcher !== null
	}

	start(): void {
		if (this.watcher) return
		this.watcher = watch(this.root, {
			ignoreInitial: true,
			// Only .trash and .vault matter to the app. .git and other dot-dirs
			// are invisible on purpose, including a vault nested in a dot-dir.
			ignored: (candidate: string) => {
				const rel = this.relOf(candidate)
				return rel.split('/').some((part) =>
					part.startsWith('.') && part !== '.trash' && part !== '.vault'
				)
			}
		})
		this.watcher.on('all', (event, absPath) => {
			if (!this.watcher || this.isSelfWrite(absPath)) return
			this.hooks.onExternal(this.relOf(absPath), event)
			this.schedule()
		})
	}

	/** Drop any pending change notification (vault closing). */
	cancelPending(): void {
		if (this.debounce) {
			clearTimeout(this.debounce)
			this.debounce = null
		}
	}

	async stop(): Promise<void> {
		const watcher = this.watcher
		this.watcher = null
		this.selfWrites.clear()
		await watcher?.close()
	}

	markSelfWrite(absPath: string): void {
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

	private schedule(): void {
		if (!this.watcher) return
		if (this.debounce) clearTimeout(this.debounce)
		this.debounce = setTimeout(() => {
			this.debounce = null
			this.hooks.onChanged()
		}, CHANGE_DEBOUNCE_MS)
	}

	private relOf(absPath: string): string {
		return absPath.slice(this.root.length + 1).replaceAll('\\', '/')
	}
}
