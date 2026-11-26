// Export/import commands are registered; dialogs are deliberately not opened.
import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('export')
const { js, press, type } = app.cdp

await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Alpha note'))?.click()`)
for (let i = 0; i < 40 && !(await js(`!!document.querySelector('.title-input')`)); i++) await sleep(100)

console.log('bridge:')
const api = await js(`JSON.stringify(Object.keys(window.voidnotes.exporter))`)
check('exporter bridge exposes note, vault and import', api === '["note","vault","import"]', api)

console.log('palette:')
await press('p', { ctrl: true, shift: true })
await sleep(150)
await type('export')
await sleep(150)
const exports = await js(`JSON.stringify([...document.querySelectorAll('.palette-item')].map(e=>e.textContent))`)
check('Markdown export command exists', exports.includes('Export note as Markdown…'), exports)
check('HTML export command exists', exports.includes('Export note as HTML…'), exports)
check('PDF export command exists', exports.includes('Export note as PDF…'), exports)
check('export-all command exists', exports.includes('Export all notes as Markdown…'), exports)
await type('import markdown folder')
await sleep(150)
const imports = await js(`JSON.stringify([...document.querySelectorAll('.palette-item')].map(e=>e.textContent))`)
check('import command exists', imports.includes('Import markdown folder…'), imports)
await press('Escape', {}, '.palette input')

check('no error surfaced without opening a dialog', await js(`!document.querySelector('.viewer-error')`))

await app.close()
summary()
