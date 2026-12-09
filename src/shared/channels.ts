/** The complete IPC contract, shared by main, preload and the parity test. */
export const IPC_INVOKE_CHANNELS = [
	'settings:get', 'settings:path', 'settings:update', 'settings:reset',
	'windows:open', 'app:choose-directory', 'app:open-config',
	'vault:get', 'vault:choose', 'vault:meta', 'vault:meta:write',
	'keymap:get', 'keymap:path', 'keymap:reset',
	'packages:path', 'packages:list', 'packages:load', 'packages:install', 'packages:uninstall',
	'themes:list', 'themes:import',
	'notes:list', 'notes:listTrash', 'notes:listTemplates', 'notes:search', 'notes:read', 'notes:corrupt',
	'notes:write', 'notes:create', 'notes:fromTemplate', 'notes:applyTemplate', 'notes:plan',
	'notes:trash', 'notes:restore', 'notes:emptyTrash', 'notes:update', 'notes:rename',
	'notes:duplicate', 'notes:move', 'notes:setPinned',
	'export:note', 'export:vault', 'import:notes',
	'images:save', 'images:read', 'images:choose',
	'history:status', 'history:init', 'history:commits', 'history:dirty', 'history:diff',
	'history:show', 'history:restore', 'history:snapshot',
	'drafts:save', 'drafts:list', 'drafts:read', 'drafts:clear',
	'backups:create', 'backups:list', 'backups:restore', 'app:diagnostics'
] as const

export const IPC_EVENTS = [
	'keymap:changed', 'packages:changed', 'server:error', 'vault:changed'
] as const

export type InvokeChannel = (typeof IPC_INVOKE_CHANNELS)[number]
export type EventChannel = (typeof IPC_EVENTS)[number]

export function isInvokeChannel(value: string): value is InvokeChannel {
	return (IPC_INVOKE_CHANNELS as readonly string[]).includes(value)
}

export function isEventChannel(value: string): value is EventChannel {
	return (IPC_EVENTS as readonly string[]).includes(value)
}
