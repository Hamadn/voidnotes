import { useEffect, useMemo, useRef, useState } from 'react'
import { fuzzyMatch } from './fuzzy'

export type PaletteMode =
	| 'commands'
	| 'notebooks'
	| 'tags'
	| 'notes'
	| 'templates'
	| 'search'
	| 'bindings'

export interface PaletteItem {
	id: string
	label: string
	detail?: string
	/** Bound keystroke, shown on the right (commands only). */
	hint?: string
}

interface PaletteProps {
	title: string
	items: PaletteItem[]
	recentIds: string[]
	/** The keybinding reference is a list, not an action list. */
	readOnly?: boolean
	/** Used by the global-search palette, whose results come from main. */
	onQueryChange?: (query: string) => void
	/** Main already filtered these results; don't filter them again by label. */
	skipFilter?: boolean
	onPick: (item: PaletteItem) => void
	onClose: () => void
}

export function Palette({
	title,
	items,
	recentIds,
	readOnly = false,
	onQueryChange,
	skipFilter = false,
	onPick,
	onClose
}: PaletteProps): React.JSX.Element {
	const [query, setQuery] = useState('')
	const [active, setActive] = useState(0)
	const listRef = useRef<HTMLUListElement | null>(null)
	const previousFocus = useRef<HTMLElement | null>(null)

	useEffect(() => {
		previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
		return () => previousFocus.current?.focus()
	}, [])

	const results = useMemo(
		() =>
			skipFilter
				? items
				: items
				.map((item) => {
					const score = fuzzyMatch(query, [item.label, item.detail ?? ''])
					if (score === null) return null
					const recent = recentIds.indexOf(item.id)
					return { item, score: score + (recent >= 0 ? 50 - recent : 0) }
				})
				.filter((entry): entry is { item: PaletteItem; score: number } => entry !== null)
				.sort((a, b) => b.score - a.score)
				.map((entry) => entry.item),
		[items, query, recentIds, skipFilter]
	)

	const current = Math.min(active, Math.max(0, results.length - 1))

	function pick(item: PaletteItem | undefined): void {
		if (!item || readOnly) return
		onPick(item)
	}

	function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
		if (event.key === 'Escape') {
			event.preventDefault()
			onClose()
		} else if (event.key === 'ArrowDown') {
			event.preventDefault()
			setActive(results.length === 0 ? 0 : (current + 1) % results.length)
		} else if (event.key === 'ArrowUp') {
			event.preventDefault()
			setActive(results.length === 0 ? 0 : (current - 1 + results.length) % results.length)
		} else if (event.key === 'Enter') {
			event.preventDefault()
			pick(results[current])
		} else if (event.key === 'Tab') {
			// The palette is input-driven; keep focus inside while it is open.
			event.preventDefault()
		}
	}

	return (
		<div
			className="palette-backdrop"
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) onClose()
			}}
		>
			<div className="palette" role="dialog" aria-label={title}>
				<div className="palette-field">
					<span className="palette-prefix">{title}</span>
					<input
						autoFocus
						role="combobox"
						aria-expanded="true"
						aria-controls="palette-results"
						aria-autocomplete="list"
						aria-activedescendant={results.length > 0 ? `palette-option-${current}` : undefined}
						value={query}
						placeholder={readOnly ? 'Filter keystrokes and commands' : 'Type to filter'}
						onChange={(event) => {
							setQuery(event.target.value)
							setActive(0)
							onQueryChange?.(event.target.value)
						}}
						onKeyDown={onKeyDown}
					/>
					<span className="palette-esc">Esc</span>
				</div>
				<ul className="palette-results" id="palette-results" role="listbox" aria-label={title} ref={listRef}>
					{results.length === 0 && <li className="palette-empty">No matches.</li>}
					{results.map((item, index) => (
						<li
							key={item.id}
							id={`palette-option-${index}`}
							role="option"
							aria-selected={index === current}
							className={`palette-item${index === current ? ' active' : ''}`}
							onMouseEnter={() => setActive(index)}
							onClick={() => pick(item)}
						>
							<span className="palette-label">{item.label}</span>
							{item.detail && <span className="palette-detail">{item.detail}</span>}
							{item.hint && <kbd className="palette-hint">{item.hint}</kbd>}
						</li>
					))}
				</ul>
			</div>
		</div>
	)
}
