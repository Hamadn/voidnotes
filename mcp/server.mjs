#!/usr/bin/env node
// stdio MCP server backed by voidnotes' local HTTP API.
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const configuredUrl = process.env['VOIDNOTES_SERVER_URL'] ?? 'http://127.0.0.1:19841/v1'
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

const versionPrefix = /^\/v1\/?$/.test(baseUrl.pathname) ? '/v1' : ''

function noteUrl(path) {
	return `/notes/${encodeURIComponent(path)}`
}

async function api(path, options = {}) {
	const url = new URL(`${versionPrefix}${path}`, config.baseUrl)
	for (const [key, value] of Object.entries(options.query ?? {})) {
		if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
	}
	const token = Buffer.from(`${config.username}:${config.password}`).toString('base64')
	const headers = {
		authorization: `Basic ${token}`,
		'content-type': 'application/json'
	}
	if (options.etag) headers['if-match'] = `"${String(options.etag).replace(/^"|"$/g, '')}"`
	const response = await fetch(url, {
		method: options.method ?? 'GET',
		// Never forward the Basic credentials to a redirect target.
		redirect: 'error',
		headers,
		body: options.body === undefined ? undefined : JSON.stringify(options.body)
	})
	const text = await response.text()
	const etag = response.headers.get('etag')?.replace(/^"|"$/g, '') ?? null
	if (!response.ok) throw new Error(`voidnotes API ${response.status}: ${text}`)
	return { data: text ? JSON.parse(text) : null, etag }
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

const queryArgs = {
	keyword: z.string().optional(),
	notebook: z.string().optional(),
	tag: z.string().optional(),
	status: z.string().optional(),
	includeChildren: z.boolean().optional(),
	pinnedFirst: z.boolean().optional(),
	sort: z.enum(['updatedAt', 'createdAt', 'title', 'tagCount']).optional(),
	descending: z.boolean().optional(),
	limit: z.number().int().min(1).optional(),
	skip: z.number().int().min(0).optional()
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
		const { data: note } = await api(noteUrl(path))
		return {
			contents: [{ uri: uri.href, text: JSON.stringify(note, null, 2), mimeType: 'application/json' }]
		}
	}
)

server.tool(
	'voidnotes_list_notes',
	'List notes with optional search and paging; bodies are short excerpts.',
	queryArgs,
	wrapped(async (args) => result((await api('/notes', { query: args })).data))
)

server.tool(
	'voidnotes_query_notes',
	'Query notes with filters and paging; returns rows plus totalRows and a next-page cursor.',
	queryArgs,
	wrapped(async (args) => result((await api('/notes/query', { query: args })).data))
)

server.tool(
	'voidnotes_count_notes',
	'Count notes matching the same filters as list_notes.',
	queryArgs,
	wrapped(async (args) => result((await api('/notes/count', { query: args })).data))
)

server.tool(
	'voidnotes_changes',
	'Read the session change feed: seq-ordered note and vault changes since a checkpoint.',
	{
		since: z.number().int().min(0).optional(),
		limit: z.number().int().min(1).max(500).optional(),
		include_docs: z.boolean().optional()
	},
	wrapped(async (args) => result((await api('/_changes', { query: args })).data))
)

