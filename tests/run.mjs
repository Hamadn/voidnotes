// Runs every committed suite: pure data tests first, then built-app UI tests.
import { spawnSync } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { root, tmpDir } from './helpers/paths.mjs'

const args = process.argv.slice(2)
const unitOnly = args.includes('--unit')
const e2eOnly = args.includes('--e2e')
const keep = args.includes('--keep')
const filter = (args.find((arg) => arg.startsWith('--filter=')) ?? '').slice('--filter='.length)

const unitSuites = ['ipc-parity', 'notes', 'vault', 'list', 'format', 'keymap', 'history', 'images', 'inline-images', 'export', 'table', 'server', 'packages', 'theme-catalog', 'markdown', 'mermaid', 'render', 'schemas', 'css', 'settings', 'capabilities', 'mcp-config', 'app-url', 'symlinks', 'atomic', 'latest', 'search-index']
const e2eSuites = ['shell', 'sidebar', 'pins', 'palette', 'find', 'editor', 'templates', 'preferences', 'flow', 'history', 'images', 'links', 'inline-images', 'export', 'table', 'windows', 'mcp', 'packages', 'markdown', 'a11y']
const selected = (name) => !filter || name.includes(filter)

if (!keep) await rm(tmpDir, { recursive: true, force: true })
await mkdir(tmpDir, { recursive: true })

let failed = 0
function run(label, command, commandArgs) {
	console.log(`\n════ ${label} ════`)
	const result = spawnSync(command, commandArgs, {
		cwd: root,
		stdio: 'inherit',
		env: { ...process.env, TZ: 'UTC' }
	})
	if (result.error || result.status !== 0) {
		failed++
		console.error(`FAILED: ${label}`)
	}
}

if (!e2eOnly) {
	for (const name of unitSuites.filter(selected)) run(`unit/${name}`, process.execPath, [join('tests', 'unit', `${name}.mjs`)])
}

if (!unitOnly && e2eSuites.some(selected)) {
	console.log('\n── building app ──')
	const build = spawnSync('pnpm', ['build'], { cwd: root, encoding: 'utf8' })
	if (build.status !== 0) {
		console.error(build.stdout, build.stderr)
		console.error('FAILED: build')
		failed++
	} else {
		for (const name of e2eSuites.filter(selected)) run(`e2e/${name}`, process.execPath, [join('tests', 'e2e', `${name}.mjs`)])
	}
}

console.log(failed ? `\n${failed} SUITE(S) FAILED` : '\nALL SUITES PASSED')
process.exitCode = failed ? 1 : 0
