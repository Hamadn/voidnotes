import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { rejectSymlinks } from './fs'
import { sanitizeCss } from '../shared/css'
import { parseKeymap } from '../shared/keymap'
import type { Settings } from '../shared/types'
import type {
	PackageCommand,
	PackageContributions,
	PackageInfo,
	PackageManifest,
	PackagePalette
} from '../shared/types'
import { loadSettings, saveSettings } from './settings'

const MANIFEST = 'manifest.json'

export interface SettingsAccess {
	load: (file: string) => Settings
	save: (file: string, settings: Settings) => void
}

const fileSettings: SettingsAccess = { load: loadSettings, save: saveSettings }

/** Package ids become directory names, so they must stay plain path segments. */
function validId(id: string): boolean {
	return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && id !== '.' && id !== '..'
}

/** Referenced files stay inside the package folder. */
function relativeFile(value: string): string | null {
	if (!value || value.startsWith('/') || value.includes('\\')) return null
	const parts = value.split('/')
	if (parts.some((part) => part === '' || part === '.' || part === '..')) return null
	return parts.join('/')
}

function asObject(value: unknown): Record<string, unknown> {
	return value && typeof value === 'object' && !Array.isArray(value)
		? value as Record<string, unknown>
		: {}
}

function parseManifest(text: string): PackageManifest {
	const raw: unknown = JSON.parse(text)
	const data = asObject(raw)
	const id = typeof data['id'] === 'string' ? data['id'] : ''
	const name = typeof data['name'] === 'string' ? data['name'] : ''
	const version = typeof data['version'] === 'string' ? data['version'] : ''
	const kind = data['kind']
	if (!validId(id)) throw new Error('manifest id must be a simple folder name')
	if (!name) throw new Error('manifest name is required')
	if (!version) throw new Error('manifest version is required')
	if (kind !== 'theme' && kind !== 'plugin') throw new Error('manifest kind must be theme or plugin')
	if (data['appearance'] !== undefined && data['appearance'] !== 'dark' && data['appearance'] !== 'light') {
		throw new Error('manifest appearance must be dark or light')
	}
	const manifest: PackageManifest = { id, name, version, kind }
	if (data['appearance'] !== undefined) manifest.appearance = data['appearance'] as 'dark' | 'light'
	for (const field of ['palette', 'keymap'] as const) {
		const value = data[field]
		if (value !== undefined) {
			if (typeof value !== 'string' || !relativeFile(value)) throw new Error(`invalid ${field} path`)
			manifest[field] = value
		}
	}
	if (data['styles'] !== undefined) {
		if (!Array.isArray(data['styles'])) throw new Error('styles must be an array')
		manifest.styles = data['styles'].map((value) => {
			if (typeof value !== 'string' || !relativeFile(value)) throw new Error('invalid style path')
			return value
		})
	}
	if (data['commands'] !== undefined) {
		if (!Array.isArray(data['commands'])) throw new Error('commands must be an array')
		manifest.commands = data['commands'].map((value): PackageCommand => {
			const command = asObject(value)
			const cid = typeof command['id'] === 'string' ? command['id'] : ''
			const title = typeof command['title'] === 'string' ? command['title'] : ''
			const run = typeof command['run'] === 'string' ? command['run'] : ''
			if (!cid || !title || !run) throw new Error('command needs id, title and run')
			const result: PackageCommand = { id: cid, title, run }
			if (typeof command['category'] === 'string') result.category = command['category']
			return result
		})
	}
	return manifest
}

/** Reads, validates and applies data-only packages from the app data folder. */
export class PackageStore {
	constructor(
		private readonly dir: string,
		private readonly settingsFile: string,
		private readonly settings: SettingsAccess = fileSettings
	) {}

	get path(): string {
		return this.dir
	}

	private enabled(id: string): boolean {
		const disabled = this.settings.load(this.settingsFile).disabledPackages ?? []
		return !disabled.includes(id)
	}

	private manifestDir(id: string): string {
		if (!validId(id)) throw new Error('invalid package id')
		return join(this.dir, id)
	}

	private async readManifest(id: string): Promise<PackageManifest> {
		return parseManifest(await readFile(join(this.manifestDir(id), MANIFEST), 'utf8'))
	}

	/** Validate manifest plus every file it references. */
	private async checkFiles(dir: string, manifest: PackageManifest): Promise<void> {
		const files = [
			...(manifest.palette ? [manifest.palette] : []),
			...(manifest.keymap ? [manifest.keymap] : []),
			...(manifest.styles ?? [])
		]
		for (const file of files) {
			if (!relativeFile(file)) throw new Error(`invalid file path: ${file}`)
			rejectSymlinks(dir, file)
			await readFile(join(dir, file), 'utf8')
		}
	}

