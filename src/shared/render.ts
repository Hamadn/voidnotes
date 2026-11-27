import { Marked, type Tokens } from 'marked'
import { parseCodeBlockInfo } from './codeblock'
import { prepareMarkdown } from './markdown'
import { extractMermaid } from './mermaid'

/** Escape author-supplied text that ends up inside generated HTML. */
export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (char) => ({
		'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
	}[char] ?? char))
}

/**
 * Markdown author HTML is data, not markup. Generated HTML (YouTube embeds,
 * math, Mermaid) is tokenized by `prepareMarkdown` and restored after parsing,
 * so it is unaffected by this renderer override.
 */
const safeHtml = {
	html({ text }: Tokens.HTML | Tokens.Tag): string {
		return escapeHtml(text)
	}
}

/** The preview wraps fenced code in a labelled block; exports keep marked's default. */
const codeWithHeader = {
	code(token: Tokens.Code): string {
		const info = parseCodeBlockInfo(token.lang ?? '')
		const name = info.attrs['title'] ?? info.attrs['filename'] ?? ''
		const chip = name && info.lang ? `<span class="codeblock-lang">${escapeHtml(info.lang)}</span>` : ''
		const label = name || info.lang || 'code'
		return (
			`<div class="codeblock">` +
			`<div class="codeblock-header">${escapeHtml(label)}${chip}</div>` +
			`<pre><code class="language-${escapeHtml(info.lang)}">${escapeHtml(token.text)}</code></pre>` +
			`</div>`
		)
	}
}

const previewMarked = new Marked({ gfm: true })
previewMarked.use({ renderer: { ...safeHtml, ...codeWithHeader } })
const plainMarked = new Marked({ gfm: true })
plainMarked.use({ renderer: safeHtml })

/** One render path for preview and export; both escape author HTML. */
export async function renderMarkdown(body: string, options: { codeHeader?: boolean } = {}): Promise<string> {
	const diagrams = extractMermaid(body)
	const prepared = prepareMarkdown(diagrams.body)
	const parser = options.codeHeader ? previewMarked : plainMarked
	const html = prepared.restore(String(parser.parse(prepared.body, { async: false })))
	return diagrams.render(html)
}
