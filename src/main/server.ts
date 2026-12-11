import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname } from 'node:path'
import { etagOf, noteIdForPath, splitNote } from './notes'
import { ExactEdits, NoteBatch, NotePath, TagColorSchema, TagName, parseFrontmatterPatch } from '../shared/schemas'
import type { VaultStore } from './vault'
import { NOTE_STATUSES, type LocalServerSettings, type NoteMeta, type NoteQuery, type NoteQueryResult, type Settings } from '../shared/types'

// Not 19840: that is Inkdrop's default local-server port.
const DEFAULT_PORT = 19841
const DEFAULT_BIND = '127.0.0.1'
const API_VERSION = 'v1'
const MAX_BODY_BYTES = 1024 * 1024
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/** Error carrying an HTTP status, turned into a JSON error response by the server. */
class StatusError extends Error {
	constructor(
		readonly status: number,
		message: string
	) {
		super(message)
	}
}

/** Compares secrets without leaking their length through early return. */
function sameSecret(left: string, right: string): boolean {
	const a = createHash('sha256').update(left).digest()
	const b = createHash('sha256').update(right).digest()
	return timingSafeEqual(a, b)
}

const RATE_WINDOW_MS = 60_000
const RATE_LIMIT = 120
const requestTimes = new Map<string, number[]>()

/** Small token bucket per authenticated user; keeps brute force local. */
function withinRate(key: string): boolean {
	const now = Date.now()
	for (const [id, times] of requestTimes) {
		const recent = times.filter((time) => now - time < RATE_WINDOW_MS)
		if (recent.length === 0) requestTimes.delete(id)
		else requestTimes.set(id, recent)
	}
	const recent = requestTimes.get(key) ?? []
	if (recent.length >= RATE_LIMIT) return false
	recent.push(now)
	requestTimes.set(key, recent)
	return true
}

/** Vault-relative path from a URL segment; rejects traversal and absolute paths. */
function relativePath(raw: string): string | null {
	let decoded: string
	try {
		decoded = decodeURIComponent(raw)
	} catch {
		return null
	}
	decoded = decoded.replace(/\\/g, '/').replace(/^\/+/, '')
	if (!decoded) return null
	return decoded.split('/').some((part) => part === '..' || part === '.') ? null : decoded
}

/** Notebook folders use the same safety rules as note paths. */
function notebookPath(raw: unknown): string | null {
	if (raw === undefined || raw === null || raw === '') return ''
	if (typeof raw !== 'string') return null
	const rel = relativePath(raw)
	if (rel === null) return null
	return rel.split('/').some((part) => part.startsWith('.')) ? null : rel
}

/** A note path from a URL segment: markdown only, no dot-prefixed segments. */
function notePath(raw: string): string | null {
	const rel = relativePath(raw)
	if (!rel || extname(rel).toLowerCase() !== '.md') return null
	return rel.split('/').some((part) => part.startsWith('.')) ? null : rel
}

/** Notebook folder from a URL segment: non-empty, no dot-prefixed parts. */
function notebookDir(raw: string): string | null {
	const rel = relativePath(raw)
	if (!rel || rel.split('/').some((part) => part.startsWith('.'))) return null
	return rel
}

/** A tag name is a single URL segment validated by the shared schema. */
function tagFromUrl(raw: string): string | null {
	let decoded: string
	try {
		decoded = decodeURIComponent(raw)
	} catch {
		return null
	}
	const parsed = TagName.safeParse(decoded)
	return parsed.success ? parsed.data : null
}

/** A trashed note's path is `.trash/` plus one validated relative path. */
function trashPath(raw: string): string | null {
	let decoded: string
	try {
		decoded = decodeURIComponent(raw)
	} catch {
		return null
	}
	const parsed = NotePath.safeParse(decoded)
	return parsed.success && extname(decoded).toLowerCase() === '.md' ? `.trash/${parsed.data}` : null
}

