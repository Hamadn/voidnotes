import { Compartment, EditorState, Prec, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state'
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { Decoration, EditorView, ViewPlugin, WidgetType, highlightActiveLine, highlightSpecialChars, keymap, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { markdown, markdownKeymap } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { tags as t } from '@lezer/highlight'
import { basicSetup } from 'codemirror'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { NOTE_STATUSES, type EditorPreferences, type NoteMeta } from '../../shared/types'
import { diffReplace, flipTask } from '../../shared/text'
import {
	alertEdit,
	blockEdit,
	continuationPrefix,
	headingEdit,
	hrEdit,
	indentEdit,
	linkEdit,
	prefixEdit,
	quoteEdit,
	setImageWidth,
	tableEdit,
	wrapEdit,
	type Edit
} from './format'
import { findImages } from './inline-images'
import { runTableCommand, tableExtensions } from './table'

const SAVE_DEBOUNCE_MS = 400
const DRAFT_DEBOUNCE_MS = 150

const editorTheme = EditorView.theme({
	'&': { backgroundColor: 'transparent', color: 'var(--vn-text-primary)', height: '100%' },
	'.cm-scroller': { overflow: 'auto', fontFamily: 'var(--vn-font-mono)', padding: '0.5rem 0.75rem' },
	'&.cm-focused': { outline: '1px solid var(--vn-focus-ring)', outlineOffset: '-1px' },
	'.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--vn-accent)' },
	'&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
		backgroundColor: 'var(--vn-bg-selected)'
	},
	'.cm-activeLine': { backgroundColor: 'var(--vn-bg-tertiary)' },
	'.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'var(--vn-text-faint)' }
})

const markdownHighlight = HighlightStyle.define([
	{ tag: t.heading1, color: 'var(--vn-syntax-heading)', fontSize: '1.5em', fontWeight: 'bold' },
	{ tag: t.heading2, color: 'var(--vn-syntax-heading)', fontSize: '1.3em', fontWeight: 'bold' },
	{ tag: t.heading3, color: 'var(--vn-syntax-heading)', fontSize: '1.15em', fontWeight: 'bold' },
	{ tag: [t.heading4, t.heading5, t.heading6], color: 'var(--vn-syntax-heading)', fontWeight: 'bold' },
	{ tag: t.strong, fontWeight: 'bold' },
	{ tag: t.emphasis, fontStyle: 'italic' },
	{ tag: t.strikethrough, textDecoration: 'line-through' },
	{ tag: t.link, color: 'var(--vn-syntax-link)' },
	{ tag: t.url, color: 'var(--vn-syntax-url)' },
	{ tag: t.monospace, color: 'var(--vn-syntax-code)' },
	{ tag: [t.processingInstruction, t.meta], color: 'var(--vn-syntax-meta)' },
	{ tag: t.quote, color: 'var(--vn-syntax-quote)', fontStyle: 'italic' }
])

const showInstructionsEffect = StateEffect.define<boolean>()
const showInstructionsField = StateField.define<boolean>({
	create: () => false,
	update: (value, transaction) => {
		for (const effect of transaction.effects) {
			if (effect.is(showInstructionsEffect)) return effect.value
		}
		return value
	}
})

function instructionDecorations(state: EditorState): DecorationSet {
	if (state.field(showInstructionsField)) return Decoration.none
	const marks = []
	let inside = false
	for (let number = 1; number <= state.doc.lines; number++) {
		const line = state.doc.line(number)
		const text = line.text
		if (/^>\s*#\s*!(Instructions|Example)/i.test(text)) {
			inside = true
		}
		if (inside) {
			// Line decorations must be zero-length, at the line's start.
			marks.push(Decoration.line({ class: 'vn-instruction-line' }).range(line.from, line.from))
			if (!text.trim().startsWith('>')) inside = false
		}
	}
	return Decoration.set(marks, true)
}

const instructionPlugin = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet
		constructor(view: EditorView) {
			this.decorations = instructionDecorations(view.state)
		}
		update(update: { docChanged: boolean; state: EditorState; transactions: readonly { effects: readonly StateEffect<unknown>[] }[] }): void {
			if (update.docChanged || update.transactions.some((tr) => tr.effects.some((e) => e.is(showInstructionsEffect)))) {
				this.decorations = instructionDecorations(update.state)
			}
		}
	},
	{ decorations: (plugin) => plugin.decorations }
)

