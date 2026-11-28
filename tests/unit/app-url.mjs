// IPC sender guard: only the app document may call privileged handlers.
import { pathToFileURL } from 'node:url'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const { isAppUrl } = await loadModule('app-url', 'src/main/app-url.ts')
const appFile = '/opt/voidnotes/resources/renderer/index.html'
const previous = process.env['ELECTRON_RENDERER_URL']

section('app url predicate')
check('packaged index.html is accepted', isAppUrl(pathToFileURL(appFile).href, appFile))
check('a different file is rejected', !isAppUrl(pathToFileURL('/opt/other/index.html').href, appFile))
check('a remote page is rejected', !isAppUrl('https://evil.test/', appFile))
check('malformed url is rejected', !isAppUrl('not a url', appFile))

delete process.env['ELECTRON_RENDERER_URL']
process.env['ELECTRON_RENDERER_URL'] = 'http://localhost:5173'
check('dev origin is accepted', isAppUrl('http://localhost:5173/notes?x=1', appFile))
check('other origin is rejected in dev', !isAppUrl('http://evil.test/', appFile))
if (previous === undefined) delete process.env['ELECTRON_RENDERER_URL']
else process.env['ELECTRON_RENDERER_URL'] = previous

summary()
