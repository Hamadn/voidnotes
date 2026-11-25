/**
 * Theme engine: a palette is plain data — colors, fonts, corner shape —
 * applied as CSS custom properties on the root element. Every color in the
 * app CSS references a --vn-* token; switching palette is one call.
 */

export interface Palette {
	name: string
	appearance: 'dark' | 'light'
	colors: {
		textPrimary: string
		textSecondary: string
		textFaint: string
		accent: string
		error: string
		backgroundPrimary: string
		backgroundSecondary: string
		backgroundTertiary: string
		backgroundSelected: string
		border: string
		statusActive: string
		statusOnHold: string
		statusCompleted: string
		statusDropped: string
	}
	font: {
		ui: string
		monospace: string
	}
	corner: {
		radius: string
	}
}

export const defaultDark: Palette = {
	name: 'default-dark',
	appearance: 'dark',
	colors: {
		textPrimary: '#d7dce5',
		textSecondary: '#8fa1b3',
		textFaint: '#5c6370',
		accent: '#61afef',
		error: '#e06c75',
		backgroundPrimary: '#1b1e26',
		backgroundSecondary: '#232735',
		backgroundTertiary: '#2c3140',
		backgroundSelected: '#323a4d',
		border: '#2c3140',
		statusActive: '#61afef',
		statusOnHold: '#e5c07b',
		statusCompleted: '#98c379',
		statusDropped: '#5c6370'
	},
	font: {
		ui: 'system-ui, -apple-system, "Segoe UI", sans-serif',
		monospace: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
	},
	corner: {
		radius: '6px'
	}
}

export const defaultLight: Palette = {
	name: 'default-light',
	appearance: 'light',
	colors: {
		textPrimary: '#1f2328',
		textSecondary: '#57606a',
		textFaint: '#8c959f',
		accent: '#0969da',
		error: '#cf222e',
		backgroundPrimary: '#f6f8fa',
		backgroundSecondary: '#ffffff',
		backgroundTertiary: '#eef1f4',
		backgroundSelected: '#dce8f8',
		border: '#d8dee4',
		statusActive: '#0969da',
		statusOnHold: '#9a6700',
		statusCompleted: '#1a7f37',
		statusDropped: '#8c959f'
	},
	font: {
		ui: 'system-ui, -apple-system, "Segoe UI", sans-serif',
		monospace: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
	},
	corner: {
		radius: '6px'
	}
}

export function applyPalette(palette: Palette): void {
	const root = document.documentElement
	const c = palette.colors
	root.style.setProperty('--vn-text-primary', c.textPrimary)
	root.style.setProperty('--vn-text-secondary', c.textSecondary)
	root.style.setProperty('--vn-text-faint', c.textFaint)
	root.style.setProperty('--vn-accent', c.accent)
	root.style.setProperty('--vn-error', c.error)
	root.style.setProperty('--vn-bg-primary', c.backgroundPrimary)
	root.style.setProperty('--vn-bg-secondary', c.backgroundSecondary)
	root.style.setProperty('--vn-bg-tertiary', c.backgroundTertiary)
	root.style.setProperty('--vn-bg-selected', c.backgroundSelected)
	root.style.setProperty('--vn-border', c.border)
	root.style.setProperty('--vn-status-active', c.statusActive)
	root.style.setProperty('--vn-status-on-hold', c.statusOnHold)
	root.style.setProperty('--vn-status-completed', c.statusCompleted)
	root.style.setProperty('--vn-status-dropped', c.statusDropped)
	root.style.setProperty('--vn-font-ui', palette.font.ui)
	root.style.setProperty('--vn-font-mono', palette.font.monospace)
	root.style.setProperty('--vn-radius', palette.corner.radius)
	root.dataset['appearance'] = palette.appearance
}
