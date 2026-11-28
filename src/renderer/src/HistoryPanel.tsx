import { useEffect, useRef, useState } from 'react'
import type { HistoryStatus, NoteMeta, Revision } from '../../shared/types'
import { useDialogFocus } from './useDialogFocus'

interface HistoryPanelProps {
	note: NoteMeta | null
	onClose: () => void
	onRestored: () => void
	onError: (message: string) => void
}

type Tab = 'diff' | 'version'

function formatDate(iso: string): string {
	const date = new Date(iso)
	return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
}

function Patch({ text }: { text: string }): React.JSX.Element {
	return (
		<pre className="history-patch">
			{text.split('\n').map((line, index) => {
				const kind = line.startsWith('+++') || line.startsWith('---')
					? 'line-meta'
					: line.startsWith('+') ? 'line-add'
						: line.startsWith('-') ? 'line-del'
							: line.startsWith('@@') ? 'line-hunk'
								: line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('new file') || line.startsWith('deleted file')
									? 'line-meta'
									: ''
				return <span key={index} className={kind}>{line}{'\n'}</span>
			})}
		</pre>
	)
}

export function HistoryPanel({ note, onClose, onRestored, onError }: HistoryPanelProps): React.JSX.Element {
	const dialogRef = useRef<HTMLDivElement | null>(null)
	useDialogFocus(dialogRef, onClose, 'button')
	const path = note?.path ?? null
	const [status, setStatus] = useState<HistoryStatus | null>(null)
	const [revisions, setRevisions] = useState<Revision[]>([])
	const [selected, setSelected] = useState<string | null>(null)
	const [tab, setTab] = useState<Tab>('diff')
	const [patch, setPatch] = useState('')
	const [version, setVersion] = useState<string | null>(null)
	const [dirty, setDirty] = useState(false)
	const [confirming, setConfirming] = useState(false)
	const [busy, setBusy] = useState(false)
	const [dirtyTick, setDirtyTick] = useState(0)

	async function refresh(): Promise<void> {
		if (!path) return
		const next = await window.voidnotes.history.status()
		const commits = next.repo ? await window.voidnotes.history.commits(path) : []
		setStatus(next)
		setRevisions(commits)
		setSelected(commits[0]?.hash ?? null)
	}

	useEffect(() => {
		const unsubscribe = window.voidnotes.notes.onChanged(() => {
			setDirtyTick((tick) => tick + 1)
			void window.voidnotes.history.status().then(setStatus).catch(onError)
		})
		return unsubscribe
	}, [onError])

	useEffect(() => {
		let cancelled = false
		void (async () => {
			try {
				if (!path) return
				const next = await window.voidnotes.history.status()
				const commits = next.repo ? await window.voidnotes.history.commits(path) : []
				if (cancelled) return
				setStatus(next)
				setRevisions(commits)
				setSelected(commits[0]?.hash ?? null)
			} catch (error) {
				if (!cancelled) onError(String(error))
			}
		})()
		return () => { cancelled = true }
	}, [path, onError])

	useEffect(() => {
		let cancelled = false
		if (!path || !selected) return
		void (async () => {
			try {
				const [nextPatch, wasDirty] = await Promise.all([
					window.voidnotes.history.diff(path, selected),
					window.voidnotes.history.dirty(path)
				])
				if (cancelled) return
				setPatch(nextPatch)
				setDirty(wasDirty)
			} catch (error) {
				if (!cancelled) onError(String(error))
			}
		})()
		return () => { cancelled = true }
	}, [path, selected, dirtyTick, onError])

	function chooseRevision(hash: string): void {
		setSelected(hash)
		setTab('diff')
		setPatch('')
		setVersion(null)
		setConfirming(false)
	}

	async function chooseTab(next: Tab): Promise<void> {
		setTab(next)
		if (next !== 'version' || !path || !selected || version !== null) return
		try {
			setVersion(await window.voidnotes.history.show(path, selected))
		} catch (error) {
			onError(String(error))
		}
	}

	async function run(action: () => Promise<void>): Promise<void> {
		setBusy(true)
		try {
			await action()
		} catch (error) {
			onError(String(error))
		} finally {
			setBusy(false)
		}
	}

	const current = revisions.find((revision) => revision.hash === selected) ?? null
	const showInit = status !== null && status.git && !status.repo
	const empty = status?.repo && revisions.length === 0

	return (
		<div className="palette-backdrop" onMouseDown={(event) => {
			if (event.target === event.currentTarget) onClose()
		}}>
			<div ref={dialogRef} className="history" role="dialog" aria-modal="true" aria-label="Revision history">
				<div className="history-head">
					<h2>Revision history{note ? ` — ${note.title}` : ''}</h2>
					<span className="grow" />
					<button type="button" className="history-close" onClick={onClose} aria-label="Close">×</button>
				</div>

				<div className="history-body">
					<aside className="history-list">
						{status === null && <p className="history-empty">Loading…</p>}
						{status && !status.git && <p className="history-empty">git is not installed.</p>}
						{showInit && (
							<div className="history-empty">
								<p>This vault has no revision history yet.</p>
								<button type="button" disabled={busy} onClick={() => void run(async () => {
									await window.voidnotes.history.init()
									await refresh()
								})}>Initialize history</button>
							</div>
						)}
						{empty && <p className="history-empty">No revisions for this note.</p>}
						{revisions.map((revision) => (
							<button
								type="button"
								key={revision.hash}
								className={`history-item${revision.hash === selected ? ' active' : ''}`}
								onClick={() => chooseRevision(revision.hash)}
							>
								<span className="history-hash">{revision.short}</span>
								<span className="history-subject">{revision.subject || '(no message)'}</span>
								<span className="history-date">{formatDate(revision.date)}</span>
								<span className="history-author">{revision.author}</span>
							</button>
						))}
					</aside>

					<section className="history-detail">
						{current && (
							<>
								<div className="history-tabs">
									<button type="button" className={tab === 'diff' ? 'active' : ''} onClick={() => void chooseTab('diff')}>Diff</button>
									<button type="button" className={tab === 'version' ? 'active' : ''} onClick={() => void chooseTab('version')}>Version</button>
									<span className="grow" />
									<span className="history-meta">{current.short} · {current.author} · {formatDate(current.date)}</span>
								</div>
								{tab === 'diff' ? (
									patch ? <Patch text={patch} /> : <pre className="history-patch">No changes in this commit.</pre>
								) : (
									<pre className="history-patch">{version === null ? 'Loading…' : version}</pre>
								)}
								<div className="history-restore">
									{dirty && <p className="history-warning">This note has uncommitted changes — restoring will overwrite them.</p>}
									{!confirming ? (
										<button type="button" disabled={busy} onClick={() => setConfirming(true)}>Restore this version</button>
									) : (
										<div className="history-confirm">
											<span>Overwrite the current note with {current.short}?</span>
											<button type="button" onClick={() => setConfirming(false)}>Cancel</button>
											<button type="button" disabled={busy} onClick={() => void run(async () => {
												if (!path) return
												await window.voidnotes.history.restore(path, current.hash)
												setConfirming(false)
												onRestored()
											})}>Restore</button>
										</div>
									)}
								</div>
							</>
						)}
					</section>
				</div>

				<div className="history-foot">
					<span className="grow" />
					<button
						type="button"
						disabled={busy || !status?.repo || !status?.dirty}
						onClick={() => void run(async () => {
							await window.voidnotes.history.snapshot()
							await refresh()
						})}
					>Snapshot now</button>
				</div>
			</div>
		</div>
	)
}
