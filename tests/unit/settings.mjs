// Settings file is private: it can hold the local server password.
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const { loadSettings, saveSettings } = await loadModule('settings', 'src/main/settings.ts')
const dir = await mkdtemp(join(tmpdir(), 'vn-settings-'))
const file = join(dir, 'settings.json')

saveSettings(file, { viewMode: 'split', localServer: { password: 'secret' } })
const mode = (await stat(file)).mode & 0o777
check('settings are written 0600', mode === 0o600, mode.toString(8))
check('settings round-trip', loadSettings(file).viewMode === 'split')
saveSettings(file, { viewMode: 'edit' })
check('rewriting keeps 0600', ((await stat(file)).mode & 0o777) === 0o600)
await rm(dir, { recursive: true, force: true })

summary()
