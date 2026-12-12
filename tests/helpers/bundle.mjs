import { build } from 'esbuild'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fixtureDir, root } from './paths.mjs'

const outDir = fixtureDir('bundle')
const cache = new Map()

/**
 * Import a TypeScript module from src/ as compiled ESM. Main-process modules
 * use extensionless imports and a parameter property, which Node's built-in
 * type stripping cannot handle; esbuild handles both without a test framework.
 */
export async function loadModule(name, entry) {
	if (cache.has(name)) return cache.get(name)
	await mkdir(outDir, { recursive: true })
	const outfile = join(outDir, `${name}.mjs`)
	await build({
		entryPoints: [join(root, entry)],
		outfile,
		bundle: true,
		platform: 'node',
		format: 'esm',
		target: 'node22',
		external: ['electron', 'chokidar', 'gray-matter', 'mermaid', 'jsdom', 'postcss'],
		alias: {
			'@sentry/electron/main': join(root, 'tests/helpers/sentry-stub.mjs'),
			'@sentry/electron/renderer': join(root, 'tests/helpers/sentry-stub.mjs')
		},
		logLevel: 'silent'
	})
	const mod = await import(pathToFileURL(outfile).href)
	cache.set(name, mod)
	return mod
}
