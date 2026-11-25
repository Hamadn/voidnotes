import { contextBridge, ipcRenderer } from 'electron'
import type { NoteContent, NoteMeta } from '../shared/types'

const api = {
	versions: {
		app: '0.1.0',
		electron: process.versions.electron,
		chrome: process.versions.chrome
	},
	vault: {
		/** Currently open vault path, or null if none chosen yet. */
		get: (): Promise<string | null> => ipcRenderer.invoke('vault:get'),
		/** Open a folder picker; persists the choice. Returns the path or null on cancel. */
		choose: (): Promise<string | null> => ipcRenderer.invoke('vault:choose')
	},
	notes: {
		list: (): Promise<NoteMeta[]> => ipcRenderer.invoke('notes:list'),
		listTrash: (): Promise<NoteMeta[]> => ipcRenderer.invoke('notes:listTrash'),
		listTemplates: (): Promise<NoteMeta[]> => ipcRenderer.invoke('notes:listTemplates'),
		read: (relPath: string): Promise<NoteContent> => ipcRenderer.invoke('notes:read', relPath),
		write: (relPath: string, body: string): Promise<NoteMeta> =>
			ipcRenderer.invoke('notes:write', relPath, body),
		create: (notebook: string, title: string): Promise<NoteMeta> =>
			ipcRenderer.invoke('notes:create', notebook, title),
		trash: (relPath: string): Promise<void> => ipcRenderer.invoke('notes:trash', relPath),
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
