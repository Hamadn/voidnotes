import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('shell')
const { vault, userData } = app
const { send, js, press, type, setSelect, click, clickText, dialogs } = app.cdp
// wait for the shell to mount
for (let i = 0; i < 60; i++) {
	if (await js('!!document.querySelector(".shell")')) break
	await sleep(200)
}
check('app renders the shell', await js('!!document.querySelector(".shell")'))

console.log('\ncontent:')
const sidebar = await js(`JSON.stringify([...document.querySelectorAll('.sidebar-body .tree-row')].map(e => e.textContent.trim()))`)
check('sidebar has All notes / notebook / tags / templates / trash', ['All notes5', 'work4', 'nested1', '#work2', '#planning1', '#research1', 'Templates1', 'Trash1'].every((s) => sidebar.includes(s)), sidebar)
check('notebook tree has collapse chevrons', await js(`document.querySelectorAll('.tree-chevron').length >= 1`))
check('tag dots use token colors', await js(`[...document.querySelectorAll('.tag-dot')].some(e => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)')`))
let header = await js(`JSON.stringify({title:document.querySelector('.list-title strong').textContent,count:document.querySelector('.list-title .count').textContent,options:document.querySelectorAll('.list-tools select option').length,search:document.querySelector('.list-tools input').placeholder})`)
header = JSON.parse(header)
check('note-list header: title, count, 6 sort orders, search', header.title === 'All notes' && header.count === '5' && header.options === 6 && header.search === 'Search these notes', JSON.stringify(header))
check('rows carry excerpt, status icon and tags', await js(`!!document.querySelector('.row-excerpt') && !!document.querySelector('.status-dot') && !!document.querySelector('.tag-chip')`))
check('pinned section sits above the rest', await js(`(() => { const h = [...document.querySelectorAll('.section-header')].map(e=>e.textContent); return h[0]==='Pinned' && h[1]==='All notes' })()`))

console.log('\nlayout at several widths:')
for (const width of [1248, 1000, 820, 700, 560]) {
	await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false })
	await sleep(150)
	const overflow = await js(`JSON.stringify(['.shell','.sidebar','.sidebar-header','.sidebar-body','.notelist','.note-list-header','.viewer-pane','.viewer-bar','.row','.row-title','.row-meta'].flatMap(s => [...document.querySelectorAll(s)].map(e => ({s, sw:e.scrollWidth, cw:e.clientWidth}))).filter(x => x.sw > x.cw + 1))`)
	check(`no horizontal overflow at ${width}px`, overflow === '[]', overflow)
	if (width <= 820) {
		check(`panes stack at ${width}px`, await js(`(() => {
			const panes = document.querySelector('.panes')
			return !panes || getComputedStyle(panes).flexDirection === 'column'
		})()`))
	}
	if (width === 560) {
		check('sidebar gives way at 560px', await js(`getComputedStyle(document.querySelector('.sidebar')).display === 'none'`))
	}
}
await send('Emulation.clearDeviceMetricsOverride')

console.log('\ninteractions:')
// tag chip -> tag context
await js(`[...document.querySelectorAll('.tag-chip')].find(e=>e.textContent.includes('planning')).click()`)
await sleep(100)
check('tag chip switches to the tag context', await js(`document.querySelector('.list-title strong').textContent === '#planning' && document.querySelectorAll('.row').length === 1`))

// back to all notes, then search
await js(`[...document.querySelectorAll('.sidebar-body .tree-row')].find(e=>e.textContent.includes('All notes')).click()`)
await sleep(100)
await js(`(() => { const i=document.querySelector('.list-tools input'); const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; s.call(i,'beta'); i.dispatchEvent(new Event('input',{bubbles:true})); })()`)
await sleep(100)
check('search filters the current list', await js(`document.querySelectorAll('.row').length === 1 && document.querySelector('.row-name').textContent === 'Beta note'`))
await js(`(() => { const i=document.querySelector('.list-tools input'); const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; s.call(i,''); i.dispatchEvent(new Event('input',{bubbles:true})); })()`)
await sleep(100)

// sort
await js(`(() => { const s=document.querySelector('.list-tools select'); const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(s,'title-desc'); s.dispatchEvent(new Event('change',{bubbles:true})); })()`)
await sleep(100)
check('sort menu reorders rows', await js(`JSON.stringify([...document.querySelectorAll('.rows > .row .row-name')].map(e=>e.textContent)) === JSON.stringify(['Alpha note','Search target','Root note','Deep note','Beta note'])`))

