import { readFile } from 'node:fs/promises'
import matter from 'gray-matter'
import { scanFull, searchableText } from './notes'

/** Lowercased full-text index, rebuilt from disk on open and kept fresh on writes. */
export class SearchIndex {
	private entries = new Map<string, string>()

	get size(): number {
		return this.entries.size
	}

	async rebuild(root: string): Promise<void> {
		const found = await scanFull(root)
		this.entries = new Map(found.map((entry) => [entry.path, entry.text]))
	}

	async update(absPath: string, relPath: string): Promise<void> {
		const parsed = matter(await readFile(absPath, 'utf8'))
		const title = typeof parsed.data['title'] === 'string' ? parsed.data['title'] : relPath
		// scanFull() lowercases indexed text; in-app edits must do the same.
		this.entries.set(relPath, `${title} ${searchableText(parsed.content)}`.toLowerCase())
	}

	remove(relPath: string): void {
		this.entries.delete(relPath)
	}

	matching(terms: string[]): Set<string> {
		return new Set(
			[...this.entries]
				.filter(([, text]) => terms.every((term) => text.includes(term)))
				.map(([path]) => path)
		)
	}

	clear(): void {
		this.entries.clear()
	}
}
