// Test double for @sentry/electron/*: the real SDK cannot be imported in
// plain Node (its electron entry requires the Electron `app` export), and
// unit suites bundle main modules that only call captureException. Aliased
// in helpers/bundle.mjs; production code always gets the real SDK.
export function captureException() {
	return ''
}
export function captureMessage() {
	return ''
}
export function init() {}
