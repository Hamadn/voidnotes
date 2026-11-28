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
		'voidnotes_list_notes', 'voidnotes_read_note', 'voidnotes_search_notes',
		'voidnotes_create_note', 'voidnotes_update_note', 'voidnotes_patch_note'
	].every((name) => names.includes(name)))
	check('MCP exposes notebook and tag tools', names.includes('voidnotes_list_notebooks') && names.includes('voidnotes_list_tags'))

	console.log('\nread tools:')
	const listed = payload(await client.callTool({ name: 'voidnotes_list_notes', arguments: { limit: 10 } }))
	check('list notes returns the fixture notes', Array.isArray(listed) && listed.some((note) => note.path === 'work/alpha.md'))
	const found = payload(await client.callTool({ name: 'voidnotes_search_notes', arguments: { keyword: 'alpha' } }))
	check('search finds a matching note', found.length === 1 && found[0].path === 'work/alpha.md')
	const note = payload(await client.callTool({ name: 'voidnotes_read_note', arguments: { path: 'work/alpha.md' } }))
	check('read note returns the full body', note.body.includes('Alpha summary for the list.'))
	const summaryLine = note.body.split('\n').findIndex((line) => line.includes('Alpha summary')) + 1
	const range = payload(await client.callTool({ name: 'voidnotes_read_note', arguments: { path: 'work/alpha.md', from: summaryLine, to: summaryLine } }))
	check('read note can return a line range', range.body === 'Alpha summary for the list.')
	const notebooks = payload(await client.callTool({ name: 'voidnotes_list_notebooks', arguments: {} }))
	check('notebooks are listed', notebooks.includes('work'))
	const tags = payload(await client.callTool({ name: 'voidnotes_list_tags', arguments: {} }))
	check('tags are listed', tags.includes('planning'))
	const resource = await client.readResource({ uri: `voidnotes://note/${encodeURIComponent('work/alpha.md')}` })
	check('note resource is readable', resource.contents[0]?.text?.includes('Alpha note'))

	console.log('\nwrite tools:')
	const created = payload(await client.callTool({
		name: 'voidnotes_create_note',
		arguments: { title: 'From MCP', notebook: 'work', body: 'MCP body.\n' }
	}))
	check('create note writes a file', typeof created.path === 'string')
	const patched = payload(await client.callTool({
		name: 'voidnotes_patch_note',
		arguments: { path: created.path, edits: [{ old_string: 'MCP body.', new_string: 'Patched by MCP.' }] }
	}))
	check('patch note reports replacements', patched.replacements === 1)
	const reread = payload(await client.callTool({ name: 'voidnotes_read_note', arguments: { path: created.path } }))
	check('patched body is readable', reread.body.includes('Patched by MCP.'))
	await client.callTool({
		name: 'voidnotes_patch_note',
		arguments: { path: created.path, edits: [{ old_string: 'Patched by MCP.', new_string: 'Cost is $& dollars' }] }
	})
	const dollars = payload(await client.callTool({ name: 'voidnotes_read_note', arguments: { path: created.path } }))
	check('patch replacements keep $ sequences literal', dollars.body.includes('Cost is $& dollars'))
	const updated = payload(await client.callTool({
		name: 'voidnotes_update_note',
		arguments: { path: created.path, frontmatter: { status: 'completed' } }
	}))
	check('update note patches frontmatter', updated.status === 'completed')
	const badPatch = await client.callTool({
		name: 'voidnotes_patch_note',
		arguments: { path: created.path, edits: [{ old_string: 'not present', new_string: 'x' }] }
	})
	check('ambiguous patch is an error', badPatch.isError === true)
} finally {
	await client?.close().catch(() => {})
	await app.close()
}

summary()
