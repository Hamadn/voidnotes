/**
 * Inkdrop-style table editing engine. It owns no editor API directly: a small
 * TextEditor adapter gives it line-based primitives, so the same commands work
 * over CodeMirror or in unit tests.
 */
import {
	Alignment,
	Focus,
	Point,
	Range,
	Row,
	Table,
	deleteColumnAt,
	deleteRowAt,
	emptyCells,
	formatTable,
	insertColumnAt,
	insertRowAt,
	leadingMarginPattern,
	moveColumnAt,
	moveRowAt,
	normalizeTable,
	parseTable,
	setDelimiter,
	tableLinePattern,
	type TableOptions
} from './model'

export interface TextEditor {
	getCursorPosition(): Point
	setCursorPosition(point: Point): void
	setSelectionRange(range: Range): void
	getLastRow(): number
	acceptsTableEdit(row: number): boolean
	getLine(row: number): string
	insertLine(row: number, text: string): void
	deleteLine(row: number): void
	replaceLines(fromRow: number, toRowExclusive: number, lines: string[]): void
	transact(action: () => void): void
}

type DiffCommand =
	| { type: 'insert'; at: number; line: string }
	| { type: 'delete'; at: number }

/** Myers line diff, limited to a few edits; null means "replace the block". */
export function diffLines(oldLines: string[], newLines: string[], limit = 3): DiffCommand[] | null {
	const oldCount = oldLines.length
	const newCount = newLines.length
	const max = limit >= 0 ? Math.min(limit, oldCount + newCount) : oldCount + newCount
	const seen: Array<{ at: number; script: DiffCommand[] }> = []
	const offset = Math.min(max, oldCount)
	for (let distance = 0; distance <= max; distance++) {
		const lower = distance <= oldCount ? -distance : distance - 2 * oldCount
		const upper = distance <= newCount ? distance : -distance + 2 * newCount
		for (let diagonal = lower; diagonal <= upper; diagonal += 2) {
			let at: number
			let script: DiffCommand[]
			if (distance === 0) {
				at = 0
				script = []
			} else if (diagonal === -distance) {
				at = seen[offset + diagonal + 1]!.at + 1
				script = [...seen[offset + diagonal + 1]!.script, { type: 'delete', at: at + diagonal }]
			} else if (diagonal === distance) {
				at = seen[offset + diagonal - 1]!.at
				script = [...seen[offset + diagonal - 1]!.script, { type: 'insert', at: at + diagonal - 1, line: newLines[at + diagonal - 1] ?? '' }]
			} else {
				const right = seen[offset + diagonal + 1]!.at + 1
				const down = seen[offset + diagonal - 1]!.at
				if (right > down) {
					at = right
					script = [...seen[offset + diagonal + 1]!.script, { type: 'delete', at: at + diagonal }]
				} else {
					at = down
					script = [...seen[offset + diagonal - 1]!.script, { type: 'insert', at: at + diagonal - 1, line: newLines[at + diagonal - 1] ?? '' }]
				}
			}
			while (at < oldCount && at + diagonal < newCount && oldLines[at] === newLines[at + diagonal]) at++
			if (diagonal === newCount - oldCount && at === oldCount) return script
			seen[offset + diagonal] = { at, script }
		}
	}
	return null
}

interface FormatResult {
	table: Table
	marginLeft: string
}

function formatResult(table: Table, options: TableOptions): FormatResult {
	return { table: formatTable(table, options), marginLeft: table.rows[0]?.marginLeft ?? '' }
}

/** Map a focus through a format pass, preserving the offset inside its cell. */
function mappedOffset(focus: Focus, original: Table, result: FormatResult, smart: boolean): number {
	if (smart) {
		const cell = result.table.getFocusedCell(focus)
		return cell === undefined
			? focus.column < 0 ? result.marginLeft.length : 0
			: cell.computeRawOffset(0)
	}
	const before = original.getFocusedCell(focus)
	const after = result.table.getFocusedCell(focus)
	if (before && after) {
		return after.computeRawOffset(Math.min(before.computeContentOffset(focus.offset), after.content.length))
	}
	return focus.column < 0 ? result.marginLeft.length : 0
}