function trailingSpaceDecorations(view: EditorView): DecorationSet {
	const marks = []
	for (const { from, to } of view.visibleRanges) {
		const text = view.state.doc.sliceString(from, to)
		const regex = /[ \t]+$/gm
		for (const match of text.matchAll(regex)) {
			const at = from + (match.index ?? 0)
			marks.push(Decoration.mark({ class: 'vn-trailing-space' }).range(at, at + match[0].length))
		}
	}
	return Decoration.set(marks, true)
}

const trailingSpacePlugin = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet
		constructor(view: EditorView) {
			this.decorations = trailingSpaceDecorations(view)
		}
		update(update: { docChanged: boolean; viewportChanged: boolean; view: EditorView }): void {
			if (update.docChanged || update.viewportChanged) this.decorations = trailingSpaceDecorations(update.view)
		}
	},
	{ decorations: (plugin) => plugin.decorations }
)

const loadedImages = StateEffect.define<{ src: string; url: string }>()
const imageUrlField = StateField.define<Map<string, string>>({
	create: () => new Map(),
	update(value, transaction) {
		let next = value
		for (const effect of transaction.effects) {
			if (effect.is(loadedImages)) {
				next = new Map(next)
				next.set(effect.value.src, effect.value.url)
			}
		}
		return next
	}
})

class ImageWidget extends WidgetType {
	constructor(
		readonly src: string,
		readonly url: string,
		readonly alt: string,
		readonly width?: number
	) {
		super()
	}

	eq(other: ImageWidget): boolean {
		return other.url === this.url && other.alt === this.alt && other.width === this.width
	}

	toDOM(): HTMLElement {
		const image = document.createElement('img')
		image.src = this.url
		image.alt = this.alt
		image.className = 'vn-inline-image'
		image.dataset['vnSrc'] = this.src
		if (this.width) image.style.width = `${this.width}px`
		return image
	}
}

const pendingImages = new Set<string>()

/** Render markdown images as widgets when the inlineImages preference is on. */
function inlineImageExtensions(path: string): Extension[] {
	return [
		imageUrlField,
		ViewPlugin.fromClass(class {
			decorations: DecorationSet

			constructor(view: EditorView) {
				this.decorations = this.build(view)
			}

			update(update: ViewUpdate): void {
				if (
					update.docChanged ||
					update.viewportChanged ||
					update.transactions.some((transaction) =>
						transaction.effects.some((effect) => effect.is(loadedImages))
					)
				) {
					this.decorations = this.build(update.view)
				}
			}

			build(view: EditorView): DecorationSet {
				const builder = new RangeSetBuilder<Decoration>()
				const cache = view.state.field(imageUrlField)
				const text = view.state.doc.toString()
				const ranges = view.visibleRanges
				const missing: string[] = []
				const images = findImages(
					text,
					ranges[0]?.from ?? 0,
					ranges[ranges.length - 1]?.to ?? text.length
				)
				for (const image of images) {
					const url = cache.get(image.src)
					if (!url) {
						if (!pendingImages.has(image.src)) {
							pendingImages.add(image.src)
							missing.push(image.src)
						}
						continue
					}
					builder.add(image.from, image.to, Decoration.replace({
						widget: new ImageWidget(image.src, url, image.alt, image.width)
					}))
				}
				if (missing.length > 0) {
					queueMicrotask(() => {
						void Promise.all(missing.map(async (src) => {
							try {
								const { mime, base64 } = await window.voidnotes.images.read(path, src)
								return { src, url: `data:${mime};base64,${base64}` }
							} catch {
								pendingImages.delete(src)
								return { src, url: '' }
							}
						})).then((results) => {
							for (const result of results) pendingImages.delete(result.src)
							const effects = results
								.filter((result) => result.url)
								.map((result) => loadedImages.of(result))
							if (effects.length > 0) {
								try {
									view.dispatch({ effects })
								} catch {
									// the editor was replaced while the image was loading
								}
							}
						})
					})
				}
				return builder.finish()
			}
		}, { decorations: (plugin) => plugin.decorations })
	]
}

