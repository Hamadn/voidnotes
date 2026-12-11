// Shared markdown rendering: author HTML is escaped, generated HTML survives.
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const { renderMarkdown, escapeHtml, setMermaidProvider } = await loadModule('render', 'src/shared/render.ts')
const { nodeMermaid } = await loadModule('mermaid-node', 'src/main/mermaid-node.ts')
setMermaidProvider(nodeMermaid)

console.log('author HTML:')
const unsafe = await renderMarkdown('Hello <script>alert(1)</script>\n\n<div style="position:fixed">x</div>')
check('script tags are escaped', !unsafe.includes('<script>') && unsafe.includes('&lt;script&gt;'))
check('style attributes are escaped', !unsafe.includes('<div style') && unsafe.includes('&lt;div style'))
check('event handlers are escaped', !(await renderMarkdown('<img src=x onerror=alert(1)>')).includes('<img'))

console.log('\ngenerated HTML:')
const embed = await renderMarkdown('https://youtu.be/dQw4w9WgXcQ')
check('youtube embed survives escaping', embed.includes('youtube-nocookie.com/embed/dQw4w9WgXcQ') && embed.includes('<iframe'))
check('math survives escaping', (await renderMarkdown('$x^2$')).includes('<math'))
check('mermaid survives escaping', (await renderMarkdown('```mermaid\ngraph TD;\n A-->B;\n```')).includes('<svg'))

console.log('\ngenerated-token isolation:')
const spoof = await renderMarkdown(
	'<div class="vn-embed vn-embed-youtube"><style>body{display:none}</style><img src=x onerror=alert(1)></div>'
)
check('embed-shaped author HTML stays escaped', !spoof.includes('<style>') && !spoof.includes('<img') && spoof.includes('&lt;div'))
const mixed = await renderMarkdown('Literal @@VN_EMBED_0@@ and $x^2$')
check('literal token text is not restored', !mixed.includes('<iframe') && mixed.includes('@@VN_EMBED_0@@'))
check('real math still renders', mixed.includes('<math'))

console.log('\ncode blocks:')
const previewCode = await renderMarkdown('```js title=a.js\nconst x=1\n```', { codeHeader: true })
check('preview keeps the labelled block', previewCode.includes('codeblock-header') && previewCode.includes('language-js'))
const exportCode = await renderMarkdown('```js\nconst x=1\n```')
check('export keeps marked default markup', exportCode.includes('<pre><code class="language-js">') && !exportCode.includes('codeblock-header'))
check('escapeHtml escapes quotes', escapeHtml(`"'&<>`) === '&quot;&#39;&amp;&lt;&gt;')

console.log('\nlink and image URLs:')
const linkUrl = async (href) => (await renderMarkdown(`[click](${href})`)).trim()
for (const [name, href] of [
	['javascript', 'javascript:alert(1)'],
	['mixed-case javascript', 'JaVaScRiPt:alert(1)'],
	['named entity colon', 'javascript&colon;alert(1)'],
	['numeric entity letter', 'java&#115;cript:alert(1)'],
	['hex entity letter', 'java&#x73;cript:alert(1)'],
	['named entity tab', 'java&Tab;ascript:alert(1)'],
	['double-encoded colon', 'javascript&amp;colon;alert(1)'],
	['leading whitespace', ' javascript:alert(1)'],
	['embedded tab', 'java\tscript:alert(1)'],
	['vbscript', 'vbscript:msgbox(1)'],
	['data document', 'data:text/html,<script>alert(1)</script>'],
	['root-relative', '/etc/passwd'],
	['backslash scheme', 'javascript\\:alert(1)']
]) {
	check(`${name} link has no live href`, !(await linkUrl(href)).includes('<a href'))
}
check('https link is kept', (await linkUrl('https://example.com/a?b=1')).includes('href="https://example.com/a?b=1"'))
check('mailto link is kept', (await linkUrl('mailto:me@example.com')).includes('href="mailto:me@example.com"'))
check('relative note link is kept', (await linkUrl('./Alpha.md')).includes('href="./Alpha.md"'))
check('protocol-relative link is normalized', (await linkUrl('//example.com')).includes('href="https://example.com"'))

for (const [name, src] of [
	['javascript', 'javascript:alert(1)'],
	['data document', 'data:text/html,<script>alert(1)</script>'],
	['file path', 'file:///etc/passwd']
]) {
	check(`${name} image has no live src`, !(await renderMarkdown(`![pic](${src})`)).includes('<img'))
}
check('data image is kept', (await renderMarkdown('![pic](data:image/png;base64,AAA)')).includes('data:image/png;base64,AAA'))
check('relative image is kept', (await renderMarkdown('![pic](./assets/a.png)')).includes('src="./assets/a.png"'))

summary()
