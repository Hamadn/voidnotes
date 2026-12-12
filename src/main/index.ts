import { app, BrowserWindow, Menu, crashReporter, net, protocol, safeStorage, session, shell } from 'electron'
import * as Sentry from '@sentry/electron/main'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { registerIpc } from './ipc'
import { APP_HOST, APP_PROTOCOL, appUrl, isAppUrl } from './app-url'
import { allowsPermission } from './permissions'
import { configureSettingsCodec, loadSettings, saveSettings } from './settings'
import { createLogger } from './logger'
import { setMermaidProvider } from '../shared/mermaid'
import { scrubEventPaths } from '../shared/scrub'
import { nodeMermaid } from './mermaid-node'
import type { Settings, WindowOptions, WindowState } from '../shared/types'

let shutdown: (() => void) | null = null
const settingsFile = join(app.getPath('userData'), 'settings.json')
const logFile = join(app.getPath('userData'), 'logs', 'voidnotes.log')
const logger = createLogger(logFile)

// Error reporting is opt-in (Preferences → Advanced, restart required). A
// DSN reaches it from the SENTRY_DSN env var at launch or baked in at build
// time. It takes over crash handling from Electron's crashReporter; without
// it, minidumps stay local and are never uploaded automatically.
declare const __SENTRY_DSN__: string
declare const __APP_VERSION__: string
declare const __APP_COMMIT__: string
const sentryDsn = process.env['SENTRY_DSN'] ?? __SENTRY_DSN__
const sentryOptIn = loadSettings(settingsFile).errorReporting === true
// Distinct per build (version + commit) so Sentry can do suspect-commit and
// regression detection; scripts/sentry-release.sh creates this exact name.
const sentryRelease = `voidnotes@${__APP_VERSION__ || app.getVersion()}${__APP_COMMIT__ ? `-${__APP_COMMIT__}` : ''}`
const sentryTracesSampleRate = app.isPackaged ? 0.1 : 1.0
const sentryEnabled = sentryOptIn && sentryDsn !== ''
if (sentryOptIn && !sentryDsn) {
	logger.warn('[sentry] error reporting is on but SENTRY_DSN is not set; reporting disabled')
}
if (sentryEnabled) {
	Sentry.init({
		dsn: sentryDsn,
		release: sentryRelease,
		environment: app.isPackaged ? 'production' : 'development',
		tracesSampleRate: sentryTracesSampleRate,
		// Agent/MCP tracing is metadata-only: future AI prompts would contain
		// private note text, so inputs/outputs are never recorded — only
		// model, token counts, tool names, and timings. Conversations still
		// group by gen_ai.conversation.id (set via Sentry.setConversationId).
		dataCollection: {
			userInfo: false,
			genAI: { inputs: false, outputs: false },
			mcp: { inputs: false, outputs: false }
		},
		integrations: [
			Sentry.startupTracingIntegration(),
			Sentry.consoleLoggingIntegration({ levels: ['error', 'warn'] })
		],
		beforeSend(event) {
			delete event.request
			delete event.user
			// Error text from vault/fs code embeds absolute note paths.
			scrubEventPaths(event)
			return event
		}
	})
} else {
	crashReporter.start({ uploadToServer: false })
}
const windows = new Map<number, BrowserWindow>()
const geometryTimers = new Map<number, ReturnType<typeof setTimeout>>()
let mainWindowId: number | null = null
let nextSlot = 1
let quitting = false

// The app has no native menu; skip building one before ready (startup cost).
Menu.setApplicationMenu(null)

