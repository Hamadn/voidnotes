import type { Keymap } from '../../shared/keymap'

/** Match every keymap scope against the focus chain, outermost first. */
export function matchedSelectors(target: Element, keymap: Keymap): string[] {
	const chain: Element[] = []
	for (let node: Element | null = target; node; node = node.parentElement) chain.push(node)
	chain.reverse()

	const matched: string[] = []
	if (keymap['body']) matched.push('body')
	for (const selector of Object.keys(keymap)) {
		if (selector === 'body') continue
		if (chain.some((node) => node.matches(selector))) matched.push(selector)
	}
	return matched
}
