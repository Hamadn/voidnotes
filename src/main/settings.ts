import { chmodSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { atomicWriteSync, isNotFound } from './fs'
import type { Settings } from '../shared/types'

/**
 * App settings as a plain JSON file under Electron's userData dir.
 * The file path is injected so this module stays free of Electron imports.
 */
export function loadSettings(file: string): Settings {
	try {
		const parsed = JSON.parse(readFileSync(file, 'utf8'))
		return typeof parsed === 'object' && parsed !== null ? (parsed as Settings) : {}
	} catch (err) {
		if (!isNotFound(err)) console.error('[settings] cannot read', file, err)
		return {}
	}
}

export function saveSettings(file: string, settings: Settings): void {
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
	atomicWriteSync(file, JSON.stringify(settings, null, '\t') + '\n')
	// The mode option only applies when creating the file.
	chmodSync(file, 0o600)
}
