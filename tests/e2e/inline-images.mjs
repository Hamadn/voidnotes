// Inline image widgets follow the inlineImages preference.
import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('inline-images')
const { js, press, send } = app.cdp

async function toggleInlineImages() {
	await press(',', { ctrl: true })
	await sleep(200)
	await js(`[...document.querySelectorAll('.preferences-nav button')].find(e=>e.textContent==='Editing')?.click()`)
	await sleep(150)
	await js(`(() => {
		const label = [...document.querySelectorAll('.preferences-body label')].find(e=>e.textContent.includes('Inline images'))
		label?.querySelector('input')?.click()
	})()`)
	await sleep(400)
	await js(`document.querySelector('.preferences-close')?.click()`)
	await sleep(150)
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64')
const raw = () => js(`document.querySelector('.cm-content')?.textContent ?? ''`)
const widget = () => js(`JSON.stringify((() => {
	const image = document.querySelector('.cm-content img.vn-inline-image')
	return image ? { src: image.getAttribute('src'), rel: image.dataset.vnSrc, alt: image.alt, width: image.style.width } : null
})())`)

await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Alpha note'))?.click()`)
for (let i = 0; i < 40 && !(await js(`!!document.querySelector('.title-input')`)); i++) await sleep(100)

console.log('widget on:')
await js(`(() => {
	const bytes = new Uint8Array([${Array.from(png).join(',')}])
	const data = new DataTransfer()
	data.items.add(new File([bytes], 'shot.png', { type: 'image/png' }))
	document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
})()`)
for (let i = 0; i < 40 && (await widget()) === 'null'; i++) await sleep(100)
const shown = JSON.parse(await widget())
check('image renders inline in the editor', shown !== null, JSON.stringify(shown))
check('widget uses a data URL', shown.src?.startsWith('data:image/png;base64,'), JSON.stringify(shown))
check('widget keeps the vault-relative source', shown.rel?.includes('../assets/'), JSON.stringify(shown))
check('widget keeps the alt text', shown.alt === 'shot', JSON.stringify(shown))
check('raw markdown is replaced by the widget', !(await raw()).includes('![shot]'))

console.log('preference toggle:')
await toggleInlineImages()
check('turning the preference off removes the widget', (await widget()) === 'null')
check('raw markdown returns', (await raw()).includes('![shot]('))
await toggleInlineImages()
for (let i = 0; i < 40 && (await widget()) === 'null'; i++) await sleep(100)
check('turning it back on restores the widget', (await widget()) !== 'null')

console.log('resize:')
await js(`window.voidnotes.settings.update({ viewMode: 'split' })`)
await sleep(500)
check('preview resize handle exists', await js(`!!document.querySelector('.preview .image-resize-handle')`))
await js(`(() => {
	const handle = document.querySelector('.preview .image-resize-handle')
	const box = handle.getBoundingClientRect()
	handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: box.x, clientY: box.y }))
	document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: box.x + 40, clientY: box.y }))
	document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
})()`)
await sleep(500)
const resized = JSON.parse(await widget())
check('widget uses the stored width', resized.width && Number.parseInt(resized.width, 10) > 10, JSON.stringify(resized))
check('widget keeps the image link after resize', resized.rel?.includes('../assets/'), JSON.stringify(resized))

await send('Emulation.setDeviceMetricsOverride', { width: 700, height: 800, deviceScaleFactor: 1, mobile: false })
await sleep(200)
const overflow = await js(`JSON.stringify(['.shell','.viewer-pane','.editor-shell','.cm-content'].flatMap(s=>[...document.querySelectorAll(s)].map(e=>({s,sw:e.scrollWidth,cw:e.clientWidth}))).filter(x=>x.sw>x.cw+1))`)
check('no horizontal overflow at 700px', overflow === '[]', overflow)
await send('Emulation.clearDeviceMetricsOverride')

await app.close()
summary()
