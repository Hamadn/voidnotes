/**
 * User-facing strings live in one catalog so they can be reviewed, searched
 * and eventually translated. Keys are stable; values are English for now.
 */
export const MESSAGES = {
	'confirm.cancel': 'Cancel',
	'confirm.deleteForever': 'Delete forever',
	'confirm.moveToTrash': 'Move to trash',
	'confirm.trash.one': 'Move this note to trash?',
	'confirm.trash.many': 'Move {count} notes to trash?',
	'confirm.emptyTrash.one': 'Permanently delete 1 note from trash?',
	'confirm.emptyTrash.many': 'Permanently delete {count} notes from trash?',
	'confirm.uninstall': 'Uninstall package "{id}"?',
	'confirm.uninstall.label': 'Uninstall',
	'confirm.resetPreferences': 'Reset all preferences to defaults?',
	'confirm.resetKeymap': 'Reset all keybindings to defaults?',
	'confirm.reset.label': 'Reset',
	'undo.trash.one': 'Note moved to trash.',
	'undo.trash.many': '{count} notes moved to trash.',
	'undo.rename': 'Note renamed.',
	'undo.move': 'Note moved.',
	'undo.button': 'Undo',
	'undo.dismiss': 'Dismiss',
	'drafts.restore.title': 'Recover unsaved edits?',
	'drafts.restore.message': '{count} note(s) have unsaved edits from a prior session.',
	'drafts.restore.button': 'Restore drafts',
	'drafts.discard': 'Discard drafts',
	'palette.commands': 'Commands',
	'palette.notebooks': 'Go to notebook',
	'palette.tags': 'Go to tag',
	'palette.notes': 'Go to note',
	'palette.templates': 'New from template',
	'palette.search': 'Search all notes',
	'palette.bindings': 'Keybindings',
	'history.loading': 'Loading…',
	'history.noGit': 'git is not installed.',
	'history.empty': 'No revisions for this note.',
	'history.init': 'This vault has no revision history yet.',
	'history.initialize': 'Initialize history',
	'history.snapshot': 'Snapshot now'
} as const

export type MessageKey = keyof typeof MESSAGES
export const UI_LOCALE = 'en'

export function t(key: MessageKey, vars: Record<string, string | number> = {}): string {
	let text: string = MESSAGES[key]
	for (const [name, value] of Object.entries(vars)) {
		text = text.replaceAll(`{${name}}`, String(value))
	}
	return text
}

/** Dates use an explicit locale so tests and users see the same format. */
export function formatDate(iso: string): string {
	const date = new Date(iso)
	return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(UI_LOCALE)
}
