import { existsSync, statSync } from 'node:fs'
import { BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from 'electron'
import { VaultStore } from './vault'
import { splitNote } from './notes'
import { loadSettings, saveSettings } from './settings'

/**
 * All filesystem access lives here; the renderer only talks to this surface
 * through the preload bridge. Registers once per app run; returns a cleanup
 * that closes the vault watcher.
 */
export function registerIpc(getWin: () => BrowserWindow | null, settingsFile: string): () => void {
	let store: VaultStore | null = null

	function openVault(path: string): void {
		store?.close()
		store = new VaultStore(path, () => {
			const win = getWin()
			if (win && !win.isDestroyed()) win.webContents.send('vault:changed')
		})
		store.open()
	}

	function savedVault(): string | null {
		const { vaultPath } = loadSettings(settingsFile)
		if (!vaultPath) return null
		try {
			return statSync(vaultPath).isDirectory() ? vaultPath : null
		} catch {
			return null
		}
	}

	ipcMain.handle('vault:get', () => {
		const path = savedVault()
		if (path && store?.path !== path) openVault(path)
		return store?.path ?? null
	})

	ipcMain.handle('vault:choose', async () => {
		const options: OpenDialogOptions = {
			title: 'Choose your notes folder',
			properties: ['openDirectory', 'createDirectory']
		}
		const win = getWin()
		const result = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options))
		if (result.canceled || result.filePaths.length === 0) return null
		const path = result.filePaths[0]
		if (!path || !existsSync(path)) return null
		saveSettings(settingsFile, { vaultPath: path })
		openVault(path)
		return path
	})

	ipcMain.handle('notes:list', () => store?.list() ?? [])
	ipcMain.handle('notes:listTrash', () => store?.listTrash() ?? [])
	ipcMain.handle('notes:listTemplates', () => store?.listTemplates() ?? [])
	ipcMain.handle('notes:read', (_e, relPath: string) => {
		if (!store) throw new Error('no vault open')
		return store.read(relPath).then((raw) => splitNote(raw))
	})
	ipcMain.handle('notes:write', (_e, relPath: string, body: string) => {
		if (!store) throw new Error('no vault open')
		return store.write(String(relPath), String(body))
	})
	ipcMain.handle('notes:create', (_e, notebook: string, title: string) => {
		if (!store) throw new Error('no vault open')
		return store.create(String(notebook), String(title))
	})
	ipcMain.handle('notes:trash', (_e, relPath: string) => {
		if (!store) throw new Error('no vault open')
		return store.trash(String(relPath))
	})
	ipcMain.handle('notes:setPinned', (_e, relPath: string, pinned: boolean) => {
		if (!store) throw new Error('no vault open')
		return store.setPinned(String(relPath), Boolean(pinned))
	})
	ipcMain.handle('notes:move', (_e, relPath: string, notebook: string) => {
		if (!store) throw new Error('no vault open')
		return store.move(String(relPath), String(notebook))
	})

	return () => store?.close()
}
