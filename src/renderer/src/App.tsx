import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ListContext, NoteMeta, PackageContributions, PackageInfo, RegistryTheme, Settings, SortOrder, ViewMode } from '../../shared/types'
import { DEFAULT_EDITOR_PREFERENCES } from '../../shared/types'
import { resolveCommand, strokeFromEvent, type Keymap } from '../../shared/keymap'
import {
	getCommand,
	recordRecent,
	recentCommands,
	registerCommandProvider,
	runCommand,
	type Command,
	type CommandContext
} from './commands'
import type { EditorApi } from './Editor'
import { matchedSelectors } from './keymap-dom'
import { contextNotes, rangeSelection, searchNotes, sortNotes, splitPinned } from './list'
import { buildCommands } from './app-commands'
import { buildPaletteItems } from './palette-items'
import { Viewer } from './Viewer'
import { useTheme } from './useTheme'
import { useVault } from './useVault'
import { Palette, type PaletteItem, type PaletteMode } from './Palette'
import { NoteList } from './NoteList'
import { Preferences } from './Preferences'
import { HistoryPanel } from './HistoryPanel'
import type { PreviewApi } from './Preview'
import { Sidebar, buildNotebookTree } from './Sidebar'

const PALETTE_TITLES: Record<PaletteMode, string> = {
	commands: 'Commands',
	notebooks: 'Go to notebook',
	tags: 'Go to tag',
	notes: 'Go to note',
	templates: 'New from template',
	search: 'Search all notes',
	bindings: 'Keybindings'
}

