import { useCallback, useEffect, useState } from 'react'
import { createLatest } from '../../shared/latest'
import type { Settings } from '../../shared/types'

/** Settings, their file paths and the two write operations. */
export function usePreferences(onError: (message: string | null) => void) {
	const [settings, setSettings] = useState<Settings>({})
	const [paths, setPaths] = useState({ settings: '', keymap: '' })
	const [latest] = useState(createLatest)

	useEffect(() => {
		let disposed = false
		const ticket = latest.next()
		void window.voidnotes.settings.get().then((value) => {
			if (!disposed && latest.isLatest(ticket)) setSettings(value)
		})
		void window.voidnotes.settings.path().then((value) => {
			if (!disposed) setPaths((current) => ({ ...current, settings: value }))
		})
		void window.voidnotes.keymap.path().then((value) => {
			if (!disposed) setPaths((current) => ({ ...current, keymap: value }))
		})
		return () => { disposed = true }
	}, [latest])

	const updateSettings = useCallback(
		(patch: Partial<Settings>): void => {
			const ticket = latest.next()
			// Apply optimistically; a stale IPC result must not undo a later patch.
			setSettings((current) => ({ ...current, ...patch }))
			void window.voidnotes.settings.update(patch).then((value) => {
				if (latest.isLatest(ticket)) setSettings(value)
			}).catch((err) => onError(String(err)))
		},
		[latest, onError]
	)

	const resetSettings = useCallback(async (): Promise<void> => {
		const ticket = latest.next()
		try {
			const value = await window.voidnotes.settings.reset()
			if (latest.isLatest(ticket)) setSettings(value)
		} catch (err) {
			onError(String(err))
		}
	}, [latest, onError])

	return { settings, paths, updateSettings, resetSettings }
}