function preferenceExtensions(prefs: EditorPreferences, path: string): Extension[] {
	const extensions: Extension[] = [
		EditorState.tabSize.of(prefs.tabSize),
		indentUnit.of(prefs.indentUnit > 0 ? ' '.repeat(prefs.indentUnit) : '\t'),
		EditorView.contentAttributes.of({ spellcheck: String(prefs.spellcheck) })
	]
	if (prefs.lineWrapping) extensions.push(EditorView.lineWrapping)
	if (prefs.styleActiveLine) extensions.push(highlightActiveLine())
	if (prefs.showInvisibles) extensions.push(highlightSpecialChars())
	if (prefs.highlightTrailingWhitespace) extensions.push(trailingSpacePlugin)
	if (prefs.scrollPastEnd) {
		extensions.push(EditorView.theme({ '& .cm-scroller': { paddingBottom: '40vh' } }))
	}
	if (prefs.readableLineLength) {
		extensions.push(EditorView.theme({ '& .cm-content': { maxWidth: '72ch', margin: '0 auto' } }))
	}
	extensions.push(
		EditorView.theme({
			'&': {
				fontSize: `${prefs.fontSize}px`,
				fontFamily: prefs.fontFamily || 'var(--vn-font-mono)',
				fontWeight: prefs.fontWeight,
				lineHeight: String(prefs.lineHeight)
			},
			'& .cm-content': { paddingBottom: `${prefs.cursorScrollMargin}px` }
		})
	)
	if (prefs.inlineImages) extensions.push(...inlineImageExtensions(path))
	return extensions
}

/** Imperative handle for the preview and the app to reach into the source. */
export interface EditorApi {
	selection: () => { from: number; to: number; doc: string } | null
	replaceRange: (from: number, to: number, text: string) => void
	flipTask: (index: number) => void
	tableCommand: (id: string) => void
	insertImage: () => void
	setImageWidth: (src: string, width: number) => void
	focusFind: (query?: string) => void
	getScrollRatio: () => number
	setScrollRatio: (ratio: number) => void
	/** True while a save is still in flight (including after a note switch). */
	hasPending: () => boolean
	/** Flush the pending save; resolves when no write is in flight. */
	flush: () => Promise<void>
}

interface EditorProps {
	path: string
	note: NoteMeta | null
	allTags: string[]
	notebooks: string[]
	prefs: EditorPreferences
	bullet: string
	showInstructions: boolean
	onSaved: () => void
	onFrontmatter: () => void
	onMoveNote: (notebook: string) => void
	onError: (message: string) => void
	onBodyChange: (body: string) => void
	onDirtyChange: (dirty: boolean) => void
	onSavingChange: (saving: boolean) => void
	apiRef?: RefObject<EditorApi | null>
}

interface FindMatch {
	from: number
	to: number
}

function findMatches(doc: string, query: string, sensitive: boolean, regex: boolean): FindMatch[] {
	if (!query) return []
	let matcher: RegExp
	try {
		const source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
		matcher = new RegExp(source, sensitive ? 'g' : 'gi')
	} catch {
		return []
	}
	const out: FindMatch[] = []
	for (const match of doc.matchAll(matcher)) {
		if (out.length >= 1000) break
		out.push({ from: match.index ?? 0, to: (match.index ?? 0) + match[0].length })
	}
	return out
}

function insertImageMarkdown(view: EditorView, url: string, name: string, from?: number, to?: number): void {
	const range = view.state.selection.main
	const start = from ?? range.from
	const end = to ?? range.to
	const alt = (name.replace(/\.[^.]+$/, '').replace(/[\[\]\r\n]/g, ' ') || 'image').trim()
	const markdown = `![${alt}](${url})`
	view.dispatch({
		changes: { from: start, to: end, insert: markdown },
		selection: { anchor: start + markdown.length }
	})
}

/**
 * CodeMirror 6 markdown editor. Edits the note body only — frontmatter is
 * preserved by main. The chrome above it (title, notebook, tags, status,
 * toolbar, find) writes frontmatter through the same IPC surface.
 */
