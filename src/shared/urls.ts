/**
 * URL handling for author-supplied markdown. `marked` does not sanitize link
 * or image URLs, and the renderer must not let a note inject an arbitrary
 * scheme into the preview or an exported document.
 */

/** Escape author-supplied text that ends up inside generated HTML. */
export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (char) => ({
		'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
	}[char] ?? char))
}

const NAMED: Record<string, string> = {
	colon: ':', sol: '/', tab: '\t', newline: '\n', amp: '&',
	lt: '<', gt: '>', quot: '"', apos: "'"
}

/** Decode the entity forms browsers would decode inside an HTML attribute. */
function decodeEntities(value: string): string {
	let out = value
	for (let pass = 0; pass < 4; pass++) {
		const next = out
			.replace(/&#x([0-9a-f]+);?/gi, (_match, hex: string) => {
				const code = Number.parseInt(hex, 16)
				return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
			})
			.replace(/&#(\d+);?/g, (_match, dec: string) => {
				const code = Number(dec)
				return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
			})
			.replace(/&(colon|sol|tab|newline|amp|lt|gt|quot|apos);/gi, (_match, name: string) =>
				NAMED[name.toLowerCase()] ?? _match
			)
		if (next === out) break
		out = next
	}
	return out
}

const LINK_SCHEMES = new Set(['http:', 'https:', 'mailto:'])
const IMAGE_SCHEMES = new Set(['http:', 'https:', 'data:'])

/**
 * Return a safe, escaped URL, or `null` when the author-supplied value must
 * not become a live `href`/`src`. Relative vault paths stay verbatim so note
 * links and embedded assets keep working.
 */
export function safeUrl(raw: string, kind: 'link' | 'image'): string | null {
	// Browsers ignore control characters and whitespace inside a scheme.
	let value = decodeEntities(raw).replace(/[\u0000-\u0020\u007f-\u009f]/g, '')
	if (!value || value.includes('\\')) return null

	const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value)?.[1]?.toLowerCase()
	if (scheme) {
		const allowed = kind === 'link' ? LINK_SCHEMES : IMAGE_SCHEMES
		if (!allowed.has(`${scheme}:`)) return null
		if (scheme === 'data' && !/^data:image\//i.test(value)) return null
	} else if (value.startsWith('//')) {
		// Protocol-relative URLs are external links; make the scheme explicit.
		value = `https:${value}`
	} else if (value.startsWith('/')) {
		// Root-relative paths resolve against the filesystem in the app window.
		return null
	}
	return escapeHtml(value)
}
