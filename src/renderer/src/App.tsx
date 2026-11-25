import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ListContext, NoteMeta, SortOrder } from '../../shared/types'
import { Editor, type EditorApi } from './Editor'
import { NoteList } from './NoteList'
import { Preview } from './Preview'
import { Sidebar, buildNotebookTree } from './Sidebar'
import { contextNotes, rangeSelection, searchNotes, sortNotes, splitPinned } from './list'
import { applyPalette, defaultDark, defaultLight } from './theme'

type Appearance = 'system' | 'dark' | 'light'

function App(): React.JSX.Element {
	const [vault, setVault] = useState<string | null>(null)
	const [notes, setNotes] = useState<NoteMeta[]>([])
	const [trashed, setTrashed] = useState<NoteMeta[]>([])
	const [templates, setTemplates] = useState<NoteMeta[]>([])
	const [error, setError] = useState<string | null>(null)
	const [draft, setDraft] = useState('')
	const [context, setContext] = useState<ListContext>({ kind: 'all' })
	const [sort, setSort] = useState<SortOrder>('updated-desc')
	const [query, setQuery] = useState('')
	const [selectedPath, setSelectedPath] = useState<string | null>(null)
	const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set())
	const [anchorPath, setAnchorPath] = useState<string | null>(null)
	const [previewOn, setPreviewOn] = useState(true)
	const [liveBody, setLiveBody] = useState('')
	const [readOnlyBody, setReadOnlyBody] = useState<{ path: string; body: string }>({ path: '', body: '' })
	const [appearance, setAppearance] = useState<Appearance>('system')
	const [systemDark, setSystemDark] = useState(
		() => window.matchMedia('(prefers-color-scheme: dark)').matches
	)
	const editorApi = useRef<EditorApi | null>(null)
	const searchRef = useRef<HTMLInputElement | null>(null)

	const refresh = useCallback(async (): Promise<void> => {
		try {
			const [all, trash, tmpl] = await Promise.all([
				window.voidnotes.notes.list(),
				window.voidnotes.notes.listTrash(),
				window.voidnotes.notes.listTemplates()
			])
			setNotes(all)
			setTrashed(trash)
			setTemplates(tmpl)
			setError(null)
		} catch (err) {
			setError(String(err))
		}
	}, [])

	const fail = useCallback((message: string): void => {
		setError(message)
	}, [])

	const handleBodyChange = useCallback((body: string): void => {
		setLiveBody(body)
	}, [])

	useEffect(() => {
		let disposed = false
		void window.voidnotes.vault.get().then((path) => {
			if (disposed) return
			setVault(path)
			if (path) void refresh()
		})
		const unsubscribe = window.voidnotes.notes.onChanged(() => {
			void refresh()
		})
		return () => {
			disposed = true
			unsubscribe()
		}
	}, [refresh])

	useEffect(() => {
		const media = window.matchMedia('(prefers-color-scheme: dark)')
		const onChange = (event: MediaQueryListEvent): void => setSystemDark(event.matches)
		media.addEventListener('change', onChange)
		return () => media.removeEventListener('change', onChange)
	}, [])

	const effectiveAppearance = appearance === 'system' ? (systemDark ? 'dark' : 'light') : appearance
	useEffect(() => {
		applyPalette(effectiveAppearance === 'dark' ? defaultDark : defaultLight)
	}, [effectiveAppearance])

	async function chooseVault(): Promise<void> {
		try {
			const path = await window.voidnotes.vault.choose()
			if (!path) return
			setVault(path)
			setContext({ kind: 'all' })
			setSelectedPath(null)
			setSelectedRows(new Set())
			await refresh()
		} catch (err) {
			setError(String(err))
		}
	}

	async function createNote(): Promise<void> {
		const input = draft.trim().replace(/\/+$/, '')
		if (!input && context.kind !== 'notebook') {
			setError('Pick a notebook, or type a title above.')
			return
		}
		const slash = input.lastIndexOf('/')
		let notebook = context.kind === 'notebook' ? context.path : ''
		let title = input
		if (slash >= 0) {
			notebook = input.slice(0, slash).trim()
			title = input.slice(slash + 1).trim()
		}
		try {
			await window.voidnotes.notes.create(notebook, title || 'Untitled')
			setDraft('')
			await refresh()
		} catch (err) {
			setError(String(err))
		}
	}

	async function togglePinned(paths: string[], pinned: boolean): Promise<void> {
		try {
			for (const path of paths) await window.voidnotes.notes.setPinned(path, pinned)
			await refresh()
		} catch (err) {
			setError(String(err))
		}
	}

	async function moveNotes(paths: string[], notebook: string): Promise<void> {
		try {
			for (const path of paths) await window.voidnotes.notes.move(path, notebook)
			setSelectedRows(new Set())
			await refresh()
		} catch (err) {
			setError(String(err))
		}
	}

	async function trashNotes(paths: string[]): Promise<void> {
		try {
			for (const path of paths) await window.voidnotes.notes.trash(path)
			if (paths.includes(selectedPath ?? '')) setSelectedPath(null)
			setSelectedRows(new Set())
			await refresh()
		} catch (err) {
			setError(String(err))
		}
	}

	const tree = useMemo(() => buildNotebookTree(notes), [notes])
	const notebooks = useMemo(() => {
		function paths(nodes: typeof tree, prefix = ''): string[] {
			return nodes.flatMap((node) => {
				const path = prefix ? `${prefix}/${node.name}` : node.name
				return [path, ...paths(node.children, path)]
			})
		}
		return paths(tree)
	}, [tree])

	const visible = useMemo(
		() => sortNotes(searchNotes(contextNotes(notes, trashed, templates, context), query), sort),
		[notes, trashed, templates, context, query, sort]
	)

	/** The pinned section is drawn first; shift-range must follow that order. */
	const display = useMemo(() => {
		if (context.kind === 'pinned') return visible
		const { pinned, rest } = splitPinned(visible)
		return [...pinned, ...rest]
	}, [visible, context.kind])

	const selectedNote = visible.find((note) => note.path === selectedPath) ?? null
	const readOnly = selectedNote
		? selectedNote.path.startsWith('.trash/') || selectedNote.path.startsWith('.vault/')
		: false
	const readOnlyPath = readOnly ? selectedNote?.path ?? null : null

	useEffect(() => {
		if (!readOnlyPath) return
		let cancelled = false
		void window.voidnotes.notes
			.read(readOnlyPath)
			.then((content) => {
				if (!cancelled) setReadOnlyBody({ path: readOnlyPath, body: content.body })
			})
			.catch((err) => fail(String(err)))
		return () => {
			cancelled = true
		}
	}, [readOnlyPath, fail])

	function selectRow(path: string, event: React.MouseEvent): void {
		setSelectedPath(path)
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

	function chooseContext(next: ListContext): void {
		setContext(next)
		setSelectedPath(null)
		setSelectedRows(new Set())
		setQuery('')
	}

	function cycleAppearance(): void {
		setAppearance((current) =>
			current === 'system' ? 'dark' : current === 'dark' ? 'light' : 'system'
		)
	}

	if (!vault) {
		return (
			<main className="welcome">
				<h1>voidnotes</h1>
				<p>Pick a folder to keep your notes in. Plain markdown files — any editor works.</p>
				<button type="button" onClick={() => void chooseVault()}>
					Choose folder
				</button>
				{error && <p className="error">{error}</p>}
			</main>
		)
	}

	return (
		<main className="shell">
			<Sidebar
				vaultPath={vault}
				tree={tree}
				notes={notes}
				trashed={trashed}
				templates={templates}
				context={context}
				onContext={chooseContext}
				onChooseVault={() => void chooseVault()}
				appearance={appearance}
				onCycleAppearance={cycleAppearance}
				onTabToNotes={() => searchRef.current?.focus()}
			/>

			<NoteList
				context={context}
				allNotes={notes}
				notes={visible}
				display={display}
				notebooks={notebooks}
				sort={sort}
				onSort={setSort}
				query={query}
				onQuery={setQuery}
				searchRef={searchRef}
				selectedPath={selectedPath}
				selectedRows={selectedRows}
				onSelectRow={selectRow}
				onTag={(tag) => chooseContext({ kind: 'tag', tag })}
				onTogglePinned={(paths, pinned) => void togglePinned(paths, pinned)}
				onMove={(paths, notebook) => void moveNotes(paths, notebook)}
				onTrash={(paths) => void trashNotes(paths)}
				draft={draft}
				onDraft={setDraft}
				onCreate={() => void createNote()}
			/>

			<section className="viewer-pane">
				{selectedNote ? (
					<>
						<div className="viewer-bar">
							<h2 title={selectedNote.path}>{selectedNote.title}</h2>
							{readOnly && <span className="viewer-tag">In trash / template</span>}
							<span className="grow" />
							{!readOnly && (
								<button
									type="button"
									className="row-trash"
									onClick={() => void trashNotes([selectedNote.path])}
								>
									Trash
								</button>
							)}
							<button type="button" onClick={() => setPreviewOn((on) => !on)}>
								{previewOn ? 'Hide preview' : 'Show preview'}
							</button>
						</div>
						<div className={`panes${readOnly || !previewOn ? ' single' : ''}`}>
							{!readOnly && (
								<Editor
									key={selectedNote.path}
									path={selectedNote.path}
									onSaved={() => void refresh()}
									onError={fail}
									onBodyChange={handleBodyChange}
									apiRef={editorApi}
								/>
							)}
							{(previewOn || readOnly) && (
								<Preview
									body={
										readOnly && readOnlyPath !== null && readOnlyBody.path === readOnlyPath
											? readOnlyBody.body
											: liveBody
									}
									onToggleTask={(index) => editorApi.current?.flipTask(index)}
								/>
							)}
						</div>
					</>
				) : (
					<div className="placeholder">
						<p>Select a note — or create one.</p>
					</div>
				)}
				{error && <p className="error viewer-error">{error}</p>}
			</section>
		</main>
	)
}

export default App
