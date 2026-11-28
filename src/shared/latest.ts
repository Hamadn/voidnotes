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

/** Run async tasks one at a time so IPC reads cannot overlap or reorder. */
export function createSerializer(): {
	run: <T>(task: () => Promise<T>) => Promise<T>
	pending: () => number
} {
	let tail: Promise<void> = Promise.resolve()
	let waiting = 0
	return {
		run<T>(task: () => Promise<T>): Promise<T> {
			waiting++
			const result = tail.then(task, task)
			tail = result.then(() => {}, () => {})
			void result.then(() => { waiting-- }, () => { waiting-- })
			return result
		},
		pending(): number {
			return waiting
		}
	}
}
