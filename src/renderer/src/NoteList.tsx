import type { RefObject } from 'react'
import type { ListContext, NoteMeta, SortOrder } from '../../shared/types'
import { PinIcon, StatusIcon } from './icons'
import { contextTitle, emptyMessage, SORT_ORDERS, splitPinned, tagColorIndex } from './list'
import { TAG_COLOR_NAMES } from './theme'

interface NoteListProps {
	context: ListContext
	/** Every live note, used only to decide whether the vault is empty. */
	allNotes: NoteMeta[]
	/** Notes after the context filter, unsorted. */
	notes: NoteMeta[]
	/** The same notes in display order, with pinned rows first. */
	display: NoteMeta[]
	notebooks: string[]
	tagColors: Record<string, string>
	sort: SortOrder
	onSort: (order: SortOrder) => void
	query: string
	onQuery: (value: string) => void
	searchRef: RefObject<HTMLInputElement | null>
	selectedPath: string | null
	selectedRows: Set<string>
	onSelectRow: (path: string, event: React.MouseEvent | React.KeyboardEvent) => void
	onTag: (tag: string) => void
	onTogglePinned: (paths: string[], pinned: boolean) => void
	onMove: (paths: string[], notebook: string) => void
	onTrash: (paths: string[]) => void
	onEmptyTrash: () => void
	draft: string
	onDraft: (value: string) => void
	onCreate: () => void
}

interface RowsProps {
	notes: NoteMeta[]
	tagColors: Record<string, string>
	selectedPath: string | null
	selectedRows: Set<string>
	onSelectRow: (path: string, event: React.MouseEvent | React.KeyboardEvent) => void
	onTag: (tag: string) => void
}

function Rows({ notes, tagColors, selectedPath, selectedRows, onSelectRow, onTag }: RowsProps): React.JSX.Element {
	return (
		<>
			{notes.map((note) => (
				<div
					key={note.path}
					className={`row${selectedPath === note.path ? ' selected' : ''}${
						selectedRows.has(note.path) ? ' checked' : ''
					}`}
					role="option"
					tabIndex={0}
					aria-selected={selectedPath === note.path || selectedRows.has(note.path)}
					onClick={(event) => onSelectRow(note.path, event)}
					onKeyDown={(event) => {
						if (event.key === 'Enter' || event.key === ' ') {
							event.preventDefault()
							onSelectRow(note.path, event)
						}
					}}
				>
					<div className="row-title">
						<StatusIcon status={note.status} />
						{note.pinned && <PinIcon className="pin-icon" />}
						<span className="row-name" title={note.title}>
							{note.title}
						</span>
					</div>
					{note.excerpt && <div className="row-excerpt">{note.excerpt}</div>}
					<div className="row-meta">
						{note.tags.slice(0, 3).map((tag) => (
							<button
								key={tag}
								type="button"
								className="tag-chip"
								title={`Show notes tagged #${tag}`}
								onClick={(event) => {
									event.stopPropagation()
									onTag(tag)
								}}
							>
								<span className={`tag-dot tag-${tagColors[tag] ?? TAG_COLOR_NAMES[tagColorIndex(tag)]}`} />
								{tag}
							</button>
						))}
						{note.tags.length > 3 && <span className="tag-chip tag-more">+{note.tags.length - 3}</span>}
						<span className="date">{note.updated}</span>
					</div>
				</div>
			))}
		</>
	)
}

export function NoteList({
	context,
	allNotes,
	notes,
	display,
	notebooks,
	tagColors,
	sort,
	onSort,
	query,
	onQuery,
	searchRef,
	selectedPath,
	selectedRows,
	onSelectRow,
	onTag,
	onTogglePinned,
	onMove,
	onTrash,
	onEmptyTrash,
	draft,
	onDraft,
	onCreate
}: NoteListProps): React.JSX.Element {
	const bulk = [...selectedRows]
	const anyPinned = bulk.some((path) => notes.find((note) => note.path === path)?.pinned)
	const { pinned, rest } = splitPinned(display)
	const showPinnedSection = context.kind !== 'pinned' && pinned.length > 0

	return (
		<section className="notelist">
			<header className="note-list-header">
				<div className="list-title">
					<strong title={context.kind === 'notebook' ? context.path : undefined}>
						{contextTitle(context)}
					</strong>
					<span className="count">{notes.length}</span>
				</div>
				<div className="list-tools">
					<input
						ref={searchRef}
						aria-label="Search these notes"
						value={query}
						placeholder="Search these notes"
						onChange={(event) => onQuery(event.target.value)}
					/>
					<select aria-label="Sort notes" title={SORT_ORDERS.find((order) => order.value === sort)?.label} value={sort} onChange={(event) => onSort(event.target.value as SortOrder)}>
						{SORT_ORDERS.map((order) => (
							<option key={order.value} value={order.value}>
								{order.label}
							</option>
						))}
					</select>
				</div>
				{context.kind === 'trash' && (
					<div className="list-create">
						<button type="button" className="row-trash" onClick={onEmptyTrash}>Empty trash</button>
					</div>
				)}
				<div className="list-create">
					<input
						aria-label="New note title or notebook"
						value={draft}
						placeholder="New note — or notebook/title"
						onChange={(event) => onDraft(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === 'Enter') onCreate()
						}}
					/>
					<button type="button" className="btn-primary" onClick={onCreate}>
						New
					</button>
				</div>
			</header>

			{bulk.length > 1 && (
				<div className="bulk-bar">
					<span>{bulk.length} selected</span>
					<button type="button" onClick={() => onTogglePinned(bulk, !anyPinned)}>
						{anyPinned ? 'Unpin' : 'Pin'}
					</button>
					<select
						value=""
						onChange={(event) => {
							const value = event.target.value
							if (value) onMove(bulk, value === '__root__' ? '' : value)
						}}
					>
						<option value="">Move to…</option>
						<option value="__root__">Root</option>
						{notebooks.map((path) => (
							<option key={path} value={path}>
								{path}
							</option>
						))}
					</select>
					<button type="button" className="row-trash" onClick={() => onTrash(bulk)}>
						Trash
					</button>
				</div>
			)}

			<div className="rows" role="listbox" aria-multiselectable="true" aria-label="Notes">
				{notes.length === 0 && (
					<div className="empty-state">
						<p className="empty" role="presentation">{emptyMessage(context, query, allNotes.length === 0)}</p>
						{allNotes.length === 0 && !query && context.kind !== 'trash' && (
							<button type="button" className="btn-primary" onClick={onCreate}>
								Create a note
							</button>
						)}
					</div>
				)}
				{showPinnedSection && (
					<>
						<div className="section-header" role="presentation">Pinned</div>
						<Rows
							notes={pinned}
							tagColors={tagColors}
							selectedPath={selectedPath}
							selectedRows={selectedRows}
							onSelectRow={onSelectRow}
							onTag={onTag}
						/>
						<div className="section-header" role="presentation">{contextTitle(context)}</div>
					</>
				)}
				<Rows
					notes={showPinnedSection ? rest : notes}
					tagColors={tagColors}
					selectedPath={selectedPath}
					selectedRows={selectedRows}
					onSelectRow={onSelectRow}
					onTag={onTag}
				/>
			</div>
		</section>
	)
}
