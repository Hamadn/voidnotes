import { app, BrowserWindow, shell } from 'electron'
import { join } from 'path'
import { registerIpc } from './ipc'

let mainWindow: BrowserWindow | null = null
let shutdown: (() => void) | null = null

function createWindow(): void {
	const win = new BrowserWindow({
		width: 1200,
		height: 800,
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
	shutdown = registerIpc(() => mainWindow, join(app.getPath('userData'), 'settings.json'))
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
