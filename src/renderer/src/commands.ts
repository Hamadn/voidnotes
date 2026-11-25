/** One registry for every action. Commands are namespaced by area. */

export interface CommandContext {
	vaultOpen: boolean
	hasNote: boolean
	hasSelection: boolean
	noteCount: number
	canEdit: boolean
	paletteOpen: boolean
}

export interface Command {
	id: string
	title: string
	category: string
	/** Disabled commands stay in the registry but cannot be run. */
	when?: (context: CommandContext) => boolean
	run: () => void | Promise<void>
}

const registry = new Map<string, Command>()

export function registerCommands(commands: Command[]): () => void {
	for (const command of commands) registry.set(command.id, command)
	return () => {
		for (const command of commands) {
			if (registry.get(command.id) === command) registry.delete(command.id)
		}
	}
}

export function getCommand(id: string): Command | undefined {
	return registry.get(id)
}

export function isEnabled(command: Command, context: CommandContext): boolean {
	return command.when ? command.when(context) : true
}

export function listCommands(context?: CommandContext): Command[] {
	const all = [...registry.values()]
	return context ? all.filter((command) => isEnabled(command, context)) : all
}

export async function runCommand(id: string, context: CommandContext): Promise<boolean> {
	const command = registry.get(id)
	if (!command || !isEnabled(command, context)) return false
	await command.run()
	return true
}

const RECENT_KEY = 'voidnotes.recent-commands'

export function recentCommands(): string[] {
	if (typeof localStorage === 'undefined') return []
	try {
		const value: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
		return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
	} catch {
		return []
	}
}

export function recordRecent(id: string): void {
	if (typeof localStorage === 'undefined') return
	const next = [id, ...recentCommands().filter((other) => other !== id)].slice(0, 8)
	try {
		localStorage.setItem(RECENT_KEY, JSON.stringify(next))
	} catch {
		// private mode — recency is a nicety, not a requirement
	}
}