function App(): React.JSX.Element {
	const [settings, setSettings] = useState<Settings>({})
	const [paths, setPaths] = useState({ settings: '', keymap: '' })
	const [error, setError] = useState<string | null>(null)
	const [saving, setSaving] = useState(false)
	const [pendingDelete, setPendingDelete] = useState<{ message: string; action: () => void } | null>(null)
	const commandsRef = useRef<Command[]>([])
	const [draft, setDraft] = useState('')
	const [context, setContext] = useState<ListContext>({ kind: 'all' })
	const [query, setQuery] = useState('')
	const [searchResults, setSearchResults] = useState<NoteMeta[]>([])
	const [selectedPath, setSelectedPath] = useState<string | null>(null)
	const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set())
	const [anchorPath, setAnchorPath] = useState<string | null>(null)
	const [liveBody, setLiveBody] = useState('')
	const [previewBody, setPreviewBody] = useState<{ path: string; body: string }>({ path: '', body: '' })
	const [readOnlyBody, setReadOnlyBody] = useState<{ path: string; body: string }>({ path: '', body: '' })
	const [keymap, setKeymap] = useState<Keymap>({})
	const [packages, setPackages] = useState<PackageContributions>({ themes: [], css: '', keymap: {}, commands: [] })
	const [packageList, setPackageList] = useState<PackageInfo[]>([])
	const [registryThemes, setRegistryThemes] = useState<RegistryTheme[]>([])
	const [palette, setPalette] = useState<PaletteMode | null>(null)
	const [preferencesOpen, setPreferencesOpen] = useState(false)
	const [serverError, setServerError] = useState('')
	const [historyOpen, setHistoryOpen] = useState(false)
	const [floating, setFloating] = useState(false)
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
	const startupParams = useRef(window.voidnotes.windows.params())
	const startupHandled = useRef(false)
	const noteHistory = useRef<{ entries: string[]; index: number }>({ entries: [], index: -1 })

	// A native window close goes through beforeunload in the renderer.
	useEffect(() => {
		const onBeforeUnload = (event: BeforeUnloadEvent): void => {
			if (!saving) return
			event.preventDefault()
			event.returnValue = ''
		}
		window.addEventListener('beforeunload', onBeforeUnload)
		return () => window.removeEventListener('beforeunload', onBeforeUnload)
	}, [saving])

	const viewMode: ViewMode = settings.viewMode ?? 'split'

	const fail = useCallback((message: string | null): void => setError(message), [])

	const { vault, setVault, notes, trashed, templates, tagColors, notebookIcons, refresh, setTagColor, setNotebookIcon } = useVault(fail)

	const updateSettings = useCallback(
		(patch: Partial<Settings>): void => {
			setSettings((current) => ({ ...current, ...patch }))
			void window.voidnotes.settings.update(patch).then(setSettings).catch((err) => fail(String(err)))
		},
		[fail]
	)

	useEffect(() => {
		const disposed = false
		void window.voidnotes.settings.get().then((value) => {
			if (!disposed) setSettings(value)
		})
		void window.voidnotes.settings.path().then((value) => {
			if (!disposed) setPaths((current) => ({ ...current, settings: value }))
		})
		void window.voidnotes.keymap.path().then((value) => {
			if (!disposed) setPaths((current) => ({ ...current, keymap: value }))
		})
	}, [refresh])

	useEffect(() => window.voidnotes.server.onError((message) => setServerError(message)), [])

	useEffect(() => {
		let disposed = false
		void window.voidnotes.keymap.get().then((map) => {
			if (!disposed) setKeymap(map)
		})
		const unsubscribe = window.voidnotes.keymap.onChanged((map) => {
			if (!disposed) setKeymap(map)
		})
		return () => {
			disposed = true
			unsubscribe()
		}
	}, [])

	useEffect(() => {
		let disposed = false
		const reload = (): void => {
			void Promise.all([
				window.voidnotes.packages.load(),
				window.voidnotes.packages.list()
			]).then(([contributions, installed]) => {
				if (!disposed) {
					setPackages(contributions)
					setPackageList(installed)
				}
			}).catch((err: unknown) => fail(String(err)))
		}
		reload()
		const unsubscribe = window.voidnotes.packages.onChanged(reload)
		return () => {
			disposed = true
			unsubscribe()
		}
	}, [fail])

	useEffect(() => {
		let disposed = false
		void window.voidnotes.themes.list().then((themes) => {
			if (!disposed) setRegistryThemes(themes)
		}).catch(() => {
			// Catalog is optional; installed packages still work offline.
		})
		return () => { disposed = true }
	}, [])

	useEffect(() => {
		if (!vault || startupHandled.current) return
		startupHandled.current = true
		const params = startupParams.current
		if (params.simple) setDistractionFree(true)
		if (params.viewMode) updateSettings({ viewMode: params.viewMode })
		if (params.newNote) {
			void window.voidnotes.notes.create('', 'Untitled').then(async (created) => {
				await refresh()
				setSelectedPath(created.path)
				setSelectedRows(new Set([created.path]))
			}).catch((err) => fail(String(err)))
		} else if (params.notePath) {
			noteHistory.current = { entries: [params.notePath], index: 0 }
			setSelectedPath(params.notePath)
			setSelectedRows(new Set([params.notePath]))
		}
	}, [vault, updateSettings, refresh, fail])

	useTheme(settings, packages)

	const effectiveKeymap = useMemo(() => {
		const merged: Keymap = {}
		for (const [selector, bindings] of Object.entries(packages.keymap)) {
			merged[selector] = { ...bindings }
		}
		for (const [selector, bindings] of Object.entries(keymap)) {
			merged[selector] = { ...merged[selector], ...bindings }
		}
		return merged
	}, [keymap, packages.keymap])

	const editorPrefs = useMemo(
		() => ({ ...DEFAULT_EDITOR_PREFERENCES, ...settings.editor }),
		[settings.editor]
	)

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

	async function togglePinned(paths: string[], pinned: boolean): Promise<void> {
		await runOnPaths((path) => window.voidnotes.notes.setPinned(path, pinned), paths)
	}

	async function moveNotes(paths: string[], notebook: string): Promise<void> {
		await runOnPaths((path) => window.voidnotes.notes.move(path, notebook), paths)
	}

	async function trashNotes(paths: string[]): Promise<void> {
		if (paths.includes(selectedPath ?? '')) setSelectedPath(null)
		await runOnPaths((path) => window.voidnotes.notes.trash(path), paths)
	}

	function confirmEmptyTrash(): void {
		void window.voidnotes.notes.listTrash().then((trashed) => {
			const count = trashed.length
			setPendingDelete({
				message: count === 1
					? 'Permanently delete 1 note from trash?'
					: `Permanently delete ${count} notes from trash?`,
				action: () => { void runOnPaths(async () => { await window.voidnotes.notes.emptyTrash() }, ['']) }
			})
		}).catch((err) => fail(String(err)))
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

	const selectedNote = visible.find((note) => note.path === selectedPath) ?? null
	const readOnly = selectedNote
		? selectedNote.path.startsWith('.trash/') || selectedNote.path.startsWith('.vault/')
		: false
	const readOnlyPath = readOnly ? selectedNote?.path ?? null : null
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

	function selectRow(path: string, event: React.MouseEvent): void {
		pushHistory(path)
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

	function pushHistory(path: string): void {
		const history = noteHistory.current
		history.entries = [...history.entries.slice(0, history.index + 1), path]
		history.index = history.entries.length - 1
	}

	function navigateHistory(direction: 1 | -1): void {
		const history = noteHistory.current
		const target = history.index + direction
		if (target < 0 || target >= history.entries.length) return
		history.index = target
		setSelectedPath(history.entries[target] ?? null)
		setSelectedRows(new Set(history.entries[target] ? [history.entries[target]] : []))
	}

	function closeNote(): void {
		setSelectedPath(null)
		setSelectedRows(new Set())
	}

	function openInWindow(notePath?: string, newNote = false): void {
		void window.voidnotes.windows.open({
			...(notePath ? { notePath } : {}),
			...(newNote ? { newNote: true } : {}),
			simple: true,
			viewMode
		}).catch((err) => fail(String(err)))
	}

	function openNote(path: string): void {
		chooseContext({ kind: 'all' })
		pushHistory(path)
		setSelectedPath(path)
		setSelectedRows(new Set([path]))
	}

	function moveSelection(delta: number): void {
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

	function cycleAppearance(): void {
		const current = settings.appearance ?? 'system'
		updateSettings({
			appearance: current === 'system' ? 'dark' : current === 'dark' ? 'light' : 'system'
		})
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
		selectedRows, trashNotes, context, runOnPaths, duplicateSelected,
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
			const target = event.target instanceof Element ? event.target : document.body
			const id = resolveCommand(effectiveKeymap, strokeFromEvent(event), matchedSelectors(target, effectiveKeymap))
			if (!id || !getCommand(id)) return
			event.preventDefault()
			event.stopPropagation()
			void runCommand(id, commandContext).then((ran) => {
				if (ran) recordRecent(id)
			})
		}
		document.addEventListener('keydown', onKeyDown, true)
		return () => document.removeEventListener('keydown', onKeyDown, true)
	}, [effectiveKeymap, commandContext])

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
				})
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

	if (!vault) {
		return (
			<main className="welcome">
				<h1>voidnotes</h1>
				<p>Pick a folder to keep your notes in. Plain markdown files — any editor works.</p>
				<button type="button" onClick={() => void chooseVault()}>Choose folder</button>
				{error && <p className="error">{error}</p>}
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
		<main
			className={`shell${distractionFree ? ' distraction' : ''}`}
			onMouseMove={() => setFloating(true)}
			onMouseLeave={() => setFloating(false)}
		>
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
				onTabToNotes={() => searchRef.current?.focus()}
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
				runOnPaths={runOnPaths}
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
				moveNotes={moveNotes}
				fail={fail}
				setLiveBody={setLiveBody}
				setBodyLoadedFor={setBodyLoadedFor}
				editorApi={editorApi}
				previewApi={previewApi}
				notes={notes}
				openNote={openNote}
				floating={floating}
				distractionFree={distractionFree}
				viewMode={viewMode}
				updateSettings={updateSettings}
				error={error}
			/>

			{palette && (
				<Palette
					key={palette}
					title={PALETTE_TITLES[palette]}
					items={paletteItems}
					recentIds={palette === 'commands' ? recentCommands() : []}
					readOnly={palette === 'bindings'}
					skipFilter={palette === 'search'}
					onQueryChange={palette === 'search' ? (q) => void onGlobalSearch(q) : undefined}
					onPick={pick}
					onClose={() => { setPalette(null); setTemplateForCurrentNote(false) }}
				/>
			)}
			{templateTitleFor && (
				<div className="palette-backdrop" onMouseDown={(event) => {
					if (event.target === event.currentTarget) setTemplateTitleFor(null)
				}}>
					<div className="template-dialog" role="dialog" aria-label="New note from template">
						<h2>New note from template</h2>
						<input
							autoFocus
							value={templateTitle}
							onChange={(event) => setTemplateTitle(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === 'Enter') {
									const notebook = context.kind === 'notebook' ? context.path : ''
									void window.voidnotes.notes.createFromTemplate(templateTitleFor, notebook, templateTitle || 'Untitled')
										.then((created) => {
											setTemplateTitleFor(null)
											void refresh().then(() => openNote(created.path))
										})
										.catch((err) => fail(String(err)))
								}
								if (event.key === 'Escape') setTemplateTitleFor(null)
							}}
						/>
						<div className="template-dialog-actions">
							<button type="button" onClick={() => setTemplateTitleFor(null)}>Cancel</button>
							<button type="button" onClick={() => {
								const notebook = context.kind === 'notebook' ? context.path : ''
								void window.voidnotes.notes.createFromTemplate(templateTitleFor, notebook, templateTitle || 'Untitled')
									.then((created) => {
										setTemplateTitleFor(null)
										void refresh().then(() => openNote(created.path))
									})
									.catch((err) => fail(String(err)))
							}}>Create</button>
						</div>
					</div>
				</div>
			)}

			{historyOpen && (
				<HistoryPanel
					key={selectedNote?.path ?? 'none'}
					note={selectedNote}
					onClose={() => setHistoryOpen(false)}
					onRestored={() => {
						setEditorVersion((version) => version + 1)
						void refresh()
					}}
					onError={fail}
				/>
			)}

			{preferencesOpen && (
				<Preferences
					settings={settings}
					settingsPath={paths.settings}
					keymapPath={paths.keymap}
					tags={allTags}
					notebooks={notebooks}
					tagColors={tagColors}
					notebookIcons={notebookIcons}
					serverError={serverError}
					packages={packageList}
					registryThemes={registryThemes}
					onImportTheme={(id) => {
						void window.voidnotes.themes.import(id).catch((err) => fail(String(err)))
					}}
					onInstallPackage={() => {
						void window.voidnotes.packages.install().catch((err) => fail(String(err)))
					}}
					onUninstallPackage={(id) => {
						void window.voidnotes.packages.uninstall(id).catch((err) => fail(String(err)))
					}}
					onTogglePackage={(id, enabled) => {
						const current = settings.disabledPackages ?? []
						const next = enabled ? current.filter((item) => item !== id) : [...new Set([...current, id])]
						updateSettings({ disabledPackages: next })
					}}
					onUpdate={updateSettings}
					onOpenConfigFolder={() => {
						void window.voidnotes.settings.openConfigFolder().catch((err) => fail(String(err)))
					}}
					onResetSettings={() => {
						void window.voidnotes.settings.reset().then((next) => setSettings(next)).catch((err) => fail(String(err)))
					}}
					onResetKeymap={() => {
						void window.voidnotes.keymap.reset().catch((err) => fail(String(err)))
					}}
					onTagColor={setTagColor}
					onNotebookIcon={setNotebookIcon}
					onClose={() => setPreferencesOpen(false)}
				/>
			)}
			{pendingDelete && (
				<div className="modal-backdrop" onMouseDown={() => setPendingDelete(null)}>
					<div
						className="confirm-dialog"
						role="alertdialog"
						aria-modal="true"
						aria-label="Confirm deletion"
						onKeyDown={(event) => { if (event.key === 'Escape') setPendingDelete(null) }}
					>
						<p>{pendingDelete.message}</p>
						<div className="dialog-actions">
							<button type="button" autoFocus onClick={() => setPendingDelete(null)}>Cancel</button>
							<button type="button" className="danger" onClick={() => {
								const action = pendingDelete.action
								setPendingDelete(null)
								action()
							}}>Delete forever</button>
						</div>
					</div>
				</div>
			)}
		</main>
	)
}

export default App
