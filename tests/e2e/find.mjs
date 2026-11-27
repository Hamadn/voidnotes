import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('find')
const { vault, userData } = app
const { send, js, press, type, setSelect, click, clickText, dialogs } = app.cdp
const doc = () => js(`document.querySelector('.cm-content')?.textContent ?? ''`)
for (let i = 0; i < 60; i++) {
	if (await js('!!document.querySelector(".shell")')) break
	await sleep(200)
}
await sleep(300)
await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Alpha note'))?.click()`)
for (let i = 0; i < 40 && !(await js(`!!document.querySelector('.cm-content')`)); i++) await sleep(100)

await press('f', { ctrl: true })
await sleep(150)
check('Ctrl+F opens the editor find bar', await js(`!!document.querySelector('.editor-chrome .find-bar input[aria-label="Find"]')`))
check('replace field is present', await js(`!!document.querySelector('.find-bar input[aria-label="Replace with"]')`))

await type('Alpha', '.find-bar input[aria-label="Find"]')
check('match count updates', (await js(`document.querySelector('.find-count')?.textContent`)) === '1 of 1')
await type('Beta', '.find-bar input[aria-label="Replace with"]')
await click('Replace', '.find-bar button')
await sleep(250)
check('Replace writes the replacement text', (await doc()).includes('Beta summary') && !(await doc()).includes('Alpha summary'))

await type('text', '.find-bar input[aria-label="Find"]')
await type('word', '.find-bar input[aria-label="Replace with"]')
await click('All', '.find-bar button')
await sleep(250)
check('Replace All replaces every match', (await doc()).includes('More body word.') && !(await doc()).includes('body text'))

await click('Aa', '.find-bar button')
await type('beta', '.find-bar input[aria-label="Find"]')
check('case-sensitive toggle excludes different case', (await js(`document.querySelector('.find-count')?.textContent`)) === 'No matches')
await click('Aa', '.find-bar button')
check('case-insensitive finds it again', (await js(`document.querySelector('.find-count')?.textContent`)) === '1 of 1')

await click('.*', '.find-bar button')
await type('b.t', '.find-bar input[aria-label="Find"]')
check('regex toggle matches a pattern', Number((await js(`document.querySelector('.find-count')?.textContent`)).split(' of ')[1]) >= 1)
await type('(', '.find-bar input[aria-label="Find"]')
check('invalid regex is reported', await js(`!!document.querySelector('.find-error') && document.querySelector('.find-count')?.textContent === 'Invalid pattern'`))
await click('.*', '.find-bar button')
await js(`[...document.querySelectorAll('.find-bar button')].find(e=>e.textContent==='×')?.click()`)
check('close button hides the bar', await js(`!document.querySelector('.editor-chrome .find-bar')`))
await app.close()
summary()
