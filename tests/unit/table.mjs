// Inkdrop-style table model, formatter and command engine.
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const {
	Alignment,
	TableEditor,
	diffLines,
	displayWidth,
	moveColumnAt,
	moveRowAt,
	parseRow,
	parseTable,
	tableOptions,
	tableCommandMap
} = await loadModule('table', 'src/renderer/src/table/index.ts')

const options = tableOptions()

class MemoryEditor {
	constructor(text) {
		this.lines = text.split('\n')
		this.cursor = { row: 0, column: 0 }
		this.selection = null
	}

	getCursorPosition() { return this.cursor }
	setCursorPosition(point) { this.cursor = { row: point.row, column: point.column } }
	setSelectionRange(range) { this.selection = range; this.cursor = { row: range.start.row, column: range.start.column } }
	getLastRow() { return this.lines.length - 1 }
	acceptsTableEdit() { return true }
	getLine(row) { return this.lines[row] ?? '' }
	insertLine(row, text) { this.lines.splice(row, 0, text) }
	deleteLine(row) { this.lines.splice(row, 1) }
	replaceLines(from, to, lines) { this.lines.splice(from, to - from, ...lines) }
	transact(action) { action() }
	get text() { return this.lines.join('\n') }
}

function at(text, needle) {
	const offset = text.indexOf(needle)
	const before = text.slice(0, offset)
	const row = before.split('\n').length - 1
	return { row, column: offset - (before.lastIndexOf('\n') + 1) }
}

function run(text, id, needle) {
	const editor = new MemoryEditor(text)
	editor.cursor = at(text, needle)
	const engine = new TableEditor(editor)
	const ran = tableCommandMap(engine, options)[id]?.() ?? false
	return { editor, ran }
}

section('parsing')
check('escaped pipes stay inside the cell', parseRow('| a \\| b | c |', options).cells[0].content === 'a \\| b')
check('backtick spans protect pipes', parseRow('| a | `b|c` | d |', options).cells.length === 3)
check('margins are kept separately', (() => {
	const row = parseRow('  | a | b |  ', options)
	return row.marginLeft === '  ' && row.marginRight === '  '
})())
check('a single line parses as a table', parseTable(['| a | b |'], options).height === 1)

section('display width')
check('wide characters count twice', displayWidth('漢', options.textWidthOptions) === 2)
check('latin characters count once', displayWidth('abc', options.textWidthOptions) === 3)

section('formatting')
const plain = '| A | B |\n| --- | --- |\n| x | y |'
const align = (value) => {
	const editor = new MemoryEditor(plain)
	editor.cursor = at(plain, 'x')
	new TableEditor(editor).alignColumn(value, options)
	return editor.text
}
check('right alignment pads on the left', align(Alignment.Right).includes('|   A |') && align(Alignment.Right).includes('| ---:|') && align(Alignment.Right).includes('|   x |'), align(Alignment.Right))
check('center alignment pads both sides', align(Alignment.Center).includes('|  A  |') && align(Alignment.Center).includes('|:---:|'), align(Alignment.Center))
check('format inserts a missing delimiter', run('| a | b |', 'table-editor:format', 'a').editor.text === '| a   | b   |\n| --- | --- |')
check('format-all handles several tables', (() => {
	const doc = '| a | b |\n| --- | --- |\n| x | y |\n\ntext\n\n| c | d |\n| --- | --- |\n| p | q |'
	const editor = new MemoryEditor(doc)
	editor.cursor = at(doc, 'x')
	new TableEditor(editor).formatAll(options)
	return editor.text.includes('| a   | b   |') && editor.text.includes('| c   | d   |')
})())

section('commands')
check('Tab at the last cell leaves a new cell to type into', (() => {
	const { editor } = run(plain, 'table-editor:next-cell', 'y')
	return editor.text.endsWith('| x   | y   | ')
})(), run(plain, 'table-editor:next-cell', 'y').editor.text)
check('next-row appends a row', run(plain, 'table-editor:next-row', 'y').editor.text.split('\n')[3] === '|     |     |')
check('Tab moves across the header before data rows', (() => {
	const { editor } = run(plain, 'table-editor:next-cell', 'A')
	return editor.cursor.row === 0 && editor.cursor.column === 8
})())
check('insert-row from the header lands after the separator', run(plain, 'table-editor:insert-row', 'A').editor.text.split('\n')[2] === '|     |     |')
check('delete-row on the header blanks it', run(plain, 'table-editor:delete-row', 'A').editor.text.split('\n')[0] === '|     |     |')
check('delete-row ignores the separator', (() => {
	const formatted = '| A   | B   |\n| --- | --- |\n| x   | y   |'
	return run(formatted, 'table-editor:delete-row', '---').editor.text === formatted
})())
check('escape leaves the table', run(plain, 'table-editor:escape', 'x').editor.cursor.row === 3)
check('row and column moves swap content', (() => {
	const doc = '| A | B |\n| --- | --- |\n| x | y |\n| p | q |'
	const table = parseTable(doc.split('\n'), options)
	return moveRowAt(table, 2, 3).toLines()[2] === '| p | q |'
		&& moveColumnAt(table, 0, 1).toLines()[2] === '| y | x |'
})())

section('line diff')
check('diff finds a single inserted line', JSON.stringify(diffLines(['a', 'b'], ['a', 'x', 'b'])) === JSON.stringify([{ type: 'insert', at: 1, line: 'x' }]))
check('diff falls back for large changes', diffLines(['a', 'b'], ['x', 'y', 'z'], 3) === null)

summary()
