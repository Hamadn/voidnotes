/**
 * Package styles are data supplied by an installed package. They may restyle
 * the UI, but they must not load remote resources or cover the window with an
 * overlay that could impersonate app chrome.
 */
export function sanitizeCss(css: string): string {
	if (css.length > 100_000) throw new Error('package styles are too large')
	return css
		.replace(/@import\s+(?:url\([^)]*\)|"[^"]*"|'[^']*')[^;]*;/gi, '')
		.replace(/(^|[;{])\s*([-\w]+)\s*:\s*([^;}]+)/gim, (match, lead: string, prop: string, value: string) => {
			const lower = value.toLowerCase()
			if (lower.includes('url(') || lower.includes('expression(') || lower.includes('@import')) return lead
			if (prop.toLowerCase() === 'position' && /^\s*(fixed|sticky)\b/.test(lower)) return lead
			return match
		})
}
