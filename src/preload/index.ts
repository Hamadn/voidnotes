import { contextBridge, ipcRenderer } from 'electron'
import { isInvokeChannel, type EventChannel, type InvokeChannel } from '../shared/channels'
import type { Keymap } from '../shared/keymap'
import type { BackupInfo, DraftInfo, HistoryStatus, NoteContent, NoteMeta, NoteWriteResult, PackageContributions, PackageInfo, RegistryTheme, Revision, SavedImage, Settings, WindowOptions } from '../shared/types'

/** Window slots and the app version are passed as CLI arguments so a second window can open a note. */
function argumentValue(name: string): string {
	const argument = process.argv.find((value) => value.startsWith(`--${name}=`))
	return argument ? argument.slice(name.length + 3) : ''
}

function appVersion(): string {
	return argumentValue('vn-app-version') || '0.1.0'
}

function windowParams(): WindowOptions {
	const raw = argumentValue('vn-window-options')
	if (!raw) return {}
	try {
		return JSON.parse(decodeURIComponent(raw)) as WindowOptions
	} catch {
		return {}
	}
}

/** Only channels in the shared contract may cross the bridge. */
function invoke<T>(channel: InvokeChannel, ...args: unknown[]): Promise<T> {
	if (!isInvokeChannel(channel)) throw new Error(`unknown IPC channel: ${channel}`)
	return ipcRenderer.invoke(channel, ...args) as Promise<T>
}

