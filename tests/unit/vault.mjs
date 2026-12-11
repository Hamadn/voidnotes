// Store operations: search index, frontmatter, rename/duplicate/move,
// trash/restore/empty, templates/plans and the .vault meta files.
import { mkdir, rm, readFile, writeFile, readdir, chmod } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'
import { fixtureDir } from '../helpers/paths.mjs'

const { VaultStore, feedGap } = await loadModule('vault', 'src/main/vault.ts')
const { splitNote } = await loadModule('notes', 'src/main/notes.ts')

const root = join(fixtureDir('unit-vault'), 'vault')
const project = join(fixtureDir('unit-vault'), 'project')

const ex = (p) => existsSync(p)
await rm(root, { recursive: true, force: true })
await rm(project, { recursive: true, force: true })
await mkdir(`${root}/work`, { recursive: true })
await mkdir(`${root}/work/deep`, { recursive: true })
await mkdir(`${root}/.trash`, { recursive: true })
await mkdir(`${root}/.vault/templates`, { recursive: true })
await mkdir(project, { recursive: true })
await writeFile(`${root}/work/note.md`, '---\ntitle: Alpha note\ntags: [work]\nstatus: active\n---\n\nUnique word zebra here.\n')
await writeFile(`${root}/work/deep/other.md`, '---\ntitle: Other\n---\n\nNothing special.\n')
await writeFile(`${root}/.trash/old.md`, '---\ntitle: Old\ntrashed_from: work\n---\n\nOld body.\n')
await writeFile(`${root}/.vault/templates/t.md`, '---\n_template:\n  title: Plan\ntags: [planning]\n---\n\n## Requirements\n\n- One\n')

let changes = 0
const store = new VaultStore(root, () => changes++)
await store.open()
check('the index is ready when open() resolves', (await store.search('zebra')).length === 1)
await new Promise((r) => setTimeout(r, 200))

console.log('search index:')
check('search matches body words', (await store.search('zebra')).some((n) => n.path === 'work/note.md'))
check('search matches titles', (await store.search('alpha')).some((n) => n.path === 'work/note.md'))
check('search requires all terms', (await store.search('zebra missing')).length === 0)
check('search is case-insensitive', (await store.search('ZEBRA')).length === 1)
await store.write('work/note.md', 'Body replaced with pangolin.\n')
check('index follows in-app edits', (await store.search('pangolin')).length === 1 && (await store.search('zebra')).length === 0)
check('case-insensitive title search survives edits', (await store.search('ALPHA')).some((n) => n.path === 'work/note.md'))
check('case-insensitive body search survives edits', (await store.search('PANGOLIN')).length === 1)

console.log('\nfrontmatter operations:')
const status = await store.updateFrontmatter('work/note.md', { status: 'completed', pinned: true })
check('status and pinned are written', status.status === 'completed' && status.pinned === true)
const cleared = await store.updateFrontmatter('work/note.md', { pinned: undefined })
check('undefined removes a frontmatter key', cleared.pinned === false && !(await readFile(`${root}/work/note.md`, 'utf8')).includes('pinned'))
check('a legacy note keeps its path-derived id after writes', cleared.id === status.id && status.id.startsWith('path:'))

console.log('\nrename / duplicate / move:')
const renamed = await store.rename('work/note.md', 'Renamed Note')
check('rename changes filename and title', renamed.path === 'work/Renamed Note.md' && renamed.title === 'Renamed Note' && !ex(`${root}/work/note.md`))
check('rename preserves the note id', renamed.id === status.id)
const copy = await store.duplicate(renamed.path)
check('duplicate creates a distinct note', copy.path.endsWith('-copy.md') && copy.title.includes('(copy)'))
check('duplicate gets a new id', copy.id !== renamed.id && copy.id.startsWith('note:'))
const moved = await store.move(copy.path, 'work/deep')
check('move relocates across notebooks', moved.path === 'work/deep/Renamed Note-copy.md')
check('move preserves the note id', moved.id === copy.id)

