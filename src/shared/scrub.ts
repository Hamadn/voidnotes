// Privacy scrub for Sentry events. Error text from fs/vault code embeds
// absolute paths (home dir, vault location, note file names); replace them
// before anything leaves the machine. Stack frames are code paths, not user
// data, and are deliberately left alone by scrubEventPaths.

const QUOTED_MARKDOWN = /'[^'\n]*\.md'|"[^"\n]*\.md"/g
const WINDOWS_PATH = /(^|[\s('"])([A-Za-z]:\\[^\s:'"]*)/g
const ROOTED_PATH = /(^|[\s('"])(\/(?:home|Users|root|var|tmp|private|mnt|media|Volumes|opt|srv)\/[^\s:'"]*)/g
const MARKDOWN_PATH = /(^|[\s('"])([^\s:'"]*\.md)\b/g

/** Replace filesystem paths in a piece of error text with `<path>`. */
export function scrubText(text: string): string {
	return text
		.replace(QUOTED_MARKDOWN, (match) => `${match[0]}<path>${match[0]}`)
		.replace(WINDOWS_PATH, '$1<path>')
		.replace(ROOTED_PATH, '$1<path>')
		.replace(MARKDOWN_PATH, '$1<path>')
}

function scrubValue(value: unknown, depth: number): unknown {
	if (typeof value === 'string') return scrubText(value)
	if (depth <= 0 || value === null || typeof value !== 'object') return value
	if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth - 1))
	const out: Record<string, unknown> = {}
	for (const [key, entry] of Object.entries(value)) out[key] = scrubValue(entry, depth - 1)
	return out
}

interface MessageLike {
	message?: string
	params?: unknown[]
}

/** Scrub message, exception values, breadcrumbs and extra in place. */
export function scrubEventPaths(event: {
	message?: unknown
	exception?: unknown
	breadcrumbs?: unknown
	extra?: unknown
}): void {
	if (typeof event.message === 'string') {
		event.message = scrubText(event.message)
	} else if (event.message !== null && typeof event.message === 'object') {
		const message = event.message as MessageLike
		if (typeof message.message === 'string') message.message = scrubText(message.message)
		if (Array.isArray(message.params)) message.params = message.params.map((p) => scrubValue(p, 2))
	}

	const values = (event.exception as { values?: Array<{ value?: string }> } | null | undefined)?.values
	if (Array.isArray(values)) {
		for (const entry of values) {
			if (typeof entry?.value === 'string') entry.value = scrubText(entry.value)
		}
	}

	if (Array.isArray(event.breadcrumbs)) {
		for (const breadcrumb of event.breadcrumbs as Array<{ message?: string; data?: unknown }>) {
			if (typeof breadcrumb?.message === 'string') breadcrumb.message = scrubText(breadcrumb.message)
			if (breadcrumb?.data !== undefined) breadcrumb.data = scrubValue(breadcrumb.data, 3)
		}
	}

	if (event.extra !== null && typeof event.extra === 'object') {
		const extra = event.extra as Record<string, unknown>
		for (const key of Object.keys(extra)) extra[key] = scrubValue(extra[key], 3)
	}
}