server.tool(
	'voidnotes_search_notes',
	'Find notes whose title or body contains every search term.',
	{ keyword: z.string().min(1) },
	wrapped(async (args) => result((await api('/notes', { query: { keyword: args.keyword } })).data))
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
		const { data: note, etag } = await api(noteUrl(args.path))
		if (args.from === undefined && args.to === undefined) return result(note)
		const lines = String(note.body ?? '').split('\n')
		const from = args.from ?? 1
		const to = args.to ?? lines.length
		return result({
			path: note.path,
			id: note.id,
			etag,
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
	wrapped(async (args) => result((await api('/notes', { method: 'POST', body: args })).data))
)

server.tool(
	'voidnotes_update_note',
	'Replace a note body and/or merge fields into its frontmatter.',
	{
		path: z.string().min(1),
		body: z.string().optional(),
		frontmatter: z.record(z.string(), z.unknown()).optional(),
		etag: z.string().optional()
	},
	wrapped(async (args) => {
		const { path, etag, ...patch } = args
		if (patch.body === undefined && patch.frontmatter === undefined) {
			throw new Error('Provide body or frontmatter.')
		}
		return result((await api(noteUrl(path), { method: 'PUT', body: patch, etag })).data)
	})
)

server.tool(
	'voidnotes_patch_note',
	'Apply exact string replacements to a note body in one save. Pass the etag from read_note to fail if the note changed meanwhile.',
	{
		path: z.string().min(1),
		edits: z.array(z.object({
			old_string: z.string().min(1),
			new_string: z.string()
		})).min(1),
		etag: z.string().optional()
	},
	wrapped(async (args) => {
		const { data: note, etag } = await api(noteUrl(args.path))
		let body = String(note.body ?? '')
		for (const edit of args.edits) {
			const count = body.split(edit.old_string).length - 1
			if (count !== 1) throw new Error(`Expected one match, found ${count}: ${edit.old_string}`)
			// A callback replacer keeps `$&`, `$'` and `$1` literal in MCP input.
			body = body.replace(edit.old_string, () => edit.new_string)
		}
		const saved = await api(noteUrl(args.path), {
			method: 'PUT',
			body: { body },
			etag: args.etag ?? etag ?? undefined
		})
		return result({ path: saved.data.path, replacements: args.edits.length, etag: saved.data.etag })
	})
)

server.tool(
	'voidnotes_list_notebooks',
	'List the notebooks used by notes in the open vault.',
	{},
	wrapped(async () => result((await api('/notebooks')).data))
)

server.tool(
	'voidnotes_list_tags',
	'List the tags used by notes in the open vault.',
	{},
	wrapped(async () => result((await api('/tags')).data))
)

// ── notebooks and tags ────────────────────────────────────────────────────

server.tool(
	'voidnotes_create_notebook',
	'Create a notebook (a folder in the vault).',
	{ path: z.string().min(1) },
	wrapped(async (args) => result((await api('/notebooks', { method: 'POST', body: args })).data))
)

server.tool(
	'voidnotes_rename_notebook',
	'Rename or re-nest a notebook, keeping its notes and icon.',
	{ path: z.string().min(1), to: z.string().min(1) },
	wrapped(async (args) => result((await api(`/notebooks/${encodeURIComponent(args.path)}`, {
		method: 'PATCH', body: { path: args.to }
	})).data))
)

server.tool(
	'voidnotes_delete_notebook',
	'Delete a notebook, moving its notes (including sub-notebooks) to trash.',
	{ path: z.string().min(1) },
	wrapped(async (args) => result((await api(`/notebooks/${encodeURIComponent(args.path)}`, { method: 'DELETE' })).data))
)

server.tool(
	'voidnotes_create_tag',
	'Register a tag with an optional color from the app palette.',
	{ name: z.string().min(1), color: z.string().optional() },
	wrapped(async (args) => result((await api('/tags', { method: 'POST', body: args })).data))
)

server.tool(
	'voidnotes_rename_tag',
	'Rename a tag across every note that carries it, optionally changing its color.',
	{ name: z.string().min(1), to: z.string().min(1), color: z.string().optional() },
	wrapped(async (args) => result((await api(`/tags/${encodeURIComponent(args.name)}`, {
		method: 'PATCH', body: { name: args.to, color: args.color }
	})).data))
)

server.tool(
	'voidnotes_delete_tag',
	'Delete a tag and remove it from every note that carries it.',
	{ name: z.string().min(1) },
	wrapped(async (args) => result((await api(`/tags/${encodeURIComponent(args.name)}`, { method: 'DELETE' })).data))
)

// ── trash, note actions and batches ───────────────────────────────────────

function trashSegment(path) {
	const normalized = String(path).replace(/\\/g, '/')
	if (!normalized.startsWith('.trash/')) throw new Error('path must be a note in trash')
	return normalized.slice('.trash/'.length)
}

server.tool(
	'voidnotes_list_trash',
	'List notes currently in the vault trash.',
	{},
	wrapped(async () => result((await api('/trash')).data))
)

server.tool(
	'voidnotes_restore_note',
	'Restore a trashed note to the notebook it came from.',
	{ path: z.string().min(1) },
	wrapped(async (args) => result((await api(`/trash/${encodeURIComponent(trashSegment(args.path))}`, { method: 'POST' })).data))
)

server.tool(
	'voidnotes_delete_trashed_note',
	'Permanently delete one note from the trash.',
	{ path: z.string().min(1) },
	wrapped(async (args) => result((await api(`/trash/${encodeURIComponent(trashSegment(args.path))}`, { method: 'DELETE' })).data))
)

server.tool(
	'voidnotes_rename_note',
	'Change a note title and its filename.',
	{ path: z.string().min(1), title: z.string().min(1) },
	wrapped(async (args) => result((await api(`/note-actions/${encodeURIComponent(args.path)}`, {
		method: 'POST', body: { action: 'rename', title: args.title }
	})).data))
)

server.tool(
	'voidnotes_move_note',
	'Move a note to another notebook (folder), which may be created on demand.',
	{ path: z.string().min(1), notebook: z.string() },
	wrapped(async (args) => result((await api(`/note-actions/${encodeURIComponent(args.path)}`, {
		method: 'POST', body: { action: 'move', notebook: args.notebook }
	})).data))
)

server.tool(
	'voidnotes_duplicate_note',
	'Duplicate a note with its own stable id.',
	{ path: z.string().min(1) },
	wrapped(async (args) => result((await api(`/note-actions/${encodeURIComponent(args.path)}`, {
		method: 'POST', body: { action: 'duplicate' }
	})).data))
)

server.tool(
	'voidnotes_batch_notes',
	'Apply one action to several notes at once: trash, pin, unpin, move, status, tag or untag.',
	{
		paths: z.array(z.string().min(1)).min(1),
		action: z.enum(['trash', 'pin', 'unpin', 'move', 'status', 'tag', 'untag']),
		value: z.string().optional()
	},
	wrapped(async (args) => result((await api('/notes/batch', { method: 'POST', body: args })).data))
)

try {
	await server.connect(new StdioServerTransport())
	console.error('Voidnotes MCP server running on stdio')
} catch (err) {
	console.error('Fatal error running voidnotes MCP server:', err)
	process.exit(1)
}