function parseCredentials(header: string): { username: string; password: string } | null {
	const match = /^Basic\s+(\S+)$/i.exec(header.trim())
	if (!match) return null
	const decoded = Buffer.from(match[1] ?? '', 'base64').toString('utf8')
	const colon = decoded.indexOf(':')
	if (colon < 0) return null
	return { username: decoded.slice(0, colon), password: decoded.slice(colon + 1) }
}

function send(res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
	res.writeHead(status, {
		'content-type': 'application/json; charset=utf-8',
		'cache-control': 'no-store',
		'x-api-version': API_VERSION,
		...headers
	})
	res.end(JSON.stringify(value))
}

/** ETags are sent quoted on the wire; note metadata keeps the bare hash. */
function etagHeader(etag: string): string {
	return `"${etag.replace(/^"|"$/g, '')}"`
}

/** Accept `If-Match: "hash"`, `W/"hash"`, a list, or `*`. */
function matchesEtag(header: string | string[] | undefined, current: string): boolean {
	const raw = Array.isArray(header) ? header[0] : header
	if (!raw) return true // absent precondition keeps older clients working
	return raw.split(',').some((part) => {
		const candidate = part.trim().replace(/^W\//, '').replace(/^"|"$/g, '')
		return candidate === '*' || candidate === current
	})
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
	return new Promise((resolve, reject) => {
		let size = 0
		const chunks: Buffer[] = []
		req.on('data', (chunk: Buffer) => {
			size += chunk.length
			if (size > MAX_BODY_BYTES) {
				reject(new Error('request body too large'))
				req.destroy()
				return
			}
			chunks.push(chunk)
		})
		req.on('end', () => {
			try {
				const text = Buffer.concat(chunks).toString('utf8')
				const parsed: unknown = text ? JSON.parse(text) : {}
				resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed)
					? parsed as Record<string, unknown>
					: {})
			} catch (err) {
				reject(err instanceof Error ? err : new Error(String(err)))
			}
		})
		req.on('error', reject)
	})
}

/**
 * A loopback-only HTTP surface over the open vault. It is owned by the main
 * process and follows the local server settings without an app restart.
 */
export class LocalServer {
	private server: Server | null = null
	private signature = ''
	private queue: Promise<void> = Promise.resolve()
	/** Per-note gates live on the store so HTTP and IPC writes share them. */
	private withNoteLock<T>(path: string, run: () => Promise<T>): Promise<T> {
		const store = this.getStore()
		return store ? store.withNoteLock(path, run) : run()
	}

	constructor(
		private getStore: () => VaultStore | null,
		private version = '0.1.0'
	) {}

	/** True while the listener is active. */
	get running(): boolean {
		return this.server !== null
	}

	/** Serialize restarts so rapid settings changes cannot race the listener. */
	async apply(settings: Settings): Promise<void> {
		const run = (): Promise<void> => this.applyNow(settings)
		const next = this.queue.then(run, run)
		this.queue = next.catch(() => {})
		return next
	}

	/** Stop, start, or restart the listener to match the saved settings. */
	private async applyNow(settings: Settings): Promise<void> {
		const config: LocalServerSettings = settings.localServer ?? {}
		const port = Number(config.port ?? DEFAULT_PORT)
		const bind = config.bind ?? DEFAULT_BIND
		const next = JSON.stringify([
			config.enabled === true,
			port,
			bind,
			config.username ?? '',
			config.password ?? ''
		])
		if (next === this.signature) return

		await this.close()
		if (config.enabled !== true) {
			this.signature = next
			return
		}
		if (!Number.isInteger(port) || port < 1 || port > 65535) {
			throw new Error('Local server port must be between 1 and 65535')
		}
		if (!LOOPBACK.has(bind)) {
			throw new Error('Local server bind address must be loopback')
		}
		if (!config.username || !config.password) {
			throw new Error('Local server needs a username and password')
		}

		const credentials = { username: config.username, password: config.password }
		const server = createServer((req, res) => {
			void this.handle(req, res, credentials).catch((err: unknown) => {
				if (!res.headersSent) {
					if (err instanceof StatusError) send(res, err.status, { error: err.message })
					else {
						console.error('[server]', err)
						send(res, 500, { error: String(err) })
					}
				}
			})
		})
		await new Promise<void>((resolve, reject) => {
			const onError = (err: NodeJS.ErrnoException): void => {
				reject(err.code === 'EADDRINUSE' ? new Error(`Port ${port} is already in use`) : err)
			}
			server.once('error', onError)
			server.listen(port, bind, () => {
				server.off('error', onError)
				resolve()
			})
		})
		this.server = server
		this.signature = next
		console.log(`[server] listening on ${bind}:${port}`)
	}

