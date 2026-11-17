import { Marked, type Tokens } from 'marked'
import { useEffect, useRef } from 'react'
import { parseCodeBlockInfo } from '../../shared/codeblock'

const RENDER_DEBOUNCE_MS = 150

function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => {
		switch (c) {
			case '&':
				return '&amp;'
			case '<':
				return '&lt;'
			case '>':
				return '&gt;'
			case '"':
				return '&quot;'
			default:
				return '&#39;'
		}
	})
}

const ALERT_KINDS = ['note', 'tip', 'important', 'warning', 'caution']

const renderer = {
	/** Fenced code block with a header bar fed by the info-string attributes. */
	code(token: Tokens.Code): string {
		const info = parseCodeBlockInfo(token.lang ?? '')
		const name = info.attrs['title'] ?? info.attrs['filename'] ?? ''
		const chip = name && info.lang ? `<span class="codeblock-lang">${escapeHtml(info.lang)}</span>` : ''
		const label = name || info.lang || 'code'
		return (
			`<div class="codeblock">` +
			`<div class="codeblock-header">${escapeHtml(label)}${chip}</div>` +
			`<pre><code class="language-${escapeHtml(info.lang)}">${escapeHtml(token.text)}</code></pre>` +
			`</div>`
		)
	}
}

const marked = new Marked({ gfm: true })
marked.use({ renderer })

/** Turn `> [!NOTE]`-style blockquotes into styled alert boxes. */
function upgradeAlerts(host: HTMLElement): void {
	for (const blockquote of [...host.querySelectorAll('blockquote')]) {
		const first = blockquote.firstElementChild
		if (!first || first.tagName !== 'P') continue
		const text = (first.textContent ?? '').trim()
		const kind = ALERT_KINDS.find((k) => text.startsWith(`[!${k.toUpperCase()}]`))
		if (!kind) continue

		// strip the marker from the first text node, keeping inline markdown
		const textNode = first.firstChild
		if (textNode?.nodeType === Node.TEXT_NODE) {
			textNode.textContent = (textNode.textContent ?? '').replace(
				/^\s*\[![A-Z]+\][ \t]*(?:\n|$)/,
				''
			)
		}
		if (!(first.textContent ?? '').trim()) first.remove()

		const alert = document.createElement('div')
		alert.className = `alert alert-${kind}`
		const title = document.createElement('div')
		title.className = 'alert-title'
		title.textContent = kind.charAt(0).toUpperCase() + kind.slice(1)
		alert.appendChild(title)
		while (blockquote.firstChild) alert.appendChild(blockquote.firstChild)
		blockquote.replaceWith(alert)
	}
}

interface PreviewProps {
	/** Markdown body to render (live, debounced). */
	body: string
	/** Called with the index of the clicked task checkbox, in document order. */
	onToggleTask: (index: number) => void
}

/** Read-only rendered preview of the note body. */
export function Preview({ body, onToggleTask }: PreviewProps): React.JSX.Element {
	const hostRef = useRef<HTMLDivElement | null>(null)
	const toggleRef = useRef(onToggleTask)

	useEffect(() => {
		toggleRef.current = onToggleTask
	}, [onToggleTask])

	useEffect(() => {
		const timer = setTimeout(() => {
			const host = hostRef.current
			if (!host) return
			host.innerHTML = marked.parse(body, { async: false })
			upgradeAlerts(host)
			// checkboxes click back into the source via the editor
			host.querySelectorAll('li input[type="checkbox"]').forEach((box, index) => {
				const input = box as HTMLInputElement
				input.disabled = false
				input.addEventListener('change', () => toggleRef.current(index))
			})
			// links open in the system browser, never in the preview
			host.querySelectorAll('a[href]').forEach((anchor) => {
				anchor.addEventListener('click', (event) => {
					event.preventDefault()
					window.open((anchor as HTMLAnchorElement).href, '_blank')
				})
			})
		}, RENDER_DEBOUNCE_MS)
		return () => clearTimeout(timer)
	}, [body])

	return <div className="preview" ref={hostRef} />
}
