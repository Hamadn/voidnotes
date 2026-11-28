import type { RefObject } from 'react'
import {
	NOTE_STATUSES,
	type ListContext,
	type NoteMeta,
	type PackageContributions,
	type Settings,
	type ViewMode
} from '../../shared/types'
import { tableOfContents } from '../../shared/markdown'
import type { Command, CommandContext } from './commands'
import type { EditorApi } from './Editor'
import type { PaletteMode } from './Palette'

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

export interface CommandDeps {
	setPalette: (mode: PaletteMode | null | ((open: PaletteMode | null) => PaletteMode | null)) => void
	setTemplateForCurrentNote: (value: boolean) => void
	createNote: (title: string) => void
	openInWindow: (path?: string, newNote?: boolean) => void
	closeNote: () => void
	navigateHistory: (delta: 1 | -1) => void
	viewMode: ViewMode
	fail: (message: string) => void
	selectedNote: NoteMeta | null
	readOnly: boolean
	togglePinned: (paths: string[], pinned: boolean) => Promise<void>
	selectedRows: Set<string>
	trashNotes: (paths: string[]) => Promise<void>
	context: ListContext
	runOnPaths: (action: (path: string) => Promise<unknown>, paths: string[]) => Promise<void>
	duplicateSelected: () => void
	setRenameDraft: (value: string) => void
	setRenaming: (value: boolean) => void
	convertToPlan: () => void
	refresh: () => Promise<void>
	moveSelection: (delta: number) => void
	editorApi: RefObject<EditorApi | null>
	updateSettings: (patch: Partial<Settings>) => void
	setDistractionFree: (value: boolean | ((on: boolean) => boolean)) => void
	setShowInstructions: (value: boolean | ((on: boolean) => boolean)) => void
	chooseContext: (context: ListContext) => void
	confirmEmptyTrash: () => void
	chooseVault: () => void
	cycleAppearance: () => void
	setPreferencesOpen: (value: boolean) => void
	packages: PackageContributions
	commandContext: CommandContext
	setHistoryOpen: (value: boolean) => void
	runCommand: (id: string, context: CommandContext) => Promise<boolean>
}

/** Build the command registry from the current app handlers — kept out of App.tsx. */
export function buildCommands(d: CommandDeps): Command[] {
	const {
		setPalette, setTemplateForCurrentNote, createNote, openInWindow, closeNote,
		navigateHistory, viewMode, fail, selectedNote, readOnly, togglePinned,
		selectedRows, trashNotes, context, runOnPaths, duplicateSelected,
		setRenameDraft, setRenaming, convertToPlan, refresh, moveSelection,
		editorApi, updateSettings, setDistractionFree, setShowInstructions,
		chooseContext, confirmEmptyTrash, chooseVault, cycleAppearance,
		setPreferencesOpen, packages, commandContext, setHistoryOpen, runCommand
	} = d

	return [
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
			run: () => { if (selectedNote) void window.voidnotes.notes.update(selectedNote.path, { status }).then(() => refresh()).catch((err) => fail(String(err))) }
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
}
