/**
 * Theme engine: a palette is plain data — colors, fonts, corner shape —
 * applied as CSS custom properties on the root element. Every color in the
 * app CSS references a --vn-* token; switching palette is one call.
 */
import type { PackagePalette } from '../../shared/types'

export const TAG_COLOR_NAMES = [
	'default',
	'red',
	'orange',
	'yellow',
	'olive',
	'green',
	'teal',
	'blue',
	'violet',
	'purple',
	'pink',
	'brown',
	'grey',
	'black'
] as const

export interface Palette {
	name: string
	appearance: 'dark' | 'light'
	colors: {
		textPrimary: string
		textSecondary: string
		textFaint: string
		accent: string
		accentHover: string
		accentSubtle: string
		error: string
		backgroundPrimary: string
		backgroundSecondary: string
		backgroundTertiary: string
		backgroundHover: string
		backgroundSelected: string
		backgroundElevated: string
		border: string
		borderStrong: string
		focusRing: string
		buttonBackground: string
		buttonHover: string
		buttonBorder: string
		inputBackground: string
		inputBorder: string
		shadow: string
		codeBackground: string
		codeHeader: string
		statusNone: string
		statusActive: string
		statusOnHold: string
		statusCompleted: string
		statusDropped: string
		alertNote: string
		alertTip: string
		alertImportant: string
		alertWarning: string
		alertCaution: string
	}
	/** One color per name in TAG_COLOR_NAMES. */
	tags: readonly string[]
	syntax: {
		heading: string
		quote: string
		code: string
		link: string
		url: string
		meta: string
	}
	font: {
		ui: string
		monospace: string
	}
	corner: {
		radius: string
	}
}

const FONTS = {
	ui: 'system-ui, -apple-system, "Segoe UI", sans-serif',
	monospace: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
}

export const defaultDark: Palette = {
	name: 'default-dark',
	appearance: 'dark',
	colors: {
		textPrimary: '#d7dce5',
		textSecondary: '#8fa1b3',
		textFaint: '#8a93a3',
		accent: '#61afef',
		accentHover: '#8cc7f5',
		accentSubtle: '#24405c',
		error: '#e06c75',
		backgroundPrimary: '#1b1e26',
		backgroundSecondary: '#232735',
		backgroundTertiary: '#2c3140',
		backgroundHover: '#313749',
		backgroundSelected: '#323a4d',
		backgroundElevated: '#2a2f3d',
		border: '#2c3140',
		borderStrong: '#3c4355',
		focusRing: '#61afef',
		buttonBackground: '#2a3040',
		buttonHover: '#353c50',
		buttonBorder: '#3c4355',
		inputBackground: '#1f2330',
		inputBorder: '#3c4355',
		shadow: '0 8px 24px rgb(0 0 0 / 45%)',
		codeBackground: '#1a1d26',
		codeHeader: '#252a38',
		statusNone: '#5c6370',
		statusActive: '#61afef',
		statusOnHold: '#e5c07b',
		statusCompleted: '#98c379',
		statusDropped: '#5c6370',
		alertNote: '#61afef',
		alertTip: '#98c379',
		alertImportant: '#c678dd',
		alertWarning: '#e5c07b',
		alertCaution: '#e06c75'
	},
	tags: [
		'#8fa1b3',
		'#e06c75',
		'#d19a66',
		'#e5c07b',
		'#a3b84b',
		'#98c379',
		'#56b6c2',
		'#61afef',
		'#b18cf5',
		'#c678dd',
		'#e39ca8',
		'#b98a63',
		'#8d96a6',
		'#6b7280'
	],
	syntax: {
		heading: '#e5c07b',
		quote: '#9aa7b6',
		code: '#98c379',
		link: '#61afef',
		url: '#56b6c2',
		meta: '#5c6370'
	},
	font: FONTS,
	corner: { radius: '6px' }
}

