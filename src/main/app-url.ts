/** Standard, secure scheme used to serve the packaged renderer. */
export const APP_PROTOCOL = 'voidnotes'
export const APP_HOST = 'app'

/** URL the packaged app document is loaded from. */
export function appUrl(): string {
	return `${APP_PROTOCOL}://${APP_HOST}/index.html`
}

/**
 * True only for the app document (custom scheme) or the dev-server origin.
 * `file://` is deliberately rejected: it grants pages privileges a custom
 * protocol does not, and makes XSS able to read arbitrary local files.
 */
/** The frame origin we trust: dev server, or the custom app scheme. */
export function appOrigin(): string {
	const dev = process.env['ELECTRON_RENDERER_URL']
	if (dev) return new URL(dev).origin
	return `${APP_PROTOCOL}://${APP_HOST}`
}

export function isAppOrigin(origin: string): boolean {
	return origin === appOrigin()
}

/** Prefer the frame origin; fall back to URL for opaque-origin frames. */
export function isAppSender(frame: { url?: string; origin?: string } | null | undefined): boolean {
	if (!frame) return false
	if (frame.origin && frame.origin !== 'null') return isAppOrigin(frame.origin)
	return isAppUrl(frame.url ?? '')
}

export function isAppUrl(raw: string): boolean {
	let url: URL
	try {
		url = new URL(raw)
	} catch {
		return false
	}
	const dev = process.env['ELECTRON_RENDERER_URL']
	if (dev) {
		try {
			return url.origin === new URL(dev).origin
		} catch {
			return false
		}
	}
	if (url.protocol !== `${APP_PROTOCOL}:` || url.host !== APP_HOST) return false
	return url.pathname === '/' || url.pathname === '/index.html' || url.pathname.startsWith('/assets/')
}
