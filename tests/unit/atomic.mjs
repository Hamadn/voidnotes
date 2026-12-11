// Persistence writes must not truncate files in place.
import { mkdir, readFile, readdir, rm, stat, chmod } from 'node:fs/promises'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'
import { fixtureDir } from '../helpers/paths.mjs'

const { atomicWrite, atomicWriteSync } = await loadModule('fs-atomic', 'src/main/fs.ts')
const dir = fixtureDir('unit-atomic')
await rm(dir, { recursive: true, force: true })
await mkdir(dir, { recursive: true })
const file = join(dir, 'settings.json')

section('atomic writes')
await atomicWrite(file, 'first\n')
check('new file is written', (await readFile(file, 'utf8')) === 'first\n')
await atomicWrite(file, 'second\n')
check('existing file is replaced', (await readFile(file, 'utf8')) === 'second\n')
const leftovers = (await readdir(dir)).filter((name) => name.endsWith('.tmp'))
check('no temp files remain', leftovers.length === 0, leftovers.join(', '))
await Promise.all([atomicWrite(file, 'a\n'), atomicWrite(file, 'b\n'), atomicWrite(file, 'c\n')])
check('concurrent writes leave one complete value', ['a\n', 'b\n', 'c\n'].includes(await readFile(file, 'utf8')))
check('concurrent writes leave no temp files', (await readdir(dir)).filter((name) => name.endsWith('.tmp')).length === 0)
atomicWriteSync(file, 'sync\n')
check('sync write replaces the file', (await readFile(file, 'utf8')) === 'sync\n')
await chmod(file, 0o640)
atomicWriteSync(file, 'sync again\n')
check('sync write preserves the file mode', ((await stat(file)).mode & 0o777) === 0o640, String((await stat(file)).mode & 0o777))

summary()
