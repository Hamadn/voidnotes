import { useRef } from 'react'
import { t } from '../../shared/i18n'
import { recentCommands } from './commands'
import type { DraftInfo, ListContext, NoteMeta, PackageInfo, RegistryTheme, Settings } from '../../shared/types'
import { HistoryPanel } from './HistoryPanel'
import { Palette, type PaletteItem, type PaletteMode } from './Palette'
import { Preferences } from './Preferences'
import { useDialogFocus } from './useDialogFocus'

const PALETTE_TITLES: Record<PaletteMode, string> = {
	commands: t('palette.commands'),
	notebooks: t('palette.notebooks'),
	tags: t('palette.tags'),
	notes: t('palette.notes'),
	templates: t('palette.templates'),
	search: t('palette.search'),
	bindings: t('palette.bindings')
}

export interface DialogsProps {
	palette: PaletteMode | null
	setPalette: (mode: PaletteMode | null) => void
	setTemplateForCurrentNote: (value: boolean) => void
	paletteItems: PaletteItem[]
	onGlobalSearch: (query: string) => Promise<void>
	pick: (item: PaletteItem) => void
	templateTitleFor: string | null
	setTemplateTitleFor: (value: string | null) => void
	templateTitle: string
	setTemplateTitle: (value: string) => void
	context: ListContext
	refresh: () => Promise<void>
	openNote: (path: string) => void
	fail: (message: string) => void
	historyOpen: boolean
	setHistoryOpen: (value: boolean) => void
	selectedNote: NoteMeta | null
	setEditorVersion: (update: (version: number) => number) => void
	preferencesOpen: boolean
	settings: Settings
	paths: { settings: string; keymap: string }
	allTags: string[]
	notebooks: string[]
	tagColors: Record<string, string>
	notebookIcons: Record<string, string>
	serverError: string
	packageList: PackageInfo[]
	registryThemes: RegistryTheme[]
	updateSettings: (patch: Partial<Settings>) => void
	resetSettings: () => Promise<void>
	setTagColor: (tag: string, color: string) => void
	setNotebookIcon: (path: string, icon: string) => void
	setPreferencesOpen: (value: boolean) => void
	pendingDelete: { message: string; action: () => void; label?: string } | null
	setPendingDelete: (value: { message: string; action: () => void; label?: string } | null) => void
	undo: { message: string; action: () => void } | null
	setUndo: (value: { message: string; action: () => void } | null) => void
	drafts: DraftInfo[]
	onRestoreDrafts: () => void
	onDiscardDrafts: () => void
}

export function Dialogs({
	palette, setPalette, setTemplateForCurrentNote, paletteItems, onGlobalSearch, pick,
	templateTitleFor, setTemplateTitleFor, templateTitle, setTemplateTitle, context,
	refresh, openNote, fail, historyOpen, setHistoryOpen, selectedNote, setEditorVersion,
	preferencesOpen, settings, paths, allTags, notebooks, tagColors, notebookIcons,
	serverError, packageList, registryThemes, updateSettings, resetSettings,
	setTagColor, setNotebookIcon, setPreferencesOpen, pendingDelete, setPendingDelete,
	undo, setUndo, drafts, onRestoreDrafts, onDiscardDrafts
}: DialogsProps): React.JSX.Element {
	const templateRef = useRef<HTMLDivElement | null>(null)
	const confirmRef = useRef<HTMLDivElement | null>(null)
	useDialogFocus(templateRef, () => setTemplateTitleFor(null), 'input', !!templateTitleFor)
	useDialogFocus(confirmRef, () => setPendingDelete(null), undefined, !!pendingDelete)
	return (
		<>

			{palette && (
				<Palette
					key={palette}
					title={PALETTE_TITLES[palette]}
					items={paletteItems}
					recentIds={palette === 'commands' ? recentCommands() : []}
					readOnly={palette === 'bindings'}
					skipFilter={palette === 'search'}
					{...(palette === 'search' ? { onQueryChange: (q: string) => void onGlobalSearch(q) } : {})}
					onPick={pick}
					onClose={() => { setPalette(null); setTemplateForCurrentNote(false) }}
				/>
			)}
			{templateTitleFor && (
				<div className="palette-backdrop" onMouseDown={(event) => {
					if (event.target === event.currentTarget) setTemplateTitleFor(null)
				}}>
					<div ref={templateRef} className="template-dialog" role="dialog" aria-modal="true" aria-label="New note from template">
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
						setPreferencesOpen(false)
						setPendingDelete({
							message: t('confirm.uninstall', { id }),
							label: t('confirm.uninstall.label'),
							action: () => { void window.voidnotes.packages.uninstall(id).catch((err) => fail(String(err))) }
						})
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
						setPreferencesOpen(false)
						setPendingDelete({
							message: t('confirm.resetPreferences'),
							label: t('confirm.reset.label'),
							action: () => { void resetSettings() }
						})
					}}
					onResetKeymap={() => {
						setPreferencesOpen(false)
						setPendingDelete({
							message: t('confirm.resetKeymap'),
							label: t('confirm.reset.label'),
							action: () => { void window.voidnotes.keymap.reset().catch((err) => fail(String(err))) }
						})
					}}
					onTagColor={setTagColor}
					onNotebookIcon={setNotebookIcon}
					onClose={() => setPreferencesOpen(false)}
				/>
			)}
			{drafts.length > 0 && (
				<div className="modal-backdrop">
					<div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-label={t('drafts.restore.title')}>
						<h2>{t('drafts.restore.title')}</h2>
						<p>{t('drafts.restore.message', { count: drafts.length })}</p>
						<ul>{drafts.map((draft) => <li key={draft.path}>{draft.path}</li>)}</ul>
						<div className="dialog-actions">
							<button type="button" onClick={onDiscardDrafts}>{t('drafts.discard')}</button>
							<button type="button" autoFocus onClick={onRestoreDrafts}>{t('drafts.restore.button')}</button>
						</div>
					</div>
				</div>
			)}
			{undo && (
				<div className="undo-toast" role="status">
					<span>{undo.message}</span>
					<button type="button" onClick={() => {
						const action = undo.action
						setUndo(null)
						action()
					}}>{t('undo.button')}</button>
					<button type="button" aria-label={t('undo.dismiss')} onClick={() => setUndo(null)}>×</button>
				</div>
			)}
			{pendingDelete && (
				<div className="modal-backdrop" onMouseDown={(event) => {
					// A mousedown on either button bubbles here. Only close when the
					// backdrop itself was pressed, or the confirm button unmounts
					// before its click event can run the pending action.
					if (event.target === event.currentTarget) setPendingDelete(null)
				}}>
					<div
						ref={confirmRef}
						className="confirm-dialog"
						role="alertdialog"
						aria-modal="true"
						aria-label="Confirm deletion"
					>
						<p>{pendingDelete.message}</p>
						<div className="dialog-actions">
							<button type="button" autoFocus onClick={() => setPendingDelete(null)}>{t('confirm.cancel')}</button>
							<button type="button" className="danger" onClick={() => {
								const action = pendingDelete.action
								setPendingDelete(null)
								action()
							}}>{pendingDelete.label ?? t('confirm.deleteForever')}</button>
						</div>
					</div>
				</div>
			)}
		</>
	)
}