const api = {
	/** Sentry is opt-in in main; the renderer only initializes when told to. */
	sentryEnabled: argumentValue('vn-sentry') === '1',
	sentryTracesSampleRate: Number(argumentValue('vn-sentry-rate') || 0),
	windows: {
		/** Open a new window, optionally showing a note or creating one. */
		open: (options: WindowOptions = {}): Promise<boolean> =>
			invoke('windows:open', options),
		/** Options this window was created with. */
		params: (): WindowOptions => windowParams()
	},
	versions: {
		app: appVersion(),
		electron: process.versions.electron,
		chrome: process.versions.chrome
	},
	settings: {
		get: (): Promise<Settings> => invoke('settings:get'),
		path: (): Promise<string> => invoke('settings:path'),
		update: (patch: Partial<Settings>): Promise<Settings> => invoke('settings:update', patch),
		reset: (): Promise<Settings> => invoke('settings:reset'),
		chooseDirectory: (title: string): Promise<string | null> =>
			invoke('app:choose-directory', title),
		openConfigFolder: (): Promise<string> => invoke('app:open-config')
	},
	vault: {
		/** Currently open vault path, or null if none chosen yet. */
		get: (): Promise<string | null> => invoke('vault:get'),
		/** Open a folder picker; persists the choice. Returns the path or null on cancel. */
		choose: (): Promise<string | null> => invoke('vault:choose'),
		meta: (kind: 'tags' | 'notebooks'): Promise<Record<string, string>> =>
			invoke('vault:meta', kind),
		writeMeta: (kind: 'tags' | 'notebooks', values: Record<string, string>): Promise<void> =>
			invoke('vault:meta:write', kind, values)
	},
	themes: {
		list: (): Promise<RegistryTheme[]> => invoke('themes:list'),
		import: (id: string): Promise<PackageInfo> => invoke('themes:import', id)
	},
	packages: {
		list: (): Promise<PackageInfo[]> => invoke('packages:list'),
		load: (): Promise<PackageContributions> => invoke('packages:load'),
		path: (): Promise<string> => invoke('packages:path'),
		install: (): Promise<PackageInfo | null> => invoke('packages:install'),
		uninstall: (id: string): Promise<boolean> => invoke('packages:uninstall', id),
		onChanged: (callback: () => void): (() => void) => {
			const listener = (): void => callback()
			ipcRenderer.on('packages:changed' satisfies EventChannel, listener)
			return () => ipcRenderer.removeListener('packages:changed' satisfies EventChannel, listener)
		}
	},
	server: {
		/** Local server start/stop failures, or '' when the last change applied. */
		onError: (callback: (message: string) => void): (() => void) => {
			const listener = (_event: Electron.IpcRendererEvent, message: string): void => callback(message)
			ipcRenderer.on('server:error' satisfies EventChannel, listener)
			return () => ipcRenderer.removeListener('server:error' satisfies EventChannel, listener)
		}
	},
	keymap: {
		/** Current keymap, loaded from keys.json (defaults written on first run). */
		get: (): Promise<Keymap> => invoke('keymap:get'),
		path: (): Promise<string> => invoke('keymap:path'),
		reset: (): Promise<Keymap> => invoke('keymap:reset'),
		/** Edits to keys.json apply live. Returns unsubscribe. */
		onChanged: (callback: (keymap: Keymap) => void): (() => void) => {
			const listener = (_event: Electron.IpcRendererEvent, keymap: Keymap): void => callback(keymap)
			ipcRenderer.on('keymap:changed' satisfies EventChannel, listener)
			return () => ipcRenderer.removeListener('keymap:changed' satisfies EventChannel, listener)
		}
	},
	exporter: {
		note: (relPath: string, format: 'md' | 'html' | 'pdf'): Promise<string | null> =>
			invoke('export:note', relPath, format),
		vault: (): Promise<number> => invoke('export:vault'),
		import: (): Promise<number> => invoke('import:notes')
	},
	images: {
		save: (notePath: string, bytes: Uint8Array, mime: string): Promise<SavedImage> =>
			invoke('images:save', notePath, bytes, mime),
		choose: (notePath: string): Promise<SavedImage | null> =>
			invoke('images:choose', notePath),
		read: (notePath: string, src: string): Promise<{ mime: string; base64: string }> =>
			invoke('images:read', notePath, src)
	},
	history: {
		status: (): Promise<HistoryStatus> => invoke('history:status'),
		init: (): Promise<HistoryStatus> => invoke('history:init'),
		commits: (relPath: string): Promise<Revision[]> => invoke('history:commits', relPath),
		dirty: (relPath: string): Promise<boolean> => invoke('history:dirty', relPath),
		diff: (relPath: string, revision: string): Promise<string> =>
			invoke('history:diff', relPath, revision),
		show: (relPath: string, revision: string): Promise<string | null> =>
			invoke('history:show', relPath, revision),
		restore: (relPath: string, revision: string): Promise<void> =>
			invoke('history:restore', relPath, revision),
		snapshot: (message?: string): Promise<Revision | null> =>
			invoke('history:snapshot', message)
	},
	notes: {
		list: (): Promise<NoteMeta[]> => invoke('notes:list'),
		listTrash: (): Promise<NoteMeta[]> => invoke('notes:listTrash'),
		listTemplates: (): Promise<NoteMeta[]> => invoke('notes:listTemplates'),
		search: (query: string): Promise<NoteMeta[]> => invoke('notes:search', query),
		/** Notes skipped by the last scans because they could not be read. */
		corrupt: (): Promise<string[]> => invoke('notes:corrupt'),
		read: (relPath: string): Promise<NoteContent> => invoke('notes:read', relPath),
		write: (relPath: string, body: string, expectedBodyHash?: string): Promise<NoteWriteResult> =>
			invoke('notes:write', relPath, body, expectedBodyHash),
		create: (notebook: string, title: string): Promise<NoteMeta> =>
			invoke('notes:create', notebook, title),
		createFromTemplate: (templatePath: string, notebook: string, title: string): Promise<NoteMeta> =>
			invoke('notes:fromTemplate', templatePath, notebook, title),
		applyTemplate: (relPath: string, templatePath: string): Promise<NoteMeta> =>
			invoke('notes:applyTemplate', relPath, templatePath),
		plan: (projectDir: string, notePath: string): Promise<string> =>
			invoke('notes:plan', projectDir, notePath),
		update: (relPath: string, patch: Record<string, unknown>): Promise<NoteMeta> =>
			invoke('notes:update', relPath, patch),
		rename: (relPath: string, title: string): Promise<NoteMeta> =>
			invoke('notes:rename', relPath, title),
		duplicate: (relPath: string): Promise<NoteMeta> =>
			invoke('notes:duplicate', relPath),
		trash: (relPath: string): Promise<string> => invoke('notes:trash', relPath),
		restore: (relPath: string): Promise<NoteMeta> => invoke('notes:restore', relPath),
		emptyTrash: (): Promise<number> => invoke('notes:emptyTrash'),
		setPinned: (relPath: string, pinned: boolean): Promise<NoteMeta> =>
			invoke('notes:setPinned', relPath, pinned),
		move: (relPath: string, notebook: string): Promise<NoteMeta> =>
			invoke('notes:move', relPath, notebook),
		/** Subscribe to vault changes (external edits included). Returns unsubscribe. */
		onChanged: (callback: () => void): (() => void) => {
			const listener = (): void => callback()
			ipcRenderer.on('vault:changed' satisfies EventChannel, listener)
			return () => ipcRenderer.removeListener('vault:changed' satisfies EventChannel, listener)
		}
	},
	drafts: {
		save: (relPath: string, body: string): Promise<void> => invoke('drafts:save', relPath, body),
		list: (): Promise<DraftInfo[]> => invoke('drafts:list'),
		read: (relPath: string): Promise<string> => invoke('drafts:read', relPath),
		clear: (relPath: string): Promise<void> => invoke('drafts:clear', relPath)
	},
	backups: {
		create: (): Promise<BackupInfo> => invoke('backups:create'),
		list: (): Promise<BackupInfo[]> => invoke('backups:list'),
		restore: (id: string): Promise<number> => invoke('backups:restore', id)
	},
	app: {
		diagnostics: (): Promise<{ logFile: string }> => invoke('app:diagnostics')
	}
}

if (process.contextIsolated) {
	contextBridge.exposeInMainWorld('voidnotes', api)
} else {
	throw new Error('voidnotes requires contextIsolation')
}

export type VoidnotesAPI = typeof api
