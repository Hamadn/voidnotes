import { app, BrowserWindow, shell } from 'electron'
import { join } from 'path'
import { registerIpc } from './ipc'
import { loadSettings, saveSettings } from './settings'

let mainWindow: BrowserWindow | null = null
let shutdown: (() => void) | null = null
let geometryTimer: ReturnType<typeof setTimeout> | null = null
const settingsFile = join(app.getPath('userData'), 'settings.json')

function saveGeometry(win: BrowserWindow): void {
	if (win.isDestroyed() || win.isMaximized() || win.isMinimized()) return
	saveSettings(settingsFile, { ...loadSettings(settingsFile), window: win.getBounds() })
}

function createWindow(): void {
	const saved = loadSettings(settingsFile).window
	const win = new BrowserWindow({
		width: saved?.width ?? 1200,
		height: saved?.height ?? 800,
		x: saved?.x,
		y: saved?.y,
		minWidth: 720,
		minHeight: 480,
		title: 'voidnotes',
		backgroundColor: '#1b1e26',
		autoHideMenuBar: true,
		webPreferences: {
			preload: join(__dirname, '../preload/index.mjs'),
			contextIsolation: true,
			sandbox: false
		}
	})
	mainWindow = win
	win.on('closed', () => {
		if (mainWindow === win) mainWindow = null
	})
	const schedule = (): void => {
		if (geometryTimer) clearTimeout(geometryTimer)
		geometryTimer = setTimeout(() => {
			geometryTimer = null
			saveGeometry(win)
		}, 300)
	}
	win.on('resize', schedule)
	win.on('move', schedule)
	win.on('close', () => saveGeometry(win))

	// External links open in the system browser, never in the app
	win.webContents.setWindowOpenHandler(({ url }) => {
		shell.openExternal(url)
		return { action: 'deny' }
	})

	if (process.env['ELECTRON_RENDERER_URL']) {
		win.loadURL(process.env['ELECTRON_RENDERER_URL'])
	} else {
		win.loadFile(join(__dirname, '../renderer/index.html'))
	}
}

app.whenReady().then(() => {
	shutdown = registerIpc(() => mainWindow, settingsFile)
	createWindow()
	console.log('[voidnotes] window ready')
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
