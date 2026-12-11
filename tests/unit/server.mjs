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
const server = new LocalServer(() => store, '9.9.9-test')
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
	return {
		status: response.status,
		data,
		etag: response.headers.get('etag'),
		apiVersion: response.headers.get('x-api-version'),
		totalRows: response.headers.get('x-total-rows'),
		cursor: response.headers.get('x-cursor')
	}
}

console.log('server lifecycle and auth:')
check('listener is running', server.running)
const root = await call('/')
check('root reports status, app version and API version', root.data.ok === true && root.data.version === '9.9.9-test' && root.data.apiVersion === 'v1' && root.apiVersion === 'v1')
check('versioned root works', (await call('/v1/')).data.ok === true)
check('versioned note routes work', (await call('/v1/notes?limit=1')).status === 200)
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
check('note read exposes ETag and an id', note.etag === `"${note.data.etag}"` && note.data.id.startsWith('path:'))
check('ETag is stable across reads', (await call('/notes/work/note.md')).etag === note.etag)
check('list entries carry id and etag', listed.data.every((n) => typeof n.id === 'string' && /^[0-9a-f]{64}$/.test(n.etag)))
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
check('created note carries a note: id and ETag', createdRead.data.id.startsWith('note:') && createdRead.etag === `"${createdRead.data.etag}"`)
const badCreate = await call('/notes', { method: 'POST', body: { notebook: 'work', title: 'Never created', body: 42 } })
check('a non-string body is rejected before creation', badCreate.status === 400
	&& !(await call('/notes?limit=100')).data.some((n) => n.title === 'Never created'))

