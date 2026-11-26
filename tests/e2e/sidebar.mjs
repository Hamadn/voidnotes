import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('sidebar')
const { vault, userData } = app
const { send, js, press, type, setSelect, click, clickText, dialogs } = app.cdp
for (let i = 0; i < 60; i++) {
	if (await js('!!document.querySelector(".shell")')) break
	await sleep(200)
}

console.log('sidebar collapse:')
const hasNested = async () =>
	js(`[...document.querySelectorAll('.sidebar-body .tree-row')].some(e => e.textContent.includes('nested'))`)
check('nested notebook starts visible', await hasNested())
await js(`[...document.querySelectorAll('.sidebar-body .tree-row')].find(e => e.textContent.includes('work')).querySelector('.tree-chevron').click()`)
await sleep(100)
check('chevron hides descendants', !(await hasNested()))
await js(`[...document.querySelectorAll('.sidebar-body .tree-row')].find(e => e.textContent.includes('work')).querySelector('.tree-chevron').click()`)
await sleep(100)
check('chevron shows descendants again', await hasNested())

console.log('\nkeyboard:')
await js(`document.querySelector('.sidebar-body').focus()`)
await js(`document.querySelector('.sidebar-body').dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true}))`)
await sleep(50)
check('Tab jumps from sidebar to note-list search', await js(`document.activeElement?.placeholder === 'Search these notes'`))

console.log('\nbulk move:')
await js(`document.querySelectorAll('.rows > .row')[1].click()`)
await sleep(100)
await js(`document.querySelectorAll('.rows > .row')[3].dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}))`)
await sleep(100)
const rangeCount = await js(`document.querySelector('.bulk-bar span')?.textContent`)
await js(`(() => { const s=document.querySelector('.bulk-bar select'); const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(s,'__root__'); s.dispatchEvent(new Event('change',{bubbles:true})); })()`)
await sleep(400)
check('bulk bar closes after move', await js(`!document.querySelector('.bulk-bar')`))
check('range followed the displayed rows (3 notes)', rangeCount === '3 selected', rangeCount)

console.log('\nempty state:')
await js(`(() => { const i=document.querySelector('.list-tools input'); const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; s.call(i,'zzzz'); i.dispatchEvent(new Event('input',{bubbles:true})); })()`)
await sleep(100)
check('no-results message explains the query', await js(`document.querySelector('.empty')?.textContent.includes('No notes match “zzzz”')`))
await app.close()
summary()
