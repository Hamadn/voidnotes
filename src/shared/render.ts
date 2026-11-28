import GithubSlugger from 'github-slugger'
import { Marked, type Renderer, type Tokens } from 'marked'
import { parseCodeBlockInfo } from './codeblock'
import { prepareMarkdown } from './markdown'
import { extractMermaid } from './mermaid'
import { escapeHtml, safeUrl } from './urls'
import { makeNonce } from './tokens'

export { escapeHtml } from './urls'
export { setMermaidProvider } from './mermaid'

/**
 * Markdown author HTML is data, not markup. Generated HTML (YouTube embeds,
 * math, Mermaid) is tokenized by `prepareMarkdown` and restored after parsing,
 * so it is unaffected by these renderer overrides.
 */
const safeHtml = {
	html({ text }: Tokens.HTML | Tokens.Tag): string {
		return escapeHtml(text)
	},
	/** `marked` does not sanitize URLs; only allowlist schemes reach the DOM. */
	link(this: Renderer, token: Tokens.Link): string {
		const inner = this.parser.parseInline(token.tokens)
		const href = safeUrl(token.href ?? '', 'link')
		if (href === null) return inner
		const title = token.title ? ` title="${escapeHtml(token.title)}"` : ''
		return `<a href="${href}"${title}>${inner}</a>`
	},
	image(token: Tokens.Image): string {
		const src = safeUrl(token.href ?? '', 'image')
		if (src === null) return escapeHtml(token.text)
		const title = token.title ? ` title="${escapeHtml(token.title)}"` : ''
		return `<img src="${src}" alt="${escapeHtml(token.text)}"${title}>`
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

/** One render path for preview and export; both escape author HTML. */
export async function renderMarkdown(body: string, options: { codeHeader?: boolean } = {}): Promise<string> {
	// One nonce per render keeps author text from impersonating a generated token.
	const nonce = makeNonce()
	const diagrams = extractMermaid(body, nonce)
	const prepared = prepareMarkdown(diagrams.body, nonce)
	// Heading ids are per-render: duplicate headings get a numeric suffix, and
	// tableOfContents() uses the same slugger so its links resolve.
	const slugger = new GithubSlugger()
	const renderer: Partial<Renderer> = {
		...safeHtml,
		...(options.codeHeader ? codeWithHeader : {}),
		heading(this: Renderer, token: Tokens.Heading): string {
			const inner = this.parser.parseInline(token.tokens)
			const text = inner.replace(/<[^>]*>/g, '')
			return `<h${token.depth} id="${escapeHtml(slugger.slug(text))}">${inner}</h${token.depth}>\n`
		}
	}
	const parser = new Marked({ gfm: true })
	parser.use({ renderer })
	const html = prepared.restore(String(parser.parse(prepared.body, { async: false })))
	return diagrams.render(html)
}
