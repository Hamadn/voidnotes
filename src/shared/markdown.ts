import { nameToEmoji } from 'gemoji'
import katex from 'katex'
import { makeNonce, token } from './tokens'

/** Lines that start a block where a single newline is already meaningful. */
function structural(line: string): boolean {
	return /^\s*(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s|\||:::|<)/.test(line)
}

interface Fence {
	mark: string
	length: number
}

function fenceAt(line: string): Fence | null {
	const run = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
	return run ? { mark: run[0] ?? '', length: run.length } : null
}

/** A fence closes only with the same character and at least the same length. */
function inFence(line: string, fence: Fence | null): Fence | null {
	const found = fenceAt(line)
	if (!fence) return found
	if (!found || found.mark !== fence.mark || found.length < fence.length) return fence
	return null
}

/** Turn single newlines in ordinary paragraphs into hard breaks. */
export function applyBreaks(body: string): string {
	const lines = body.split('\n')
	let fence: Fence | null = null
	return lines.map((line, index) => {
		const next = lines[index + 1]
		const opening = inFence(line, fence)
		const wasFenced = fence !== null
		fence = opening
		if (wasFenced || fence !== null) return line
		if (structural(line) || !next || !next.trim()) return line
		if (line.endsWith('  ') || line.endsWith('\\')) return line
		return `${line}  `
	}).join('\n')
}

/** Replace GitHub shortcodes outside code spans and fenced blocks. */
export function expandEmoji(body: string): string {
	const lines = body.split('\n')
	let fence: Fence | null = null
	return lines.map((line) => {
		const opening = inFence(line, fence)
		const wasFenced = fence !== null
		fence = opening
		if (wasFenced || fence !== null) return line
		return line.split(/(`[^`]*`)/).map((part, index) => {
			if (index % 2 === 1) return part
			return part.replace(/:([a-zA-Z0-9_+-]+):/g, (match, name: string) => nameToEmoji[name] ?? match)
		}).join('')
	}).join('\n')
}

/** Extract an 11-character video id from a supported YouTube URL. */
export function youtubeId(url: string): string | null {
	let parsed: URL
	try {
		parsed = new URL(url)
	} catch {
		return null
	}
	const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
	let id = ''
	if (host === 'youtu.be') {
		id = parsed.pathname.split('/')[1] ?? ''
	} else if (host === 'youtube.com' || host === 'm.youtube.com') {
		if (parsed.pathname === '/watch') id = parsed.searchParams.get('v') ?? ''
		else {
			const match = /^\/(?:embed|shorts)\/([^/]+)/.exec(parsed.pathname)
			id = match?.[1] ?? ''
		}
	} else {
		return null
	}
	try {
		id = decodeURIComponent(id)
	} catch {
		return null
	}
	return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null
}

function embedHtml(id: string): string {
	return `<div class="vn-embed vn-embed-youtube">` +
		`<div class="vn-embed-frame"><iframe ` +
		`src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}" ` +
		`title="YouTube video" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" ` +
		`allowfullscreen></iframe></div>` +
		`<a class="vn-embed-link" href="https://www.youtube.com/watch?v=${encodeURIComponent(id)}" target="_blank" rel="noopener noreferrer">Watch on YouTube</a>` +
		`</div>`
}

/** Turn standalone YouTube links into responsive privacy-enhanced frames. */
export function youtubeEmbed(body: string): string {
	let fence: Fence | null = null
	return body.split('\n').map((line) => {
		const opening = inFence(line, fence)
		const wasFenced = fence !== null
		fence = opening
		if (wasFenced || fence !== null) return line
		const id = youtubeId(line.trim())
		return id ? embedHtml(id) : line
	}).join('\n')
}

/**
 * Replace only the embeds generated in this pass with tokens. Author text that
 * happens to look like an embed is left alone, so it stays escaped by `marked`.
 */
export function embedLinks(body: string, nonce = makeNonce()): MathReplace {
	const rendered: string[] = []
	let fence: Fence | null = null
	const next = body.split('\n').map((line) => {
		const opening = inFence(line, fence)
		const wasFenced = fence !== null
		fence = opening
		if (wasFenced || fence !== null) return line
		const id = youtubeId(line.trim())
		if (!id) return line
		return token(nonce, 'EMBED', rendered.push(embedHtml(id)) - 1)
	}).join('\n')
	return {
		body: next,
		nonce,
		restore(html: string): string {
			let result = html
			for (const [index, value] of rendered.entries()) {
				result = result.split(token(nonce, 'EMBED', index)).join(value)
			}
			return result
		}
	}
}

export interface MathReplace {
	body: string
	nonce: string
	restore: (html: string) => string
}

/** Replace math source with safe tokens, then restore rendered MathML. */
export function replaceMath(body: string, nonce = makeNonce()): MathReplace {
	const rendered: string[] = []
	const placeholder = (latex: string, display: boolean): string => {
		const math = katex.renderToString(latex.trim(), {
			displayMode: display,
			throwOnError: false,
			output: 'mathml'
		})
		const index = rendered.push(display
			? `<div class="vn-math-block">${math}</div>`
			: `<span class="vn-math">${math}</span>`) - 1
		return token(nonce, 'MATH', index)
	}
	let next = body.replace(/```math\s*\n([\s\S]*?)\n```/g, (_match, source: string) => placeholder(source, true))
	next = next.replace(/\$\$([\s\S]+?)\$\$/g, (_match, source: string) => placeholder(source, true))
	// A dollar sign followed by a digit is money ($5), not the start of math.
	// Require real content so a stray "$" cannot pair with a later one either.
	next = next.replace(/\$(?![\d\s])([^$\n]*[^\s$])\$/g, (_match, source: string) => placeholder(source, false))
	return {
		body: next,
		nonce,
		restore(html: string): string {
			let result = html
			for (const [index, value] of rendered.entries()) {
				result = result.split(token(nonce, 'MATH', index)).join(value)
			}
			return result
		}
	}
}

/** Apply all preview/export transforms in a single pass. */
export function prepareMarkdown(body: string, nonce = makeNonce()): MathReplace {
	const embedded = embedLinks(applyBreaks(body), nonce)
	const math = replaceMath(expandEmoji(embedded.body), nonce)
	return {
		body: math.body,
		nonce,
		restore(html: string): string {
			return embedded.restore(math.restore(html))
		}
	}
}

function slug(text: string): string {
	return text
		.toLowerCase()
		.replace(/[^\w\s-]/g, '')
		.trim()
		.replace(/\s+/g, '-')
}

/** Markdown list of links to the note's headings. */
export function tableOfContents(doc: string): string {
	const headings: Array<{ level: number; title: string }> = []
	let fence: Fence | null = null
	for (const line of doc.split('\n')) {
		const opening = inFence(line, fence)
		const wasFenced = fence !== null
		fence = opening
		if (wasFenced || fence !== null) continue
		const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
		if (!match) continue
		headings.push({ level: match[1]?.length ?? 1, title: match[2] ?? '' })
	}
	if (headings.length === 0) return ''
	const base = Math.min(...headings.map((heading) => heading.level))
	return headings.map((heading) => {
		const indent = '  '.repeat(heading.level - base)
		return `${indent}- [${heading.title}](#${slug(heading.title)})`
	}).join('\n')
}
