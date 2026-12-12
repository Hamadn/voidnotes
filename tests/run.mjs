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

const unitSuites = ['ipc-parity', 'notes', 'vault', 'list', 'format', 'keymap', 'history', 'images', 'inline-images', 'export', 'table', 'server', 'packages', 'theme-catalog', 'markdown', 'mermaid', 'render', 'schemas', 'css', 'settings', 'capabilities', 'mcp-config', 'mcp-tools', 'app-url', 'symlinks', 'atomic', 'latest', 'search-index', 'runner', 'theme', 'i18n', 'permissions', 'fuses', 'journal', 'backups', 'feed-stress', 'logger', 'scrub']
const e2eSuites = ['shell', 'sidebar', 'pins', 'palette', 'find', 'editor', 'newnote', 'templates', 'preferences', 'flow', 'history', 'images', 'links', 'inline-images', 'export', 'table', 'windows', 'single-instance', 'mcp', 'packages', 'markdown', 'a11y', 'drafts']
const selected = (name) => !filter || name.includes(filter)

if (!keep) await rm(tmpDir, { recursive: true, force: true })
await mkdir(tmpDir, { recursive: true })

// One hung suite must never block the whole run forever.
const suiteTimeout = Number(process.env['VN_SUITE_TIMEOUT_MS'] ?? 180_000)
let failed = 0
let skipped = 0
let ran = 0

function report(label, result) {
	if (result.stdout) process.stdout.write(result.stdout)
	if (result.stderr) process.stderr.write(result.stderr)
	if (result.error || result.signal || result.status !== 0) {
		failed++
		console.error(`FAILED: ${label}${result.signal ? ` (${result.signal})` : ''}`)
		return false
	}
	return true
}

function run(label, command, commandArgs) {
	console.log(`\n════ ${label} ════`)
	const result = spawnSync(command, commandArgs, {
		cwd: root,
		encoding: 'utf8',
		timeout: suiteTimeout,
		env: { ...process.env, TZ: 'UTC' }
	})
	ran++
	if (!report(label, result)) return
	// A skipped suite exits 0; count it honestly instead of as a pass.
	if (result.stdout?.includes('SKIP:')) {
		skipped++
		console.log(`SKIPPED: ${label}`)
	}
}

if (!e2eOnly) {
	for (const name of unitSuites.filter(selected)) run(`unit/${name}`, process.execPath, [join('tests', 'unit', `${name}.mjs`)])
}

if (!unitOnly && e2eSuites.some(selected)) {
	console.log('\n── building app ──')
	const build = spawnSync('pnpm', ['build'], { cwd: root, encoding: 'utf8', timeout: suiteTimeout })
	if (report('build', build)) {
		for (const name of e2eSuites.filter(selected)) run(`e2e/${name}`, process.execPath, [join('tests', 'e2e', `${name}.mjs`)])
	}
}

const skippedNote = skipped ? ` (${skipped} skipped)` : ''
console.log(failed
	? `\n${failed} SUITE(S) FAILED${skippedNote}`
	: `\nALL SUITES PASSED${skippedNote} (${ran - skipped} suite${ran - skipped === 1 ? '' : 's'})`)
process.exitCode = failed ? 1 : 0