export function Editor({
	path,
	note,
	allTags,
	notebooks,
	prefs,
	bullet,
	showInstructions,
	onSaved,
	onFrontmatter,
	onMoveNote,
	onError,
	onBodyChange,
	onDirtyChange,
	onSavingChange,
	apiRef
}: EditorProps): React.JSX.Element {
	const hostRef = useRef<HTMLDivElement | null>(null)
	const viewRef = useRef<EditorView | null>(null)
	const prefsCompartment = useRef(new Compartment())
	const dirtyRef = useRef(false)
	const externalRef = useRef(false)
	const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const pathRef = useRef(path)
	const saveRef = useRef<() => Promise<void>>(async () => {})
	const flushRef = useRef<() => Promise<void>>(async () => {})
	const pendingSaveRef = useRef<Promise<void> | null>(null)
	const unmountingRef = useRef(false)
	const handlersRef = useRef({ onSaved, onError, onBodyChange, onFrontmatter, onDirtyChange, onSavingChange })
	const insertImageRef = useRef<(file: File, at?: number) => Promise<void>>(async () => {})
	const [title, setTitle] = useState(note?.title ?? '')
	const [tags, setTags] = useState<string[]>(note?.tags ?? [])
	const [tagDraft, setTagDraft] = useState('')
	const [findOpen, setFindOpen] = useState(false)
	const [findQuery, setFindQuery] = useState('')
	const [replaceText, setReplaceText] = useState('')
	const [caseSensitive, setCaseSensitive] = useState(false)
	const [useRegex, setUseRegex] = useState(false)
	const [matchIndex, setMatchIndex] = useState(0)
	const [docText, setDocText] = useState('')
	const [conflict, setConflict] = useState(false)
	/** Body version this buffer is based on; null until the body has loaded. */
	const bodyHashRef = useRef<string | null>(null)
	/** "Keep my version" writes without a version check. */
	const forceRef = useRef(false)

	useEffect(() => {
		handlersRef.current = { onSaved, onError, onBodyChange, onFrontmatter, onDirtyChange, onSavingChange }
	}, [onSaved, onError, onBodyChange, onFrontmatter, onDirtyChange, onSavingChange])

	useEffect(() => {
		insertImageRef.current = async (file, at) => {
			const view = viewRef.current
			if (!view) return
			try {
				const bytes = new Uint8Array(await file.arrayBuffer())
				const saved = await window.voidnotes.images.save(pathRef.current, bytes, file.type)
				insertImageMarkdown(view, saved.url, file.name, at, at)
			} catch (error) {
				handlersRef.current.onError(String(error))
			}
		}
	}, [])

	async function insertFromPicker(): Promise<void> {
		const view = viewRef.current
		if (!view) return
		try {
			const saved = await window.voidnotes.images.choose(pathRef.current)
			if (saved) insertImageMarkdown(view, saved.url, 'image')
		} catch (error) {
			handlersRef.current.onError(String(error))
		}
	}

	useEffect(() => {
		if (!hostRef.current) return
		const view = new EditorView({
			parent: hostRef.current,
			state: EditorState.create({
				doc: '',
				extensions: [
					basicSetup,
					markdown({ codeLanguages: languages }),
					Prec.high(keymap.of(markdownKeymap)),
					Prec.high(
						keymap.of([
							{
								key: 'Enter',
								run: (target) => {
									const line = target.state.doc.lineAt(target.state.selection.main.head)
									const prefix = continuationPrefix(line.text)
									if (!prefix) return false
									target.dispatch({
										changes: { from: target.state.selection.main.head, insert: `\n${prefix}` },
										selection: { anchor: target.state.selection.main.head + prefix.length + 1 }
									})
									return true
								}
							},
							{
								key: 'Tab',
								run: (target) =>
									applyEditTo(
										target,
										indentEdit(target.state.doc.toString(), target.state.selection.main.from, target.state.selection.main.to, false)
									)
							},
							{
								key: 'Shift-Tab',
								run: (target) =>
									applyEditTo(
										target,
										indentEdit(target.state.doc.toString(), target.state.selection.main.from, target.state.selection.main.to, true)
									)
							}
						])
					),
					syntaxHighlighting(markdownHighlight),
					editorTheme,
					showInstructionsField,
					instructionPlugin,
					...tableExtensions(),
					prefsCompartment.current.of(preferenceExtensions(prefs, path)),
					EditorView.domEventHandlers({
						paste(event, target) {
							const image = [...(event.clipboardData?.items ?? [])].find(
								(item) => item.kind === 'file' && item.type.startsWith('image/')
							)
							const file = image?.getAsFile()
							if (file) {
								event.preventDefault()
								void insertImageRef.current(file)
								return true
							}
							const selected = target.state.sliceDoc(
								target.state.selection.main.from,
								target.state.selection.main.to
							)
							const text = event.clipboardData?.getData('text/plain') ?? ''
							if (selected && /^https?:\/\/\S+$/.test(text)) {
								event.preventDefault()
								const edit = linkEdit(target.state.doc.toString(), target.state.selection.main.from, target.state.selection.main.to, text)
								applyEditTo(target, edit)
								return true
							}
							return false
						},
						dragover(event) {
							if ([...(event.dataTransfer?.types ?? [])].includes('Files')) event.preventDefault()
							return false
						},
						drop(event, target) {
							const files = [...(event.dataTransfer?.files ?? [])].filter(
								(file) => file.type.startsWith('image/')
							)
							if (files.length === 0) return false
							event.preventDefault()
							const at = target.posAtCoords({ x: event.clientX, y: event.clientY }) ?? target.state.selection.main.from
							void (async () => {
								for (const file of files) await insertImageRef.current(file, at)
							})()
							return true
						}
					}),
					EditorView.updateListener.of((update) => {
						if (externalRef.current || !update.docChanged) return
						dirtyRef.current = true
						handlersRef.current.onDirtyChange(true)
						handlersRef.current.onBodyChange(update.state.doc.toString())
						setDocText(update.state.doc.toString())
						if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
						saveTimerRef.current = setTimeout(() => void flushRef.current(), SAVE_DEBOUNCE_MS)
				// Journal the buffer before the save debounce so a renderer kill
				// cannot lose the last keystrokes. Capture the path now: switching
				// notes before the timer fires must not mislabel the draft.
				const notePath = pathRef.current
				const draftBody = update.state.doc.toString()
				if (draftTimerRef.current) clearTimeout(draftTimerRef.current)
				draftTimerRef.current = setTimeout(() => {
					void window.voidnotes.drafts.save(notePath, draftBody)
						.catch((err) => handlersRef.current.onError(String(err)))
				}, DRAFT_DEBOUNCE_MS)
					})
				]
			})
		})
		viewRef.current = view

		return () => {
			unmountingRef.current = true
			if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
			if (draftTimerRef.current) clearTimeout(draftTimerRef.current)
			if (dirtyRef.current) void flushRef.current()
			view.destroy()
			viewRef.current = null
			if (apiRef) apiRef.current = null
		}
		// one EditorView per mount; the parent remounts on note switch
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [])

	useEffect(() => {
		saveRef.current = async () => {
			if (!dirtyRef.current || !viewRef.current) return
			// Capture the text now: an unmount destroys the view while a slow
			// version read is still in flight.
			const current = viewRef.current.state.doc.toString()
			const force = forceRef.current
			let expected = force ? undefined : bodyHashRef.current
			try {
				if (expected === null) {
					// Left before the body arrived. Learn the version now, but only
					// adopt a blank note: writing over content we never showed would
					// destroy it.
					const content = await window.voidnotes.notes.read(pathRef.current)
					if (content.body.trim() !== '') {
						forceRef.current = false
						if (unmountingRef.current) {
							handlersRef.current.onError('This note changed on disk; pending edits were not saved.')
						} else {
							setConflict(true)
							handlersRef.current.onDirtyChange(true)
						}
						return
					}
					bodyHashRef.current = content.bodyHash
					expected = content.bodyHash
				}
				const result = await window.voidnotes.notes.write(pathRef.current, current, expected)
				forceRef.current = false
				if (!result.ok) {
					if (unmountingRef.current) {
						// A conflict banner on a dying component is invisible; surface
						// the loss through the app-level error channel instead.
						handlersRef.current.onError('This note changed on disk; pending edits were not saved.')
					} else {
						setConflict(true)
						handlersRef.current.onDirtyChange(true)
					}
					return
				}
				bodyHashRef.current = result.bodyHash
				// The saved body is durable now; any earlier crash draft is stale.
				await window.voidnotes.drafts.clear(pathRef.current).catch((err: unknown) => {
					handlersRef.current.onError(String(err))
				})
				dirtyRef.current = false
				setConflict(false)
				handlersRef.current.onDirtyChange(false)
				handlersRef.current.onSaved()
			} catch (err) {
				forceRef.current = false
				handlersRef.current.onError(String(err))
			}
		}
		// Coalesce debounce, manual saves and unmount flushes into one in-flight
		// promise so callers (and beforeunload) can observe it.
		flushRef.current = () => {
			if (pendingSaveRef.current) return pendingSaveRef.current
			if (!dirtyRef.current || !viewRef.current) return Promise.resolve()
			handlersRef.current.onSavingChange(true)
			const pending = saveRef.current().catch((err: unknown) => {
				handlersRef.current.onError(String(err))
			}).finally(() => {
				pendingSaveRef.current = null
				handlersRef.current.onSavingChange(false)
			})
			pendingSaveRef.current = pending
			return pending
		}
	}, [])

	useEffect(() => {
		viewRef.current?.dispatch({ effects: prefsCompartment.current.reconfigure(preferenceExtensions(prefs, path)) })
	}, [prefs, path])

	useEffect(() => {
		viewRef.current?.dispatch({ effects: showInstructionsEffect.of(showInstructions) })
	}, [showInstructions])

	const replaceDoc = useCallback((body: string): void => {
		const view = viewRef.current
		if (!view) return
		const change = diffReplace(view.state.doc.toString(), body)
		if (!change) return
		externalRef.current = true
		view.dispatch({ changes: change })
		externalRef.current = false
		handlersRef.current.onBodyChange(body)
		setDocText(body)
	}, [])

	useEffect(() => {
		pathRef.current = path
		bodyHashRef.current = null
		dirtyRef.current = false
		handlersRef.current.onDirtyChange(false)
		let cancelled = false
		void window.voidnotes.notes
			.read(path)
			.then((content) => {
				if (cancelled) return
				bodyHashRef.current = content.bodyHash
				// Text typed before the body arrived: a blank note adopts the loaded
				// version and saves; a note with content is left for the user to
				// resolve rather than silently overwritten.
				if (dirtyRef.current) {
					if (content.body.trim() === '') void flushRef.current()
					else setConflict(true)
					return
				}
				dirtyRef.current = false
				handlersRef.current.onDirtyChange(false)
				replaceDoc(content.body)
			})
			.catch((err) => handlersRef.current.onError(String(err)))
		return () => {
			cancelled = true
		}
	}, [path, replaceDoc])

	useEffect(() => {
		const unsubscribe = window.voidnotes.notes.onChanged(() => {
			if (dirtyRef.current) return
			void window.voidnotes.notes
				.read(pathRef.current)
				.then((content) => {
					if (dirtyRef.current) return
					bodyHashRef.current = content.bodyHash
					replaceDoc(content.body)
				})
				.catch(() => {})
		})
		return unsubscribe
	}, [replaceDoc])

	useEffect(() => {
		if (!apiRef) return undefined
		apiRef.current = {
			selection: () => {
				const view = viewRef.current
				if (!view) return null
				return { from: view.state.selection.main.from, to: view.state.selection.main.to, doc: view.state.doc.toString() }
			},
			replaceRange: (from: number, to: number, text: string) =>
				viewRef.current?.dispatch({ changes: { from, to, insert: text } }),
			tableCommand: (id: string) => {
				const view = viewRef.current
				if (view) runTableCommand(view, id)
			},
			insertImage: () => void insertFromPicker(),
			flipTask: (index: number) => {
				const view = viewRef.current
				if (!view) return
				const body = view.state.doc.toString()
				const next = flipTask(body, index)
				if (next === null) return
				const change = diffReplace(body, next)
				if (change) view.dispatch({ changes: change })
			},
			setImageWidth: (src: string, width: number) => {
				const view = viewRef.current
				if (!view) return
				const body = view.state.doc.toString()
				const next = setImageWidth(body, src, width)
				if (!next) return
				const change = diffReplace(body, next)
				if (change) view.dispatch({ changes: change })
			},
			focusFind: (query?: string) => {
				setFindOpen(true)
				if (query !== undefined) setFindQuery(query)
			},
			getScrollRatio: () => {
				const scroller = viewRef.current?.scrollDOM
				if (!scroller) return 0
				const max = scroller.scrollHeight - scroller.clientHeight
				return max > 0 ? scroller.scrollTop / max : 0
			},
			setScrollRatio: (ratio: number) => {
				const scroller = viewRef.current?.scrollDOM
				if (!scroller) return
				scroller.scrollTop = ratio * (scroller.scrollHeight - scroller.clientHeight)
			},
			hasPending: () => pendingSaveRef.current !== null,
			flush: () => flushRef.current()
		}
		return () => {
			apiRef.current = null
		}
	}, [apiRef])

	// Typing stays on the urgent path; the full-document scan follows at a lower
	// priority so a keystroke never has to wait for all matches to recompute.
	// Both the query and the document text are deferred for the same reason.
	const deferredFindQuery = useDeferredValue(findQuery)
	const deferredDocText = useDeferredValue(docText)
	const { matches, regexError } = useMemo(() => {
		if (useRegex && deferredFindQuery) {
			try {
				new RegExp(deferredFindQuery, caseSensitive ? 'g' : 'gi')
			} catch (err) {
				return { matches: [] as FindMatch[], regexError: String(err) }
			}
		}
		return { matches: findMatches(deferredDocText, deferredFindQuery, caseSensitive, useRegex), regexError: '' }
	}, [deferredDocText, deferredFindQuery, caseSensitive, useRegex])

	// The deferred query can shrink the match list after the last keystroke;
	// derive a safe index instead of synchronising state in an effect.
	const currentMatchIndex = matches.length === 0 ? 0 : Math.min(matchIndex, matches.length - 1)

	function applyEdit(edit: Edit | null): void {
		const view = viewRef.current
		if (!view || !edit) return
		applyEditTo(view, edit)
		view.focus()
	}

	function gotoMatch(index: number): void {
		const match = matches[index]
		const view = viewRef.current
		if (!match || !view) return
		view.dispatch({
			selection: { anchor: match.from, head: match.to },
			effects: EditorView.scrollIntoView(match.from, { y: 'center' })
		})
		setMatchIndex(index)
	}

	function replaceOne(): void {
		const view = viewRef.current
		const match = matches[currentMatchIndex]
		if (!view || !match) return
		view.dispatch({ changes: { from: match.from, to: match.to, insert: replaceText } })
	}

	function replaceAll(): void {
		const view = viewRef.current
		if (!view || matches.length === 0) return
		view.dispatch({ changes: matches.map((match) => ({ from: match.from, to: match.to, insert: replaceText })) })
	}

	async function updateFrontmatter(patch: Record<string, unknown>): Promise<void> {
		try {
			// Frontmatter-only writes do not change the body, so the save base stands.
			await window.voidnotes.notes.update(path, patch)
			handlersRef.current.onFrontmatter()
		} catch (err) {
			handlersRef.current.onError(String(err))
		}
	}

	async function addTag(raw: string): Promise<void> {
		const value = raw.trim().replace(/^#/, '')
		if (!value || tags.includes(value)) return
		const next = [...tags, value]
		setTags(next)
		setTagDraft('')
		await updateFrontmatter({ tags: next })
	}

	async function removeTag(tag: string): Promise<void> {
		const next = tags.filter((item) => item !== tag)
		setTags(next)
		await updateFrontmatter({ tags: next })
	}

	const toolbar: Array<{ label: string; title: string; edit: (doc: string, from: number, to: number) => Edit }> = [
		{ label: 'B', title: 'Bold', edit: (d, f, t) => wrapEdit(d, f, t, '**') },
		{ label: 'I', title: 'Italic', edit: (d, f, t) => wrapEdit(d, f, t, '*') },
		{ label: 'S', title: 'Strikethrough', edit: (d, f, t) => wrapEdit(d, f, t, '~~') },
		{ label: '</>', title: 'Inline code', edit: (d, f, t) => wrapEdit(d, f, t, '`') },
		{ label: 'Link', title: 'Link', edit: linkEdit },
		{ label: 'H1', title: 'Heading 1', edit: (d, f, t) => headingEdit(d, f, t, 1) },
		{ label: 'H2', title: 'Heading 2', edit: (d, f, t) => headingEdit(d, f, t, 2) },
		{ label: 'H3', title: 'Heading 3', edit: (d, f, t) => headingEdit(d, f, t, 3) },
		{ label: 'H4', title: 'Heading 4', edit: (d, f, t) => headingEdit(d, f, t, 4) },
		{ label: 'List', title: 'Bulleted list', edit: (d, f, t) => prefixEdit(d, f, t, `${bullet} `) },
		{ label: 'Ordered', title: 'Numbered list', edit: (d, f, t) => prefixEdit(d, f, t, '1. ') },
		{ label: 'Task', title: 'Task list', edit: (d, f, t) => prefixEdit(d, f, t, '- [ ] ') },
		{ label: 'Quote', title: 'Blockquote', edit: quoteEdit },
		{ label: 'Rule', title: 'Horizontal rule', edit: hrEdit },
		{ label: 'Code', title: 'Code block', edit: (d, f, t) => blockEdit(d, f, t, '```', '```') },
		{ label: 'Table', title: 'Table', edit: tableEdit }
	]

	const reloadFromDisk = (): void => {
		void window.voidnotes.notes.read(pathRef.current).then((content) => {
			bodyHashRef.current = content.bodyHash
			replaceDoc(content.body)
			dirtyRef.current = false
			handlersRef.current.onDirtyChange(false)
			setConflict(false)
		}).catch((err) => handlersRef.current.onError(String(err)))
	}

	const keepMine = (): void => {
		forceRef.current = true
		setConflict(false)
		dirtyRef.current = true
		void flushRef.current()
	}

	return (
		<div className={`editor-shell${prefs.lineNumbers ? '' : ' no-gutters'}`}>
			<div className="editor-chrome">
				<input
					className="title-input"
					value={title}
					aria-label="Note title"
					onChange={(event) => setTitle(event.target.value)}
					onBlur={() => {
						if (title.trim() && title !== note?.title) void updateFrontmatter({ title: title.trim() })
					}}
					onKeyDown={(event) => {
						if (event.key === 'Enter') event.currentTarget.blur()
					}}
				/>
				<div className="editor-meta">
					<select
						value={note?.notebook ?? ''}
						aria-label="Notebook"
						onChange={(event) => onMoveNote(event.target.value)}
					>
						<option value="">Vault root</option>
						{notebooks.map((name) => (
							<option key={name} value={name}>
								{name}
							</option>
						))}
					</select>
					<select
						value={note?.status ?? 'none'}
						aria-label="Status"
						onChange={(event) => void updateFrontmatter({ status: event.target.value })}
					>
						{NOTE_STATUSES.map((status) => (
							<option key={status} value={status}>
								{status}
							</option>
						))}
					</select>
				</div>
				<div className="tags-bar">
					{tags.map((tag) => (
						<span key={tag} className="tag-chip">
							#{tag}
							<button type="button" aria-label={`Remove ${tag}`} onClick={() => void removeTag(tag)}>
								×
							</button>
						</span>
					))}
					<input
						list="voidnotes-tags"
						aria-label="Add tag"
						value={tagDraft}
						placeholder="Add tag"
						onChange={(event) => setTagDraft(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === 'Enter' || event.key === ',') {
								event.preventDefault()
								void addTag(tagDraft)
							}
						}}
						onBlur={() => {
							if (tagDraft.trim()) void addTag(tagDraft)
						}}
					/>
					<datalist id="voidnotes-tags">
						{allTags.map((tag) => (
							<option key={tag} value={tag} />
						))}
					</datalist>
				</div>
				{!prefs.toolbarHidden && (
					<div className="editor-toolbar">
						{toolbar.map((item) => (
							<button
								key={item.label}
								type="button"
								title={item.title}
								aria-label={item.title}
								onClick={() => {
									const view = viewRef.current
									if (!view) return
									const { from, to } = view.state.selection.main
									applyEdit(item.edit(view.state.doc.toString(), from, to))
								}}
							>
								{item.label}
							</button>
						))}
						<button type="button" title="Insert image" aria-label="Insert image" onClick={() => void insertFromPicker()}>Image</button>
						<select
							className="alert-menu"
							aria-label="Insert alert"
							value=""
							onChange={(event) => {
								const kind = event.target.value
								if (!kind) return
								const view = viewRef.current
								if (!view) return
								const { from, to } = view.state.selection.main
								applyEdit(alertEdit(view.state.doc.toString(), from, to, kind))
							}}
						>
							<option value="">Alert</option>
							<option value="note">Note</option>
							<option value="tip">Tip</option>
							<option value="important">Important</option>
							<option value="warning">Warning</option>
							<option value="caution">Caution</option>
						</select>
					</div>
				)}
				{findOpen && (
					<div className="find-bar">
						<input
							aria-label="Find"
							placeholder="Find"
							value={findQuery}
							onChange={(event) => {
								setFindQuery(event.target.value)
								setMatchIndex(0)
							}}
						/>
						<input
							aria-label="Replace with"
							placeholder="Replace with"
							value={replaceText}
							onChange={(event) => setReplaceText(event.target.value)}
						/>
						<span className="find-count" title={`${matches.length} matches`}>
							{regexError ? 'Invalid pattern' : deferredFindQuery && matches.length === 0 ? 'No matches' : matches.length > 0 ? `${currentMatchIndex + 1} of ${matches.length}` : '0'}
						</span>
						<button type="button" aria-label="Previous match" onClick={() => gotoMatch((currentMatchIndex - 1 + matches.length) % matches.length)} disabled={!matches.length}>↑</button>
						<button type="button" aria-label="Next match" onClick={() => gotoMatch((currentMatchIndex + 1) % matches.length)} disabled={!matches.length}>↓</button>
						<button type="button" onClick={replaceOne} disabled={!matches.length}>Replace</button>
						<button type="button" onClick={replaceAll} disabled={!matches.length}>All</button>
						<button
							type="button"
							aria-label="Match case"
							className={caseSensitive ? 'active' : ''}
							onClick={() => setCaseSensitive((on) => !on)}
						>
							Aa
						</button>
						<button
							type="button"
							aria-label="Use regular expression"
							className={useRegex ? 'active' : ''}
							onClick={() => setUseRegex((on) => !on)}
						>
							.*
						</button>
						<button type="button" aria-label="Close find" onClick={() => setFindOpen(false)}>×</button>
					</div>
				)}
				{findOpen && regexError && <p className="find-error">{regexError}</p>}
			</div>
			{conflict && (
				<div className="conflict-banner" role="alert">
					<span>This note changed on disk. Your edits were not saved.</span>
					<button type="button" onClick={reloadFromDisk}>Reload from disk</button>
					<button type="button" onClick={keepMine}>Keep my version</button>
				</div>
			)}
			<div className="editor-host" ref={hostRef} />
		</div>
	)
}

function applyEditTo(view: EditorView, edit: Edit | null): boolean {
	if (!edit) return false
	const changes = { from: edit.from, to: edit.to, insert: edit.insert }
	const selection = edit.selectFrom !== undefined && edit.selectTo !== undefined
		? { anchor: edit.selectFrom, head: edit.selectTo }
		: undefined
	view.dispatch({ changes, selection })
	return true
}
