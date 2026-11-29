import { t } from '../../shared/i18n'
import type { ListContext, NoteMeta, ViewMode } from '../../shared/types'

export interface NoteActionDeps {
	setVault: (path: string | null) => void
	setContext: (context: ListContext) => void
	setSelectedPath: (path: string | null) => void
	setSelectedRows: (rows: Set<string>) => void
	setPendingDelete: (value: { message: string; action: () => void; label?: string } | null) => void
	setDraft: (draft: string) => void
	setError: (message: string | null) => void
	setRenaming: (value: boolean) => void
	context: ListContext
	draft: string
	selectedNote: NoteMeta | null
	selectedPath: string | null
	selectedRows: Set<string>
	renameDraft: string
	viewMode: ViewMode
	refresh: () => Promise<void>
	fail: (message: string) => void
}

/** Vault and note mutations shared by the toolbar, palette and viewer. */
export function useNoteActions(d: NoteActionDeps) {
	const {
		setVault, setContext, setSelectedPath, setSelectedRows, setPendingDelete,
		setDraft, setError, setRenaming, context, draft, selectedNote, selectedPath,
		renameDraft, viewMode, refresh, fail
	} = d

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

	async function createNote(overrideTitle?: string): Promise<void> {
		const notebook = context.kind === 'notebook' ? context.path : ''
		if (overrideTitle !== undefined) {
			try {
				const created = await window.voidnotes.notes.create(notebook, overrideTitle)
				await refresh()
				setSelectedPath(created.path)
				setSelectedRows(new Set([created.path]))
			} catch (err) {
				setError(String(err))
			}
			return
		}
		const input = draft.trim().replace(/\/+$/, '')
		if (!input && context.kind !== 'notebook') {
			setError('Pick a notebook, or type a title above.')
			return
		}
		const slash = input.lastIndexOf('/')
		let target = notebook
		let title = input
		if (slash >= 0) {
			target = input.slice(0, slash).trim()
			title = input.slice(slash + 1).trim()
		}
		try {
			const created = await window.voidnotes.notes.create(target, title || 'Untitled')
			setDraft('')
			await refresh()
			setSelectedPath(created.path)
			setSelectedRows(new Set([created.path]))
		} catch (err) {
			setError(String(err))
		}
	}

	async function runOnPaths(action: (path: string) => Promise<unknown>, paths: string[]): Promise<void> {
		try {
			for (const path of paths) await action(path)
			setSelectedRows(new Set())
			await refresh()
		} catch (err) {
			setError(String(err))
		}
	}

	/**
	 * Restoring changes the note's path, so the stale `.trash/...` selection
	 * must move to the restored note — otherwise the viewer keeps trying to
	 * read a file that no longer exists.
	 */
	async function restoreNotes(paths: string[]): Promise<void> {
		if (paths.length === 0) return
		try {
			const restored: NoteMeta[] = []
			for (const path of paths) restored.push(await window.voidnotes.notes.restore(path))
			await refresh()
			if (restored.length === 0) return
			const first = restored[0]
			if (!first) return
			setContext(first.notebook ? { kind: 'notebook', path: first.notebook } : { kind: 'all' })
			setSelectedPath(first.path)
			setSelectedRows(new Set(restored.map((note) => note.path)))
		} catch (err) {
			setError(String(err))
		}
	}

	async function togglePinned(paths: string[], pinned: boolean): Promise<void> {
		await runOnPaths((path) => window.voidnotes.notes.setPinned(path, pinned), paths)
	}

	async function moveNotes(paths: string[], notebook: string): Promise<void> {
		await runOnPaths((path) => window.voidnotes.notes.move(path, notebook), paths)
	}

	async function trashNotes(paths: string[]): Promise<void> {
		if (paths.length === 0) return
		const count = paths.length
		setPendingDelete({
			message: count === 1 ? t('confirm.trash.one') : t('confirm.trash.many', { count }),
			label: t('confirm.moveToTrash'),
			action: () => {
				if (paths.includes(selectedPath ?? '')) setSelectedPath(null)
				void runOnPaths((path) => window.voidnotes.notes.trash(path), paths)
			}
		})
	}

	function confirmEmptyTrash(): void {
		void window.voidnotes.notes.listTrash().then((trashed) => {
			const count = trashed.length
			setPendingDelete({
				message: count === 1
					? t('confirm.emptyTrash.one')
					: t('confirm.emptyTrash.many', { count }),
				action: () => { void runOnPaths(async () => { await window.voidnotes.notes.emptyTrash() }, ['']) }
			})
		}).catch((err) => fail(String(err)))
	}

	function openInWindow(notePath?: string, newNote = false): void {
		void window.voidnotes.windows.open({
			...(notePath ? { notePath } : {}),
			...(newNote ? { newNote: true } : {}),
			simple: true,
			viewMode
		}).catch((err) => fail(String(err)))
	}

	async function duplicateSelected(): Promise<void> {
		if (!selectedNote) return
		try {
			const copy = await window.voidnotes.notes.duplicate(selectedNote.path)
			await refresh()
			setSelectedPath(copy.path)
			setSelectedRows(new Set([copy.path]))
		} catch (err) {
			fail(String(err))
		}
	}

	async function commitRename(): Promise<void> {
		if (!selectedNote || !renameDraft.trim()) {
			setRenaming(false)
			return
		}
		try {
			const renamed = await window.voidnotes.notes.rename(selectedNote.path, renameDraft.trim())
			await refresh()
			setSelectedPath(renamed.path)
			setSelectedRows(new Set([renamed.path]))
		} catch (err) {
			fail(String(err))
		}
		setRenaming(false)
	}

	async function convertToPlan(): Promise<void> {
		if (!selectedNote) return
		try {
			const dir = await window.voidnotes.settings.chooseDirectory('Choose the project folder')
			if (!dir) return
			const file = await window.voidnotes.notes.plan(dir, selectedNote.path)
			setError(`Plan written to ${file}`)
		} catch (err) {
			fail(String(err))
		}
	}

	return {
		chooseVault, createNote, runOnPaths, togglePinned, moveNotes, trashNotes,
		restoreNotes, confirmEmptyTrash, openInWindow, duplicateSelected, commitRename, convertToPlan
	}
}
