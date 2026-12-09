/** Pure scan of markdown image syntax inside a document range. */
export interface InlineImage {
	from: number
	to: number
	src: string
	alt: string
	width?: number
}

const IMAGE = /!\[([^\]]*)\]\(([^)\s]+)\)(?:\{width=(\d+)\})?/g

export function findImages(doc: string, from: number, to: number): InlineImage[] {
	const out: InlineImage[] = []
	for (const match of doc.matchAll(IMAGE)) {
		const start = match.index ?? 0
		const end = start + match[0].length
		if (end <= from || start >= to) continue
		out.push({
			from: start,
			to: end,
			alt: match[1] ?? '',
			src: match[2] ?? '',
			...(match[3] ? { width: Number(match[3]) } : {})
		})
	}
	return out
}