// shift-click range -> bulk bar -> pin
// Both events land in one React batch; the anchor must come from the ref.
await js(`(() => {
	const rows = [...document.querySelectorAll('.rows > .row')]
	rows[1].dispatchEvent(new MouseEvent('click', { bubbles: true }))
	rows[3].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
})()`)
await sleep(100)
check('shift-click selects a range and opens bulk actions', await js(`!!document.querySelector('.bulk-bar') && document.querySelector('.bulk-bar span').textContent === '3 selected'`))
await js(`[...document.querySelectorAll('.bulk-bar button')].find(e=>e.textContent === 'Pin').click()`)
await sleep(300)
check('bulk pin creates a pinned section', await js(`document.querySelectorAll('.section-header')[0]?.textContent === 'Pinned' && document.querySelectorAll('.rows > .row').length === 5`))

// appearance cycle: System -> Dark -> Light
const before = await js(`document.documentElement.style.getPropertyValue('--vn-accent')`)
await js(`[...document.querySelectorAll('.sidebar-actions button')].find(e=>e.title==='Cycle theme').click()`)
await sleep(100)
const afterDark = await js(`document.documentElement.style.getPropertyValue('--vn-accent')`)
await js(`[...document.querySelectorAll('.sidebar-actions button')].find(e=>e.title==='Cycle theme').click()`)
await sleep(100)
const afterLight = await js(`JSON.stringify({accent:document.documentElement.style.getPropertyValue('--vn-accent'),label:[...document.querySelectorAll('.sidebar-actions button')].find(e=>e.title==='Cycle theme').textContent,appearance:document.documentElement.dataset.appearance})`)
check('appearance cycles System -> Dark -> Light and swaps tokens', afterDark === before && JSON.parse(afterLight).accent === '#0969da' && JSON.parse(afterLight).appearance === 'light', `${before} / ${afterDark} / ${afterLight}`)

// trash context -> read-only preview
await js(`[...document.querySelectorAll('.sidebar-body .tree-row')].find(e=>e.textContent.includes('Trash')).click()`)
await sleep(150)
check('trash context lists the trashed note', await js(`document.querySelector('.list-title strong').textContent === 'Trash' && document.querySelector('.row-name').textContent === 'Old note'`))
await js(`document.querySelector('.rows > .row').click()`)
await sleep(350)
check('trash note opens read-only in the preview', await js(`!document.querySelector('.editor-host') && document.querySelector('.preview')?.textContent.includes('Trashed note body')`))

console.log('\ndestructive confirmation:')
await js(`[...document.querySelectorAll('.viewer-bar button')].find(e=>e.textContent==='Delete forever')?.click()`)
await sleep(120)
check('delete forever asks first', await js(`!!document.querySelector('.confirm-dialog') && window.voidnotes.notes.listTrash().then(ns => ns.length > 0)`))
await clickText('.confirm-dialog button', 'Cancel')
await sleep(120)
check('cancel keeps the trashed note', await js(`!document.querySelector('.confirm-dialog') && window.voidnotes.notes.listTrash().then(ns => ns.length > 0)`))
await js(`[...document.querySelectorAll('.viewer-bar button')].find(e=>e.textContent==='Delete forever')?.click()`)
await sleep(120)
// A real mouse press is mousedown first; the backdrop must not close the dialog
// before the button's click runs the pending action. Keep a gap to let React flush.
await js(`[...document.querySelectorAll('.confirm-dialog button')].find(e=>e.textContent==='Delete forever')?.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}))`)
await sleep(150)
check('mousedown on the confirm button keeps the dialog open', await js(`!!document.querySelector('.confirm-dialog')`))
await js(`[...document.querySelectorAll('.confirm-dialog button')].find(e=>e.textContent==='Delete forever')?.click()`)
await sleep(350)
check('confirm permanently deletes', await js(`window.voidnotes.notes.listTrash().then(ns => ns.length === 0)`))

// keyboard nav in the sidebar
await js(`document.querySelector('.sidebar-body').focus()`)
await js(`(() => { const b=document.querySelector('.sidebar-body'); b.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})); })()`)
await sleep(50)
check('sidebar arrows move focus', await js(`document.activeElement?.className.includes('tree-row')`))

console.log('\nnavigation guard:')
const appUrl = await js('location.href')
await js(`location.href = 'file:///etc/hostname'`)
await sleep(400)
const afterUrl = await js('location.href')
check('main frame cannot navigate away', afterUrl === appUrl && await js('!!document.querySelector(".shell")'), `${appUrl} -> ${afterUrl}`)

await app.close()
summary()
