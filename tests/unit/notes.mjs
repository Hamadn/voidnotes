// Scanning, frontmatter parsing, store ops, the watcher and pure text helpers.
import { chmod, mkdir, rm, readFile, writeFile, utimes, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'
import { fixtureDir } from '../helpers/paths.mjs'

const { VaultStore } = await loadModule('vault', 'src/main/vault.ts')
const { etagOf, newNoteId, noteIdForPath, buildNoteMeta, decodeNote, excerptOf, MAX_NOTE_BYTES, searchableText, scanDirectory, scanFull, scanVault, slugifyFilename, splitNote, uniqueWrite } = await loadModule('notes', 'src/main/notes.ts')
const { parseCodeBlockInfo } = await loadModule('codeblock', 'src/shared/codeblock.ts')
const { diffReplace, flipTask } = await loadModule('text', 'src/shared/text.ts')

const vault = join(fixtureDir('unit-notes'), 'vault')

// ── fixture ──────────────────────────────────────────────────────────────────
await rm(vault, { recursive: true, force: true })
await mkdir(`${vault}/plans`, { recursive: true })
await mkdir(`${vault}/journals`)
await mkdir(`${vault}/.trash`)
await mkdir(`${vault}/.git`)
await writeFile(
	`${vault}/plans/keymap-cheatsheet.md`,
	`---\ntitle: Keymap cheatsheet\ntags: [nvim, keymaps]\nstatus: active\ncreated: 2026-11-10\nupdated: 2026-11-15\n---\n\nBody here.\n`
)
await writeFile(
	`${vault}/journals/day-one.md`,
	`---\ntags: [diary, misc]\n---\n\n# Journal entry one\n\nNo title in frontmatter.\n`
)
await writeFile(`${vault}/scratch.md`, 'no frontmatter at all\n\n## nothing to see\n')
await writeFile(`${vault}/.trash/hidden.md`, 'hidden')
await writeFile(`${vault}/.git/config`, '[core]')
await writeFile(`${vault}/not-a-note.txt`, 'ignore me')

// make the root note's mtime deterministic
await utimes(`${vault}/scratch.md`, new Date('2026-11-01T10:00:00Z'), new Date('2026-11-12T10:00:00Z'))

// ── scan + parsing ───────────────────────────────────────────────────────────
console.log('scan:')
const notes = await scanVault(vault)
check('finds exactly 3 notes (dot-dirs and non-md ignored)', notes.length === 3, JSON.stringify(notes.map((n) => n.path)))

const byPath = Object.fromEntries(notes.map((n) => [n.path, n]))
const plans = byPath['plans/keymap-cheatsheet.md']
const journal = byPath['journals/day-one.md']
const scratch = byPath['scratch.md']

check('frontmatter title/tags/status parsed', plans?.title === 'Keymap cheatsheet' && plans?.tags.join(',') === 'nvim,keymaps' && plans?.status === 'active')
check('notebook = parent folder', plans?.notebook === 'plans')
check('title falls back to first # heading', journal?.title === 'Journal entry one')
check('tags parse from frontmatter without title', journal?.tags.join(',') === 'diary,misc')
check('title falls back to filename; status none', scratch?.title === 'scratch' && scratch?.status === 'none')
check('updated falls back to mtime; created to birthtime', scratch?.updated === '2026-11-12' && scratch?.created === new Date().toISOString().slice(0,10), `${scratch?.created} / ${scratch?.updated}`)
check('sorted by updated desc', notes[0]?.path === 'journals/day-one.md', `first=${notes[0]?.path}`)

const errors = console.error
console.error = () => {}
try {
	await writeFile(`${vault}/broken.md`, '---\ntitle: [unclosed\n---\nbody\n')
	const indexed = await scanFull(vault)
	check('a corrupt note does not break the index scan', indexed.some((entry) => entry.path === 'scratch.md'))
	const listed = await scanVault(vault)
	check('a corrupt note does not break the note list', listed.some((note) => note.path === 'scratch.md'))
} finally {
	console.error = errors
	await rm(`${vault}/broken.md`)
}
console.error = () => {}
try {
	await mkdir(`${vault}/no-access`, { recursive: true })
	await writeFile(`${vault}/no-access/secret.md`, 'secret\n')
	await chmod(`${vault}/no-access`, 0o000)
	try {
		const partiallyListed = await scanVault(vault)
		check('an unreadable directory does not break the note list', partiallyListed.some((note) => note.path === 'scratch.md'))
	} finally {
		await chmod(`${vault}/no-access`, 0o755)
	}
} finally {
	console.error = errors
	await rm(`${vault}/no-access`, { recursive: true, force: true })
}
// ── size cap ─────────────────────────────────────────────────────────────────
console.log('caps:')
const capDir = join(fixtureDir('unit-notes'), 'cap')
await rm(capDir, { recursive: true, force: true })
await mkdir(capDir, { recursive: true })
console.error = () => {}
try {
	await writeFile(join(capDir, 'big.md'), 'x'.repeat(MAX_NOTE_BYTES + 1))
	const skipped = []
	const bigNotes = await scanVault(capDir, (rel) => skipped.push(rel))
	check('a note over the cap is skipped, not loaded', bigNotes.length === 0 && skipped.join(',') === 'big.md', JSON.stringify(skipped))
	const wholeDir = await scanDirectory(capDir)
	check('the same cap applies to a single-directory scan', wholeDir.length === 0)
} finally {
	console.error = errors
}
await rm(join(capDir, 'big.md'))
await writeFile(join(capDir, 'edge.md'), 'x'.repeat(MAX_NOTE_BYTES))
check('a note exactly at the cap still lists', (await scanVault(capDir)).length === 1)
await rm(capDir, { recursive: true, force: true })

check('legacy notes report a path-derived id', scratch?.id === noteIdForPath('scratch.md') && notes.every((n) => typeof n.id === 'string' && n.id.startsWith('path:')))
check('etag is a sha256 of the raw file', scratch?.etag === etagOf(await readFile(`${vault}/scratch.md`, 'utf8')))
check('fresh ids are namespaced and unique', newNoteId().startsWith('note:') && newNoteId() !== newNoteId())

// ── store ops ────────────────────────────────────────────────────────────────
console.log('store:')
let changes = 0
const store = new VaultStore(vault, () => changes++)
store.open()
await sleep(150) // watcher warm-up

const created = await store.create('projects/voidnotes', 'Scan ideas')
const createdBody = await readFile(`${vault}/projects/voidnotes/Scan ideas.md`, 'utf8')
check('create writes frontmatter file at slug path', created.path === 'projects/voidnotes/Scan ideas.md' && created.title === 'Scan ideas')
const today = new Date().toISOString().slice(0, 10)
check('created note parses back with today date + active status', created.created === today && created.status === 'active' && created.notebook === 'projects/voidnotes', JSON.stringify(created))
check('created raw body keeps title frontmatter', createdBody.includes('title: Scan ideas'))
check('created note has a persisted note: id', created.id.startsWith('note:') && splitNote(createdBody).frontmatter['id'] === created.id)
if (process.platform !== 'win32') {
	const mode = (await stat(`${vault}/projects/voidnotes/Scan ideas.md`)).mode & 0o777
	check('created notes are owner-only', mode === 0o600, `mode=${mode.toString(8)}`)
}
check('created etag matches the raw file', created.etag === etagOf(createdBody))

await store.create('projects/voidnotes', 'Scan ideas')
const afterDup = await scanVault(vault)
check('second create gets unique filename', afterDup.some((n) => n.path === 'projects/voidnotes/Scan ideas-2.md'))

let claimedBeforeWrite = false
const claimed = await uniqueWrite(`${vault}/projects/voidnotes`, 'Claimed', 'body', (candidate) => {
	claimedBeforeWrite = !existsSync(candidate)
})
check('uniqueWrite claims a path before creating the file', claimedBeforeWrite && existsSync(claimed))

await store.trash('projects/voidnotes/Scan ideas-2.md')
const afterTrash = await scanVault(vault)
check('trash moves into .trash/ and out of scan', !afterTrash.some((n) => n.path.includes('Scan ideas-2')) && exists(`${vault}/.trash/Scan ideas-2.md`))

// ── watcher ──────────────────────────────────────────────────────────────────
console.log('watcher:')
await sleep(300)
changes = 0
await writeFile(`${vault}/journals/day-one.md`, '---\ntags: [diary]\n---\n\n# Journal entry one\n\nEdited by nvim.\n')
await sleep(700)
check('external edit fires exactly one debounced change', changes === 1, `got ${changes}`)

changes = 0
await store.create('', 'Self write check')
await store.trash('Self write check.md')
await sleep(700)
check('self-writes do NOT fire change events', changes === 0, `got ${changes}`)

// ── safety ───────────────────────────────────────────────────────────────────
console.log('safety:')
let escaped = false
try {
	await store.read('../../etc/passwd')
} catch {
	escaped = true
}
check('path traversal rejected', escaped)

check('slugify strips forbidden chars', slugifyFilename('a/b:c*d?"e"<f>|') === 'a-b-c-d-e-f' && slugifyFilename('') === 'untitled')
check('slugify avoids Windows device names', slugifyFilename('CON') === 'CON_' && slugifyFilename('com1') === 'com1_' && slugifyFilename('aux.txt') === 'aux.txt_' && slugifyFilename('console') === 'console' && slugifyFilename('COM10') === 'COM10')
const emojiSlug = slugifyFilename('😀'.repeat(70))
check('slugify slices by code point, never splitting a surrogate pair', [...emojiSlug].length === 60 && !/[\uD800-\uDBFF]$/.test(emojiSlug))

// ── editor data path (step 3) ────────────────────────────────────────────────
console.log('editor:')

const split = splitNote('---\ntitle: Keymap cheatsheet\ntags: [nvim]\n---\n\n# Keymap cheatsheet\n\nbody text\n')
check('splitNote parses frontmatter and body', split.frontmatter['title'] === 'Keymap cheatsheet' && split.body.includes('body text'))

const fenced = parseCodeBlockInfo('js filename="my file.js" line=1-10 title="Setup"')
check('code-block attrs: quoted values keep spaces', fenced.lang === 'js' && fenced.attrs['filename'] === 'my file.js' && fenced.attrs['line'] === '1-10' && fenced.attrs['title'] === 'Setup')
const plain = parseCodeBlockInfo('python')
const messy = parseCodeBlockInfo('  ==weird==')
check('code-block attrs: bare language, junk tolerated', plain.lang === 'python' && Object.keys(plain.attrs).length === 0 && messy.lang === '==weird==')

// write: preserves frontmatter, bumps updated, replaces body
const wpath = 'journals/day-one.md'
const savedMeta = await store.write(wpath, 'Edited in voidnotes.')
const afterWrite = splitNote(await readFile(`${vault}/journals/day-one.md`, 'utf8'))
check('write replaces body, keeps other frontmatter', afterWrite.body.trim() === 'Edited in voidnotes.' && afterWrite.frontmatter['tags'] !== undefined && afterWrite.frontmatter['tags'].join(',') === 'diary', JSON.stringify(afterWrite.frontmatter))
check('write bumps updated to today', savedMeta.updated === new Date().toISOString().slice(0, 10) && savedMeta.title === 'day-one')
check('write persists a legacy id without changing it', savedMeta.id === journal?.id && afterWrite.frontmatter['id'] === journal?.id)
check('write changes the etag', savedMeta.etag !== journal?.etag)
await store.updateFrontmatter(wpath, { id: 'note:forged' })
check('frontmatter patches cannot replace the id', splitNote(await store.read(wpath)).frontmatter['id'] === journal?.id)
const currentBody = splitNote(await store.read(wpath)).body
await store.updateFrontmatter(wpath, { updated: '2000-01-01' })
const noopMeta = await store.write(wpath, currentBody)
check('unchanged body does not bump updated', noopMeta.updated === '2000-01-01', noopMeta.updated)
const realMeta = await store.write(wpath, 'A real edit.')
check('changed body bumps updated', realMeta.updated === new Date().toISOString().slice(0, 10))

const crlfPath = 'plans/crlf.md'
await writeFile(`${vault}/${crlfPath}`, '---\ntitle: CRLF\n---\r\n\r\nLine one\r\nLine two\r\n')
await store.updateFrontmatter(crlfPath, { updated: '2000-01-02' })
const crlfBody = splitNote(await store.read(crlfPath)).body.replace(/\r\n/g, '\n')
const crlfMeta = await store.write(crlfPath, crlfBody)
check('line-ending-only differences count as unchanged', crlfMeta.updated === '2000-01-02', crlfMeta.updated)
check('an unchanged CRLF note keeps its line endings', (await readFile(`${vault}/${crlfPath}`, 'utf8')).includes('\r\n'))

// diffReplace: minimal ranges, null on identical (never move the caret for no-ops)
check('diffReplace: identical is null', diffReplace('same', 'same') === null)
check('diffReplace: pure append touches nothing before it', JSON.stringify(diffReplace('hello', 'hello world')) === JSON.stringify({ from: 5, to: 5, insert: ' world' }))
check('diffReplace: middle edit is minimal', JSON.stringify(diffReplace('abcdef', 'abcXef')) === JSON.stringify({ from: 3, to: 4, insert: 'X' }))
check('diffReplace: empty to content', JSON.stringify(diffReplace('', 'new')) === JSON.stringify({ from: 0, to: 0, insert: 'new' }))
check('diffReplace: multiline edit trims shared head/tail', JSON.stringify(diffReplace('# H1\nold line\n\nend', '# H1\nnew line\n\nend')) === JSON.stringify({ from: 5, to: 8, insert: 'new' }))

// flipTask: index aligns with rendered checkbox order
const tasks = '- [ ] open\n- [x] done\n  - [ ] nested'
check('flipTask: first checkbox flips on', flipTask(tasks, 0) === '- [x] open\n- [x] done\n  - [ ] nested')
check('flipTask: checked box flips off', flipTask(tasks, 1) === '- [ ] open\n- [ ] done\n  - [ ] nested')
check('flipTask: nested checkbox by index', flipTask(tasks, 2)?.endsWith('- [x] nested') === true)
check('flipTask: out of range is null', flipTask(tasks, 3) === null && flipTask('no tasks here', 0) === null)
check('flipTask: numbered task list', flipTask('1. [ ] item', 0) === '1. [x] item')

console.log('\nmeta edge cases:')
const born = new Date('2026-01-02T00:00:00Z')
const modified = new Date('2026-03-04T00:00:00Z')
check('title ignores headings inside fenced code',
	buildNoteMeta('x.md', '```\n# Not a heading\n```\n\n# Real title\n\nbody\n', born, modified).title === 'Real title' &&
	buildNoteMeta('x.md', '~~~\n# Also not\n~~~\n\n# Tilde real\n', born, modified).title === 'Tilde real')
check('a fence with an info string inside the block is content, not a close',
	buildNoteMeta('x.md', '```\n```js\n# Not a title\n```\n\n# Real\n', born, modified).title === 'Real' &&
	buildNoteMeta('x.md', '~~~\n~~~js\n# Not a title\n~~~\n\n# Real\n', born, modified).title === 'Real')
check('a shorter fence never closes a longer one',
	buildNoteMeta('x.md', '````\n```\n# Still code\n````\n\n# Real\n', born, modified).title === 'Real')
check('CRLF fences are recognised',
	buildNoteMeta('x.md', '```\r\n# Not a title\r\n```\r\n\r\n# Real\r\n', born, modified).title === 'Real')
check('excerpt skips a fence opened with an info string',
	excerptOf('```\n```js\ninside\n```\n\nafter\n') === 'after',
	excerptOf('```\n```js\ninside\n```\n\nafter\n'))
check('tags dedupe case-insensitively, keeping first display form',
	buildNoteMeta('x.md', '---\ntags: [Work, work, WORK, Other]\n---\n\nbody\n', born, modified).tags.join(',') === 'Work,Other')
check('invalid frontmatter dates fall back to stat times',
	buildNoteMeta('x.md', "---\ncreated: '2026-13-45'\nupdated: 'someday'\n---\n\nbody\n", born, modified).created === '2026-01-02' &&
	buildNoteMeta('x.md', "---\ncreated: '2026-02-30'\n---\n\nbody\n", born, modified).created === '2026-01-02')
check('valid dates are kept, datetimes normalized to the date',
	buildNoteMeta('x.md', "---\ncreated: '2026-02-28'\nupdated: '2026-02-27T10:00:00Z'\n---\n\nbody\n", born, modified).created === '2026-02-28' &&
	buildNoteMeta('x.md', "---\nupdated: '2026-02-27T10:00:00Z'\n---\n\nbody\n", born, modified).updated === '2026-02-27')
check('searchable text keeps fenced code searchable', searchableText('```\nzxqvbn();\n```\n\nprose\n').includes('zxqvbn'))

console.log('\nencodings:')
check('valid utf-8 decodes unchanged', decodeNote(Buffer.from('héllo “x”\n', 'utf8')) === 'héllo “x”\n')
check('windows-1252 bytes decode faithfully', decodeNote(Buffer.from([0x93, 0x94, 0xe9, 0x97])) === '“”é—')
check('utf-16le BOM decodes', decodeNote(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('héllo', 'utf16le')])) === 'héllo')
let binaryRejected = false
try { decodeNote(Buffer.from([0x00, 0x01, 0xff, 0x02])) } catch { binaryRejected = true }
check('binary bytes with NULs are rejected, not decoded', binaryRejected)
const encDir = join(fixtureDir('unit-notes'), 'enc')
await rm(encDir, { recursive: true, force: true })
await mkdir(encDir, { recursive: true })
await writeFile(join(encDir, 'legacy.md'), Buffer.from('# Caf\xe9\n\n\x93quoted\x94 body\n', 'latin1'))
const encNotes = await scanVault(encDir)
check('a windows-1252 note lists with its real title', encNotes.length === 1 && encNotes[0].title === 'Café', JSON.stringify(encNotes.map((n) => n.title)))
const encFull = await scanFull(encDir)
check('a windows-1252 note is full-text searchable', encFull.length === 1 && encFull[0].text.includes('café') && encFull[0].text.includes('quoted'))
await rm(encDir, { recursive: true, force: true })

store.close()
function exists(p) {
	return existsSync(p)
}

summary()
