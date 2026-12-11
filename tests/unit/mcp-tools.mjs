// The MCP wire contract: bare tool names, one per capability.
// Guards the advertised names without needing the app or a display.
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { check, section, summary } from '../helpers/check.mjs'
import { root } from '../helpers/paths.mjs'

const request = [
	{ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
	{ jsonrpc: '2.0', method: 'notifications/initialized' },
	{ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }
].map((message) => JSON.stringify(message)).join('\n') + '\n'

const reply = await new Promise((resolve) => {
	const child = spawnSync(process.execPath, [join(root, 'mcp', 'server.mjs')], {
		cwd: root,
		encoding: 'utf8',
		input: request,
		timeout: 10_000,
		env: {
			...process.env,
			VOIDNOTES_SERVER_URL: 'http://127.0.0.1:19841/v1',
			VOIDNOTES_USERNAME: 'tester',
			VOIDNOTES_PASSWORD: 'secret'
		}
	})
	const messages = String(child.stdout ?? '')
		.split('\n')
		.filter(Boolean)
		.map((line) => {
			try {
				return JSON.parse(line)
			} catch {
				return null
			}
		})
	resolve(messages.find((message) => message?.id === 2) ?? null)
})

const names = (reply?.result?.tools ?? []).map((tool) => tool.name)

section('mcp tool contract')
check('tools/list answers over stdio', names.length > 0)
check('no tool repeats the server name', names.every((name) => !name.startsWith('voidnotes_')), names.join(','))
check('the core note tools are present', [
	'list_notes', 'query_notes', 'count_notes', 'changes',
	'read_note', 'create_note', 'update_note', 'patch_note',
	'list_trash', 'empty_trash', 'batch_notes'
].every((name) => names.includes(name)))
check('the removed search tool is not advertised', !names.includes('search_notes'))
check('every tool name is unique', new Set(names).size === names.length, names.join(','))

summary()
