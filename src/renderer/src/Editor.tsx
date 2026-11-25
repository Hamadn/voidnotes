import { EditorState, Prec } from '@codemirror/state'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView, keymap } from '@codemirror/view'
import { markdown, markdownKeymap } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { tags as t } from '@lezer/highlight'
import { basicSetup } from 'codemirror'
import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { diffReplace, flipTask } from '../../shared/text'

const SAVE_DEBOUNCE_MS = 400

// editor colors reference the palette tokens — theme switches are live
const editorTheme = EditorView.theme({
	'&': { backgroundColor: 'transparent', color: 'var(--vn-text-primary)', fontSize: '15px', height: '100%' },
	'.cm-scroller': {
		overflow: 'auto',
		fontFamily: 'var(--vn-font-mono)',
		padding: '0.5rem 0.75rem'
	},
	'&.cm-focused': { outline: 'none' },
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

/** Imperative handle for the preview pane to reach back into the source. */
export interface EditorApi {
	/** Flip the index-th GFM task checkbox in the source. */
	flipTask: (index: number) => void
}

interface EditorProps {
	/** Vault-relative path of the note to edit. */
	path: string
	/** Called after a debounced save so the note list can refresh. */
	onSaved: () => void
	/** Called with an error message when reading or saving fails. */
	onError: (message: string) => void
	/** Called with the current body on every change (load, type, external reload). */
	onBodyChange: (body: string) => void
	/** Optional handle the parent can use to reach into the source. */
	apiRef?: RefObject<EditorApi | null>
}

/**
 * CodeMirror 6 markdown editor. Edits the note body only — frontmatter is
 * preserved by main on save. Saves on type (debounced); there is no separate
 * save action. External edits to the open note reload the editor while it is
 * clean; once dirty, in-app edits win.
 */
export function Editor({ path, onSaved, onError, onBodyChange, apiRef }: EditorProps): React.JSX.Element {
	const hostRef = useRef<HTMLDivElement | null>(null)
	const viewRef = useRef<EditorView | null>(null)
	const dirtyRef = useRef(false)
	const externalRef = useRef(false)
	const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const pathRef = useRef(path)
	const saveRef = useRef<() => Promise<void>>(async () => {})
	const handlersRef = useRef<{
		onSaved: () => void
		onError: (message: string) => void
		onBodyChange: (body: string) => void
	}>({
		onSaved: () => {},
		onError: () => {},
		onBodyChange: () => {}
	})

	// keep the callbacks fresh without re-creating the EditorView
	useEffect(() => {
		handlersRef.current = { onSaved, onError, onBodyChange }
	}, [onSaved, onError, onBodyChange])

	// one EditorView for this component's lifetime; note switches remount via key
	useEffect(() => {
		if (!hostRef.current) return
		const view = new EditorView({
			parent: hostRef.current,
			state: EditorState.create({
				doc: '',
				extensions: [
					basicSetup,
					EditorView.lineWrapping,
					markdown({ codeLanguages: languages }),
					Prec.high(keymap.of(markdownKeymap)),
					syntaxHighlighting(markdownHighlight),
					editorTheme,
					EditorView.updateListener.of((update) => {
						if (externalRef.current || !update.docChanged) return
						dirtyRef.current = true
						handlersRef.current.onBodyChange(view.state.doc.toString())
						if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
						saveTimerRef.current = setTimeout(() => void saveRef.current(), SAVE_DEBOUNCE_MS)
					})
				]
			})
		})
		viewRef.current = view

		return () => {
			// flush an unsaved body before the view disappears
			if (dirtyRef.current) void saveRef.current()
			if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
			view.destroy()
			viewRef.current = null
		}
	}, [])

	useEffect(() => {
		saveRef.current = async () => {
			if (!dirtyRef.current || !viewRef.current) return
			try {
				await window.voidnotes.notes.write(pathRef.current, viewRef.current.state.doc.toString())
				dirtyRef.current = false
				handlersRef.current.onSaved()
			} catch (err) {
				handlersRef.current.onError(String(err))
			}
		}
	}, [])

	const replaceDoc = useCallback((body: string): void => {
		const view = viewRef.current
		if (!view) return
		const change = diffReplace(view.state.doc.toString(), body)
		if (!change) return // identical reload — never move the caret
		externalRef.current = true
		view.dispatch({ changes: change })
		externalRef.current = false
		handlersRef.current.onBodyChange(body)
	}, [])

	// load the note for `path`
	useEffect(() => {
		pathRef.current = path
		dirtyRef.current = false
		let cancelled = false
		void window.voidnotes.notes
			.read(path)
			.then((content) => {
				if (!cancelled) replaceDoc(content.body)
			})
			.catch((err) => handlersRef.current.onError(String(err)))
		return () => {
			cancelled = true
		}
	}, [path, replaceDoc])

	// external edits (nvim!) reload while the editor is clean
	useEffect(() => {
		const unsubscribe = window.voidnotes.notes.onChanged(() => {
			if (dirtyRef.current) return
			void window.voidnotes.notes
				.read(pathRef.current)
				.then((content) => {
					// the user may have started typing while the read was in flight —
					// never clobber a dirty editor with a stale body
					if (!dirtyRef.current) replaceDoc(content.body)
				})
				.catch(() => {}) // note vanished externally; the list refresh will reflect it
		})
		return unsubscribe
	}, [replaceDoc])

	// expose the imperative API to the parent
	useEffect(() => {
		if (!apiRef) return undefined
		apiRef.current = {
			flipTask: (index: number) => {
				const view = viewRef.current
				if (!view) return
				const next = flipTask(view.state.doc.toString(), index)
				if (next === null) return
				const change = diffReplace(view.state.doc.toString(), next)
				if (!change) return
				view.dispatch({ changes: change }) // counts as an edit → debounced save
			}
		}
		return () => {
			apiRef.current = null
		}
	}, [apiRef])

	return <div className="editor-host" ref={hostRef} />
}
