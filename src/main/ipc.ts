import { existsSync, statSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, type OpenDialogOptions } from 'electron'
import { VaultStore } from './vault'
import { HistoryStore } from './history'
import { ImageStore, mimeForExtension } from './images'
import { ExportStore, tempHtml } from './export'
import { KeymapStore } from './keymap'
import { splitNote } from './notes'
import { PackageStore } from './packages'
import { ThemeCatalog } from './theme-catalog'
import { LocalServer } from './server'
import { DirectoryCapabilities } from './capabilities'
import { loadSettings, saveSettings } from './settings'
import { asString, MetaKind, MetaValues, NotePath, parseFrontmatterPatch, SettingsPatch } from '../shared/schemas'
import type { Settings, WindowOptions } from '../shared/types'

/**
 * All filesystem access lives here; the renderer only talks to this surface
 * through the preload bridge. Registers once per app run; returns a cleanup
 * that closes the vault watcher.
 */
export function registerIpc(
	getWin: () => BrowserWindow | null,
	settingsFile: string,
	createWindow: (options?: WindowOptions) => BrowserWindow
): () => void {
	let store: VaultStore | null = null
	const keymaps = new KeymapStore(join(dirname(settingsFile), 'keys.json'))
	void keymaps.open()
	const packages = new PackageStore(join(dirname(settingsFile), 'packages'), settingsFile)
	const themeCatalog = new ThemeCatalog(packages)
	const localServer = new LocalServer(() => store)
	const projectDirs = new DirectoryCapabilities()
	const eachWindow = (action: (win: BrowserWindow) => void): void => {
		for (const win of BrowserWindow.getAllWindows()) {
			if (!win.isDestroyed()) action(win)
		}
	}
	const applyServer = (settings: Settings): void => {
		void localServer.apply(settings).then(
			() => eachWindow((win) => win.webContents.send('server:error', '')),
			(err: unknown) => {
				console.error('[server]', err)
				eachWindow((win) => win.webContents.send('server:error', String(err)))
			}
		)
	}
	applyServer(loadSettings(settingsFile))
	const sendKeymap = (): void => {
		const map = keymaps.get()
		eachWindow((win) => win.webContents.send('keymap:changed', map))
	}
	const sendPackages = (): void => {
		eachWindow((win) => win.webContents.send('packages:changed'))
	}
	keymaps.onChange(sendKeymap)

	function openVault(path: string): void {
		store?.close()
		store = new VaultStore(path, () => eachWindow((win) => win.webContents.send('vault:changed')))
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

	async function chooseDirectory(title: string): Promise<string | null> {
		const options: OpenDialogOptions = {
			title,
			properties: ['openDirectory', 'createDirectory']
		}
		const win = getWin()
		const result = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options))
		if (result.canceled || result.filePaths.length === 0) return null
		const path = result.filePaths[0]
		if (!path || !existsSync(path)) return null
		projectDirs.approve(path)
		return path
	}

	ipcMain.handle('settings:get', () => loadSettings(settingsFile))
	ipcMain.handle('settings:path', () => settingsFile)
	ipcMain.handle('settings:update', (_e, raw: unknown) => {
		const patch = SettingsPatch.parse(raw)
		const next = { ...loadSettings(settingsFile), ...patch }
		saveSettings(settingsFile, next)
		applyServer(next)
		sendPackages()
		return next
	})
	ipcMain.handle('settings:reset', () => {
		const next: Settings = { vaultPath: loadSettings(settingsFile).vaultPath }
		saveSettings(settingsFile, next)
		applyServer(next)
		sendPackages()
		return next
	})
	ipcMain.handle('windows:open', (_e, options: WindowOptions) => {
		createWindow(options)
		return true
	})
	ipcMain.handle('app:choose-directory', (_e, title: string) => chooseDirectory(asString(title)))
	ipcMain.handle('app:open-config', () => shell.openPath(dirname(settingsFile)))

	ipcMain.handle('vault:get', () => {
		const path = savedVault()
		if (path && store?.path !== path) openVault(path)
		return store?.path ?? null
	})

	ipcMain.handle('vault:choose', async () => {
		const path = await chooseDirectory('Choose your notes folder')
		if (!path) return null
		saveSettings(settingsFile, { ...loadSettings(settingsFile), vaultPath: path })
		openVault(path)
		return path
	})

	ipcMain.handle('keymap:get', () => keymaps.get())
	ipcMain.handle('keymap:path', () => keymaps.path)
	ipcMain.handle('keymap:reset', () => keymaps.reset())

	ipcMain.handle('packages:path', () => packages.path)
	ipcMain.handle('packages:list', () => packages.list())
	ipcMain.handle('packages:load', () => packages.load())
	ipcMain.handle('packages:install', async () => {
		const source = await chooseDirectory('Choose a package folder')
		if (!source) return null
		const info = await packages.install(source)
		sendPackages()
		return info
	})
	ipcMain.handle('packages:uninstall', async (_e, id: string) => {
		await packages.uninstall(asString(id))
		sendPackages()
		return true
	})

	ipcMain.handle('themes:list', () => themeCatalog.list())
	ipcMain.handle('themes:import', async (_e, id: string) => {
		const info = await themeCatalog.import(asString(id))
		sendPackages()
		return info
	})

	ipcMain.handle('notes:list', () => store?.list() ?? [])
	ipcMain.handle('notes:listTrash', () => store?.listTrash() ?? [])
	ipcMain.handle('notes:listTemplates', () => store?.listTemplates() ?? [])
	ipcMain.handle('vault:meta', (_e, kind: string) =>
		store?.readMeta(kind === 'tags' ? 'tags' : 'notebooks') ?? {}
	)
	ipcMain.handle('vault:meta:write', (_e, kind: unknown, values: unknown) =>
		store?.writeMeta(MetaKind.parse(kind), MetaValues.parse(values))
	)
	ipcMain.handle('notes:search', (_e, query: string) => store?.search(asString(query)) ?? [])
	ipcMain.handle('notes:read', (_e, relPath: string) => {
		if (!store) throw new Error('no vault open')
		return store.read(relPath).then((raw) => splitNote(raw))
	})
	ipcMain.handle('notes:write', (_e, relPath: string, body: string) => {
		if (!store) throw new Error('no vault open')
		return store.write(asString(relPath), String(body))
	})
	ipcMain.handle('notes:create', (_e, notebook: string, title: string) => {
		if (!store) throw new Error('no vault open')
		return store.create(asString(notebook), asString(title))
	})
	ipcMain.handle('notes:fromTemplate', (_e, templatePath: string, notebook: string, title: string) => {
		if (!store) throw new Error('no vault open')
		return store.createFromTemplate(asString(templatePath), asString(notebook), asString(title))
	})
	ipcMain.handle('notes:applyTemplate', (_e, relPath: string, templatePath: string) => {
		if (!store) throw new Error('no vault open')
		return store.applyTemplate(asString(relPath), asString(templatePath))
	})
	ipcMain.handle('notes:plan', (_e, projectDir: string, notePath: string) => {
		if (!store) throw new Error('no vault open')
		const dir = asString(projectDir)
		if (!projectDirs.has(dir)) {
			throw new Error('choose the project folder in a file dialog first')
		}
		return store.createPlan(dir, asString(notePath))
	})
	ipcMain.handle('notes:trash', (_e, relPath: string) => {
		if (!store) throw new Error('no vault open')
		return store.trash(asString(relPath))
	})
	ipcMain.handle('notes:restore', (_e, relPath: string) => {
		if (!store) throw new Error('no vault open')
		return store.restore(asString(relPath))
	})
	ipcMain.handle('notes:emptyTrash', () => store?.emptyTrash() ?? 0)
	ipcMain.handle('notes:update', (_e, relPath: unknown, raw: unknown) => {
		if (!store) throw new Error('no vault open')
		const path = NotePath.parse(relPath)
		const patch = parseFrontmatterPatch(raw)
		return store.updateFrontmatter(path, patch)
	})
	ipcMain.handle('notes:rename', (_e, relPath: string, title: string) => {
		if (!store) throw new Error('no vault open')
		return store.rename(asString(relPath), asString(title))
	})
	ipcMain.handle('notes:duplicate', (_e, relPath: string) => {
		if (!store) throw new Error('no vault open')
		return store.duplicate(asString(relPath))
	})
	ipcMain.handle('notes:move', (_e, relPath: string, notebook: string) => {
		if (!store) throw new Error('no vault open')
		return store.move(asString(relPath), asString(notebook))
	})
	ipcMain.handle('notes:setPinned', (_e, relPath: string, pinned: boolean) => {
		if (!store) throw new Error('no vault open')
		return store.setPinned(asString(relPath), Boolean(pinned))
	})

	function history(): HistoryStore {
		if (!store) throw new Error('no vault open')
		const active = store
		return new HistoryStore(active.path, (path, raw) => active.writeRaw(path, raw).then(() => {}))
	}

	function exporter(): ExportStore {
		if (!store) throw new Error('no vault open')
		return new ExportStore(store.path)
	}

	ipcMain.handle('export:note', async (_e, relPath: string, format: string) => {
		const path = asString(relPath)
		const kind = ['md', 'html', 'pdf'].includes(format) ? format : 'md'
		const name = await exporter().saveName(path, kind)
		const filters = kind === 'pdf'
			? [{ name: 'PDF', extensions: ['pdf'] }]
			: kind === 'html'
				? [{ name: 'HTML', extensions: ['html'] }]
				: [{ name: 'Markdown', extensions: ['md', 'markdown'] }]
		const options = { title: `Export ${kind.toUpperCase()}`, defaultPath: name, filters }
		const win = getWin()
		const result = await (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options))
		if (result.canceled || !result.filePath) return null
		if (kind === 'md') {
			await mkdir(dirname(result.filePath), { recursive: true })
			await writeFile(result.filePath, await exporter().markdown(path), 'utf8')
		} else if (kind === 'html') {
			await exporter().write(result.filePath, await exporter().html(path))
		} else {
			const html = await exporter().html(path)
			const source = await tempHtml(html)
			const document = new BrowserWindow({
				show: false,
				webPreferences: { offscreen: true, nodeIntegration: false, contextIsolation: true }
			})
			try {
				await document.loadFile(source)
				const pdf = await document.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
				await mkdir(dirname(result.filePath), { recursive: true })
				await writeFile(result.filePath, pdf)
			} finally {
				document.destroy()
				await rm(source, { force: true }).catch(() => {})
			}
		}
		return result.filePath
	})

	async function chooseFolder(title: string): Promise<string | null> {
		const options: OpenDialogOptions = {
			title,
			properties: ['openDirectory', 'createDirectory']
		}
		const win = getWin()
		const result = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options))
		const path = result.canceled ? null : result.filePaths[0] ?? null
		if (path) projectDirs.approve(path)
		return path
	}

	ipcMain.handle('export:vault', async () => {
		const destination = await chooseFolder('Export notes to folder')
		return destination ? exporter().allMarkdown(destination) : 0
	})
	ipcMain.handle('import:notes', async () => {
		const source = await chooseFolder('Import markdown folder')
		return source ? exporter().importFolder(source) : 0
	})

	function images(): ImageStore {
		if (!store) throw new Error('no vault open')
		return new ImageStore(store.path)
	}

	ipcMain.handle('images:save', (_e, notePath: string, bytes: Uint8Array, mime: string) =>
		images().save(asString(notePath), new Uint8Array(bytes), asString(mime))
	)
	ipcMain.handle('images:read', (_e, notePath: string, src: string) =>
		images().read(asString(notePath), asString(src))
	)
	ipcMain.handle('images:choose', async (_e, notePath: string) => {
		const options: OpenDialogOptions = {
			title: 'Insert image',
			properties: ['openFile'],
			filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico'] }]
		}
		const win = getWin()
		const result = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options))
		const file = result.filePaths[0]
		if (result.canceled || !file) return null
		const mime = mimeForExtension(file)
		if (!mime) throw new Error(`unsupported image type: ${file}`)
		return images().save(asString(notePath), await readFile(file), mime)
	})

	ipcMain.handle('history:status', () => history().status())
	ipcMain.handle('history:init', () => history().init())
	ipcMain.handle('history:commits', (_e, relPath: string) => history().commits(asString(relPath)))
	ipcMain.handle('history:dirty', (_e, relPath: string) => history().dirty(asString(relPath)))
	ipcMain.handle('history:diff', (_e, relPath: string, revision: string) =>
		history().diff(asString(relPath), asString(revision))
	)
	ipcMain.handle('history:show', (_e, relPath: string, revision: string) =>
		history().show(asString(relPath), asString(revision))
	)
	ipcMain.handle('history:restore', (_e, relPath: string, revision: string) =>
		history().restore(asString(relPath), asString(revision))
	)
	ipcMain.handle('history:snapshot', (_e, message?: string) =>
		history().snapshot(message === undefined ? undefined : asString(message))
	)

	return () => {
		store?.close()
		keymaps.close()
		void localServer.close()
	}
}
