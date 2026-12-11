import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { rejectSymlinks } from './fs'
import type { SavedImage } from '../shared/types'

const EXTENSIONS: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/gif': 'gif',
	'image/webp': 'webp',
	'image/svg+xml': 'svg',
	'image/bmp': 'bmp',
	'image/avif': 'avif',
	'image/x-icon': 'ico'
}

export function extensionFor(mime: string): string | null {
	const key = mime.toLowerCase().split(';')[0] ?? ''
	// SVG can carry scripts; accept it for reading old assets but never for upload.
	if (key === 'image/svg+xml') return null
	return EXTENSIONS[key] ?? null
}

export function mimeForExtension(path: string): string | null {
	const extension = path.split('.').pop()?.toLowerCase() ?? ''
	const entry = Object.entries(EXTENSIONS).find(
		([, ext]) => ext === extension || (ext === 'jpg' && extension === 'jpeg')
	)
	return entry?.[0] ?? null
}

/** Content-addressed name: identical bytes always get the same file. */
export function hashName(bytes: Uint8Array, extension: string): string {
	const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
	return `${hash}.${extension}`
}

/** Cap on image uploads; a paste cannot exhaust vault disk in one call. */
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024

/** Markdown image URL, relative to the note so nested notebooks work. */
export function relativeUrl(notePath: string, assetPath: string): string {
	const from = dirname(notePath.replace(/\\/g, '/')) || '.'
	const rel = relative(from, assetPath.replace(/\\/g, '/')).split(sep).join('/')
	const url = rel.startsWith('.') ? rel : `./${rel}`
	return encodeURI(url)
}

export class ImageStore {
	private root: string

	constructor(root: string) {
		this.root = resolve(root)
	}

	get path(): string {
		return this.root
	}

	private safe(relPath: string): string {
		if (!relPath || isAbsolute(relPath)) throw new Error(`invalid note path: ${relPath}`)
		const abs = resolve(this.root, relPath)
		if (abs !== this.root && !abs.startsWith(this.root + sep)) {
			throw new Error(`note path escapes the vault: ${relPath}`)
		}
		rejectSymlinks(this.root, relPath)
		return relPath.replace(/\\/g, '/')
	}

	/** Read a note-relative image for the preview as a data URL payload. */
	async read(notePath: string, src: string): Promise<{ mime: string; base64: string }> {
		const note = this.safe(notePath)
		let decoded: string
		try {
			decoded = decodeURIComponent(src.split(/[?#]/)[0] ?? '')
		} catch {
			throw new Error(`invalid image path: ${src}`)
		}
		if (!decoded || /^(?:https?:|data:|blob:|file:)/i.test(decoded)) {
			throw new Error(`not a vault image: ${src}`)
		}
		const abs = resolve(this.root, dirname(note), decoded)
		if (abs !== this.root && !abs.startsWith(this.root + sep)) {
			throw new Error(`image path escapes the vault: ${src}`)
		}
		rejectSymlinks(this.root, relative(this.root, abs))
		const mime = mimeForExtension(abs)
		if (!mime) throw new Error(`unsupported image type: ${abs}`)
		return { mime, base64: (await readFile(abs)).toString('base64') }
	}

	async save(notePath: string, bytes: Uint8Array, mime: string): Promise<SavedImage> {
		if (bytes.length > MAX_IMAGE_BYTES) {
			throw new Error(`image is too large (${bytes.length} bytes; max ${MAX_IMAGE_BYTES})`)
		}
		const note = this.safe(notePath)
		const extension = extensionFor(mime)
		if (!extension) throw new Error(`unsupported image type: ${mime || 'unknown'}`)
		const relPath = `assets/${hashName(bytes, extension)}`
		const abs = join(this.root, relPath)
		await mkdir(dirname(abs), { recursive: true })
		try {
			// Exclusive create: a racing identical save never truncates.
			await writeFile(abs, bytes, { flag: 'wx' })
			return { relPath, url: relativeUrl(note, relPath), reused: false }
		} catch (err) {
			const code = err instanceof Error && 'code' in err ? (err as NodeJS.ErrnoException).code : undefined
			if (code !== 'EEXIST') throw err
			// A racing save (or an earlier upload) already has this content… unless
			// the name collided with different bytes; sizes differ then in practice.
			const existing = await readFile(abs)
			if (existing.length !== bytes.length) {
				throw new Error(`image hash collision with different content: ${relPath}`)
			}
			return { relPath, url: relativeUrl(note, relPath), reused: true }
		}
	}
}
