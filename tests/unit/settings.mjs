// Settings file is private: it can hold the local server password.
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const { configureSettingsCodec, loadSettings, mergeSettings, saveSettings } = await loadModule('settings', 'src/main/settings.ts')
const dir = await mkdtemp(join(tmpdir(), 'vn-settings-'))
const file = join(dir, 'settings.json')

saveSettings(file, { viewMode: 'split', localServer: { password: 'secret' } })
const mode = (await stat(file)).mode & 0o777
check('settings are written 0600', mode === 0o600, mode.toString(8))
check('settings round-trip', loadSettings(file).viewMode === 'split')
saveSettings(file, { viewMode: 'edit' })
check('rewriting keeps 0600', ((await stat(file)).mode & 0o777) === 0o600)

console.log('\ncredential codec:')
configureSettingsCodec({
	encrypt: (value) => `enc:${Buffer.from(value).toString('base64')}`,
	decrypt: (value) => value.startsWith('enc:') ? Buffer.from(value.slice(4), 'base64').toString('utf8') : value
})
saveSettings(file, { viewMode: 'split', localServer: { username: 'tester', password: 'secret' } })
const stored = await readFile(file, 'utf8')
check('password is encrypted on disk', stored.includes('enc:') && !stored.includes('secret'))
check('password decrypts on load', loadSettings(file).localServer.password === 'secret')
configureSettingsCodec({})
check('plaintext credentials still load without a codec', loadSettings(file).localServer.password.startsWith('enc:'))

console.log('\nvalidation:')
const logged = []
const originalError = console.error
console.error = (...args) => logged.push(args.map(String).join(' '))
try {
	await writeFile(file, JSON.stringify({
		viewMode: 'orbit',
		theme: 'dark',
		futureField: 7,
		__proto__: { pollution: true }
	}))
	const validated = loadSettings(file)
	check('an invalid field is dropped, valid fields survive', !('viewMode' in validated) && validated.theme === 'dark')
	check('unknown fields survive for forward compatibility', validated.futureField === 7)
	check('unsafe keys are dropped', !Object.hasOwn(validated, '__proto__') && ({}).pollution === undefined)
	check('invalid fields are logged', logged.some((line) => line.includes('viewMode')))
} finally {
	console.error = originalError
}
await writeFile(file, '[]')
check('a non-object settings file falls back to defaults', Object.keys(loadSettings(file)).length === 0)

console.log('\nmerging patches:')
const merged = mergeSettings(
	{
		preview: { fontSize: 14, scrollPastEnd: true },
		windows: { '1': { bounds: { x: 0, y: 0, width: 800, height: 600 }, simple: false } },
		disabledPackages: ['a', 'b']
	},
	{
		preview: { fontSize: 16 },
		windows: { '1': { simple: true } },
		disabledPackages: ['c']
	}
)
check('nested patch keeps sibling preferences', merged.preview.fontSize === 16 && merged.preview.scrollPastEnd === true)
check('deeply nested records merge too', merged.windows['1'].bounds.width === 800 && merged.windows['1'].simple === true)
check('arrays are replaced, not merged', JSON.stringify(merged.disabledPackages) === '["c"]')

await rm(dir, { recursive: true, force: true })

summary()
