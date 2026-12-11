// Keyboard and screen-reader basics for the two primary navigation surfaces.
import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('a11y')
const { js, waitFor } = app.cdp

console.log('sidebar tree:')
check('sidebar is a tree', await js(`document.querySelector('.sidebar-body')?.getAttribute('role') === 'tree'`))
check('tree rows expose level and expansion state', await js(`[...document.querySelectorAll('.tree-row')].some(e => e.getAttribute('aria-level') === '1' && e.hasAttribute('aria-expanded'))`))
check('Tab is not trapped in the sidebar', await js(`(() => {
	const b = document.querySelector('.sidebar-body')
	b.focus()
	const e = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
	b.dispatchEvent(e)
	return !e.defaultPrevented
})()`))

console.log('\nnote list:')
check('rows are listbox options', await js(`document.querySelector('.rows')?.getAttribute('role') === 'listbox' && !!document.querySelector('.rows .row[role="option"]')`))
check('rows are focusable with a selected state', await js(`(() => {
	const row = document.querySelector('.rows .row')
	row.focus()
	return document.activeElement === row && row.hasAttribute('aria-selected')
})()`))
await js(`document.querySelector('.rows .row')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`)
check('Enter opens the focused note', await waitFor(`!!document.querySelector('.viewer-bar h2')`))

console.log('\ndialog focus:')
await js(`[...document.querySelectorAll('.sidebar-actions button')].find(b => b.textContent === 'Commands').focus()`)
const opener = await js(`document.activeElement?.textContent`)
await js(`[...document.querySelectorAll('.sidebar-actions button')].find(b => b.textContent === 'Commands').click()`)
await sleep(100)
check('palette is modal and focuses its input', await js(`document.querySelector('.palette')?.getAttribute('aria-modal') === 'true' && document.activeElement?.matches('.palette input')`))
await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))`)
await sleep(50)
check('Tab stays inside the palette', await js(`!!document.activeElement?.closest('.palette')`))
await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`)
await sleep(100)
check('Escape closes the palette', await js(`!document.querySelector('.palette')`))
check('focus returns to the opener', await js(`document.activeElement?.textContent === ${JSON.stringify(opener)}`))

console.log('\nmodal shortcut gating:')
await js(`[...document.querySelectorAll('.sidebar-actions button')].find(b => b.textContent === 'Commands').click()`)
await sleep(100)
await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }))`)
await sleep(100)
check('global shortcuts do not fire behind a dialog', await js(`!document.querySelector('.editor-chrome .find-bar')`))
await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`)
await sleep(100)

console.log('\ndestructive confirmation:')
const before = await js(`window.voidnotes.notes.list().then(ns => ns.length)`)
await js(`[...document.querySelectorAll('.viewer-bar button')].find(b => b.textContent === 'Trash')?.click()`)
check('trash asks for confirmation', await waitFor(`!!document.querySelector('.confirm-dialog') && document.querySelector('.confirm-dialog button.danger')?.textContent === 'Move to trash'`))
await js(`document.querySelector('.confirm-dialog button.danger')?.click()`)
await sleep(350)
check('trash happens only after confirmation', await js(`window.voidnotes.notes.list().then(ns => ns.length === ${before - 1})`))

console.log('\naccessible names:')
check('every list control has a label', await js(`[...document.querySelectorAll('.notelist input, .notelist select')].every(e => !!e.getAttribute('aria-label'))`))
check('vault button says what it does', await js(`[...document.querySelectorAll('.sidebar-actions button')].some(b => b.textContent.trim() === 'Change vault')`))
check('sort select names the active order on hover', await js(`!!document.querySelector('.notelist select')?.getAttribute('title')`))
check('status dots expose role and label', await js(`[...document.querySelectorAll('.status-dot')].every(e => e.getAttribute('role') === 'img' && !!e.getAttribute('aria-label'))`))

console.log('\nstatus and navigation:')
await js(`document.querySelector('.rows .row')?.click()`)
await sleep(200)
check('a skip link targets the viewer', await js(`(() => {
	const link = document.querySelector('.skip-link')
	return link?.getAttribute('href') === '#viewer' && !!document.getElementById('viewer')
})()`))
check('save state is announced politely', await js(`document.querySelector('.save-state')?.getAttribute('aria-live') === 'polite'`))
check('faint text meets AA contrast', await js(`getComputedStyle(document.documentElement).getPropertyValue('--vn-text-faint').trim() === '#9aa5b5'`))
check('view toggles are always in the DOM for keyboard users', await js(`[...document.querySelectorAll('.floating-view button')].map(b => b.textContent).join(',') === 'Edit,Split,Preview'`))

console.log('\neditor and palette names:')
check('tag input has a persistent accessible name', await js(`document.querySelector('.tags-bar input')?.getAttribute('aria-label') === 'Add tag'`))
await js(`document.querySelector('.cm-content')?.focus()`)
check('focused editor shows a focus ring', await waitFor(`getComputedStyle(document.querySelector('.cm-editor')).outlineStyle === 'solid' && getComputedStyle(document.querySelector('.cm-editor')).outlineColor !== 'rgba(0, 0, 0, 0)'`))
await js(`[...document.querySelectorAll('.sidebar-actions button')].find(b => b.textContent === 'Commands')?.click()`)
await sleep(100)
check('palette combobox carries the dialog title as its name', await js(`document.querySelector('.palette input[role="combobox"]')?.getAttribute('aria-label') === document.querySelector('.palette')?.getAttribute('aria-label') && !!document.querySelector('.palette input[role="combobox"]')?.getAttribute('aria-label')`))
await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`)
await sleep(100)

await app.close()
summary()
