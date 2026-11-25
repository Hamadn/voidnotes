import { NOTE_STATUSES, type NoteMeta, type NoteStatus } from '../../shared/types'

export type StatusFilter = NoteStatus | 'all'

const STATUS_LABELS: Record<StatusFilter, string> = {
	all: 'All statuses',
	none: 'No status',
	active: 'Active',
	'on-hold': 'On hold',
	completed: 'Completed',
	dropped: 'Dropped'
}

interface NoteListProps {
	/** Every note in the vault (for the tag dropdown). */
	allNotes: NoteMeta[]
	/** Notes after the notebook filter; status/tag filtering happens here. */
	notes: NoteMeta[]
	selectedPath: string | null
	onSelect: (path: string) => void
	statusFilter: StatusFilter
	onStatusFilter: (filter: StatusFilter) => void
	tagFilter: string | null
	onTagFilter: (tag: string | null) => void
	notebookName: string | null
	draft: string
	onDraft: (value: string) => void
	onCreate: () => void
}

export function NoteList({
	allNotes,
	notes,
	selectedPath,
	onSelect,
	statusFilter,
	onStatusFilter,
	tagFilter,
	onTagFilter,
	notebookName,
	draft,
	onDraft,
	onCreate
}: NoteListProps): React.JSX.Element {
	const tags = [...new Set(allNotes.flatMap((note) => note.tags))].sort((a, b) => a.localeCompare(b))
	const here = notebookName === null ? 'this vault' : `“${notebookName}”`

	return (
		<section className="notelist">
			<header className="filters">
				<input
					value={draft}
					placeholder={`title — or notebook/title`}
					onChange={(event) => onDraft(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === 'Enter') onCreate()
					}}
				/>
				<button type="button" onClick={onCreate}>
					New note
				</button>
				<select value={statusFilter} onChange={(event) => onStatusFilter(event.target.value as StatusFilter)}>
					{NOTE_STATUSES.map((status) => (
						<option key={status} value={status}>
							{STATUS_LABELS[status]}
						</option>
					))}
					<option value="all">All statuses</option>
				</select>
				<select
					value={tagFilter ?? ''}
					onChange={(event) => onTagFilter(event.target.value || null)}
				>
					<option value="">All tags</option>
					{tags.map((tag) => (
						<option key={tag} value={tag}>
							#{tag}
						</option>
					))}
				</select>
			</header>

			<div className="rows">
				{notes.length === 0 && <p className="empty">No notes in {here}.</p>}
				{notes.map((note) => (
					<div
						key={note.path}
						className={`row${selectedPath === note.path ? ' selected' : ''}`}
						onClick={() => onSelect(note.path)}
					>
						<div className="row-title">
							<span className="row-name">{note.title}</span>
							{note.status !== 'none' && (
								<span className={`chip status-${note.status}`}>{note.status}</span>
							)}
						</div>
						{(note.tags.length > 0 || note.updated) && (
							<div className="row-meta">
								{note.tags.map((tag) => (
									<span key={tag} className="tag">
										#{tag}
									</span>
								))}
								<span className="date">{note.updated}</span>
							</div>
						)}
					</div>
				))}
			</div>
		</section>
	)
}