console.log('\nconditional writes:')
const stale = await call(`/notes/${createdPath}`, {
	method: 'PUT',
	body: { body: 'Stale.\n' },
	headers: { 'if-match': '"0000000000000000000000000000000000000000000000000000000000000000"' }
})
check('a stale If-Match returns 412 with the current ETag', stale.status === 412 && stale.data.etag === createdRead.data.etag)
check('a stale write left the note intact', (await call(`/notes/${createdPath}`)).data.body.includes('Fresh body.'))
const conditional = await call(`/notes/${createdPath}`, {
	method: 'PUT',
	body: { body: 'Conditional.\n' },
	headers: { 'if-match': createdRead.etag }
})
check('a current If-Match succeeds and rotates the ETag', conditional.status === 200 && conditional.etag !== createdRead.etag && conditional.data.etag === conditional.etag?.replace(/"/g, ''))

const updated = await call(`/notes/${createdPath}`, { method: 'PUT', body: { body: 'Edited body.\n' } })
check('body update preserves frontmatter', updated.status === 200 && updated.data.title === 'Made by API')
const patched = await call(`/notes/${createdPath}`, { method: 'PUT', body: { frontmatter: { status: 'completed' } } })
check('frontmatter patch is applied', patched.status === 200 && patched.data.status === 'completed')
const beforeCombined = (await call('/_changes?limit=1')).data.last_seq
const combined = await call(`/notes/${createdPath}`, { method: 'PUT', body: { body: 'Combined body.\n', frontmatter: { status: 'active' } } })
check('a combined body+frontmatter update applies both', combined.status === 200 && combined.data.status === 'active'
	&& (await call(`/notes/${createdPath}`)).data.body === 'Combined body.\n')
const combinedChanges = await call(`/_changes?since=${beforeCombined}`)
check('a combined update emits exactly one change event', combinedChanges.data.results.filter((c) => c.path === createdPath).length === 1,
	JSON.stringify(combinedChanges.data.results))
check('empty update is rejected', (await call(`/notes/${createdPath}`, { method: 'PUT', body: {} })).status === 400)
check('delete moves the note to trash', (await call(`/notes/${createdPath}`, { method: 'DELETE' })).status === 200)
check('trashed note is gone from the list', !(await call('/notes')).data.some((n) => n.path === createdPath))
check('trash contains the note', (await store.listTrash()).some((n) => n.path.includes(createdPath.split('/').pop())))

const doomed = await call('/notes', { method: 'POST', body: { title: 'Doomed' } })
const doomedEtag = (await call(`/notes/${doomed.data.path}`)).etag
check('delete with a stale If-Match is rejected', (await call(`/notes/${doomed.data.path}`, {
	method: 'DELETE', headers: { 'if-match': '"nope"' }
})).status === 412)
check('a rejected delete leaves the note in place', (await call(`/notes/${doomed.data.path}`)).status === 200)
check('delete with the current If-Match succeeds', (await call(`/notes/${doomed.data.path}`, {
	method: 'DELETE', headers: { 'if-match': doomedEtag }
})).status === 200)

const race = await call('/notes', { method: 'POST', body: { title: 'Race ETag', body: 'start\n' } })
const raceEtag = (await call(`/notes/${race.data.path}`)).etag
const [winA, winB] = await Promise.all([
	call(`/notes/${race.data.path}`, { method: 'PUT', body: { body: 'winner A\n' }, headers: { 'if-match': raceEtag } }),
	call(`/notes/${race.data.path}`, { method: 'PUT', body: { body: 'winner B\n' }, headers: { 'if-match': raceEtag } })
])
check('two writers sharing one ETag: one wins, one gets 412',
	[winA.status, winB.status].includes(200) && [winA.status, winB.status].includes(412))

console.log('\nnotebooks:')
const nb = await call('/notebooks', { method: 'POST', body: { path: 'work/projects/api' } })
check('notebook is created', nb.status === 201 && nb.data.path === 'work/projects/api')
check('new notebook is listed', (await call('/notebooks')).data.includes('work/projects/api'))
const nbNote = await call('/notes', { method: 'POST', body: { notebook: 'work/projects/api', title: 'In API book' } })
check('a note can be created in the new notebook', nbNote.status === 201 && nbNote.data.path.startsWith('work/projects/api/'))
const nbRenamed = await call(`/notebooks/${encodeURIComponent('work/projects/api')}`, {
	method: 'PATCH', body: { path: 'work/renamed-api' }
})
check('notebook rename succeeds', nbRenamed.status === 200 && nbRenamed.data.path === 'work/renamed-api')
check('notes follow the renamed notebook', (await call('/notes')).data.some((n) => n.path === 'work/renamed-api/In API book.md'))
check('dot notebooks are rejected', (await call('/notebooks', { method: 'POST', body: { path: '.vault/nope' } })).status === 400)
const nbDeleted = await call(`/notebooks/${encodeURIComponent('work/renamed-api')}`, { method: 'DELETE' })
check('deleting a notebook trashes its notes', nbDeleted.status === 200 && nbDeleted.data.trashed === 1)
check('the notebook folder is gone', !(await call('/notebooks')).data.includes('work/renamed-api'))

console.log('\ntags:')
const tagCreated = await call('/tags', { method: 'POST', body: { name: 'api-tag', color: 'teal' } })
check('tag is registered with a color', tagCreated.status === 201 && tagCreated.data.color === 'teal')
check('registered tag appears in the list', (await call('/tags')).data.includes('api-tag'))
await call('/notes/work/note.md', { method: 'PUT', body: { frontmatter: { tags: ['work', 'api-tag'] } } })
check('tag color round-trips', (await call('/tags/api-tag')).data.color === 'teal')
const tagRenamed = await call('/tags/api-tag', { method: 'PATCH', body: { name: 'renamed-api-tag', color: 'blue' } })
check('renaming a tag updates notes', tagRenamed.status === 200 && tagRenamed.data.updatedNotes === 1)
check('note carries the renamed tag', (await call('/notes/work/note.md')).data.frontmatter.tags.includes('renamed-api-tag'))
check('old tag is gone from the list', !(await call('/tags')).data.includes('api-tag'))
const tagDeleted = await call('/tags/renamed-api-tag', { method: 'DELETE' })
check('deleting a tag de-associates it', tagDeleted.status === 200 && tagDeleted.data.updatedNotes === 1)
check('note no longer carries the tag', !(await call('/notes/work/note.md')).data.frontmatter.tags.includes('renamed-api-tag'))

console.log('\ntrash lifecycle:')
const trashMe = await call('/notes', { method: 'POST', body: { title: 'Trash me', notebook: 'work', body: 'bye\n' } })
await call(`/notes/${encodeURIComponent(trashMe.data.path)}`, { method: 'DELETE' })
check('trashed note appears in the trash list', (await call('/trash')).data.some((n) => n.path.endsWith('Trash me.md')))
const restored = await call(`/trash/${encodeURIComponent('Trash me.md')}`, { method: 'POST' })
check('a trashed note can be restored', restored.status === 200 && restored.data.path === 'work/Trash me.md')
await call(`/notes/${encodeURIComponent(restored.data.path)}`, { method: 'DELETE' })
const permanent = await call(`/trash/${encodeURIComponent('Trash me.md')}`, { method: 'DELETE' })
check('a trashed note can be deleted permanently', permanent.status === 200)
check('permanently deleted note is gone', !(await call('/trash')).data.some((n) => n.path.endsWith('Trash me.md')))

console.log('\nnote actions and batches:')
const actionNote = await call('/notes', { method: 'POST', body: { title: 'Action note', notebook: 'work', body: 'body\n' } })
const renamedNote = await call(`/note-actions/${encodeURIComponent(actionNote.data.path)}`, {
	method: 'POST', body: { action: 'rename', title: 'Renamed by API' }
})
check('rename action updates title and path', renamedNote.status === 200 && renamedNote.data.title === 'Renamed by API')
const movedNote = await call(`/note-actions/${encodeURIComponent(renamedNote.data.path)}`, {
	method: 'POST', body: { action: 'move', notebook: 'work/deep' }
})
check('move action relocates the note', movedNote.status === 200 && movedNote.data.path.startsWith('work/deep/'))
const duplicated = await call(`/note-actions/${encodeURIComponent(movedNote.data.path)}`, {
	method: 'POST', body: { action: 'duplicate' }
})
check('duplicate action creates a distinct note', duplicated.status === 201 && duplicated.data.id !== movedNote.data.id)

const batchA = await call('/notes', { method: 'POST', body: { title: 'Batch A', notebook: 'work', body: 'a\n' } })
const batchB = await call('/notes', { method: 'POST', body: { title: 'Batch B', notebook: 'work', body: 'b\n' } })
const batch = await call('/notes/batch', {
	method: 'POST',
	body: { paths: [batchA.data.path, batchB.data.path], action: 'status', value: 'completed' }
})
check('batch status updates every note', batch.status === 200 && batch.data.count === 2)
check('batch status is persisted', (await call(`/notes/${encodeURIComponent(batchA.data.path)}`)).data.frontmatter.status === 'completed')
const batchTag = await call('/notes/batch', {
	method: 'POST', body: { paths: [batchA.data.path], action: 'tag', value: 'bulk' }
})
check('batch tag adds the tag', batchTag.status === 200 && (await call(`/notes/${encodeURIComponent(batchA.data.path)}`)).data.frontmatter.tags.includes('bulk'))
const batchPartial = await call('/notes/batch', {
	method: 'POST', body: { paths: [batchA.data.path, 'work/does-not-exist.md'], action: 'status', value: 'active' }
})
check('one bad path does not lose the other batch results', batchPartial.status === 200 && batchPartial.data.count === 2
	&& typeof batchPartial.data.results[1]?.error === 'string'
	&& (await call(`/notes/${encodeURIComponent(batchA.data.path)}`)).data.frontmatter.status === 'active')
await call(`/notes/${encodeURIComponent(batchA.data.path)}`, { method: 'PUT', body: { frontmatter: { status: 'completed' } } })
const batchUntag = await call('/notes/batch', {
	method: 'POST', body: { paths: [batchA.data.path], action: 'untag', value: 'bulk' }
})
check('batch untag removes the tag', batchUntag.status === 200 && !(await call(`/notes/${encodeURIComponent(batchA.data.path)}`)).data.frontmatter.tags.includes('bulk'))
const batchMove = await call('/notes/batch', {
	method: 'POST', body: { paths: [batchA.data.path], action: 'move', value: 'work/deep' }
})
check('batch move relocates the note', batchMove.status === 200 && batchMove.data.results[0].path.startsWith('work/deep/'))
const batchTrash = await call('/notes/batch', {
	method: 'POST', body: { paths: [batchB.data.path], action: 'trash' }
})
check('batch trash moves the note', batchTrash.status === 200 && batchTrash.data.results[0].trashed === true)
check('invalid batch actions are rejected', (await call('/notes/batch', {
	method: 'POST', body: { paths: ['work/note.md'], action: ' fly', value: 'x' }
})).status === 400)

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
const forged = await call('/notes/work/note.md', {
	method: 'PUT', body: { frontmatter: { id: 'note:forged' } }
})
check('frontmatter patches cannot change the note id', forged.status === 200 && (await call('/notes/work/note.md')).data.frontmatter.id !== 'note:forged')

console.log('\nquery semantics:')
const byBook = await call('/notes?notebook=work/deep')
check('notebook filter narrows the list', byBook.status === 200 && byBook.data.length > 0 && byBook.data.every((n) => n.notebook === 'work/deep'))
check('list exposes totalRows and cursor headers', byBook.totalRows === String(byBook.data.length) && byBook.cursor === 'null')
const withChildren = await call('/notes?notebook=work&includeChildren=true')
check('includeChildren adds descendant notebooks', withChildren.data.some((n) => n.notebook.includes('/')) && withChildren.data.length > byBook.data.length)
const byTag = await call('/notes?tag=work')
check('tag filter matches frontmatter tags', byTag.status === 200 && byTag.data.length > 0 && byTag.data.every((n) => n.tags.includes('work')))
const byStatus = await call('/notes?status=completed')
check('status filter matches frontmatter status', byStatus.status === 200 && byStatus.data.length > 0 && byStatus.data.every((n) => n.status === 'completed'))
const firstPage = await call('/notes/query?limit=1&sort=updatedAt')
check('query returns totalRows, cursor and query echo', firstPage.status === 200 && firstPage.data.totalRows > 1 && firstPage.data.cursor !== null && firstPage.data.query.limit === 1)
check('limit=0 is rejected', (await call('/notes?limit=0')).status === 400)
check('negative limit is rejected', (await call('/notes/query?limit=-2')).status === 400)
check('count rejects limit=0', (await call('/notes/count?limit=0')).status === 400)
const secondPage = await call(`/notes/query?limit=1&skip=${firstPage.data.cursor.skip}`)
check('the cursor fetches the next row', secondPage.data.rows.length === 1 && secondPage.data.rows[0].path !== firstPage.data.rows[0].path)
const counted = await call('/notes/count?notebook=work/deep')
check('count agrees with the filtered list', counted.status === 200 && counted.data.count === byBook.data.length)
await call('/notes/work/note.md', { method: 'PUT', body: { frontmatter: { pinned: true } } })
const pinnedFirst = await call('/notes?pinnedFirst=true')
check('pinnedFirst puts pinned notes first', pinnedFirst.data[0]?.pinned === true)

console.log('\nchanges feed:')
const changes = await call('/_changes?limit=5')
check('changes are monotonic', changes.status === 200 && changes.data.results.length > 0 && changes.data.results.every((c, i, all) => i === 0 || c.seq > all[i - 1].seq))
const since = changes.data.results[0].seq
const later = await call(`/_changes?since=${since}`)
check('since skips older changes', later.data.results.every((c) => c.seq > since))
const withDocs = await call('/_changes?include_docs=true&limit=1')
check('include_docs adds note content', typeof withDocs.data.results[0]?.doc?.body === 'string')

console.log('\nserver-side patch and ranges:')
const patchNote = await call('/notes', { method: 'POST', body: { title: 'Patch target', body: 'one\n$& dollars\nthree\n' } })
const patchPath = encodeURIComponent(patchNote.data.path)
const range = await call(`/notes/${patchPath}?from=2&to=2`)
check('line range returns only the requested line', range.status === 200 && range.data.body === '$& dollars' && range.data.lines.from === 2)
check('invalid line ranges are rejected', (await call(`/notes/${patchPath}?from=3&to=2`)).status === 400)
const patchEtag = (await call(`/notes/${patchPath}`)).etag
const serverPatched = await call(`/note-actions/${patchPath}`, {
	method: 'POST',
	body: { action: 'patch', edits: [{ old_string: '$& dollars', new_string: 'replaced' }] },
	headers: { 'if-match': patchEtag }
})
check('server patch applies an exact edit', serverPatched.status === 200 && serverPatched.data.replacements === 1)
check('patch output keeps literal $ sequences', (await call(`/notes/${patchPath}`)).data.body.includes('replaced'))
const ambiguousPatch = await call(`/note-actions/${patchPath}`, {
	method: 'POST', body: { action: 'patch', edits: [{ old_string: 'not present', new_string: 'x' }] }
})
check('a missing edit target is rejected', ambiguousPatch.status === 409)
const stalePatch = await call(`/note-actions/${patchPath}`, {
	method: 'POST',
	body: { action: 'patch', edits: [{ old_string: 'one', new_string: 'uno' }] },
	headers: { 'if-match': '"stale"' }
})
check('a stale patch precondition is rejected', stalePatch.status === 412)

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
