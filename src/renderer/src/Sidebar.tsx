import { Fragment, useMemo, useRef, useState } from 'react'
import type { ListContext, NoteMeta } from '../../shared/types'
import { tagColorIndex } from './list'
import { TAG_COLOR_NAMES } from './theme'
import {
	AllNotesIcon,
	ChevronIcon,
	FolderIcon,
	PinIcon,
	SearchIcon,
	TemplateIcon,
	TrashIcon
} from './icons'

export interface NotebookNode {
	/** Last path segment. */
	name: string
	/** Full path from the vault root ('' never appears — root is "All notes"). */
	path: string
	/** Notes in this notebook and all sub-notebooks. */
	count: number
	children: NotebookNode[]
}

export function buildNotebookTree(notes: NoteMeta[]): NotebookNode[] {
	interface Draft {
		name: string
		children: Map<string, Draft>
		own: number
	}
	const root: Draft = { name: '', children: new Map(), own: 0 }
	for (const note of notes) {
		let node = root
		if (note.notebook) {
			for (const segment of note.notebook.split('/')) {
				let child = node.children.get(segment)
				if (!child) {
					child = { name: segment, children: new Map(), own: 0 }
					node.children.set(segment, child)
				}
				node = child
			}
		}
		node.own++
	}

	function convert(node: Draft, prefix: string): NotebookNode[] {
		return [...node.children.values()]
			.sort((a, b) => a.name.localeCompare(b.name))
			.map((child) => {
				const path = prefix ? `${prefix}/${child.name}` : child.name
				// count includes everything in sub-notebooks
				const count = child.own + flattenCount(child)
				return { name: child.name, path, count, children: convert(child, path) }
			})
	}

	function flattenCount(node: Draft): number {
		let total = 0
		for (const child of node.children.values()) total += child.own + flattenCount(child)
		return total
	}

	return convert(root, '')
}

interface Row {
	id: string
	label: string
	context: ListContext
	depth: number
	count: number
	icon: React.ReactNode
	chevron?: boolean
	path?: string
	tag?: string
	iconName?: string
	/** Section heading rendered above the first row of a group. */
	section?: string
}

function NotebookGlyph({ name }: { name?: string | undefined }): React.JSX.Element {
	if (!name || name === 'folder') return <FolderIcon />
	return <span className="notebook-glyph">{name.charAt(0).toUpperCase()}</span>
}

interface SidebarProps {
	vaultPath: string
	tree: NotebookNode[]
	notes: NoteMeta[]
	trashed: NoteMeta[]
	templates: NoteMeta[]
	pinnedCount: number
	context: ListContext
	tagColors: Record<string, string>
	notebookIcons: Record<string, string>
	onContext: (context: ListContext) => void
	onChooseVault: () => void
	onOpenPalette: () => void
	appearance: 'system' | 'dark' | 'light'
	onCycleAppearance: () => void
	/** Tab from the sidebar lands in the note-list search field. */

}

function flattenTree(
	nodes: NotebookNode[],
	depth: number,
	collapsed: Set<string>,
	out: Row[],
	notebookIcons: Record<string, string>
): void {
	for (const node of nodes) {
		out.push({
			id: `notebook:${node.path}`,
			label: node.name,
			context: { kind: 'notebook', path: node.path },
			depth,
			count: node.count,
			icon: <FolderIcon />,
			chevron: node.children.length > 0,
			path: node.path,
			...(notebookIcons[node.path] !== undefined ? { iconName: notebookIcons[node.path] } : {})
		})
		if (!collapsed.has(node.path)) flattenTree(node.children, depth + 1, collapsed, out, notebookIcons)
	}
}