interface TableContext {
	range: Range
	lines: string[]
	table: Table
	focus: Focus
}

export class TableEditor {
	private scActive = false
	private scTablePos: Point | null = null
	private scStartFocus: Focus | null = null
	private scLastFocus: Focus | null = null

	constructor(private readonly textEditor: TextEditor) {}

	resetSmartCursor(): void {
		this.scActive = false
	}

	cursorIsInTable(options: TableOptions): boolean {
		const pattern = tableLinePattern(options)
		const cursor = this.textEditor.getCursorPosition()
		return this.textEditor.acceptsTableEdit(cursor.row) && pattern.test(this.textEditor.getLine(cursor.row))
	}

	private findTable(options: TableOptions): TableContext | undefined {
		const pattern = tableLinePattern(options)
		const cursor = this.textEditor.getCursorPosition()
		const last = this.textEditor.getLastRow()
		const own = this.textEditor.getLine(cursor.row)
		if (!this.textEditor.acceptsTableEdit(cursor.row) || !pattern.test(own)) return undefined
		const lines = [own]
		let start = cursor.row
		let end = cursor.row
		for (let row = cursor.row - 1; row >= 0; row--) {
			const line = this.textEditor.getLine(row)
			if (!this.textEditor.acceptsTableEdit(row) || !pattern.test(line)) break
			lines.unshift(line)
			start = row
		}
		for (let row = cursor.row + 1; row <= last; row++) {
			const line = this.textEditor.getLine(row)
			if (!this.textEditor.acceptsTableEdit(row) || !pattern.test(line)) break
			lines.push(line)
			end = row
		}
		const range = new Range(new Point(start, 0), new Point(end, lines[lines.length - 1]?.length ?? 0))
		const table = parseTable(lines, options)
		const focus = table.focusOfPosition(cursor, start) ?? new Focus(cursor.row - start, 0, 0)
		return { range, lines, table, focus }
	}

	private withTable(options: TableOptions, action: (context: TableContext) => void): void {
		const context = this.findTable(options)
		if (context) action(context)
	}

	private updateLines(startRow: number, endRowExclusive: number, next: string[], previous: string[]): void {
		const script = diffLines(previous, next, 3)
		if (script) {
			for (const command of script) {
				if (command.type === 'insert') this.textEditor.insertLine(startRow + command.at, command.line)
				else this.textEditor.deleteLine(startRow + command.at)
			}
			return
		}
		this.textEditor.replaceLines(startRow, endRowExclusive, next)
	}

	private moveToFocus(startRow: number, table: Table, focus: Focus): void {
		const point = table.positionOfFocus(focus, startRow)
		if (point) this.textEditor.setCursorPosition(point)
	}

	private selectFocus(startRow: number, table: Table, focus: Focus): void {
		const range = table.selectionRangeOfFocus(focus, startRow)
		if (range) this.textEditor.setSelectionRange(range)
		else this.moveToFocus(startRow, table, focus)
	}

	private activateSmartCursor(range: Range, focus: Focus, table: Table): void {
		if (this.scActive) return
		this.scActive = true
		this.scTablePos = range.start
		this.scStartFocus = focus.column < 0 || table.headerWidth - 1 < focus.column
			? new Focus(focus.row, 0, 0)
			: focus
	}

	private applyInserted(context: TableContext, table: Table, focus: Focus, options: TableOptions): void {
		const result = formatResult(table, options)
		const target = focus.setOffset(mappedOffset(focus, table, result, true))
		this.textEditor.transact(() => {
			this.updateLines(context.range.start.row, context.range.end.row + 1, result.table.toLines(), context.lines)
			this.moveToFocus(context.range.start.row, result.table, target)
		})
		this.resetSmartCursor()
	}

