// Inkdrop-style table editing through real keystrokes and the command palette.
import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { join } from 'node:path'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('table')
const { vault, keysPath } = app
const { js, press, type, send, clickText } = app.cdp
const notePath = join(vault, 'work', 'alpha.md')
const source = () => readFile(notePath, 'utf8')

async function paste(text) {
	await js(`(() => {
		const data = new DataTransfer()
		data.setData('text/plain', ${JSON.stringify(text)})
		document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
	})()`)
	await sleep(600)
}

async function clickAt(text, pipeOnly) {
	const match = pipeOnly
		? `e.textContent.trim().startsWith('|') && e.textContent.includes(${JSON.stringify(text)})`
		: `e.textContent.includes(${JSON.stringify(text)})`
	const point = JSON.parse(await js(`JSON.stringify((() => {
		const line = [...document.querySelectorAll('.cm-line')].find(e => ${match})
		if (!line) return null
		const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
		let node = null
		while (walker.nextNode()) { node = walker.currentNode; if (node.textContent.includes(${JSON.stringify(text)})) break }
		if (!node) return null
		const range = document.createRange()
		range.setStart(node, node.textContent.indexOf(${JSON.stringify(text)}))
		range.collapse(true)
		const box = range.getBoundingClientRect()
		return { x: box.x + 1, y: box.y + box.height / 2 }
	})())`))
	if (!point) return false
	await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 })
	await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 })
	return true
}

const clickCell = (text) => clickAt(text, true)
const scopeActive = () => js(`!!document.querySelector('.cm-editor.table-editor-active')`)

await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Alpha note'))?.click()`)
for (let i = 0; i < 40 && !(await js(`!!document.querySelector('.title-input')`)); i++) await sleep(100)
check('toolbar has a Table action', await js(`[...document.querySelectorAll('.editor-toolbar button')].some(e=>e.textContent==='Table')`))
check('table keymap scope is installed', Object.keys(JSON.parse(await readFile(keysPath, 'utf8'))).includes('.cm-editor.table-editor-active .cm-scroller'))

console.log('typing and cell navigation:')
await paste('\n| A | B | C |\n| --- | --- | --- |\n| x | y | z |\n')
check('table is written to the note', (await source()).includes('| x | y | z |'))
check('caret placed in a table cell', await clickCell('x'))
await sleep(350)
check('table scope is active', await scopeActive())
await paste('M')
await sleep(400)
check('plain typing does not reformat', (await source()).includes('| Mx | y | z |'), await source())
await press('Tab', {}, '.cm-content')
await sleep(500)
check('Tab moves a cell and formats the table', (await source()).includes('| Mx  | y   | z   |'), await source())

console.log('rows and alignment:')
await press('Enter', {}, '.cm-content')
await sleep(500)
check('Enter creates a formatted row', (await source()).includes('|     |     |     |'), await source())
check('caret placed in the separator', await clickCell('---'))
await press('ArrowLeft', { ctrl: true, alt: true }, '.cm-content')
await sleep(500)
check('Ctrl+Alt+Left aligns the column', (await source()).includes('|:--- |'), await source())
await press('p', { ctrl: true, shift: true })
await sleep(150)
await type('Table: Align right')
await press('Enter', {}, '.palette input')
await sleep(500)
check('palette alignment command runs', (await source()).includes('| ---:|'), await source())

console.log('escape:')
await clickCell('Mx')
await press('Enter', { ctrl: true }, '.cm-content')
await sleep(200)
check('Ctrl+Enter leaves the table scope', !(await scopeActive()))

console.log('toolbar:')
await js(`[...document.querySelectorAll('.editor-toolbar button')].find(e=>e.textContent==='Table').click()`)
await sleep(500)
check('toolbar inserts a table', (await source()).includes('| Column | Column |'), await source())

console.log('preview:')
await js(`document.querySelector('.shell').dispatchEvent(new MouseEvent('mousemove',{bubbles:true}))`)
await sleep(100)
await clickText('.floating-view button', 'Preview')
await sleep(400)
check('preview renders a table', await js(`!!document.querySelector('.preview table')`))
check('preview table cells have an outline', await js(`(() => {
	const cell = document.querySelector('.preview td')
	return !!cell && parseFloat(getComputedStyle(cell).borderTopWidth) > 0
})()`))

const overflow = await js(`JSON.stringify(['.shell','.cm-content'].flatMap(s=>[...document.querySelectorAll(s)].map(e=>({s,sw:e.scrollWidth,cw:e.clientWidth}))).filter(x=>x.sw>x.cw+1))`)
check('no horizontal overflow with a table', overflow === '[]', overflow)

await app.close()
summary()