	async close(): Promise<void> {
		const server = this.server
		this.server = null
		this.signature = ''
		if (!server) return
		await new Promise<void>((resolve) => server.close(() => resolve()))
		console.log('[server] stopped')
	}

	/** Return the current hash, or send 412 and null when If-Match is stale. */
	private async requireEtag(
		req: IncomingMessage,
		res: ServerResponse,
		store: VaultStore,
		path: string
	): Promise<string | null> {
		const current = etagOf(await store.read(path))
		if (matchesEtag(req.headers['if-match'], current)) return current
		send(res, 412, { error: 'precondition failed', etag: current }, { etag: etagHeader(current) })
		return null
	}

	private async handle(
		req: IncomingMessage,
		res: ServerResponse,
		credentials: { username: string; password: string }
	): Promise<void> {
		const remote = req.socket.remoteAddress ?? ''
		if (!LOOPBACK.has(remote)) {
			send(res, 403, { error: 'loopback clients only' })
			return
		}
		const origin = req.headers.origin
		const devOrigin = process.env['ELECTRON_RENDERER_URL']
		if (origin && origin !== 'null' && (!devOrigin || origin !== new URL(devOrigin).origin)) {
			send(res, 403, { error: 'cross-origin requests are not allowed' })
			return
		}
		const supplied = parseCredentials(req.headers.authorization ?? '')
		if (!supplied || !sameSecret(supplied.username, credentials.username) || !sameSecret(supplied.password, credentials.password)) {
			res.setHeader('WWW-Authenticate', 'Basic realm="voidnotes"')
			send(res, 401, { error: 'unauthorized' })
			return
		}
		// Only authenticated clients consume the bucket, so a local process
		// cannot starve the MCP server with bogus credentials.
		if (!withinRate(supplied.username)) {
			send(res, 429, { error: 'too many requests' })
			return
		}

		const method = req.method ?? 'GET'
		const url = new URL(req.url ?? '/', 'http://localhost')
		// /v1/... is the versioned form; unprefixed routes remain as aliases.
		const rawPath = url.pathname
		const route = rawPath === `/${API_VERSION}` ? '/'
			: rawPath.startsWith(`/${API_VERSION}/`) ? rawPath.slice(API_VERSION.length + 1) : rawPath
		console.log(`[server] ${method} ${rawPath}`)

		if (route === '/' && method === 'GET') {
			send(res, 200, { name: 'voidnotes', version: this.version, apiVersion: API_VERSION, ok: true })
			return
		}

		const store = this.getStore()
		if (!store) {
			send(res, 503, { error: 'no vault open' })
			return
		}

		if (route === '/notes' && method === 'GET') {
			await this.listNotes(res, store, url.searchParams)
			return
		}
		if (route === '/notes' && method === 'POST') {
			await this.createNote(req, res, store)
			return
		}
		if (route === '/notes/query' && method === 'GET') {
			send(res, 200, await this.queryNotes(store, url.searchParams))
			return
		}
		if (route === '/notes/count' && method === 'GET') {
			const result = await this.queryNotes(store, url.searchParams)
			send(res, 200, { count: result.totalRows })
			return
		}
		if (route === '/_changes' && method === 'GET') {
			await this.changes(res, store, url.searchParams)
			return
		}
		if (route === '/notes/batch' && method === 'POST') {
			await this.batchNotes(req, res, store)
			return
		}
		if (route.startsWith('/note-actions/') && method === 'POST') {
			const actionPath = route.slice('/note-actions/'.length)
			await this.withNoteLock(notePath(actionPath) ?? actionPath, () =>
				this.noteAction(req, res, store, actionPath))
			return
		}
		if (route.startsWith('/notes/')) {
			await this.noteRoute(req, res, store, route.slice('/notes/'.length), url.searchParams)
			return
		}

		if (route === '/notebooks' && method === 'GET') {
			const fromNotes = (await store.list()).map((note) => note.notebook)
			const names = [...new Set([...fromNotes, ...(await store.listNotebooks())])].sort()
			send(res, 200, names)
			return
		}
		if (route === '/notebooks' && method === 'POST') {
			await this.createNotebook(req, res, store)
			return
		}
		if (route.startsWith('/notebooks/')) {
			await this.notebookRoute(req, res, store, route.slice('/notebooks/'.length), method)
			return
		}

		if (route === '/tags' && method === 'GET') {
			const used = (await store.list()).flatMap((note) => note.tags)
			const registered = Object.keys(await store.readMeta('tags'))
			send(res, 200, [...new Set([...used, ...registered])].sort())
			return
		}
		if (route === '/tags' && method === 'POST') {
			await this.createTag(req, res, store)
			return
		}
		if (route.startsWith('/tags/')) {
			await this.tagRoute(req, res, store, route.slice('/tags/'.length), method)
			return
		}

		if (route === '/trash' && method === 'GET') {
			send(res, 200, await store.listTrash())
			return
		}
		if (route === '/trash' && method === 'DELETE') {
			send(res, 200, { ok: true, deleted: await store.emptyTrash() })
			return
		}
		if (route.startsWith('/trash/')) {
			await this.trashRoute(res, store, route.slice('/trash/'.length), method)
			return
		}
		if (route === '/templates' && method === 'GET') {
			send(res, 200, await store.listTemplates())
			return
		}
		send(res, 404, { error: 'not found' })
	}

