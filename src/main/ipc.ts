import { existsSync, statSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent, type OpenDialogOptions } from 'electron'
import * as Sentry from '@sentry/electron/main'
import { VaultStore } from './vault'
import { HistoryStore } from './history'
import { ImageStore, mimeForExtension } from './images'
import { ExportStore } from './export'
import { printPdf } from './print'
import { KeymapStore } from './keymap'
import { bodyHashOf, splitNote } from './notes'
import { PackageStore } from './packages'
import { ThemeCatalog } from './theme-catalog'
import { LocalServer } from './server'
import { DraftJournal } from './journal'
import { isAppSender } from './app-url'
import { IPC_INVOKE_CHANNELS, isEventChannel } from '../shared/channels'
import { DirectoryCapabilities } from './capabilities'
import { assertSecretStorage, loadSettings, mergeSettings, redactSettings, saveSettings } from './settings'
import { createBackup, ensureBackupsRoot, listBackups, restoreBackup } from './backups'
import { asString, MetaKind, MetaValues, NotePath, NotebookPath, parseFrontmatterPatch, SettingsPatch, WindowOptionsPatch } from '../shared/schemas'
import type { Settings, WindowOptions } from '../shared/types'

// e2e hook: widen the mount-time read race deterministically (tests/e2e/newnote.mjs).
const READ_DELAY_MS = Number(process.env['VOIDNOTES_TEST_READ_DELAY_MS'] ?? 0)
/**
 * Register a privileged handler only for the app document. A renderer that
 * somehow navigates elsewhere must not be able to call the whole bridge.
 */
const registeredChannels = new Set<string>()
const sentEvents = new Set<string>()

