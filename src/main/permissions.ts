/**
 * Chrome permission requests are denied by default. The app renders local
 * content and one privacy-enhanced video frame; it never needs notifications,
 * camera, microphone, geolocation or any other browser permission.
 */
const ALLOWED = new Set<string>()

export function allowsPermission(permission: string): boolean {
	return ALLOWED.has(permission)
}
