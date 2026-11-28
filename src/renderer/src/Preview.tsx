import { useEffect, useRef, useState, type RefObject } from 'react'
import type { NoteMeta } from '../../shared/types'
import { renderMarkdown } from '../../shared/render'
import { imageWidths } from './format'

const RENDER_DEBOUNCE_MS = 150

const ALERT_KINDS = ['note', 'tip', 'important', 'warning', 'caution']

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

/** Undo previous highlights so a new query starts from the original text. */
function clearFindMarks(host: HTMLElement): void {
	for (const mark of [...host.querySelectorAll('mark.preview-hit')]) {
		const parent = mark.parentNode
		if (!parent) continue
		while (mark.firstChild) parent.insertBefore(mark.firstChild, mark)
		parent.removeChild(mark)
	}
	host.normalize()
}

/** Wrap matches with Range.extractContents so matches spanning nodes cannot throw. */
function highlightFind(host: HTMLElement, query: string): HTMLElement[] {
	clearFindMarks(host)
	const needle = query.toLowerCase()
	if (!needle.trim()) return []
	const found: HTMLElement[] = []
	const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
	const nodes: Text[] = []
	while (walker.nextNode()) nodes.push(walker.currentNode as Text)
	for (const node of nodes) {
		const text = node.textContent ?? ''
		const lower = text.toLowerCase()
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
			mark.appendChild(range.extractContents())
			range.insertNode(mark)
			found.push(mark)
		}
	}
	return found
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
	const notesRef = useRef(notes)
	const [findOpen, setFindOpen] = useState(false)
	const [findQuery, setFindQuery] = useState('')
	const [findIndex, setFindIndex] = useState(0)
	const [renderVersion, setRenderVersion] = useState(0)
	const [hits, setHits] = useState<HTMLElement[]>([])
	const [hover, setHover] = useState<{ note: NoteMeta; x: number; y: number } | null>(null)
	const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
	const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
	const suppressScrollUntil = useRef(0)
	const dragCleanup = useRef<(() => void) | null>(null)

	useEffect(() => {
		callbacks.current = { onToggleTask, onOpenNote, onResizeImage }
		notesRef.current = notes
	}, [onToggleTask, onOpenNote, onResizeImage, notes])

	useEffect(() => {
		const host = hostRef.current
		if (!host) return
		const linkAt = (target: EventTarget | null): HTMLAnchorElement | null =>
			target instanceof Element ? target.closest('a[href]') : null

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
		const clearCard = (): void => {
			if (showTimer.current) clearTimeout(showTimer.current)
			if (hideTimer.current) clearTimeout(hideTimer.current)
			setHover(null)
		}

		// Delegated listeners survive every innerHTML replacement; no per-render churn.
		const onClick = (event: MouseEvent): void => {
			const anchor = linkAt(event.target)
			if (!anchor) return
			event.preventDefault()
			const match = findLinkNote(notesRef.current, anchor.getAttribute('href') ?? '')
			if (match) callbacks.current.onOpenNote(match.path)
			else window.open(anchor.href, '_blank')
		}
		const onEnter = (event: MouseEvent): void => {
			const anchor = linkAt(event.target)
			if (!anchor) return
			const match = findLinkNote(notesRef.current, anchor.getAttribute('href') ?? '')
			if (match) showCard(match, anchor, false)
		}
		const onLeave = (event: MouseEvent): void => {
			if (linkAt(event.target)) hideCard()
		}
		const onFocus = (event: FocusEvent): void => {
			const anchor = linkAt(event.target)
			if (!anchor) return
			const match = findLinkNote(notesRef.current, anchor.getAttribute('href') ?? '')
			if (match) showCard(match, anchor, true)
		}
		const onBlur = (event: FocusEvent): void => {
			if (linkAt(event.target)) clearCard()
		}
		host.addEventListener('click', onClick)
		// mouseenter/focus do not bubble; capture phase still reaches the host.
		host.addEventListener('mouseenter', onEnter, true)
		host.addEventListener('mouseleave', onLeave, true)
		host.addEventListener('focus', onFocus, true)
		host.addEventListener('blur', onBlur, true)
		return () => {
			host.removeEventListener('click', onClick)
			host.removeEventListener('mouseenter', onEnter, true)
			host.removeEventListener('mouseleave', onLeave, true)
			host.removeEventListener('focus', onFocus, true)
			host.removeEventListener('blur', onBlur, true)
		}
	}, [])

	useEffect(() => {
		let disposed = false
		const timer = setTimeout(() => { void (async () => {
			const host = hostRef.current
			if (!host || disposed) return
			dragCleanup.current?.() // old DOM is about to be replaced
			const { body: renderedBody, widths } = imageWidths(body)
			const html = await renderMarkdown(renderedBody, { codeHeader: true })
			if (disposed || hostRef.current !== host) return
			host.innerHTML = html
			for (const image of [...host.querySelectorAll<HTMLImageElement>('img')]) {
				const src = image.getAttribute('src') ?? ''
				if (!/^https?:\/\//i.test(src)) continue
				const blocked = document.createElement('span')
				blocked.className = 'remote-image-blocked'
				blocked.textContent = `Remote image blocked: ${src}`
				image.replaceWith(blocked)
			}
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
				box.setAttribute('aria-label', `Toggle task ${index + 1}`)
				box.addEventListener('change', () => callbacks.current.onToggleTask(index))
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
					image.dataset['vnSrc'] = src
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
				let stopDrag: () => void = () => {}
				const move = (event: PointerEvent): void => {
					image.style.width = `${Math.max(40, startWidth + event.clientX - startX)}px`
				}
				const up = (): void => {
					stopDrag()
					const width = Math.round(image.getBoundingClientRect().width)
					image.style.width = ''
					callbacks.current.onResizeImage(image.dataset['vnSrc'] ?? image.getAttribute('src') ?? '', width)
				}
				stopDrag = (): void => {
					document.removeEventListener('pointermove', move)
					document.removeEventListener('pointerup', up)
					if (dragCleanup.current === stopDrag) dragCleanup.current = null
				}
				handle.addEventListener('pointerdown', (event) => {
					event.preventDefault()
					dragCleanup.current?.()
					startX = event.clientX
					startWidth = image.getBoundingClientRect().width
					dragCleanup.current = stopDrag
					document.addEventListener('pointermove', move)
					document.addEventListener('pointerup', up)
				})
			})
			setHits([])
			setRenderVersion((version) => version + 1)
		})() }, RENDER_DEBOUNCE_MS)
		return () => {
			disposed = true
			clearTimeout(timer)
		}
	}, [body, notePath, notes, showInstructions])

	// Highlighting only touches the existing DOM — typing in find never rebuilds HTML.
	useEffect(() => {
		const host = hostRef.current
		if (!host) return
		setHits(highlightFind(host, findQuery))
	}, [findQuery, renderVersion])

	useEffect(() => () => { dragCleanup.current?.() }, [])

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
					<button type="button" aria-label="Previous match" onClick={() => setFindIndex((i) => (i - 1 + hits.length) % Math.max(1, hits.length))} disabled={!findQuery.trim() || !hits.length}>↑</button>
					<button type="button" aria-label="Next match" onClick={() => setFindIndex((i) => (i + 1) % Math.max(1, hits.length))} disabled={!findQuery.trim() || !hits.length}>↓</button>
					<button type="button" aria-label="Close find" onClick={() => setFindOpen(false)}>×</button>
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