	/** One query engine behind /notes, /notes/query and /notes/count. */
	private async queryNotes(store: VaultStore, params: URLSearchParams): Promise<NoteQueryResult> {
		const keyword = params.get('keyword') ?? ''
		let rows = keyword ? await store.search(keyword) : await store.list()
		rows = rows.filter((note) => !note.path.startsWith('.trash/'))

		const values = (...names: string[]): string[] =>
			[...new Set(names.flatMap((name) => params.getAll(name).flatMap((value) => value.split(','))))].filter(Boolean)
		const notebooks = values('bookId', 'notebook')
		const tags = values('tagId', 'tag')
		const statuses = values('status').filter((value): value is NoteQuery['statuses'][number] =>
			(NOTE_STATUSES as readonly string[]).includes(value)
		)
		const includeChildren = params.get('includeChildren') === 'true'
		const pinnedFirst = params.get('pinnedFirst') === 'true'
		if (notebooks.length) {
			rows = rows.filter((note) => notebooks.some((book) =>
				note.notebook === book || (includeChildren && note.notebook.startsWith(`${book}/`))
			))
		}
		if (tags.length) rows = rows.filter((note) => tags.some((tag) => note.tags.includes(tag)))
		if (statuses.length) rows = rows.filter((note) => statuses.includes(note.status))

		const requested = params.get('sort') ?? 'updatedAt'
		const sort: NoteQuery['sort'] = requested === 'title' || requested === 'tagCount' || requested === 'createdAt'
			? requested
			: 'updatedAt'
		const descending = params.get('descending') !== 'false'
		const skip = Math.max(0, Number(params.get('skip') ?? 0) || 0)
		const rawLimit = params.get('limit')
		if (rawLimit !== null) {
			const parsed = Number(rawLimit)
			if (!Number.isFinite(parsed) || parsed < 1) {
				throw new StatusError(400, 'limit must be a positive integer')
			}
		}
		const limit = rawLimit === null ? null : Math.floor(Number(rawLimit))
		const tagCounts = new Map<string, number>()
		if (sort === 'tagCount') {
			for (const note of rows) for (const tag of note.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
		}
		const score = (note: NoteMeta): string | number =>
			sort === 'tagCount'
				? note.tags.reduce((sum, tag) => sum + (tagCounts.get(tag) ?? 0), 0)
				: sort === 'title' ? note.title.toLowerCase() : note[sort === 'createdAt' ? 'created' : 'updated']
		rows = [...rows].sort((a, b) => {
			if (pinnedFirst && a.pinned !== b.pinned) return a.pinned ? -1 : 1
			const left = score(a)
			const right = score(b)
			const comparison = typeof left === 'number' && typeof right === 'number'
				? left - right
				: String(left).localeCompare(String(right))
			return descending ? -comparison : comparison
		})

		const totalRows = rows.length
		const page = limit === null ? rows.slice(skip) : rows.slice(skip, skip + limit)
		const cursor = limit === null || skip + page.length >= totalRows
			? null
			: { skip: skip + page.length, limit }
		const query: NoteQuery = {
			keyword, notebooks, tags, statuses, includeChildren, pinnedFirst,
			sort, descending, limit, skip
		}
		return { query, totalRows, cursor, rows: page }
	}

	private async listNotes(res: ServerResponse, store: VaultStore, params: URLSearchParams): Promise<void> {
		const result = await this.queryNotes(store, params)
		send(res, 200, result.rows, {
			'x-total-rows': String(result.totalRows),
			'x-cursor': JSON.stringify(result.cursor)
		})
	}

	/** Session-scoped PouchDB-style changes feed over the open vault. */
	private async changes(res: ServerResponse, store: VaultStore, params: URLSearchParams): Promise<void> {
		const since = Math.max(0, Number(params.get('since') ?? 0) || 0)
		const limit = Math.min(500, Math.max(1, Number(params.get('limit') ?? 50) || 50))
		const includeDocs = params.get('include_docs') === 'true'
		const results: Record<string, unknown>[] = []
		for (const change of store.getChanges(since, limit)) {
			const entry: Record<string, unknown> = {
				seq: change.seq, id: change.id, path: change.path, kind: change.kind,
				...(change.deleted ? { deleted: true } : {})
			}
			if (includeDocs && !change.deleted && change.path.endsWith('.md')) {
				try {
					const raw = await store.read(change.path)
					entry['doc'] = { path: change.path, id: change.id, etag: etagOf(raw), ...splitNote(raw) }
				} catch {
					// The note may have moved again since the change was recorded.
				}
			}
			results.push(entry)
		}
		send(res, 200, {
			results, last_seq: store.lastSeq,
			...(store.changesGap(since) ? { truncated: true, oldest_seq: store.oldestSeq } : {})
		})
	}

	private async noteRoute(
		req: IncomingMessage,
		res: ServerResponse,
		store: VaultStore,
		raw: string,
		params: URLSearchParams
	): Promise<void> {
		const path = notePath(raw)
		if (!path) {
			send(res, 400, { error: 'invalid note path' })
			return
		}
		const method = req.method ?? 'GET'
		if (method === 'GET') {
			const file = await store.read(path)
			const etag = etagOf(file)
			const parsed = splitNote(file)
			const id = typeof parsed.frontmatter['id'] === 'string' ? parsed.frontmatter['id'] : noteIdForPath(path)
			const rawFrom = params.get('from')
			const rawTo = params.get('to')
			if (rawFrom !== null || rawTo !== null) {
				const from = rawFrom === null ? 1 : Number(rawFrom)
				const lines = parsed.body.split('\n')
				const to = rawTo === null ? lines.length : Number(rawTo)
				if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
					send(res, 400, { error: 'invalid line range' })
					return
				}
				send(res, 200, {
					path, id, etag, frontmatter: parsed.frontmatter,
					lines: { from, to }, body: lines.slice(from - 1, to).join('\n')
				}, { etag: etagHeader(etag) })
				return
			}
			send(res, 200, { path, id, etag, ...parsed }, { etag: etagHeader(etag) })
			return
		}
		if (method === 'PUT' || method === 'PATCH') {
			const body = await readBody(req)
			await this.withNoteLock(path, () => this.updateNote(req, res, store, path, body))
			return
		}
		if (method === 'DELETE') {
			await this.withNoteLock(path, () => this.deleteNote(req, res, store, path))
			return
		}
		send(res, 405, { error: 'method not allowed' })
	}

