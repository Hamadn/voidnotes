import { readFile } from 'node:fs/promises'
import { decodeNote, firstHeading, parseNote, scanFull, searchableText } from './notes'

/** Lowercased full-text index, rebuilt from disk on open and kept fresh on writes. */
export class SearchIndex {
	private entries = new Map<string, string>()
	/** Paths updated/removed while a rebuild scan is in flight; rebuild must not overwrite them. */
	private dirtyDuringRebuild: Set<string> | null = null

	get size(): number {
		return this.entries.size
	}

	async rebuild(root: string): Promise<void> {
		const dirty = new Set<string>()
		this.dirtyDuringRebuild = dirty
		try {
			const found = await scanFull(root)
			for (const entry of found) {
				if (!dirty.has(entry.path)) this.entries.set(entry.path, entry.text)
			}
		} finally {
			if (this.dirtyDuringRebuild === dirty) this.dirtyDuringRebuild = null
		}
	}

	async update(absPath: string, relPath: string): Promise<void> {
		const parsed = parseNote(decodeNote(await readFile(absPath)))
		const fileName = relPath.split('/').pop()?.replace(/\.md$/i, '') ?? relPath
		const title =
			typeof parsed.data['title'] === 'string' && (parsed.data['title'] as string).trim()
				? (parsed.data['title'] as string)
				: (firstHeading(parsed.content) ?? fileName)
		// scanFull() lowercases indexed text; in-app edits must do the same.
		this.entries.set(relPath, `${title} ${fileName} ${searchableText(parsed.content)}`.toLowerCase())
		this.dirtyDuringRebuild?.add(relPath)
	}

	remove(relPath: string): void {
		this.entries.delete(relPath)
		this.dirtyDuringRebuild?.add(relPath)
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
		this.dirtyDuringRebuild = null
	}
}
