import { contextBridge, ipcRenderer } from 'electron'
import type { Keymap } from '../shared/keymap'
import type { HistoryStatus, NoteContent, NoteMeta, PackageContributions, PackageInfo, RegistryTheme, Revision, SavedImage, Settings, WindowOptions } from '../shared/types'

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

const api = {
	windows: {
		/** Open a new window, optionally showing a note or creating one. */
		open: (options: WindowOptions = {}): Promise<boolean> =>
			ipcRenderer.invoke('windows:open', options),
		/** Options this window was created with. */
		params: (): WindowOptions => windowParams()
	},
	versions: {
		app: appVersion(),
		electron: process.versions.electron,
		chrome: process.versions.chrome
	},
	settings: {
		get: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
		path: (): Promise<string> => ipcRenderer.invoke('settings:path'),
		update: (patch: Partial<Settings>): Promise<Settings> => ipcRenderer.invoke('settings:update', patch),
		reset: (): Promise<Settings> => ipcRenderer.invoke('settings:reset'),
		chooseDirectory: (title: string): Promise<string | null> =>
			ipcRenderer.invoke('app:choose-directory', title),
		openConfigFolder: (): Promise<string> => ipcRenderer.invoke('app:open-config')
	},
	vault: {
		/** Currently open vault path, or null if none chosen yet. */
		get: (): Promise<string | null> => ipcRenderer.invoke('vault:get'),
		/** Open a folder picker; persists the choice. Returns the path or null on cancel. */
		choose: (): Promise<string | null> => ipcRenderer.invoke('vault:choose'),
		meta: (kind: 'tags' | 'notebooks'): Promise<Record<string, string>> =>
			ipcRenderer.invoke('vault:meta', kind),
		writeMeta: (kind: 'tags' | 'notebooks', values: Record<string, string>): Promise<void> =>
			ipcRenderer.invoke('vault:meta:write', kind, values)
	},
	themes: {
		list: (): Promise<RegistryTheme[]> => ipcRenderer.invoke('themes:list'),
		import: (id: string): Promise<PackageInfo> => ipcRenderer.invoke('themes:import', id)
	},
	packages: {
		list: (): Promise<PackageInfo[]> => ipcRenderer.invoke('packages:list'),
		load: (): Promise<PackageContributions> => ipcRenderer.invoke('packages:load'),
		path: (): Promise<string> => ipcRenderer.invoke('packages:path'),
		install: (): Promise<PackageInfo | null> => ipcRenderer.invoke('packages:install'),
		uninstall: (id: string): Promise<boolean> => ipcRenderer.invoke('packages:uninstall', id),
		onChanged: (callback: () => void): (() => void) => {
			const listener = (): void => callback()
			ipcRenderer.on('packages:changed', listener)
			return () => ipcRenderer.removeListener('packages:changed', listener)
		}
	},
	server: {
		/** Local server start/stop failures, or '' when the last change applied. */
		onError: (callback: (message: string) => void): (() => void) => {
			const listener = (_event: Electron.IpcRendererEvent, message: string): void => callback(message)
			ipcRenderer.on('server:error', listener)
			return () => ipcRenderer.removeListener('server:error', listener)
		}
	},
	keymap: {
		/** Current keymap, loaded from keys.json (defaults written on first run). */
		get: (): Promise<Keymap> => ipcRenderer.invoke('keymap:get'),
		path: (): Promise<string> => ipcRenderer.invoke('keymap:path'),
		reset: (): Promise<Keymap> => ipcRenderer.invoke('keymap:reset'),
		/** Edits to keys.json apply live. Returns unsubscribe. */
		onChanged: (callback: (keymap: Keymap) => void): (() => void) => {
			const listener = (_event: Electron.IpcRendererEvent, keymap: Keymap): void => callback(keymap)
			ipcRenderer.on('keymap:changed', listener)
			return () => ipcRenderer.removeListener('keymap:changed', listener)
		}
	},
	exporter: {
		note: (relPath: string, format: 'md' | 'html' | 'pdf'): Promise<string | null> =>
			ipcRenderer.invoke('export:note', relPath, format),
		vault: (): Promise<number> => ipcRenderer.invoke('export:vault'),
		import: (): Promise<number> => ipcRenderer.invoke('import:notes')
	},
	images: {
		save: (notePath: string, bytes: Uint8Array, mime: string): Promise<SavedImage> =>
			ipcRenderer.invoke('images:save', notePath, bytes, mime),
		choose: (notePath: string): Promise<SavedImage | null> =>
			ipcRenderer.invoke('images:choose', notePath),
		read: (notePath: string, src: string): Promise<{ mime: string; base64: string }> =>
			ipcRenderer.invoke('images:read', notePath, src)
	},
	history: {
		status: (): Promise<HistoryStatus> => ipcRenderer.invoke('history:status'),
		init: (): Promise<HistoryStatus> => ipcRenderer.invoke('history:init'),
		commits: (relPath: string): Promise<Revision[]> => ipcRenderer.invoke('history:commits', relPath),
		dirty: (relPath: string): Promise<boolean> => ipcRenderer.invoke('history:dirty', relPath),
		diff: (relPath: string, revision: string): Promise<string> =>
			ipcRenderer.invoke('history:diff', relPath, revision),
		show: (relPath: string, revision: string): Promise<string | null> =>
			ipcRenderer.invoke('history:show', relPath, revision),
		restore: (relPath: string, revision: string): Promise<void> =>
			ipcRenderer.invoke('history:restore', relPath, revision),
		snapshot: (message?: string): Promise<Revision | null> =>
			ipcRenderer.invoke('history:snapshot', message)
	},
	notes: {
		list: (): Promise<NoteMeta[]> => ipcRenderer.invoke('notes:list'),
		listTrash: (): Promise<NoteMeta[]> => ipcRenderer.invoke('notes:listTrash'),
		listTemplates: (): Promise<NoteMeta[]> => ipcRenderer.invoke('notes:listTemplates'),
		search: (query: string): Promise<NoteMeta[]> => ipcRenderer.invoke('notes:search', query),
		read: (relPath: string): Promise<NoteContent> => ipcRenderer.invoke('notes:read', relPath),
		write: (relPath: string, body: string): Promise<NoteMeta> =>
			ipcRenderer.invoke('notes:write', relPath, body),
		create: (notebook: string, title: string): Promise<NoteMeta> =>
			ipcRenderer.invoke('notes:create', notebook, title),
		createFromTemplate: (templatePath: string, notebook: string, title: string): Promise<NoteMeta> =>
			ipcRenderer.invoke('notes:fromTemplate', templatePath, notebook, title),
		applyTemplate: (relPath: string, templatePath: string): Promise<NoteMeta> =>
			ipcRenderer.invoke('notes:applyTemplate', relPath, templatePath),
		plan: (projectDir: string, notePath: string): Promise<string> =>
			ipcRenderer.invoke('notes:plan', projectDir, notePath),
		update: (relPath: string, patch: Record<string, unknown>): Promise<NoteMeta> =>
			ipcRenderer.invoke('notes:update', relPath, patch),
		rename: (relPath: string, title: string): Promise<NoteMeta> =>
			ipcRenderer.invoke('notes:rename', relPath, title),
		duplicate: (relPath: string): Promise<NoteMeta> =>
			ipcRenderer.invoke('notes:duplicate', relPath),
		trash: (relPath: string): Promise<void> => ipcRenderer.invoke('notes:trash', relPath),
		restore: (relPath: string): Promise<NoteMeta> => ipcRenderer.invoke('notes:restore', relPath),
		emptyTrash: (): Promise<number> => ipcRenderer.invoke('notes:emptyTrash'),
		setPinned: (relPath: string, pinned: boolean): Promise<NoteMeta> =>
			ipcRenderer.invoke('notes:setPinned', relPath, pinned),
		move: (relPath: string, notebook: string): Promise<NoteMeta> =>
			ipcRenderer.invoke('notes:move', relPath, notebook),
		/** Subscribe to vault changes (external edits included). Returns unsubscribe. */
		onChanged: (callback: () => void): (() => void) => {
			const listener = (): void => callback()
			ipcRenderer.on('vault:changed', listener)
			return () => ipcRenderer.removeListener('vault:changed', listener)
		}
	}
}

if (process.contextIsolated) {
	contextBridge.exposeInMainWorld('voidnotes', api)
} else {
	throw new Error('voidnotes requires contextIsolation')
}

export type VoidnotesAPI = typeof api
