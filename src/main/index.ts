import { app, BrowserWindow, session, shell } from 'electron'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { registerIpc } from './ipc'
import { loadSettings, saveSettings } from './settings'
import type { Settings, WindowOptions, WindowState } from '../shared/types'

let shutdown: (() => void) | null = null
const settingsFile = join(app.getPath('userData'), 'settings.json')
const windows = new Map<number, BrowserWindow>()
const geometryTimers = new Map<number, ReturnType<typeof setTimeout>>()
let mainWindowId: number | null = null
let nextSlot = 1

function getMainWindow(): BrowserWindow | null {
	if (mainWindowId === null) return null
	const win = BrowserWindow.fromId(mainWindowId)
	return win && !win.isDestroyed() ? win : null
}

function saveMainGeometry(win: BrowserWindow): void {
	if (win.isDestroyed() || win.isMaximized() || win.isMinimized()) return
	saveSettings(settingsFile, { ...loadSettings(settingsFile), window: win.getBounds() })
}

function saveWindowGeometry(win: BrowserWindow, slot: number): void {
	if (win.isDestroyed() || win.isMaximized() || win.isMinimized()) return
	const settings = loadSettings(settingsFile)
	const existing = { ...(settings.windows ?? {}) }
	const previous = existing[String(slot)]
	if (!previous) return
	existing[String(slot)] = { ...previous, bounds: win.getBounds() }
	saveSettings(settingsFile, { ...settings, windows: existing })
}

/** Open http(s)/mailto in the system browser; ignore every other scheme. */
function openExternal(raw: string): void {
	let url: URL
	try {
		url = new URL(raw)
	} catch {
		return
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'mailto:') return
	void shell.openExternal(url.toString())
}

/** True only for the app document: the dev-server origin or the packaged index.html. */
function isAppUrl(raw: string): boolean {
	let url: URL
	try {
		url = new URL(raw)
	} catch {
		return false
	}
	const dev = process.env['ELECTRON_RENDERER_URL']
	if (dev) {
		try {
			return url.origin === new URL(dev).origin
		} catch {
			return false
		}
	}
	return url.href === pathToFileURL(join(__dirname, '../renderer/index.html')).href
}

function createWindow(options: WindowOptions = {}): BrowserWindow {
	const settings = loadSettings(settingsFile)
	const isMain = mainWindowId === null
	const slot = isMain ? 0 : options.slot ?? nextSlot++
	if (!isMain) nextSlot = Math.max(nextSlot, slot + 1)
	const remembered: WindowState | undefined = settings.windows?.[String(slot)]
	const simple = options.simple ?? remembered?.simple ?? false
	const bounds = isMain ? settings.window : remembered?.bounds
	const payload: WindowOptions = { ...options, simple, slot }

	const win = new BrowserWindow({
		width: bounds?.width ?? (simple ? 700 : 1200),
		height: bounds?.height ?? (simple ? 700 : 800),
		x: bounds?.x,
		y: bounds?.y,
		minWidth: simple ? 480 : 720,
		minHeight: simple ? 360 : 480,
		title: 'voidnotes',
		backgroundColor: '#1b1e26',
		autoHideMenuBar: true,
		webPreferences: {
			preload: join(__dirname, '../preload/index.cjs'),
			contextIsolation: true,
			sandbox: true,
			webviewTag: false,
			additionalArguments: [
				`--vn-window-options=${encodeURIComponent(JSON.stringify(payload))}`,
				`--vn-app-version=${app.getVersion()}`
			]
		}
	})

	if (isMain) mainWindowId = win.id
	windows.set(slot, win)

	if (!isMain && !remembered) {
		const next = { ...(settings.windows ?? {}) }
		next[String(slot)] = { bounds: win.getBounds(), simple }
		saveSettings(settingsFile, { ...settings, windows: next })
	}

	const schedule = (): void => {
		const timer = geometryTimers.get(slot)
		if (timer) clearTimeout(timer)
		geometryTimers.set(slot, setTimeout(() => {
			geometryTimers.delete(slot)
			if (isMain) saveMainGeometry(win)
			else saveWindowGeometry(win, slot)
		}, 300))
	}
	win.on('resize', schedule)
	win.on('move', schedule)
	win.on('close', () => {
		const timer = geometryTimers.get(slot)
		if (timer) clearTimeout(timer)
		geometryTimers.delete(slot)
		if (isMain) saveMainGeometry(win)
		else saveWindowGeometry(win, slot)
	})
	win.on('closed', () => {
		windows.delete(slot)
		if (mainWindowId === win.id) mainWindowId = null
	})

	// External links open in the system browser, never in the app
	win.webContents.setWindowOpenHandler(({ url }) => {
		openExternal(url)
		return { action: 'deny' }
	})

	// A note must never be able to navigate the window away from the app.
	win.webContents.on('will-navigate', (event, url) => {
		if (isAppUrl(url)) return
		event.preventDefault()
		openExternal(url)
	})

	if (process.env['ELECTRON_RENDERER_URL']) {
		void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
	} else {
		void win.loadFile(join(__dirname, '../renderer/index.html'))
	}
	console.log(`[voidnotes] window ready (slot ${slot}${simple ? ', simple' : ''})`)
	return win
}

function restoreRememberedWindows(): void {
	const settings: Settings = loadSettings(settingsFile)
	for (const [key, state] of Object.entries(settings.windows ?? {})) {
		const slot = Number(key)
		if (!Number.isInteger(slot) || windows.has(slot) || !state) continue
		createWindow({ slot, simple: state.simple })
	}
}

/** YouTube treats Electron's default user-agent as a bot in some regions. */
function useBrowserAgentForYouTube(): void {
	const agent = session.defaultSession.getUserAgent().replace(/\sElectron\/[\d.]+/, '')
	session.defaultSession.webRequest.onBeforeSendHeaders({
		urls: [
			'*://*.youtube.com/*',
			'*://*.youtube-nocookie.com/*',
			'*://*.ytimg.com/*',
			'*://*.googlevideo.com/*'
		]
	}, (details, callback) => {
		callback({
			requestHeaders: { ...details.requestHeaders, 'User-Agent': agent }
		})
	})
}

app.whenReady().then(() => {
	useBrowserAgentForYouTube()
	shutdown = registerIpc(
		() => BrowserWindow.getFocusedWindow() ?? getMainWindow(),
		settingsFile,
		createWindow
	)
	createWindow()
	restoreRememberedWindows()
	app.on('activate', () => {
		if (BrowserWindow.getAllWindows().length === 0) createWindow()
	})
})

app.on('window-all-closed', () => {
	if (process.platform !== 'darwin') app.quit()
})

app.on('will-quit', () => {
	shutdown?.()
})
