import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { atomicCopy, rejectSymlinks } from './fs'
import type { BackupInfo } from '../shared/types'

/** Keep at most this many snapshots per vault area. */
const KEEP = 10

interface ManifestEntry {
	path: string
	size?: number
	sha256?: string
}

interface Manifest {
	id: string
	createdAt: string
	files: ManifestEntry[]
}

function backupId(): string {
	return `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`
}

/** Collect backup-eligible vault-relative files: notes anywhere, `assets/`, plus all of `.vault/`. */
async function eligibleFiles(root: string): Promise<string[]> {
	const out: string[] = []
	async function walk(rel: string): Promise<void> {
		let entries
		try {
			entries = await readdir(join(root, rel), { withFileTypes: true })
		} catch {
			return
		}
		for (const entry of entries) {
			if (entry.isSymbolicLink()) continue
			const child = rel ? `${rel}/${entry.name}` : entry.name
			if (entry.isDirectory()) {
				// Dot-directories are vault internals, except `.vault/` itself
				// (metadata + templates) which is exactly what a restore needs.
				const isVaultMetaRoot = rel === '' && entry.name === '.vault'
				if (entry.name.startsWith('.') && !isVaultMetaRoot && rel !== '.vault') continue
				await walk(child)
			} else if (entry.isFile()) {
				const underVaultMeta = child.startsWith('.vault/')
				const underAssets = child.startsWith('assets/')
				if (underVaultMeta || underAssets || (!entry.name.startsWith('.') && entry.name.toLowerCase().endsWith('.md'))) {
					out.push(child)
				}
			}
		}
	}
	await walk('')
	return out.sort()
}

async function writeManifest(dir: string, manifest: Manifest): Promise<void> {
	await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, '\t') + '\n', { mode: 0o600 })
}

async function readManifest(dir: string): Promise<Manifest | null> {
	try {
		const parsed: unknown = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'))
		if (!parsed || typeof parsed !== 'object') return null
		const record = parsed as Record<string, unknown>
		if (typeof record['id'] !== 'string' || !Array.isArray(record['files'])) return null
		const files: ManifestEntry[] = []
		for (const entry of record['files']) {
			if (typeof entry === 'string') {
				files.push({ path: entry })
			} else if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>)['path'] === 'string') {
				const e = entry as Record<string, unknown>
				files.push({
					path: e['path'] as string,
					...(typeof e['size'] === 'number' ? { size: e['size'] } : {}),
					...(typeof e['sha256'] === 'string' ? { sha256: e['sha256'] } : {})
				})
			}
		}
		return {
			id: record['id'],
			createdAt: typeof record['createdAt'] === 'string' ? record['createdAt'] : '',
			files
		}
	} catch {
		return null
	}
}

/** Snapshot every note (and `.vault/` metadata + `assets/`) into `<backupsRoot>/<id>/`, 0600 throughout. */
export async function createBackup(vaultRoot: string, backupsRoot: string): Promise<BackupInfo> {
	const id = backupId()
	const dest = join(backupsRoot, id)
	// Stage beside the final dir and rename into place: a crash mid-backup
	// never leaves a half-written snapshot masquerading as a complete one.
	const staging = join(backupsRoot, `.staging-${id}`)
	await mkdir(staging, { recursive: true, mode: 0o700 })
	try {
		const files = await eligibleFiles(vaultRoot)
		const entries: ManifestEntry[] = []
		for (const rel of files) {
			const content = await readFile(join(vaultRoot, rel))
			const target = join(staging, rel)
			await mkdir(dirname(target), { recursive: true, mode: 0o700 })
			await writeFile(target, content, { mode: 0o600 })
			entries.push({
				path: rel,
				size: content.length,
				sha256: createHash('sha256').update(content).digest('hex')
			})
		}
		const manifest: Manifest = { id, createdAt: new Date().toISOString(), files: entries }
		await writeManifest(staging, manifest)
		await rename(staging, dest)
		await pruneBackups(backupsRoot)
		return { id, createdAt: manifest.createdAt, files: files.length }
	} catch (err) {
		await rm(staging, { recursive: true, force: true }).catch(() => {})
		throw err
	}
}

