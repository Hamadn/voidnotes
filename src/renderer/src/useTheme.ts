import { useEffect, useState } from 'react'
import type { PackageContributions, Settings } from '../../shared/types'
import { applyPalette, defaultDark, defaultLight, mergePalette } from './theme'

/** Applies the appearance setting, the selected theme palette and package styles. */
export function useTheme(settings: Settings, packages: PackageContributions): void {
	const [systemDark, setSystemDark] = useState(
		() => window.matchMedia('(prefers-color-scheme: dark)').matches
	)

	useEffect(() => {
		const media = window.matchMedia('(prefers-color-scheme: dark)')
		const onChange = (event: MediaQueryListEvent): void => setSystemDark(event.matches)
		media.addEventListener('change', onChange)
		return () => media.removeEventListener('change', onChange)
	}, [])

	const appearance = settings.appearance ?? 'system'
	const effectiveAppearance = appearance === 'system' ? (systemDark ? 'dark' : 'light') : appearance
	const selectedTheme = packages.themes.find((theme) => theme.id === settings.theme)

	useEffect(() => {
		const base = effectiveAppearance === 'dark' ? defaultDark : defaultLight
		applyPalette(selectedTheme
			? mergePalette(selectedTheme.appearance === 'dark' ? defaultDark : defaultLight, selectedTheme.palette)
			: base)
	}, [effectiveAppearance, selectedTheme])

	useEffect(() => {
		const id = 'vn-package-styles'
		let style = document.getElementById(id) as HTMLStyleElement | null
		if (!packages.css) {
			style?.remove()
			return
		}
		if (!style) {
			style = document.createElement('style')
			style.id = id
			document.head.appendChild(style)
		}
		style.textContent = packages.css
	}, [packages.css])
}
