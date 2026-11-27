// Mermaid block extraction and strict SVG rendering.
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const { extractMermaid } = await loadModule('mermaid-render', 'src/shared/mermaid.ts')

console.log('extraction:')
const blocks = extractMermaid([
	'before',
	'```mermaid',
	'graph TD;',
	'A-->B;',
	'```',
	'after',
	'',
	'```js',
	'const x = 1',
	'```'
].join('\n'))
check('mermaid fence becomes a token', blocks.body.includes('@@VN_MERMAID_0@@') && !blocks.body.includes('graph TD'))
check('other fences are left alone', blocks.body.includes('```js'))

console.log('\nrendering:')
const html = await blocks.render('<p>@@VN_MERMAID_0@@</p>')
check('diagram renders as SVG', html.includes('<svg') && html.includes('vn-mermaid'))
check('token is replaced', !html.includes('@@VN_MERMAID_'))
check('script is not emitted', !/<script/i.test(html))
const empty = await extractMermaid('no diagrams').render('<p>plain</p>')
check('no diagrams is a no-op', empty === '<p>plain</p>')

console.log('\ninvalid input:')
const partial = extractMermaid(['```mermaid', 'hello hi', '```'].join('\n'))
const partialHtml = await partial.render('<p>@@VN_MERMAID_0@@</p>')
check('half-typed diagram is skipped', partialHtml.includes('vn-mermaid-error') && !partialHtml.includes('<svg'))
check('no syntax error is thrown', !partialHtml.includes('@@VN_MERMAID_'))

const broken = extractMermaid(['```mermaid', 'flowchart T', 'A[Start] -->', '```'].join('\n'))
const brokenHtml = await broken.render('<p>@@VN_MERMAID_0@@</p>')
check('broken diagram is skipped', brokenHtml.includes('vn-mermaid-error') && !brokenHtml.includes('<svg'))

summary()
