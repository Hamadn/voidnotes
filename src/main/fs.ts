import { lstatSync } from 'node:fs'
import { join } from 'node:path'

function isMissing(err: unknown): boolean {
	return err instanceof Error && 'code' in err && (err as NodeJS.ErrnoException).code === 'ENOENT'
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
			if (isMissing(err)) return
			throw err
		}
	}
}
