import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('preferences', {
	// An old-style keymap: missing defaults must be merged in on load.
	keys: { body: { 'mod-shift-p': 'palette:toggle', 'mod-x': 'my:custom' } }
})
const { vault, userData, keysPath } = app
const { send, js, press, type, setSelect, click, clickText, dialogs } = app.cdp
for (let i = 0; i < 60; i++) {
	if (await js('!!document.querySelector(".shell")')) break
	await sleep(200)
}
await sleep(300)

console.log('old keymap upgrade + Ctrl+,:')
const merged = JSON.parse(await readFile(keysPath, 'utf8'))
check('missing defaults were merged into keys.json', merged.body['mod-,'] === 'app:preferences' && merged.body['mod-x'] === 'my:custom')
await press(',', { ctrl: true })
await sleep(200)
check('Ctrl+, opens Preferences', await js(`!!document.querySelector('.preferences')`))

console.log('\ntag dot color:')
await js(`[...document.querySelectorAll('.preferences-nav button')].find(e=>e.textContent.includes('Tags & notebooks')).click()`)
await sleep(150)
check('tag color controls are listed', await js(`[...document.querySelectorAll('.preferences-body label')].some(e=>e.textContent.includes('#work'))`))
await js(`(() => {const label=[...document.querySelectorAll('.preferences-body label')].find(e=>e.textContent.includes('#work'));const s=label.querySelector('select');const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(s,'red');s.dispatchEvent(new Event('change',{bubbles:true}));})()`)
await sleep(250)
const colors = JSON.parse(await readFile(`${vault}/.vault/tags.json`, 'utf8'))
check('color is written to .vault/tags.json', colors.work === 'red', JSON.stringify(colors))
check('sidebar dot uses the chosen color', await js(`[...document.querySelectorAll('.sidebar-body .tag-dot')].some(e=>e.className.includes('tag-red'))`))
await js(`document.querySelector('.preferences-close').click()`)
await app.close()
summary()
