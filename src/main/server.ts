import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname } from 'node:path'
import { splitNote } from './notes'
import { parseFrontmatterPatch } from '../shared/schemas'
import type { VaultStore } from './vault'
import type { LocalServerSettings, NoteMeta, Settings } from '../shared/types'

const DEFAULT_PORT = 19840
const DEFAULT_BIND = '127.0.0.1'
const MAX_BODY_BYTES = 1024 * 1024
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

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

function parseCredentials(header: string): { username: string; password: string } | null {
	const match = /^Basic\s+(\S+)$/i.exec(header.trim())
	if (!match) return null
	const decoded = Buffer.from(match[1] ?? '', 'base64').toString('utf8')
	const colon = decoded.indexOf(':')
	if (colon < 0) return null
	return { username: decoded.slice(0, colon), password: decoded.slice(colon + 1) }
}

function send(res: ServerResponse, status: number, value: unknown): void {
	res.writeHead(status, {
		'content-type': 'application/json; charset=utf-8',
		'cache-control': 'no-store'
	})
	res.end(JSON.stringify(value))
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

	constructor(private getStore: () => VaultStore | null) {}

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
				console.error('[server]', err)
				if (!res.headersSent) send(res, 500, { error: String(err) })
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
		console.log(`[server] ${method} ${url.pathname}`)

		if (url.pathname === '/' && method === 'GET') {
			send(res, 200, { name: 'voidnotes', version: '0.1.0', ok: true })
			return
		}

		const store = this.getStore()
		if (!store) {
			send(res, 503, { error: 'no vault open' })
			return
		}

		if (url.pathname === '/notes' && method === 'GET') {
			await this.listNotes(res, store, url.searchParams)
			return
		}
		if (url.pathname === '/notes' && method === 'POST') {
			await this.createNote(req, res, store)
			return
		}
		if (url.pathname.startsWith('/notes/')) {
			await this.noteRoute(req, res, store, url.pathname.slice('/notes/'.length))
			return
		}
		if (url.pathname === '/notebooks' && method === 'GET') {
			const names = [...new Set((await store.list()).map((note) => note.notebook))].sort()
			send(res, 200, names)
			return
		}
		if (url.pathname === '/tags' && method === 'GET') {
			const names = [...new Set((await store.list()).flatMap((note) => note.tags))].sort()
			send(res, 200, names)
			return
		}
		if (url.pathname === '/templates' && method === 'GET') {
			send(res, 200, await store.listTemplates())
			return
		}
		send(res, 404, { error: 'not found' })
	}

	private async listNotes(res: ServerResponse, store: VaultStore, params: URLSearchParams): Promise<void> {
		const keyword = params.get('keyword') ?? ''
		let notes = keyword ? await store.search(keyword) : await store.list()
		const sort = params.get('sort') ?? 'updatedAt'
		const field = sort === 'title' ? 'title' : sort === 'createdAt' || sort === 'created' ? 'created' : 'updated'
		const descending = params.get('descending') !== 'false'
		notes = [...notes].sort((a, b) => {
			const comparison = a[field].localeCompare(b[field])
			return descending ? -comparison : comparison
		})
		const skip = Math.max(0, Number(params.get('skip') ?? 0) || 0)
		const rawLimit = params.get('limit')
		const limit = rawLimit === null ? undefined : Math.max(0, Number(rawLimit) || 0)
		send(res, 200, notes.slice(skip, limit === undefined ? undefined : skip + limit))
	}

	private async noteRoute(req: IncomingMessage, res: ServerResponse, store: VaultStore, raw: string): Promise<void> {
		const path = notePath(raw)
		if (!path) {
			send(res, 400, { error: 'invalid note path' })
			return
		}
		const method = req.method ?? 'GET'
		if (method === 'GET') {
			send(res, 200, { path, ...splitNote(await store.read(path)) })
			return
		}
		if (method === 'PUT' || method === 'PATCH') {
			await this.updateNote(req, res, store, path)
			return
		}
		if (method === 'DELETE') {
			await store.trash(path)
			send(res, 200, { ok: true, path })
			return
		}
		send(res, 405, { error: 'method not allowed' })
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
		let note: NoteMeta = await store.create(notebook, title)
		if (body['body'] !== undefined) {
			if (typeof body['body'] !== 'string') {
				send(res, 400, { error: 'body must be a string' })
				return
			}
			note = await store.write(note.path, body['body'])
		}
		send(res, 201, note)
	}

	private async updateNote(
		req: IncomingMessage,
		res: ServerResponse,
		store: VaultStore,
		path: string
	): Promise<void> {
		const body = await readBody(req)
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
		let note: NoteMeta | null = null
		if (hasBody) note = await store.write(path, body['body'] as string)
		if (patch) note = await store.updateFrontmatter(path, patch)
		send(res, 200, note)
	}
}