	private async deleteNote(
		req: IncomingMessage,
		res: ServerResponse,
		store: VaultStore,
		path: string
	): Promise<void> {
		if (!(await this.requireEtag(req, res, store, path))) return
		await store.trash(path)
		send(res, 200, { ok: true, path })
	}

	private async createNote(req: IncomingMessage, res: ServerResponse, store: VaultStore): Promise<void> {
		const body = await readBody(req)
		const title = typeof body['title'] === 'string' ? body['title'].trim() : ''
		if (!title) {
			send(res, 400, { error: 'title is required' })
			return
		}
		const notebook = notebookPath(body['notebook'])
		if (notebook === null) {
			send(res, 400, { error: 'invalid notebook' })
			return
		}
		if (body['body'] !== undefined && typeof body['body'] !== 'string') {
			send(res, 400, { error: 'body must be a string' })
			return
		}
		let note: NoteMeta = await store.create(notebook, title)
		if (body['body'] !== undefined) {
			note = await store.write(note.path, body['body'])
		}
		send(res, 201, note, { etag: etagHeader(note.etag) })
	}

	private async updateNote(
		req: IncomingMessage,
		res: ServerResponse,
		store: VaultStore,
		path: string,
		body: Record<string, unknown>
	): Promise<void> {
		// Check the precondition before any validation so a stale writer never
		// gets a 400 that hides the fact that the note has moved on.
		if (!(await this.requireEtag(req, res, store, path))) return
		const hasBody = Object.prototype.hasOwnProperty.call(body, 'body')
		const hasFrontmatter = Object.prototype.hasOwnProperty.call(body, 'frontmatter')
		if (!hasBody && !hasFrontmatter) {
			send(res, 400, { error: 'body or frontmatter is required' })
			return
		}
		if (hasBody && typeof body['body'] !== 'string') {
			send(res, 400, { error: 'body must be a string' })
			return
		}
		let patch: Record<string, unknown> | null = null
		if (hasFrontmatter) {
			try {
				patch = parseFrontmatterPatch(body['frontmatter'])
			} catch {
				send(res, 400, { error: 'frontmatter must contain only safe YAML values' })
				return
			}
		}
		const saved = await store.updateNote(path, hasBody ? (body['body'] as string) : undefined, patch)
		send(res, 200, saved, { etag: etagHeader(saved.etag) })
	}

