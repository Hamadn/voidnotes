/**
 * Keystroke parsing and scope resolution, shared by main (file management)
 * and renderer (dispatch). A keymap is selector → keystroke → command id.
 * `mod` is Cmd on macOS and Ctrl elsewhere; `unset!` cancels an inherited
 * binding from an outer scope.
 */
export type Keymap = Record<string, Record<string, string>>

export const DEFAULT_KEYMAP: Keymap = {
	body: {
		'mod-shift-p': 'palette:toggle',
		'mod-p': 'palette:notes',
		'mod-shift-b': 'palette:notebooks',
		'mod-shift-t': 'palette:tags',
		'mod-shift-k': 'palette:keybindings',
		'mod-shift-h': 'history:show',
		'mod-shift-n': 'note:new',
		'mod-shift-f': 'notes:search',
		'mod-d': 'view:toggle-preview',
		'mod-j': 'notes:select-next',
		'mod-k': 'notes:select-prev',
		'mod-alt-n': 'window:new-window',
		'mod-shift-alt-n': 'note:new-in-window',
		'alt-left': 'navigation:back',
		'alt-right': 'navigation:forward',
		'mod-f': 'editor:find',
		'mod-,': 'app:preferences',
		'mod-shift-d': 'view:distraction-free',
		'mod-ctrl-1': 'note:status-none',
		'mod-ctrl-2': 'note:status-active',
		'mod-ctrl-3': 'note:status-on-hold',
		'mod-ctrl-4': 'note:status-completed',
		'mod-ctrl-5': 'note:status-dropped'
	},
	'.cm-editor .cm-scroller': {
		// CodeMirror owns these keys while the caret is in the editor
		'mod-alt-n': 'unset!',
		'mod-j': 'unset!',
		'mod-k': 'unset!'
	},
	'.palette input': {
		'mod-shift-p': 'unset!'
	},
	'.cm-editor.table-editor-active .cm-scroller': {
		tab: 'table-editor:next-cell',
		'shift-tab': 'table-editor:previous-cell',
		enter: 'table-editor:next-row',
		'mod-enter': 'table-editor:escape',
		'mod-left': 'table-editor:move-left',
		'mod-right': 'table-editor:move-right',
		'mod-up': 'table-editor:move-up',
		'mod-down': 'table-editor:move-down',
		'mod-alt-left': 'table-editor:align-left',
		'mod-alt-right': 'table-editor:align-right',
		'mod-alt-up': 'table-editor:align-center',
		'mod-alt-down': 'table-editor:align-none',
		'mod-alt-shift-up': 'table-editor:move-row-up',
		'mod-alt-shift-down': 'table-editor:move-row-down',
		'mod-alt-shift-left': 'table-editor:move-column-left',
		'mod-alt-shift-right': 'table-editor:move-column-right',
		'mod-alt-backspace': 'table-editor:delete-column',
		'alt-enter': 'table-editor:insert-row'
	}
}

const MOD_ORDER = ['ctrl', 'alt', 'shift', 'meta'] as const

function platform(): string {
	const g = globalThis as {
		process?: { platform?: string }
		navigator?: { platform?: string; userAgent?: string }
	}
	return g.process?.platform ?? g.navigator?.platform ?? g.navigator?.userAgent ?? ''
}

export function isMac(): boolean {
	return /darwin|mac|iphone|ipad/i.test(platform())
}

/** Canonical form: modifiers in a fixed order, then the key. */
export function normalizeKeystroke(stroke: string): string {
	const mods = new Set<string>()
	let key = ''
	for (const raw of stroke.toLowerCase().split(/[+-]/)) {
		const part = raw.trim()
		if (!part) continue
		switch (part) {
			case 'mod':
				mods.add(isMac() ? 'meta' : 'ctrl')
				break
			case 'cmd':
			case 'command':
			case 'meta':
				mods.add('meta')
				break
			case 'ctrl':
			case 'control':
				mods.add('ctrl')
				break
			case 'alt':
			case 'option':
				mods.add('alt')
				break
			case 'shift':
				mods.add('shift')
				break
			default:
				key = part
		}
	}
	const ordered = MOD_ORDER.filter((mod) => mods.has(mod))
	return [...ordered, key].join('+')
}

