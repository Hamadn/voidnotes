import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { atomicWrite, isNotFound } from './fs'
import type { DraftInfo } from '../shared/types'

interface DraftRecord extends DraftInfo {
	body: string
	vault: string
}

/**
 * Short-lived crash-recovery drafts, kept outside the vault in userData.
 * Paths are hashed so a note path can never become a file path, and every
 * record is written atomically with owner-only permissions.
 * Drafts are scoped to the vault they were saved in (the getter supplies the
 * current vault root): the same relative path in another vault must never
 * restore this vault's body. Records written before scoping existed have no
 * vault and are never listed.
 */
export class DraftJournal {
	constructor(
		private dir: string,
		private vaultRoot: () => string = () => ''
	) {}

	private currentVault(): string {
		const root = this.vaultRoot()
		return root ? resolve(root) : ''
	}

	private fileFor(path: string): string {
		const hash = createHash('sha256').update(`${this.currentVault()}\n${path}`).digest('hex').slice(0, 24)
		return join(this.dir, `${hash}.json`)
	}

	async save(path: string, body: string): Promise<void> {
		await mkdir(this.dir, { recursive: true, mode: 0o700 })
		const record: DraftRecord = { path, body, vault: this.currentVault(), updated: new Date().toISOString() }
		await atomicWrite(this.fileFor(path), JSON.stringify(record), 'utf8')
	}

	async list(): Promise<DraftInfo[]> {
		let entries
		try {
			entries = await readdir(this.dir, { withFileTypes: true })
		} catch (err) {
			if (isNotFound(err)) return []
			throw err
		}
		const out: DraftInfo[] = []
		// Drafts are short-lived crash recovery: prune anything older than 30 days.
		const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000
		for (const entry of entries) {
			if (!entry.isFile() || !entry.name.endsWith('.json')) continue
			try {
				const record = JSON.parse(await readFile(join(this.dir, entry.name), 'utf8')) as DraftRecord
				if (typeof record.path !== 'string' || typeof record.body !== 'string' || typeof record.updated !== 'string') continue
				if (record.vault !== this.currentVault()) continue
				const updatedMs = Date.parse(record.updated)
				if (!Number.isNaN(updatedMs) && updatedMs < cutoff) {
					await rm(join(this.dir, entry.name), { force: true }).catch(() => {})
					continue
				}
				out.push({ path: record.path, updated: record.updated })
			} catch (err) {
				console.error('[drafts] skipping unreadable draft', entry.name, err)
			}
		}
		return out.sort((a, b) => b.updated.localeCompare(a.updated))
	}

	async read(path: string): Promise<string> {
		const record = JSON.parse(await readFile(this.fileFor(path), 'utf8')) as DraftRecord
		if (typeof record.body !== 'string' || record.path !== path || record.vault !== this.currentVault()) {
			throw new Error(`invalid draft for ${path}`)
		}
		return record.body
	}

	async clear(path: string): Promise<void> {
		try {
			await rm(this.fileFor(path))
		} catch (err) {
			if (!isNotFound(err)) throw err
		}
	}
}
