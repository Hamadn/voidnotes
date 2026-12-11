// Image asset naming, dedupe and note-relative URLs.
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const { extensionFor, hashName, mimeForExtension, relativeUrl, ImageStore } =
	await loadModule('images', 'src/main/images.ts')

section('mapping and names')
check('mime maps to extension', extensionFor('image/png') === 'png' && extensionFor('image/jpeg') === 'jpg')
check('parameters are ignored', extensionFor('image/png; charset=utf-8') === 'png')
check('svg uploads are rejected', extensionFor('image/svg+xml') === null && extensionFor('image/svg+xml; charset=utf-8') === null)
check('existing svg assets can still be read', mimeForExtension('old.svg') === 'image/svg+xml')
check('unknown mime is rejected', extensionFor('application/pdf') === null)
check('extension maps back to mime', mimeForExtension('photo.jpeg') === 'image/jpeg' && mimeForExtension('note.txt') === null)
const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
const name = hashName(bytes, 'png')
check('hash name is stable', name === hashName(bytes, 'png') && /^[0-9a-f]{16}\.png$/.test(name))
check('different bytes get a different name', hashName(new Uint8Array([1, 2, 3]), 'png') !== name)

section('relative links')
check('nested note links up to the asset folder', relativeUrl('work/alpha.md', `assets/${name}`) === `../assets/${name}`)
check('root note links into the asset folder', relativeUrl('root.md', `assets/${name}`) === `./assets/${name}`)
check('deeply nested notes work', relativeUrl('a/b/c/note.md', `assets/${name}`) === `../../../assets/${name}`)

section('store')
const vault = await mkdtemp(join(tmpdir(), 'vn-images-'))
const store = new ImageStore(vault)
const first = await store.save('work/alpha.md', bytes, 'image/png')
check('image is stored inside the vault', (await readFile(join(vault, first.relPath))).length === bytes.length)
check('returned URL is relative to the note', first.url === `../assets/${name}`)
check('first save is not a reuse', first.reused === false)
const second = await store.save('work/beta.md', bytes, 'image/png')
check('identical bytes reuse the file', second.reused === true && second.relPath === first.relPath)
check('URL follows the second note', second.url === `../assets/${name}`)
check('only one asset file exists', (await readdir(join(vault, 'assets'))).length === 1)
const loaded = await store.read('work/alpha.md', first.url)
check('preview payload is the saved image', loaded.mime === 'image/png' && Buffer.from(loaded.base64, 'base64').equals(Buffer.from(bytes)))
let readRejected = false
try {
	await store.read('work/alpha.md', '../../../etc/passwd')
} catch {
	readRejected = true
}
check('preview path traversal is rejected', readRejected)
let rejected = false
try {
	await store.save('../../escape.md', bytes, 'image/png')
} catch {
	rejected = true
}
check('paths outside the vault are rejected', rejected)
rejected = false
try {
	await store.save('work/alpha.md', bytes, 'application/pdf')
} catch {
	rejected = true
}
check('unsupported image types are rejected', rejected)

await rm(vault, { recursive: true, force: true })
summary()
