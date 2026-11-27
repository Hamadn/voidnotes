import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ListContext, NoteMeta, PackageContributions, PackageInfo, RegistryTheme, Settings, SortOrder, ViewMode } from '../../shared/types'
import { DEFAULT_EDITOR_PREFERENCES, NOTE_STATUSES } from '../../shared/types'
import {
	bindingsFor,
	formatKeystroke,
	resolveCommand,
	strokeFromEvent,
	type Keymap
} from '../../shared/keymap'
import {
	getCommand,
	listCommands,
	recordRecent,
	recentCommands,
	registerCommandProvider,
	runCommand,
	type Command,
	type CommandContext
} from './commands'
import { Editor, type EditorApi } from './Editor'
import { matchedSelectors } from './keymap-dom'
import { tableOfContents } from '../../shared/markdown'
import { contextNotes, rangeSelection, searchNotes, sortNotes, splitPinned } from './list'
import { Palette, type PaletteItem, type PaletteMode } from './Palette'
import { NoteList } from './NoteList'
import { Preferences } from './Preferences'
import { HistoryPanel } from './HistoryPanel'
import { Preview, type PreviewApi } from './Preview'
import { Sidebar, buildNotebookTree } from './Sidebar'
import { applyPalette, defaultDark, defaultLight, mergePalette } from './theme'

