import postcss from 'postcss'

/**
 * Package styles are data supplied by an installed package. They may restyle
 * the UI, but they must not load remote resources or cover the window with an
 * overlay that could impersonate app chrome.
 *
 * Regex filtering can be bypassed with CSS escapes and comments, so the
 * stylesheet is parsed and individual declarations are filtered instead.
 */
const DANGEROUS = /url\s*\(|expression\s*\(|@import|\\/i

export function sanitizeCss(css: string): string {
	if (css.length > 100_000) throw new Error('package styles are too large')
	let root
	try {
		root = postcss.parse(css)
	} catch {
		// A malformed stylesheet is dropped rather than breaking every package.
		return ''
	}
	root.walkAtRules('import', (rule) => { rule.remove() })
	root.walkComments((comment) => { comment.remove() })
	root.walkDecls((decl) => {
		const prop = decl.prop.toLowerCase()
		const value = decl.value.replace(/\/\*[\s\S]*?\*\//g, '')
		if (DANGEROUS.test(prop) || DANGEROUS.test(value)) {
			decl.remove()
			return
		}
		if (prop === 'position' && /^\s*(?:fixed|sticky)\b/i.test(value)) decl.remove()
	})
	return root.toString()
}