export async function listBackups(backupsRoot: string): Promise<BackupInfo[]> {
	let entries
	try {
		entries = await readdir(backupsRoot, { withFileTypes: true })
	} catch {
		return []
	}
	const out: BackupInfo[] = []
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.name.startsWith('.staging-')) continue
		const manifest = await readManifest(join(backupsRoot, entry.name))
		if (manifest) out.push({ id: manifest.id, createdAt: manifest.createdAt, files: manifest.files.length })
	}
	return out.sort((a, b) => (a.id < b.id ? 1 : -1))
}

async function pruneBackups(backupsRoot: string): Promise<void> {
	const all = await listBackups(backupsRoot)
	for (const old of all.slice(KEEP)) {
		await rm(join(backupsRoot, old.id), { recursive: true, force: true })
	}
	// Sweep staging dirs and manifest-less leftovers older than a day.
	let entries
	try {
		entries = await readdir(backupsRoot, { withFileTypes: true })
	} catch {
		return
	}
	const cutoff = Date.now() - 24 * 60 * 60 * 1000
	for (const entry of entries) {
		if (!entry.isDirectory()) continue
		const dir = join(backupsRoot, entry.name)
		const isStaging = entry.name.startsWith('.staging-')
		const hasManifest = isStaging ? false : (await readManifest(dir)) !== null
		if (hasManifest) continue
		try {
			if ((await stat(dir)).mtimeMs < cutoff) await rm(dir, { recursive: true, force: true })
		} catch {
			// vanished meanwhile — fine
		}
	}
}

/** Stream-hash a file without holding it in memory. */
async function hashFile(file: string): Promise<{ size: number; sha256: string }> {
	const hash = createHash('sha256')
	let size = 0
	for await (const chunk of createReadStream(file)) {
		const buf = chunk as Buffer
		size += buf.length
		hash.update(buf)
	}
	return { size, sha256: hash.digest('hex') }
}

/**
 * Overlay a snapshot back onto the vault (notes not in the backup are left
 * alone). Returns the number of files written. Pass one verifies every
 * file's size/sha256 by streaming the backup, so a corrupt backup restores
 * nothing; pass two copies file by file, re-verifying as it streams.
 */
export async function restoreBackup(vaultRoot: string, backupsRoot: string, id: string): Promise<number> {
	if (!/^[A-Za-z0-9._-]+$/.test(id) || id === '.' || id === '..') throw new Error(`invalid backup id: ${id}`)
	const manifest = await readManifest(join(backupsRoot, id))
	if (!manifest) throw new Error(`backup not found: ${id}`)
	const verified: ManifestEntry[] = []
	for (const entry of manifest.files) {
		const rel = entry.path
		if (rel.split(/[\\/]/).some((part) => part === '..') || rel.startsWith('/') || /^[a-zA-Z]:/.test(rel)) continue
		rejectSymlinks(vaultRoot, rel)
		const { size, sha256 } = await hashFile(join(backupsRoot, id, rel))
		if (entry.size !== undefined && entry.size !== size) {
			throw new Error(`backup file corrupt (size): ${rel}`)
		}
		if (entry.sha256 && entry.sha256 !== sha256) {
			throw new Error(`backup file corrupt (sha256): ${rel}`)
		}
		verified.push(entry)
	}
	let written = 0
	for (const entry of verified) {
		const rel = entry.path
		rejectSymlinks(vaultRoot, rel)
		const target = join(vaultRoot, rel)
		await mkdir(dirname(target), { recursive: true })
		await atomicCopy(join(backupsRoot, id, rel), target, { size: entry.size, sha256: entry.sha256 })
		written += 1
	}
	return written
}

/** Best-effort 0600 on the backups root itself (files already carry the mode). */
export async function ensureBackupsRoot(backupsRoot: string): Promise<void> {
	await mkdir(backupsRoot, { recursive: true, mode: 0o700 })
	await chmod(backupsRoot, 0o700).catch(() => {})
}
