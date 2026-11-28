// Palette tokens are generated from one source; CSS holds no duplicate fallbacks.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'
import { root } from '../helpers/paths.mjs'

const { defaultDark, paletteTokens, rootTokenCss } = await loadModule('theme', 'src/renderer/src/theme.ts')
const css = await readFile(join(root, 'src', 'renderer', 'src', 'App.css'), 'utf8')
const tokens = paletteTokens(defaultDark)

check('every palette colour becomes a token',
	tokens['--vn-text-faint'] === defaultDark.colors.textFaint &&
	tokens['--vn-bg-primary'] === defaultDark.colors.backgroundPrimary)
check('generated root CSS contains the palette values',
	rootTokenCss(defaultDark).includes(`--vn-text-faint: ${defaultDark.colors.textFaint};`))
check('App.css has no duplicated palette fallbacks',
	!css.includes('--vn-text-primary: #') && !css.includes('--vn-accent: #'))
check('CSS defines the backdrop and spacing constants', css.includes('--vn-backdrop:') && css.includes('--vn-space-1:'))
check('App.css uses the shared surface and focus utilities',
	css.includes('.surface-elevated,') && css.includes('.focus-ring:focus-visible'))
check('App.css keeps forced-colors rules', css.includes('@media (forced-colors: active)'))

summary()
