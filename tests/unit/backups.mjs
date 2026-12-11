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
await mkdir(join(vault, 'assets'), { recursive: true })
const binary = Buffer.from([0, 1, 2, 250, 251, 252, 10, 13])
await writeFile(join(vault, 'assets/pic.bin'), binary)
await writeFile(join(vault, 'work/a.md'), '---\ntitle: A\n---\n\nalpha\n')
await writeFile(join(vault, 'root.md'), 'root note\n')
await writeFile(join(vault, '.vault/tags.json'), '{"work":"red"}\n')
await writeFile(join(vault, '.env'), 'TOKEN=secret\n')
await writeFile(join(vault, '.trash/old.md'), 'trashed\n')

section('create and list')
const first = await createBackup(vault, backupsRoot)
check('backup records eligible files only (notes, .vault, assets)', first.files === 4, JSON.stringify(first))
const listed = await listBackups(backupsRoot)
check('list finds the backup', listed.length === 1 && listed[0].id === first.id)
const mode = (await stat(join(backupsRoot, first.id, 'work/a.md'))).mode & 0o777
check('backup files are 0600', mode === 0o600, mode.toString(8))
check('binary assets are copied byte-for-byte', (await readFile(join(backupsRoot, first.id, 'assets/pic.bin'))).equals(binary))
const manifest = JSON.parse(await readFile(join(backupsRoot, first.id, 'manifest.json'), 'utf8'))
check('manifest entries carry sha256 and size', manifest.files.every((f) => typeof f.path === 'string' && /^[0-9a-f]{64}$/.test(f.sha256 ?? '') && typeof f.size === 'number'))

section('restore')
await writeFile(join(vault, 'work/a.md'), 'changed\n')
await writeFile(join(vault, 'extra.md'), 'keep me\n')
await rm(join(vault, 'root.md'))
await rm(join(vault, 'assets/pic.bin'))
const written = await restoreBackup(vault, backupsRoot, first.id)
check('restore writes backup files', written === 4, String(written))
check('restored note has original content', (await readFile(join(vault, 'work/a.md'), 'utf8')).includes('alpha'))
check('deleted note is recreated', (await readFile(join(vault, 'root.md'), 'utf8')).includes('root note'))
check('deleted asset is recreated byte-for-byte', (await readFile(join(vault, 'assets/pic.bin'))).equals(binary))
check('notes outside the backup are left alone', (await readFile(join(vault, 'extra.md'), 'utf8')).includes('keep me'))
check('secrets were never backed up', !(await readFile(join(backupsRoot, first.id, 'manifest.json'), 'utf8')).includes('.env'))

section('invalid ids')
let rejected = false
try { await restoreBackup(vault, backupsRoot, '../escape') } catch { rejected = true }
check('path-traversal backup id is rejected', rejected)

section('corrupt backup restores nothing')
await writeFile(join(backupsRoot, first.id, 'work/a.md'), 'tampered\n')
let tamperRejected = false
try { await restoreBackup(vault, backupsRoot, first.id) } catch { tamperRejected = true }
check('a tampered backup file fails verification', tamperRejected)
check('a failed restore writes nothing', (await readFile(join(vault, 'work/a.md'), 'utf8')).includes('alpha'))

section('legacy string manifests still restore')
const legacyDir = join(backupsRoot, 'legacy-backup')
await mkdir(legacyDir, { recursive: true })
await writeFile(join(legacyDir, 'old.md'), 'from an old backup\n')
await writeFile(join(legacyDir, 'manifest.json'), JSON.stringify({ id: 'legacy-backup', createdAt: '2026-01-01T00:00:00.000Z', files: ['old.md'] }))
const legacyWritten = await restoreBackup(vault, backupsRoot, 'legacy-backup')
check('string-form manifest entries restore without hashes', legacyWritten === 1 && (await readFile(join(vault, 'old.md'), 'utf8')).includes('from an old backup'))

section('large files stream through a restore')
const big = Buffer.alloc(4 * 1024 * 1024)
for (let i = 0; i < big.length; i++) big[i] = i % 251
await writeFile(join(vault, 'assets/big.bin'), big)
const second = await createBackup(vault, backupsRoot)
await rm(join(vault, 'assets/big.bin'))
// work/a.md sorts last in the manifest, so every other file would already
// have been copied by a restore that writes as it verifies.
await writeFile(join(backupsRoot, second.id, 'work/a.md'), 'tampered late\n')
let lateRejected = false
try { await restoreBackup(vault, backupsRoot, second.id) } catch { lateRejected = true }
const bigExists = await stat(join(vault, 'assets/big.bin')).then(() => true, () => false)
check('a corrupt file later in the manifest aborts the restore', lateRejected)
check('verification finishes before any file is written', !bigExists)
await writeFile(join(backupsRoot, second.id, 'work/a.md'), '---\ntitle: A\n---\n\nalpha\n')
await restoreBackup(vault, backupsRoot, second.id)
check('a multi-megabyte asset restores byte-for-byte', (await readFile(join(vault, 'assets/big.bin'))).equals(big))

section('staging leftovers are invisible')
await mkdir(join(backupsRoot, '.staging-crashed'), { recursive: true })
check('staging dirs do not list as backups', !(await listBackups(backupsRoot)).some((b) => b.id === '.staging-crashed'))

await rm(vault, { recursive: true, force: true })
await rm(backupsRoot, { recursive: true, force: true })
summary()