	private async createNotebook(req: IncomingMessage, res: ServerResponse, store: VaultStore): Promise<void> {
		const body = await readBody(req)
		const path = notebookDir(typeof body['path'] === 'string' ? body['path'] : '')
		if (!path) {
			send(res, 400, { error: 'invalid notebook path' })
			return
		}
		try {
			send(res, 201, { path: await store.createNotebook(path) })
		} catch (err) {
			send(res, 400, { error: String(err) })
		}
	}

	private async notebookRoute(
		req: IncomingMessage,
		res: ServerResponse,
		store: VaultStore,
		raw: string,
		method: string
	): Promise<void> {
		const path = notebookDir(raw)
		if (!path) {
			send(res, 400, { error: 'invalid notebook path' })
			return
		}
		if (method === 'PATCH') {
			const body = await readBody(req)
			const to = notebookDir(typeof body['path'] === 'string' ? body['path'] : '')
			if (!to) {
				send(res, 400, { error: 'invalid target notebook' })
				return
			}
			try {
				send(res, 200, { path: await store.renameNotebook(path, to) })
			} catch (err) {
				send(res, 400, { error: String(err) })
			}
			return
		}
		if (method === 'DELETE') {
			try {
				const trashed = await store.deleteNotebook(path)
				send(res, 200, { ok: true, path, trashed })
			} catch (err) {
				send(res, 400, { error: String(err) })
			}
			return
		}
		send(res, 405, { error: 'method not allowed' })
	}

