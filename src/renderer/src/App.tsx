import { useCallback, useEffect, useRef, useState } from 'react'
import type { NoteMeta } from '../../shared/types'
import { Editor, type EditorApi } from './Editor'
import { Preview } from './Preview'

function statusLabel(status: NoteMeta['status']): string {
	return status === 'none' ? '' : ` [${status}]`
}

function App(): React.JSX.Element {
	const [vault, setVault] = useState<string | null>(null)
	const [notes, setNotes] = useState<NoteMeta[]>([])
	const [error, setError] = useState<string | null>(null)
	const [draft, setDraft] = useState('')
	const [selected, setSelected] = useState<string | null>(null)
	const [previewOn, setPreviewOn] = useState(true)
	const [liveBody, setLiveBody] = useState('')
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

	async function chooseVault(): Promise<void> {
		try {
			const path = await window.voidnotes.vault.choose()
			if (!path) return
			setVault(path)
			setSelected(null)
			await refresh()
		} catch (err) {
			setError(String(err))
		}
	}

	async function newNote(): Promise<void> {
		// `notebook/title` creates a notebook folder; bare text is a root note
		const input = draft.trim().replace(/\/+$/, '')
		const slash = input.lastIndexOf('/')
		const notebook = slash >= 0 ? input.slice(0, slash).trim() : ''
		const title = slash >= 0 ? input.slice(slash + 1).trim() : input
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

	const vaultName = vault.split('/').pop() || vault
	const groups = new Map<string, NoteMeta[]>()
	for (const note of notes) {
		const bucket = groups.get(note.notebook) ?? []
		bucket.push(note)
		groups.set(note.notebook, bucket)
	}
	const notebookNames = [...groups.keys()].sort((a, b) => a.localeCompare(b))

	return (
		<main className="library">
			<header className="bar">
				<strong>{vaultName}</strong>
				<span className="grow" />
				<input
					value={draft}
					placeholder="notebook/title"
					onChange={(e) => setDraft(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === 'Enter') void newNote()
					}}
				/>
				<button type="button" onClick={() => void newNote()}>
					New note
				</button>
				<button type="button" onClick={() => void chooseVault()}>
					Change folder
				</button>
			</header>

			{error && <p className="error">{error}</p>}

			{notes.length === 0 && <p className="hint">No notes yet.</p>}

			{notebookNames.map((notebook) => (
				<section key={notebook || '(root)'} className="notebook">
					<h2>{notebook || '(root)'}</h2>
					<ul>
						{(groups.get(notebook) ?? []).map((note) => (
							<li key={note.path}>
								<button
									type="button"
									className="note-open"
									onClick={() => setSelected(note.path)}
								>
									{note.title}
									{statusLabel(note.status)}
									{note.tags.map((tag) => (
										<span key={tag} className="tag">
											#{tag}
										</span>
									))}
								</button>
								<button type="button" className="note-trash" onClick={() => void trashNote(note.path)}>
									trash
								</button>
							</li>
						))}
					</ul>
				</section>
			))}

			{selected && (
				<section className="viewer">
					<div className="viewer-bar">
						<h2>{selected}</h2>
						<span className="grow" />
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
							<Preview body={liveBody} onToggleTask={(index) => editorApi.current?.flipTask(index)} />
						)}
					</div>
				</section>
			)}
		</main>
	)
}

export default App
