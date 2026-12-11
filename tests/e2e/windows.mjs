// Inkdrop-style separate windows and per-window note navigation.
import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { connect } from '../helpers/cdp.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('windows')
const { js, press, type, clickText } = app.cdp

const pages = async () => (await (await fetch(`http://127.0.0.1:${app.port}/json/list`)).json())
	.filter((page) => page.type === 'page' && page.url.includes('index.html'))
const mainPage = (await pages())[0]
const opened = []
const closePage = async (page) => {
	await fetch(`http://127.0.0.1:${app.port}/json/close/${page.id}`)
}

async function waitForPage(exclude) {
	for (let i = 0; i < 80; i++) {
		const found = (await pages()).find((page) => !exclude.has(page.id))
		if (found) return found
		await sleep(200)
	}
	return null
}

for (let i = 0; i < 60 && !(await js(`!!document.querySelector('.shell')`)); i++) await sleep(100)
check('main window has slot zero', JSON.stringify(await js(`window.voidnotes.windows.params()`)) === '{"simple":false,"slot":0}')

console.log('note navigation:')
await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Alpha note'))?.click()`)
for (let i = 0; i < 40 && !(await js(`document.querySelector('.viewer-bar h2')?.textContent === 'Alpha note'`)); i++) await sleep(100)
console.log('commands:')
await press('p', { ctrl: true, shift: true })
await sleep(150)
const labels = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('.palette-item .palette-label')].map(e=>e.textContent))`))
check('window commands are in the palette', ['New window', 'New note in separate window', 'Open note in separate window', 'Navigate back', 'Navigate forward', 'Close note'].every((label) => labels.includes(label)), labels.join(' | '))
await press('Escape', {}, '.palette input')

await press('p', { ctrl: true })
await sleep(150)
await type('Beta')
await press('Enter', {}, '.palette input')
await sleep(250)
check('palette opens another note', (await js(`document.querySelector('.viewer-bar h2')?.textContent`)) === 'Beta note')
await press('ArrowLeft', { alt: true })
await sleep(250)
check('Alt+Left navigates back', (await js(`document.querySelector('.viewer-bar h2')?.textContent`)) === 'Alpha note')
await press('ArrowRight', { alt: true })
await sleep(250)
check('Alt+Right navigates forward', (await js(`document.querySelector('.viewer-bar h2')?.textContent`)) === 'Beta note')

console.log('separate windows:')
const before = new Set((await pages()).map((page) => page.id))
await js(`window.voidnotes.windows.open({ notePath: 'work/alpha.md', simple: true })`)
const second = await waitForPage(before)
check('opening a note creates a second window', !!second)
if (second) {
	opened.push(second)
	const child = await connect(app.port, (page) => page.id === second.id)
	for (let i = 0; i < 60 && !(await child.js(`!!document.querySelector('.viewer-bar h2')`)); i++) await sleep(150)
	check('the new window opens the note', (await child.js(`document.querySelector('.viewer-bar h2')?.textContent`)) === 'Alpha note')
	check('the new window is simple', (await child.js(`JSON.stringify(window.voidnotes.windows.params())`)).includes('"simple":true'))
	check('the new window is distraction-free', await child.js(`document.querySelector('.shell')?.classList.contains('distraction')`))
	child.close()
}
const stored = JSON.parse(await readFile(app.settingsPath, 'utf8'))
check('window bounds are remembered', !!stored.windows && Object.keys(stored.windows).length > 0, JSON.stringify(stored.windows ?? {}))

await js(`window.voidnotes.windows.open({ viewMode: 'edit' })`)
const third = await waitForPage(new Set([mainPage.id, ...opened.map((page) => page.id)]))
check('a new window without a note is created', !!third)
if (third) {
	opened.push(third)
	const child = await connect(app.port, (page) => page.id === third.id)
	for (let i = 0; i < 60 && !(await child.js(`!!document.querySelector('.placeholder')`)); i++) await sleep(150)
	check('a new window starts with no note open', await child.js(`!!document.querySelector('.placeholder')`))
	// The empty state's only call to action used to depend on the sidebar's
	// title box, which distraction-free mode hides.
	await child.press('p', { ctrl: true, shift: true })
	await sleep(150)
	await child.type('distraction', '.palette input')
	await sleep(150)
	await child.clickText('.palette-item', 'Toggle distraction-free')
	check('a window with no note open can go distraction-free', await child.waitFor(`document.querySelector('.shell').classList.contains('distraction')`))
	await child.js(`document.querySelector('.placeholder button').click()`)
	check('the empty-state New note button creates a note', await child.waitFor(`document.querySelector('.viewer-bar h2')?.textContent === 'Untitled' && !document.querySelector('.viewer-error')`))
	child.close()
}

console.log('closing a note:')
await press('p', { ctrl: true, shift: true })
await sleep(150)
await type('Close note')
await clickText('.palette-item', 'Close note')
await sleep(200)
check('Close note clears the editor', await js(`!!document.querySelector('.placeholder')`))

for (const page of opened) await closePage(page)
await sleep(600)
const afterClose = JSON.parse(await readFile(app.settingsPath, 'utf8'))
check('closing a window forgets it, so it does not reopen next launch',
	!afterClose.windows || Object.keys(afterClose.windows).length === 0,
	JSON.stringify(afterClose.windows ?? {}))
await app.close()
summary()