	private async createTag(req: IncomingMessage, res: ServerResponse, store: VaultStore): Promise<void> {
		const body = await readBody(req)
		const name = TagName.safeParse(body['name'])
		const color = body['color'] === undefined ? null : TagColorSchema.safeParse(body['color'])
		if (!name.success || color?.success === false) {
			send(res, 400, { error: 'invalid tag name or color' })
			return
		}
		const created = await store.createTag(name.data, color?.data)
		if (color?.success) await store.setTagColor(name.data, color.data)
		send(res, 201, { ...created, color: color?.data ?? created.color })
	}

	private async tagRoute(
		req: IncomingMessage,
		res: ServerResponse,
		store: VaultStore,
		raw: string,
		method: string
	): Promise<void> {
		const name = tagFromUrl(raw)
		if (!name) {
			send(res, 400, { error: 'invalid tag name' })
			return
		}
		if (method === 'GET') {
			const colors = await store.readMeta('tags')
			send(res, 200, { name, color: colors[name] ?? 'default' })
			return
		}
		if (method === 'PATCH') {
			const body = await readBody(req)
			const next = body['name'] === undefined ? name : TagName.safeParse(body['name'])
			const color = body['color'] === undefined ? null : TagColorSchema.safeParse(body['color'])
			if (typeof next === 'object' && !next.success) {
				send(res, 400, { error: 'invalid tag name' })
				return
			}
			if (color?.success === false) {
				send(res, 400, { error: 'invalid tag color' })
				return
			}
			const renamed = typeof next === 'string' ? next : next.data
			const updatedNotes = renamed === name ? 0 : await store.renameTag(name, renamed)
			if (color?.success) await store.setTagColor(renamed, color.data)
			const colors = await store.readMeta('tags')
			send(res, 200, { name: renamed, color: colors[renamed] ?? 'default', updatedNotes })
			return
		}
		if (method === 'DELETE') {
			const updatedNotes = await store.deleteTag(name)
			send(res, 200, { ok: true, name, updatedNotes })
			return
		}
		send(res, 405, { error: 'method not allowed' })
	}

	private async trashRoute(
		res: ServerResponse,
		store: VaultStore,
		raw: string,
		method: string
	): Promise<void> {
		const path = trashPath(raw)
		if (!path) {
			send(res, 400, { error: 'invalid trash path' })
			return
		}
		if (method === 'POST') {
			const restored = await store.restore(path)
			send(res, 200, restored, { etag: etagHeader(restored.etag) })
			return
		}
		if (method === 'DELETE') {
			await store.deletePermanently(path)
			send(res, 200, { ok: true, path })
			return
		}
		send(res, 405, { error: 'method not allowed' })
	}

	private async batchNotes(req: IncomingMessage, res: ServerResponse, store: VaultStore): Promise<void> {
		const parsed = NoteBatch.safeParse(await readBody(req))
		if (!parsed.success) {
			send(res, 400, { error: 'invalid batch request' })
			return
		}
		const { paths, action, value } = parsed.data
		const notebook = action === 'move' ? notebookPath(value) : ''
		if (action === 'move' && notebook === null) {
			send(res, 400, { error: 'invalid notebook' })
			return
		}
		const tag = action === 'tag' || action === 'untag' ? TagName.safeParse(value) : null
		if (tag && !tag.success) {
			send(res, 400, { error: 'invalid tag name' })
			return
		}
		const results: unknown[] = []
		for (const path of paths) {
			try {
				results.push(await this.batchOne(store, path, action, value, notebook, tag))
			} catch (err) {
				// One bad path must not discard the results for the others.
				results.push({ path, error: String(err) })
			}
		}
		send(res, 200, { ok: true, count: results.length, results })
	}

