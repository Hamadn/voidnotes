/**
 * Minimal change turning `oldText` into `nextText`, found by trimming the
 * common prefix and suffix. Returns null when the texts are identical —
 * callers treat that as "nothing to do" instead of moving the caret.
 */
export function diffReplace(
	oldText: string,
	nextText: string
): { from: number; to: number; insert: string } | null {
	if (oldText === nextText) return null
	let start = 0
	const min = Math.min(oldText.length, nextText.length)
	while (start < min && oldText[start] === nextText[start]) start++
	let endOld = oldText.length
	let endNext = nextText.length
	while (endOld > start && endNext > start && oldText[endOld - 1] === nextText[endNext - 1]) {
		endOld--
		endNext--
	}
	return { from: start, to: endOld, insert: nextText.slice(start, endNext) }
}

/**
 * Flip the `index`-th GFM task checkbox in the source (`- [ ]` ↔ `- [x]`),
 * counting from the top of the text — the same order a renderer emits the
 * checkboxes in. Returns the new text, or null when there is no such task.
 */
export function flipTask(body: string, index: number): string | null {
	const re = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/gm
	let n = 0
	let flipped = false
	const out = body.replace(re, (match, head: string, mark: string, tail: string) => {
		if (n++ !== index) return match
		flipped = true
		return head + (mark === ' ' ? 'x' : ' ') + tail
	})
	return flipped ? out : null
}