// A legacy note whose id was never persisted (written outside the app and
// never edited) must keep its path-derived identity through rename/move —
// rename used to derive the id from the NEW path after moving the file.
await writeFile(`${root}/work/legacy.md`, '---\ntitle: Legacy\n---\n\nlegacy body\n')
const legacyBefore = (await store.list()).find((n) => n.path === 'work/legacy.md')
const legacyRenamed = await store.rename('work/legacy.md', 'Legacy Renamed')
check('rename of an untouched legacy note preserves its path-derived id', legacyRenamed.id === legacyBefore?.id, `${legacyBefore?.id} -> ${legacyRenamed.id}`)
const legacyMoved = await store.move(legacyRenamed.path, 'work/deep')
check('move of a legacy note preserves its id', legacyMoved.id === legacyBefore?.id)
const noopMove = await store.move(legacyMoved.path, 'work/deep')
check('move to its own notebook is a no-op, not a "-2" copy', noopMove.path === legacyMoved.path && !ex(`${root}/work/deep/Legacy Renamed-2.md`))

console.log('\ntrash / restore / empty:')
await store.trash(renamed.path)
check('trash records the original notebook', ex(`${root}/.trash/Renamed Note.md`) && (await readFile(`${root}/.trash/Renamed Note.md`, 'utf8')).includes('trashed_from: work'))
const restored = await store.restore('.trash/Renamed Note.md')
check('restore returns the note to its notebook', restored.path === 'work/Renamed Note.md' && !ex(`${root}/.trash/Renamed Note.md`) && !(await readFile(`${root}/${restored.path}`, 'utf8')).includes('trashed_from'))
check('trash and restore preserve the note id', restored.id === renamed.id)
await store.trash(renamed.path)
const count = await store.emptyTrash()
check('empty trash deletes files', count >= 1 && (await readdir(`${root}/.trash`)).length === 0, `count=${count}`)

console.log('\ntemplates and plans:')
const fromTemplate = await store.createFromTemplate('.vault/templates/t.md', '', 'My plan')
const raw = await readFile(`${root}/${fromTemplate.path}`, 'utf8')
check('template body is preserved', raw.includes('## Requirements') && raw.includes('- One'))
check('template metadata is replaced', !raw.includes('_template:') && raw.includes('template: .vault/templates/t.md') && raw.includes('title: My plan'))
check('template tags survive the single write', raw.includes('planning') && raw.includes('created:') && raw.includes('updated:'))
check('a note created from a template gets its own id', fromTemplate.id.startsWith('note:') && splitNote(raw).frontmatter['id'] === fromTemplate.id)
const plan = await store.createPlan(project, fromTemplate.path)
check('plan lands in .plans/active', plan.includes('/.plans/active/') && plan.endsWith('-my-plan.md'))
const planRaw = await readFile(plan, 'utf8')
check('plan keeps body, drops template fields', planRaw.includes('## Requirements') && !planRaw.includes('_template:'))

console.log('\nvault meta files:')
await store.writeMeta('tags', { work: 'teal' })
await store.writeMeta('notebooks', { work: 'star' })
check('tag colors round-trip', (await store.readMeta('tags')).work === 'teal')
check('notebook icons round-trip', (await store.readMeta('notebooks')).work === 'star')

console.log('\nnotebook and tag management:')
const nb = await store.createNotebook('work/api-book')
const nbNote = await store.create(nb, 'API note')
check('notebook creation returns its path', nb === 'work/api-book' && nbNote.path.startsWith(`${nb}/`))
await writeFile(`${root}/work/api-book/legacy-nb.md`, '---\ntitle: NB Legacy\n---\n\nnb legacy body\n')
const nbLegacyId = (await store.list()).find((n) => n.path === 'work/api-book/legacy-nb.md')?.id
const nbMoved = await store.renameNotebook(nb, 'work/api-renamed')
check('renaming a notebook moves its notes', nbMoved === 'work/api-renamed' && (await store.list()).some((n) => n.path === 'work/api-renamed/API note.md'))
const nbSearch = await store.search('api note')
check('search follows a renamed notebook without waiting for the watcher',
	nbSearch.some((n) => n.path === 'work/api-renamed/API note.md')
	&& !nbSearch.some((n) => n.path === 'work/api-book/API note.md'))
