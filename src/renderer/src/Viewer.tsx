import type { RefObject } from 'react'
import type {
	EditorPreferences, ListContext, NoteMeta, Settings, ViewMode
} from '../../shared/types'
import type { PaletteMode } from './Palette'
import { Editor, type EditorApi } from './Editor'
import { AllNotesIcon } from './icons'
import { Preview, type PreviewApi } from './Preview'

interface BodyState {
	path: string
	body: string
}

export interface ViewerProps {
	selectedNote: NoteMeta | null
	readOnly: boolean
	readOnlyPath: string | null
	readOnlyBody: BodyState
	liveBody: string
	previewBody: BodyState
	saving: boolean
	renaming: boolean
	renameDraft: string
	setRenameDraft: (value: string) => void
	setRenaming: (value: boolean) => void
	commitRename: () => void
	duplicateSelected: () => void
	togglePinned: (paths: string[], pinned: boolean) => Promise<void>
	openInWindow: (path?: string) => void
	closeNote: () => void
	trashNotes: (paths: string[]) => Promise<void>
	restoreNotes: (paths: string[]) => Promise<void>
	context: ListContext
	confirmEmptyTrash: () => void
	showEditor: boolean
	showPreview: boolean
	showBlankSlate: boolean
	setTemplateForCurrentNote: (value: boolean) => void
	setPalette: (mode: PaletteMode | null) => void
	setBlankSlateDismissedFor: (path: string) => void
	editorVersion: number
	allTags: string[]
	notebooks: string[]
	editorPrefs: EditorPreferences
	settings: Settings
	showInstructions: boolean
	refresh: () => Promise<void>
	setSaving: (value: boolean) => void
	dirty: boolean
	setDirty: (value: boolean) => void
	moveNotes: (paths: string[], notebook: string) => Promise<void>
	fail: (message: string) => void
	setLiveBody: (body: string) => void
	setBodyLoadedFor: (path: string) => void
	editorApi: RefObject<EditorApi | null>
	previewApi: RefObject<PreviewApi | null>
	notes: NoteMeta[]
	openNote: (path: string) => void
	distractionFree: boolean
	viewMode: ViewMode
	updateSettings: (patch: Partial<Settings>) => void
	error: string | null
	/** Notes skipped by vault scans because they could not be read. */
	corruptNotes: string[]
	/** Create a fresh note (placeholder action when nothing is selected). */
	onCreateNote: () => void
}

export function Viewer({
	selectedNote, readOnly, readOnlyPath, readOnlyBody, liveBody, previewBody,
	saving, renaming, renameDraft, setRenameDraft, setRenaming, commitRename,
	duplicateSelected, togglePinned, openInWindow, closeNote, trashNotes, restoreNotes, context,
	confirmEmptyTrash, showEditor, showPreview, showBlankSlate,
	setTemplateForCurrentNote, setPalette, setBlankSlateDismissedFor, editorVersion,
	allTags, notebooks, editorPrefs, settings, showInstructions, refresh, setSaving, dirty, setDirty,
	moveNotes, fail, setLiveBody, setBodyLoadedFor, editorApi, previewApi, notes,
	openNote, distractionFree, viewMode, updateSettings, error, corruptNotes, onCreateNote
}: ViewerProps): React.JSX.Element {
	return (
			<section className="viewer-pane" id="viewer">
				{selectedNote ? (
					<>
						<div className="viewer-bar">
							{renaming ? (
								<input
									autoFocus
									aria-label="Rename note"
									value={renameDraft}
									onChange={(event) => setRenameDraft(event.target.value)}
									onBlur={() => void commitRename()}
									onKeyDown={(event) => {
										if (event.key === 'Enter') void commitRename()
										if (event.key === 'Escape') setRenaming(false)
									}}
								/>
							) : (
								// In edit modes the editor chrome already shows the editable
								// title; keep the heading for assistive tech and queries.
								<h2 className={showEditor ? 'sr-only' : undefined} title={selectedNote.path}>{selectedNote.title}</h2>
							)}
							{readOnly && <span className="viewer-tag">In trash / template</span>}
							{selectedNote.template && <span className="viewer-tag">Template</span>}
							<span className={`save-state${saving || dirty ? ' is-dirty' : ''}`} aria-live="polite">{saving ? 'Saving…' : dirty ? 'Unsaved changes' : 'Saved'}</span>
							<span className="grow" />
							{!readOnly && (
								<>
									<button type="button" className="btn-ghost" onClick={() => { setRenameDraft(selectedNote.title); setRenaming(true) }}>Rename</button>
									<button type="button" className="btn-ghost" onClick={() => void duplicateSelected()}>Duplicate</button>
									<button type="button" aria-pressed={selectedNote.pinned} onClick={() => togglePinned([selectedNote.path], !selectedNote.pinned)}>{selectedNote.pinned ? 'Unpin' : 'Pin'}</button>
									<button type="button" className="btn-ghost" onClick={() => openInWindow(selectedNote.path)}>Open in window</button>
									<button type="button" className="btn-ghost" onClick={closeNote}>Close</button>
									<button type="button" className="row-trash" onClick={() => void trashNotes([selectedNote.path])}>Trash</button>
								</>
							)}
							{context.kind === 'trash' && (
								<>
									<button type="button" onClick={() => void restoreNotes([selectedNote.path])}>Restore</button>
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
									onDirtyChange={setDirty}
									onSavingChange={setSaving}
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
						{!distractionFree && (
							<div className="floating-view">
								<button type="button" className={viewMode === 'edit' ? 'active' : ''} onClick={() => updateSettings({ viewMode: 'edit' })}>Edit</button>
								<button type="button" className={viewMode === 'split' ? 'active' : ''} onClick={() => updateSettings({ viewMode: 'split' })}>Split</button>
								<button type="button" className={viewMode === 'preview' ? 'active' : ''} onClick={() => updateSettings({ viewMode: 'preview' })}>Preview</button>
							</div>
						)}
					</>
				) : (
					<div className="placeholder">
						<AllNotesIcon className="placeholder-icon" />
						<p>Select a note to start reading,<br />or create a new one.</p>
						<button type="button" className="btn-primary" onClick={onCreateNote}>New note</button>
					</div>
				)}
				{corruptNotes.length > 0 && (
				<p className="error viewer-error corrupt-notes" role="status">
					{corruptNotes.length === 1 ? '1 note could not be read and is hidden' : `${corruptNotes.length} notes could not be read and are hidden`}:{' '}
					{corruptNotes.slice(0, 5).join(', ')}{corruptNotes.length > 5 ? `, and ${corruptNotes.length - 5} more` : ''}.
					Fix the file and it will reappear.
				</p>
			)}
			{error && <p className="error viewer-error" role="alert">{error}</p>}
			</section>
	)
}
