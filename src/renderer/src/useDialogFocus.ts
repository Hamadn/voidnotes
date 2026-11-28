import { useEffect, useRef, type RefObject } from 'react'

/** Last element focused outside any dialog, captured before autoFocus runs. */
let lastOpener: HTMLElement | null = null
if (typeof document !== 'undefined') {
	document.addEventListener('focusin', (event) => {
		const target = event.target
		if (target instanceof HTMLElement && !target.closest('[role="dialog"], [role="alertdialog"]')) {
			lastOpener = target
		}
	}, true)
}

const FOCUSABLE = [
	'a[href]', 'button:not([disabled])', 'input:not([disabled])',
	'select:not([disabled])', 'textarea:not([disabled])',
	'[tabindex]:not([tabindex="-1"])'
].join(', ')

/**
 * Modal focus behavior shared by every dialog: remember the opener, focus the
 * first control, keep Tab inside, restore focus on unmount, and close on
 * Escape. The listener is capture-phase so it runs before in-dialog handlers.
 */
export function useDialogFocus(
	ref: RefObject<HTMLElement | null>,
	onClose: () => void,
	initialFocus?: string,
	active = true
): void {
	const closeRef = useRef(onClose)
	useEffect(() => { closeRef.current = onClose }, [onClose])

	useEffect(() => {
		const root = ref.current
		if (!active || !root) return
		const focused = document.activeElement
		const previous = focused instanceof HTMLElement && !focused.closest('[role="dialog"], [role="alertdialog"]')
			? focused
			: lastOpener
		const first = root.querySelector<HTMLElement>(initialFocus ?? FOCUSABLE)
		;(first ?? root).focus()

		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key === 'Escape') {
				event.preventDefault()
				event.stopPropagation()
				closeRef.current()
				return
			}
			if (event.key !== 'Tab') return
			const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)]
				.filter((el) => el.getClientRects().length > 0)
			if (items.length === 0) {
				event.preventDefault()
				return
			}
			const start = items[0] as HTMLElement
			const end = items[items.length - 1] as HTMLElement
			const inside = root.contains(document.activeElement)
			if (event.shiftKey && (document.activeElement === start || !inside)) {
				event.preventDefault()
				end.focus()
			} else if (!event.shiftKey && (document.activeElement === end || !inside)) {
				event.preventDefault()
				start.focus()
			}
		}
		document.addEventListener('keydown', onKeyDown, true)
		return () => {
			document.removeEventListener('keydown', onKeyDown, true)
			previous?.focus()
		}
	}, [ref, initialFocus, active])
}