function secureHandle<A extends unknown[]>(
	channel: string,
	listener: (event: IpcMainInvokeEvent, ...args: A) => unknown
): void {
	registeredChannels.add(channel)
	ipcMain.handle(channel, async (event, ...args: unknown[]) => {
		try {
			if (!isAppSender(event.senderFrame)) {
				throw new Error('unauthorized IPC sender')
			}
			const run = listener as (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
			return await run(event, ...args)
		} catch (err) {
			// Single reporting choke point for every IPC handler: the renderer
			// only stringifies errors for display, so capture the real error
			// (with stack) here. Zod boundary validation is expected input
			// rejection, not a bug. No-op when error reporting is off.
			if (!(err instanceof Error) || err.name !== 'ZodError') {
				Sentry.captureException(err, { tags: { ipc_channel: channel } })
			}
			throw err
		}
	})
}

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
	void keymaps.open().catch((err: unknown) => console.error('[keymap] open failed', err))
	const packages = new PackageStore(join(dirname(settingsFile), 'packages'), settingsFile)
	const themeCatalog = new ThemeCatalog(packages)
	const localServer = new LocalServer(() => store, app.getVersion())
	const projectDirs = new DirectoryCapabilities()
	const drafts = new DraftJournal(
		join(dirname(settingsFile), 'drafts'),
		// Before the vault opens (startup draft listing), fall back to the saved vault.
		() => store?.path ?? savedVault() ?? ''
	)
	const eachWindow = (action: (win: BrowserWindow) => void): void => {
		for (const win of BrowserWindow.getAllWindows()) {
			if (!win.isDestroyed()) action(win)
		}
	}
	const send = (channel: string, ...args: unknown[]): void => {
		if (!isEventChannel(channel)) throw new Error(`unknown IPC event: ${channel}`)
		sentEvents.add(channel)
		eachWindow((win) => win.webContents.send(channel, ...args))
	}
	const applyServer = (settings: Settings): void => {
		try {
			assertSecretStorage(settings)
		} catch (err) {
			console.error('[server]', err)
			send('server:error', String(err))
			return
		}
		void localServer.apply(settings).then(
			() => send('server:error', ''),
			(err: unknown) => {
				console.error('[server]', err)
				send('server:error', String(err))
			}
		)
	}
	applyServer(loadSettings(settingsFile))
	const sendKeymap = (): void => {
		const map = keymaps.get()
		send('keymap:changed', map)
	}
	const sendPackages = (): void => {
		send('packages:changed')
	}
	keymaps.onChange(sendKeymap)

	async function openVault(path: string): Promise<void> {
		await store?.close()
		store = new VaultStore(path, () => send('vault:changed'))
		await store.open()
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

	secureHandle('settings:get', () => redactSettings(loadSettings(settingsFile)))
	secureHandle('settings:path', () => settingsFile)
	secureHandle('settings:update', (_e, raw: unknown) => {
		const patch = SettingsPatch.parse(raw)
		// The renderer never holds the stored password: an absent/blank one
		// means "keep the current", and response-only flags are not persisted.
		if (patch.localServer && !patch.localServer.password) delete patch.localServer.password
		const next = mergeSettings(loadSettings(settingsFile), patch as Settings)
		assertSecretStorage(next)
		saveSettings(settingsFile, next)
		applyServer(next)
		sendPackages()
		return redactSettings(next)
	})
	secureHandle('settings:reset', () => {
		const savedVault = loadSettings(settingsFile).vaultPath
		const next: Settings = savedVault !== undefined ? { vaultPath: savedVault } : {}
		saveSettings(settingsFile, next)
		applyServer(next)
		sendPackages()
		return redactSettings(next)
	})
	secureHandle('windows:open', (_e, raw: unknown) => {
		createWindow(WindowOptionsPatch.parse(raw) as WindowOptions)
		return true
	})
	secureHandle('app:choose-directory', (_e, title: string) => chooseDirectory(asString(title)))
	secureHandle('app:open-config', () => shell.openPath(dirname(settingsFile)))

	secureHandle('vault:get', async () => {
		const path = savedVault()
		if (path && store?.path !== path) await openVault(path)
		return store?.path ?? null
	})

	secureHandle('vault:choose', async () => {
		const path = await chooseDirectory('Choose your notes folder')
		if (!path) return null
		saveSettings(settingsFile, { ...loadSettings(settingsFile), vaultPath: path })
		await openVault(path)
		return path
	})

	secureHandle('keymap:get', () => keymaps.get())
	secureHandle('keymap:path', () => keymaps.path)
	secureHandle('keymap:reset', () => keymaps.reset())

	secureHandle('packages:path', () => packages.path)
	secureHandle('packages:list', () => packages.list())
	secureHandle('packages:load', () => packages.load())
	secureHandle('packages:install', async () => {
		const source = await chooseDirectory('Choose a package folder')
		if (!source) return null
		const info = await packages.install(source)
		sendPackages()
		return info
	})
	secureHandle('packages:uninstall', async (_e, id: string) => {
		await packages.uninstall(asString(id))
		sendPackages()
		return true
	})

	secureHandle('themes:list', () => themeCatalog.list())
	secureHandle('themes:import', async (_e, id: string) => {
		const info = await themeCatalog.import(asString(id))
		sendPackages()
		return info
	})

	secureHandle('notes:list', () => store?.list() ?? [])
	secureHandle('notes:listTrash', () => store?.listTrash() ?? [])
	secureHandle('notes:listTemplates', () => store?.listTemplates() ?? [])
	secureHandle('vault:meta', (_e, kind: string) =>
		store?.readMeta(kind === 'tags' ? 'tags' : 'notebooks') ?? {}
	)
	secureHandle('vault:meta:write', (_e, kind: unknown, values: unknown) =>
		store?.writeMeta(MetaKind.parse(kind), MetaValues.parse(values))
	)
	secureHandle('notes:search', (_e, query: string) => store?.search(asString(query)) ?? [])
	secureHandle('notes:corrupt', () => store?.corruptNotes ?? [])
	secureHandle('notes:read', async (_e, relPath: string) => {
		if (!store) throw new Error('no vault open')
		if (READ_DELAY_MS > 0) await new Promise((resolve) => setTimeout(resolve, READ_DELAY_MS))
		const raw = await store.read(NotePath.parse(relPath))
		const content = splitNote(raw)
		return { ...content, bodyHash: bodyHashOf(content.body) }
	})
	secureHandle('notes:write', (_e, relPath: string, body: string, expectedBodyHash?: unknown) => {
		if (!store) throw new Error('no vault open')
		return store.writeIfUnchanged(
			NotePath.parse(relPath),
			String(body),
			typeof expectedBodyHash === 'string' ? expectedBodyHash : undefined
		)
	})
	secureHandle('notes:create', (_e, notebook: string, title: string) => {
		if (!store) throw new Error('no vault open')
		return store.create(NotebookPath.parse(notebook), asString(title))
	})
	secureHandle('notes:fromTemplate', (_e, templatePath: string, notebook: string, title: string) => {
		if (!store) throw new Error('no vault open')
		return store.createFromTemplate(NotePath.parse(templatePath), NotebookPath.parse(notebook), asString(title))
	})
	secureHandle('notes:applyTemplate', (_e, relPath: string, templatePath: string) => {
		if (!store) throw new Error('no vault open')
		return store.applyTemplate(NotePath.parse(relPath), NotePath.parse(templatePath))
	})
	secureHandle('notes:plan', (_e, projectDir: string, notePath: string) => {
		if (!store) throw new Error('no vault open')
		const dir = asString(projectDir)
		if (!projectDirs.has(dir)) {
			throw new Error('choose the project folder in a file dialog first')
		}
		return store.createPlan(dir, NotePath.parse(notePath))
	})
	secureHandle('notes:trash', (_e, relPath: string) => {
		if (!store) throw new Error('no vault open')
		return store.trash(NotePath.parse(relPath))
	})
	secureHandle('notes:restore', (_e, relPath: string) => {
		if (!store) throw new Error('no vault open')
		return store.restore(NotePath.parse(relPath))
	})
	secureHandle('notes:emptyTrash', () => store?.emptyTrash() ?? 0)
	secureHandle('notes:update', (_e, relPath: unknown, raw: unknown) => {
		if (!store) throw new Error('no vault open')
		const path = NotePath.parse(relPath)
		const patch = parseFrontmatterPatch(raw)
		return store.updateFrontmatter(path, patch)
	})
	secureHandle('notes:rename', (_e, relPath: string, title: string) => {
		if (!store) throw new Error('no vault open')
		return store.rename(NotePath.parse(relPath), asString(title))
	})
	secureHandle('notes:duplicate', (_e, relPath: string) => {
		if (!store) throw new Error('no vault open')
		return store.duplicate(NotePath.parse(relPath))
	})
	secureHandle('notes:move', (_e, relPath: string, notebook: string) => {
		if (!store) throw new Error('no vault open')
		return store.move(NotePath.parse(relPath), NotebookPath.parse(notebook))
	})
	secureHandle('notes:setPinned', (_e, relPath: string, pinned: boolean) => {
		if (!store) throw new Error('no vault open')
		return store.setPinned(NotePath.parse(relPath), Boolean(pinned))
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

	secureHandle('export:note', async (_e, relPath: string, format: string) => {
		const path = NotePath.parse(relPath)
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
			await printPdf(await exporter().html(path), result.filePath)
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

	secureHandle('export:vault', async () => {
		const destination = await chooseFolder('Export notes to folder')
		return destination ? exporter().allMarkdown(destination) : 0
	})
	secureHandle('import:notes', async () => {
		const source = await chooseFolder('Import markdown folder')
		return source ? exporter().importFolder(source) : 0
	})

	function images(): ImageStore {
		if (!store) throw new Error('no vault open')
		return new ImageStore(store.path)
	}

	secureHandle('images:save', (_e, notePath: string, bytes: Uint8Array, mime: string) =>
		images().save(NotePath.parse(notePath), new Uint8Array(bytes), asString(mime))
	)
	secureHandle('images:read', (_e, notePath: string, src: string) =>
		images().read(NotePath.parse(notePath), asString(src))
	)
	secureHandle('images:choose', async (_e, notePath: string) => {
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

	secureHandle('history:status', () => history().status())
	secureHandle('history:init', () => history().init())
	secureHandle('history:commits', (_e, relPath: string) => history().commits(asString(relPath)))
	secureHandle('history:dirty', (_e, relPath: string) => history().dirty(asString(relPath)))
	secureHandle('history:diff', (_e, relPath: string, revision: string) =>
		history().diff(asString(relPath), asString(revision))
	)
	secureHandle('history:show', (_e, relPath: string, revision: string) =>
		history().show(asString(relPath), asString(revision))
	)
	secureHandle('history:restore', (_e, relPath: string, revision: string) =>
		history().restore(asString(relPath), asString(revision))
	)
	secureHandle('history:snapshot', (_e, message?: string) =>
		history().snapshot(message === undefined ? undefined : asString(message))
	)

	secureHandle('drafts:save', (_e, relPath: unknown, body: unknown) =>
		drafts.save(NotePath.parse(relPath), asString(body))
	)
	secureHandle('drafts:list', () => drafts.list())
	secureHandle('drafts:read', (_e, relPath: unknown) => drafts.read(NotePath.parse(relPath)))
	secureHandle('drafts:clear', (_e, relPath: unknown) => drafts.clear(NotePath.parse(relPath)))
	const backupsRoot = join(dirname(settingsFile), 'backups')
	void ensureBackupsRoot(backupsRoot).catch((err: unknown) => console.error('[backups] cannot create backups folder', err))
	secureHandle('backups:create', () => {
		if (!store) throw new Error('no vault open')
		return createBackup(store.path, backupsRoot)
	})
	secureHandle('backups:list', () => listBackups(backupsRoot))
	secureHandle('backups:restore', (_e, id: unknown) => {
		if (!store) throw new Error('no vault open')
		return restoreBackup(store.path, backupsRoot, asString(id))
	})
	secureHandle('app:diagnostics', () => ({ logFile: join(dirname(settingsFile), 'logs', 'voidnotes.log') }))

	// Fail fast on drift between the shared contract and what main registered.
	const missing = IPC_INVOKE_CHANNELS.filter((channel) => !registeredChannels.has(channel))
	const extra = [...registeredChannels].filter((channel) =>
		!(IPC_INVOKE_CHANNELS as readonly string[]).includes(channel)
	)
	if (missing.length || extra.length) {
		throw new Error(`IPC channel drift: missing ${JSON.stringify(missing)}, extra ${JSON.stringify(extra)}`)
	}
	if (![...sentEvents].every((channel) => isEventChannel(channel))) {
		throw new Error('IPC event channel drift')
	}

	return () => {
		void store?.close().catch((err: unknown) => console.error('[vault] close failed', err))
		keymaps.close()
		void localServer.close().catch((err: unknown) => console.error('[server] close failed', err))
	}
}
