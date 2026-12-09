import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { atomicWrite, rejectSymlinks } from './fs'
import type { BackupInfo } from '../shared/types'

/** Keep at most this many snapshots per vault area. */
const KEEP = 10

interface Manifest {
	id: string
	createdAt: string
	files: string[]
}

function backupId(): string {
	return `${new Date().toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 6)}`
}

/** Collect backup-eligible vault-relative files: notes anywhere, plus all of `.vault/`. */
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
				if (underVaultMeta || (!entry.name.startsWith('.') && entry.name.toLowerCase().endsWith('.md'))) {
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
		return {
			id: record['id'],
			createdAt: typeof record['createdAt'] === 'string' ? record['createdAt'] : '',
			files: record['files'].filter((f): f is string => typeof f === 'string')
		}
	} catch {
		return null
	}
}

/** Snapshot every note (and `.vault/` metadata) into `<backupsRoot>/<id>/`, 0600 throughout. */
export async function createBackup(vaultRoot: string, backupsRoot: string): Promise<BackupInfo> {
	const id = backupId()
	const dest = join(backupsRoot, id)
	await mkdir(dest, { recursive: true, mode: 0o700 })
	const files = await eligibleFiles(vaultRoot)
	for (const rel of files) {
		const content = await readFile(join(vaultRoot, rel))
		const target = join(dest, rel)
		await mkdir(dirname(target), { recursive: true, mode: 0o700 })
		await writeFile(target, content, { mode: 0o600 })
	}
	const manifest: Manifest = { id, createdAt: new Date().toISOString(), files }
	await writeManifest(dest, manifest)
	await pruneBackups(backupsRoot)
	return { id, createdAt: manifest.createdAt, files: files.length }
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
		if (!entry.isDirectory()) continue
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
}

/**
 * Overlay a snapshot back onto the vault (notes not in the backup are left
 * alone). Returns the number of files written.
 */
export async function restoreBackup(vaultRoot: string, backupsRoot: string, id: string): Promise<number> {
	if (!/^[A-Za-z0-9._-]+$/.test(id) || id === '.' || id === '..') throw new Error(`invalid backup id: ${id}`)
	const manifest = await readManifest(join(backupsRoot, id))
	if (!manifest) throw new Error(`backup not found: ${id}`)
	let written = 0
	for (const rel of manifest.files) {
		if (rel.split('/').some((part) => part === '..') || rel.startsWith('/')) continue
		rejectSymlinks(vaultRoot, rel)
		const content = await readFile(join(backupsRoot, id, rel), 'utf8')
		const target = join(vaultRoot, rel)
		await mkdir(dirname(target), { recursive: true })
		await atomicWrite(target, content, 'utf8')
		written += 1
	}
	return written
}

/** Best-effort 0600 on the backups root itself (files already carry the mode). */
export async function ensureBackupsRoot(backupsRoot: string): Promise<void> {
	await mkdir(backupsRoot, { recursive: true, mode: 0o700 })
	await chmod(backupsRoot, 0o700).catch(() => {})
}
