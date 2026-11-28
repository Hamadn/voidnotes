// Package styles may restyle the UI but cannot load resources or overlay it.
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const { sanitizeCss } = await loadModule('css', 'src/shared/css.ts')

console.log('package styles:')
const normal = '.shell { outline-color: rgb(1, 2, 3); }\n.preview p { color: red; }'
check('normal rules are unchanged', sanitizeCss(normal) === normal)
check('@import is removed', !sanitizeCss('@import "https://evil.test/x.css"; .a{color:red}').includes('@import'))
check('remote urls are removed', !sanitizeCss('.a{background:url(https://evil.test/x)}').includes('url('))
check('data urls are removed', !sanitizeCss('.a{background:url(data:text/html,x)}').includes('url('))
check('fixed overlays are removed', !/position\s*:\s*fixed/i.test(sanitizeCss('.a{position:fixed;inset:0}')))
check('sticky overlays are removed', !/position\s*:\s*sticky/i.test(sanitizeCss('.a{position:sticky;top:0}')))
check('absolute positioning is kept', sanitizeCss('.a{position:absolute;top:0}').includes('position:absolute'))
let tooLarge = false
try { sanitizeCss('x'.repeat(100_001)) } catch { tooLarge = true }
check('oversized stylesheets are rejected', tooLarge)

console.log('\nescape and comment bypasses:')
for (const [name, css] of [
	['escaped url', 'a{background:u\\72 l(https://evil.test/x)}'],
	['escaped position', 'a{p\\6fsition:fixed;inset:0}'],
	['spaced url', 'a{background:url (https://evil.test/x)}'],
	['escaped parens', 'a{background:url\\28 https://evil.test/x\\29}'],
	['comment in property', 'a{back/**/ground:url(https://evil.test/x)}'],
	['comment in value', 'a{position:/*x*/fixed;inset:0}'],
	['escaped at-rule', '@\\69mport "https://evil.test/x.css"; a{color:red}']
]) {
	const out = sanitizeCss(css)
	check(`${name} cannot load a remote resource`, !out.includes('evil.test'))
	check(`${name} cannot create a fixed overlay`, !/position\s*:\s*(?:fixed|sticky)/i.test(out.replace(/\/\*[\s\S]*?\*\//g, '')))
}

summary()
