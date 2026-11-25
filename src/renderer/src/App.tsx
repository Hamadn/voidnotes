import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { NoteMeta } from '../../shared/types'
import { Editor, type EditorApi } from './Editor'
import { NoteList, type StatusFilter } from './NoteList'
import { Preview } from './Preview'
import { Sidebar, buildNotebookTree } from './Sidebar'
import { applyPalette, defaultDark, defaultLight } from './theme'

function App(): React.JSX.Element {
	const [vault, setVault] = useState<string | null>(null)
	const [notes, setNotes] = useState<NoteMeta[]>([])
	const [error, setError] = useState<string | null>(null)
	const [draft, setDraft] = useState('')
	const [selected, setSelected] = useState<string | null>(null)
	const [previewOn, setPreviewOn] = useState(true)
	const [liveBody, setLiveBody] = useState('')
	const [appearance, setAppearance] = useState<'dark' | 'light'>('dark')
	const [selectedNotebook, setSelectedNotebook] = useState<string | null>(null)
	const [statusFilter, setStatusFilter] = useState<StatusFilter>('active')
	const [tagFilter, setTagFilter] = useState<string | null>(null)
	const editorApi = useRef<EditorApi | null>(null)

	const refresh = useCallback(async (): Promise<void> => {
		try {
			setNotes(await window.voidnotes.notes.list())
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
		applyPalette(appearance === 'dark' ? defaultDark : defaultLight)
	}, [appearance])

	async function chooseVault(): Promise<void> {
		try {
			const path = await window.voidnotes.vault.choose()
			if (!path) return
			setVault(path)
			setSelected(null)
			setSelectedNotebook(null)
			await refresh()
		} catch (err) {
			setError(String(err))
		}
	}

	async function createNote(): Promise<void> {
		const input = draft.trim().replace(/\/+$/, '')
		if (!input && !selectedNotebook) {
			setError('Pick a notebook, or type a title above.')
			return
		}
		const slash = input.lastIndexOf('/')
		let notebook = selectedNotebook ?? ''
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

	async function trashNote(path: string): Promise<void> {
		try {
			await window.voidnotes.notes.trash(path)
			if (selected === path) setSelected(null)
			await refresh()
		} catch (err) {
			setError(String(err))
		}
	}

	const tree = useMemo(() => buildNotebookTree(notes), [notes])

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

	const visibleNotes = notes.filter(
		(note) =>
			(selectedNotebook === null ||
				note.notebook === selectedNotebook ||
				note.notebook.startsWith(selectedNotebook + '/')) &&
			(statusFilter === 'all' || note.status === statusFilter) &&
			(tagFilter === null || note.tags.includes(tagFilter))
	)

	return (
		<main className="shell">
			<Sidebar
				vaultPath={vault}
				tree={tree}
				selectedNotebook={selectedNotebook}
				onSelectNotebook={setSelectedNotebook}
				onChooseVault={() => void chooseVault()}
				appearance={appearance}
				onToggleAppearance={() => setAppearance((a) => (a === 'dark' ? 'light' : 'dark'))}
			/>

			<NoteList
				allNotes={notes}
				notes={visibleNotes}
				selectedPath={selected}
				onSelect={setSelected}
				statusFilter={statusFilter}
				onStatusFilter={setStatusFilter}
				tagFilter={tagFilter}
				onTagFilter={setTagFilter}
				notebookName={selectedNotebook}
				draft={draft}
				onDraft={setDraft}
				onCreate={() => void createNote()}
			/>

			<section className="viewer-pane">
				{selected ? (
					<>
						<div className="viewer-bar">
							<h2>{selected}</h2>
							<span className="grow" />
							<button
								type="button"
								className="row-trash"
								onClick={() => void trashNote(selected)}
							>
								Trash
							</button>
							<button type="button" onClick={() => setPreviewOn((on) => !on)}>
								{previewOn ? 'Hide preview' : 'Show preview'}
							</button>
						</div>
						<div className="panes">
							<Editor
								key={selected}
								path={selected}
								onSaved={() => void refresh()}
								onError={fail}
								onBodyChange={handleBodyChange}
								apiRef={editorApi}
							/>
							{previewOn && (
								<Preview
									body={liveBody}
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
