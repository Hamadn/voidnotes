import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { scanVault, slugifyFilename, splitNote, uniquePath } from './notes'
import { rejectSymlinks } from './fs'
import { escapeHtml, renderMarkdown } from '../shared/render'
import { ImageStore } from './images'

const STYLE = `
:root { color-scheme: light; }
body { margin: 3rem auto; max-width: 46rem; padding: 0 1.5rem; font: 16px/1.7 system-ui, sans-serif; color: #22272e; }
h1, h2, h3 { line-height: 1.25; }
pre { background: #f3f4f6; padding: 0.8rem; overflow-x: auto; border-radius: 6px; }
code { font-family: ui-monospace, monospace; }
blockquote { border-left: 3px solid #aab2bd; margin-left: 0; padding-left: 1rem; color: #57606a; }
img { max-width: 100%; height: auto; }
table { border-collapse: collapse; }
th, td { border: 1px solid #d0d7de; padding: 0.35rem 0.6rem; }
a { color: #0969da; }
.vn-embed-youtube { width: 100%; max-width: 40rem; margin: 0.75rem 0; }
.vn-embed-frame { position: relative; width: 100%; aspect-ratio: 16 / 9; }
.vn-embed-frame iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
.vn-embed-link { display: inline-block; margin-top: 0.35rem; font-size: 0.85em; }
.vn-mermaid { max-width: 100%; margin: 0.75rem 0; overflow-x: auto; }
.vn-mermaid svg { max-width: 100%; height: auto; }
`

/** A standalone HTML document for one note. */
export function renderHtml(title: string, bodyHtml: string): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; object-src 'none'; base-uri 'none'; style-src 'unsafe-inline'; img-src data:; frame-src https://www.youtube-nocookie.com https://www.youtube.com">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<article>
<h1>${escapeHtml(title)}</h1>
${bodyHtml}
</article>
</body>
</html>
`
}

/** Width attributes are an editor hint; convert them to inline styles for export. */
export function stripWidths(body: string): { body: string; widths: Map<string, number> } {
	const widths = new Map<string, number>()
	const stripped = body.replace(/!\[([^\]]*)\]\(([^)\s]+)\)\{width=(\d+)\}/g, (_match, alt: string, src: string, width: string) => {
		widths.set(src, Number(width))
		return `![${alt}](${src})`
	})
	return { body: stripped, widths }
}

/** Read an HTML attribute whatever its position or quote style. */
function readAttr(tag: string, name: string): string | null {
	const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`).exec(tag)
	return match?.[1] ?? match?.[2] ?? match?.[3] ?? null
}

