import { z } from 'zod'
import { NOTE_STATUSES, SORT_ORDERS, TAG_COLORS, VIEW_MODES } from './types'

/** Every field is optional because the renderer sends partial patches. */
export const SettingsPatch = z.object({
	schemaVersion: z.number().int().min(0).optional(),
	errorReporting: z.boolean().optional(),
	vaultPath: z.string().optional(),
	window: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional(),
	windows: z.record(z.string(), z.object({
		bounds: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
		simple: z.boolean().optional()
	})).optional(),
	appearance: z.enum(['system', 'dark', 'light']).optional(),
	viewMode: z.enum(VIEW_MODES).optional(),
	sort: z.enum(SORT_ORDERS).optional(),
	editor: z.object({
		lineNumbers: z.boolean(), lineWrapping: z.boolean(), readableLineLength: z.boolean(),
		scrollPastEnd: z.boolean(), showInvisibles: z.boolean(), styleActiveLine: z.boolean(),
		highlightTrailingWhitespace: z.boolean(), tabSize: z.number(), indentUnit: z.number(),
		fontFamily: z.string(), fontSize: z.number(), fontWeight: z.string(),
		lineHeight: z.number(), cursorScrollMargin: z.number(), spellcheck: z.boolean(),
		inlineImages: z.boolean(), toolbarHidden: z.boolean()
	}).partial().optional(),
	preview: z.object({ fontSize: z.number(), scrollPastEnd: z.boolean() }).partial().optional(),
	markdown: z.object({ bullet: z.string(), wrapping: z.enum(['wrap', 'prose']) }).partial().optional(),
	theme: z.string().optional(),
	disabledPackages: z.array(z.string()).optional(),
	localServer: z.object({
		enabled: z.boolean().optional(),
		port: z.number().int().min(1).max(65535).optional(),
		bind: z.enum(['127.0.0.1', '::1', '::ffff:127.0.0.1']).optional(),
		username: z.string().optional(),
		password: z.string().optional(),
		requireEncryption: z.boolean().optional()
	}).optional()
}).strict()

const FRONTMATTER_VALUE = z.union([
	z.string(), z.number(), z.boolean(), z.null(), z.undefined(), z.array(z.string())
])

/** Frontmatter patches accept only YAML-safe primitives and reject prototype keys. */
/** Window startup options crossing the privileged IPC bridge. */
export const WindowOptionsPatch = z.object({
	notePath: z.string().optional(),
	newNote: z.boolean().optional(),
	simple: z.boolean().optional(),
	viewMode: z.enum(VIEW_MODES).optional(),
	slot: z.number().int().min(0).optional()
}).strict()

export const FrontmatterPatch = z.unknown()
	.superRefine((input, ctx) => {
		if (!input || typeof input !== 'object' || Array.isArray(input)) {
			ctx.addIssue({ code: 'custom', message: 'frontmatter patch must be an object' })
			return
		}
		// Check the input: a parsed record would already have lost __proto__.
		for (const key of Object.keys(input)) {
			if (key === '__proto__' || key === 'prototype' || key === 'constructor') {
				ctx.addIssue({ code: 'custom', message: `unsafe frontmatter key: ${key}` })
			}
		}
	})
	.pipe(z.record(z.string(), FRONTMATTER_VALUE))

function isSafeRelativePath(value: string): boolean {
	if (value.includes('\0') || /^[\\/]/.test(value)) return false
	if (/^[a-zA-Z]:[\\/]/.test(value)) return false
	return !value.replace(/\\/g, '/').split('/').includes('..')
}

/** Vault-relative path: reject `..` with either separator, and absolute paths. */
export const NotePath = z.string().min(1).refine(isSafeRelativePath, {
	message: 'note path must be vault-relative and must not contain ..'
})

/** Notebook directory: '' means the vault root; dot-folders (.trash, .vault…) are never notebooks. */
function isSafeNotebookPath(value: string): boolean {
	return value === ''
		|| (isSafeRelativePath(value) && !value.replace(/\\/g, '/').split('/').some((part) => part.startsWith('.')))
}

export const NotebookPath = z.string().refine(isSafeNotebookPath, {
	message: 'notebook must be vault-relative, without .. or dot-folders'
})

/** One parser for every frontmatter write surface (IPC and HTTP). */
export function parseFrontmatterPatch(raw: unknown): Record<string, unknown> {
	return FrontmatterPatch.parse(raw) as Record<string, unknown>
}

export const MetaKind = z.enum(['tags', 'notebooks'])
export const MetaValues = z.record(z.string(), z.string())

/** Tag names are single YAML scalars: no separators, no leading dot. */
export const TagName = z.string().min(1).max(64).refine(
	(value) => !/[\\/\r\n\t]/.test(value) && !value.startsWith('.') && value.trim() === value,
	{ message: 'tag name must be a single non-empty word or phrase' }
)

export const TagColorSchema = z.enum(TAG_COLORS)

/** Exact-string edits applied atomically to a note body on the server. */
export const ExactEdits = z.object({
	edits: z.array(z.object({
		old_string: z.string().min(1),
		new_string: z.string()
	})).min(1)
}).strict()

export const NOTE_BATCH_ACTIONS = ['trash', 'pin', 'unpin', 'move', 'status', 'tag', 'untag'] as const

/** One batch request applies a single action to every listed note. */
export const NoteBatch = z.object({
	paths: z.array(NotePath).min(1),
	action: z.enum(NOTE_BATCH_ACTIONS),
	value: z.string().optional()
}).strict().superRefine((batch, ctx) => {
	const needsValue = batch.action === 'move' || batch.action === 'status' || batch.action === 'tag' || batch.action === 'untag'
	if (needsValue && !batch.value) {
		ctx.addIssue({ code: 'custom', path: ['value'], message: `${batch.action} requires a value` })
	}
	if (batch.action === 'move' && batch.value !== undefined && !isSafeNotebookPath(batch.value)) {
		ctx.addIssue({ code: 'custom', path: ['value'], message: 'invalid notebook path' })
	}
	if (batch.action === 'status' && batch.value !== undefined && !(NOTE_STATUSES as readonly string[]).includes(batch.value)) {
		ctx.addIssue({ code: 'custom', path: ['value'], message: 'unknown note status' })
	}
})

/** Validate an IPC string argument instead of coercing arbitrary values. */
export function asString(value: unknown): string {
	return z.string().parse(value)
}
