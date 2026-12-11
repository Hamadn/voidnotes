/**
 * Lexical vault-path policy shared by the schemas, the HTTP layer and the
 * store. Pure string rules only — filesystem containment (`resolve` +
 * prefix + symlink checks) stays in `VaultStore.abs`.
 */

/** Safe vault-relative path: no NUL, not absolute, no `..` segment (either separator). */
export function isSafeRelativePath(value: string): boolean {
	if (value.includes('\0') || /^[\\/]/.test(value)) return false
	if (/^[a-zA-Z]:[\\/]/.test(value)) return false
	return !value.replace(/\\/g, '/').split('/').includes('..')
}

/** True when any segment is dot-prefixed (`.trash`, `.vault`, `.hidden`), either separator. */
export function hasDotSegment(value: string): boolean {
	return value.replace(/\\/g, '/').split('/').some((part) => part.startsWith('.'))
}

/** Notebook directory: '' means the vault root; dot-folders are never notebooks. */
export function isSafeNotebookPath(value: string): boolean {
	return value === '' || (isSafeRelativePath(value) && !hasDotSegment(value))
}

/**
 * Normalize and validate a notebook directory that must name a real folder
 * (root '' is not accepted here). Returns the normalized path or null.
 */
export function normalizeNotebookDir(value: string): string | null {
	const rel = value.replace(/\\/g, '/').replace(/\/+$/, '')
	if (!rel || rel.split('/').some((part) => !part || part === '..' || part.startsWith('.'))) return null
	return rel
}
