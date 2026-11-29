// A second launch must hand off to the running instance, not open a second app.
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import electron from 'electron'
import { join } from 'node:path'
import { startApp } from '../helpers/app.mjs'
import { check, summary } from '../helpers/check.mjs'
import { root } from '../helpers/paths.mjs'

const app = await startApp('single-instance')
const pages = async () =>
	(await (await fetch(`http://127.0.0.1:${app.port}/json/list`)).json())
		.filter((target) => target.type === 'page').length

const before = await pages()
check('first instance has one window', before === 1)

const entry = join(root, 'out', 'main', 'index.js')
const args = [entry, `--user-data-dir=${app.userData}`, '--no-sandbox', '--disable-gpu']
const useXvfb = process.platform === 'linux' && !process.env.DISPLAY
const command = useXvfb ? 'xvfb-run' : electron
const commandArgs = useXvfb
	? ['-a', '-s', '-screen 0 1280x900x24', electron, ...args, '--ozone-platform=x11']
	: args
const second = spawn(command, commandArgs, {
	cwd: root,
	detached: true,
	stdio: ['ignore', 'pipe', 'pipe'],
	env: { ...process.env, TZ: 'UTC' }
})
const exitCode = await Promise.race([
	new Promise((resolve) => second.once('exit', (code) => resolve(code))),
	sleep(8000).then(() => null)
])
if (exitCode === null) {
	try { process.kill(-second.pid, 'SIGKILL') } catch { /* already gone */ }
}
check('second launch exits immediately', exitCode === 0)
check('second launch opens no window', (await pages()) === before)

await app.close()
summary()
