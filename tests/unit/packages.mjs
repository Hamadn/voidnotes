// Package manifests, validation, contributions, install/uninstall and path safety.
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'
import { fixtureDir } from '../helpers/paths.mjs'

const { PackageStore } = await loadModule('packages', 'src/main/packages.ts')
const { loadSettings, saveSettings } = await loadModule('settings', 'src/main/settings.ts')

const base = fixtureDir('unit-packages')
const dir = join(base, 'packages')
const settingsFile = join(base, 'settings.json')
const source = join(base, 'source')
await rm(base, { recursive: true, force: true })
await mkdir(dir, { recursive: true })
await mkdir(source, { recursive: true })
await writeFile(settingsFile, '{}\n')

async function writePackage(root, id, manifest, files = {}) {
	const folder = join(root, id)
	await mkdir(folder, { recursive: true })
	await writeFile(join(folder, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
	for (const [name, content] of Object.entries(files)) {
		const file = join(folder, name)
		await mkdir(join(folder, name, '..'), { recursive: true })
		await writeFile(file, content)
	}
}

await writePackage(dir, 'mint', {
	id: 'mint', name: 'Mint', version: '1.0.0', kind: 'theme', appearance: 'dark', palette: 'palette.json'
}, {
	'palette.json': JSON.stringify({ colors: { accent: '#00ff00', textPrimary: '#abcdef' }, tags: ['#111111'] })
})
await writePackage(dir, 'extra', {
	id: 'extra', name: 'Extra', version: '2.0.0', kind: 'plugin',
	styles: ['styles.css'], keymap: 'keymap.json',
	commands: [{ id: 'extra:hello', title: 'Extra hello', run: 'app:cycle-theme' }]
}, {
	'styles.css': '.shell { outline-color: rgb(1, 2, 3); }\n',
	'keymap.json': JSON.stringify({ body: { 'mod-shift-y': 'app:cycle-theme' } })
})
await writePackage(dir, 'bad', { id: '../bad', name: 'Bad', version: '1.0.0', kind: 'plugin' })
await writePackage(dir, 'missing', {
	id: 'missing', name: 'Missing', version: '1.0.0', kind: 'theme', palette: 'absent.json'
})
await writePackage(dir, 'broken', {
	id: 'broken', name: 'Broken', version: '1.0.0', kind: 'theme', palette: 'palette.json'
}, { 'palette.json': '{ invalid json' })

const store = new PackageStore(dir, settingsFile)

console.log('listing and validation:')
const listed = await store.list()
check('valid packages are listed', listed.some((pkg) => pkg.id === 'mint' && pkg.name === 'Mint') && listed.some((pkg) => pkg.id === 'extra'))
check('invalid manifests report an error', listed.find((pkg) => pkg.id === 'bad')?.error?.includes('id'))
check('missing files report an error', listed.find((pkg) => pkg.id === 'missing')?.error?.includes('ENOENT'))
check('everything starts enabled', listed.filter((pkg) => !pkg.error).every((pkg) => pkg.enabled))

let injectedLoads = 0
const injected = new PackageStore(dir, settingsFile, {
	load: (file) => { injectedLoads++; return loadSettings(file) },
	save: saveSettings
})
await injected.list()
check('settings access can be injected', injectedLoads > 0, `${injectedLoads}`)

console.log('\ncontributions:')
const loaded = await store.load()
check('theme palette is loaded', loaded.themes.length === 1 && loaded.themes[0].palette.colors?.['accent'] === '#00ff00')
check('plugin css is concatenated', loaded.css.includes('rgb(1, 2, 3)'))
check('plugin keymap is loaded', loaded.keymap['body']?.['mod-shift-y'] === 'app:cycle-theme')
check('plugin command is loaded', loaded.commands[0]?.id === 'extra:hello' && loaded.commands[0]?.category === 'Plugin')
check('a malformed palette does not break other packages', !loaded.themes.some((theme) => theme.id === 'broken') && loaded.css.includes('rgb(1, 2, 3)'))

console.log('\nenable / disable:')
await writeFile(settingsFile, `${JSON.stringify({ disabledPackages: ['extra'] }, null, 2)}\n`)
const disabled = await store.load()
check('disabled plugin contributes nothing', disabled.css === '' && disabled.commands.length === 0 && Object.keys(disabled.keymap).length === 0)
check('disabled theme is not selected', disabled.themes.length === 1)
await writeFile(settingsFile, `${JSON.stringify({ disabledPackages: ['mint'] }, null, 2)}\n`)
check('disabled theme is not loaded', (await store.load()).themes.length === 0)
await writeFile(settingsFile, '{}\n')

console.log('\ninstall and uninstall:')
await writePackage(source, 'installed', {
	id: 'installed', name: 'Installed', version: '3.0.0', kind: 'plugin',
	commands: [{ id: 'installed:go', title: 'Installed go', run: 'app:preferences' }]
})
const installed = await store.install(join(source, 'installed'))
check('install returns the package info', installed.id === 'installed' && installed.enabled)
check('installed package is listed', (await store.list()).some((pkg) => pkg.id === 'installed'))
let duplicateRejected = false
try {
	await store.install(join(source, 'installed'))
} catch {
	duplicateRejected = true
}
check('duplicate install is rejected', duplicateRejected)
await writePackage(source, 'escape', { id: '../escape', name: 'Escape', version: '1.0.0', kind: 'plugin' })
let traversalRejected = false
try {
	await store.install(join(source, 'escape'))
} catch {
	traversalRejected = true
}
check('traversal in manifest id is rejected', traversalRejected)
await writePackage(source, 'minimal', {
	id: 'minimal', name: 'Minimal', version: '1.0.0', kind: 'plugin',
	commands: [{ id: 'minimal:go', title: 'Minimal go', run: 'app:preferences' }]
})
await writeFile(join(source, 'minimal', 'scratch.txt'), 'do not install')
await store.install(join(source, 'minimal'))
check('unreferenced files are not installed', !existsSync(join(dir, 'minimal', 'scratch.txt')))
await writePackage(source, 'symlinked', {
	id: 'symlinked', name: 'Symlinked', version: '1.0.0', kind: 'plugin', keymap: 'keymap.json'
})
await writeFile(join(source, 'outside.json'), '{"body":{}}')
await symlink(join(source, 'outside.json'), join(source, 'symlinked', 'keymap.json'))
let symlinkRejected = false
try {
	await store.install(join(source, 'symlinked'))
} catch {
	symlinkRejected = true
}
check('referenced symlinks are rejected', symlinkRejected && !existsSync(join(dir, 'symlinked', 'keymap.json')))
await writeFile(settingsFile, `${JSON.stringify({ theme: 'mint', disabledPackages: ['installed'] }, null, 2)}\n`)
await store.uninstall('mint')
const after = JSON.parse(await readFile(settingsFile, 'utf8'))
check('uninstall removes the directory', !(await store.list()).some((pkg) => pkg.id === 'mint'))
check('uninstall clears the selected theme', after.theme === undefined)
await writeFile(settingsFile, `${JSON.stringify({ disabledPackages: ['installed'] }, null, 2)}\n`)
await store.uninstall('installed')
const cleared = JSON.parse(await readFile(settingsFile, 'utf8'))
check('uninstall clears disabled state', !cleared.disabledPackages?.includes('installed'))

await rm(dir, { recursive: true, force: true })
summary()
