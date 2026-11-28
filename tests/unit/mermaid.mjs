// Mermaid block extraction and strict SVG rendering.
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const { extractMermaid, setMermaidProvider } = await loadModule('mermaid-render', 'src/shared/mermaid.ts')
const { nodeMermaid } = await loadModule('mermaid-node', 'src/main/mermaid-node.ts')
setMermaidProvider(nodeMermaid)
const { token } = await loadModule('tokens', 'src/shared/tokens.ts')
const mermaidToken = (blocks) => token(blocks.nonce, 'MERMAID', 0)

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
check('mermaid fence becomes a token', blocks.body.includes(mermaidToken(blocks)) && !blocks.body.includes('graph TD'))
check('other fences are left alone', blocks.body.includes('```js'))

console.log('\nrendering:')
const html = await blocks.render(`<p>${mermaidToken(blocks)}</p>`)
check('diagram renders as SVG', html.includes('<svg') && html.includes('vn-mermaid'))
check('token is replaced', !html.includes(blocks.nonce))
check('literal old-style token is untouched', (await blocks.render('<p>@@VN_MERMAID_0@@</p>')).includes('@@VN_MERMAID_0@@'))
check('script is not emitted', !/<script/i.test(html))
const empty = await extractMermaid('no diagrams').render('<p>plain</p>')
check('no diagrams is a no-op', empty === '<p>plain</p>')

console.log('\ninvalid input:')
const partial = extractMermaid(['```mermaid', 'hello hi', '```'].join('\n'))
const partialHtml = await partial.render(`<p>${mermaidToken(partial)}</p>`)
check('half-typed diagram is skipped', partialHtml.includes('vn-mermaid-error') && !partialHtml.includes('<svg'))
check('no syntax error is thrown', !partialHtml.includes(partial.nonce))

const broken = extractMermaid(['```mermaid', 'flowchart T', 'A[Start] -->', '```'].join('\n'))
const brokenHtml = await broken.render(`<p>${mermaidToken(broken)}</p>`)
check('broken diagram is skipped', brokenHtml.includes('vn-mermaid-error') && !brokenHtml.includes('<svg'))

summary()
