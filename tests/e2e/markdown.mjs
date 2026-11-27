// Markdown extensions in the preview and the table-of-contents command.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'

const app = await startApp('markdown')
const { js, press, type } = app.cdp

await writeFile(join(app.vault, 'work', 'render.md'), [
	'---',
	'title: Render test',
	'---',
	'',
	'# Alpha',
	'',
	'line one :smile:',
	'line two $x^2$',
	'',
	'$$y^2$$',
	'',
	'https://youtu.be/dQw4w9WgXcQ',
	'',
	'![remote](https://example.com/blocked.png)',
	'',
	'```mermaid',
	'graph TD;',
	'A-->B;',
	'```',
	''
].join('\n'))

for (let i = 0; i < 60; i++) {
	if (await js(`[...document.querySelectorAll('.row')].some(e=>e.textContent.includes('Render test'))`)) break
	await sleep(200)
}
await js(`[...document.querySelectorAll('.row')].find(e=>e.textContent.includes('Render test'))?.click()`)
for (let i = 0; i < 60; i++) {
	if (await js(`!!document.querySelector('.preview .vn-mermaid svg')`)) break
	await sleep(200)
}
await sleep(300)

console.log('preview rendering:')
check('emoji shortcode renders', await js(`document.querySelector('.preview').textContent.includes('😄')`))
check('inline math renders as MathML', await js(`!!document.querySelector('.preview .vn-math math')`))
check('display math renders as a block', await js(`!!document.querySelector('.preview .vn-math-block math')`))
check('single newline becomes a break', await js(`!!document.querySelector('.preview p br')`))
check('youtube link becomes a privacy embed', await js(`document.querySelector('.preview iframe')?.src.includes('youtube-nocookie.com/embed/dQw4w9WgXcQ')`))
check('CSP allows the youtube frame', await js(`document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content.includes('youtube-nocookie.com')`))
check('CSP blocks plugins and base hijacking', await js(`(()=>{const c=document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content||''; return c.includes("object-src 'none'") && c.includes("base-uri 'none'") && c.includes("script-src 'self'")})()`))
check('youtube embed has a fallback link', await js(`document.querySelector('.preview .vn-embed-link')?.href.includes('youtube.com/watch?v=dQw4w9WgXcQ')`))
check('mermaid block renders as SVG', await js(`!!document.querySelector('.preview .vn-mermaid svg')`))
check('remote images get a placeholder', await js(`!!document.querySelector('.preview .remote-image-blocked')`))

console.log('\ntable of contents command:')
await js(`document.querySelector('.cm-content')?.focus()`)
await press('p', { ctrl: true, shift: true })
await sleep(200)
await type('Insert table of contents')
await sleep(150)
check('command is listed in the palette', await js(`document.querySelector('.palette')?.textContent.includes('Insert table of contents')`))
await press('Enter', {}, '.palette input')
await sleep(250)
check('TOC is inserted into the note', await js(`document.querySelector('.cm-content')?.textContent.includes('- [Alpha](#alpha)')`))

await app.close()
summary()