	format(options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			const result = formatResult(normalized.table, options)
			target = target.setOffset(mappedOffset(target, normalized.table, result, false))
			this.textEditor.transact(() => {
				this.updateLines(range.start.row, range.end.row + 1, result.table.toLines(), lines)
				this.moveToFocus(range.start.row, result.table, target)
			})
		})
	}

	escape(options: TableOptions): void {
		this.withTable(options, ({ range, lines, table }) => {
			const normalized = normalizeTable(table, options)
			const result = formatResult(normalized.table, options)
			const afterRow = range.end.row + (normalized.delimiterInserted ? 2 : 1)
			this.textEditor.transact(() => {
				this.updateLines(range.start.row, range.end.row + 1, result.table.toLines(), lines)
				if (afterRow > this.textEditor.getLastRow()) {
					this.textEditor.insertLine(afterRow, '')
					this.textEditor.setCursorPosition(new Point(afterRow, 0))
				} else {
					const prefix = leadingMarginPattern(options).exec(this.textEditor.getLine(afterRow))?.[0] ?? ''
					this.textEditor.setCursorPosition(new Point(afterRow, prefix.length))
				}
			})
			this.resetSmartCursor()
		})
	}

	alignColumn(alignment: Alignment, options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			let value = normalized.table
			if (target.column >= 0 && target.column <= value.headerWidth - 1) {
				value = setDelimiter(value, target.column, alignment, options)
			}
			const result = formatResult(value, options)
			target = target.setOffset(mappedOffset(target, normalized.table, result, false))
			this.textEditor.transact(() => {
				this.updateLines(range.start.row, range.end.row + 1, result.table.toLines(), lines)
				this.moveToFocus(range.start.row, result.table, target)
			})
		})
	}

	selectCell(options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			const result = formatResult(normalized.table, options)
			target = target.setOffset(mappedOffset(target, normalized.table, result, false))
			this.textEditor.transact(() => {
				this.updateLines(range.start.row, range.end.row + 1, result.table.toLines(), lines)
				this.selectFocus(range.start.row, result.table, target)
			})
		})
	}

	moveFocus(rowDelta: number, columnDelta: number, options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			const normalized = normalizeTable(table, options)
			let target = focus
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			const before = target
			if (rowDelta !== 0) {
				const height = normalized.table.height
				const nudge = target.row < 1 && target.row + rowDelta >= 1
					? 1
					: target.row > 1 && target.row + rowDelta <= 1 ? -1 : 0
				target = target.setRow(Math.min(Math.max(target.row + rowDelta + nudge, 0), height <= 2 ? 0 : height - 1))
			}
			if (columnDelta !== 0) {
				const width = normalized.table.headerWidth
				if (!(target.column < 0 && columnDelta < 0) && !(target.column > width - 1 && columnDelta > 0)) {
					target = target.setColumn(Math.min(Math.max(target.column + columnDelta, 0), width - 1))
				}
			}
			const moved = !target.posEquals(before)
			const result = formatResult(normalized.table, options)
			target = target.setOffset(mappedOffset(target, normalized.table, result, moved))
			this.textEditor.transact(() => {
				this.updateLines(range.start.row, range.end.row + 1, result.table.toLines(), lines)
				if (moved) this.selectFocus(range.start.row, result.table, target)
				else this.moveToFocus(range.start.row, result.table, target)
			})
			if (moved) this.resetSmartCursor()
		})
	}

	nextCell(options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			const movedAway = this.scTablePos !== null && !range.start.equals(this.scTablePos)
				|| this.scLastFocus !== null && !focus.posEquals(this.scLastFocus)
			if (this.scActive && movedAway) this.resetSmartCursor()
			const original = focus
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			let value = normalized.table
			if (target.row === 1) {
				target = target.setRow(2)
				if (options.smartCursor) {
					if (target.column < 0 || value.headerWidth - 1 < target.column) target = target.setColumn(0)
				} else {
					target = target.setColumn(0)
				}
				if (target.row > value.height - 1) {
					value = insertRowAt(value, value.height, new Row('', emptyCells(value.headerWidth), ''))
				}
			} else {
				if (target.column > value.headerWidth - 1) {
					value = insertColumnAt(value, value.headerWidth, emptyCells(value.height - 1), options)
				}
				target = target.setColumn(target.column + 1)
			}
			const result = formatResult(value, options)
			target = target.setOffset(mappedOffset(target, value, result, true))
			const out = result.table.toLines()
			if (target.column > result.table.headerWidth - 1) {
				out[target.row] += ' '
				target = target.setOffset(1)
			}
			this.textEditor.transact(() => {
				this.updateLines(range.start.row, range.end.row + 1, out, lines)
				this.selectFocus(range.start.row, result.table, target)
			})
			if (options.smartCursor) {
				this.activateSmartCursor(range, original, result.table)
				this.scLastFocus = target
			}
		})
	}

	previousCell(options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			if (target.row === 0) {
				if (target.column > 0) target = target.setColumn(target.column - 1)
			} else if (target.row === 1) {
				target = new Focus(0, normalized.table.headerWidth - 1, target.offset)
			} else if (target.column > 0) {
				target = target.setColumn(target.column - 1)
			} else {
				target = new Focus(target.row === 2 ? 0 : target.row - 1, normalized.table.headerWidth - 1, target.offset)
			}
			const moved = !target.posEquals(focus)
			const result = formatResult(normalized.table, options)
			target = target.setOffset(mappedOffset(target, normalized.table, result, moved))
			this.textEditor.transact(() => {
				this.updateLines(range.start.row, range.end.row + 1, result.table.toLines(), lines)
				if (moved) this.selectFocus(range.start.row, result.table, target)
				else this.moveToFocus(range.start.row, result.table, target)
			})
			if (moved) this.resetSmartCursor()
		})
	}

	nextRow(options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			const movedAway = this.scTablePos !== null && !range.start.equals(this.scTablePos)
				|| this.scLastFocus !== null && !focus.posEquals(this.scLastFocus)
			if (this.scActive && movedAway) this.resetSmartCursor()
			const original = focus
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			let value = normalized.table
			target = target.row === 0 ? target.setRow(2) : target.setRow(target.row + 1)
			if (options.smartCursor) {
				if (this.scActive && this.scStartFocus) target = target.setColumn(this.scStartFocus.column)
				else if (target.column < 0 || value.headerWidth - 1 < target.column) target = target.setColumn(0)
			} else {
				target = target.setColumn(0)
			}
			if (target.row > value.height - 1) {
				value = insertRowAt(value, value.height, new Row('', emptyCells(value.headerWidth), ''))
			}
			const result = formatResult(value, options)
			target = target.setOffset(mappedOffset(target, value, result, true))
			this.textEditor.transact(() => {
				this.updateLines(range.start.row, range.end.row + 1, result.table.toLines(), lines)
				this.selectFocus(range.start.row, result.table, target)
			})
			if (options.smartCursor) {
				this.activateSmartCursor(range, original, result.table)
				this.scLastFocus = target
			}
		})
	}

	insertRow(options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			if (target.row <= 1) target = target.setRow(2)
			target = target.setColumn(0)
			const inserted = insertRowAt(normalized.table, target.row, new Row('', emptyCells(normalized.table.headerWidth), ''))
			this.applyInserted({ range, lines, table, focus }, inserted, target, options)
		})
	}

	addRow(options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			target = target.setRow(Math.max(target.row + 1, 2)).setColumn(0)
			const inserted = insertRowAt(normalized.table, target.row, new Row('', emptyCells(normalized.table.headerWidth), ''))
			this.applyInserted({ range, lines, table, focus }, inserted, target, options)
		})
	}

	deleteRow(options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			let value = normalized.table
			let changed = false
			if (target.row !== 1) {
				value = deleteRowAt(value, target.row)
				changed = true
				if (target.row > value.height - 1) target = target.setRow(target.row === 2 ? 0 : target.row - 1)
			}
			const result = formatResult(value, options)
			target = target.setOffset(mappedOffset(target, value, result, changed))
			this.textEditor.transact(() => {
				this.updateLines(range.start.row, range.end.row + 1, result.table.toLines(), lines)
				if (changed) this.selectFocus(range.start.row, result.table, target)
				else this.moveToFocus(range.start.row, result.table, target)
			})
			this.resetSmartCursor()
		})
	}

	moveRow(direction: 1 | -1, options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			let value = normalized.table
			if (target.row > 1) {
				const to = Math.min(Math.max(target.row + direction, 2), value.height - 1)
				value = moveRowAt(value, target.row, to)
				target = target.setRow(to)
			}
			const result = formatResult(value, options)
			target = target.setOffset(mappedOffset(target, value, result, false))
			this.textEditor.transact(() => {
				this.updateLines(range.start.row, range.end.row + 1, result.table.toLines(), lines)
				this.moveToFocus(range.start.row, result.table, target)
			})
			this.resetSmartCursor()
		})
	}

	insertColumn(options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			if (target.row === 1) target = target.setRow(0)
			if (target.column < 0) target = target.setColumn(0)
			const inserted = insertColumnAt(normalized.table, target.column, emptyCells(normalized.table.height - 1), options)
			this.applyInserted({ range, lines, table, focus }, inserted, target, options)
		})
	}

	addColumn(options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			if (target.row === 1) target = target.setRow(0)
			target = target.setColumn(Math.min(Math.max(target.column + 1, 0), normalized.table.headerWidth))
			const inserted = insertColumnAt(normalized.table, target.column, emptyCells(normalized.table.height - 1), options)
			this.applyInserted({ range, lines, table, focus }, inserted, target, options)
		})
	}

	deleteColumn(options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			if (target.row === 1) target = target.setRow(0)
			let value = normalized.table
			let changed = false
			if (target.column >= 0 && target.column <= value.headerWidth - 1) {
				value = deleteColumnAt(value, target.column, options)
				changed = true
				if (target.column > value.headerWidth - 1) target = target.setColumn(value.headerWidth - 1)
			}
			const result = formatResult(value, options)
			target = target.setOffset(mappedOffset(target, value, result, changed))
			this.textEditor.transact(() => {
				this.updateLines(range.start.row, range.end.row + 1, result.table.toLines(), lines)
				if (changed) this.selectFocus(range.start.row, result.table, target)
				else this.moveToFocus(range.start.row, result.table, target)
			})
			this.resetSmartCursor()
		})
	}

	moveColumn(direction: 1 | -1, options: TableOptions): void {
		this.withTable(options, ({ range, lines, table, focus }) => {
			let target = focus
			const normalized = normalizeTable(table, options)
			if (normalized.delimiterInserted && target.row > 0) target = target.setRow(target.row + 1)
			let value = normalized.table
			if (target.column >= 0 && target.column <= value.headerWidth - 1) {
				const to = Math.min(Math.max(target.column + direction, 0), value.headerWidth - 1)
				value = moveColumnAt(value, target.column, to)
				target = target.setColumn(to)
			}
			const result = formatResult(value, options)
			target = target.setOffset(mappedOffset(target, value, result, false))
			this.textEditor.transact(() => {
				this.updateLines(range.start.row, range.end.row + 1, result.table.toLines(), lines)
				this.moveToFocus(range.start.row, result.table, target)
			})
			this.resetSmartCursor()
		})
	}

	formatAll(options: TableOptions): void {
		this.textEditor.transact(() => {
			const pattern = tableLinePattern(options)
			let cursor = this.textEditor.getCursorPosition()
			const lines: string[] = []
			let start: number | undefined
			let last = this.textEditor.getLastRow()
			for (let row = 0; row <= last; row++) {
				const line = this.textEditor.getLine(row)
				if (this.textEditor.acceptsTableEdit(row) && pattern.test(line)) {
					lines.push(line)
					if (start === undefined) start = row
				} else if (start !== undefined) {
					const result = this.formatTableAt(start, row - 1, lines, cursor, options)
					cursor = result.pos
					lines.length = 0
					start = undefined
					last += result.rows
					row += result.rows
				}
			}
			if (start !== undefined) cursor = this.formatTableAt(start, last, lines, cursor, options).pos
			this.textEditor.setCursorPosition(cursor)
		})
	}

	private formatTableAt(start: number, end: number, lines: string[], cursor: Point, options: TableOptions): { pos: Point; rows: number } {
		const table = parseTable(lines, options)
		let focus = table.focusOfPosition(cursor, start)
		const normalized = normalizeTable(table, options)
		if (focus && normalized.delimiterInserted && focus.row > 0) focus = focus.setRow(focus.row + 1)
		const result = formatResult(normalized.table, options)
		if (focus) focus = focus.setOffset(mappedOffset(focus, normalized.table, result, false))
		const out = result.table.toLines()
		this.updateLines(start, end + 1, out, lines)
		const rows = out.length - lines.length
		const pos = focus
			? result.table.positionOfFocus(focus, start) ?? cursor
			: cursor.row > end ? new Point(cursor.row + rows, cursor.column) : cursor
		return { pos, rows }
	}
}

