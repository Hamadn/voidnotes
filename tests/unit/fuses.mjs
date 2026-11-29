// Packaging config must keep the security fuses enabled at build time.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { check, section, summary } from '../helpers/check.mjs'
import { root } from '../helpers/paths.mjs'

const config = await readFile(join(root, 'electron-builder.yml'), 'utf8')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))

section('package-time hardening')
check('dist script exists', pkg.scripts?.dist === 'electron-builder')
check('reverse-DNS app id is set', /^appId:\s*\w+(\.\w+){2,}\s*$/m.test(config))
for (const key of [
	'runAsNode: false',
	'enableNodeOptionsEnvironmentVariable: false',
	'enableNodeCliInspectArguments: false',
	'enableEmbeddedAsarIntegrityValidation: true',
	'onlyLoadAppFromAsar: true',
	'grantFileProtocolExtraPrivileges: false'
]) {
	check(`${key} is configured`, config.includes(key))
}

summary()
