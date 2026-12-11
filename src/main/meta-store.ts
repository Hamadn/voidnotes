import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { atomicWrite, isNotFound, quarantineCorrupt } from './fs'

export type MetaKind = 'tags' | 'notebooks'

/**
 * `.vault/*.json` meta maps (tag colors, notebook icons). Reads tolerate a
 * missing file as empty and quarantine a corrupt one instead of letting
 * the next write overwrite the only copy. Writes are serialized because
 * every update is read-modify-write; callers own feed recording, this
 * store only persists.
 */
export class VaultMetaStore {
	private queue: Promise<unknown> = Promise.resolve()

	constructor(
		private root: string,
		private markSelfWrite: (file: string) => void
	) {}

	/** Serialize read-modify-write of a meta map. */
	private serialize<T>(fn: () => Promise<T>): Promise<T> {
		const run = this.queue.then(fn, fn)
		this.queue = run.then(() => undefined, () => undefined)
		return run
	}

	/** Resolve once every queued meta write has landed (vault close). */
	async drained(): Promise<void> {
		await this.queue
	}

	async read(kind: MetaKind): Promise<Record<string, string>> {
		return this.readUnlocked(kind)
	}

	private async readUnlocked(kind: MetaKind): Promise<Record<string, string>> {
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

	private async writeUnlocked(kind: MetaKind, values: Record<string, string>): Promise<void> {
		const dir = join(this.root, '.vault')
		await mkdir(dir, { recursive: true })
		const file = join(dir, `${kind}.json`)
		this.markSelfWrite(file)
		await atomicWrite(file, JSON.stringify(values, null, '\t') + '\n', 'utf8')
	}

	async write(kind: MetaKind, values: Record<string, string>): Promise<void> {
		await this.serialize(() => this.writeUnlocked(kind, values))
	}

	/** Serialized read-modify-write; `fn` mutates and may return a value. */
	async mutate<T>(kind: MetaKind, fn: (values: Record<string, string>) => T): Promise<T> {
		return this.serialize(async () => {
			const values = await this.readUnlocked(kind)
			const result = fn(values)
			await this.writeUnlocked(kind, values)
			return result
		})
	}
}
