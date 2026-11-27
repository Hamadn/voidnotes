import { useCallback, useEffect, useState } from 'react'
import type { Settings } from '../../shared/types'

/** Settings, their file paths and the two write operations. */
export function usePreferences(onError: (message: string | null) => void) {
	const [settings, setSettings] = useState<Settings>({})
	const [paths, setPaths] = useState({ settings: '', keymap: '' })

	useEffect(() => {
		let disposed = false
		void window.voidnotes.settings.get().then((value) => {
			if (!disposed) setSettings(value)
		})
		void window.voidnotes.settings.path().then((value) => {
			if (!disposed) setPaths((current) => ({ ...current, settings: value }))
		})
		void window.voidnotes.keymap.path().then((value) => {
			if (!disposed) setPaths((current) => ({ ...current, keymap: value }))
		})
		return () => { disposed = true }
	}, [])

	const updateSettings = useCallback(
		(patch: Partial<Settings>): void => {
			setSettings((current) => ({ ...current, ...patch }))
			void window.voidnotes.settings.update(patch).then(setSettings).catch((err) => onError(String(err)))
		},
		[onError]
	)

	const resetSettings = useCallback(async (): Promise<void> => {
		try {
			setSettings(await window.voidnotes.settings.reset())
		} catch (err) {
			onError(String(err))
		}
	}, [onError])

	return { settings, paths, updateSettings, resetSettings }
}
