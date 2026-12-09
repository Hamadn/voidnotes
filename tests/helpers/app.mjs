import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import electron from 'electron'
import { connect } from './cdp.mjs'
import { root, suiteTmp } from './paths.mjs'
import { makeVault } from './vault.mjs'

function freePort() {
	return new Promise((resolve, reject) => {
		const server = createServer()
		server.on('error', reject)
		server.listen(0, '127.0.0.1', () => {
			const port = server.address().port
			server.close(() => resolve(port))
		})
	})
}

/**
 * Launch one isolated app against a throwaway vault and userData directory.
 * Each suite gets its own process and port, so state never leaks between suites.
 */
export async function startApp(name, options = {}) {
	const entry = join(root, 'out', 'main', 'index.js')
	if (!existsSync(entry)) throw new Error('app is not built — run `pnpm build` (or `pnpm test`) first')

	const dir = suiteTmp(name)
	await rm(dir, { recursive: true, force: true })
	const vault = join(dir, 'vault')
	const userData = join(dir, 'userData')
	await mkdir(userData, { recursive: true })
	await makeVault(vault)
	await writeFile(join(userData, 'settings.json'), `${JSON.stringify({ vaultPath: vault, ...(options.settings ?? {}) }, null, 2)}\n`)
	if (options.packages) {
		for (const [id, files] of Object.entries(options.packages)) {
			const dir = join(userData, 'packages', id)
			await mkdir(dir, { recursive: true })
			for (const [name, content] of Object.entries(files)) {
				const file = join(dir, name)
				await mkdir(dirname(file), { recursive: true })
				await writeFile(file, content)
			}
		}
	}
	if (options.keys) {
		await writeFile(join(userData, 'keys.json'), `${JSON.stringify(options.keys, null, 2)}\n`)
	}

	const port = await freePort()
	const args = [
		entry,
		`--user-data-dir=${userData}`,
		`--remote-debugging-port=${port}`,
		'--no-sandbox',
		'--disable-gpu'
	]
	const useXvfb = process.platform === 'linux' && !process.env.DISPLAY
	const command = useXvfb ? 'xvfb-run' : electron
	const commandArgs = useXvfb
		? ['-a', '-s', '-screen 0 1280x900x24', electron, ...args, '--ozone-platform=x11']
		: args
	const env = { ...process.env, TZ: 'UTC' }
	if (useXvfb) delete env.WAYLAND_DISPLAY

	const proc = spawn(command, commandArgs, {
		cwd: root,
		detached: true,
		stdio: ['ignore', 'pipe', 'pipe'],
		env
	})
	let log = ''
	proc.stdout.on('data', (chunk) => (log += chunk))
	proc.stderr.on('data', (chunk) => (log += chunk))

	// Last-resort cleanup if a suite throws before calling close().
	process.once('exit', () => {
		try {
			process.kill(-proc.pid, 'SIGTERM')
		} catch {
			// already gone
		}
	})

	async function stop() {
		try {
			process.kill(-proc.pid, 'SIGTERM')
		} catch {
			// already gone
		}
		await Promise.race([
			new Promise((resolve) => proc.once('exit', resolve)),
			sleep(2000).then(() => {
				try {
					process.kill(-proc.pid, 'SIGKILL')
				} catch {
					// already gone
				}
			})
		])
	}

	try {
		const cdp = await connect(port)
		for (let i = 0; i < 80; i++) {
			if (await cdp.js('!!document.querySelector(".shell")')) break
			await sleep(200)
		}
		await sleep(200)
		return {
			vault,
			userData,
			port,
			cdp,
			settingsPath: join(userData, 'settings.json'),
			keysPath: join(userData, 'keys.json'),
			log: () => log,
			async close() {
				cdp.close()
				await stop()
			}
		}
	} catch (error) {
		await stop()
		throw new Error(`${error.message}\n--- electron log ---\n${log}`)
	}
}
