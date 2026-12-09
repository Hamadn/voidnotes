import { bindingsFor, formatKeystroke, type Keymap } from '../../shared/keymap'
import type { NoteMeta } from '../../shared/types'
import { listCommands, type CommandContext } from './commands'
import type { PaletteItem, PaletteMode } from './Palette'

export interface PaletteDeps {
	palette: PaletteMode | null
	commandContext: CommandContext
	effectiveKeymap: Keymap
	notebooks: string[]
	allTags: string[]
	templates: NoteMeta[]
	searchResults: NoteMeta[]
	notes: NoteMeta[]
}

/** Pure item list for every palette mode. */
export function buildPaletteItems(d: PaletteDeps): PaletteItem[] {
	const { palette, commandContext, effectiveKeymap, notebooks, allTags, templates, searchResults, notes } = d
	if (palette === null) return []
	const available = listCommands(commandContext)
	if (palette === 'bindings') {
		const rows: PaletteItem[] = []
		for (const [selector, bindings] of Object.entries(effectiveKeymap)) {
			for (const [stroke, id] of Object.entries(bindings)) {
				if (id === 'unset!') continue
				const title = available.find((command) => command.id === id)?.title ?? id
				rows.push({ id: `${selector}:${stroke}:${id}`, label: `${formatKeystroke(stroke)}  ${title}`, detail: selector })
			}
		}
		return rows
	}
	if (palette === 'commands') {
		return available.map((command) => {
			const first = bindingsFor(effectiveKeymap, command.id)[0]
			return { id: command.id, label: command.title, detail: command.category, ...(first ? { hint: formatKeystroke(first.stroke) } : {}) }
		})
	}
	if (palette === 'notebooks') {
		return [{ id: '', label: 'Vault root', detail: 'Notebook' }, ...notebooks.map((path) => ({ id: path, label: path, detail: 'Notebook' }))]
	}
	if (palette === 'tags') return allTags.map((tag) => ({ id: tag, label: tag, detail: 'Tag' }))
	if (palette === 'templates') {
		return templates.map((note) => ({ id: note.path, label: note.title, detail: note.description ?? 'Template' }))
	}
	if (palette === 'search') {
		return searchResults.map((note) => ({ id: note.path, label: note.title, detail: note.notebook || note.excerpt }))
	}
	return notes.map((note) => ({ id: note.path, label: note.title, detail: note.notebook || 'Vault root' }))
}
