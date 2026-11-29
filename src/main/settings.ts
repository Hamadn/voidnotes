import { chmodSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { atomicWriteSync, isNotFound } from './fs'
import { SettingsPatch } from '../shared/schemas'
import type { Settings } from '../shared/types'

const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

/** Injected by the Electron main process so this module stays testable in Node. */
interface SettingsCodec {
	encrypt?: (value: string) => string
	decrypt?: (value: string) => string
}
let codec: SettingsCodec = {}

export function configureSettingsCodec(next: SettingsCodec): void {
	codec = next
}

function withSecrets(settings: Settings, transform: (value: string) => string): Settings {
	const server = settings.localServer
	if (!server?.password) return settings
	return { ...settings, localServer: { ...server, password: transform(server.password) } }
}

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
	return codec.decrypt
		? withSecrets(out as Settings, codec.decrypt)
		: (out as Settings)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Merge a settings patch recursively so nested prefs keep their siblings. */
export function mergeSettings(base: Settings, patch: Settings): Settings {
	function merge(current: unknown, incoming: unknown): unknown {
		if (!isPlainObject(current) || !isPlainObject(incoming)) return incoming
		const out: Record<string, unknown> = { ...current }
		for (const [key, value] of Object.entries(incoming)) {
			if (UNSAFE_KEYS.has(key)) continue
			out[key] = Object.hasOwn(out, key) ? merge(out[key], value) : value
		}
		return out
	}
	return merge(base, patch) as Settings
}

export function saveSettings(file: string, settings: Settings): void {
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
	const stored = codec.encrypt ? withSecrets(settings, codec.encrypt) : settings
	atomicWriteSync(file, JSON.stringify(stored, null, '\t') + '\n')
	// The mode option only applies when creating the file.
	chmodSync(file, 0o600)
}
