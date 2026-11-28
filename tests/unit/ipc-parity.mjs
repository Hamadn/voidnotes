// Static guard against the class of bug where a preload invoke loses its
// main-process handler (or a handler is removed while its caller survives).
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { check, section, summary } from '../helpers/check.mjs'
import { root } from '../helpers/paths.mjs'

const channels = (source, pattern) => [...source.matchAll(pattern)].map((match) => match[1])

const ipc = await readFile(join(root, 'src/main/ipc.ts'), 'utf8')
const preload = await readFile(join(root, 'src/preload/index.ts'), 'utf8')

const handled = new Set(channels(ipc, /secureHandle\(\s*'([^']+)'/g))
check('handlers are registered through the sender-guarded helper', ipc.includes('function secureHandle'))
const invoked = new Set(channels(preload, /ipcRenderer\.invoke\(\s*'([^']+)'/g))
const sent = new Set(channels(ipc, /webContents\.send\(\s*'([^']+)'/g))
const listened = new Set(channels(preload, /ipcRenderer\.on\(\s*'([^']+)'/g))

section('window hardening')
const main = await readFile(join(root, 'src/main/index.ts'), 'utf8')
check('browser windows declare safe web preferences', [
	'contextIsolation: true', 'nodeIntegration: false', 'sandbox: true',
	'webSecurity: true', 'allowRunningInsecureContent: false', 'webviewTag: false'
].every((option) => main.includes(option)))
const printSource = await readFile(join(root, 'src/main/print.ts'), 'utf8')
check('print window declares safe web preferences', [
	'nodeIntegration: false', 'contextIsolation: true', 'sandbox: true', 'webSecurity: true'
].every((option) => printSource.includes(option)))

section('setup guide')
const setup = await readFile(join(root, 'setup.md'), 'utf8')
check('setup documents install, checks and vault layout',
	setup.includes('pnpm install') && setup.includes('pnpm typecheck') && setup.includes('.vault/templates'))
check('setup has no machine-local reference paths',
	!setup.includes('npm run') && !setup.includes('Inkdrop Internals') && !setup.includes('Inkdrop Templates'))

section('ipc parity')
check('main and preload register channels', handled.size > 20 && invoked.size > 20, `${handled.size} handlers, ${invoked.size} invokes`)
const missingHandlers = [...invoked].filter((channel) => !handled.has(channel))
const uncalledHandlers = [...handled].filter((channel) => !invoked.has(channel))
const unlistenedSends = [...sent].filter((channel) => !listened.has(channel))
const unsentListeners = [...listened].filter((channel) => !sent.has(channel))
check('every preload invoke has an ipcMain handler', missingHandlers.length === 0, missingHandlers.join(', '))
check('every handler has a preload caller', uncalledHandlers.length === 0, uncalledHandlers.join(', '))
check('every pushed event has a renderer listener', unlistenedSends.length === 0, unlistenedSends.join(', '))
check('every renderer listener has a sender', unsentListeners.length === 0, unsentListeners.join(', '))
check('notes:setPinned is wired end to end', handled.has('notes:setPinned') && invoked.has('notes:setPinned'))

summary()
