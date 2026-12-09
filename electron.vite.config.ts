import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

export default defineConfig({
	main: {
		build: { sourcemap: true },
		// Bake the (public) Sentry DSN into the main bundle when present at
		// build time; a runtime SENTRY_DSN env var still overrides it.
		define: {
			__SENTRY_DSN__: JSON.stringify(process.env['SENTRY_DSN'] ?? ''),
			__APP_VERSION__: JSON.stringify(pkg.version)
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