// Must be declared before app ready so pages get normal URL semantics.
protocol.registerSchemesAsPrivileged([
	{ scheme: APP_PROTOCOL, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])
const rendererDir = join(__dirname, '../renderer')

/** Serve only files inside the renderer bundle; reject traversal attempts. */
function registerRendererProtocol(): void {
	protocol.handle(APP_PROTOCOL, (request) => {
		const url = new URL(request.url)
		if (url.host !== APP_HOST) return new Response('Forbidden', { status: 403 })
		let pathname: string
		try {
			pathname = decodeURIComponent(url.pathname)
		} catch {
			return new Response('Bad request', { status: 400 })
		}
		const file = resolve(join(rendererDir, pathname.replace(/^\/+/, '')))
		if (file !== rendererDir && !file.startsWith(rendererDir + sep)) {
			return new Response('Forbidden', { status: 403 })
		}
		return net.fetch(pathToFileURL(file).toString())
	})
}

// Main-process exports render Mermaid against a restricted, one-off DOM.
setMermaidProvider(nodeMermaid)

// Keep the local server credential out of the plaintext settings file when
// the OS can provide an encryption key. Tests inject their own codec instead.
if (safeStorage.isEncryptionAvailable()) {
	configureSettingsCodec({
		encrypt: (value) => `enc:${safeStorage.encryptString(value).toString('base64')}`,
		decrypt: (value) => value.startsWith('enc:')
			? safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'))
			: value
	})
} else {
	logger.warn('[settings] OS encryption unavailable; local server password is stored in plaintext')
}

// A forgotten .catch() in a watcher or IPC callback must not take down the app.
process.on('unhandledRejection', (reason) => {
	logger.error('[voidnotes] unhandled rejection', reason)
})
process.on('uncaughtException', (err) => {
	logger.error('[voidnotes] uncaught exception', err)
})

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

/** A window the user closed must not reopen on the next launch. */
function forgetWindow(slot: number): void {
	const settings = loadSettings(settingsFile)
	const existing = { ...(settings.windows ?? {}) }
	if (!existing[String(slot)]) return
	delete existing[String(slot)]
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
	void shell.openExternal(url.toString()).catch((err: unknown) => logger.error('[shell] open failed', err))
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
		...(bounds?.x !== undefined ? { x: bounds.x } : {}),
		...(bounds?.y !== undefined ? { y: bounds.y } : {}),
		minWidth: simple ? 480 : 720,
		minHeight: simple ? 360 : 480,
		title: 'voidnotes',
		backgroundColor: '#1b1e26',
		autoHideMenuBar: true,
		webPreferences: {
			preload: join(__dirname, '../preload/index.cjs'),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			webSecurity: true,
			allowRunningInsecureContent: false,
			experimentalFeatures: false,
			webviewTag: false,
			additionalArguments: [
				`--vn-window-options=${encodeURIComponent(JSON.stringify(payload))}`,
				`--vn-app-version=${app.getVersion()}`,
				...(sentryEnabled ? [`--vn-sentry=1`, `--vn-sentry-rate=${sentryTracesSampleRate}`] : [])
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
		// Quitting is not closing: windows left open on quit come back next launch.
		if (!quitting && !isMain) forgetWindow(slot)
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

	const loadError = (err: unknown): void => logger.error(`[window ${slot}] load failed`, err)
	if (process.env['ELECTRON_RENDERER_URL']) {
		void win.loadURL(process.env['ELECTRON_RENDERER_URL']).catch(loadError)
	} else {
		void win.loadURL(appUrl()).catch(loadError)
	}
	logger.info(`[voidnotes] window ready (slot ${slot}${simple ? ', simple' : ''})`)
	return win
}

function restoreRememberedWindows(): void {
	const settings: Settings = loadSettings(settingsFile)
	for (const [key, state] of Object.entries(settings.windows ?? {})) {
		const slot = Number(key)
		if (!Number.isInteger(slot) || windows.has(slot) || !state) continue
		createWindow({ slot, ...(state.simple !== undefined ? { simple: state.simple } : {}) })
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

/** A second launch focuses the existing window instead of racing the vault. */
function focusOrCreateWindow(): void {
	const existing = BrowserWindow.getFocusedWindow() ?? getMainWindow() ?? BrowserWindow.getAllWindows()[0]
	if (existing && !existing.isDestroyed()) {
		if (existing.isMinimized()) existing.restore()
		existing.focus()
		return
	}
	createWindow()
}

if (!app.requestSingleInstanceLock()) {
	app.quit()
} else {
	app.on('second-instance', () => focusOrCreateWindow())

	void app.whenReady().then(() => {
		registerRendererProtocol()
		// Electron otherwise auto-approves permission requests from any frame.
		session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
			callback(allowsPermission(permission))
		})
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
	}).catch((err: unknown) => logger.error('[voidnotes] startup failed', err))
}

app.on('window-all-closed', () => {
	if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
	quitting = true
})

app.on('will-quit', () => {
	shutdown?.()
})