export function Sidebar({
	vaultPath,
	tree,
	notes,
	trashed,
	templates,
	pinnedCount,
	context,
	tagColors,
	notebookIcons,
	onContext,
	onChooseVault,
	onOpenPalette,
	appearance,
	onCycleAppearance
}: SidebarProps): React.JSX.Element {
	const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
	const [activeIndex, setActiveIndex] = useState(0)
	const rowRefs = useRef<Array<HTMLDivElement | null>>([])

	const rows = useMemo(() => {
		const tagCounts = new Map<string, number>()
		for (const note of notes) {
			for (const tag of note.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
		}
		const out: Row[] = [
			{
				id: 'all',
				label: 'All notes',
				context: { kind: 'all' },
				depth: 0,
				count: notes.length,
				icon: <AllNotesIcon />
			},
			{
				id: 'pinned',
				label: 'Pinned',
				context: { kind: 'pinned' },
				depth: 0,
				count: pinnedCount,
				icon: <PinIcon />
			}
		]
		flattenTree(tree, 0, collapsed, out, notebookIcons)
		const firstNotebook = out.find((row) => row.path !== undefined)
		if (firstNotebook) firstNotebook.section = 'Notebooks'
		for (const [tag, count] of [...tagCounts].sort(
			(a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
		)) {
			out.push({
				id: `tag:${tag}`,
				label: tag,
				context: { kind: 'tag', tag },
				depth: 0,
				count,
				icon: <span className={`tag-dot tag-${tagColors[tag] ?? TAG_COLOR_NAMES[tagColorIndex(tag)]}`} />,
				tag
			})
		}
		if (templates.length > 0) {
			out.push({
				id: 'template',
				label: 'Templates',
				context: { kind: 'template' },
				depth: 0,
				count: templates.length,
				icon: <TemplateIcon />
			})
		}
		const firstTag = out.find((row) => row.tag !== undefined)
		if (firstTag) firstTag.section = 'Tags'
		out.push({
			id: 'trash',
			label: 'Trash',
			context: { kind: 'trash' },
			depth: 0,
			count: trashed.length,
			icon: <TrashIcon />
		})
		return out
	}, [tree, notes, trashed.length, templates.length, pinnedCount, collapsed, tagColors, notebookIcons])

	const active = contextKey(context)

	function toggleFolder(path: string): void {
		setCollapsed((current) => {
			const next = new Set(current)
			if (next.has(path)) next.delete(path)
			else next.add(path)
			return next
		})
	}

	function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
		const last = rows.length - 1
		let next = activeIndex
		if (event.key === 'ArrowDown') next = Math.min(last, activeIndex + 1)
		else if (event.key === 'ArrowUp') next = Math.max(0, activeIndex - 1)
		else if (event.key === 'Home') next = 0
		else if (event.key === 'End') next = last
		else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
			const row = rows[activeIndex]
			if (row?.path && row.chevron) {
				const shouldCollapse = event.key === 'ArrowLeft'
				if (collapsed.has(row.path) !== shouldCollapse) toggleFolder(row.path)
			}
			return
		} else return
		event.preventDefault()
		setActiveIndex(next)
		rowRefs.current[next]?.focus()
	}

	const vaultName = vaultPath.split('/').pop() || vaultPath
	return (
		<aside className="sidebar">
			<header className="sidebar-header">
				<strong className="vault-name" title={vaultPath}>
					{vaultName}
				</strong>
				<div className="vault-path" title={vaultPath}>
					{vaultPath}
				</div>
				<div className="sidebar-actions">
					<button type="button" className="command-button" onClick={onOpenPalette} title="Commands">
						<SearchIcon />
						Commands
					</button>
				</div>
			</header>

			<div className="sidebar-body" role="tree" tabIndex={0} onKeyDown={onKeyDown} aria-label="Notebooks and tags">
				{rows.map((row, index) => (
					<Fragment key={row.id}>
						{row.section && (
							<div className="tree-section-label" role="presentation">
								{row.section}
							</div>
						)}
					<div
						ref={(node) => {
							rowRefs.current[index] = node
						}}
						className={`tree-row${active === contextKey(row.context) ? ' selected' : ''}`}
						style={{ paddingLeft: `${0.5 + row.depth * 0.9}rem` }}
						role="treeitem"
						tabIndex={-1}
						aria-level={row.depth + 1}
						aria-expanded={row.chevron ? !collapsed.has(row.path ?? '') : undefined}
						aria-selected={active === contextKey(row.context)}
						onClick={() => {
							setActiveIndex(index)
							rowRefs.current[index]?.focus()
							onContext(row.context)
						}}
					>
						{row.chevron && (
							<button
								type="button"
								className={`tree-chevron${collapsed.has(row.path ?? '') ? '' : ' open'}`}
								aria-label={collapsed.has(row.path ?? '') ? 'Expand notebook' : 'Collapse notebook'}
								onClick={(event) => {
									event.stopPropagation()
									if (row.path) toggleFolder(row.path)
								}}
							>
								<ChevronIcon />
							</button>
						)}
						<span className="tree-icon">
							{row.path ? <NotebookGlyph name={row.iconName} /> : row.icon}
						</span>
						<span className="tree-name" title={row.tag ? `#${row.label}` : row.label}>
							{row.tag ? `#${row.label}` : row.label}
						</span>
						<span className="count">{row.count}</span>
					</div>
					</Fragment>
				))}
			</div>

			<footer className="sidebar-footer">
				<div className="sidebar-actions">
					<button type="button" onClick={onCycleAppearance} title="Cycle theme">
						{appearance === 'system' ? 'System' : appearance === 'dark' ? 'Dark' : 'Light'}
					</button>
					<button type="button" onClick={onChooseVault}>
						Change vault
					</button>
				</div>
			</footer>
		</aside>
	)
}

export function contextKey(context: ListContext): string {
	switch (context.kind) {
		case 'all':
			return 'all'
		case 'notebook':
			return `notebook:${context.path}`
		case 'status':
			return `status:${context.status}`
		case 'tag':
			return `tag:${context.tag}`
		case 'template':
			return 'template'
		case 'trash':
			return 'trash'
		case 'pinned':
			return 'pinned'
	}
}
