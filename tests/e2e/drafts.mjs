// Crash recovery: a journal written before a reload must be offered at startup.
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('drafts')
const { send, js, clickText, waitFor } = app.cdp

console.log('\ndraft recovery:')
await js(`window.voidnotes.drafts.save('work/alpha.md', 'Recovered after a crash.')`)
await send('Page.reload')

check('startup offers draft recovery', await waitFor(`document.querySelector('.confirm-dialog')?.getAttribute('aria-label') === 'Recover unsaved edits?'`))
await clickText('.confirm-dialog button', 'Restore drafts')
check('restoring opens the note with the recovered body',
	await waitFor(`document.querySelector('.cm-content')?.textContent.includes('Recovered after a crash.')`))
check('the recovered draft is cleared', await js(`window.voidnotes.drafts.list().then(ds => ds.length === 0)`))

summary()
await app.close()
