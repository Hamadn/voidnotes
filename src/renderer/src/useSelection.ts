import { useRef, useState, type RefObject } from 'react'
import type { ListContext, NoteMeta } from '../../shared/types'
import { rangeSelection } from './list'

export interface SelectionDeps {
	setContext: (context: ListContext) => void
	setQuery: (query: string) => void
	/** Current displayed rows, kept in a ref so the hook can be declared early. */
	displayRef: RefObject<NoteMeta[]>
}

/** Note selection, multi-select range and back/forward history. */
export function useSelection({ setContext, setQuery, displayRef }: SelectionDeps) {
	const [selectedPath, setSelectedPath] = useState<string | null>(null)
	const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set())
	const [anchorPath, setAnchorPath] = useState<string | null>(null)
	const noteHistory = useRef<{ entries: string[]; index: number }>({ entries: [], index: -1 })

	function pushHistory(path: string): void {
		const history = noteHistory.current
		history.entries = [...history.entries.slice(0, history.index + 1), path]
		history.index = history.entries.length - 1
	}

	function seedHistory(path: string): void {
		noteHistory.current = { entries: [path], index: 0 }
	}

	function navigateHistory(direction: 1 | -1): void {
		const history = noteHistory.current
		const target = history.index + direction
		if (target < 0 || target >= history.entries.length) return
		history.index = target
		setSelectedPath(history.entries[target] ?? null)
		setSelectedRows(new Set(history.entries[target] ? [history.entries[target]] : []))
	}

	function chooseContext(next: ListContext): void {
		setContext(next)
		setSelectedPath(null)
		setSelectedRows(new Set())
		setQuery('')
	}

	function closeNote(): void {
		setSelectedPath(null)
		setSelectedRows(new Set())
	}

	function openNote(path: string): void {
		chooseContext({ kind: 'all' })
		pushHistory(path)
		setSelectedPath(path)
		setSelectedRows(new Set([path]))
	}

	function moveSelection(delta: number): void {
		const display = displayRef.current
		if (!selectedPath || display.length === 0) return
		const index = display.findIndex((note) => note.path === selectedPath)
		if (index < 0) return
		const next = display[Math.min(display.length - 1, Math.max(0, index + delta))]
		if (!next) return
		pushHistory(next.path)
		setSelectedPath(next.path)
		setSelectedRows(new Set([next.path]))
		setAnchorPath(next.path)
	}

	function selectRow(path: string, event: React.MouseEvent | React.KeyboardEvent): void {
		pushHistory(path)
		setSelectedPath(path)
		const display = displayRef.current
		if (event.shiftKey) {
			setSelectedRows(new Set(rangeSelection(display, anchorPath, path)))
		} else if (event.metaKey || event.ctrlKey) {
			const next = new Set(selectedRows)
			if (next.has(path)) next.delete(path)
			else next.add(path)
			setSelectedRows(next)
			setAnchorPath(path)
		} else {
			setSelectedRows(new Set([path]))
			setAnchorPath(path)
		}
	}

	return {
		selectedPath, setSelectedPath, selectedRows, setSelectedRows,
		anchorPath, setAnchorPath, noteHistory,
		pushHistory, seedHistory, navigateHistory, chooseContext, closeNote, openNote,
		moveSelection, selectRow
	}
}
