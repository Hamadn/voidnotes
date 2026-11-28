// Pasted and dropped images become content-addressed assets with note-relative links.
import { readFile, readdir } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { join } from 'node:path'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('images')
const { vault } = app
const notePath = join(vault, 'work', 'alpha.md')
const { js, press, type, send } = app.cdp

const png = (hex) => Buffer.from(hex, 'base64')
const first = png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==')
const second = png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
const widgets = async () => JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('.cm-content img.vn-inline-image')].map(i => ({ src: i.dataset.vnSrc, alt: i.alt })))`))
const disk = () => readFile(notePath, 'utf8')

async function dispatchImage(kind, name, bytes) {
	await js(`(() => {
		const bytes = new Uint8Array([${Array.from(bytes).join(',')}])
		const data = new DataTransfer()
		data.items.add(new File([bytes], ${JSON.stringify(name)}, { type: 'image/png' }))
		const element = document.querySelector('.cm-content')
		if (${kind === 'paste'}) {
			element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
		} else {
			element.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true }))
			element.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: 10, clientY: 10 }))
		}
	})()`)
}

await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Alpha note'))?.click()`)
for (let i = 0; i < 40 && !(await js(`!!document.querySelector('.title-input')`)); i++) await sleep(100)

console.log('paste:')
await dispatchImage('paste', 'shot.png', first)
for (let i = 0; i < 40 && !(await js(`!!document.querySelector('.cm-content')?.textContent.includes('![')`)); i++) await sleep(100)
const pasted = await widgets()
check('paste inserts an image widget', pasted.length === 1 && pasted[0].alt === 'shot', JSON.stringify(pasted))
check('link is relative to the nested note', pasted[0]?.src?.includes('../assets/'), JSON.stringify(pasted))
check('asset is stored in the vault', (await readdir(join(vault, 'assets'))).length === 1)
check('toolbar has an Insert image button', await js(`[...document.querySelectorAll('.editor-toolbar button')].some(e=>e.textContent==='Image')`))

console.log('dedupe and plain text:')
await dispatchImage('paste', 'again.png', first)
await sleep(400)
check('identical bytes reuse the asset', (await readdir(join(vault, 'assets'))).length === 1)
const beforeText = (await widgets()).length
await js(`(() => {
	const data = new DataTransfer()
	data.setData('text/plain', 'plain text')
	document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
})()`)
await sleep(200)
check('plain text paste leaves images alone', (await widgets()).length === beforeText)

console.log('preview:')
await js(`window.voidnotes.settings.update({ viewMode: 'split' })`)
await sleep(500)
check('preview renders the pasted image', await js(`!!document.querySelector('.preview img')`))
const image = await js(`JSON.stringify({ src: document.querySelector('.preview img')?.getAttribute('src'), rel: document.querySelector('.preview img')?.dataset.vnSrc, loaded: !!document.querySelector('.preview img')?.naturalWidth })`)
const imageInfo = JSON.parse(image)
check('preview keeps the relative link for resizing', imageInfo.rel?.includes('../assets/'), image)
check('preview loads the image as a data URL', imageInfo.src?.startsWith('data:image/png;base64,'), image)
check('image actually renders', imageInfo.loaded, image)
check('resize handle is present', await js(`!!document.querySelector('.image-resize-handle')`))
await js(`(() => {
	const handle = document.querySelector('.image-resize-handle')
	const box = handle.getBoundingClientRect()
	handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: box.x, clientY: box.y }))
	document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: box.x + 40, clientY: box.y }))
	document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
})()`)
await sleep(400)
await sleep(300)
const resized = await disk()
check('resize writes a width into the markdown', resized.includes('{width='), resized)
check('resize keeps the markdown image syntax', resized.includes('![shot]('), resized)
check('resize keeps the asset link', resized.includes('../assets/'), resized)
check('preview applies the stored width', await js(`(document.querySelector('.preview img')?.getBoundingClientRect().width ?? 0) > 10`))

console.log('\ndrag cleanup:')
await js(`(() => {
	window.__pointerListeners = 0
	const add = EventTarget.prototype.addEventListener
	const remove = EventTarget.prototype.removeEventListener
	EventTarget.prototype.addEventListener = function (type, ...rest) {
		if (type === 'pointermove' && this === document) window.__pointerListeners++
		return add.call(this, type, ...rest)
	}
	EventTarget.prototype.removeEventListener = function (type, ...rest) {
		if (type === 'pointermove' && this === document) window.__pointerListeners--
		return remove.call(this, type, ...rest)
	}
})()`)
const baseline = Number(await js(`window.__pointerListeners`))
await js(`document.querySelector('.image-resize-handle')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }))`)
const during = Number(await js(`window.__pointerListeners`))
check('a drag registers document listeners', during > baseline, `${baseline} -> ${during}`)
await js(`[...document.querySelectorAll('.floating-view button')].find((b) => b.textContent === 'Edit')?.click()`)
await sleep(400)
const after = Number(await js(`window.__pointerListeners`))
check('preview is gone in edit mode', await js(`!document.querySelector('.preview')`))
check('unmounting the preview removes drag listeners', after === baseline, `${baseline}/${during}/${after}`)

console.log('drop and commands:')
const beforeDrop = (await widgets()).length
await dispatchImage('drop', 'dropped.png', second)
await sleep(500)
check('drop inserts a second image', (await widgets()).length === beforeDrop + 1)
check('different bytes get a separate asset', (await readdir(join(vault, 'assets'))).length === 2)
await press('p', { ctrl: true, shift: true })
await sleep(150)
await type('insert image')
await sleep(150)
check('palette exposes Insert image', await js(`[...document.querySelectorAll('.palette-item')].some(e=>e.textContent.includes('Insert image'))`))
await press('Escape', {}, '.palette input')

await send('Emulation.setDeviceMetricsOverride', { width: 700, height: 800, deviceScaleFactor: 1, mobile: false })
await sleep(200)
const overflow = await js(`JSON.stringify(['.shell','.viewer-pane','.editor-shell','.preview'].flatMap(s=>[...document.querySelectorAll(s)].map(e=>({s,sw:e.scrollWidth,cw:e.clientWidth}))).filter(x=>x.sw>x.cw+1))`)
check('no horizontal overflow at 700px', overflow === '[]', overflow)
await send('Emulation.clearDeviceMetricsOverride')

await app.close()
summary()
