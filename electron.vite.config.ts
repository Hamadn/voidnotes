import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

// Short commit SHA stamped into the Sentry release (voidnotes@<version>-<sha>)
// so every build is a distinct release with its own suspect commits. Must use
// the same `git rev-parse --short HEAD` as scripts/sentry-release.sh.
function gitShortSha(): string {
	try {
		return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim()
	} catch {
		return ''
	}
}
const appCommit = process.env['VOIDNOTES_COMMIT'] ?? gitShortSha()

export default defineConfig({
	main: {
		build: { sourcemap: true },
		// Bake the (public) Sentry DSN into the main bundle when present at
		// build time; a runtime SENTRY_DSN env var still overrides it.
		define: {
			__SENTRY_DSN__: JSON.stringify(process.env['SENTRY_DSN'] ?? ''),
			__APP_VERSION__: JSON.stringify(pkg.version),
			__APP_COMMIT__: JSON.stringify(appCommit)
		}
	},
	preload: {
		build: {
			sourcemap: true,
			rollupOptions: {
				output: {
					format: 'cjs',
					entryFileNames: 'index.cjs'
				}
			}
		}
	},
	renderer: {
		plugins: [react()],
		build: { sourcemap: true }
	}
})
