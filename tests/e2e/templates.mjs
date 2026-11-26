import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('templates')
const { vault, userData } = app
const { send, js, press, type, setSelect, click, clickText, dialogs } = app.cdp
for (let i = 0; i < 60; i++) {
	if (await js('!!document.querySelector(".shell")')) break
	await sleep(200)
}
await sleep(300)

await press('n', { ctrl: true, shift: true })
for (let i = 0; i < 40 && !(await js(`!!document.querySelector('.blank-slate')`)); i++) await sleep(100)
check('new empty note shows the blank slate', await js(`!!document.querySelector('.blank-slate')`))
const before = Number(await js(`document.querySelector('.list-title .count').textContent`))
const title = await js(`document.querySelector('.viewer-bar h2')?.textContent`)
await js(`[...document.querySelectorAll('.blank-slate button')].find(e=>e.textContent==='Choose a template')?.click()`)
await sleep(200)
check('template palette opens', await js(`document.querySelector('.palette-prefix')?.textContent === 'New from template'`))
await press('Enter', {}, '.palette input')
for (let i = 0; i < 40 && !(await js(`!!document.querySelector('.cm-content')?.textContent.includes('Template body')`)); i++) await sleep(100)
const after = Number(await js(`document.querySelector('.list-title .count').textContent`))
check('no second file is created', after === before, `${before} -> ${after}`)
check('the same note stays open', (await js(`document.querySelector('.viewer-bar h2')?.textContent`)) === title)
check('template body fills that note', await js(`document.querySelector('.cm-content')?.textContent.includes('Template body')`))
check('no title dialog appears', await js(`!document.querySelector('.template-dialog')`))

console.log('\npalette command still creates a new note:')
await press('p', { ctrl: true, shift: true })
await sleep(150)
await type('new note from template', '.palette input')
await press('Enter', {}, '.palette input')
await sleep(200)
check('template palette opens from commands', await js(`document.querySelector('.palette-prefix')?.textContent === 'New from template'`))
await press('Enter', {}, '.palette input')
await sleep(200)
check('title dialog appears for new-from-template', await js(`!!document.querySelector('.template-dialog input')`))
await js(`document.querySelector('.template-dialog').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`)
await app.close()
summary()
