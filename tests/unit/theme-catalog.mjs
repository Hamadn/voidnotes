// Theme catalog parsing, palette mapping and package creation.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'
import { fixtureDir } from '../helpers/paths.mjs'

const { ThemeCatalog, mapPalette } = await loadModule('theme-catalog', 'src/main/theme-catalog.ts')
const { PackageStore } = await loadModule('packages', 'src/main/packages.ts')

const base = fixtureDir('unit-theme-catalog')
const dir = join(base, 'packages')
const settingsFile = join(base, 'settings.json')
await rm(base, { recursive: true, force: true })
await mkdir(dir, { recursive: true })
await writeFile(settingsFile, '{}\n')

const originalFetch = globalThis.fetch
function jsonResponse(value) {
	return { ok: true, status: 200, json: async () => value }
}
globalThis.fetch = async (url) => {
	const target = String(url)
	if (target.includes('/v2/packages?')) {
		const page = Number(new URL(target).searchParams.get('page') ?? 0)
		if (page === 0) return jsonResponse([
			{ name: 'nord', metadata: { name: 'Nord', version: '1.0.3', theme: true, themeAppearance: 'dark', license: 'MIT' } },
			{ name: 'vim', metadata: { name: 'Vim', theme: false } }
		])
		if (page === 1) return jsonResponse([
			{ name: 'nord-light', metadata: { name: 'Nord Light', version: '1.0.3', theme: true, themeAppearance: 'light', license: 'MIT' } }
		])
		return jsonResponse([])
	}
	if (target.includes('/v2/packages/nord?')) return jsonResponse({
		metadata: { name: 'Nord', themeAppearance: 'dark', license: 'MIT' },
		palette: { url: 'https://api.inkdrop.app/nord-palette.json' }
	})
	if (target.includes('/v2/packages/evil?')) return jsonResponse({
		metadata: { name: 'Evil', themeAppearance: 'dark' },
		palette: { url: 'http://127.0.0.1:1/palette.json' }
	})
	if (target.includes('/v2/packages/evilhost?')) return jsonResponse({
		metadata: { name: 'Evil host', themeAppearance: 'dark' },
		palette: { url: 'https://evil.test/palette.json' }
	})
	if (target.includes('nord-palette.json')) return jsonResponse({
		'--text-color': '#d8dee9',
		'--muted-text-color': '#4c566a',
		'--primary-color': '#88c0d0',
		'--error-color': '#bf616a',
		'--page-background': '#2e3440',
		'--editor-background-color': '#3b4252',
		'--syntax-heading-color': '#81a1c1',
		'--tag-red-text-color': '#bf616a',
		'--tag-orange-text-color': '#d08770',
		'--tag-yellow-text-color': '#ebcb8b',
		'--tag-olive-text-color': '#a3be8c',
		'--tag-green-text-color': '#a3be8c',
		'--tag-teal-text-color': '#88c0d0',
		'--tag-blue-text-color': '#81a1c1',
		'--tag-violet-text-color': '#b48ead',
		'--tag-purple-text-color': '#b48ead',
		'--tag-pink-text-color': '#b48ead',
		'--tag-brown-text-color': '#d08770',
		'--tag-grey-text-color': '#4c566a',
		'--tag-black-text-color': '#2e3440',
		'--tag-default-text-color': '#4c566a'
	})
	return { ok: false, status: 404, json: async () => ({}) }
}

const store = new PackageStore(dir, settingsFile)
const catalog = new ThemeCatalog(store)

console.log('catalog listing:')
const themes = await catalog.list()
check('only themes are listed', themes.length === 2 && themes.every((theme) => theme.id.startsWith('nord')))
check('appearance and license are read', themes[0]?.appearance === 'dark' && themes[0]?.license === 'MIT')
check('light theme is detected', themes[1]?.appearance === 'light')

console.log('\npalette mapping:')
const mapped = mapPalette({
	'--text-color': '#888',
	'--input-color': '#fff',
	'--primary-color': '#0af',
	'--syntax-heading-color': '#fa0',
	'--tag-red-text-color': '#f00',
	'--button-background': '#123 none',
	'--default-squircle-radius': '1.07142857rem'
})
check('primary text uses the readable input color', mapped.colors?.['textPrimary'] === '#fff')
check('colors are mapped', mapped.colors?.['accent'] === '#0af')
check('syntax is mapped', mapped.syntax?.['heading'] === '#fa0')
check('trailing none is stripped', mapped.colors?.['buttonBackground'] === '#123')
check('oversized radii are clamped', mapped.corner?.radius === '10px')
check('empty values are skipped', mapped.colors?.['textSecondary'] === undefined)

console.log('\nimport:')
const info = await catalog.import('nord')
check('import returns theme package info', info.id === 'nord' && info.kind === 'theme' && info.appearance === 'dark')
check('imported theme is listed', (await store.list()).some((pkg) => pkg.id === 'nord' && pkg.enabled))
const saved = JSON.parse(await readFile(join(dir, 'nord', 'palette.json'), 'utf8'))
check('published palette is saved locally', saved.colors?.['backgroundPrimary'] === '#2e3440' && saved.tags?.length === 14)
let rejectedUrl = false
try { await catalog.import('evil') } catch { rejectedUrl = true }
check('http palette url is rejected', rejectedUrl)
let rejectedHost = false
try { await catalog.import('evilhost') } catch { rejectedHost = true }
check('foreign palette host is rejected', rejectedHost)
let rejected = false
try {
	await catalog.import('../escape')
} catch {
	rejected = true
}
check('invalid theme id is rejected', rejected)

globalThis.fetch = originalFetch
await rm(base, { recursive: true, force: true })
summary()
