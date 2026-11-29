// Permission policy: every Chrome permission request is denied by default.
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const { allowsPermission } = await loadModule('permissions', 'src/main/permissions.ts')

section('permission requests')
for (const permission of [
	'camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read',
	'clipboard-write', 'fullscreen', 'idle-detection', 'media', 'unknown-permission'
]) {
	check(`${permission} is denied`, !allowsPermission(permission))
}

summary()
