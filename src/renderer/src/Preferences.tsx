import { useEffect, useRef, useState } from 'react'
import { DEFAULT_EDITOR_PREFERENCES, TAG_COLORS, type BackupInfo, type EditorPreferences, type LocalServerSettings, type PackageInfo, type RegistryTheme, type Settings } from '../../shared/types'
import { useDialogFocus } from './useDialogFocus'
const ICONS = ['folder', 'book', 'star', 'code', 'home', 'briefcase']

type Tab = 'appearance' | 'editing' | 'markdown' | 'preview' | 'server' | 'packages' | 'keybindings' | 'files' | 'advanced'

interface PreferencesProps {
	settings: Settings
	settingsPath: string
	keymapPath: string
	tags: string[]
	notebooks: string[]
	tagColors: Record<string, string>
	notebookIcons: Record<string, string>
	serverError: string
	packages: PackageInfo[]
	registryThemes: RegistryTheme[]
	onImportTheme: (id: string) => void
	onInstallPackage: () => void
	onUninstallPackage: (id: string) => void
	onTogglePackage: (id: string, enabled: boolean) => void
	onUpdate: (patch: Partial<Settings>) => void
	onResetSettings: () => void
	onOpenConfigFolder: () => void
	onResetKeymap: () => void
	onTagColor: (tag: string, color: string) => void
	onNotebookIcon: (path: string, icon: string) => void
	onClose: () => void
}

