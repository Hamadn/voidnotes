// Vault backups: snapshot notes + .vault/, skip secrets/trash/symlinks, restore overlays.
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const { createBackup, listBackups, restoreBackup } = await loadModule('backups', 'src/main/backups.ts')
const vault = await mkdtemp(join(tmpdir(), 'vn-backups-vault-'))
const backupsRoot = await mkdtemp(join(tmpdir(), 'vn-backups-store-'))

await mkdir(join(vault, 'work'), { recursive: true })
await mkdir(join(vault, '.vault'), { recursive: true })
await mkdir(join(vault, '.trash'), { recursive: true })
await writeFile(join(vault, 'work/a.md'), '---\ntitle: A\n---\n\nalpha\n')
await writeFile(join(vault, 'root.md'), 'root note\n')
await writeFile(join(vault, '.vault/tags.json'), '{"work":"red"}\n')
await writeFile(join(vault, '.env'), 'TOKEN=secret\n')
await writeFile(join(vault, '.trash/old.md'), 'trashed\n')

section('create and list')
const first = await createBackup(vault, backupsRoot)
check('backup records eligible files only', first.files === 3, JSON.stringify(first))
const listed = await listBackups(backupsRoot)
check('list finds the backup', listed.length === 1 && listed[0].id === first.id)
const mode = (await stat(join(backupsRoot, first.id, 'work/a.md'))).mode & 0o777
check('backup files are 0600', mode === 0o600, mode.toString(8))

section('restore')
await writeFile(join(vault, 'work/a.md'), 'changed\n')
await writeFile(join(vault, 'extra.md'), 'keep me\n')
await rm(join(vault, 'root.md'))
const written = await restoreBackup(vault, backupsRoot, first.id)
check('restore writes backup files', written === 3, String(written))
check('restored note has original content', (await readFile(join(vault, 'work/a.md'), 'utf8')).includes('alpha'))
check('deleted note is recreated', (await readFile(join(vault, 'root.md'), 'utf8')).includes('root note'))
check('notes outside the backup are left alone', (await readFile(join(vault, 'extra.md'), 'utf8')).includes('keep me'))
check('secrets were never backed up', !(await readFile(join(backupsRoot, first.id, 'manifest.json'), 'utf8')).includes('.env'))

section('invalid ids')
let rejected = false
try { await restoreBackup(vault, backupsRoot, '../escape') } catch { rejected = true }
check('path-traversal backup id is rejected', rejected)

await rm(vault, { recursive: true, force: true })
await rm(backupsRoot, { recursive: true, force: true })
summary()
