import { useEffect, useMemo, useState } from 'react'
import type { Keymap } from '../../shared/keymap'
import type { PackageContributions, PackageInfo, RegistryTheme } from '../../shared/types'

/** Keymap, installed packages, catalog themes and local-server errors. */
export function useIntegrations(fail: (message: string) => void) {
	const [keymap, setKeymap] = useState<Keymap>({})
	const [packages, setPackages] = useState<PackageContributions>({
		themes: [], css: '', keymap: {}, commands: []
	})
	const [packageList, setPackageList] = useState<PackageInfo[]>([])
	const [registryThemes, setRegistryThemes] = useState<RegistryTheme[]>([])
	const [serverError, setServerError] = useState('')

	useEffect(() => window.voidnotes.server.onError((message) => setServerError(message)), [])

	useEffect(() => {
		let disposed = false
		void window.voidnotes.keymap.get().then((map) => {
			if (!disposed) setKeymap(map)
		})
		const unsubscribe = window.voidnotes.keymap.onChanged((map) => {
			if (!disposed) setKeymap(map)
		})
		return () => {
			disposed = true
			unsubscribe()
		}
	}, [])

	useEffect(() => {
		let disposed = false
		const reload = (): void => {
			void Promise.all([
				window.voidnotes.packages.load(),
				window.voidnotes.packages.list()
			]).then(([contributions, installed]) => {
				if (!disposed) {
					setPackages(contributions)
					setPackageList(installed)
				}
			}).catch((err: unknown) => fail(String(err)))
		}
		reload()
		const unsubscribe = window.voidnotes.packages.onChanged(reload)
		return () => {
			disposed = true
			unsubscribe()
		}
	}, [fail])

	useEffect(() => {
		let disposed = false
		void window.voidnotes.themes.list().then((themes) => {
			if (!disposed) setRegistryThemes(themes)
		}).catch(() => {
			// Catalog is optional; installed packages still work offline.
		})
		return () => { disposed = true }
	}, [])

	const effectiveKeymap = useMemo(() => {
		const merged: Keymap = {}
		for (const [selector, bindings] of Object.entries(packages.keymap)) {
			merged[selector] = { ...bindings }
		}
		for (const [selector, bindings] of Object.entries(keymap)) {
			merged[selector] = { ...merged[selector], ...bindings }
		}
		return merged
	}, [keymap, packages.keymap])

	return { packages, packageList, registryThemes, serverError, effectiveKeymap }
}
