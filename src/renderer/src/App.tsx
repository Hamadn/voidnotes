import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DraftInfo, ListContext, NoteMeta, SortOrder, ViewMode } from '../../shared/types'
import { DEFAULT_EDITOR_PREFERENCES } from '../../shared/types'
import { resolveCommand, strokeFromEvent } from '../../shared/keymap'
import {
	getCommand,
	recordRecent,
	registerCommandProvider,
	runCommand,
	type Command,
	type CommandContext
} from './commands'
import type { EditorApi } from './Editor'
import { matchedSelectors } from './keymap-dom'
import { contextNotes, searchNotes, sortNotes, splitPinned } from './list'
import { buildCommands } from './app-commands'
import { buildPaletteItems } from './palette-items'
import { Viewer } from './Viewer'
import { useIntegrations } from './useIntegrations'
import { usePreferences } from './usePreferences'
import { Dialogs } from './Dialogs'
import { useNoteActions } from './useNoteActions'
import { useSelection } from './useSelection'
import { useTheme } from './useTheme'
import { useVault } from './useVault'
import type { PaletteItem, PaletteMode } from './Palette'
import { NoteList } from './NoteList'
import type { PreviewApi } from './Preview'
import { Sidebar, buildNotebookTree } from './Sidebar'

function App(): React.JSX.Element {
	const [error, setError] = useState<string | null>(null)
	const [dirty, setDirty] = useState(false)
	const [saving, setSaving] = useState(false)
	const [pendingDelete, setPendingDelete] = useState<{ message: string; action: () => void; label?: string } | null>(null)
	const [undo, setUndo] = useState<{ message: string; action: () => void } | null>(null)
	const [drafts, setDrafts] = useState<DraftInfo[]>([])
	const commandsRef = useRef<Command[]>([])
	const [draft, setDraft] = useState('')
	const [context, setContext] = useState<ListContext>({ kind: 'all' })
	const [query, setQuery] = useState('')
	const [searchResults, setSearchResults] = useState<NoteMeta[]>([])
	const [liveBody, setLiveBody] = useState('')
	const [previewBody, setPreviewBody] = useState<{ path: string; body: string }>({ path: '', body: '' })
	const [readOnlyBody, setReadOnlyBody] = useState<{ path: string; body: string }>({ path: '', body: '' })
	const [palette, setPalette] = useState<PaletteMode | null>(null)
	const [preferencesOpen, setPreferencesOpen] = useState(false)
	const [historyOpen, setHistoryOpen] = useState(false)
	const [distractionFree, setDistractionFree] = useState(false)
	const [showInstructions, setShowInstructions] = useState(false)
	const [renaming, setRenaming] = useState(false)
	const [renameDraft, setRenameDraft] = useState('')
	const [templateTitleFor, setTemplateTitleFor] = useState<string | null>(null)
	const [templateForCurrentNote, setTemplateForCurrentNote] = useState(false)
	const [editorVersion, setEditorVersion] = useState(0)
	const [blankSlateDismissedFor, setBlankSlateDismissedFor] = useState<string | null>(null)
	const [bodyLoadedFor, setBodyLoadedFor] = useState<string | null>(null)
	const [templateTitle, setTemplateTitle] = useState('Untitled')
		const editorApi = useRef<EditorApi | null>(null)
	const previewApi = useRef<PreviewApi | null>(null)
	const searchRef = useRef<HTMLInputElement | null>(null)
	const syncLock = useRef(false)
	const closingRef = useRef(false)
	const displayRef = useRef<NoteMeta[]>([])
	const startupParams = useRef<ReturnType<typeof window.voidnotes.windows.params> | null>(null)
	if (startupParams.current === null) startupParams.current = window.voidnotes.windows.params()
	const startupHandled = useRef(false)

	// A native window close goes through beforeunload in the renderer.
	useEffect(() => {
		const onBeforeUnload = (event: BeforeUnloadEvent): void => {
			if (!dirty && !saving && !editorApi.current?.hasPending()) return
			event.preventDefault()
			event.returnValue = ''
			// Cancel the first close, flush the in-flight save, then close for
			// real so the user does not have to click twice.
			if (closingRef.current) return
			closingRef.current = true
			// If the flush fails, reset so the next close attempt retries it
			// instead of closing unflushed (the editor surfaces the error).
			void (editorApi.current?.flush() ?? Promise.resolve()).then(
				() => window.close(),
				() => { closingRef.current = false }
			)
		}
		window.addEventListener('beforeunload', onBeforeUnload)
		return () => window.removeEventListener('beforeunload', onBeforeUnload)
	}, [dirty, saving])

	const fail = useCallback((message: string | null): void => setError(message), [])
	const { settings, paths, updateSettings, resetSettings } = usePreferences(fail)
	const viewMode: ViewMode = settings.viewMode ?? 'split'

	const { vault, vaultLoading, setVault, notes, trashed, templates, tagColors, notebookIcons, corruptNotes, refresh, setTagColor, setNotebookIcon } = useVault(fail)

	// Crash-recovery drafts are written by the editor before its save debounce.
	// Offer them once at startup, before any editor mounts and can overwrite them.
	useEffect(() => {
		void window.voidnotes.drafts.list().then(setDrafts).catch((err) => fail(String(err)))
	}, [fail])

	async function restoreDrafts(): Promise<void> {
		try {
			for (const draft of drafts) {
				const body = await window.voidnotes.drafts.read(draft.path)
				await window.voidnotes.notes.write(draft.path, body)
				await window.voidnotes.drafts.clear(draft.path)
			}
			const first = drafts[0]
			setDrafts([])
			await refresh()
			if (first) {
				setSelectedPath(first.path)
				setSelectedRows(new Set([first.path]))
			}
		} catch (err) {
			fail(String(err))
		}
	}

	async function discardDrafts(): Promise<void> {
		try {
			for (const draft of drafts) await window.voidnotes.drafts.clear(draft.path)
			setDrafts([])
		} catch (err) {
			fail(String(err))
		}
	}
	const { selectedPath, setSelectedPath, selectedRows, setSelectedRows, navigateHistory, seedHistory, chooseContext, closeNote, openNote, moveSelection, selectRow } = useSelection({ setContext, setQuery, displayRef })
	const { packages, packageList, registryThemes, serverError, effectiveKeymap } = useIntegrations(fail)


	useEffect(() => {
		if (!vault || startupHandled.current) return
		startupHandled.current = true
		const params = startupParams.current ?? {}
		if (params.simple) setDistractionFree(true)
		if (params.viewMode) updateSettings({ viewMode: params.viewMode })
		if (params.newNote) {
			void window.voidnotes.notes.create('', 'Untitled').then(async (created) => {
				await refresh()
				setSelectedPath(created.path)
				setSelectedRows(new Set([created.path]))
			}).catch((err) => fail(String(err)))
		} else if (params.notePath) {
			seedHistory(params.notePath)
			setSelectedPath(params.notePath)
			setSelectedRows(new Set([params.notePath]))
		}
	}, [vault, updateSettings, refresh, fail, setSelectedPath, setSelectedRows, seedHistory])

	useTheme(settings, packages)

	const editorPrefs = useMemo(
		() => ({ ...DEFAULT_EDITOR_PREFERENCES, ...settings.editor }),
		[settings.editor]
	)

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
	const allTags = useMemo(
		() => [...new Set(notes.flatMap((note) => note.tags))].sort((a, b) => a.localeCompare(b)),
		[notes]
	)

	const visible = useMemo(
		() => sortNotes(searchNotes(contextNotes(notes, trashed, templates, context), query), settings.sort ?? 'updated-desc'),
		[notes, trashed, templates, context, query, settings.sort]
	)

	/** The pinned section is drawn first; shift-range must follow that order. */
	const display = useMemo(() => {
		if (context.kind === 'pinned') return visible
		const { pinned, rest } = splitPinned(visible)
		return [...pinned, ...rest]
	}, [visible, context.kind])

	useEffect(() => { displayRef.current = display }, [display])

	const selectedNote = visible.find((note) => note.path === selectedPath) ?? null
	const readOnly = selectedNote
		? selectedNote.path.startsWith('.trash/') || selectedNote.path.startsWith('.vault/')
		: false
	const readOnlyPath = readOnly ? selectedNote?.path ?? null : null

	const { chooseVault, createNote, togglePinned, moveNotes, trashNotes, restoreNotes,
		confirmEmptyTrash, openInWindow, duplicateSelected, commitRename, convertToPlan } = useNoteActions({
		setVault, setContext, setSelectedPath, setSelectedRows, setPendingDelete, setUndo,
		setDraft, setError, setRenaming, context, draft, selectedNote, selectedPath,
		selectedRows, renameDraft, viewMode, refresh, fail
	})
	const previewOnly = viewMode === 'preview' && !readOnly

	// In preview-only mode the editor is not mounted, so nothing updates liveBody.
	useEffect(() => {
		if (!previewOnly || !selectedPath) return
		let disposed = false
		const load = (): void => {
			void window.voidnotes.notes.read(selectedPath).then((content) => {
				if (!disposed) setPreviewBody({ path: selectedPath, body: content.body })
			}).catch((err) => fail(String(err)))
		}
		load()
		const unsubscribe = window.voidnotes.notes.onChanged(load)
		return () => {
			disposed = true
			unsubscribe()
		}
	}, [previewOnly, selectedPath, fail])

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

	useEffect(() => {
		if (viewMode !== 'split' || readOnly) return
		const editor = document.querySelector<HTMLElement>('.cm-scroller')
		const preview = document.querySelector<HTMLElement>('.preview')
		if (!editor || !preview) return
		const sync = (source: HTMLElement, target: (ratio: number) => void) => (): void => {
			if (syncLock.current) return
			syncLock.current = true
			const max = source.scrollHeight - source.clientHeight
			target(max > 0 ? source.scrollTop / max : 0)
			requestAnimationFrame(() => {
				syncLock.current = false
			})
		}
		const fromEditor = sync(editor, (ratio) => previewApi.current?.setScrollRatio(ratio))
		const fromPreview = sync(preview, (ratio) => editorApi.current?.setScrollRatio(ratio))
		editor.addEventListener('scroll', fromEditor)
		preview.addEventListener('scroll', fromPreview)
		return () => {
			editor.removeEventListener('scroll', fromEditor)
			preview.removeEventListener('scroll', fromPreview)
		}
	}, [viewMode, readOnly, selectedPath, notes])

	function cycleAppearance(): void {
		const current = settings.appearance ?? 'system'
		updateSettings({
			appearance: current === 'system' ? 'dark' : current === 'dark' ? 'light' : 'system'
		})
	}

	const commandContext: CommandContext = useMemo(
		() => ({
			vaultOpen: vault !== null,
			hasNote: selectedNote !== null,
			hasSelection: selectedRows.size > 0,
			noteCount: notes.length,
			canEdit: selectedNote !== null && !readOnly,
			paletteOpen: palette !== null
		}),
		[vault, selectedNote, selectedRows.size, notes.length, readOnly, palette]
	)

	// Intentionally no dependency array: command closures must see current state.
	// eslint-disable-next-line react-hooks/exhaustive-deps
	useEffect(() => {
		commandsRef.current = buildCommands({
		setPalette, setTemplateForCurrentNote, createNote, openInWindow, closeNote,
		navigateHistory, viewMode, fail, selectedNote, readOnly, togglePinned,
		selectedRows, trashNotes, restoreNotes, context, duplicateSelected,
		setRenameDraft, setRenaming, convertToPlan, refresh, moveSelection,
		editorApi, updateSettings, setDistractionFree, setShowInstructions,
		chooseContext, confirmEmptyTrash, chooseVault, cycleAppearance,
		setPreferencesOpen, packages, commandContext, setHistoryOpen, runCommand
	})

	})
	useEffect(() => registerCommandProvider(() => commandsRef.current), [])

	useEffect(() => {
		function onKeyDown(event: KeyboardEvent): void {
			if (event.defaultPrevented) return
			// Dialogs own their keyboard interaction; never run global commands
			// behind an open modal (Escape is handled by the dialog focus hook).
			if (palette || preferencesOpen || historyOpen || pendingDelete || templateTitleFor) return
			const target = event.target instanceof Element ? event.target : document.body
			const id = resolveCommand(effectiveKeymap, strokeFromEvent(event), matchedSelectors(target, effectiveKeymap))
			if (!id || !getCommand(id)) return
			event.preventDefault()
			event.stopPropagation()
			void runCommand(id, commandContext).then((ran) => {
				if (ran) recordRecent(id)
			}).catch((err) => fail(String(err)))
		}
		document.addEventListener('keydown', onKeyDown, true)
		return () => document.removeEventListener('keydown', onKeyDown, true)
	}, [effectiveKeymap, commandContext, palette, preferencesOpen, historyOpen, pendingDelete, templateTitleFor, fail])

	const paletteItems = useMemo<PaletteItem[]>(
		() => buildPaletteItems({
			palette, commandContext, effectiveKeymap, notebooks, allTags,
			templates, searchResults, notes
		}),
		[palette, commandContext, effectiveKeymap, notebooks, allTags, templates, searchResults, notes]
	)

	function pick(item: PaletteItem): void {
		setPalette(null)
		if (palette === 'commands') {
			queueMicrotask(() => {
				void runCommand(item.id, commandContext).then((ran) => {
					if (ran) recordRecent(item.id)
				}).catch((err) => fail(String(err)))
			})
		} else if (palette === 'notebooks') {
			chooseContext(item.id ? { kind: 'notebook', path: item.id } : { kind: 'all' })
		} else if (palette === 'tags') {
			chooseContext({ kind: 'tag', tag: item.id })
		} else if (palette === 'notes' || palette === 'search') {
			openNote(item.id)
		} else if (palette === 'templates') {
			if (templateForCurrentNote && selectedNote) {
				const relPath = selectedNote.path
				void window.voidnotes.notes.applyTemplate(relPath, item.id).then(() => {
					setTemplateForCurrentNote(false)
					setBlankSlateDismissedFor(relPath)
					setEditorVersion((version) => version + 1)
					void refresh()
				}).catch((err) => fail(String(err)))
			} else {
				setTemplateTitle('Untitled')
				setTemplateTitleFor(item.id)
			}
		}
	}

	async function onGlobalSearch(query: string): Promise<void> {
		if (!query.trim()) {
			setSearchResults([])
			return
		}
		try {
			setSearchResults(await window.voidnotes.notes.search(query))
		} catch (err) {
			fail(String(err))
		}
	}

	if (vaultLoading) {
		return <main className="welcome"><p>Loading vault…</p></main>
	}

	if (!vault) {
		return (
			<main className="welcome">
				<h1>voidnotes</h1>
				<p>Pick a folder to keep your notes in. Plain markdown files — any editor works.</p>
				<button type="button" className="btn-primary" onClick={() => void chooseVault()}>Choose folder</button>
				{error && <p className="error" role="alert">{error}</p>}
			</main>
		)
	}

	const showEditor = viewMode !== 'preview' && (!readOnly || viewMode === 'edit')
	const showPreview = viewMode !== 'edit' || readOnly
	const showBlankSlate =
		templates.length > 0 &&
		selectedNote !== null &&
		!readOnly &&
		blankSlateDismissedFor !== selectedNote.path &&
		bodyLoadedFor === selectedNote.path &&
		liveBody.trim() === ''

	return (
		<main className={`shell${distractionFree ? ' distraction' : ''}`}>
			<a className="skip-link" href="#viewer">Skip to note</a>
			<Sidebar
				vaultPath={vault}
				tree={tree}
				notes={notes}
				trashed={trashed}
				templates={templates}
				pinnedCount={notes.filter((note) => note.pinned).length}
				context={context}
				tagColors={tagColors}
				notebookIcons={notebookIcons}
				onContext={chooseContext}
				onChooseVault={() => void chooseVault()}
				onOpenPalette={() => setPalette('commands')}
				appearance={settings.appearance ?? 'system'}
				onCycleAppearance={cycleAppearance}
			/>

			<NoteList
				context={context}
				allNotes={notes}
				notes={visible}
				display={display}
				notebooks={notebooks}
				tagColors={tagColors}
				sort={settings.sort ?? 'updated-desc'}
				onSort={(order: SortOrder) => updateSettings({ sort: order })}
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
				onEmptyTrash={confirmEmptyTrash}
				draft={draft}
				onDraft={setDraft}
				onCreate={() => void createNote()}
			/>

			<Viewer
				selectedNote={selectedNote}
				readOnly={readOnly}
				readOnlyPath={readOnlyPath}
				readOnlyBody={readOnlyBody}
				liveBody={liveBody}
				previewBody={previewBody}
				saving={saving}
				dirty={dirty}
				renaming={renaming}
				renameDraft={renameDraft}
				setRenameDraft={setRenameDraft}
				setRenaming={setRenaming}
				commitRename={commitRename}
				duplicateSelected={duplicateSelected}
				togglePinned={togglePinned}
				openInWindow={openInWindow}
				closeNote={closeNote}
				trashNotes={trashNotes}
				context={context}
				restoreNotes={restoreNotes}
				confirmEmptyTrash={confirmEmptyTrash}
				showEditor={showEditor}
				showPreview={showPreview}
				showBlankSlate={showBlankSlate}
				setTemplateForCurrentNote={setTemplateForCurrentNote}
				setPalette={setPalette}
				setBlankSlateDismissedFor={setBlankSlateDismissedFor}
				editorVersion={editorVersion}
				allTags={allTags}
				notebooks={notebooks}
				editorPrefs={editorPrefs}
				settings={settings}
				showInstructions={showInstructions}
				refresh={refresh}
				setSaving={setSaving}
				setDirty={setDirty}
				moveNotes={moveNotes}
				fail={fail}
				setLiveBody={setLiveBody}
				setBodyLoadedFor={setBodyLoadedFor}
				editorApi={editorApi}
				previewApi={previewApi}
				notes={notes}
				openNote={openNote}
				distractionFree={distractionFree}
				viewMode={viewMode}
				updateSettings={updateSettings}
				error={error}
				corruptNotes={corruptNotes}
				onCreateNote={() => void createNote(draft.trim() ? undefined : 'Untitled')}
			/>

			<Dialogs
				palette={palette}
				setPalette={setPalette}
				setTemplateForCurrentNote={setTemplateForCurrentNote}
				paletteItems={paletteItems}
				onGlobalSearch={onGlobalSearch}
				pick={pick}
				templateTitleFor={templateTitleFor}
				setTemplateTitleFor={setTemplateTitleFor}
				templateTitle={templateTitle}
				setTemplateTitle={setTemplateTitle}
				context={context}
				refresh={refresh}
				openNote={openNote}
				fail={fail}
				historyOpen={historyOpen}
				setHistoryOpen={setHistoryOpen}
				selectedNote={selectedNote}
				setEditorVersion={setEditorVersion}
				preferencesOpen={preferencesOpen}
				settings={settings}
				paths={paths}
				allTags={allTags}
				notebooks={notebooks}
				tagColors={tagColors}
				notebookIcons={notebookIcons}
				serverError={serverError}
				packageList={packageList}
				registryThemes={registryThemes}
				updateSettings={updateSettings}
				resetSettings={resetSettings}
				setTagColor={setTagColor}
				setNotebookIcon={setNotebookIcon}
				setPreferencesOpen={setPreferencesOpen}
				pendingDelete={pendingDelete}
				setPendingDelete={setPendingDelete}
				undo={undo}
				setUndo={setUndo}
				drafts={drafts}
				onRestoreDrafts={() => void restoreDrafts()}
				onDiscardDrafts={() => void discardDrafts()}
			/>
		</main>
	)
}

export default App
