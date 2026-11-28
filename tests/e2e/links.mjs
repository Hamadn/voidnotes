// Hover previews for internal links in the rendered preview.
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { join } from 'node:path'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('links')
const { vault } = app
const { js, press, send, type } = app.cdp

const notePath = join(vault, 'work', 'alpha.md')
const source = await readFile(notePath, 'utf8')
await writeFile(notePath, `${source}\n[Beta note](beta.md) · [Missing](missing.md) · [External](https://example.com)\n`)
await sleep(600)

await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Alpha note'))?.click()`)
for (let i = 0; i < 40 && !(await js(`!!document.querySelector('.title-input')`)); i++) await sleep(100)
await js(`window.voidnotes.settings.update({ viewMode: 'split' })`)
await sleep(500)

const hoverLink = (text) => js(`(() => {
	const link = [...document.querySelectorAll('.preview a')].find(e=>e.textContent===${JSON.stringify(text)})
	if (!link) return false
	link.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }))
	return true
})()`)
const focusLink = (text) => js(`(() => {
	const link = [...document.querySelectorAll('.preview a')].find(e=>e.textContent===${JSON.stringify(text)})
	if (!link) return false
	link.dispatchEvent(new FocusEvent('focus', { bubbles: false }))
	return true
})()`)

console.log('hover:')
check('internal links render in the preview', await js(`[...document.querySelectorAll('.preview a')].some(e=>e.textContent==='Beta note')`))
check('hover targets an internal link', await hoverLink('Beta note'))
await sleep(350)
check('card shows the target title', await js(`document.querySelector('.link-preview strong')?.textContent === 'Beta note'`))
check('card shows notebook, tags and excerpt', await js(`(() => {
	const card = document.querySelector('.link-preview')
	return card?.textContent.includes('work') && card.textContent.includes('#work') && card.textContent.includes('Beta summary')
})()`))
await js(`document.querySelector('.link-preview')?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }))`)
await sleep(400)
check('card stays while the pointer is on it', await js(`!!document.querySelector('.link-preview')`))
await js(`document.querySelector('.link-preview button')?.click()`)
await sleep(300)
check('card opens the target note', await js(`document.querySelector('.viewer-bar h2')?.textContent === 'Beta note'`))

console.log('dismissal:')
await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Alpha note'))?.click()`)
await sleep(400)
await hoverLink('Beta note')
await sleep(300)
await press('Escape')
await sleep(100)
check('Escape closes the card', await js(`!document.querySelector('.link-preview')`))
check('focus shows the card immediately', await focusLink('Beta note'))
await sleep(100)
check('focused link has a card', await js(`!!document.querySelector('.link-preview')`))
await sleep(600)
await js(`window.dispatchEvent(new Event('scroll'))`)
await sleep(100)
check('scrolling closes the card', await js(`!document.querySelector('.link-preview')`))

console.log('non-notes:')
check('missing note link is hovered', await hoverLink('Missing'))
await sleep(350)
check('missing note has no card', await js(`!document.querySelector('.link-preview')`))
check('external link is hovered', await hoverLink('External'))
await sleep(350)
check('external link has no card', await js(`!document.querySelector('.link-preview')`))

console.log('layout:')
await send('Emulation.setDeviceMetricsOverride', { width: 700, height: 800, deviceScaleFactor: 1, mobile: false })
await sleep(700)
check('link can be hovered at narrow width', await hoverLink('Beta note'))
await sleep(350)
const box = await js(`JSON.stringify(document.querySelector('.link-preview')?.getBoundingClientRect() ?? null)`)
check('card stays inside the viewport', (() => {
	const b = JSON.parse(box)
	return !!b && b.left >= 0 && b.right <= 700
})(), box)
const overflow = await js(`JSON.stringify(['.preview-wrap','.preview'].flatMap(s=>[...document.querySelectorAll(s)].map(e=>({s,sw:e.scrollWidth,cw:e.clientWidth}))).filter(x=>x.sw>x.cw+1))`)
check('no horizontal overflow at 700px', overflow === '[]', overflow)
await send('Emulation.clearDeviceMetricsOverride')

console.log('\nfind in preview:')
await js(`document.querySelector('.preview-find-toggle')?.click()`)
await sleep(150)
check('preview find bar opens', await js(`!!document.querySelector('.preview-find input')`))
await js(`document.querySelector('.preview')?.firstElementChild?.setAttribute('data-persist', '1')`)
await type('Beta', '.preview-find input')
await sleep(250)
check('find wraps matches in marks', await js(`document.querySelectorAll('mark.preview-hit').length >= 1`))
check('find keeps the rendered DOM', await js(`document.querySelector('.preview')?.firstElementChild?.getAttribute('data-persist') === '1'`))
await type('note', '.preview-find input')
await sleep(250)
check('changing the query clears old marks', await js(`[...document.querySelectorAll('mark.preview-hit')].length > 0 && [...document.querySelectorAll('mark.preview-hit')].every(m => m.textContent.toLowerCase() === 'note')`))

await app.close()
summary()
