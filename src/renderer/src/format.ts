/** Pure markdown edits used by the toolbar, list continuation and images. */

export interface Edit {
	from: number
	to: number
	insert: string
	selectFrom?: number
	selectTo?: number
}

function lineRange(doc: string, from: number, to: number): { start: number; end: number } {
	const start = doc.lastIndexOf('\n', Math.max(0, from - 1)) + 1
	const next = doc.indexOf('\n', to)
	return { start, end: next < 0 ? doc.length : next }
}

function mapLines(doc: string, from: number, to: number, fn: (line: string) => string): Edit {
	const { start, end } = lineRange(doc, from, to)
	const block = doc.slice(start, end)
	const next = block.split('\n').map(fn).join('\n')
	return { from: start, to: end, insert: next }
}

export function wrapEdit(doc: string, from: number, to: number, marker: string): Edit {
	const selected = doc.slice(from, to)
	if (selected.startsWith(marker) && selected.endsWith(marker) && selected.length >= marker.length * 2) {
		return {
			from,
			to,
			insert: selected.slice(marker.length, -marker.length),
			selectFrom: from,
			selectTo: to - marker.length * 2
		}
	}
	return {
		from,
		to,
		insert: `${marker}${selected}${marker}`,
		selectFrom: from + marker.length,
		selectTo: from + marker.length + selected.length
	}
}

export function linkEdit(doc: string, from: number, to: number, url = 'https://'): Edit {
	const selected = doc.slice(from, to) || 'link text'
	const insert = `[${selected}](${url})`
	return { from, to, insert, selectFrom: from + selected.length + 3, selectTo: from + insert.length - 1 }
}

export function headingEdit(doc: string, from: number, to: number, level: number): Edit {
	const hashes = '#'.repeat(level)
	const { start } = lineRange(doc, from, to)
	const line = doc.slice(start, doc.indexOf('\n', to) < 0 ? doc.length : doc.indexOf('\n', to))
	const stripped = line.replace(/^#{1,6}\s+/, '')
	const insert = line === stripped ? `${hashes} ${stripped}` : `${hashes} ${stripped}`
	return { from: start, to: start + line.length, insert }
}

export function quoteEdit(doc: string, from: number, to: number): Edit {
	const { start, end } = lineRange(doc, from, to)
	const block = doc.slice(start, end)
	const allQuoted = block.split('\n').every((line) => line.startsWith('> '))
	return mapLines(doc, from, to, (line) =>
		allQuoted ? line.replace(/^>\s?/, '') : `> ${line}`
	)
}

export function prefixEdit(doc: string, from: number, to: number, prefix: string): Edit {
	const { start, end } = lineRange(doc, from, to)
	const block = doc.slice(start, end)
	const allPrefixed = block.split('\n').every((line) => line.startsWith(prefix))
	return mapLines(doc, from, to, (line) =>
		allPrefixed ? line.slice(prefix.length) : `${prefix}${line}`
	)
}

export function blockEdit(doc: string, from: number, to: number, opening: string, closing: string): Edit {
	const selected = doc.slice(from, to)
	const insert = `${opening}\n${selected || 'text'}\n${closing}`
	return {
		from,
		to,
		insert,
		selectFrom: from + opening.length + 1,
		selectTo: from + opening.length + 1 + (selected || 'text').length
	}
}

export function hrEdit(_doc: string, from: number, to: number): Edit {
	return { from, to, insert: '\n---\n' }
}

export function tableEdit(_doc: string, from: number, to: number): Edit {
	return {
		from,
		to,
		insert: '\n| Column | Column |\n| --- | --- |\n|  |  |\n',
		selectFrom: from + 2,
		selectTo: from + 9
	}
}

export function alertEdit(doc: string, from: number, to: number, kind: string): Edit {
	const selected = doc.slice(from, to) || 'text'
	return {
		from,
		to,
		insert: `> [!${kind.toUpperCase()}]\n> ${selected.replaceAll('\n', '\n> ')}`,
		selectFrom: from + kind.length + 7,
		selectTo: from + kind.length + 7 + selected.length
	}
}

/** Prefix to carry onto the next line when Enter is pressed. */
export function continuationPrefix(line: string): string | null {
	const bullet = /^(\s*)(>\s?)?([-*+]\s\[[ xX]\]\s|[-*+]\s|\d+\.\s)/.exec(line)
	if (bullet) {
		return `${bullet[1] ?? ''}${bullet[2] ?? ''}${bullet[3] ?? ''}`.replace(/\[[xX]\]/, '[ ]')
	}
	const quote = /^(\s*)>\s?/.exec(line)
	if (quote) return `${quote[1] ?? ''}> `
	return null
}

/** Tab / Shift-Tab on a list line adds or removes two spaces. */
export function indentEdit(doc: string, from: number, to: number, outdent: boolean): Edit | null {
	const { start, end } = lineRange(doc, from, to)
	const block = doc.slice(start, end)
	const changed = block
		.split('\n')
		.map((line) => {
			if (!line.trim()) return line
			return outdent ? line.replace(/^ {1,2}/, '') : `  ${line}`
		})
		.join('\n')
	if (changed === block) return null
	return { from: start, to: end, insert: changed }
}

/** Store an image width beside its markdown link without replacing the syntax. */
export function setImageWidth(body: string, src: string, width: number): string | null {
	const escaped = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
	const pixels = Math.round(width)
	const markdown = new RegExp(`!\\[([^\\]]*)\\]\\(${escaped}\\)(?:\\{width=\\d+\\})?`)
	if (markdown.test(body)) {
		return body.replace(markdown, (_, alt: string) => `![${alt}](${src}){width=${pixels}}`)
	}
	// Notes resized before this attribute existed hold a raw <img> tag; migrate them back.
	const html = new RegExp(`<img\\s+src=["']${escaped}["']\\s+alt=["']([^"']*)["'][^>]*>`, 'i')
	if (html.test(body)) {
		return body.replace(html, (_, alt: string) => `![${alt}](${src}){width=${pixels}}`)
	}
	return null
}

/** Strip width attributes for the renderer and return them keyed by image src. */
export function imageWidths(body: string): { body: string; widths: Map<string, number> } {
	const widths = new Map<string, number>()
	const stripped = body.replace(/!\[([^\]]*)\]\(([^)\s]+)\)\{width=(\d+)\}/g, (_match, alt: string, src: string, width: string) => {
		widths.set(src, Number(width))
		return `![${alt}](${src})`
	})
	return { body: stripped, widths }
}