/** Every `table-editor:*` command, gated on the caret being in a table. */
export function tableCommandMap(editor: TableEditor, options: TableOptions): Record<string, () => boolean> {
	const inTable = (action: () => void): (() => boolean) => () => {
		if (!editor.cursorIsInTable(options)) return false
		action()
		return true
	}
	return {
		'table-editor:add-column': inTable(() => editor.addColumn(options)),
		'table-editor:add-row': inTable(() => editor.addRow(options)),
		'table-editor:align-center': inTable(() => editor.alignColumn(Alignment.Center, options)),
		'table-editor:align-left': inTable(() => editor.alignColumn(Alignment.Left, options)),
		'table-editor:align-none': inTable(() => editor.alignColumn(Alignment.None, options)),
		'table-editor:align-right': inTable(() => editor.alignColumn(Alignment.Right, options)),
		'table-editor:delete-column': inTable(() => editor.deleteColumn(options)),
		'table-editor:delete-row': inTable(() => editor.deleteRow(options)),
		'table-editor:escape': inTable(() => editor.escape(options)),
		'table-editor:format': inTable(() => editor.format(options)),
		'table-editor:format-all': inTable(() => editor.formatAll(options)),
		'table-editor:insert-column': inTable(() => editor.insertColumn(options)),
		'table-editor:insert-row': inTable(() => editor.insertRow(options)),
		'table-editor:move-column-left': inTable(() => editor.moveColumn(-1, options)),
		'table-editor:move-column-right': inTable(() => editor.moveColumn(1, options)),
		'table-editor:move-down': inTable(() => editor.moveFocus(1, 0, options)),
		'table-editor:move-left': inTable(() => editor.moveFocus(0, -1, options)),
		'table-editor:move-right': inTable(() => editor.moveFocus(0, 1, options)),
		'table-editor:move-row-down': inTable(() => editor.moveRow(1, options)),
		'table-editor:move-row-up': inTable(() => editor.moveRow(-1, options)),
		'table-editor:move-up': inTable(() => editor.moveFocus(-1, 0, options)),
		'table-editor:next-cell': inTable(() => editor.nextCell(options)),
		'table-editor:next-row': inTable(() => editor.nextRow(options)),
		'table-editor:previous-cell': inTable(() => editor.previousCell(options)),
		'table-editor:select-cell': inTable(() => editor.selectCell(options))
	}
}
