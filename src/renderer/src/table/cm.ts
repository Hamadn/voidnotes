/** CodeMirror adapter and plugin for the Inkdrop-style table editor. */
import { EditorSelection, StateField, type EditorState, type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'
import { TableEditor, tableCommandMap, type TextEditor } from './editor'
import { Point, Range, tableLinePattern, tableOptions, type TableOptions } from './model'

class CMTextEditor implements TextEditor {
	constructor(private readonly view: EditorView) {}

	private pointToOffset(point: Point): number {
		return this.view.state.doc.line(point.row + 1).from + point.column
	}

	private offsetToPoint(offset: number): Point {
		const line = this.view.state.doc.lineAt(offset)
		return new Point(line.number - 1, offset - line.from)
	}

	getCursorPosition(): Point {
		return this.offsetToPoint(this.view.state.selection.main.head)
	}

	setCursorPosition(point: Point): void {
		this.view.dispatch({ selection: { anchor: this.pointToOffset(point) }, scrollIntoView: true })
	}

	setSelectionRange(range: Range): void {
		this.view.dispatch({
			selection: EditorSelection.single(this.pointToOffset(range.start), this.pointToOffset(range.end)),
			scrollIntoView: true
		})
	}

	getLastRow(): number {
		return this.view.state.doc.lines - 1
	}

	/** Four spaces then a pipe is an indented code block, not a table. */
	acceptsTableEdit(row: number): boolean {
		return !/^\s{4}\|/.test(this.getLine(row))
	}

	getLine(row: number): string {
		return this.view.state.doc.line(row + 1).text
	}

	insertLine(row: number, text: string): void {
		const hasLine = row < this.getLastRow() + 1
		const at = hasLine ? this.view.state.doc.line(row + 1).from : this.view.state.doc.length
		const insert = hasLine ? `${text}\n` : `\n${text}`
		this.view.dispatch({ changes: { from: at, insert } })
	}

	deleteLine(row: number): void {
		const line = this.view.state.doc.line(row + 1)
		this.view.dispatch({ changes: { from: line.from, to: Math.min(line.to + 1, this.view.state.doc.length) } })
	}

	replaceLines(fromRow: number, toRowExclusive: number, lines: string[]): void {
		const from = this.view.state.doc.line(fromRow + 1).from
		const to = this.view.state.doc.line(toRowExclusive).to
		this.view.dispatch({ changes: { from, insert: lines.join('\n'), to } })
	}

	transact(action: () => void): void {
		action()
	}
}

export const tableOptionsField = StateField.define<TableOptions>({
	create: () => tableOptions(),
	update: (value) => value
})

/** Let CodeMirror own the scope class so theme updates cannot wipe it. */
function cursorInTable(state: EditorState): boolean {
	const options = state.field(tableOptionsField)
	const line = state.doc.lineAt(state.selection.main.head)
	return !/^\s{4}\|/.test(line.text) && tableLinePattern(options).test(line.text)
}

export const tableActiveField = StateField.define<boolean>({
	create: (state) => cursorInTable(state),
	update: (value, transaction) => {
		if (!transaction.docChanged && !transaction.selection) return value
		return cursorInTable(transaction.state)
	},
	provide: (field) => EditorView.editorAttributes.from(field, (active) => ({ class: active ? 'table-editor-active' : '' }))
})

const tablePlugin = ViewPlugin.fromClass(class {
	readonly textEditor: CMTextEditor
	readonly tableEditor: TableEditor

	constructor(view: EditorView) {
		this.textEditor = new CMTextEditor(view)
		this.tableEditor = new TableEditor(this.textEditor)
	}
})

/** Extensions that install the table editor on a CodeMirror view. */
export function tableExtensions(): Extension[] {
	return [tableOptionsField, tableActiveField, tablePlugin]
}

export function tableEditorOf(view: EditorView): TableEditor | null {
	return view.plugin(tablePlugin)?.tableEditor ?? null
}

/** Run one `table-editor:*` command; false when the caret is outside a table. */
export function runTableCommand(view: EditorView, id: string): boolean {
	const editor = tableEditorOf(view)
	if (!editor) return false
	const options = view.state.field(tableOptionsField)
	return tableCommandMap(editor, options)[id]?.() ?? false
}
