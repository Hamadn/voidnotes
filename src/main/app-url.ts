import { pathToFileURL } from 'node:url'

/**
 * True only for the app document: the dev-server origin or the packaged
 * index.html. Used both for navigation guards and for IPC sender checks.
 */
export function isAppUrl(raw: string, appFile: string): boolean {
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
	return url.href === pathToFileURL(appFile).href
}
