import type { MermaidApi } from '../shared/mermaid'

/** Explicit allowlist of DOM globals Mermaid is allowed to see in Node. */
const ALLOWED_GLOBALS = [
	'window', 'document', 'navigator', 'Node', 'Element', 'HTMLElement', 'SVGElement',
	'DocumentFragment', 'HTMLTemplateElement', 'DOMParser', 'XMLSerializer',
	'MutationObserver', 'NodeFilter', 'Event', 'CustomEvent', 'getComputedStyle',
	'CSSStyleSheet', 'CSSStyleDeclaration',
	'requestAnimationFrame', 'cancelAnimationFrame'
] as const

let cached: Promise<MermaidApi> | null = null

async function setupDom(): Promise<void> {
	if (typeof document !== 'undefined') return
	const { JSDOM } = await import('jsdom')
	const dom = new JSDOM('<!doctype html><html><body></body></html>', {
		pretendToBeVisual: true,
		url: 'http://localhost/'
	})
	const source = dom.window as unknown as Record<string, unknown>
	for (const key of ALLOWED_GLOBALS) {
		const value = key === 'window' ? dom.window : key === 'document' ? dom.window.document : source[key]
		if (value === undefined || key in globalThis) continue
		Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
	}
	const proto = dom.window.SVGElement.prototype as unknown as Record<string, unknown>
	if (typeof proto['getBBox'] !== 'function') {
		proto['getBBox'] = () => ({ x: 0, y: 0, width: 80, height: 16 })
	}
	if (typeof proto['getComputedTextLength'] !== 'function') {
		proto['getComputedTextLength'] = () => 80
	}
}

/** Node-side Mermaid adapter: set up a minimal DOM once, then import Mermaid. */
export function nodeMermaid(): Promise<MermaidApi> {
	if (!cached) {
		cached = (async () => {
			await setupDom()
			return (await import('mermaid')).default as MermaidApi
		})()
		cached.catch(() => { cached = null })
	}
	return cached
}
