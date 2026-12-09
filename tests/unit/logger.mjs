// Logger: timestamped append-only file, mirrors to console, never throws.
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const { createLogger } = await loadModule('logger', 'src/main/logger.ts')
const dir = await mkdtemp(join(tmpdir(), 'vn-logger-'))
const file = join(dir, 'logs', 'voidnotes.log')

section('logger')
const noisy = console.error
console.error = () => {}
console.log = () => {}
console.warn = () => {}
try {
	const logger = createLogger(file)
	logger.info('hello', { a: 1 })
	logger.error('boom', new Error('kaput'))
} finally {
	console.error = noisy
}
const text = await readFile(file, 'utf8')
check('info line is written with a timestamp', /^\d{4}-\d{2}-\d{2}T.* INFO hello \{"a":1\}$/m.test(text), text)
check('error line includes the stack', / ERROR boom Error: kaput\n\s+at /m.test(text), text)
check('log file is 0600', ((await stat(file)).mode & 0o777) === 0o600)

await rm(dir, { recursive: true, force: true })
summary()
