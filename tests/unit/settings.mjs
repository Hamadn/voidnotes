// Settings file is private: it can hold the local server password.
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const { assertSecretStorage, configureSettingsCodec, loadSettings, mergeSettings, redactSettings, saveSettings, SETTINGS_SCHEMA_VERSION } = await loadModule('settings', 'src/main/settings.ts')
const dir = await mkdtemp(join(tmpdir(), 'vn-settings-'))
const file = join(dir, 'settings.json')

saveSettings(file, { viewMode: 'split', localServer: { password: 'secret' } })
const mode = (await stat(file)).mode & 0o777
check('settings are written 0600', mode === 0o600, mode.toString(8))
check('settings round-trip', loadSettings(file).viewMode === 'split')
saveSettings(file, { viewMode: 'edit' })
check('rewriting keeps 0600', ((await stat(file)).mode & 0o777) === 0o600)
saveSettings(file, { errorReporting: true })
check('error-reporting opt-in round-trips', loadSettings(file).errorReporting === true)
saveSettings(file, { viewMode: 'split' })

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

console.log('\nschema version and redaction:')
configureSettingsCodec({})
await writeFile(file, JSON.stringify({ viewMode: 'split', futureField: 9 }))
const migratedLoad = loadSettings(file)
check('unversioned settings gain the current schema version', migratedLoad.schemaVersion === SETTINGS_SCHEMA_VERSION, String(migratedLoad.schemaVersion))
check('migration keeps unknown fields', migratedLoad.futureField === 9)
const onDisk = JSON.parse(await readFile(file, 'utf8'))
check('migrated settings are written back', onDisk.schemaVersion === SETTINGS_SCHEMA_VERSION && onDisk.futureField === 9)
const redacted = redactSettings({ localServer: { username: 'u', password: 'secret' } })
check('renderer copy carries no password', !('password' in redacted.localServer) && redacted.localServer.passwordConfigured === true)
check('renderer copy reports encryption availability', redacted.localServer.encryptionAvailable === false)
let failClosed = false
try {
	assertSecretStorage({ localServer: { requireEncryption: true, password: 'x' } })
} catch {
	failClosed = true
}
check('requireEncryption fails closed without a codec', failClosed)
configureSettingsCodec({ encrypt: (v) => `enc:${v}`, decrypt: (v) => v })
check('requireEncryption passes with a codec', (() => { try { assertSecretStorage({ localServer: { requireEncryption: true } }); return true } catch { return false } })())
configureSettingsCodec({})

console.log('\ncorrupt files and decrypt failures:')
await writeFile(file, '{not json')
check('a corrupt settings file falls back to defaults', Object.keys(loadSettings(file)).length === 0)
const quarantined = (await readdir(dir)).filter((name) => name.startsWith('settings.json.corrupt-'))
let quarantinedContent = ''
for (const name of quarantined) quarantinedContent += await readFile(join(dir, name), 'utf8')
check('a corrupt settings file is quarantined, not overwritten', quarantined.length >= 1 && quarantinedContent.includes('{not json'))

configureSettingsCodec({
	encrypt: (value) => `enc:${value}`,
	decrypt: () => { throw new Error('keychain unavailable') }
})
await writeFile(file, JSON.stringify({ viewMode: 'split', localServer: { username: 'tester', password: 'enc:xyz' } }))
const survived = loadSettings(file)
check('a decrypt failure keeps other settings and drops the password', survived.viewMode === 'split' && survived.localServer?.username === 'tester' && survived.localServer?.password === undefined, JSON.stringify(survived))
configureSettingsCodec({})

await rm(dir, { recursive: true, force: true })

summary()
