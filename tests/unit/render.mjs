// Shared markdown rendering: author HTML is escaped, generated HTML survives.
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const { renderMarkdown, escapeHtml } = await loadModule('render', 'src/shared/render.ts')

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

console.log('\ncode blocks:')
const previewCode = await renderMarkdown('```js title=a.js\nconst x=1\n```', { codeHeader: true })
check('preview keeps the labelled block', previewCode.includes('codeblock-header') && previewCode.includes('language-js'))
const exportCode = await renderMarkdown('```js\nconst x=1\n```')
check('export keeps marked default markup', exportCode.includes('<pre><code class="language-js">') && !exportCode.includes('codeblock-header'))
check('escapeHtml escapes quotes', escapeHtml(`"'&<>`) === '&quot;&#39;&amp;&lt;&gt;')

summary()
