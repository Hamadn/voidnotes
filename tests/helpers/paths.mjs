import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const helpersDir = dirname(fileURLToPath(import.meta.url))

/** Repository root, regardless of where `node tests/...` was invoked from. */
export const root = resolve(helpersDir, '..', '..')

/** Scratch space: fixture vaults, userData dirs and bundled modules. */
// No dot-prefixed segment: VaultStore ignores dot-paths in its watcher.
export const tmpDir = resolve(root, 'tests', 'tmp')

export function suiteTmp(name) {
	return resolve(tmpDir, name)
}
