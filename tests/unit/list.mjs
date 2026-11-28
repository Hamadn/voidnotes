// Fields the shell reads + pure list logic (contexts, sort, search, ranges).
import { mkdir, rm, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'
import { fixtureDir } from '../helpers/paths.mjs'

const { VaultStore } = await loadModule('vault', 'src/main/vault.ts')
const {
	contextNotes,
	contextTitle,
	emptyMessage,
	rangeSelection,
	searchNotes,
	sortNotes,
	splitPinned,
	tagColorIndex
} = await loadModule('list', 'src/renderer/src/list.ts')

const root = join(fixtureDir('unit-list'), 'vault')

const ex = (p) => existsSync(p)

await rm(root, { recursive: true, force: true })
await mkdir(`${root}/work`, { recursive: true })
await mkdir(`${root}/.trash`, { recursive: true })
await mkdir(`${root}/.vault/templates`, { recursive: true })
await writeFile(
	`${root}/work/alpha.md`,
	`---\ntitle: Alpha note\ntags: [planning, work]\nstatus: active\npinned: true\ncreated: 2026-11-01\nupdated: 2026-11-20\n---\n\n# Heading\n\nA **bold** summary with [a link](https://example.com).\n\n\`\`\`js\nconst hidden = 'not in excerpt'\n\`\`\`\n`
)
await writeFile(
	`${root}/work/beta.md`,
	`---\ntitle: Beta note\ntags: [work]\nstatus: completed\ncreated: 2026-11-02\nupdated: 2026-11-21\n---\n\nBeta body.\n`
)
await writeFile(`${root}/root.md`, '---\ntitle: Root note\n---\n\nRoot body.\n')
await writeFile(`${root}/.trash/old.md`, '---\ntitle: Old note\nupdated: 2026-11-10\n---\n\nTrashed.\n')
await writeFile(`${root}/.vault/templates/t.md`, '---\ntitle: Template\n---\n\nTemplate body.\n')

const store = new VaultStore(root, () => {})
const notes = await store.list()
const trashed = await store.listTrash()
const templates = await store.listTemplates()

console.log('\nfrontmatter / excerpt:')
const alpha = notes.find((n) => n.title === 'Alpha note')
check('pinned read from frontmatter', alpha?.pinned === true)
check('unpinned notes default false', notes.find((n) => n.title === 'Beta note')?.pinned === false)
check(
	'excerpt strips headings, markup and links, collapses whitespace',
	alpha?.excerpt === 'A bold summary with a link.',
	alpha?.excerpt
)
check('excerpt excludes fenced code', !alpha?.excerpt.includes('hidden'))
check('no frontmatter still yields an excerpt', notes.find((n) => n.title === 'Root note')?.excerpt === 'Root body.')

console.log('\ntrash and templates:')
check('trash lists .trash notes', trashed.length === 1 && trashed[0].title === 'Old note')
check('trash note keeps its vault-relative path', trashed[0].path === '.trash/old.md')
check('templates list from .vault/templates', templates.length === 1 && templates[0].title === 'Template')

console.log('\npin and move:')
const pinned = await store.setPinned('work/beta.md', true)
check('setPinned writes pinned: true', pinned.pinned === true)
const pinnedRaw = await readFile(`${root}/work/beta.md`, 'utf8')
check('setPinned preserves the body', pinnedRaw.includes('Beta body.'))
check('setPinned does not bump updated', pinned.updated === '2026-11-21')
const unpinned = await store.setPinned('work/beta.md', false)
const unpinnedRaw = await readFile(`${root}/work/beta.md`, 'utf8')
check('setPinned(false) clears the field', unpinned.pinned === false && !unpinnedRaw.includes('pinned'))
const moved = await store.move('root.md', 'work')
check('move relocates the note', moved.path === 'work/root.md' && ex(`${root}/work/root.md`) && !ex(`${root}/root.md`))
let rejected = false
try {
	await store.move('work/root.md', '../escape')
} catch {
	rejected = true
}
check('move rejects traversal', rejected)
await store.move('work/root.md', '') // back to root
await writeFile(`${root}/work/root.md`, '---\ntitle: Competing note\n---\n\nCompeting.\n')
const collision = await store.move('root.md', 'work')
check('move keeps a unique name on collision', collision.path === 'work/root-2.md' && ex(`${root}/work/root-2.md`))

console.log('\npure list logic:')
const all = [
	{ ...alpha, pinned: true, tags: ['planning', 'work'] },
	{ ...notes.find((n) => n.title === 'Beta note'), pinned: false, tags: ['work'] },
	{
		...notes.find((n) => n.title === 'Root note'),
		created: '2026-11-01',
		updated: '2026-11-01',
		pinned: false,
		tags: []
	}
]
check('all context returns everything', contextNotes(all, trashed, templates, { kind: 'all' }).length === 3)
const nested = { ...alpha, path: 'work/nested/deep.md', notebook: 'work/nested', title: 'Deep note' }
check(
	'notebook context includes sub-notebooks',
	contextNotes([...all, nested], [], [], { kind: 'notebook', path: 'work' }).length === 3 &&
		contextNotes([...all, nested], [], [], { kind: 'notebook', path: 'work/nested' }).length === 1
)
check('status context filters', contextNotes(all, [], [], { kind: 'status', status: 'completed' }).length === 1)
check('tag context filters', contextNotes(all, [], [], { kind: 'tag', tag: 'work' }).length === 2)
check('trash context uses the trash store', contextNotes(all, trashed, [], { kind: 'trash' })[0].title === 'Old note')
check('template context uses the template store', contextNotes(all, [], templates, { kind: 'template' }).length === 1)
check('pinned context filters', contextNotes(all, [], [], { kind: 'pinned' }).length === 1)
check('titles for all seven contexts', [
	contextTitle({ kind: 'all' }),
	contextTitle({ kind: 'notebook', path: 'work' }),
	contextTitle({ kind: 'status', status: 'on-hold' }),
	contextTitle({ kind: 'tag', tag: 'work' }),
	contextTitle({ kind: 'template' }),
	contextTitle({ kind: 'trash' }),
	contextTitle({ kind: 'pinned' })
].join('|') === 'All notes|work|On hold|#work|Templates|Trash|Pinned')

check('sort title ascending', sortNotes(all, 'title-asc').map((n) => n.title).join(',') === 'Alpha note,Beta note,Root note')
check('sort title descending', sortNotes(all, 'title-desc').map((n) => n.title).join(',') === 'Root note,Beta note,Alpha note')
check('sort created ascending', sortNotes(all, 'created-asc')[0].title === 'Alpha note')
check('sort created descending', sortNotes(all, 'created-desc')[0].title === 'Beta note')
check('sort updated ascending', sortNotes(all, 'updated-asc')[0].title === 'Root note')
check('sort updated descending', sortNotes(all, 'updated-desc')[0].title === 'Beta note')
check('search matches title', searchNotes(all, 'beta').length === 1)
check('search matches tags', searchNotes(all, 'planning').length === 1)
check('search matches excerpt', searchNotes(all, 'summary').length === 1)
check('search requires every term', searchNotes(all, 'work beta').length === 1)
check('search ignores case', searchNotes(all, 'ALPHA').length === 1)
check('splitPinned separates rows', splitPinned(all).pinned.length === 1 && splitPinned(all).rest.length === 2)
check('shift range from anchor', rangeSelection(all, all[0].path, all[2].path).length === 3)
check('shift range backwards', rangeSelection(all, all[2].path, all[1].path).length === 2)
check('shift without anchor selects one', rangeSelection(all, null, all[1].path).length === 1)
const colors = all.map((n) => tagColorIndex(n.title))
check('tag colors are stable and in range', colors.every((c) => c >= 0 && c < 14) && tagColorIndex('work') === tagColorIndex('work'))
check('empty trash message', emptyMessage({ kind: 'trash' }, '', false) === 'Trash is empty.')
check('no-results message beats context message', emptyMessage({ kind: 'trash' }, 'zzz', true).includes('zzz'))
check('empty vault message', emptyMessage({ kind: 'all' }, '', false).includes('create one'))
await store.close()
summary()