check('renaming a notebook preserves legacy note ids', (await store.list()).find((n) => n.path === 'work/api-renamed/legacy-nb.md')?.id === nbLegacyId && nbLegacyId !== undefined)
await store.trash('work/api-renamed/legacy-nb.md')
const nbTrashed = await store.deleteNotebook('work/api-renamed')
check('deleting a notebook trashes its notes', nbTrashed === 1 && (await store.listTrash()).some((n) => n.path.includes('API note')))
await store.createTag('api-tag', 'teal')
check('tag colors are persisted', (await store.readMeta('tags'))['api-tag'] === 'teal')
const tagged = await store.create('work', 'Tagged note')
await store.updateFrontmatter(tagged.path, { tags: ['api-tag'] })
const tagRenamed = await store.renameTag('api-tag', 'api-renamed')
check('renaming a tag updates notes', tagRenamed === 1 && (await store.list()).find((n) => n.path === tagged.path)?.tags.includes('api-renamed'))
const tagRemoved = await store.deleteTag('api-renamed')
check('deleting a tag de-associates it', tagRemoved === 1 && !(await store.list()).find((n) => n.path === tagged.path)?.tags.includes('api-renamed'))

const logged = []
const originalError = console.error
console.error = (...args) => logged.push(args.map(String).join(' '))
try {
	await writeFile(`${root}/.vault/tags.json`, '{ broken json')
	const meta = await store.readMeta('tags')
	check('a malformed meta file is ignored and logged', Object.keys(meta).length === 0 && logged.some((line) => line.includes('tags.json')))
} finally {
	console.error = originalError
}

console.log('\npath safety:')
await rm(join(root, '..', 'escape'), { recursive: true, force: true })
const inside = await store.create('work', 'Inside')
check('create writes inside the notebook', inside.path === 'work/Inside.md' && ex(`${root}/work/Inside.md`))
check('created notes carry a note: id', inside.id.startsWith('note:'))
let createEscape = null
try {
	await store.create('../escape', 'Outside')
} catch (err) {
	createEscape = err
}
check('create rejects a notebook outside the vault', createEscape !== null)
check('nothing was written outside the vault', !ex(join(root, '..', 'escape')))
let createDot = null
try {
	await store.create('.vault', 'Hidden')
} catch (err) {
	createDot = err
}
check('create rejects a dot-notebook', createDot !== null)
let moveDot = null
try {
	await store.move('work/deep/other.md', '.trash')
} catch (err) {
	moveDot = err
}
check('move rejects a dot-notebook destination', moveDot !== null && ex(`${root}/work/deep/other.md`))
let readEscape = null
try {
	await store.read('../outside.md')
} catch (err) {
	readEscape = err
}
check('read rejects a path outside the vault', readEscape !== null)
await writeFile(`${root}/.trash/Backslash.md`, '---\ntitle: Backslash\ntrashed_from: ..\\..\\escape\n---\n\nBody.\n')
let backslashRestore = null
try {
	await store.restore('.trash/Backslash.md')
} catch (err) {
	backslashRestore = err
}
check('restore rejects backslash traversal', backslashRestore !== null)
let backslashMove = null
try {
	await store.move('work/deep/other.md', '..\\..\\escape')
} catch (err) {
	backslashMove = err
}
check('move rejects backslash traversal', backslashMove !== null)

console.log('\nsave and create safety:')
const brokenPath = `${root}/work/broken.md`
await writeFile(brokenPath, '---\ntitle: [unclosed\n---\n\nOriginal body.\n')
let malformedError = null
try {
	await store.write('work/broken.md', 'Replacement body.\n')
} catch (err) {
	malformedError = err
}
check('malformed frontmatter blocks the write', malformedError !== null)
check('malformed note is left untouched', (await readFile(brokenPath, 'utf8')).includes('Original body.'))

const [raceA, raceB] = await Promise.all([
	store.create('work', 'Race'),
	store.create('work', 'Race')
])
check('concurrent creates get distinct paths', raceA.path !== raceB.path, `${raceA.path} / ${raceB.path}`)
check('both concurrent notes exist', ex(`${root}/${raceA.path}`) && ex(`${root}/${raceB.path}`))