const KEY_ALIASES: Record<string, string> = {
	' ': 'space',
	'+': 'plus',
	'-': 'minus',
	escape: 'esc',
	arrowup: 'up',
	arrowdown: 'down',
	arrowleft: 'left',
	arrowright: 'right',
	delete: 'backspace',
	enter: 'enter',
	return: 'enter'
}

/** Turn a DOM keyboard event into the same canonical form. */
export function strokeFromEvent(event: {
	key: string
	ctrlKey: boolean
	altKey: boolean
	shiftKey: boolean
	metaKey: boolean
}): string {
	const parts: string[] = []
	if (event.ctrlKey) parts.push('ctrl')
	if (event.altKey) parts.push('alt')
	if (event.shiftKey) parts.push('shift')
	if (event.metaKey) parts.push('meta')
	const lower = event.key.toLowerCase()
	parts.push(KEY_ALIASES[lower] ?? lower)
	return normalizeKeystroke(parts.join('+'))
}

/** Human-readable form for the palette and keybinding reference. */
export function formatKeystroke(stroke: string): string {
	const parts = normalizeKeystroke(stroke).split('+')
	const labels: Record<string, string> = {
		ctrl: isMac() ? '⌃' : 'Ctrl',
		alt: isMac() ? '⌥' : 'Alt',
		shift: isMac() ? '⇧' : 'Shift',
		meta: isMac() ? '⌘' : 'Meta',
		plus: '+',
		minus: '-'
	}
	return parts
		.map((part) => labels[part] ?? (part.length === 1 ? part.toUpperCase() : part))
		.join(isMac() ? '' : '+')
}

/**
 * Resolve a stroke against matched selectors, outermost first. A later real
 * binding overrides an earlier one; `unset!` clears what was inherited.
 */
export function resolveCommand(
	keymap: Keymap,
	stroke: string,
	matchedSelectors: string[]
): string | null {
	const wanted = normalizeKeystroke(stroke)
	let found: string | null = null
	for (const selector of matchedSelectors) {
		const bindings = keymap[selector]
		if (!bindings) continue
		for (const [key, command] of Object.entries(bindings)) {
			if (normalizeKeystroke(key) !== wanted) continue
			found = command === 'unset!' ? null : command
		}
	}
	return found
}

/** Every scope that binds a command id, in keymap order. */
export function bindingsFor(
	keymap: Keymap,
	commandId: string
): Array<{ selector: string; stroke: string }> {
	const out: Array<{ selector: string; stroke: string }> = []
	for (const [selector, bindings] of Object.entries(keymap)) {
		for (const [stroke, command] of Object.entries(bindings)) {
			if (command === commandId) out.push({ selector, stroke })
		}
	}
	return out
}

const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

/** Validate a parsed keymap: every scope maps string keys to string ids. */
export function parseKeymap(text: string): Keymap {
	const parsed: unknown = JSON.parse(text)
	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
		throw new Error('keymap must be an object of scopes')
	}
	const out: Keymap = Object.create(null) as Keymap
	for (const [selector, bindings] of Object.entries(parsed)) {
		if (UNSAFE_KEYS.has(selector)) throw new Error(`unsafe scope name: ${selector}`)
		if (typeof bindings !== 'object' || bindings === null || Array.isArray(bindings)) {
			throw new Error(`scope ${selector} must be an object`)
		}
		const scope: Record<string, string> = Object.create(null) as Record<string, string>
		for (const [stroke, command] of Object.entries(bindings as Record<string, unknown>)) {
			if (UNSAFE_KEYS.has(stroke)) throw new Error(`unsafe stroke name: ${stroke}`)
			if (typeof command !== 'string') throw new Error(`${selector} ${stroke} must map to a command`)
			scope[stroke] = command
		}
		out[selector] = scope
	}
	return out
}
