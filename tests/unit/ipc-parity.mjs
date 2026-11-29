// IPC contract parity, driven by the registry shared with main and preload.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'
import { root } from '../helpers/paths.mjs'

const { IPC_INVOKE_CHANNELS, IPC_EVENTS } = await loadModule('channels', 'src/shared/channels.ts')
const channels = (source, pattern) => [...source.matchAll(pattern)].map((match) => match[1])
const same = (a, b) => a.size === b.size && [...a].every((item) => b.has(item))

const ipc = await readFile(join(root, 'src/main/ipc.ts'), 'utf8')
const preload = await readFile(join(root, 'src/preload/index.ts'), 'utf8')

section('shared contract')
check('invoke channels are unique', new Set(IPC_INVOKE_CHANNELS).size === IPC_INVOKE_CHANNELS.length)
check('event channels are unique', new Set(IPC_EVENTS).size === IPC_EVENTS.length)
check('guards are registered through the sender-checked helper', ipc.includes('function secureHandle'))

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

section('lint and CI')
const lintConfig = await readFile(join(root, 'eslint.config.js'), 'utf8')
check('lint is type-aware and checks security rules',
	lintConfig.includes('recommendedTypeChecked') && lintConfig.includes('eslint-plugin-security') &&
	lintConfig.includes('no-floating-promises'))
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
check('package pins the toolchain and exposes formatting',
	pkg.packageManager?.startsWith('pnpm@') && pkg.engines?.node === '>=22' && !!pkg.scripts?.format)
const nodeTsconfig = JSON.parse(await readFile(join(root, 'tsconfig.node.json'), 'utf8'))
check('tsconfig tightens index access and caches build info out of the repo root',
	nodeTsconfig.compilerOptions.noPropertyAccessFromIndexSignature === true &&
	nodeTsconfig.compilerOptions.tsBuildInfoFile.startsWith('node_modules/'))

section('setup guide')
const setup = await readFile(join(root, 'setup.md'), 'utf8')
check('setup documents install, checks and vault layout',
	setup.includes('pnpm install') && setup.includes('pnpm typecheck') && setup.includes('.vault/templates'))
check('setup has no machine-local reference paths',
	!setup.includes('npm run') && !setup.includes('Inkdrop Internals') && !setup.includes('Inkdrop Templates'))

section('CI')
const workflow = await readFile(join(root, '.github', 'workflows', 'ci.yml'), 'utf8')
check('CI runs typecheck, lint and the suites',
	workflow.includes('pnpm typecheck') && workflow.includes('pnpm lint') &&
	workflow.includes('pnpm test:unit') && workflow.includes('pnpm test'))

section('ipc parity')
const handled = new Set(channels(ipc, /secureHandle\(\s*'([^']+)'/g))
const invoked = new Set(channels(preload, /invoke\(\s*'([^']+)'/g))
const sent = new Set(channels(ipc, /send\(\s*'([^']+)'/g))
const listened = new Set(channels(preload, /on\(\s*'([^']+)'/g))
check('main registers exactly the shared invoke channels', same(handled, new Set(IPC_INVOKE_CHANNELS)),
	`missing=${[...IPC_INVOKE_CHANNELS].filter((c) => !handled.has(c))}`)
check('preload invokes exactly the shared invoke channels', same(invoked, new Set(IPC_INVOKE_CHANNELS)),
	`missing=${[...IPC_INVOKE_CHANNELS].filter((c) => !invoked.has(c))}`)
check('sent events match the shared event list', same(sent, new Set(IPC_EVENTS)))
check('renderer listeners match the shared event list', same(listened, new Set(IPC_EVENTS)))
check('preload validates channels before invoking', preload.includes('isInvokeChannel(channel)'))
check('preload constrains channels at compile time',
	/invoke<T>\(\s*channel:\s*InvokeChannel/.test(preload) && preload.includes('satisfies EventChannel'))
check('main validates events before sending', ipc.includes('isEventChannel(channel)'))
check('notes:setPinned is wired end to end', handled.has('notes:setPinned') && invoked.has('notes:setPinned'))

summary()
