// HistoryStore against a real throwaway git repository.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, skip, summary } from '../helpers/check.mjs'

const { HistoryStore } = await loadModule('history', 'src/main/history.ts')

const vault = await mkdtemp(join(tmpdir(), 'vn-history-'))
const store = new HistoryStore(vault)
const note = 'note.md'
const first = '---\ntitle: First\n---\n\nfirst body\n'
const second = '---\ntitle: Second\n---\n\nsecond body\n'
await writeFile(join(vault, note), first)

section('status and initialization')
const before = await store.status()
check('git is available', before.git, JSON.stringify(before))
if (!before.git) skip('git is not installed')
check('a plain vault is not a repo', !before.repo)
const initialized = await store.init('Initial snapshot')
check('init creates a repo with one commit', initialized.repo && initialized.commits === 1, JSON.stringify(initialized))
check('fresh repo is clean', initialized.dirty === false)

section('revisions')
const commits = await store.commits(note)
check('log lists the note history', commits.length === 1 && commits[0].subject === 'Initial snapshot', JSON.stringify(commits))
check('short hash is seven characters', /^[0-9a-f]{7}$/.test(commits[0].short))
check('author is populated', commits[0].author.length > 0)
check('note is tracked', await store.tracked(note))
check('working tree starts clean', !(await store.dirty(note)))
check('first version is readable', (await store.show(note, commits[0].hash))?.includes('first body') === true)

section('snapshots and diffs')
await writeFile(join(vault, note), second)
check('external edit is reported as dirty', await store.dirty(note))
check('vault status reports the change', (await store.status()).dirty)
const saved = await store.snapshot('Second snapshot')
check('snapshot creates a revision', saved !== null && saved.subject === 'Second snapshot')
check('snapshot on a clean tree does nothing', (await store.snapshot('Empty')) === null)
const all = await store.commits(note)
check('log now has two revisions', all.length === 2 && all[0].subject === 'Second snapshot')
const patch = await store.diff(note, all[0].hash)
check('diff marks additions and removals', patch.includes('+second body') && patch.includes('-first body'), patch)
check('latest version is readable', (await store.show(note, all[0].hash))?.includes('second body') === true)

section('restore and safety')
await store.restore(note, all[1].hash)
check('restore writes the older content', (await readFile(join(vault, note), 'utf8')).includes('first body'))
check('restored note is dirty until snapshotted', await store.dirty(note))
await store.snapshot('After restore')
check('restore creates a new revision', (await store.commits(note)).length === 3)
let rejected = false
try {
	await store.commits('../outside.md')
} catch {
	rejected = true
}
check('paths outside the vault are rejected', rejected)
rejected = false
try {
	await store.show(note, '../../bad')
} catch {
	rejected = true
}
check('invalid revision hashes are rejected', rejected)
check('unknown note has no revisions', (await store.commits('missing.md')).length === 0)

section('restore safety')
const otherVault = await mkdtemp(join(tmpdir(), 'vn-history-other-'))
const otherStore = new HistoryStore(otherVault)
await writeFile(join(otherVault, 'unrelated.md'), '---\ntitle: Other\n---\n\nUnrelated body.\n')
await otherStore.init('Only unrelated')
const [onlyCommit] = await otherStore.commits('unrelated.md')
check('a revision with only an unrelated note cannot be substituted', onlyCommit !== undefined && (await otherStore.show('note.md', onlyCommit.hash)) === null)
await rm(otherVault, { recursive: true, force: true })

const { VaultStore } = await loadModule('vault', 'src/main/vault.ts')
const vaultStore = new VaultStore(vault, () => {})
vaultStore.open()
const indexed = new HistoryStore(vault, (path, raw) => vaultStore.writeRaw(path, raw).then(() => {}))
await indexed.restore(note, all[1].hash)
check('restore reindexes through the vault store', (await vaultStore.search('first body')).some((n) => n.path === note))
vaultStore.close()

section('record parsing')
const parsed = store.parseRevision('abc1234\x1f  Odd Author  \x1fa@b.c\x1f2026-01-01\x1fSubject  with  spaces  ')
check('author and subject whitespace is preserved', parsed?.author === '  Odd Author  ' && parsed?.subject === 'Subject  with  spaces  ', JSON.stringify(parsed))
const withSeparator = store.parseRevision('abc1234\x1fA\x1Fa@b\x1f2026-01-01\x1fone\x1ftwo')
check('a separator inside the subject survives', withSeparator?.subject === 'one\x1ftwo', JSON.stringify(withSeparator))

section('snapshot staging')
await mkdir(join(vault, 'sub'), { recursive: true })
await writeFile(join(vault, 'sub', 'nested.md'), '---\ntitle: Nested\n---\n\nnested body\n')
await writeFile(join(vault, '.env'), 'TOKEN=secret\n')
const stagedSave = await store.snapshot('Nested note')
check('nested notes are snapshotted', stagedSave !== null && (await store.commits('sub/nested.md')).length === 1)
check('secrets stay out of snapshots', !(await store.tracked('.env')) && (await store.status()).dirty)

await rm(vault, { recursive: true, force: true })
summary()
