// Keyboard and screen-reader basics for the two primary navigation surfaces.
import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('a11y')
const { js } = app.cdp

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
await sleep(250)
check('Enter opens the focused note', await js(`!!document.querySelector('.viewer-bar h2')`))

await app.close()
summary()
