// Crash-recovery drafts: atomic, owner-only files outside the vault.
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'
import { fixtureDir } from '../helpers/paths.mjs'

const { DraftJournal } = await loadModule('journal', 'src/main/journal.ts')
const dir = join(fixtureDir('unit-journal'), 'drafts')
const journal = new DraftJournal(dir)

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
check('clearing an absent draft is safe', true)

summary()
