import type { NoteMeta } from '../../shared/types'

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
				const count =
					child.own +
					flattenCount(child)
				return { name: child.name, path, count, children: convert(child, path) }
			})
	}

	function flattenCount(node: Draft): number {
		let total = 0
		for (const child of node.children.values()) {
			total += child.own + flattenCount(child)
		}
		return total
	}

	return convert(root, '')
}

interface SidebarProps {
	vaultPath: string
	tree: NotebookNode[]
	selectedNotebook: string | null
	onSelectNotebook: (path: string | null) => void
	onChooseVault: () => void
	appearance: 'dark' | 'light'
	onToggleAppearance: () => void
}

function rows(nodes: NotebookNode[], depth: number): Array<{ node: NotebookNode; depth: number }> {
	return nodes.flatMap((node) => [{ node, depth }, ...rows(node.children, depth + 1)])
}

export function Sidebar({
	vaultPath,
	tree,
	selectedNotebook,
	onSelectNotebook,
	onChooseVault,
	appearance,
	onToggleAppearance
}: SidebarProps): React.JSX.Element {
	const vaultName = vaultPath.split('/').pop() || vaultPath
	return (
		<aside className="sidebar">
			<header className="sidebar-header">
				<strong className="vault-name" title={vaultPath}>
					{vaultName}
				</strong>
				<div className="sidebar-actions">
					<button type="button" onClick={onToggleAppearance}>
						{appearance === 'dark' ? 'Light' : 'Dark'}
					</button>
					<button type="button" onClick={onChooseVault}>
						Change
					</button>
				</div>
			</header>

			<div
				className={`tree-row${selectedNotebook === null ? ' selected' : ''}`}
				onClick={() => onSelectNotebook(null)}
			>
				All notes
			</div>
			{rows(tree, 0).map(({ node, depth }) => (
				<div
					key={node.path}
					className={`tree-row${selectedNotebook === node.path ? ' selected' : ''}`}
					style={{ paddingLeft: `${0.6 + depth * 0.9}rem` }}
					onClick={() => onSelectNotebook(node.path)}
				>
					<span className="tree-name">{node.name}</span>
					<span className="count">{node.count}</span>
				</div>
			))}
		</aside>
	)
}
