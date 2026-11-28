// Keystroke parsing, scope resolution and the forward-compatible keys.json store.
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const {
	DEFAULT_KEYMAP,
	bindingsFor,
	formatKeystroke,
	isMac,
	normalizeKeystroke,
	parseKeymap,
	resolveCommand,
	strokeFromEvent
} = await loadModule('keymap-shared', 'src/shared/keymap.ts')
const { KeymapStore } = await loadModule('keymap-store', 'src/main/keymap.ts')

section('defaults and parsing')
check('default keymap has preferences, distraction-free and statuses',
	DEFAULT_KEYMAP.body['mod-,'] === 'app:preferences' &&
		DEFAULT_KEYMAP.body['mod-shift-d'] === 'view:distraction-free' &&
		DEFAULT_KEYMAP.body['mod-ctrl-3'] === 'note:status-on-hold')
const mod = isMac() ? 'meta' : 'ctrl'
check('mod maps to the platform modifier', normalizeKeystroke('Mod+Shift+P') === `${mod}+shift+p`)
check('modifier order is canonical', normalizeKeystroke('shift+alt+ctrl+p') === 'ctrl+alt+shift+p')
check('DOM key aliases are normalized',
	strokeFromEvent({ key: 'Escape', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }) === 'esc' &&
	strokeFromEvent({ key: 'ArrowUp', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }) === 'ctrl+up')
check('formatted keystroke uses the platform modifier', formatKeystroke('mod-p').toLowerCase().includes(isMac() ? 'cmd' : 'ctrl'))
check('literal plus and minus are representable',
	normalizeKeystroke('ctrl-plus') === 'ctrl+plus' && normalizeKeystroke('ctrl-minus') === 'ctrl+minus')
check('DOM plus/minus events keep their key',
	strokeFromEvent({ key: '+', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }) === 'ctrl+plus' &&
	strokeFromEvent({ key: '-', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }) === 'minus')
check('plus/minus bindings resolve', resolveCommand({ body: { 'ctrl-plus': 'zoom:in' } }, 'ctrl+plus', ['body']) === 'zoom:in')
check('plus/minus format as the literal symbol', formatKeystroke('ctrl-plus').endsWith('+') && formatKeystroke('minus') === '-')
check('valid keymap parses', parseKeymap('{"body":{"mod-x":"my:command"}}').body['mod-x'] === 'my:command')
let rejected = false
try {
	parseKeymap('{"body":["not an object"]}')
} catch {
	rejected = true
}
check('malformed keymap is rejected', rejected)
let polluted = false
try {
	parseKeymap('{"__proto__":{"mod-x":"my:command"}}')
} catch {
	polluted = true
}
check('prototype scope is rejected', polluted)
let pollutedStroke = false
try {
	parseKeymap('{"body":{"__proto__":"my:command"}}')
} catch {
	pollutedStroke = true
}
check('prototype stroke is rejected', pollutedStroke)
check('parsed keymap has no inherited scopes', Object.getPrototypeOf(parseKeymap('{"body":{}}')) === null)

section('scope resolution')
check('body binding resolves', resolveCommand(DEFAULT_KEYMAP, 'mod-p', ['body']) === 'palette:notes')
check('unset! cancels an inherited binding', resolveCommand(DEFAULT_KEYMAP, 'mod-j', ['body', '.cm-editor .cm-scroller']) === null)
check('command discovery includes scoped bindings', bindingsFor(DEFAULT_KEYMAP, 'note:new').length >= 1 && bindingsFor(DEFAULT_KEYMAP, 'window:new-window').length === 1)

section('platform labels')
const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')
try {
	Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
	check('meta is not labelled Command on Linux', formatKeystroke('meta-p') === 'Meta+P')
	Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
	check('meta is labelled Command on macOS', formatKeystroke('meta-p') === '⌘P')
} finally {
	if (platformDescriptor) Object.defineProperty(process, 'platform', platformDescriptor)
}

section('store')
const dir = await mkdtemp(join(tmpdir(), 'vn-keymap-'))
const file = join(dir, 'keys.json')

const fresh = new KeymapStore(file)
await fresh.open()
check('first run writes the defaults', JSON.parse(await readFile(file, 'utf8')).body['mod-,'] === 'app:preferences')
fresh.close()

await writeFile(file, JSON.stringify({ body: { 'mod-shift-p': 'palette:toggle', 'mod-x': 'my:custom' } }, null, 2))
const upgraded = new KeymapStore(file)
await upgraded.open()
const merged = upgraded.get()
check('old keymap gains missing defaults', merged.body['mod-,'] === 'app:preferences' && merged.body['mod-ctrl-3'] === 'note:status-on-hold')
check('custom bindings survive the merge', merged.body['mod-x'] === 'my:custom' && merged.body['mod-shift-p'] === 'palette:toggle')
const onDisk = JSON.parse(await readFile(file, 'utf8'))
check('merged keymap is written back', onDisk.body['mod-,'] === 'app:preferences' && onDisk.body['mod-x'] === 'my:custom')
await upgraded.reset()
check('reset restores the defaults', (await readFile(file, 'utf8')).includes('"mod-,"') && !(await readFile(file, 'utf8')).includes('my:custom'))
upgraded.close()
section('unreadable keymap')
const brokenPath = join(dir, 'broken-keys.json')
await mkdir(brokenPath) // readFile gives EISDIR, not ENOENT
const broken = new KeymapStore(brokenPath)
await broken.open()
check('a non-ENOENT read error never overwrites the file', (await stat(brokenPath)).isDirectory())
broken.close()

section('bare filename')
const previousCwd = process.cwd()
process.chdir(dir)
try {
	const bare = new KeymapStore('bare-keys.json')
	await bare.open()
	check('a bare filename writes into the current directory', existsSync(join(dir, 'bare-keys.json')))
	bare.close()
} finally {
	process.chdir(previousCwd)
}

await rm(dir, { recursive: true, force: true })

summary()
