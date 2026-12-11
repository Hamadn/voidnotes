import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('editor')
const { vault, userData } = app
const { send, js, press, type, setSelect, click, clickText, dialogs, waitFor } = app.cdp
console.log('editor chrome:')
await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Alpha note'))?.click()`)
for (let i = 0; i < 40 && !(await js(`!!document.querySelector('.title-input')`)); i++) await sleep(100)
check('title bar, tags bar, status and toolbar render', await js(`!!document.querySelector('.title-input') && !!document.querySelector('.tags-bar input') && !!document.querySelector('.editor-meta select') && document.querySelectorAll('.editor-toolbar button').length >= 15`))

await type('Alpha renamed', '.title-input')
await js(`document.querySelector('.title-input').dispatchEvent(new FocusEvent('focusout',{bubbles:true}))`)
await sleep(350)
check('editing the title writes frontmatter and refreshes the list', await js(`[...document.querySelectorAll('.row-name')].some(e=>e.textContent==='Alpha renamed')`))

await type('newtag', '.tags-bar input')
await press('Enter', {}, '.tags-bar input')
await sleep(350)
check('tags bar adds a chip and the sidebar tag section', await js(`!!document.querySelector('.tags-bar .tag-chip') && [...document.querySelectorAll('.sidebar-body .tree-row')].some(e=>e.textContent.includes('#newtag'))`))

await setSelect('completed', 'select[aria-label="Status"]')
await sleep(250)
await press('3', { ctrl: true })
await sleep(250)
check('status picker and status shortcut work', await js(`document.querySelector('select[aria-label="Status"]')?.value === 'on-hold' || [...document.querySelectorAll('.chip')].some(e=>e.textContent.includes('on-hold'))`))

await js(`document.querySelector('.cm-content')?.focus()`)
await clickText('.editor-toolbar button', 'H2')
check('save indicator shows unsaved edits', await js(`['Unsaved changes', 'Saving…'].includes(document.querySelector('.save-state')?.textContent)`))
check('closing with unsaved edits is guarded and recloses after the save', await js(`new Promise((resolve) => { const original = window.close; let closed = false; window.close = () => { closed = true }; const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); const prevented = e.defaultPrevented; setTimeout(() => { window.close = original; resolve(prevented && closed) }, 900) })`))
await sleep(650)
check('toolbar applies a heading', await js(`document.querySelector('.cm-content')?.textContent.includes('##')`))
check('save indicator settles after the save', await js(`document.querySelector('.save-state')?.textContent === 'Saved'`))
check('clean close is not guarded', await js(`(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented })()`))

console.log('\nfind, instructions, view modes:')
await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Search target'))?.click()`)
await sleep(300)
check('instruction block lines are decorated', await waitFor(`[...document.querySelectorAll('.cm-line.vn-instruction-line')].some(e => e.textContent.includes('Secret instruction text'))`))
await press('f', { ctrl: true })
check('editor find bar opens', await waitFor(`!!document.querySelector('.editor-chrome .find-bar')`))
await type('zebra', '.editor-chrome .find-bar input')
check('find counts matches', await waitFor(`document.querySelector('.editor-chrome .find-count')?.textContent !== '0'`))

await js(`document.querySelector('.shell').dispatchEvent(new MouseEvent('mousemove',{bubbles:true}))`)
check('floating view toggles appear', await waitFor(`!!document.querySelector('.floating-view')`))
await clickText('.floating-view button', 'Preview')
check('preview-only mode hides the editor', await waitFor(`!document.querySelector('.editor-shell') && !!document.querySelector('.preview')`))
await clickText('.floating-view button', 'Split')
check('split mode restores the editor', await waitFor(`!!document.querySelector('.editor-shell') && !!document.querySelector('.preview')`))

await press('d', { ctrl: true, shift: true })
check('distraction-free hides the rails', await waitFor(`document.querySelector('.shell').classList.contains('distraction') && getComputedStyle(document.querySelector('.sidebar')).display === 'none'`))
await press('d', { ctrl: true, shift: true })
await sleep(150)

console.log('\nexternal change conflict:')
const conflictPath = await js(`document.querySelector('.viewer-bar h2')?.title`)
await js(`window.voidnotes.notes.write(${JSON.stringify(conflictPath)}, 'External body.')`)
await sleep(100)
await js(`document.querySelector('.cm-content')?.focus()`)
await clickText('.editor-toolbar button', 'H2')
await sleep(700)
check('external edit blocks the autosave', await js(`!!document.querySelector('.conflict-banner')`))
check('disk copy is untouched', await js(`window.voidnotes.notes.read(${JSON.stringify(conflictPath)}).then(c => c.body.includes('External body.'))`))
await clickText('.conflict-banner button', 'Reload from disk')
check('reload clears the banner and loads disk text', await waitFor(`!document.querySelector('.conflict-banner') && document.querySelector('.cm-content')?.textContent.includes('External body.')`))

console.log('\nconflict while switching notes:')
await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Alpha renamed'))?.click()`)
await sleep(300)
await js(`document.querySelector('.cm-content')?.focus()`)
await clickText('.editor-toolbar button', 'H2')
const switchingPath = await js(`document.querySelector('.viewer-bar h2')?.title`)
await js(`window.voidnotes.notes.write(${JSON.stringify(switchingPath)}, 'External during switch.')`)
await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Search target'))?.click()`)
await sleep(800)
check('a conflict on note switch is reported at app level', await js(`!!document.querySelector('.viewer-error')?.textContent.includes('not saved')`))

await app.close()
summary()
