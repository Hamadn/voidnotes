#!/usr/bin/env node
// stdio MCP server backed by voidnotes' local HTTP API.
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const configuredUrl = process.env['VOIDNOTES_SERVER_URL'] ?? 'http://127.0.0.1:19840'
let baseUrl
try {
	baseUrl = new URL(configuredUrl)
} catch {
	console.error('VOIDNOTES_SERVER_URL is not a valid URL.')
	process.exit(1)
}
if (baseUrl.protocol !== 'http:' || !['127.0.0.1', '::1', '[::1]', 'localhost'].includes(baseUrl.hostname) || baseUrl.username || baseUrl.password) {
	console.error('VOIDNOTES_SERVER_URL must be a loopback http:// URL without credentials.')
	process.exit(1)
}

const config = {
	baseUrl: baseUrl.href,
	username: process.env['VOIDNOTES_USERNAME'] ?? '',
	password: process.env['VOIDNOTES_PASSWORD'] ?? ''
}

if (!config.username || !config.password) {
	console.error('Set VOIDNOTES_USERNAME and VOIDNOTES_PASSWORD before starting the MCP server.')
	process.exit(1)
}

function noteUrl(path) {
	return `/notes/${encodeURIComponent(path)}`
}

async function api(path, options = {}) {
	const url = new URL(path, config.baseUrl)
	for (const [key, value] of Object.entries(options.query ?? {})) {
		if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
	}
	const token = Buffer.from(`${config.username}:${config.password}`).toString('base64')
	const response = await fetch(url, {
		method: options.method ?? 'GET',
		// Never forward the Basic credentials to a redirect target.
		redirect: 'error',
		headers: {
			authorization: `Basic ${token}`,
			'content-type': 'application/json'
		},
		body: options.body === undefined ? undefined : JSON.stringify(options.body)
	})
	const text = await response.text()
	if (!response.ok) throw new Error(`voidnotes API ${response.status}: ${text}`)
	return text ? JSON.parse(text) : null
}

function result(value) {
	return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
}

function wrapped(handler) {
	return async (args) => {
		try {
			return await handler(args)
		} catch (err) {
			return { content: [{ type: 'text', text: String(err instanceof Error ? err.message : err) }], isError: true }
		}
	}
}

const server = new McpServer({ name: 'voidnotes', version: '0.1.0' })

server.registerResource(
	'note',
	new ResourceTemplate('voidnotes://note/{path}', { list: undefined }),
	{ description: 'A note in the open vault', mimeType: 'application/json' },
	async (uri, vars) => {
		const raw = Array.isArray(vars.path) ? vars.path[0] : vars.path
		let path
		try {
			path = decodeURIComponent(raw ?? '')
		} catch {
			throw new Error(`invalid note path in resource URI: ${raw ?? ''}`)
		}
		const note = await api(noteUrl(path))
		return {
			contents: [{ uri: uri.href, text: JSON.stringify(note, null, 2), mimeType: 'application/json' }]
		}
	}
)

server.tool(
	'voidnotes_list_notes',
	'List notes with optional search and paging; bodies are short excerpts.',
	{
		keyword: z.string().optional(),
		sort: z.enum(['updatedAt', 'createdAt', 'title']).optional(),
		descending: z.boolean().optional(),
		limit: z.number().int().min(1).optional(),
		skip: z.number().int().min(0).optional()
	},
	wrapped(async (args) => result(await api('/notes', { query: args })))
)

server.tool(
	'voidnotes_search_notes',
	'Find notes whose title or body contains every search term.',
	{ keyword: z.string().min(1) },
	wrapped(async (args) => result(await api('/notes', { query: { keyword: args.keyword } })))
)

server.tool(
	'voidnotes_read_note',
	'Read a note in full, or only a range of its lines.',
	{
		path: z.string().min(1),
		from: z.number().int().min(1).optional(),
		to: z.number().int().min(1).optional()
	},
	wrapped(async (args) => {
		const note = await api(noteUrl(args.path))
		if (args.from === undefined && args.to === undefined) return result(note)
		const lines = String(note.body ?? '').split('\n')
		const from = args.from ?? 1
		const to = args.to ?? lines.length
		return result({
			path: note.path,
			frontmatter: note.frontmatter,
			lines: { from, to },
			body: lines.slice(from - 1, to).join('\n')
		})
	})
)

server.tool(
	'voidnotes_create_note',
	'Create a note in the vault, optionally with markdown body text.',
	{
		title: z.string().min(1),
		notebook: z.string().optional(),
		body: z.string().optional()
	},
	wrapped(async (args) => result(await api('/notes', { method: 'POST', body: args })))
)

server.tool(
	'voidnotes_update_note',
	'Replace a note body and/or merge fields into its frontmatter.',
	{
		path: z.string().min(1),
		body: z.string().optional(),
		frontmatter: z.record(z.string(), z.unknown()).optional()
	},
	wrapped(async (args) => {
		const { path, ...patch } = args
		if (patch.body === undefined && patch.frontmatter === undefined) {
			throw new Error('Provide body or frontmatter.')
		}
		return result(await api(noteUrl(path), { method: 'PUT', body: patch }))
	})
)

server.tool(
	'voidnotes_patch_note',
	'Apply exact string replacements to a note body in one save.',
	{
		path: z.string().min(1),
		edits: z.array(z.object({
			old_string: z.string().min(1),
			new_string: z.string()
		})).min(1)
	},
	wrapped(async (args) => {
		const note = await api(noteUrl(args.path))
		let body = String(note.body ?? '')
		for (const edit of args.edits) {
			const count = body.split(edit.old_string).length - 1
			if (count !== 1) throw new Error(`Expected one match, found ${count}: ${edit.old_string}`)
			// A callback replacer keeps `$&`, `$'` and `$1` literal in MCP input.
			body = body.replace(edit.old_string, () => edit.new_string)
		}
		const saved = await api(noteUrl(args.path), { method: 'PUT', body: { body } })
		return result({ path: saved.path, replacements: args.edits.length })
	})
)

server.tool(
	'voidnotes_list_notebooks',
	'List the notebooks used by notes in the open vault.',
	{},
	wrapped(async () => result(await api('/notebooks')))
)

server.tool(
	'voidnotes_list_tags',
	'List the tags used by notes in the open vault.',
	{},
	wrapped(async () => result(await api('/tags')))
)

try {
	await server.connect(new StdioServerTransport())
	console.error('Voidnotes MCP server running on stdio')
} catch (err) {
	console.error('Fatal error running voidnotes MCP server:', err)
	process.exit(1)
}
