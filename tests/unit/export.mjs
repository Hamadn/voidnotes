// HTML rendering and file-mapping helpers for export / import.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const { applyWidths, ExportStore, listMarkdownFiles, pendingTempHtml, releaseTempHtml, renderHtml, stripWidths, tempHtml } =
	await loadModule('export-main', 'src/main/export.ts')

section('html')
const html = renderHtml('A <title>', '<p>body</p>')
check('document is self-contained', html.startsWith('<!doctype html>') && html.includes('<style>') && html.includes('<p>body</p>'))
check('title is escaped', html.includes('A &lt;title&gt;') && !html.includes('<title>A <title>'))
check('exported html has a restrictive CSP', html.includes('Content-Security-Policy') && html.includes("default-src 'none'") && html.includes("object-src 'none'"))
const stripped = stripWidths('![pic](img.png){width=120}\n\n![plain](other.png)')
check('width attribute is removed from markdown', stripped.body === '![pic](img.png)\n\n![plain](other.png)')
check('width map keeps the value', stripped.widths.get('img.png') === 120 && stripped.widths.has('other.png') === false)
const widths = new Map([['img.png', 120]])
check('width applies with src after other attributes', applyWidths('<img alt="pic" src="img.png">', widths).includes('style="width:120px"'))
check('width applies with single-quoted src', applyWidths("<img src='img.png' alt='pic'>", widths).includes('style="width:120px"'))
check('an existing style is extended', applyWidths('<img src="img.png" style="height:auto">', widths).includes('style="height:auto; width:120px"'))

section('file mapping')
const base = await mkdtemp(join(tmpdir(), 'vn-export-'))
const source = join(base, 'source')
await mkdir(join(source, 'nested'), { recursive: true })
await mkdir(join(source, '.hidden'), { recursive: true })
await writeFile(join(source, 'one.md'), 'first')
await writeFile(join(source, 'nested', 'two.md'), 'second')
await writeFile(join(source, '.hidden', 'skip.md'), 'skip')
await writeFile(join(source, 'notes.txt'), 'ignore')
const files = await listMarkdownFiles(source)
check('lists only markdown files', files.length === 2 && files[0] === 'nested/two.md' && files[1] === 'one.md', files.join(', '))

section('store')
const vault = join(base, 'vault')
await mkdir(join(vault, 'work'), { recursive: true })
await mkdir(join(vault, 'assets'), { recursive: true })
const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
await writeFile(join(vault, 'assets', 'img.png'), image)
await writeFile(join(vault, 'work', 'note.md'), '---\ntitle: My Note\n---\n\n![pic](../assets/img.png){width=120}\n')
await writeFile(join(vault, 'root.md'), '---\ntitle: Root\n---\n\nRoot body.\n')
await writeFile(join(vault, 'one.md'), '---\ntitle: Existing\n---\n\nExisting body.\n')
const store = new ExportStore(vault)

check('markdown export reads the original file', (await store.markdown('work/note.md')).includes('![pic]'))
const outside = join(base, 'outside.md')
await writeFile(outside, 'secret')
let escaped = false
try { await store.markdown('../outside.md') } catch { escaped = true }
check('export rejects paths outside the vault', escaped)
await writeFile(join(vault, 'notes..md'), 'dots are fine')
check('dots inside a filename are allowed', (await store.markdown('notes..md')) === 'dots are fine')
await rm(join(vault, 'notes..md'))
const exported = await store.html('work/note.md')
check('html export embeds images as data URLs', exported.includes('data:image/png;base64,'), exported)
check('html export applies the stored width', exported.includes('style="width:120px"'), exported)
await writeFile(join(vault, 'work', 'twice.md'), '---\ntitle: Twice\n---\n\n![pic](../assets/img.png)\n\n![pic](../assets/img.png)\n')
const twice = await store.html('work/twice.md')
check('every duplicate image is inlined', (twice.match(/data:image\/png;base64,/g) ?? []).length === 2 && !twice.includes('src="../assets/img.png"'))
const temp = await tempHtml('x'.repeat(3 * 1024 * 1024))
check('large HTML is written to a temp file, not a data URL', (await readFile(temp, 'utf8')).length === 3 * 1024 * 1024)
check('temp HTML is tracked for cleanup', pendingTempHtml().includes(temp))
await releaseTempHtml(temp)
check('released temp HTML is removed and untracked', !pendingTempHtml().includes(temp) && !(await import('node:fs')).existsSync(temp))
check('save name comes from the title', (await store.saveName('work/note.md', 'html')) === 'My Note.html')

const destination = join(base, 'exported')
check('export all returns a count', (await store.allMarkdown(destination)) === 4)
check('exported notebooks are preserved', (await readFile(join(destination, 'work', 'note.md'), 'utf8')).includes('![pic]'))

const imported = await store.importFolder(source)
check('import copies markdown files', imported === 2)
check('imported notes keep their folders', (await readFile(join(vault, 'nested', 'two.md'), 'utf8')) === 'second')
check('import never overwrites', (await readFile(join(vault, 'one.md'), 'utf8')).includes('Existing body.'))
const collisionTarget = await import('node:fs').then((fs) => fs.existsSync(join(vault, 'one-2.md')))
check('collision gets a unique name', collisionTarget)

await rm(base, { recursive: true, force: true })
summary()
