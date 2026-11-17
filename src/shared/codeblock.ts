/**
 * Parser for fenced-code-block info strings with attributes:
 *
 *     ```js filename="my file.js" line=1-10 title="Setup"
 *
 * The first token is the language; the rest are `key=value` pairs whose
 * values may be double-quoted (to contain spaces). Anything malformed is
 * skipped — this must never break rendering of a note.
 */
export interface CodeBlockInfo {
	/** Language token (before the first `key=`), `''` if none. */
	lang: string
	/** Parsed `key=value` attributes. */
	attrs: Record<string, string>
}

export function parseCodeBlockInfo(info: string): CodeBlockInfo {
	const attrs: Record<string, string> = {}
	let lang = ''
	let i = 0

	while (i < info.length) {
		while (i < info.length && /\s/.test(info[i] as string)) i++
		if (i >= info.length) break

		// scan one token; spaces are allowed inside double quotes
		let token = ''
		let inQuote = false
		while (i < info.length) {
			const ch = info[i] as string
			if (ch === '"') inQuote = !inQuote
			if (!inQuote && /\s/.test(ch)) break
			token += ch
			i++
		}

		const eq = token.indexOf('=')
		if (eq > 0) {
			const key = token.slice(0, eq)
			let value = token.slice(eq + 1)
			if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
				value = value.slice(1, -1)
			}
			attrs[key] = value
		} else if (token && !lang) {
			lang = token
		}
	}

	return { lang, attrs }
}
