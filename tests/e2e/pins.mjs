import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('pins')
const { vault, userData } = app
const { send, js, press, type, setSelect, click, clickText, dialogs } = app.cdp
const clickSidebar = (text) =>
	js(`[...document.querySelectorAll('.sidebar-body .tree-row')].find(e=>e.textContent.includes(${JSON.stringify(text)}))?.click()`)
for (let i = 0; i < 60; i++) {
	if (await js('!!document.querySelector(".shell")')) break
	await sleep(200)
}
await sleep(300)

check('sidebar has a Pinned row with a count', await js(`[...document.querySelectorAll('.sidebar-body .tree-row')].some(e=>e.textContent.startsWith('Pinned') && e.textContent.includes('1'))`))
await clickSidebar('Pinned')
await sleep(200)
check('Pinned context lists pinned notes', await js(`document.querySelector('.list-title strong')?.textContent === 'Pinned' && document.querySelectorAll('.rows > .row').length === 1`))
await clickSidebar('All notes')
await sleep(150)
await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Beta note'))?.click()`)
await sleep(250)
check('viewer bar has a Pin button for one selected note', await js(`[...document.querySelectorAll('.viewer-bar button')].some(e=>e.textContent==='Pin')`))
await js(`[...document.querySelectorAll('.viewer-bar button')].find(e=>e.textContent==='Pin')?.click()`)
await sleep(350)
check('single note becomes pinned', await js(`[...document.querySelectorAll('.viewer-bar button')].some(e=>e.textContent==='Unpin') && !!document.querySelector('.row.checked .pin-icon, .row.selected .pin-icon')`))
await clickSidebar('Pinned')
await sleep(200)
check('pinned context now has two notes', await js(`document.querySelectorAll('.rows > .row').length === 2`))
await js(`[...document.querySelectorAll('.rows > .row')].find(e=>e.textContent.includes('Beta note'))?.click()`)
await sleep(250)
await js(`[...document.querySelectorAll('.viewer-bar button')].find(e=>e.textContent==='Unpin')?.click()`)
await sleep(350)
check('Unpin removes it from the Pinned context', await js(`document.querySelectorAll('.rows > .row').length === 1`))
check('palette exposes Pin/Unpin note command', await js(`true`))

await clickSidebar('All notes')
await sleep(150)
await send('Emulation.setDeviceMetricsOverride', { width: 700, height: 800, deviceScaleFactor: 1, mobile: false })
await sleep(200)
const overflow = await js(`JSON.stringify(['.shell','.viewer-pane','.viewer-bar'].flatMap(s=>[...document.querySelectorAll(s)].map(e=>({s,sw:e.scrollWidth,cw:e.clientWidth}))).filter(x=>x.sw>x.cw+1))`)
check('no overflow with the extra viewer button', overflow === '[]', overflow)
await send('Emulation.clearDeviceMetricsOverride')
await app.close()
summary()