	async list(): Promise<PackageInfo[]> {
		let entries
		try {
			entries = await readdir(this.dir, { withFileTypes: true })
		} catch {
			return []
		}
		const result: PackageInfo[] = []
		for (const entry of entries) {
			if (!entry.isDirectory() || !validId(entry.name)) continue
			const info: PackageInfo = {
				id: entry.name,
				name: entry.name,
				version: '',
				kind: 'plugin',
				enabled: this.enabled(entry.name)
			}
			try {
				const manifest = await this.readManifest(entry.name)
				await this.checkFiles(this.manifestDir(entry.name), manifest)
				Object.assign(info, {
					name: manifest.name,
					version: manifest.version,
					kind: manifest.kind,
					appearance: manifest.appearance
				})
				delete info.error
			} catch (err) {
				info.error = String(err instanceof Error ? err.message : err)
			}
			result.push(info)
		}
		return result.sort((a, b) => a.name.localeCompare(b.name))
	}

	/** Concatenate the contributions of every enabled, valid package. */
	async load(): Promise<PackageContributions> {
		const contributions: PackageContributions = { themes: [], css: '', keymap: {}, commands: [] }
		for (const info of await this.list()) {
			if (!info.enabled || info.error) continue
			try {
				await this.contribute(info, contributions)
			} catch (err) {
				// A broken palette or keymap must not disable every other package.
				console.error(`[packages] skipping ${info.id}`, err)
			}
		}
		return contributions
	}

	private async contribute(info: PackageInfo, contributions: PackageContributions): Promise<void> {
		const dir = this.manifestDir(info.id)
		const manifest = await this.readManifest(info.id)
		if (manifest.kind === 'theme') {
			const palette = JSON.parse(await readFile(join(dir, manifest.palette ?? 'palette.json'), 'utf8')) as PackagePalette
			contributions.themes.push({
				id: info.id,
				name: info.name,
				appearance: manifest.appearance ?? 'dark',
				palette
			})
			return
		}
		for (const file of manifest.styles ?? []) {
			contributions.css += `${sanitizeCss(await readFile(join(dir, file), 'utf8'))}\n`
		}
		if (manifest.keymap) {
			const map = parseKeymap(await readFile(join(dir, manifest.keymap), 'utf8'))
			for (const [selector, bindings] of Object.entries(map)) {
				contributions.keymap[selector] = { ...contributions.keymap[selector], ...bindings }
			}
		}
		for (const command of manifest.commands ?? []) {
			contributions.commands.push({
				...command,
				category: command.category ?? 'Plugin'
			})
		}
	}

	async install(source: string): Promise<PackageInfo> {
		const manifest = parseManifest(await readFile(join(source, MANIFEST), 'utf8'))
		await this.checkFiles(source, manifest)
		const target = this.manifestDir(manifest.id)
		await mkdir(this.dir, { recursive: true })
		try {
			await readFile(join(target, MANIFEST), 'utf8')
			throw new Error(`package ${manifest.id} is already installed`)
		} catch (err) {
			if (!(err instanceof Error && 'code' in err && err.code === 'ENOENT')) throw err
		}
		// Copy only the manifest and files it references. A source tree can
		// contain editor scratch files (or symlinks) that must never be installed.
		const referenced = [
			...(manifest.palette ? [manifest.palette] : []),
			...(manifest.keymap ? [manifest.keymap] : []),
			...(manifest.styles ?? [])
		]
		for (const rel of [MANIFEST, ...referenced]) {
			rejectSymlinks(source, rel)
			const data = await readFile(join(source, rel))
			const destination = join(target, rel)
			await mkdir(dirname(destination), { recursive: true })
			await writeFile(destination, data)
		}
		const settings = this.settings.load(this.settingsFile)
		const disabled = (settings.disabledPackages ?? []).filter((id) => id !== manifest.id)
		this.settings.save(this.settingsFile, { ...settings, disabledPackages: disabled })
		return {
			id: manifest.id,
			name: manifest.name,
			version: manifest.version,
			kind: manifest.kind,
			...(manifest.appearance !== undefined ? { appearance: manifest.appearance } : {}),
			enabled: true
		}
	}

	/** Write a catalog theme as a normal, editable theme package. */
	async addTheme(
		id: string,
		name: string,
		appearance: 'dark' | 'light',
		palette: PackagePalette,
		license?: string
	): Promise<PackageInfo> {
		const dir = this.manifestDir(id)
		await mkdir(dir, { recursive: true })
		const manifest: PackageManifest = {
			id,
			name,
			version: '1.0.0',
			kind: 'theme',
			appearance,
			palette: 'palette.json'
		}
		await writeFile(join(dir, MANIFEST), `${JSON.stringify({ ...manifest, source: 'theme-catalog', license }, null, 2)}\n`, 'utf8')
		await writeFile(join(dir, 'palette.json'), `${JSON.stringify(palette, null, 2)}\n`, 'utf8')
		return { id, name, version: manifest.version, kind: 'theme', appearance, enabled: this.enabled(id) }
	}

	async uninstall(id: string): Promise<void> {
		await rm(this.manifestDir(id), { recursive: true, force: true })
		const settings = this.settings.load(this.settingsFile)
		const disabled = (settings.disabledPackages ?? []).filter((item) => item !== id)
		const next = { ...settings, disabledPackages: disabled }
		if (settings.theme === id) delete next.theme
		this.settings.save(this.settingsFile, next)
	}
}
