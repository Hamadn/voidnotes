// Crash-recovery drafts: atomic, owner-only files outside the vault.
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'
import { fixtureDir } from '../helpers/paths.mjs'

const { DraftJournal } = await loadModule('journal', 'src/main/journal.ts')
const dir = join(fixtureDir('unit-journal'), 'drafts')
let vault = '/vaults/a'
const journal = new DraftJournal(dir, () => vault)

section('draft journal')
check('a fresh journal lists nothing', (await journal.list()).length === 0)

await journal.save('work/note.md', 'Recovered body.\n')
check('a draft round-trips', (await journal.read('work/note.md')) === 'Recovered body.\n')
const listed = await journal.list()
check('the draft is listed with its path', listed.length === 1 && listed[0].path === 'work/note.md')
check('the listed draft has a timestamp', typeof listed[0].updated === 'string' && listed[0].updated.length > 0)

const files = (await readdir(dir)).filter((name) => name.endsWith('.json'))
check('paths are hashed, not used as filenames', files.length === 1 && !files[0].includes('note'))
const info = await stat(join(dir, files[0]))
check('draft files are owner-only', (info.mode & 0o777) === 0o600)

await journal.save('work/note.md', 'Newer body.\n')
check('saving again replaces the draft', (await journal.read('work/note.md')) === 'Newer body.\n')
check('no duplicate drafts accumulate', (await journal.list()).length === 1)

await mkdir(dir, { recursive: true })
await writeFile(join(dir, 'broken.json'), '{not json')
check('a malformed draft file is skipped', (await journal.list()).length === 1)

await journal.clear('work/note.md')
check('a cleared draft is gone', (await journal.list()).length === 0)
await journal.clear('work/note.md')
check('clearing an absent draft is safe', (await journal.list()).length === 0)

section('vault scoping')
await journal.save('work/note.md', 'Vault A body.\n')
vault = '/vaults/b'
check('a draft is not listed under another vault', (await journal.list()).length === 0)
await journal.save('work/note.md', 'Vault B body.\n')
check('each vault drafts the same path independently', (await journal.read('work/note.md')) === 'Vault B body.\n')
vault = '/vaults/a'
check('switching back finds the original vault draft', (await journal.read('work/note.md')) === 'Vault A body.\n')
check('each vault lists only its own draft', (await journal.list()).length === 1)

// Records from before scoping have no vault field and must never surface.
await writeFile(join(dir, 'legacy.json'), JSON.stringify({ path: 'legacy.md', body: 'old', updated: '2026-01-01T00:00:00.000Z' }))
check('an unscoped legacy draft is not listed', (await journal.list()).length === 1)

section('pruning and record validation')
async function editDraftRecord(path, mutate) {
	for (const name of await readdir(dir)) {
		const file = join(dir, name)
		try {
			const record = JSON.parse(await readFile(file, 'utf8'))
			if (record.path === path) {
				mutate(record)
				await writeFile(file, JSON.stringify(record))
			}
		} catch {}
	}
}

vault = '/vaults/old'
await journal.save('stale.md', 'Stale body.\n')
await editDraftRecord('stale.md', (record) => { record.updated = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString() })
check('drafts older than 30 days are pruned on list', (await journal.list()).length === 0)
let staleGone = true
for (const name of await readdir(dir)) {
	try {
		if (JSON.parse(await readFile(join(dir, name), 'utf8')).path === 'stale.md') staleGone = false
	} catch {}
}
check('the pruned draft file is deleted', staleGone)

await journal.save('guarded.md', 'Guarded body.\n')
await editDraftRecord('guarded.md', (record) => { record.vault = '/vaults/somewhere-else' })
let mismatched = false
try { await journal.read('guarded.md') } catch { mismatched = true }
check('a draft from another vault is refused on read', mismatched)

summary()