	private async batchOne(
		store: VaultStore,
		path: string,
		action: string,
		value: string | undefined,
		notebook: string | null,
		tag: { success: boolean; data?: string } | null
	): Promise<unknown> {
		if (action === 'trash') {
			await store.trash(path)
			return { path, trashed: true }
		}
		if (action === 'move') return store.move(path, notebook ?? '')
		if (action === 'pin' || action === 'unpin') {
			return store.updateFrontmatter(path, { pinned: action === 'pin' ? true : undefined })
		}
		if (action === 'status') return store.updateFrontmatter(path, { status: value })
		const parsedNote = splitNote(await store.read(path))
		const frontmatter = parsedNote.frontmatter['tags']
		const current = Array.isArray(frontmatter)
			? frontmatter.filter((name): name is string => typeof name === 'string')
			: typeof frontmatter === 'string'
				? frontmatter.split(',').map((name) => name.trim()).filter(Boolean)
				: []
		const tagValue = tag?.data ?? value ?? ''
		const tags = action === 'tag'
			? [...new Set([...current, tagValue])]
			: current.filter((name) => name !== tagValue)
		return store.updateFrontmatter(path, { tags })
	}

	private async noteAction(
		req: IncomingMessage,
		res: ServerResponse,
		store: VaultStore,
		raw: string
	): Promise<void> {
		const path = notePath(raw)
		if (!path) {
			send(res, 400, { error: 'invalid note path' })
			return
		}
		const body = await readBody(req)
		if (body['action'] === 'rename') {
			if (typeof body['title'] !== 'string' || !body['title'].trim()) {
				send(res, 400, { error: 'title is required' })
				return
			}
			const renamed = await store.rename(path, body['title'])
			send(res, 200, renamed, { etag: etagHeader(renamed.etag) })
			return
		}
		if (body['action'] === 'move') {
			const notebook = notebookPath(body['notebook'])
			if (notebook === null) {
				send(res, 400, { error: 'invalid notebook' })
				return
			}
			const moved = await store.move(path, notebook)
			send(res, 200, moved, { etag: etagHeader(moved.etag) })
			return
		}
		if (body['action'] === 'patch') {
			const edits = ExactEdits.safeParse({ edits: body['edits'] })
			if (!edits.success) {
				send(res, 400, { error: 'edits must be a non-empty list of exact replacements' })
				return
			}
			const file = await store.read(path)
			const current = etagOf(file)
			if (!matchesEtag(req.headers['if-match'], current)) {
				send(res, 412, { error: 'precondition failed', etag: current }, { etag: etagHeader(current) })
				return
			}
			let bodyText = splitNote(file).body
			for (const edit of edits.data.edits) {
				const count = bodyText.split(edit.old_string).length - 1
				if (count !== 1) {
					send(res, 409, { error: `expected one match, found ${count}: ${edit.old_string}` })
					return
				}
				// A callback replacer keeps `$&`, `$1` and `$'` literal.
				bodyText = bodyText.replace(edit.old_string, () => edit.new_string)
			}
			const saved = await store.write(path, bodyText)
			send(res, 200, {
				path: saved.path, id: saved.id, etag: saved.etag, replacements: edits.data.edits.length
			}, { etag: etagHeader(saved.etag) })
			return
		}
		if (body['action'] === 'duplicate') {
			const copy = await store.duplicate(path)
			send(res, 201, copy, { etag: etagHeader(copy.etag) })
			return
		}
		send(res, 400, { error: 'unknown note action' })
	}
}