export function applyWidths(html: string, widths: Map<string, number>): string {
	if (widths.size === 0) return html
	return html.replace(/<img\b[^>]*>/g, (tag) => {
		const src = readAttr(tag, 'src')
		if (!src) return tag
		let decoded = src
		try {
			decoded = decodeURIComponent(src)
		} catch {
			// keep the raw source
		}
		const width = widths.get(src) ?? widths.get(decoded)
		if (!width) return tag
		return readAttr(tag, 'style')
			? tag.replace(/(\bstyle\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/, (_match, prefix: string, dq?: string, sq?: string, bare?: string) => {
				const value = dq ?? sq ?? bare ?? ''
				const quote = dq !== undefined ? '"' : sq !== undefined ? "'" : ''
				return `${prefix}${quote}${value}; width:${width}px${quote}`
			})
			: `${tag.slice(0, -1)} style="width:${width}px">`
	})
}

/**
 * Large notes with embedded images exceed Chromium's data-URL limit, so the
 * offscreen print window loads a real temp file instead.
 */
const tempFiles = new Set<string>()
let exitHookRegistered = false

/** Delete any orphaned print files when the app exits, even after a crash path. */
function registerTempCleanup(): void {
	if (exitHookRegistered) return
	exitHookRegistered = true
	process.on('exit', () => {
		for (const file of tempFiles) {
			try {
				rmSync(file, { force: true })
			} catch {
				// best effort during shutdown
			}
		}
	})
}

export function pendingTempHtml(): string[] {
	return [...tempFiles]
}

export async function releaseTempHtml(file: string): Promise<void> {
	tempFiles.delete(file)
	await rm(file, { force: true })
}

export async function tempHtml(html: string): Promise<string> {
	const file = join(tmpdir(), `voidnotes-export-${randomUUID()}.html`)
	await writeFile(file, html, { encoding: 'utf8', mode: 0o600 })
	tempFiles.add(file)
	registerTempCleanup()
	return file
}

/** All markdown files under a folder, as vault-relative POSIX paths. */
export async function listMarkdownFiles(root: string, rel = ''): Promise<string[]> {
	const out: string[] = []
	for (const entry of await readdir(join(root, rel), { withFileTypes: true })) {
		if (entry.name.startsWith('.')) continue
		const child = rel ? `${rel}/${entry.name}` : entry.name
		if (entry.isDirectory()) out.push(...await listMarkdownFiles(root, child))
		else if (entry.isFile() && extname(entry.name).toLowerCase() === '.md') out.push(child)
	}
	return out.sort()
}

export class ExportStore {
	private root: string

	constructor(root: string) {
		this.root = resolve(root)
	}

	async markdown(relPath: string): Promise<string> {
		return readFile(join(this.root, this.safe(relPath)), 'utf8')
	}

	async html(relPath: string): Promise<string> {
		const raw = await this.markdown(relPath)
		const { frontmatter, body } = splitNote(raw)
		const title = typeof frontmatter['title'] === 'string' && frontmatter['title'].trim()
			? frontmatter['title']
			: basename(relPath, extname(relPath))
		const { body: plain, widths } = stripWidths(body)
		const rendered = await renderMarkdown(plain)
		let html = applyWidths(rendered, widths)
		const images = new ImageStore(this.root)
		const sources = new Set([...html.matchAll(/<img\s+src="([^"]+)"/g)].map((match) => match[1] ?? ''))
		const inlined = new Map<string, string>()
		for (const src of sources) {
			if (/^(?:https?:|data:|blob:)/i.test(src)) continue
			try {
				const { mime, base64 } = await images.read(relPath, src)
				inlined.set(src, `data:${mime};base64,${base64}`)
			} catch (err) {
				// leave a broken image reference rather than failing the whole export
				console.error(`[export] cannot inline image ${src}`, err)
			}
		}
		// One pass over all <img> tags: replace() with a string only rewrote the first.
		html = html.replace(/<img\s+src="([^"]+)"/g, (tag, src: string) => {
			const data = inlined.get(src)
			return data ? tag.replace(`src="${src}"`, `src="${data}"`) : tag
		})
		return renderHtml(title, html)
	}

	async write(target: string, contents: string): Promise<void> {
		await mkdir(dirname(target), { recursive: true })
		await writeFile(target, contents, 'utf8')
	}

	async allMarkdown(destination: string): Promise<number> {
		const notes = await scanVault(this.root)
		let count = 0
		for (const note of notes) {
			const folder = join(destination, dirname(note.path))
			const target = await uniquePath(folder, basename(note.path, '.md'))
			await mkdir(dirname(target), { recursive: true })
			await copyFile(join(this.root, note.path), target)
			count++
		}
		return count
	}

	async importFolder(source: string): Promise<number> {
		const files = await listMarkdownFiles(source)
		let count = 0
		for (const rel of files) {
			const folder = resolve(this.root, dirname(rel))
			if (folder !== this.root && !folder.startsWith(this.root + sep)) continue
			await mkdir(folder, { recursive: true })
			const target = await uniquePath(folder, basename(rel, '.md'))
			await copyFile(join(source, rel), target)
			count++
		}
		return count
	}

	async saveName(relPath: string, extension: string): Promise<string> {
		const raw = await this.markdown(relPath)
		const { frontmatter } = splitNote(raw)
		const title = typeof frontmatter['title'] === 'string' ? frontmatter['title'] : basename(relPath, '.md')
		return `${slugifyFilename(title)}.${extension}`
	}

	private safe(relPath: string): string {
		if (!relPath) throw new Error(`invalid note path: ${relPath}`)
		const abs = resolve(this.root, relPath)
		if (abs !== this.root && !abs.startsWith(this.root + sep)) {
			throw new Error(`invalid note path: ${relPath}`)
		}
		rejectSymlinks(this.root, relPath)
		return relPath
	}
}
