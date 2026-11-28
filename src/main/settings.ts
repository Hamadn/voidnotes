import { chmodSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { atomicWriteSync, isNotFound } from './fs'
import { SettingsPatch } from '../shared/schemas'
import type { Settings } from '../shared/types'

const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

/**
 * App settings as a plain JSON file under Electron's userData dir.
 * The file path is injected so this module stays free of Electron imports.
 */
export function loadSettings(file: string): Settings {
	let parsed: unknown
	try {
		parsed = JSON.parse(readFileSync(file, 'utf8'))
	} catch (err) {
		if (!isNotFound(err)) console.error('[settings] cannot read', file, err)
		return {}
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		console.error(`[settings] expected an object in ${file}`)
		return {}
	}
	const source = parsed as Record<string, unknown>
	// Validate known fields individually: one bad value must not discard the
	// whole settings file, and unknown fields are kept for forward compatibility.
	const out: Record<string, unknown> = Object.fromEntries(
		Object.entries(source).filter(([key]) => !UNSAFE_KEYS.has(key))
	)
	for (const [key, schema] of Object.entries(SettingsPatch.shape)) {
		if (source[key] === undefined) continue
		const result = schema.safeParse(source[key])
		if (result.success) out[key] = result.data
		else {
			delete out[key]
			console.error(`[settings] ignoring invalid ${key} in ${file}`, result.error)
		}
	}
	return out as Settings
}

export function saveSettings(file: string, settings: Settings): void {
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
	atomicWriteSync(file, JSON.stringify(settings, null, '\t') + '\n')
	// The mode option only applies when creating the file.
	chmodSync(file, 0o600)
}
