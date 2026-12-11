import { chmodSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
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

/** Whether the injected codec can encrypt secrets (OS keychain available). */
export function encryptionAvailable(): boolean {
	return Boolean(codec.encrypt)
}

/** Current on-disk settings format. Bump with a MIGRATIONS entry per change. */
export const SETTINGS_SCHEMA_VERSION = 1

type SettingsMigration = (raw: Record<string, unknown>) => Record<string, unknown>

/** Version-keyed upgrades applied on load; unknown fields are always kept. */
const MIGRATIONS: Record<number, SettingsMigration> = {
	// v0 → v1: first explicit version. Pre-version files gain the stamp only.
	0: (raw) => ({ ...raw })
}

/**
 * Copy safe to send to the renderer: the stored password never leaves main.
 * The renderer learns only whether one is configured (and whether OS
 * encryption is available, for the fail-closed toggle).
 */
export function redactSettings(settings: Settings): Settings {
	const server = settings.localServer
	if (!server) return settings
	const { password, ...rest } = server
	return {
		...settings,
		localServer: {
			...rest,
			...(password ? { passwordConfigured: true } : {}),
			encryptionAvailable: encryptionAvailable()
		}
	}
}

/** Fail closed: with requireEncryption set, plaintext storage is not an option. */
export function assertSecretStorage(settings: Settings): void {
	if (settings.localServer?.requireEncryption && !encryptionAvailable()) {
		throw new Error('OS credential encryption is unavailable on this system; refusing to store the server password in plaintext')
	}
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
		if (!isNotFound(err)) {
			console.error('[settings] cannot read', file, err)
			// Quarantine a corrupt file instead of letting the next save overwrite it with {}.
			try {
				renameSync(file, `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`)
			} catch (qerr) {
				console.error('[settings] cannot quarantine corrupt settings', file, qerr)
			}
		}
		return {}
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		console.error(`[settings] expected an object in ${file}`)
		try {
			renameSync(file, `${file}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`)
		} catch {
			// best effort — returning {} either way
		}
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
	// Migrate older files forward and write the upgraded form back once.
	// `out` still holds the on-disk (encrypted) password here, so the
	// write-back must bypass the codec to avoid double-encrypting it.
	const fromVersion = typeof out['schemaVersion'] === 'number' ? out['schemaVersion'] : 0
	let version = fromVersion
	let migrated = out
	while (version < SETTINGS_SCHEMA_VERSION) {
		const step = MIGRATIONS[version]
		if (!step) {
			console.error(`[settings] no migration from schemaVersion ${version} in ${file}`)
			break
		}
		migrated = step(migrated)
		version += 1
	}
	if (version !== fromVersion) {
		migrated['schemaVersion'] = SETTINGS_SCHEMA_VERSION
		try {
			atomicWriteSync(file, JSON.stringify(migrated, null, '\t') + '\n')
			chmodSync(file, 0o600)
		} catch (err) {
			console.error('[settings] cannot write migrated settings', file, err)
		}
	}
	if (!codec.decrypt) return migrated as Settings
	try {
		return withSecrets(migrated as Settings, codec.decrypt)
	} catch (err) {
		// Keychain/blob mismatch must not crash startup: drop the password,
		// keep every other setting, and let the user re-enter credentials.
		console.error('[settings] cannot decrypt stored password; treating it as unset', err)
		const cleared = { ...(migrated as Settings) }
		if (cleared.localServer) {
			const rest = { ...cleared.localServer }
			delete rest.password
			cleared.localServer = rest
		}
		return cleared
	}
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
	const versioned: Settings = {
		...settings,
		schemaVersion: Math.max(settings.schemaVersion ?? 0, SETTINGS_SCHEMA_VERSION)
	}
	const stored = codec.encrypt ? withSecrets(versioned, codec.encrypt) : versioned
	atomicWriteSync(file, JSON.stringify(stored, null, '\t') + '\n')
	// The mode option only applies when creating the file.
	chmodSync(file, 0o600)
}