export function Preferences({
	settings,
	settingsPath,
	keymapPath,
	tags,
	notebooks,
	tagColors,
	notebookIcons,
	serverError,
	packages,
	registryThemes,
	onImportTheme,
	onInstallPackage,
	onUninstallPackage,
	onTogglePackage,
	onUpdate,
	onResetSettings,
	onOpenConfigFolder,
	onResetKeymap,
	onTagColor,
	onNotebookIcon,
	onClose
}: PreferencesProps): React.JSX.Element {
	const dialogRef = useRef<HTMLDivElement | null>(null)
	useDialogFocus(dialogRef, onClose, 'button')
	const [tab, setTab] = useState<Tab>('appearance')
	const [backups, setBackups] = useState<BackupInfo[]>([])
	const [backupMsg, setBackupMsg] = useState('')
	const [logFile, setLogFile] = useState('')
	const refreshBackups = (): void => {
		if (typeof window.voidnotes.backups?.list !== 'function') return
		void window.voidnotes.backups.list().then(setBackups).catch((err) => setBackupMsg(String(err)))
	}
	useEffect(() => {
		if (tab !== 'advanced') return
		refreshBackups()
		if (typeof window.voidnotes.app?.diagnostics === 'function') {
			void window.voidnotes.app.diagnostics().then((d) => setLogFile(d.logFile)).catch(() => {})
		}
	}, [tab])
	const createBackup = (): void => {
		setBackupMsg('')
		void window.voidnotes.backups.create()
			.then((info) => { setBackupMsg(`Backup ${info.id} created (${info.files} files).`); refreshBackups() })
			.catch((err) => setBackupMsg(String(err)))
	}
	const restoreBackup = (id: string): void => {
		if (!window.confirm(`Restore backup ${id}? Notes in the backup overwrite current files; other notes are left alone.`)) return
		setBackupMsg('')
		void window.voidnotes.backups.restore(id)
			.then((count) => setBackupMsg(`Restored ${count} files from ${id}.`))
			.catch((err) => setBackupMsg(String(err)))
	}
	const prefs: EditorPreferences = { ...DEFAULT_EDITOR_PREFERENCES, ...settings.editor }
	const setPref = <K extends keyof EditorPreferences>(key: K, value: EditorPreferences[K]): void => {
		onUpdate({ editor: { ...prefs, [key]: value } })
	}
	const server: LocalServerSettings = settings.localServer ?? {}
	// The stored password never reaches this window; the draft replaces it
	// only when non-empty (blank keeps the stored credential).
	const [passwordDraft, setPasswordDraft] = useState('')
	const setServer = (patch: Partial<LocalServerSettings>): void => {
		// Only persisted fields go back; response-only flags stay in main.
		const stored: LocalServerSettings = {}
		if (server.enabled !== undefined) stored.enabled = server.enabled
		if (server.port !== undefined) stored.port = server.port
		if (server.bind !== undefined) stored.bind = server.bind
		if (server.username !== undefined) stored.username = server.username
		if (server.requireEncryption !== undefined) stored.requireEncryption = server.requireEncryption
		onUpdate({ localServer: { ...stored, ...patch } })
	}

	const toggles: Array<[keyof EditorPreferences, string, string]> = [
		['lineNumbers', 'Line numbers', 'Show a gutter with line numbers.'],
		['lineWrapping', 'Line wrapping', 'Wrap long lines instead of scrolling sideways.'],
		['readableLineLength', 'Readable line length', 'Keep prose within a comfortable width.'],
		['scrollPastEnd', 'Scroll past end', 'Leave space below the last line.'],
		['showInvisibles', 'Show invisibles', 'Mark spaces and other invisible characters.'],
		['styleActiveLine', 'Highlight active line', 'Shade the line the caret is on.'],
		['highlightTrailingWhitespace', 'Highlight trailing whitespace', 'Mark spaces at the end of lines.'],
		['spellcheck', 'Spellcheck', 'Ask the browser to check spelling.'],
		['inlineImages', 'Inline images', 'Render images inside the editor when possible.'],
		['toolbarHidden', 'Hide formatting toolbar', 'Remove the buttons above the editor.']
	]

	return (
		<div className="palette-backdrop" onMouseDown={(event) => {
			if (event.target === event.currentTarget) onClose()
		}}>
			<div ref={dialogRef} className="preferences" role="dialog" aria-modal="true" aria-label="Preferences">
				<nav className="preferences-nav">
					<strong>Preferences</strong>
					{([
						['appearance', 'Appearance'],
						['editing', 'Editing'],
						['markdown', 'Markdown'],
						['preview', 'Preview'],
						['server', 'Local Server'],
						['packages', 'Packages'],
						['keybindings', 'Keybindings'],
						['files', 'Tags & notebooks'],
						['advanced', 'Advanced']
					] as Array<[Tab, string]>).map(([id, label]) => (
						<button key={id} type="button" className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
							{label}
						</button>
					))}
				</nav>
				<div className="preferences-body">
					{tab === 'appearance' && (
						<section>
							<h2>Appearance</h2>
							<label>
								Theme
								<select
									value={settings.appearance ?? 'system'}
									onChange={(event) => onUpdate({ appearance: event.target.value as NonNullable<Settings['appearance']> })}
								>
									<option value="system">Follow system</option>
									<option value="dark">Dark</option>
									<option value="light">Light</option>
								</select>
							</label>
							<label>
								Theme package
								<select
									value={settings.theme ?? ''}
									onChange={(event) => onUpdate(event.target.value ? { theme: event.target.value } : ({ theme: undefined } as unknown as Partial<Settings>))}
								>
									<option value="">Built-in palette</option>
									{packages.filter((pkg) => pkg.kind === 'theme' && pkg.enabled && !pkg.error).map((pkg) => (
										<option key={pkg.id} value={pkg.id}>{pkg.name}</option>
									))}
								</select>
							</label>
							<label>
								Editor font size
								<input type="number" min={10} max={30} value={prefs.fontSize} onChange={(event) => setPref('fontSize', Number(event.target.value))} />
							</label>
							<label>
								Preview font size
								<input type="number" min={10} max={30} value={settings.preview?.fontSize ?? 15} onChange={(event) => onUpdate({ preview: { ...settings.preview, fontSize: Number(event.target.value) } })} />
							</label>
						</section>
					)}
					{tab === 'editing' && (
						<section>
							<h2>Editing</h2>
							{toggles.map(([key, label, hint]) => (
								<div key={key} className="pref-field">
									<label className="check">
										<input type="checkbox" checked={prefs[key] as boolean} onChange={(event) => setPref(key, event.target.checked as never)} />
										{label}
									</label>
									<small>{hint}</small>
								</div>
							))}
							<label>Tab size <input type="number" min={1} max={8} value={prefs.tabSize} onChange={(event) => setPref('tabSize', Number(event.target.value))} /></label>
							<label>Indent unit <input type="number" min={0} max={8} value={prefs.indentUnit} onChange={(event) => setPref('indentUnit', Number(event.target.value))} /></label>
							<label>Font family <input value={prefs.fontFamily} placeholder="Editor default" onChange={(event) => setPref('fontFamily', event.target.value)} /></label>
							<label>Font weight <input value={prefs.fontWeight} onChange={(event) => setPref('fontWeight', event.target.value)} /></label>
							<label>Line height <input type="number" step={0.1} min={1} max={3} value={prefs.lineHeight} onChange={(event) => setPref('lineHeight', Number(event.target.value))} /></label>
							<label>Cursor scroll margin <input type="number" min={0} max={300} value={prefs.cursorScrollMargin} onChange={(event) => setPref('cursorScrollMargin', Number(event.target.value))} /></label>
						</section>
					)}
					{tab === 'markdown' && (
						<section>
							<h2>Markdown</h2>
							<label>
								Unordered list bullet
								<select value={settings.markdown?.bullet ?? '-'} onChange={(event) => onUpdate({ markdown: { ...settings.markdown, bullet: event.target.value } })}>
									<option value="-">-</option>
									<option value="*">*</option>
									<option value="+">+</option>
								</select>
							</label>
							<label>
								Line wrapping
								<select
									value={settings.markdown?.wrapping ?? 'wrap'}
									onChange={(event) => onUpdate({ markdown: { ...settings.markdown, wrapping: event.target.value as 'wrap' | 'prose' } })}
								>
									<option value="wrap">Wrap long lines</option>
									<option value="prose">Prose only — code blocks and tables stay on one line</option>
								</select>
							</label>
						</section>
					)}
					{tab === 'preview' && (
						<section>
							<h2>Preview</h2>
							<label>
								Scroll past end
								<input type="checkbox" checked={settings.preview?.scrollPastEnd ?? false} onChange={(event) => onUpdate({ preview: { ...settings.preview, scrollPastEnd: event.target.checked } })} />
							</label>
							<p className="hint">View modes are changed with the floating toggle buttons in the viewer.</p>
						</section>
					)}
					{tab === 'server' && (
						<section>
							<h2>Local Server</h2>
							<label>
								<input type="checkbox" checked={server.enabled ?? false} onChange={(event) => setServer({ enabled: event.target.checked })} />
								Enable the local HTTP server
							</label>
							<label>Port <input type="number" min={1} max={65535} value={server.port ?? 19841} onChange={(event) => setServer({ port: Number(event.target.value) })} /></label>
							<label>Bind address <input value={server.bind ?? '127.0.0.1'} onChange={(event) => setServer({ bind: event.target.value })} /></label>
							<label>Username <input value={server.username ?? ''} onChange={(event) => setServer({ username: event.target.value })} /></label>
							<label>Password <input type="password" value={passwordDraft} placeholder={server.passwordConfigured ? 'Configured — type to replace' : 'Set a password'} onChange={(event) => { setPasswordDraft(event.target.value); if (event.target.value) setServer({ password: event.target.value }) }} /></label>
							<label>
								<input type="checkbox" checked={server.requireEncryption ?? false} disabled={server.encryptionAvailable === false} onChange={(event) => setServer({ requireEncryption: event.target.checked })} />
								Require OS encryption for the stored password{server.encryptionAvailable === false ? ' (unavailable on this system)' : ''}
							</label>
							<p className="hint">Only loopback addresses can be used. The stored password is never shown here; leave the field blank to keep it.</p>
							{serverError && <p className="error" role="alert">{serverError}</p>}
						</section>
					)}
					{tab === 'packages' && (
						<section>
							<h2>Packages</h2>
							<p className="hint">Packages contribute palettes, styles, keys and command aliases. No package code is run.</p>
							<p><button type="button" onClick={onInstallPackage}>Install from folder…</button></p>
							<h3>Theme catalog</h3>
							{registryThemes.length === 0 && <p className="hint">Theme catalog unavailable offline.</p>}
							{registryThemes.map((theme) => {
								const installed = packages.some((pkg) => pkg.id === theme.id && pkg.kind === 'theme')
								return (
									<div key={theme.id} className="pref-field">
										<span>{theme.name} <small>{theme.appearance} · {theme.license ?? 'unlicensed'}</small></span>
										<button type="button" onClick={() => onImportTheme(theme.id)}>
											{installed ? 'Update' : 'Import'}
										</button>
									</div>
								)
							})}
							<h3>Installed packages</h3>
							{packages.length === 0 && <p>No packages installed.</p>}
							{packages.map((pkg) => (
								<div key={pkg.id} className="pref-field">
									<label className="check">
										<input type="checkbox" checked={pkg.enabled} onChange={(event) => onTogglePackage(pkg.id, event.target.checked)} />
										{pkg.name} <small>{pkg.kind} · {pkg.version}</small>
									</label>
									{pkg.error && <p className="error">{pkg.error}</p>}
									<p><button type="button" onClick={() => onUninstallPackage(pkg.id)}>Uninstall</button></p>
								</div>
							))}
						</section>
					)}
					{tab === 'keybindings' && (
						<section>
							<h2>Keybindings</h2>
							<p>The searchable keystroke reference is in the command palette (Ctrl+Shift+K).</p>
							<code>{keymapPath}</code>
							<p><button type="button" onClick={onResetKeymap}>Reset keybindings to defaults</button></p>
						</section>
					)}
					{tab === 'files' && (
						<section>
							<h2>Tags &amp; notebooks</h2>
							<p className="hint">Stored as plain JSON inside your vault.</p>
							<h3>Tag colors</h3>
							{tags.map((tag) => (
								<label key={tag}>
									#{tag}
									<select value={tagColors[tag] ?? 'default'} onChange={(event) => onTagColor(tag, event.target.value)}>
										{TAG_COLORS.map((color) => <option key={color} value={color}>{color}</option>)}
									</select>
								</label>
							))}
							<h3>Notebook icons</h3>
							{notebooks.map((path) => (
								<label key={path}>
									{path}
									<select value={notebookIcons[path] ?? 'folder'} onChange={(event) => onNotebookIcon(path, event.target.value)}>
										{ICONS.map((icon) => <option key={icon} value={icon}>{icon}</option>)}
									</select>
								</label>
							))}
						</section>
					)}
					{tab === 'advanced' && (
						<section>
							<h2>Advanced</h2>
							<p>Vault: <code>{settings.vaultPath ?? 'none'}</code></p>
							<p>Settings file: <code>{settingsPath}</code></p>
							<p><button type="button" onClick={onOpenConfigFolder}>Open config folder</button></p>
							<p><button type="button" onClick={onResetSettings}>Reset preferences to defaults</button></p>
							{logFile && <p>Log file: <code>{logFile}</code> (crash reports stay local; nothing is uploaded automatically)</p>}
							<label>
								<input type="checkbox" checked={settings.errorReporting ?? false} onChange={(event) => onUpdate({ errorReporting: event.target.checked })} />
								Send error reports to Sentry (opt-in, off by default)
							</label>
							<p className="hint">Takes effect after restarting voidnotes. Reports contain errors/crashes only — note contents are never intentionally collected — and are sampled in production builds.</p>
							<h3>Vault backups</h3>
							<p className="hint">Snapshots (notes + vault metadata) are kept privately and rotated to the 10 most recent. Restore overwrites files in the backup; notes not in it are left alone.</p>
							<p><button type="button" onClick={createBackup}>Create backup now</button> <button type="button" onClick={refreshBackups}>Refresh list</button></p>
							{backupMsg && <p role="status">{backupMsg}</p>}
							{backups.length === 0 ? <p className="hint">No backups yet.</p> : (
								<ul>
									{backups.map((backup) => (
										<li key={backup.id}>
											<code>{backup.createdAt || backup.id}</code> ({backup.files} files){' '}
											<button type="button" onClick={() => restoreBackup(backup.id)}>Restore</button>
										</li>
									))}
								</ul>
							)}
						</section>
					)}
				</div>
				<button type="button" className="preferences-close" onClick={onClose}>Close</button>
			</div>
		</div>
	)
}