const TABLE_COMMANDS: Array<[string, string]> = [
	['table-editor:next-cell', 'Table: Next cell'],
	['table-editor:previous-cell', 'Table: Previous cell'],
	['table-editor:next-row', 'Table: Next row'],
	['table-editor:escape', 'Table: Leave table'],
	['table-editor:move-left', 'Table: Move left'],
	['table-editor:move-right', 'Table: Move right'],
	['table-editor:move-up', 'Table: Move up'],
	['table-editor:move-down', 'Table: Move down'],
	['table-editor:align-left', 'Table: Align left'],
	['table-editor:align-right', 'Table: Align right'],
	['table-editor:align-center', 'Table: Align center'],
	['table-editor:align-none', 'Table: Align none'],
	['table-editor:move-row-up', 'Table: Move row up'],
	['table-editor:move-row-down', 'Table: Move row down'],
	['table-editor:move-column-left', 'Table: Move column left'],
	['table-editor:move-column-right', 'Table: Move column right'],
	['table-editor:delete-row', 'Table: Delete row'],
	['table-editor:delete-column', 'Table: Delete column'],
	['table-editor:insert-row', 'Table: Insert row'],
	['table-editor:add-row', 'Table: Add row'],
	['table-editor:insert-column', 'Table: Insert column'],
	['table-editor:add-column', 'Table: Add column'],
	['table-editor:select-cell', 'Table: Select cell'],
	['table-editor:format', 'Table: Format table'],
	['table-editor:format-all', 'Table: Format all tables']
]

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
	const [vault, setVault] = useState<string | null>(null)
	const [notes, setNotes] = useState<NoteMeta[]>([])
	const [trashed, setTrashed] = useState<NoteMeta[]>([])
	const [templates, setTemplates] = useState<NoteMeta[]>([])
	const [settings, setSettings] = useState<Settings>({})
	const [paths, setPaths] = useState({ settings: '', keymap: '' })
	const [tagColors, setTagColors] = useState<Record<string, string>>({})
	const [notebookIcons, setNotebookIcons] = useState<Record<string, string>>({})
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
	const [systemDark, setSystemDark] = useState(
		() => window.matchMedia('(prefers-color-scheme: dark)').matches
	)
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

	const fail = useCallback((message: string): void => setError(message), [])

	const updateSettings = useCallback(
		(patch: Partial<Settings>): void => {
			setSettings((current) => ({ ...current, ...patch }))
			void window.voidnotes.settings.update(patch).then(setSettings).catch((err) => fail(String(err)))
		},
		[fail]
	)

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

	useEffect(() => {
		let disposed = false
		void window.voidnotes.settings.get().then((value) => {
			if (!disposed) setSettings(value)
		})
		void window.voidnotes.settings.path().then((value) => {
			if (!disposed) setPaths((current) => ({ ...current, settings: value }))
		})
		void window.voidnotes.keymap.path().then((value) => {
			if (!disposed) setPaths((current) => ({ ...current, keymap: value }))
		})
		void window.voidnotes.vault.meta('tags').then((value) => {
			if (!disposed) setTagColors(value)
		})
		void window.voidnotes.vault.meta('notebooks').then((value) => {
			if (!disposed) setNotebookIcons(value)
		})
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

	useEffect(() => {
		const media = window.matchMedia('(prefers-color-scheme: dark)')
		const onChange = (event: MediaQueryListEvent): void => setSystemDark(event.matches)
		media.addEventListener('change', onChange)
		return () => media.removeEventListener('change', onChange)
	}, [])

	const appearance = settings.appearance ?? 'system'
	const effectiveAppearance = appearance === 'system' ? (systemDark ? 'dark' : 'light') : appearance
	const selectedTheme = packages.themes.find((theme) => theme.id === settings.theme)
	useEffect(() => {
		const base = effectiveAppearance === 'dark' ? defaultDark : defaultLight
		applyPalette(selectedTheme
			? mergePalette(selectedTheme.appearance === 'dark' ? defaultDark : defaultLight, selectedTheme.palette)
			: base)
	}, [effectiveAppearance, selectedTheme])

	useEffect(() => {
		const id = 'vn-package-styles'
		let style = document.getElementById(id) as HTMLStyleElement | null
		if (!packages.css) {
			style?.remove()
			return
		}
		if (!style) {
			style = document.createElement('style')
			style.id = id
			document.head.appendChild(style)
		}
		style.textContent = packages.css
	}, [packages.css])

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
		updateSettings({
			appearance: appearance === 'system' ? 'dark' : appearance === 'dark' ? 'light' : 'system'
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

	const commands: Command[] = [
		{ id: 'palette:toggle', title: 'Command palette', category: 'Palette', run: () => setPalette((open) => (open ? null : 'commands')) },
			{ id: 'palette:commands', title: 'Show all commands', category: 'Palette', run: () => setPalette('commands') },
			{ id: 'palette:notebooks', title: 'Go to notebook…', category: 'Palette', when: (c) => c.vaultOpen, run: () => setPalette('notebooks') },
			{ id: 'palette:tags', title: 'Go to tag…', category: 'Palette', when: (c) => c.vaultOpen, run: () => setPalette('tags') },
			{ id: 'palette:notes', title: 'Go to note…', category: 'Palette', when: (c) => c.noteCount > 0, run: () => setPalette('notes') },
			{ id: 'palette:templates', title: 'New note from template…', category: 'Palette', when: (c) => c.vaultOpen, run: () => { setTemplateForCurrentNote(false); setPalette('templates') } },
			{ id: 'palette:keybindings', title: 'Keybinding reference', category: 'Palette', run: () => setPalette('bindings') },
			{ id: 'note:new', title: 'New note', category: 'Note', when: (c) => c.vaultOpen, run: () => { void createNote('Untitled') } },
			{ id: 'note:new-in-window', title: 'New note in separate window', category: 'Window', when: (c) => c.vaultOpen, run: () => openInWindow(undefined, true) },
			{ id: 'note:open-in-window', title: 'Open note in separate window', category: 'Window', when: (c) => c.hasNote, run: () => { if (selectedNote) openInWindow(selectedNote.path) } },
			{ id: 'note:close', title: 'Close note', category: 'Note', when: (c) => c.hasNote, run: closeNote },
			{ id: 'navigation:back', title: 'Navigate back', category: 'Navigate', run: () => navigateHistory(-1) },
			{ id: 'navigation:forward', title: 'Navigate forward', category: 'Navigate', run: () => navigateHistory(1) },
			{ id: 'window:new-window', title: 'New window', category: 'Window', run: () => {
				void window.voidnotes.windows.open({ viewMode }).catch((err) => fail(String(err)))
			} },
			{ id: 'note:toggle-pin', title: selectedNote?.pinned ? 'Unpin note' : 'Pin note', category: 'Note', when: (c) => c.hasNote && !readOnly, run: () => { if (selectedNote) void togglePinned([selectedNote.path], !selectedNote.pinned) } },
			{ id: 'note:trash', title: 'Move note to trash', category: 'Note', when: (c) => c.hasNote && !readOnly, run: () => { void trashNotes(selectedRows.size > 0 ? [...selectedRows] : [selectedNote?.path ?? '']) } },
			{ id: 'note:restore', title: 'Restore note from trash', category: 'Note', when: (c) => c.hasNote && readOnly && context.kind === 'trash', run: () => { if (selectedNote) void runOnPaths((path) => window.voidnotes.notes.restore(path), [selectedNote.path]) } },
			{ id: 'note:duplicate', title: 'Duplicate note', category: 'Note', when: (c) => c.hasNote && !readOnly, run: () => { void duplicateSelected() } },
			{ id: 'note:rename', title: 'Rename note', category: 'Note', when: (c) => c.hasNote && !readOnly, run: () => { setRenameDraft(selectedNote?.title ?? ''); setRenaming(true) } },
			{ id: 'note:to-plan', title: 'Convert note to plankeeper plan…', category: 'Note', when: (c) => c.hasNote && !readOnly, run: () => { void convertToPlan() } },
			...NOTE_STATUSES.map((status) => ({
				id: `note:status-${status}`,
				title: `Set status: ${status}`,
				category: 'Note',
				when: (c: CommandContext) => c.canEdit,
				run: () => { if (selectedNote) void window.voidnotes.notes.update(selectedNote.path, { status }).then(() => refresh()) }
			})),
			{ id: 'notes:search', title: 'Search all notes', category: 'Notes', when: (c) => c.vaultOpen, run: () => setPalette('search') },
			{ id: 'notes:select-next', title: 'Select next note', category: 'Notes', when: (c) => c.hasNote, run: () => moveSelection(1) },
			{ id: 'notes:select-prev', title: 'Select previous note', category: 'Notes', when: (c) => c.hasNote, run: () => moveSelection(-1) },
			{ id: 'editor:focus', title: 'Focus editor', category: 'Editor', when: (c) => c.canEdit, run: () => document.querySelector<HTMLElement>('.cm-content')?.focus() },
			{ id: 'editor:find', title: 'Find in note', category: 'Editor', when: (c) => c.canEdit, run: () => editorApi.current?.focusFind() },
			{ id: 'markdown:toc', title: 'Insert table of contents', category: 'Markdown', when: (c) => c.canEdit, run: () => {
				const selection = editorApi.current?.selection()
				if (!selection) return
				const toc = tableOfContents(selection.doc)
				if (!toc) return
				editorApi.current?.replaceRange(selection.from, selection.to, `${toc}\n`)
			} },
			{ id: 'view:show-editor', title: 'View: editor only', category: 'View', when: (c) => c.hasNote, run: () => updateSettings({ viewMode: 'edit' }) },
			{ id: 'view:show-side-by-side', title: 'View: side by side', category: 'View', when: (c) => c.hasNote, run: () => updateSettings({ viewMode: 'split' }) },
			{ id: 'view:show-preview', title: 'View: preview only', category: 'View', when: (c) => c.hasNote, run: () => updateSettings({ viewMode: 'preview' }) },
			{ id: 'view:toggle-preview', title: 'Toggle preview', category: 'View', when: (c) => c.hasNote, run: () => updateSettings({ viewMode: viewMode === 'edit' ? 'split' : 'edit' }) },
			{ id: 'view:distraction-free', title: 'Toggle distraction-free', category: 'View', run: () => setDistractionFree((on) => !on) },
			{ id: 'view:toggle-instructions', title: 'Show/hide agent instructions', category: 'View', run: () => setShowInstructions((on) => !on) },
			{ id: 'notebook:all', title: 'Show all notes', category: 'Notebook', when: (c) => c.vaultOpen, run: () => chooseContext({ kind: 'all' }) },
			{ id: 'notebook:go-to', title: 'Go to notebook…', category: 'Notebook', when: (c) => c.vaultOpen, run: () => setPalette('notebooks') },
			{ id: 'tag:go-to', title: 'Go to tag…', category: 'Tag', when: (c) => c.vaultOpen, run: () => setPalette('tags') },
			{ id: 'trash:empty', title: 'Empty trash', category: 'Trash', when: (c) => c.vaultOpen, run: confirmEmptyTrash },
			{ id: 'app:choose-vault', title: 'Choose vault folder', category: 'App', run: () => { void chooseVault() } },
			{ id: 'app:cycle-theme', title: 'Cycle appearance', category: 'App', run: cycleAppearance },
			{ id: 'app:preferences', title: 'Preferences', category: 'App', run: () => setPreferencesOpen(true) },
			{ id: 'export:markdown', title: 'Export note as Markdown…', category: 'Export', when: (c) => c.hasNote, run: () => {
				if (selectedNote) void window.voidnotes.exporter.note(selectedNote.path, 'md').catch((err) => fail(String(err)))
			} },
			{ id: 'export:html', title: 'Export note as HTML…', category: 'Export', when: (c) => c.hasNote, run: () => {
				if (selectedNote) void window.voidnotes.exporter.note(selectedNote.path, 'html').catch((err) => fail(String(err)))
			} },
			{ id: 'export:pdf', title: 'Export note as PDF…', category: 'Export', when: (c) => c.hasNote, run: () => {
				if (selectedNote) void window.voidnotes.exporter.note(selectedNote.path, 'pdf').catch((err) => fail(String(err)))
			} },
			{ id: 'export:vault', title: 'Export all notes as Markdown…', category: 'Export', when: (c) => c.vaultOpen, run: () => {
				void window.voidnotes.exporter.vault().catch((err) => fail(String(err)))
			} },
			{ id: 'import:notes', title: 'Import markdown folder…', category: 'File', when: (c) => c.vaultOpen, run: () => {
				void window.voidnotes.exporter.import().then(() => refresh()).catch((err) => fail(String(err)))
			} },
			...TABLE_COMMANDS.map(([id, title]): Command => ({
				id,
				title,
				category: 'Table',
				when: (c) => c.canEdit,
				run: () => editorApi.current?.tableCommand(id)
			})),
			{ id: 'image:insert', title: 'Insert image…', category: 'Editor', when: (c) => c.canEdit, run: () => editorApi.current?.insertImage() },
			{ id: 'history:show', title: 'Show revisions', category: 'History', when: (c) => c.vaultOpen && c.hasNote, run: () => setHistoryOpen(true) },
			{ id: 'history:snapshot', title: 'Snapshot vault now', category: 'History', when: (c) => c.vaultOpen, run: () => {
				void window.voidnotes.history.status().then(async (status) => {
					if (!status.repo) {
						setHistoryOpen(true)
						return
					}
					await window.voidnotes.history.snapshot()
				}).catch((err) => fail(String(err)))
			} },
			{ id: 'history:init', title: 'Initialize history', category: 'History', when: (c) => c.vaultOpen, run: () => {
				void window.voidnotes.history.init().then(() => refresh()).catch((err) => fail(String(err)))
			} },
			...packages.commands.map((command): Command => ({
				id: command.id,
				title: command.title,
				category: command.category ?? 'Plugin',
				run: () => { void runCommand(command.run, commandContext) }
			}))
		]

	useEffect(() => { commandsRef.current = commands })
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

	const paletteItems = useMemo<PaletteItem[]>(() => {
		if (palette === null) return []
		const available = listCommands(commandContext)
		if (palette === 'bindings') {
			const rows: PaletteItem[] = []
			for (const [selector, bindings] of Object.entries(effectiveKeymap)) {
				for (const [stroke, id] of Object.entries(bindings)) {
					if (id === 'unset!') continue
					const title = available.find((command) => command.id === id)?.title ?? id
					rows.push({ id: `${selector}:${stroke}:${id}`, label: `${formatKeystroke(stroke)}  ${title}`, detail: selector })
				}
			}
			return rows
		}
		if (palette === 'commands') {
			return available.map((command) => {
				const first = bindingsFor(effectiveKeymap, command.id)[0]
				return { id: command.id, label: command.title, detail: command.category, hint: first ? formatKeystroke(first.stroke) : undefined }
			})
		}
		if (palette === 'notebooks') {
			return [{ id: '', label: 'Vault root', detail: 'Notebook' }, ...notebooks.map((path) => ({ id: path, label: path, detail: 'Notebook' }))]
		}
		if (palette === 'tags') return allTags.map((tag) => ({ id: tag, label: tag, detail: 'Tag' }))
		if (palette === 'templates') {
			return templates.map((note) => ({ id: note.path, label: note.title, detail: note.description ?? 'Template' }))
		}
		if (palette === 'search') {
			return searchResults.map((note) => ({ id: note.path, label: note.title, detail: note.notebook || note.excerpt }))
		}
		return notes.map((note) => ({ id: note.path, label: note.title, detail: note.notebook || 'Vault root' }))
	}, [palette, commandContext, effectiveKeymap, notebooks, allTags, templates, searchResults, notes])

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

	function setTagColor(tag: string, color: string): void {
		const next = { ...tagColors, [tag]: color }
		setTagColors(next)
		void window.voidnotes.vault.writeMeta('tags', next).catch((err) => fail(String(err)))
	}

	function setNotebookIcon(path: string, icon: string): void {
		const next = { ...notebookIcons, [path]: icon }
		setNotebookIcons(next)
		void window.voidnotes.vault.writeMeta('notebooks', next).catch((err) => fail(String(err)))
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

			<section className="viewer-pane">
				{selectedNote ? (
					<>
						<div className="viewer-bar">
							{renaming ? (
								<input
									autoFocus
									value={renameDraft}
									onChange={(event) => setRenameDraft(event.target.value)}
									onBlur={() => void commitRename()}
									onKeyDown={(event) => {
										if (event.key === 'Enter') void commitRename()
										if (event.key === 'Escape') setRenaming(false)
									}}
								/>
							) : (
								<h2 title={selectedNote.path}>{selectedNote.title}</h2>
							)}
							{readOnly && <span className="viewer-tag">In trash / template</span>}
							{selectedNote.template && <span className="viewer-tag">Template</span>}
							<span className="save-state">{saving ? 'Saving…' : 'Saved'}</span>
							<span className="grow" />
							{!readOnly && (
								<>
									<button type="button" onClick={() => { setRenameDraft(selectedNote.title); setRenaming(true) }}>Rename</button>
									<button type="button" onClick={() => void duplicateSelected()}>Duplicate</button>
									<button type="button" onClick={() => togglePinned([selectedNote.path], !selectedNote.pinned)}>{selectedNote.pinned ? 'Unpin' : 'Pin'}</button>
									<button type="button" onClick={() => openInWindow(selectedNote.path)}>Open in window</button>
									<button type="button" onClick={closeNote}>Close</button>
									<button type="button" className="row-trash" onClick={() => void trashNotes([selectedNote.path])}>Trash</button>
								</>
							)}
							{context.kind === 'trash' && (
								<>
									<button type="button" onClick={() => void runOnPaths((p) => window.voidnotes.notes.restore(p), [selectedNote.path])}>Restore</button>
									<button type="button" className="row-trash" onClick={confirmEmptyTrash}>Delete forever</button>
								</>
							)}
						</div>
						<div className={`panes${!showEditor || !showPreview ? ' single' : ''}`}>
							{showEditor && showBlankSlate ? (
								<div className="blank-slate">
									<p>This note is empty.</p>
									<button type="button" onClick={() => { setTemplateForCurrentNote(true); setPalette('templates') }}>Choose a template</button>
									<button type="button" onClick={() => setBlankSlateDismissedFor(selectedNote.path)}>Start writing</button>
								</div>
							) : showEditor && (
								<Editor
									key={`${selectedNote.path}:${editorVersion}`}
									path={selectedNote.path}
									note={selectedNote}
									allTags={allTags}
									notebooks={notebooks}
									prefs={editorPrefs}
									bullet={settings.markdown?.bullet ?? '-'}
									showInstructions={showInstructions}
									onSaved={() => void refresh()}
									onDirtyChange={setSaving}
									onFrontmatter={() => void refresh()}
									onMoveNote={(notebook) => void moveNotes([selectedNote.path], notebook)}
									onError={fail}
									onBodyChange={(body) => {
									setLiveBody(body)
									setBodyLoadedFor(selectedNote.path)
								}}
									apiRef={editorApi}
								/>
							)}
							{showPreview && (
								<Preview
									body={
										readOnly && readOnlyPath !== null && readOnlyBody.path === readOnlyPath
											? readOnlyBody.body
											: showEditor
												? liveBody
												: previewBody.path === selectedNote.path
													? previewBody.body
													: ''
									}
									notePath={selectedNote.path}
									notes={notes}
									showInstructions={showInstructions}
									fontSize={settings.preview?.fontSize ?? 15}
									scrollPastEnd={settings.preview?.scrollPastEnd ?? false}
									onToggleTask={(index) => editorApi.current?.flipTask(index)}
									onOpenNote={openNote}
									onResizeImage={(src, width) => editorApi.current?.setImageWidth(src, width)}
									apiRef={previewApi}
								/>
							)}
						</div>
						{floating && !distractionFree && (
							<div className="floating-view">
								<button type="button" className={viewMode === 'edit' ? 'active' : ''} onClick={() => updateSettings({ viewMode: 'edit' })}>Edit</button>
								<button type="button" className={viewMode === 'split' ? 'active' : ''} onClick={() => updateSettings({ viewMode: 'split' })}>Split</button>
								<button type="button" className={viewMode === 'preview' ? 'active' : ''} onClick={() => updateSettings({ viewMode: 'preview' })}>Preview</button>
							</div>
						)}
					</>
				) : (
					<div className="placeholder">
						<p>Select a note — or create one.</p>
					</div>
				)}
				{error && <p className="error viewer-error">{error}</p>}
			</section>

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
