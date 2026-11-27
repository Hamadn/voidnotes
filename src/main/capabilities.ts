import { resolve } from 'node:path'

/**
 * Filesystem locations the user approved through a native dialog. Renderer
 * input alone must never authorize a write outside the vault.
 */
export class DirectoryCapabilities {
	private approved = new Set<string>()

	/** Record a directory returned by a native picker. */
	approve(path: string): void {
		this.approved.add(resolve(path))
	}

	/** True only for a directory chosen in this app run. */
	has(path: string): boolean {
		return this.approved.has(resolve(path))
	}
}
