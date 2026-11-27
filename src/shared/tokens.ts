/**
 * Placeholders for generated HTML. The nonce is created per render so author
 * text cannot guess a token and have it restored as markup.
 */

export type TokenKind = 'EMBED' | 'MATH' | 'MERMAID'

/** A per-render, unguessable placeholder prefix. */
export function makeNonce(): string {
	const uuid = globalThis.crypto?.randomUUID?.()
	return (uuid ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/-/g, '')
}

/** Build the exact placeholder used by one transform pass. */
export function token(nonce: string, kind: TokenKind, index: number): string {
	return `@@VN_${nonce}_${kind}_${index}@@`
}