export const defaultLight: Palette = {
	name: 'default-light',
	appearance: 'light',
	colors: {
		textPrimary: '#1f2328',
		textSecondary: '#57606a',
		textFaint: '#5e6672',
		accent: '#0969da',
		accentHover: '#0757b8',
		accentSubtle: '#ddf0ff',
		error: '#cf222e',
		backgroundPrimary: '#f6f8fa',
		backgroundSecondary: '#ffffff',
		backgroundTertiary: '#eef1f4',
		backgroundHover: '#e6eaf0',
		backgroundSelected: '#dce8f8',
		backgroundElevated: '#ffffff',
		border: '#d8dee4',
		borderStrong: '#c2cad3',
		focusRing: '#0969da',
		buttonBackground: '#f6f8fa',
		buttonHover: '#eaeef3',
		buttonBorder: '#d8dee4',
		inputBackground: '#ffffff',
		inputBorder: '#c2cad3',
		shadow: '0 8px 24px rgb(31 35 40 / 16%)',
		codeBackground: '#f6f8fa',
		codeHeader: '#eaeef3',
		statusNone: '#8c959f',
		statusActive: '#0969da',
		statusOnHold: '#9a6700',
		statusCompleted: '#1a7f37',
		statusDropped: '#8c959f',
		alertNote: '#0969da',
		alertTip: '#1a7f37',
		alertImportant: '#8250df',
		alertWarning: '#9a6700',
		alertCaution: '#cf222e'
	},
	tags: [
		'#57606a',
		'#cf222e',
		'#bc4c00',
		'#9a6700',
		'#6a7e15',
		'#1a7f37',
		'#0e7490',
		'#0969da',
		'#8250df',
		'#8250df',
		'#bf3989',
		'#8b5a2b',
		'#6e7781',
		'#24292f'
	],
	syntax: {
		heading: '#9a6700',
		quote: '#57606a',
		code: '#1a7f37',
		link: '#0969da',
		url: '#0e7490',
		meta: '#8c959f'
	},
	font: FONTS,
	corner: { radius: '6px' }
}

/** Overlay a package's partial palette onto one of the built-in palettes. */
export function mergePalette(base: Palette, override: PackagePalette): Palette {
	return {
		...base,
		colors: { ...base.colors, ...(override.colors ?? {}) },
		tags: override.tags && override.tags.length > 0 ? override.tags : base.tags,
		syntax: { ...base.syntax, ...(override.syntax ?? {}) },
		font: { ...base.font, ...(override.font ?? {}) },
		corner: { ...base.corner, ...(override.corner ?? {}) }
	}
}

/** One source of truth for every --vn-* custom property. */
export function paletteTokens(palette: Palette): Record<string, string> {
	const tokens: Record<string, string> = {}
	const c = palette.colors
	const set = (name: string, value: string): void => { tokens[`--vn-${name}`] = value }

	set('text-primary', c.textPrimary)
	set('text-secondary', c.textSecondary)
	set('text-faint', c.textFaint)
	set('accent', c.accent)
	set('accent-hover', c.accentHover)
	set('accent-subtle', c.accentSubtle)
	set('error', c.error)
	set('bg-primary', c.backgroundPrimary)
	set('bg-secondary', c.backgroundSecondary)
	set('bg-tertiary', c.backgroundTertiary)
	set('bg-hover', c.backgroundHover)
	set('bg-selected', c.backgroundSelected)
	set('bg-elevated', c.backgroundElevated)
	set('border', c.border)
	set('border-strong', c.borderStrong)
	set('focus-ring', c.focusRing)
	set('button-bg', c.buttonBackground)
	set('button-hover', c.buttonHover)
	set('button-border', c.buttonBorder)
	set('input-bg', c.inputBackground)
	set('input-border', c.inputBorder)
	set('shadow', c.shadow)
	set('code-bg', c.codeBackground)
	set('code-header', c.codeHeader)
	set('status-none', c.statusNone)
	set('status-active', c.statusActive)
	set('status-on-hold', c.statusOnHold)
	set('status-completed', c.statusCompleted)
	set('status-dropped', c.statusDropped)
	set('alert-note', c.alertNote)
	set('alert-tip', c.alertTip)
	set('alert-important', c.alertImportant)
	set('alert-warning', c.alertWarning)
	set('alert-caution', c.alertCaution)
	for (const [index, name] of TAG_COLOR_NAMES.entries()) {
		set(`tag-${name}`, palette.tags[index] ?? '')
	}
	set('syntax-heading', palette.syntax.heading)
	set('syntax-quote', palette.syntax.quote)
	set('syntax-code', palette.syntax.code)
	set('syntax-link', palette.syntax.link)
	set('syntax-url', palette.syntax.url)
	set('syntax-meta', palette.syntax.meta)
	set('font-ui', palette.font.ui)
	set('font-mono', palette.font.monospace)
	set('radius', palette.corner.radius)
	return tokens
}

/** Fallback stylesheet for first paint, generated from the default palette. */
export function rootTokenCss(palette: Palette): string {
	const declarations = Object.entries(paletteTokens(palette))
		.map(([name, value]) => `${name}: ${value};`)
		.join(' ')
	return `:root { ${declarations} }`
}

export function applyPalette(palette: Palette): void {
	const root = document.documentElement
	for (const [name, value] of Object.entries(paletteTokens(palette))) {
		root.style.setProperty(name, value)
	}
	root.dataset['appearance'] = palette.appearance
}
