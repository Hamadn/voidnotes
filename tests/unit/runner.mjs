// Runner helpers: skipped suites must exit 0 and emit a machine-readable marker.
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { check, section, summary } from '../helpers/check.mjs'
import { fixtureDir, root, tmpDir } from '../helpers/paths.mjs'
import { poll } from '../helpers/poll.mjs'

section('skip marker')
const result = spawnSync(process.execPath, ['--input-type=module', '-e',
	`import { skip } from ${JSON.stringify(join(root, 'tests', 'helpers', 'check.mjs'))}; skip('probe reason')`
], { cwd: root, encoding: 'utf8' })
check('skip exits zero', result.status === 0, String(result.status))
check('skip prints a detectable marker', result.stdout.includes('SKIP: probe reason'), result.stdout.trim())

section('fixture isolation')
const fixture = fixtureDir('probe')
check('fixtures are per process', fixture.includes(String(process.pid)) && fixture.startsWith(tmpDir), fixture)

section('condition waits')
let attempts = 0
check('poll stops as soon as the condition holds',
	await poll(() => ++attempts === 3, 1000, 1) && attempts === 3, `attempts=${attempts}`)
check('poll reports timeout', await poll(() => false, 10, 1) === false)

section('deterministic dates')
const runnerSource = await readFile(join(root, 'tests', 'run.mjs'), 'utf8')
check('runner pins TZ=UTC for every suite', runnerSource.includes("TZ: 'UTC'"))
check('suites assert today from UTC', runnerSource.includes('TZ') && process.env['TZ'] === 'UTC')

summary()