console.log('\nserialized whole-file writes:')
const patchPath = `${root}/work/patch-race.md`
await writeFile(patchPath, '---\ntitle: Patch race\nstatus: active\n---\n\nOriginal patch body.\n')
const [patchA, patchB] = await Promise.all([
	store.updateFrontmatter('work/patch-race.md', { status: 'on-hold' }),
	store.updateFrontmatter('work/patch-race.md', { pinned: true })
])
const patched = await readFile(patchPath, 'utf8')
check('two concurrent frontmatter patches both land',
	patched.includes('status: on-hold') && patched.includes('pinned: true'),
	patched.split('\n').slice(0, 6).join(' | '))
check('serialized patches keep the body', patched.includes('Original patch body.') && patchA.path === patchB.path)

await Promise.all([
	store.write('work/patch-race.md', 'Editor body after race.\n'),
	store.updateFrontmatter('work/patch-race.md', { status: 'completed' })
])
const afterRace = await readFile(patchPath, 'utf8')
check('a concurrent save and frontmatter patch both land',
	afterRace.includes('Editor body after race.') && afterRace.includes('status: completed'),
	afterRace.split('\n').slice(0, 6).join(' | '))

await writeFile(`${root}/work/rename-race.md`, '---\ntitle: Rename race\nstatus: active\n---\n\nBefore rename.\n')
await Promise.all([
	store.write('work/rename-race.md', 'Edited before rename.\n'),
	store.rename('work/rename-race.md', 'Renamed race')
])
const renamedRace = await readFile(`${root}/work/Renamed race.md`, 'utf8')
check('a save queued before a rename lands in the renamed note',
	!ex(`${root}/work/rename-race.md`) && renamedRace.includes('Edited before rename.') && renamedRace.includes('title: Renamed race'),
	renamedRace.split('\n').slice(0, 5).join(' | '))

await writeFile(`${root}/work/move-race.md`, '---\ntitle: Move race\n---\n\nBefore move.\n')
await Promise.all([
	store.write('work/move-race.md', 'Edited before move.\n'),
	store.move('work/move-race.md', 'work/deep')
])
check('a save queued before a move lands in the moved note',
	ex(`${root}/work/deep/move-race.md`) && (await readFile(`${root}/work/deep/move-race.md`, 'utf8')).includes('Edited before move.'))

await writeFile(`${root}/work/trash-race.md`, '---\ntitle: Trash race\n---\n\nBefore trash.\n')
await Promise.all([
	store.write('work/trash-race.md', 'Edited before trash.\n'),
	store.trash('work/trash-race.md')
])
check('a save queued before trashing lands in the trashed note',
	(await readFile(`${root}/.trash/trash-race.md`, 'utf8')).includes('Edited before trash.'))

await writeFile(`${root}/.trash/restore-race.md`, '---\ntitle: Restore race\ntrashed_from: work\n---\n\nBefore restore.\n')
await Promise.all([
	store.write('.trash/restore-race.md', 'Edited before restore.\n'),
	store.restore('.trash/restore-race.md')
])
check('a save queued before restoring lands in the restored note',
	ex(`${root}/work/restore-race.md`) && (await readFile(`${root}/work/restore-race.md`, 'utf8')).includes('Edited before restore.'))

