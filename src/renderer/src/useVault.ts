import { useCallback, useEffect, useState } from 'react'
import { createSerializer } from '../../shared/latest'
import type { NoteMeta } from '../../shared/types'

/** Vault selection, the note lists and their shared watcher/metadata. */
export function useVault(onError: (message: string | null) => void) {
	const [vault, setVault] = useState<string | null>(null)
	const [vaultLoading, setVaultLoading] = useState(true)
	const [notes, setNotes] = useState<NoteMeta[]>([])
	const [trashed, setTrashed] = useState<NoteMeta[]>([])
	const [templates, setTemplates] = useState<NoteMeta[]>([])
	const [tagColors, setTagColors] = useState<Record<string, string>>({})
	const [notebookIcons, setNotebookIcons] = useState<Record<string, string>>({})
	const [corruptNotes, setCorruptNotes] = useState<string[]>([])
	const [refreshQueue] = useState(createSerializer)

	const refresh = useCallback((): Promise<void> => refreshQueue.run(async () => {
		try {
			const [all, trash, tmpl] = await Promise.all([
				window.voidnotes.notes.list(),
				window.voidnotes.notes.listTrash(),
				window.voidnotes.notes.listTemplates()
			])
			setNotes(all)
			setTrashed(trash)
			setTemplates(tmpl)
			// Optional call: a stale preload (renderer hot-reloaded ahead of main) must not break refresh.
			setCorruptNotes(typeof window.voidnotes.notes.corrupt === 'function' ? await window.voidnotes.notes.corrupt().catch(() => []) : [])
			onError(null)
		} catch (err) {
			onError(String(err))
		}
	}), [onError, refreshQueue])

	useEffect(() => {
		let disposed = false
		void window.voidnotes.vault.meta('tags').then((value) => {
			if (!disposed) setTagColors(value)
		}).catch((err) => onError(String(err)))
		void window.voidnotes.vault.meta('notebooks').then((value) => {
			if (!disposed) setNotebookIcons(value)
		}).catch((err) => onError(String(err)))
		void window.voidnotes.vault.get().then((path) => {
			if (disposed) return
			setVault(path)
			setVaultLoading(false)
			if (path) void refresh()
		}).catch((err) => {
			if (disposed) return
			setVaultLoading(false)
			onError(String(err))
		})
		const unsubscribe = window.voidnotes.notes.onChanged(() => {
			void refresh()
		})
		return () => {
			disposed = true
			unsubscribe()
		}
	}, [refresh, onError])

	function setTagColor(tag: string, color: string): void {
		const next = { ...tagColors, [tag]: color }
		setTagColors(next)
		void window.voidnotes.vault.writeMeta('tags', next).catch((err) => onError(String(err)))
	}

	function setNotebookIcon(path: string, icon: string): void {
		const next = { ...notebookIcons, [path]: icon }
		setNotebookIcons(next)
		void window.voidnotes.vault.writeMeta('notebooks', next).catch((err) => onError(String(err)))
	}

	return {
		vault, vaultLoading, setVault, notes, trashed, templates, tagColors, notebookIcons, corruptNotes,
		refresh, setTagColor, setNotebookIcon
	}
}
