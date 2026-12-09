import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export interface Logger {
	info: (...args: unknown[]) => void
	warn: (...args: unknown[]) => void
	error: (...args: unknown[]) => void
}

function format(value: unknown): string {
	if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`
	if (typeof value === 'string') return value
	try {
		return JSON.stringify(value) ?? String(value)
	} catch {
		return String(value)
	}
}

/** Timestamped lines to console + a 0600 append-only log file. Best-effort: logging never throws. */
export function createLogger(logFile: string): Logger {
	const write = (level: string, args: unknown[]): void => {
		const line = `${new Date().toISOString()} ${level} ${args.map(format).join(' ')}\n`
		const mirror = level === 'ERROR' ? console.error : level === 'WARN' ? console.warn : console.log
		mirror(line.trimEnd())
		try {
			mkdirSync(dirname(logFile), { recursive: true, mode: 0o700 })
			appendFileSync(logFile, line, { mode: 0o600 })
		} catch {
			// A full/unwritable disk must not take the app down with it.
		}
	}
	return {
		info: (...args) => write('INFO', args),
		warn: (...args) => write('WARN', args),
		error: (...args) => write('ERROR', args)
	}
}
