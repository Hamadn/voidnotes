// Markdown renderer extensions: breaks, emoji, math and table of contents.
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const {
	applyBreaks,
	embedLinks,
	expandEmoji,
	replaceMath,
	prepareMarkdown,
	tableOfContents,
	youtubeId,
	youtubeEmbed
} = await loadModule('markdown', 'src/shared/markdown.ts')
const { token } = await loadModule('tokens', 'src/shared/tokens.ts')
const { renderMarkdown } = await loadModule('render', 'src/shared/render.ts')

console.log('line breaks:')
const broken = applyBreaks([
	'# Heading',
	'',
	'first line',
	'second line',
	'',
	'```',
	'code line',
	'another code line',
	'```',
	'',
	'- list item',
	'list continuation'
].join('\n'))
check('paragraph lines get hard breaks', broken.includes('first line  \nsecond line'))
check('headings are untouched', broken.startsWith('# Heading\n'))
check('fenced code is untouched', broken.includes('code line\nanother code line'))
check('list lines are untouched', broken.includes('- list item\nlist continuation'))
const otherMark = applyBreaks(['```', 'code one', '~~~', 'code two', '```'].join('\n'))
check('a different fence character does not close a block', !otherMark.includes('code one  ') && !otherMark.includes('code two  '))
const shortFence = applyBreaks(['````', 'code one', '```', 'code two', '````'].join('\n'))
check('a shorter closing fence does not close a block', !shortFence.includes('code one  ') && !shortFence.includes('code two  '))

console.log('\nemoji shortcodes:')
check('shortcode becomes emoji', expandEmoji('Hello :smile: :tada:') === 'Hello 😄 🎉')
check('unknown shortcode is kept', expandEmoji(':not_a_real_emoji:') === ':not_a_real_emoji:')
check('inline code is skipped', expandEmoji('use `:smile:` here').includes('`:smile:`'))

console.log('\nmath:')
const math = replaceMath('Inline $x^2$ and display $$y^2$$ and:\n\n```math\nz^2\n```\n')
const mathToken = (index) => token(math.nonce, 'MATH', index)
check('source is replaced with tokens', math.body.includes(mathToken(0)) && !math.body.includes('$x^2$'))
const html = math.restore(`<p>${mathToken(0)}</p><p>${mathToken(1)}</p><p>${mathToken(2)}</p>`)
check('math renders as MathML', html.includes('<math') && html.includes('vn-math-block'))
check('tokens are all restored', !html.includes(math.nonce))
const combined = prepareMarkdown('Line :smile:\nnext $a$\n')
check('transforms compose', combined.body.includes('😄') && combined.body.includes(token(combined.nonce, 'MATH', 0)))
check('nonces differ between renders', math.nonce !== combined.nonce)
check('literal old-style token is untouched', combined.restore('<p>@@VN_MATH_0@@</p>') === '<p>@@VN_MATH_0@@</p>')
const currency = replaceMath('I paid $5 and $10 today. Inline $x^2$ still works.')
const currencyToken = token(currency.nonce, 'MATH', 0)
check('currency amounts stay literal', currency.body.includes('$5 and $10') && currency.body.split(currencyToken).length - 1 === 1)
check('real inline math still renders', currency.restore(`<p>${currencyToken}</p>`).includes('<math'))

console.log('\ntable of contents:')
const toc = tableOfContents([
	'# One',
	'intro',
	'### Deep',
	'## Two',
	'```',
	'# Not a heading',
	'```'
].join('\n'))
check('headings are listed with nesting', toc.includes('- [One](#one)') && toc.includes('    - [Deep](#deep)') && toc.includes('  - [Two](#two)'))
check('fenced headings are ignored', !toc.includes('Not a heading'))
const mixedFenceToc = tableOfContents(['```', '# Hidden', '~~~', '# Still hidden', '```', '# Shown'].join('\n'))
check('mismatched fence keeps headings hidden', !mixedFenceToc.includes('Hidden') && !mixedFenceToc.includes('Still hidden') && mixedFenceToc.includes('Shown'))
check('no headings yields empty result', tableOfContents('just text') === '')
const unicodeToc = tableOfContents('# Héllo World!\n# Héllo World!')
check('TOC slugs Unicode and deduplicates', unicodeToc.includes('(#héllo-world)') && unicodeToc.includes('(#héllo-world-1)'), unicodeToc)
const headingHtml = await renderMarkdown('# Héllo World!\n# Héllo World!')
check('rendered headings carry matching ids', headingHtml.includes('<h1 id="héllo-world">') && headingHtml.includes('<h1 id="héllo-world-1">'), headingHtml)

console.log('\nyoutube embeds:')
check('watch URL yields the video id', youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10') === 'dQw4w9WgXcQ')
check('short URL yields the video id', youtubeId('https://youtu.be/dQw4w9WgXcQ') === 'dQw4w9WgXcQ')
check('embed URL yields the video id', youtubeId('https://www.youtube.com/embed/dQw4w9WgXcQ') === 'dQw4w9WgXcQ')
check('invalid links are rejected', youtubeId('https://example.com/watch?v=dQw4w9WgXcQ') === null && youtubeId('https://youtu.be/short') === null)
const embedded = youtubeEmbed('before\nhttps://youtu.be/dQw4w9WgXcQ\nafter\n[link](https://youtu.be/dQw4w9WgXcQ)')
check('standalone link becomes an embed', embedded.includes('youtube-nocookie.com/embed/dQw4w9WgXcQ') && embedded.includes('vn-embed-youtube'))
check('embed includes a fallback link', embedded.includes('href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"'))
check('markdown links are left alone', embedded.includes('[link](https://youtu.be/dQw4w9WgXcQ)'))
const fenced = youtubeEmbed(['```', 'https://youtu.be/dQw4w9WgXcQ', '```'].join('\n'))
check('standalone links inside fences are not embedded', fenced.includes('https://youtu.be/dQw4w9WgXcQ') && !fenced.includes('youtube-nocookie.com'))
const fencedEmbed = embedLinks('```\nhttps://youtu.be/dQw4w9WgXcQ\n```\nhttps://youtu.be/dQw4w9WgXcQ')
check('only the link outside a fence is tokenized', fencedEmbed.body.split('\n')[1] === 'https://youtu.be/dQw4w9WgXcQ' && fencedEmbed.body.includes(token(fencedEmbed.nonce, 'EMBED', 0)))
const restoredFenced = fencedEmbed.restore(fencedEmbed.body)
check('only the out-of-fence link becomes an embed', (restoredFenced.match(/vn-embed-youtube/g) ?? []).length === 1 && restoredFenced.includes('https://youtu.be/dQw4w9WgXcQ'))

summary()
