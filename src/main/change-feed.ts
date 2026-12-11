import type { ChangeRecord } from '../shared/types'

/** Retained feed entries; consumers behind the window get a gap flag. */
const RETAIN = 500

/**
 * True when `since` cannot be served contiguously: it predates the retained
 * window, or it is ahead of this session's feed — a cursor carried over
 * from before a vault reopen/switch, where seq restarted at 0.
 */
export function feedGap(since: number, oldestSeq: number, lastSeq: number): boolean {
	return since < oldestSeq - 1 || since > lastSeq
}

/**
 * Session-scoped change feed: an ordered, capped log of note changes.
 * Sequence numbers restart when the owning vault is (re)opened; `gap()`
 * is how consumers learn their cursor predates this session/feed window.
 */
export class ChangeFeed {
	private sequence = 0
	private changeLog: ChangeRecord[] = []

	get lastSeq(): number {
		return this.sequence
	}

	/** Oldest seq still retained; consumers behind this have a gap. */
	get oldestSeq(): number {
		return this.changeLog[0]?.seq ?? this.sequence + 1
	}

	/** True when `since` cannot be served contiguously from this feed. */
	gap(since = 0): boolean {
		return feedGap(since, this.oldestSeq, this.sequence)
	}

	/** Changes after `since`, oldest first. */
	changes(since = 0, limit = 50): ChangeRecord[] {
		return this.changeLog.filter((change) => change.seq > since).slice(0, limit)
	}

	record(id: string, path: string, kind: ChangeRecord['kind'], deleted = false): void {
		this.sequence += 1
		this.changeLog.push({ seq: this.sequence, id, path, kind, ...(deleted ? { deleted: true } : {}) })
		if (this.changeLog.length > RETAIN) this.changeLog.shift()
	}

	reset(): void {
		this.sequence = 0
		this.changeLog = []
	}
}
