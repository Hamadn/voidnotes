interface MermaidApi {
	initialize: (config: Record<string, unknown>) => void
	render: (id: string, text: string) => Promise<{ svg: string }>
}

export interface MermaidBlocks {
	body: string
	render: (html: string) => Promise<string>
}

let nextId = 0
let mermaidPromise: Promise<MermaidApi> | null = null

/** Mermaid needs a DOM in Node; Electron's renderer already has one. */
async function setupNodeDom(): Promise<void> {
	if (typeof document !== 'undefined') return
	const { JSDOM } = await import('jsdom')
	const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })
	for (const key of Object.getOwnPropertyNames(dom.window)) {
		if (key in globalThis) continue
		try {
			Object.defineProperty(globalThis, key, {
				value: dom.window[key as keyof typeof dom.window],
				configurable: true,
				writable: true
			})
		} catch {
			// some window properties are not installable on the Node global
		}
	}
	Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true, writable: true })
	Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true, writable: true })
	const proto = dom.window.SVGElement.prototype as unknown as Record<string, unknown>
	if (typeof proto['getBBox'] !== 'function') {
		proto['getBBox'] = () => ({ x: 0, y: 0, width: 80, height: 16 })
	}
	if (typeof proto['getComputedTextLength'] !== 'function') {
		proto['getComputedTextLength'] = () => 80
	}
}

async function mermaid(): Promise<MermaidApi> {
	if (!mermaidPromise) {
		mermaidPromise = (async () => {
			await setupNodeDom()
			const module = await import('mermaid')
			return module.default as MermaidApi
		})()
	}
	return mermaidPromise
}

function isDark(): boolean {
	return typeof document !== 'undefined' && document.documentElement.dataset['appearance'] === 'dark'
}

/** Pull fenced mermaid blocks out of markdown and render them to SVG. */
export function extractMermaid(body: string): MermaidBlocks {
	const sources: string[] = []
	const text = body.replace(/```mermaid[ \t]*\n([\s\S]*?)\n```/g, (_match, source: string) => {
		const index = sources.push(source) - 1
		return `@@VN_MERMAID_${index}@@`
	})
	return {
		body: text,
		async render(html: string): Promise<string> {
			if (sources.length === 0) return html
			const api = await mermaid()
			let result = html
			for (const [index, source] of sources.entries()) {
				api.initialize({
					startOnLoad: false,
					securityLevel: 'strict',
					theme: isDark() ? 'dark' : 'default'
				})
				const id = `vn-diagram-${++nextId}`
				const { svg } = await api.render(id, source)
				result = result.split(`@@VN_MERMAID_${index}@@`).join(`<div class="vn-mermaid">${svg}</div>`)
			}
			return result
		}
	}
}
