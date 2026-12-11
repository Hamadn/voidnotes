// Local HTTP server and stdio MCP server against a real app and temp vault.
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'
import { root } from '../helpers/paths.mjs'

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

function payload(result) {
	const text = result.content?.find((part) => part.type === 'text')?.text ?? ''
	if (result.isError) throw new Error(text)
	return JSON.parse(text)
}

const port = await freePort()
const base = `http://127.0.0.1:${port}`
const auth = `Basic ${Buffer.from('mcp:secret').toString('base64')}`
const app = await startApp('mcp', {
	settings: { localServer: { enabled: true, port, bind: '127.0.0.1', username: 'mcp', password: 'secret' } }
})

let client
try {
	let ready = false
	for (let i = 0; i < 50; i++) {
		try {
			const response = await fetch(base, { headers: { authorization: auth } })
			if (response.ok) {
				ready = true
				break
			}
		} catch {
			// app still starting
		}
		await sleep(200)
	}
	check('local server starts from settings', ready)

	const transport = new StdioClientTransport({
		command: process.execPath,
		args: [join(root, 'mcp', 'server.mjs')],
		cwd: root,
		env: {
			...process.env,
			VOIDNOTES_SERVER_URL: base,
			VOIDNOTES_USERNAME: 'mcp',
			VOIDNOTES_PASSWORD: 'secret'
		}
	})
	client = new Client({ name: 'voidnotes-tests', version: '1.0.0' })
	await client.connect(transport)

	const tools = await client.listTools()
	const names = tools.tools.map((tool) => tool.name)
	check('MCP exposes note tools', [
		'list_notes', 'read_note',
		'create_note', 'update_note', 'patch_note'
	].every((name) => names.includes(name)))
	check('MCP exposes notebook and tag tools', names.includes('list_notebooks') && names.includes('list_tags'))

	console.log('\nread tools:')
	const listed = payload(await client.callTool({ name: 'list_notes', arguments: { limit: 10, keyword: 'alpha' } }))
	check('list notes returns the fixture notes', Array.isArray(listed.rows) && listed.rows.some((note) => note.path === 'work/alpha.md'))
	check('list notes reports the full match count', typeof listed.totalRows === 'number' && listed.totalRows >= listed.rows.length)
	const alphaRow = listed.rows.find((note) => note.path === 'work/alpha.md')
	check('list notes rows carry excerpt and etag', typeof alphaRow?.excerpt === 'string' && typeof alphaRow?.etag === 'string')
	const note = payload(await client.callTool({ name: 'read_note', arguments: { path: 'work/alpha.md' } }))
	check('read note returns the full body', note.body.includes('Alpha summary for the list.'))
	check('read note returns a stable id and etag', typeof note.id === 'string' && /^[0-9a-f]{64}$/.test(note.etag ?? ''))
	const summaryLine = note.body.split('\n').findIndex((line) => line.includes('Alpha summary')) + 1
	const range = payload(await client.callTool({ name: 'read_note', arguments: { path: 'work/alpha.md', from: summaryLine, to: summaryLine } }))
	check('read note can return a line range', range.body === 'Alpha summary for the list.')
	const notebooks = payload(await client.callTool({ name: 'list_notebooks', arguments: {} }))
	check('notebooks are listed', notebooks.includes('work'))
	const tags = payload(await client.callTool({ name: 'list_tags', arguments: {} }))
	check('tags are listed', tags.includes('planning'))
	const resource = await client.readResource({ uri: `voidnotes://note/${encodeURIComponent('work/alpha.md')}` })
	check('note resource is readable', resource.contents[0]?.text?.includes('Alpha note'))

	console.log('\nwrite tools:')
	const created = payload(await client.callTool({
		name: 'create_note',
		arguments: { title: 'From MCP', notebook: 'work', body: 'MCP body.\n' }
	}))
	check('create note writes a file', typeof created.path === 'string')
	check('created note has a stable id', created.id.startsWith('note:'))
	const beforePatch = payload(await client.callTool({ name: 'read_note', arguments: { path: created.path } }))
	const patched = payload(await client.callTool({
		name: 'patch_note',
		arguments: { path: created.path, etag: beforePatch.etag, edits: [{ old_string: 'MCP body.', new_string: 'Patched by MCP.' }] }
	}))
	check('patch note reports replacements and the new etag', patched.replacements === 1 && typeof patched.etag === 'string' && patched.etag !== beforePatch.etag)
	const reread = payload(await client.callTool({ name: 'read_note', arguments: { path: created.path } }))
	check('patched body is readable', reread.body.includes('Patched by MCP.'))
	await client.callTool({
		name: 'patch_note',
		arguments: { path: created.path, edits: [{ old_string: 'Patched by MCP.', new_string: 'Cost is $& dollars' }] }
	})
	const dollars = payload(await client.callTool({ name: 'read_note', arguments: { path: created.path } }))
	check('patch replacements keep $ sequences literal', dollars.body.includes('Cost is $& dollars'))
	const updated = payload(await client.callTool({
		name: 'update_note',
		arguments: { path: created.path, frontmatter: { status: 'completed' } }
	}))
	check('update note patches frontmatter', updated.status === 'completed')
	const badPatch = await client.callTool({
		name: 'patch_note',
		arguments: { path: created.path, edits: [{ old_string: 'not present', new_string: 'x' }] }
	})
	check('ambiguous patch is an error', badPatch.isError === true)
	const staleUpdate = await client.callTool({
		name: 'update_note',
		arguments: { path: created.path, body: 'stale writer\n', etag: 'stale-etag' }
	})
	check('a stale MCP update is rejected', staleUpdate.isError === true)
	const stalePatch = await client.callTool({
		name: 'patch_note',
		arguments: { path: created.path, edits: [{ old_string: 'Cost is $& dollars', new_string: 'nope' }], etag: 'stale-etag' }
	})
	check('a stale MCP patch is rejected', stalePatch.isError === true)
	const afterStale = payload(await client.callTool({ name: 'read_note', arguments: { path: created.path } }))
	check('rejected MCP writes left the note intact', afterStale.body.includes('Cost is $& dollars'))

	console.log('\nmanagement tools:')
	const allTools = await client.listTools()
	const namesAfter = allTools.tools.map((tool) => tool.name)
	check('MCP exposes notebook, tag and batch tools', [
		'create_notebook', 'rename_notebook', 'delete_notebook',
		'create_tag', 'rename_tag', 'delete_tag',
		'list_trash', 'restore_note', 'delete_trashed_note', 'empty_trash',
		'rename_note', 'move_note', 'duplicate_note',
		'batch_notes', 'query_notes', 'count_notes', 'changes'
	].every((name) => namesAfter.includes(name)))

	const queried = payload(await client.callTool({ name: 'query_notes', arguments: { limit: 1 } }))
	check('query tool returns totalRows and a cursor', typeof queried.totalRows === 'number' && queried.cursor !== null && Array.isArray(queried.rows))
	const queriedVerbose = payload(await client.callTool({ name: 'query_notes', arguments: { limit: 1, verbose: true } }))
	check('query tool verbose passes the raw response through', typeof queriedVerbose.totalRows === 'number' && Array.isArray(queriedVerbose.rows))
	const counted = payload(await client.callTool({ name: 'count_notes', arguments: {} }))
	check('count tool returns a number', typeof counted.count === 'number' && counted.count > 0)
	const countedVerbose = payload(await client.callTool({ name: 'count_notes', arguments: { verbose: true } }))
	check('count tool verbose passes the raw response through', typeof countedVerbose.count === 'number')
	const changes = payload(await client.callTool({ name: 'changes', arguments: { limit: 3 } }))
	check('changes tool returns a seq-ordered feed', Array.isArray(changes.results) && changes.results.length > 0 && typeof changes.last_seq === 'number')

	const book = payload(await client.callTool({ name: 'create_notebook', arguments: { path: 'work/mcp-book' } }))
	check('create notebook tool works', book.path === 'work/mcp-book')
	const moved = payload(await client.callTool({
		name: 'move_note', arguments: { path: created.path, notebook: 'work/mcp-book' }
	}))
	check('move note tool works', moved.path.startsWith('work/mcp-book/'))
	const tag = payload(await client.callTool({
		name: 'create_tag', arguments: { name: 'mcp-tag', color: 'violet' }
	}))
	check('create tag tool works', tag.color === 'violet')
	const tagged = payload(await client.callTool({
		name: 'batch_notes', arguments: { paths: [moved.path], action: 'tag', value: 'mcp-tag' }
	}))
	check('batch tag tool works', tagged.count === 1)
	const renamedTag = payload(await client.callTool({
		name: 'rename_tag', arguments: { name: 'mcp-tag', to: 'mcp-renamed' }
	}))
	check('rename tag tool updates the note', renamedTag.updatedNotes === 1)
	const afterRename = payload(await client.callTool({ name: 'read_note', arguments: { path: moved.path } }))
	check('renamed tag appears in frontmatter', afterRename.frontmatter.tags.includes('mcp-renamed'))
	const deletedTag = payload(await client.callTool({
		name: 'delete_tag', arguments: { name: 'mcp-renamed' }
	}))
	check('delete tag tool de-associates it', deletedTag.updatedNotes === 1)
	const renamed = payload(await client.callTool({
		name: 'rename_note', arguments: { path: moved.path, title: 'Renamed via MCP' }
	}))
	check('rename note tool works', renamed.title === 'Renamed via MCP')
	const duplicated = payload(await client.callTool({
		name: 'duplicate_note', arguments: { path: renamed.path }
	}))
	check('duplicate note tool creates a distinct note', duplicated.id !== renamed.id)
	const trashed = payload(await client.callTool({
		name: 'batch_notes', arguments: { paths: [duplicated.path], action: 'trash' }
	}))
	check('batch trash tool works', trashed.count === 1)
	const trashList = payload(await client.callTool({ name: 'list_trash', arguments: {} }))
	const trashedPath = trashList.find((note) => note.path.endsWith('Renamed via MCP-copy.md'))?.path
	check('trash list exposes the note', typeof trashedPath === 'string')
	const restored = payload(await client.callTool({
		name: 'restore_note', arguments: { path: trashedPath }
	}))
	check('restore tool puts the note back', restored.path.startsWith('work/mcp-book/'))
	await client.callTool({ name: 'batch_notes', arguments: { paths: [restored.path], action: 'trash' } })
	const trashedAgain = payload(await client.callTool({ name: 'list_trash', arguments: {} }))
	const againPath = trashedAgain.find((note) => note.path.endsWith('Renamed via MCP-copy.md'))?.path
	const permanent = payload(await client.callTool({
		name: 'delete_trashed_note', arguments: { path: againPath }
	}))
	check('permanent delete tool works', permanent.ok === true)
	const throwaway = payload(await client.callTool({
		name: 'create_note', arguments: { title: 'Empty me', notebook: 'work', body: 'bye\n' }
	}))
	await client.callTool({ name: 'batch_notes', arguments: { paths: [throwaway.path], action: 'trash' } })
	const emptied = payload(await client.callTool({ name: 'empty_trash', arguments: {} }))
	check('empty trash tool removes trashed notes', emptied.ok === true && emptied.deleted >= 1)
	const emptiedList = payload(await client.callTool({ name: 'list_trash', arguments: {} }))
	check('trash is empty afterwards', Array.isArray(emptiedList) && emptiedList.length === 0)
	const deletedBook = payload(await client.callTool({
		name: 'delete_notebook', arguments: { path: 'work/mcp-book' }
	}))
	check('delete notebook tool works', deletedBook.path === 'work/mcp-book')

	const v1Transport = new StdioClientTransport({
		command: process.execPath,
		args: [join(root, 'mcp', 'server.mjs')],
		cwd: root,
		env: {
			...process.env,
			VOIDNOTES_SERVER_URL: `${base}/v1`,
			VOIDNOTES_USERNAME: 'mcp',
			VOIDNOTES_PASSWORD: 'secret'
		}
	})
	const v1Client = new Client({ name: 'voidnotes-v1-tests', version: '1.0.0' })
	await v1Client.connect(v1Transport)
	const v1List = payload(await v1Client.callTool({ name: 'list_notes', arguments: { limit: 1 } }))
	check('MCP works against a /v1 base URL', Array.isArray(v1List.rows) && v1List.rows.length > 0)
	await v1Client.close()
} finally {
	await client?.close().catch(() => {})
	await app.close()
}

summary()