console.log('\nwatch coverage:')
changes = 0
await writeFile(`${root}/.trash/external.md`, '---\ntitle: External trash\n---\n\nQuokkaInTrash.\n')
await sleep(350)
check('external trash edits fire a change', changes === 1, `got ${changes}`)
check('external trash notes stay out of search results', (await store.search('quokkaintrash')).length === 0)
changes = 0
await writeFile(`${root}/.vault/templates/external-template.md`, '---\n_template:\n  title: T\n---\n\nTemplateOnlyBody.\n')
await sleep(350)
check('template changes fire a change', changes === 1, `got ${changes}`)
check('templates stay out of the search index', (await store.search('templateonlybody')).length === 0)
changes = 0
store.watcher.selfWrites.clear() // old UI writes must not suppress this external edit
await writeFile(`${root}/.vault/tags.json`, '{"work":"red"}\n')
await sleep(350)
check('tag metadata changes fire a change', changes === 1, `got ${changes}`)
await writeFile(`${root}/work/junk.txt`, 'jxqjunkneedle\n')
await writeFile(`${root}/work/jxqimg.png`, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
await writeFile(`${root}/.vault/tags.json`, '{"jxqcolor":"red"}\n')
await sleep(350)
check('non-note files stay out of search results',
	(await store.search('jxqjunkneedle')).length === 0
	&& (await store.search('jxqimg')).length === 0
	&& (await store.search('jxqcolor')).length === 0)
changes = 0
await mkdir(`${root}/.git`, { recursive: true })
await writeFile(`${root}/.git/HEAD`, 'ref: refs/heads/main\n')
await sleep(350)
check('.git changes are still ignored', changes === 0, `got ${changes}`)

console.log('\nsearch across a restart:')
await writeFile(`${root}/.trash/searchable.md`, '---\ntitle: Trashed searchable\n---\n\nQuokkaUnique.\n')
const reopened = new VaultStore(root, () => {})
reopened.open()
await new Promise((r) => setTimeout(r, 250))
check('trashed notes stay out of search after a restart', (await reopened.search('quokkaunique')).length === 0)
await reopened.close()

console.log('\nrename idempotence:')
const stable = await store.create('work', 'Stable Name')
await store.updateFrontmatter(stable.path, { title: 'Different Title' })
const same = await store.rename(stable.path, 'Stable Name')
check('rename with an unchanged title keeps the filename', same.path === stable.path && !ex(`${root}/work/Stable Name-2.md`))
check('rename with an unchanged title updates frontmatter', same.title === 'Stable Name')

console.log('\ntransactional trash / restore:')
const txRoot = join(fixtureDir('unit-vault'), 'transactional')
await mkdir(`${txRoot}/.trash`, { recursive: true })
await mkdir(`${txRoot}/notes`, { recursive: true })
await writeFile(`${txRoot}/notes/Stuck.md`, '---\ntitle: Stuck\n---\n\nBody.\n')
await writeFile(`${txRoot}/.trash/Back.md`, '---\ntitle: Back\ntrashed_from: notes\n---\n\nBody.\n')
const canDenyWrites = typeof process.getuid !== 'function' || process.getuid() !== 0
if (canDenyWrites) {
	const tx = new VaultStore(txRoot, () => {})
	let trashError = null
	await chmod(`${txRoot}/.trash`, 0o500)
	try { await tx.trash('notes/Stuck.md') } catch (err) { trashError = err }
	await chmod(`${txRoot}/.trash`, 0o700)
	check('a failed trash move reports the error', trashError !== null)
	check('failed trash leaves the note in its notebook', ex(`${txRoot}/notes/Stuck.md`) && !ex(`${txRoot}/.trash/Stuck.md`))
	check('failed trash rolls back the marker', !(await readFile(`${txRoot}/notes/Stuck.md`, 'utf8')).includes('trashed_from'))

	let restoreError = null
	await chmod(`${txRoot}/notes`, 0o500)
	try { await tx.restore('.trash/Back.md') } catch (err) { restoreError = err }
	await chmod(`${txRoot}/notes`, 0o700)
	check('a failed restore move reports the error', restoreError !== null)
	check('failed restore keeps the note in trash', ex(`${txRoot}/.trash/Back.md`))
	check('failed restore keeps the original marker', (await readFile(`${txRoot}/.trash/Back.md`, 'utf8')).includes('trashed_from: notes'))
} else {
	console.log('  (skipped: root can write to read-only directories)')
}

console.log('\nself-write bookkeeping:')
store.watcher.selfWrites.clear()
for (let i = 0; i < 20; i++) store.watcher.selfWrites.set(`${root}/old-${i}.md`, Date.now() - 5000)
store.markSelfWrite(`${root}/fresh.md`)
check(
	'expired self-write markers are pruned',
	store.watcher.selfWrites.size === 1 && store.watcher.selfWrites.has(`${root}/fresh.md`),
	`size=${store.watcher.selfWrites.size}`
)

console.log('\nsearch isolation:')
const list = store.list.bind(store)
store.list = async () => { throw new Error('search must not rescan the vault') }
check('search builds metadata from hits only', (await store.search('pangolin')).length === 1)
store.list = list

await store.close()

console.log('\nclose lifecycle:')
const closedDir = join(fixtureDir('unit-vault'), 'closing')
await mkdir(closedDir, { recursive: true })
let externalChanges = 0
const closing = new VaultStore(closedDir, () => externalChanges++)
closing.open()
await new Promise((r) => setTimeout(r, 200))
await writeFile(`${closedDir}/outside.md`, 'external edit\n')
await new Promise((r) => setTimeout(r, 60)) // event delivered, debounce still pending
const closed = closing.close()
check('close() is awaitable', closed instanceof Promise)
await closed
check('close() drops watcher, debounce, markers and index', closing.watcher.running === false && closing.watcher.debounce === null && closing.watcher.selfWrites.size === 0 && closing.index.size === 0)
await writeFile(`${closedDir}/outside.md`, 'edit after close\n')
await new Promise((r) => setTimeout(r, 300))
check('a closed store never fires another change', externalChanges === 0, `got ${externalChanges}`)

console.log('\ncorrupt note reporting:')
const corruptStore = new VaultStore(root, () => {})
await corruptStore.open()
const corruptGuard = console.error
console.error = () => {}
try {
	await writeFile(`${root}/broken-corrupt.md`, '---\ntitle: [unclosed\n---\nbody\n')
	const listed = await corruptStore.list()
	check('corrupt note is hidden from the list', !listed.some((n) => n.path === 'broken-corrupt.md'))
	check('corrupt note is reported to the UI', corruptStore.corruptNotes.includes('broken-corrupt.md'), JSON.stringify(corruptStore.corruptNotes))
	await writeFile(`${root}/broken-corrupt.md`, '---\ntitle: Fixed\n---\nbody\n')
	await corruptStore.list()
	check('fixed note leaves the corrupt list', !corruptStore.corruptNotes.includes('broken-corrupt.md'))
	await writeFile(`${root}/legacy-enc.md`, Buffer.from('# Caf\xe9\n\nbody \x93quote\x94\n', 'latin1'))
	const withLegacy = await corruptStore.list()
	check('a windows-1252 note lists instead of hiding', withLegacy.some((n) => n.path === 'legacy-enc.md'))
	const legacyText = await corruptStore.read('legacy-enc.md')
	check('a windows-1252 note reads back decoded, not mangled', legacyText.includes('Café') && legacyText.includes('“quote”'), legacyText.slice(0, 40))
	await writeFile(`${root}/binary.md`, Buffer.from([0x00, 0x01, 0xff, 0x02, 0x00]))
	await corruptStore.list()
	check('binary garbage still reports as corrupt', corruptStore.corruptNotes.includes('binary.md'))
} finally {
	console.error = corruptGuard
}
await corruptStore.close()

console.log('\nchange feed gaps:')
check('no gap while the feed holds every change', !feedGap(0, 1, 1) && !feedGap(5, 6, 6) && !feedGap(0, 0, 0))
check('a consumer at zero hears about a dropped window', feedGap(0, 51, 60) && feedGap(10, 51, 60))
check('a consumer inside the window has no gap', !feedGap(50, 51, 60))
check('a cursor from an older session (ahead of this feed) is a gap', feedGap(3, 1, 1) && feedGap(451, 1, 450))

console.log('\nstale temp sweep:')
const sweepRoot = join(fixtureDir('unit-vault'), 'sweep')
await rm(sweepRoot, { recursive: true, force: true })
await mkdir(`${sweepRoot}/.obsidian`, { recursive: true })
await mkdir(`${sweepRoot}/.vault`, { recursive: true })
const staleTemp = `.note.md.${randomUUID()}.tmp`
await writeFile(`${sweepRoot}/${staleTemp}`, 'leftover from a crash')
await writeFile(`${sweepRoot}/.obsidian/workspace.tmp`, 'another app')
await writeFile(`${sweepRoot}/.vault/.settings.json.tmp`, 'not our naming')
const sweeper = new VaultStore(sweepRoot, () => {})
await sweeper.open()
await sleep(300)
check('our own stale temp file is removed', !ex(`${sweepRoot}/${staleTemp}`))
check('other applications\' .tmp files survive',
	ex(`${sweepRoot}/.obsidian/workspace.tmp`) && ex(`${sweepRoot}/.vault/.settings.json.tmp`))
await sweeper.close()

summary()
