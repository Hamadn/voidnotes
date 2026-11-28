/**
 * Sequence guard for async callbacks. Each request takes a ticket; only the
 * newest ticket is allowed to publish its result.
 */
export function createLatest(): { next: () => number; isLatest: (ticket: number) => boolean } {
	let sequence = 0
	return {
		next(): number {
			sequence++
			return sequence
		},
		isLatest(ticket: number): boolean {
			return ticket === sequence
		}
	}
}
