import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, lstatSync, renameSync, rmSync, writeFileSync, chmodSync, fsyncSync, closeSync, openSync, statSync } from 'node:fs'
import { open, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export function isNotFound(err: unknown): boolean {
	return err instanceof Error && 'code' in err && (err as NodeJS.ErrnoException).code === 'ENOENT'
}

/** Best-effort directory fsync so the rename itself is durable. */
function syncDirSync(dir: string): void {
	try {
		const fd = openSync(dir, 'r')
		try {
			fsyncSync(fd)
		} finally {
			closeSync(fd)
		}
	} catch {
		// Some filesystems refuse directory fsync — best effort.
	}
}

async function syncDir(dir: string): Promise<void> {
	try {
		const handle = await open(dir, 'r')
		try {
			await handle.sync()
		} finally {
			await handle.close()
		}
	} catch {
		// Some filesystems refuse directory fsync — best effort.
	}
}

async function statMode(file: string): Promise<number | null> {
	try {
		const info = await stat(file)
		return info.mode & 0o777
	} catch {
		return null
	}
}

/** Synchronous counterpart for the settings file, written during startup/quit. */
export function atomicWriteSync(file: string, data: string): void {
	const temp = join(dirname(file), `.${basename(file)}.${randomUUID()}.tmp`)
	// Preserve an existing file's mode: a shared note is not ours to silence.
	let previousMode: number | null = null
	try {
		previousMode = statSync(file).mode & 0o777
	} catch {
		// absent — a new file is always created owner-only
	}
	try {
		writeFileSync(temp, data, { mode: 0o600 })
		const fd = openSync(temp, 'r')
		try {
			fsyncSync(fd)
		} finally {
			closeSync(fd)
		}
		renameSync(temp, file)
		syncDirSync(dirname(file))
		// The data is already in place; a failed chmod must not look like a failed save.
		if (previousMode !== null) {
			try {
				chmodSync(file, previousMode)
			} catch {
				// best effort: the file is written and readable by its owner
			}
		}
	} catch (err) {
		rmSync(temp, { force: true })
		throw err
	}
}

/** Write a temp file beside the target, fsync, then rename it into place. */
export async function atomicWrite(file: string, data: string | Buffer, encoding?: BufferEncoding): Promise<void> {
	const temp = join(dirname(file), `.${basename(file)}.${randomUUID()}.tmp`)
	const previousMode = await statMode(file)
	try {
		await writeFile(temp, data, { mode: 0o600, encoding })
		const handle = await open(temp, 'r')
		try {
			await handle.sync()
		} finally {
			await handle.close()
		}
		await rename(temp, file)
		await syncDir(dirname(file))
		if (previousMode !== null) {
			const { chmod } = await import('node:fs/promises')
			await chmod(file, previousMode).catch(() => {})
		}
	} catch (err) {
		await rm(temp, { force: true }).catch(() => {})
		throw err
	}
}

export interface CopyVerification {
	size?: number | undefined
	sha256?: string | undefined
}

/**
 * Stream `source` onto `target` beside it and rename into place, so memory
 * stays at one chunk however large the file is. When `verify` is given, the
 * copy's size/sha256 must match or the temp file is discarded and nothing
 * is renamed — callers can re-check a file they verified earlier without
 * trusting that it did not change in between.
 */
export async function atomicCopy(
	source: string,
	target: string,
	verify: CopyVerification = {}
): Promise<{ size: number; sha256: string }> {
	const temp = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`)
	const previousMode = await statMode(target)
	const hash = createHash('sha256')
	let size = 0
	const measure = new Transform({
		transform(chunk, _encoding, callback) {
			size += (chunk as Buffer).length
			hash.update(chunk as Buffer)
			callback(null, chunk)
		}
	})
	try {
		await pipeline(
			createReadStream(source),
			measure,
			createWriteStream(temp, { mode: 0o600, flags: 'wx' })
		)
		const sha256 = hash.digest('hex')
		if (verify.size !== undefined && verify.size !== size) throw new Error(`copied size mismatch: ${source}`)
		if (verify.sha256 && verify.sha256 !== sha256) throw new Error(`copied sha256 mismatch: ${source}`)
		const handle = await open(temp, 'r')
		try {
			await handle.sync()
		} finally {
			await handle.close()
		}
		await rename(temp, target)
		await syncDir(dirname(target))
		if (previousMode !== null) {
			const { chmod } = await import('node:fs/promises')
			await chmod(target, previousMode).catch(() => {})
		}
		return { size, sha256 }
	} catch (err) {
		await rm(temp, { force: true }).catch(() => {})
		throw err
	}
}

/** Move a corrupt file aside so it is never silently overwritten with a fresh one. */
export async function quarantineCorrupt(file: string, suffix: string): Promise<string | null> {
	const target = `${file}.${suffix}`
	try {
		await rename(file, target)
		return target
	} catch (err) {
		if (isNotFound(err)) return null
		throw err
	}
}

/**
 * Lexical containment is not enough: a symlink inside the vault can point
 * anywhere on the host. Reject symlinks on every path component between the
 * root and the target. Missing components are fine — they are about to be
 * created by the caller.
 */
export function rejectSymlinks(root: string, relPath: string): void {
	let cursor = root
	for (const part of relPath.replace(/\\/g, '/').split('/')) {
		if (!part || part === '.') continue
		cursor = join(cursor, part)
		try {
			if (lstatSync(cursor).isSymbolicLink()) {
				throw new Error(`symlink escapes the vault: ${relPath}`)
			}
		} catch (err) {
			if (isNotFound(err)) return
			throw err
		}
	}
}
