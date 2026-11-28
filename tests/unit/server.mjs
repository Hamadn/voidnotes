// Local HTTP server: auth, loopback, note routes, path safety and lifecycle.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'
import { fixtureDir } from '../helpers/paths.mjs'

const { LocalServer } = await loadModule('server', 'src/main/server.ts')
const { VaultStore } = await loadModule('vault', 'src/main/vault.ts')

function freePort() {
	return new Promise((resolve, reject) => {
		const probe = createServer()
		probe.once('error', reject)
		probe.listen(0, '127.0.0.1', () => {
			const address = probe.address()
			probe.close(() => resolve(typeof address === 'object' && address ? address.port : 0))
		})
	})
}

const vault = join(fixtureDir('unit-server'), 'vault')
await rm(vault, { recursive: true, force: true })
await mkdir(join(vault, 'work'), { recursive: true })
await mkdir(join(vault, '.git'), { recursive: true })
await mkdir(join(vault, '.vault'), { recursive: true })
await writeFile(join(vault, '.git', 'config'), '[core]\n')
await writeFile(join(vault, '.vault', 'tags.json'), '{}\n')
await writeFile(
	join(vault, 'work', 'note.md'),
	'---\ntitle: Alpha note\ntags: [work]\nstatus: active\n---\n\nZebra in the meadow.\n'
)

const store = new VaultStore(vault, () => {})
store.open()
await new Promise((resolve) => setTimeout(resolve, 200))

const port = await freePort()
const base = `http://127.0.0.1:${port}`
const auth = `Basic ${Buffer.from('tester:secret').toString('base64')}`
const config = { enabled: true, port, bind: '127.0.0.1', username: 'tester', password: 'secret' }
const server = new LocalServer(() => store)
await server.apply({ localServer: config })

async function call(path, options = {}) {
	const headers = { ...(options.headers ?? {}) }
	if (options.auth !== false && !headers.authorization) headers.authorization = auth
	if (options.body !== undefined) headers['content-type'] = 'application/json'
	const response = await fetch(base + path, {
		method: options.method ?? 'GET',
		headers,
		body: options.body === undefined ? undefined : JSON.stringify(options.body)
	})
	const text = await response.text()
	let data = text
	try {
		data = JSON.parse(text)
	} catch {
		// plain text response
	}
	return { status: response.status, data }
}

console.log('server lifecycle and auth:')
check('listener is running', server.running)
check('root reports status', (await call('/')).data.ok === true)
check('missing credentials are rejected', (await call('/', { auth: false })).status === 401)
check('wrong password is rejected', (await call('/', { headers: { authorization: `Basic ${Buffer.from('tester:wrong').toString('base64')}` } })).status === 401)
check('wrong-length password is rejected', (await call('/', { headers: { authorization: `Basic ${Buffer.from('tester:secret-extra').toString('base64')}` } })).status === 401)
check('cross-origin requests are rejected', (await call('/', { headers: { origin: 'https://evil.test' } })).status === 403)
let rejected = false
try {
	await new LocalServer(() => store).apply({
		localServer: { enabled: true, port: 23456, bind: '0.0.0.0', username: 'a', password: 'b' }
	})
} catch {
	rejected = true
}
check('non-loopback bind is rejected', rejected)
let portError = ''
try {
	await new LocalServer(() => store).apply({
		localServer: { enabled: true, port, bind: '127.0.0.1', username: 'u', password: 'p' }
	})
} catch (err) {
	portError = String(err)
}
check('port conflict is readable', portError.includes('already in use'))

console.log('\nread routes:')
const listed = await call('/notes')
check('notes list returns the seeded note', listed.status === 200 && listed.data.some((n) => n.path === 'work/note.md'))
const searched = await call('/notes?keyword=zebra')
check('keyword search narrows the list', searched.status === 200 && searched.data.length === 1 && searched.data[0].path === 'work/note.md')
const limited = await call('/notes?limit=1&skip=1')
check('skip and limit are applied', limited.status === 200 && limited.data.length <= 1)
const note = await call('/notes/work/note.md')
check('note read returns full body', note.status === 200 && note.data.body.includes('Zebra in the meadow.'))
check('note read returns frontmatter title', note.data.frontmatter.title === 'Alpha note')
check('traversal is rejected', (await call('/notes/..%2F..%2Fetc%2Fpasswd')).status === 400)
check('unknown route is 404', (await call('/missing')).status === 404)
check('notebooks are listed', (await call('/notebooks')).data.includes('work'))
check('tags are listed', (await call('/tags')).data.includes('work'))

console.log('\npath policy:')
check('dot-directory read is rejected', (await call('/notes/.git/config')).status === 400)
check('dot-directory write is rejected', (await call('/notes/.vault/tags.json', { method: 'PUT', body: { body: 'pwned\n' } })).status === 400)
check('metadata file is untouched', (await readFile(join(vault, '.vault', 'tags.json'), 'utf8')) === '{}\n')
check('non-markdown paths are rejected', (await call('/notes/work/note.txt')).status === 400)
check('dot-notebook creation is rejected', (await call('/notes', { method: 'POST', body: { notebook: '.vault', title: 'x' } })).status === 400)
check('a nested notebook still works', (await call('/notes', { method: 'POST', body: { notebook: 'work/deep', title: 'Nested' } })).status === 201)

console.log('\nwrite routes:')
const created = await call('/notes', {
	method: 'POST',
	body: { notebook: 'work', title: 'Made by API', body: 'Fresh body.\n' }
})
check('create returns the new note', created.status === 201 && typeof created.data.path === 'string')
const createdPath = created.data.path
const createdRead = await call(`/notes/${createdPath}`)
check('created note can be read back', createdRead.data.body.includes('Fresh body.'))
const updated = await call(`/notes/${createdPath}`, { method: 'PUT', body: { body: 'Edited body.\n' } })
check('body update preserves frontmatter', updated.status === 200 && updated.data.title === 'Made by API')
const patched = await call(`/notes/${createdPath}`, { method: 'PUT', body: { frontmatter: { status: 'completed' } } })
check('frontmatter patch is applied', patched.status === 200 && patched.data.status === 'completed')
check('empty update is rejected', (await call(`/notes/${createdPath}`, { method: 'PUT', body: {} })).status === 400)
check('delete moves the note to trash', (await call(`/notes/${createdPath}`, { method: 'DELETE' })).status === 200)
check('trashed note is gone from the list', !(await call('/notes')).data.some((n) => n.path === createdPath))
check('trash contains the note', (await store.listTrash()).some((n) => n.path.includes(createdPath.split('/').pop())))

console.log('\nfrontmatter validation:')
check('prototype key is rejected over HTTP', (await call('/notes/work/note.md', {
	method: 'PUT',
	body: { frontmatter: JSON.parse('{"__proto__":{"polluted":true}}') }
})).status === 400)
check('nested value is rejected over HTTP', (await call('/notes/work/note.md', {
	method: 'PUT',
	body: { frontmatter: { title: { nested: true } } }
})).status === 400)
check('rejected patch left the note intact', (await call('/notes/work/note.md')).data.frontmatter.title === 'Alpha note')

console.log('\nrate limit:')
let rateLimited = false
for (let i = 0; i < 150 && !rateLimited; i++) {
	rateLimited = (await call('/')).status === 429
}
check('a burst is rate limited', rateLimited)

console.log('\nshutdown:')
await server.apply({ localServer: { enabled: false } })
check('disabling stops the listener', !server.running)
await server.close()
store.close()
summary()
