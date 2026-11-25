/** Small subsequence scorer: returns null when the query does not match. */
export function fuzzyScore(query: string, text: string): number | null {
	const q = query.trim().toLowerCase()
	if (!q) return 0
	const t = text.toLowerCase()
	let score = 0
	let queryIndex = 0
	let previous = -2
	for (let i = 0; i < t.length && queryIndex < q.length; i++) {
		if (t[i] !== q[queryIndex]) continue
		score += 1
		if (i === previous + 1) score += 5
		if (i === 0 || /[\s:/_.-]/.test(t[i - 1] ?? '')) score += 1
		previous = i
		queryIndex++
	}
	return queryIndex === q.length ? score - t.length * 0.01 : null
}

/** Best score across several fields, e.g. title plus category. */
export function fuzzyMatch(query: string, fields: string[]): number | null {
	let best: number | null = null
	for (const field of fields) {
		const score = fuzzyScore(query, field)
		if (score !== null && (best === null || score > best)) best = score
	}
	return best
}
