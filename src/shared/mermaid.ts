import { makeNonce, token } from './tokens'

interface MermaidApi {
	initialize: (config: Record<string, unknown>) => void
	/** With `suppressErrors`, returns `false` instead of logging or throwing on bad input. */
	parse: (text: string, options?: { suppressErrors?: boolean }) => Promise<unknown>
	render: (id: string, text: string) => Promise<{ svg: string }>
}

const ERROR_HTML =
	'<div class="vn-mermaid vn-mermaid-error">Diagram not rendered — check the Mermaid syntax.</div>'

export interface MermaidBlocks {
	body: string
	nonce: string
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
		} catch (err) {
			// some window properties are not installable on the Node global
			console.debug(`[mermaid] skipped global ${key}`, err)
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
		const pending = (async () => {
			await setupNodeDom()
			const module = await import('mermaid')
			return module.default as MermaidApi
		})()
		mermaidPromise = pending
		// A transient import failure must not poison every later render.
		void pending.catch(() => {
			if (mermaidPromise === pending) mermaidPromise = null
		})
	}
	return mermaidPromise
}

function isDark(): boolean {
	return typeof document !== 'undefined' && document.documentElement.dataset['appearance'] === 'dark'
}

/** Pull fenced mermaid blocks out of markdown and render them to SVG. */
export function extractMermaid(body: string, nonce = makeNonce()): MermaidBlocks {
	const sources: string[] = []
	const text = body.replace(/```mermaid[ \t]*\n([\s\S]*?)\n```/g, (_match, source: string) => {
		const index = sources.push(source) - 1
		return token(nonce, 'MERMAID', index)
	})
	return {
		body: text,
		nonce,
		async render(html: string): Promise<string> {
			if (sources.length === 0) return html
			const api = await mermaid()
			api.initialize({
				startOnLoad: false,
				securityLevel: 'strict',
				theme: isDark() ? 'dark' : 'default'
			})
			let result = html
			for (const [index, source] of sources.entries()) {
				const placeholder = token(nonce, 'MERMAID', index)
				// While the user is still typing, the block is usually not a valid
				// diagram yet. `parse` with `suppressErrors` rejects it quietly,
				// instead of letting mermaid log a syntax error on every keystroke.
				let valid: unknown = false
				try {
					valid = await api.parse(source, { suppressErrors: true })
				} catch (err) {
					// Expected while the user is still typing a diagram.
					console.debug('[mermaid] parse rejected', err)
					valid = false
				}
				if (valid === false) {
					result = result.split(placeholder).join(ERROR_HTML)
					continue
				}
				try {
					const { svg } = await api.render(`vn-diagram-${++nextId}`, source)
					result = result.split(placeholder).join(`<div class="vn-mermaid">${svg}</div>`)
				} catch (err) {
					console.error('[mermaid] render failed', err)
					result = result.split(placeholder).join(ERROR_HTML)
				}
			}
			return result
		}
	}
}
