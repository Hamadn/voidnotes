import type { PackageInfo, PackagePalette, RegistryTheme } from '../shared/types'
import type { PackageStore } from './packages'

const API = 'https://api.inkdrop.app'
const HEADERS = { 'X-CLIENT-VERSION': '6.0.0' }
const TAG_NAMES = [
	'default', 'red', 'orange', 'yellow', 'olive', 'green', 'teal',
	'blue', 'violet', 'purple', 'pink', 'brown', 'grey', 'black'
]

/** voidnotes color field → published CSS custom property. */
const COLOR_MAP: Record<string, string> = {
	textPrimary: '--input-color',
	textSecondary: '--muted-text-color',
	textFaint: '--editor-placeholder-color',
	accent: '--primary-color',
	accentHover: '--primary-color-hover',
	accentSubtle: '--highlight-background',
	error: '--error-color',
	backgroundPrimary: '--page-background',
	backgroundSecondary: '--sidebar-background',
	backgroundTertiary: '--editor-panel-background-color',
	backgroundHover: '--button-hover-background-color',
	backgroundSelected: '--note-list-view-item-selected-background',
	backgroundElevated: '--editor-tooltip-background-color',
	border: '--popup-border-color',
	borderStrong: '--strong-border-color',
	focusRing: '--focused-outline-color',
	buttonBackground: '--button-background',
	buttonHover: '--button-hover-background-color',
	buttonBorder: '--popup-border-color',
	inputBackground: '--input-background',
	inputBorder: '--popup-border-color',
	shadow: '--editor-tooltip-box-shadow',
	codeBackground: '--md-codeblock-background-color',
	codeHeader: '--editor-panel-background-color',
	statusNone: '--tag-grey-text-color',
	statusActive: '--info-color',
	statusOnHold: '--warning-color',
	statusCompleted: '--success-color',
	statusDropped: '--tag-black-text-color',
	alertNote: '--info-color',
	alertTip: '--success-color',
	alertImportant: '--tag-purple-text-color',
	alertWarning: '--warning-color',
	alertCaution: '--error-color'
}

const SYNTAX_MAP: Record<string, string> = {
	heading: '--syntax-heading-color',
	quote: '--syntax-quote-color',
	code: '--syntax-monospace-color',
	link: '--syntax-link-color',
	url: '--syntax-url-color',
	meta: '--syntax-meta-color'
}

/** Some published values carry a trailing ` none` after the color. */
function cleanValue(value: string | undefined): string | undefined {
	if (!value) return undefined
	return value.replace(/\s+none\s*$/, '').trim() || undefined
}

function pick(source: Record<string, unknown>, key: string): string | undefined {
	return cleanValue(typeof source[key] === 'string' ? source[key] as string : undefined)
}

/** Published squircle radii are far larger than voidnotes' UI radius. */
function clampRadius(raw: string | undefined): string | undefined {
	if (!raw) return undefined
	const match = /^([\d.]+)\s*(rem|em|px)$/.exec(raw)
	if (!match) return undefined
	const factor = match[2] === 'px' ? 1 : 16
	const px = Number(match[1]) * factor
	if (!Number.isFinite(px)) return undefined
	return `${Math.min(10, Math.max(4, Math.round(px)))}px`
}

/** Translate published CSS variables into our own partial palette shape. */
export function mapPalette(source: Record<string, unknown>): PackagePalette {
	const colors: Record<string, string> = {}
	for (const [target, key] of Object.entries(COLOR_MAP)) {
		const value = pick(source, key)
		if (value) colors[target] = value
	}
	const syntax: Record<string, string> = {}
	for (const [target, key] of Object.entries(SYNTAX_MAP)) {
		const value = pick(source, key)
		if (value) syntax[target] = value
	}
	const tags = TAG_NAMES
		.map((name) => pick(source, `--tag-${name}-text-color`))
		.filter((value): value is string => Boolean(value))
	const palette: PackagePalette = { colors, syntax }
	if (tags.length === TAG_NAMES.length) palette.tags = tags
	const ui = pick(source, '--font-name')
	if (ui) palette.font = { ui }
	const radius = clampRadius(pick(source, '--default-squircle-radius'))
	if (radius) palette.corner = { radius }
	return palette
}

/** Palette URLs are fetched by the main process; pin them to https on the catalog's hosts. */
function paletteUrl(raw: string): string {
	let url: URL
	try {
		url = new URL(raw)
	} catch {
		throw new Error('palette url is invalid')
	}
	if (url.protocol !== 'https:') throw new Error('palette url must use https')
	const host = url.hostname.toLowerCase()
	if (host !== 'inkdrop.app' && !host.endsWith('.inkdrop.app')) {
		throw new Error('palette url host is not allowed')
	}
	return url.toString()
}

async function getJSON(url: string): Promise<unknown> {
	const response = await fetch(url, { headers: HEADERS })
	if (!response.ok) throw new Error(`theme catalog request failed (HTTP ${response.status})`)
	return response.json()
}

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === 'object' && !Array.isArray(value)
		? value as Record<string, unknown>
		: {}
}

/** Reads the public theme catalog and installs palettes as local packages. */
export class ThemeCatalog {
	constructor(private readonly store: PackageStore) {}

	async list(): Promise<RegistryTheme[]> {
		const themes: RegistryTheme[] = []
		const seen = new Set<string>()
		for (let page = 0; page < 20; page++) {
			const result = await getJSON(`${API}/v2/packages?sort=majority&page=${page}&theme=1`)
			if (!Array.isArray(result) || result.length === 0) break
			for (const item of result) {
				const entry = asRecord(item)
				const meta = asRecord(entry['metadata'])
				const id = typeof entry['name'] === 'string' ? entry['name'] : ''
				if (!id || seen.has(id) || meta['theme'] !== true) continue
				seen.add(id)
				themes.push({
					id,
					name: typeof meta['name'] === 'string' ? meta['name'] : id,
					version: typeof meta['version'] === 'string' ? meta['version'] : '',
					appearance: meta['themeAppearance'] === 'light' ? 'light' : 'dark',
					...(typeof meta['license'] === 'string' ? { license: meta['license'] } : {})
				})
			}
		}
		return themes
	}

	async import(id: string): Promise<PackageInfo> {
		if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) throw new Error('invalid theme id')
		const detail = asRecord(await getJSON(`${API}/v2/packages/${encodeURIComponent(id)}?compat=any`))
		const meta = asRecord(detail['metadata'])
		const paletteRef = asRecord(detail['palette'])
		const url = typeof paletteRef['url'] === 'string' ? paletteRef['url'] : ''
		if (!url) throw new Error(`theme ${id} has no published palette`)
		const palette = asRecord(await getJSON(paletteUrl(url)))
		const appearance = meta['themeAppearance'] === 'light' ? 'light' : 'dark'
		const name = typeof meta['name'] === 'string' ? meta['name'] : id
		const license = typeof meta['license'] === 'string' ? meta['license'] : undefined
		return this.store.addTheme(id, name, appearance, mapPalette(palette), license)
	}
}
