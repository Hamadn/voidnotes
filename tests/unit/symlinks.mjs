// Lexical containment must not be fooled by symlinks inside the vault.
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'
import { fixtureDir } from '../helpers/paths.mjs'

const { VaultStore } = await loadModule('vault-symlink', 'src/main/vault.ts')
const { ImageStore } = await loadModule('images-symlink', 'src/main/images.ts')
const { ExportStore } = await loadModule('export-symlink', 'src/main/export.ts')
const { HistoryStore } = await loadModule('history-symlink', 'src/main/history.ts')

const base = fixtureDir('unit-symlink')
const vault = join(base, 'vault')
const outside = join(base, 'outside')
await rm(base, { recursive: true, force: true })
await mkdir(vault, { recursive: true })
await mkdir(outside, { recursive: true })
await writeFile(join(outside, 'secret.md'), 'secret body\n')
await writeFile(join(outside, 'secret.png'), Buffer.from([137, 80, 78, 71]))
await symlink(join(outside, 'secret.md'), join(vault, 'link.md'))
await symlink(outside, join(vault, 'linkedir'))
await symlink(join(outside, 'secret.png'), join(vault, 'link.png'))

const store = new VaultStore(vault, () => {})
const rejects = async (fn) => {
	try {
		await fn()
		return false
	} catch {
		return true
	}
}

section('symlink containment')
check('vault read rejects a symlinked note', await rejects(() => store.read('link.md')))
check('vault write rejects a symlinked note', await rejects(() => store.write('link.md', 'x')))
check('vault read rejects a symlinked directory', await rejects(() => store.read('linkedir/secret.md')))
check('image read rejects a symlinked image', await rejects(() => new ImageStore(vault).read('root.md', 'link.png')))
check('export rejects a symlinked note', await rejects(() => new ExportStore(vault).markdown('link.md')))
check('history rejects a symlinked note', await rejects(() => new HistoryStore(vault).commits('link.md')))
await writeFile(join(vault, 'ok.md'), '---\ntitle: Ok\n---\n\nbody\n')
check('a regular note still works', (await store.read('ok.md')).includes('body'))
store.close()

summary()
