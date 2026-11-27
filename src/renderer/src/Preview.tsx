import { Marked, type Tokens } from 'marked'
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { NoteMeta } from '../../shared/types'
import { parseCodeBlockInfo } from '../../shared/codeblock'
import { prepareMarkdown } from '../../shared/markdown'
import { extractMermaid } from '../../shared/mermaid'
import { imageWidths } from './format'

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

function upgradeAlerts(host: HTMLElement): void {
	for (const blockquote of [...host.querySelectorAll('blockquote')]) {
		const first = blockquote.firstElementChild
		if (!first || first.tagName !== 'P') continue
		const text = (first.textContent ?? '').trim()
		const kind = ALERT_KINDS.find((k) => text.startsWith(`[!${k.toUpperCase()}]`))
		if (!kind) continue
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

export interface PreviewApi {
	getScrollRatio: () => number
	setScrollRatio: (ratio: number) => void
}

interface PreviewProps {
	body: string
	notePath: string
	notes: NoteMeta[]
	showInstructions: boolean
	fontSize: number
	scrollPastEnd: boolean
	onToggleTask: (index: number) => void
	onOpenNote: (path: string) => void
	onResizeImage: (src: string, width: number) => void
	apiRef?: RefObject<PreviewApi | null>
}

function findLinkNote(notes: NoteMeta[], href: string): NoteMeta | null {
	try {
		const raw = decodeURIComponent(href)
		const clean = (raw.split('#')[0] ?? '').replace(/^\.\//, '')
		if (!clean.endsWith('.md')) return null
		return notes.find((note) => note.path === clean || note.path.endsWith(`/${clean}`)) ?? null
	} catch {
		return null
	}
}

export function Preview({
	body,
	notePath,
	notes,
	showInstructions,
	fontSize,
	scrollPastEnd,
	onToggleTask,
	onOpenNote,
	onResizeImage,
	apiRef
}: PreviewProps): React.JSX.Element {
	const hostRef = useRef<HTMLDivElement | null>(null)
	const callbacks = useRef({ onToggleTask, onOpenNote, onResizeImage })
	const [findOpen, setFindOpen] = useState(false)
	const [findQuery, setFindQuery] = useState('')
	const [findIndex, setFindIndex] = useState(0)
	const [hits, setHits] = useState<HTMLElement[]>([])
	const [hover, setHover] = useState<{ note: NoteMeta; x: number; y: number } | null>(null)
	const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
	const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
	const suppressScrollUntil = useRef(0)

	useEffect(() => {
		callbacks.current = { onToggleTask, onOpenNote, onResizeImage }
	}, [onToggleTask, onOpenNote, onResizeImage])

	useEffect(() => {
		let disposed = false
		const timer = setTimeout(() => { void (async () => {
			const host = hostRef.current
			if (!host || disposed) return
			const { body: renderedBody, widths } = imageWidths(body)
			const diagrams = extractMermaid(renderedBody)
			const prepared = prepareMarkdown(diagrams.body)
			const html = await diagrams.render(prepared.restore(String(marked.parse(prepared.body, { async: false }))))
			if (disposed || hostRef.current !== host) return
			host.innerHTML = html
			upgradeAlerts(host)
			if (!showInstructions) {
				for (const block of host.querySelectorAll('blockquote')) {
					if (/^\s*#\s*!(Instructions|Example)/i.test(block.textContent ?? '')) {
						;(block as HTMLElement).style.display = 'none'
					}
				}
			}
			host.querySelectorAll<HTMLInputElement>('li input[type="checkbox"]').forEach((box, index) => {
				box.disabled = false
				box.addEventListener('change', () => callbacks.current.onToggleTask(index))
			})
			const showCard = (note: NoteMeta, anchor: HTMLAnchorElement, immediate: boolean): void => {
				if (showTimer.current) clearTimeout(showTimer.current)
				if (hideTimer.current) clearTimeout(hideTimer.current)
				const box = anchor.getBoundingClientRect()
				const place = (): void => setHover({
					note,
					x: Math.max(8, Math.min(box.left, window.innerWidth - 296)),
					y: Math.max(8, Math.min(box.bottom + 8, window.innerHeight - 180))
				})
				if (immediate) {
					// Focusing can scroll the link into view; that scroll must not dismiss the card.
					suppressScrollUntil.current = Date.now() + 500
					place()
				} else {
					showTimer.current = setTimeout(place, 250)
				}
			}
			const hideCard = (): void => {
				if (showTimer.current) clearTimeout(showTimer.current)
				if (hideTimer.current) clearTimeout(hideTimer.current)
				hideTimer.current = setTimeout(() => setHover(null), 180)
			}
			host.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((anchor) => {
				const href = anchor.getAttribute('href') ?? ''
				const match = findLinkNote(notes, href)
				anchor.addEventListener('click', (event) => {
					event.preventDefault()
					if (match) callbacks.current.onOpenNote(match.path)
					else window.open(anchor.href, '_blank')
				})
				if (!match) return
				anchor.addEventListener('mouseenter', () => showCard(match, anchor, false))
				anchor.addEventListener('mouseleave', hideCard)
				anchor.addEventListener('focus', () => showCard(match, anchor, true))
				anchor.addEventListener('blur', () => {
					if (showTimer.current) clearTimeout(showTimer.current)
					if (hideTimer.current) clearTimeout(hideTimer.current)
					setHover(null)
				})
			})
			host.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
				const src = image.getAttribute('src') ?? ''
				let width = widths.get(src)
				if (width === undefined) {
					try {
						width = widths.get(decodeURIComponent(src))
					} catch {
						// malformed escape — leave the natural width alone
					}
				}
				if (width) image.style.width = `${width}px`
				if (src && !/^(?:https?:|data:|blob:|file:)/i.test(src)) {
					image.dataset.vnSrc = src
					void window.voidnotes.images.read(notePath, src).then(({ mime, base64 }) => {
						image.src = `data:${mime};base64,${base64}`
					}).catch(() => {})
				}
				image.draggable = false
				const handle = document.createElement('span')
				handle.className = 'image-resize-handle'
				handle.title = 'Drag to resize'
				image.insertAdjacentElement('afterend', handle)
				let startX = 0
				let startWidth = 0
				const move = (event: PointerEvent): void => {
					image.style.width = `${Math.max(40, startWidth + event.clientX - startX)}px`
				}
				const up = (): void => {
					document.removeEventListener('pointermove', move)
					document.removeEventListener('pointerup', up)
					const width = Math.round(image.getBoundingClientRect().width)
					image.style.width = ''
					callbacks.current.onResizeImage(image.dataset.vnSrc ?? image.getAttribute('src') ?? '', width)
				}
				handle.addEventListener('pointerdown', (event) => {
					event.preventDefault()
					startX = event.clientX
					startWidth = image.getBoundingClientRect().width
					document.addEventListener('pointermove', move)
					document.addEventListener('pointerup', up)
				})
			})
			if (findQuery.trim()) {
	const found: HTMLElement[] = []
	const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
	const nodes: Text[] = []
	while (walker.nextNode()) nodes.push(walker.currentNode as Text)
	for (const node of nodes) {
		const text = node.textContent ?? ''
		const lower = text.toLowerCase()
		const needle = findQuery.toLowerCase()
		const positions: number[] = []
		let start = 0
		while (start < text.length) {
			const at = lower.indexOf(needle, start)
			if (at < 0) break
			positions.push(at)
			start = at + needle.length
		}
		// wrap from the end so earlier offsets stay valid
		for (const at of positions.reverse()) {
			const range = document.createRange()
			range.setStart(node, at)
			range.setEnd(node, at + needle.length)
			const mark = document.createElement('mark')
			mark.className = 'preview-hit'
			range.surroundContents(mark)
			found.push(mark)
		}
	}
				setHits(found)
			}
		})() }, RENDER_DEBOUNCE_MS)
		return () => {
			disposed = true
			clearTimeout(timer)
		}
	}, [body, notePath, notes, showInstructions, findQuery])

	useEffect(() => {
		const dismiss = (event?: Event): void => {
			if (event?.type === 'scroll' && Date.now() < suppressScrollUntil.current) return
			if (event instanceof KeyboardEvent && event.key !== 'Escape') return
			if (showTimer.current) clearTimeout(showTimer.current)
			if (hideTimer.current) clearTimeout(hideTimer.current)
			setHover(null)
		}
		const onKey = (event: KeyboardEvent): void => dismiss(event)
		window.addEventListener('scroll', dismiss, true)
		window.addEventListener('keydown', onKey)
		return () => {
			window.removeEventListener('scroll', dismiss, true)
			window.removeEventListener('keydown', onKey)
			if (showTimer.current) clearTimeout(showTimer.current)
			if (hideTimer.current) clearTimeout(hideTimer.current)
		}
	}, [])

	useEffect(() => {
		const active = findQuery.trim() ? hits : []
	active.forEach((hit, index) => hit.classList.toggle('current', index === findIndex))
	active[findIndex]?.scrollIntoView({ block: 'nearest' })
	}, [hits, findIndex, findQuery])

	useEffect(() => {
		if (!apiRef) return undefined
		apiRef.current = {
			getScrollRatio: () => {
				const host = hostRef.current
				if (!host) return 0
				const max = host.scrollHeight - host.clientHeight
				return max > 0 ? host.scrollTop / max : 0
			},
			setScrollRatio: (ratio: number) => {
				const host = hostRef.current
				if (!host) return
				host.scrollTop = ratio * (host.scrollHeight - host.clientHeight)
			}
		}
		return () => {
			apiRef.current = null
		}
	}, [apiRef])

	return (
		<div className="preview-wrap">
			{findOpen && (
				<div className="find-bar preview-find">
					<input
						aria-label="Find in preview"
						placeholder="Find in preview"
						value={findQuery}
						onChange={(event) => {
							setFindQuery(event.target.value)
							setFindIndex(0)
						}}
					/>
					<span className="find-count">{findQuery.trim() && hits.length ? `${findIndex + 1}/${hits.length}` : '0'}</span>
					<button type="button" onClick={() => setFindIndex((i) => (i - 1 + hits.length) % Math.max(1, hits.length))} disabled={!findQuery.trim() || !hits.length}>↑</button>
					<button type="button" onClick={() => setFindIndex((i) => (i + 1) % Math.max(1, hits.length))} disabled={!findQuery.trim() || !hits.length}>↓</button>
					<button type="button" onClick={() => setFindOpen(false)}>×</button>
				</div>
			)}
			<div
				className="preview"
				ref={hostRef}
				style={{ fontSize: `${fontSize}px`, paddingBottom: scrollPastEnd ? '40vh' : undefined }}
			/>
			<button
				type="button"
				className="preview-find-toggle"
				title="Find in preview"
				onClick={() => setFindOpen((open) => !open)}
			>
				Find
			</button>
			{hover && (
				<div
					className="link-preview"
					style={{ left: hover.x, top: hover.y }}
					onMouseEnter={() => {
						if (showTimer.current) clearTimeout(showTimer.current)
						if (hideTimer.current) clearTimeout(hideTimer.current)
					}}
					onMouseLeave={() => {
						hideTimer.current = setTimeout(() => setHover(null), 120)
					}}
				>
					<strong>{hover.note.title}</strong>
					<span className="link-preview-path">{hover.note.notebook || 'Vault root'}</span>
					<p className="link-preview-excerpt">{hover.note.excerpt || 'No excerpt.'}</p>
					{hover.note.tags.length > 0 && (
						<div className="link-preview-tags">
							{hover.note.tags.map((tag) => <span key={tag}>#{tag}</span>)}
						</div>
					)}
					<button type="button" onClick={() => {
						setHover(null)
						callbacks.current.onOpenNote(hover.note.path)
					}}>Open note</button>
				</div>
			)}
		</div>
	)
}
