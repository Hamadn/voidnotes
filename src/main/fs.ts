import { randomUUID } from 'node:crypto'
import { lstatSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

export function isNotFound(err: unknown): boolean {
	return err instanceof Error && 'code' in err && (err as NodeJS.ErrnoException).code === 'ENOENT'
}

/** Synchronous counterpart for the settings file, written during startup/quit. */
export function atomicWriteSync(file: string, data: string): void {
	const temp = join(dirname(file), `.${basename(file)}.${randomUUID()}.tmp`)
	try {
		writeFileSync(temp, data, { mode: 0o600 })
		renameSync(temp, file)
	} catch (err) {
		rmSync(temp, { force: true })
		throw err
	}
}

/** Write a temp file beside the target, then rename it into place. */
export async function atomicWrite(file: string, data: string, encoding?: BufferEncoding): Promise<void> {
	const temp = join(dirname(file), `.${basename(file)}.${randomUUID()}.tmp`)
	try {
		await writeFile(temp, data, { mode: 0o600, encoding })
		await rename(temp, file)
	} catch (err) {
		await rm(temp, { force: true }).catch(() => {})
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
