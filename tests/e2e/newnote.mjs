import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary, section } from '../helpers/check.mjs'

// Slow every note read so the editor is guaranteed to mount before its body
// arrives. That is the race that used to reject the first autosave of a new
// note ('' base vs stored '\n') and show "This note changed on disk".
process.env.VOIDNOTES_TEST_READ_DELAY_MS = '700'

const app = await startApp('newnote')
const { js, press, type, clickText, waitFor } = app.cdp

const bodyText = () => js(`document.querySelector('.cm-content')?.textContent ?? ''`)
const errorText = () => js(`document.querySelector('.viewer-error')?.textContent ?? ''`)
const diskBody = (title) =>
	js(
		`window.voidnotes.notes.list().then(async (l) => { const n = l.find(x => x.title === ${JSON.stringify(title)}); return n ? (await window.voidnotes.notes.read(n.path)).body : null })`
	)
const selectRow = (name) =>
	js(`[...document.querySelectorAll('.row')].find(e => e.textContent.includes(${JSON.stringify(name)}))?.click()`)

async function mountEditor(title) {
	for (let i = 0; i < 120; i++) {
		if (await js(`!!document.querySelector('.cm-content') && document.querySelector('.title-input')?.value === ${JSON.stringify(title)}`)) return true
		if (await js(`!!document.querySelector('.blank-slate button')`)) await clickText('.blank-slate button', 'Start writing')
		await sleep(50)
	}
	return false
}

async function createNote(title) {
	await js(`document.querySelector('input[aria-label="New note title or notebook"]')?.focus()`)
	await type(title, 'input[aria-label="New note title or notebook"]')
	await press('Enter', {}, 'input[aria-label="New note title or notebook"]')
	await sleep(30)
	return mountEditor(title)
}

async function typeBody(text) {
	await js(`document.querySelector('.cm-content')?.focus()`)
	await js(`document.execCommand('insertText', false, ${JSON.stringify(text)})`)
}

for (let i = 0; i < 80 && !(await js(`!!document.querySelector('.shell')`)); i++) await sleep(100)
for (let i = 0; i < 80 && !(await js(`[...document.querySelectorAll('.row')].some(e => e.textContent.includes('Alpha note'))`)); i++) await sleep(100)
check('fixture notes render', await js(`!![...document.querySelectorAll('.row')].some(e => e.textContent.includes('Alpha note'))`), 'fixture rows missing')

section('new note: typing before the body loads is kept (switch away)')
const early = 'Early body typed before load.'
check('new note mounts an editor', await createNote('Race switch'))
await typeBody(early)
// Switch before the delayed initial read lands: the unmount flush is the only
// thing that can save these keystrokes.
await sleep(50)
await selectRow('Alpha note')
await sleep(2200)
check('switching away does not report a changed-on-disk error', (await errorText()) === '', await errorText())
check('typed body was written to disk on switch', ((await diskBody('Race switch')) ?? '').includes(early), await diskBody('Race switch'))
await selectRow('Race switch')
await waitFor(`document.querySelector('.title-input')?.value === 'Race switch'`)
check('coming back shows the typed body', await waitFor(`document.querySelector('.cm-content')?.textContent.includes(${JSON.stringify(early)})`), await bodyText())
check('no error after returning', (await errorText()) === '', await errorText())

section('new note: typing before the body loads is kept (stay open)')
const late = 'Late body typed while loading.'
check('second new note mounts an editor', await createNote('Race stay'))
await typeBody(late)
// Let the delayed initial read resolve while the editor is still mounted.
await sleep(2000)
check('editor still holds the typed body', ((await bodyText()) ?? '').includes(late), await bodyText())
check('no conflict banner', await js(`!document.querySelector('.conflict-banner')`))
check('no app error', (await errorText()) === '', await errorText())
check('save settles to Saved', await waitFor(`document.querySelector('.save-state')?.textContent === 'Saved'`), await js(`document.querySelector('.save-state')?.textContent ?? ''`))
check('typed body was written to disk after load', ((await diskBody('Race stay')) ?? '').includes(late), await diskBody('Race stay'))

await app.close()
summary()
