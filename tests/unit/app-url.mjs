// IPC sender and navigation guard: only the app document may call the bridge.
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const { APP_HOST, appOrigin, appUrl, isAppOrigin, isAppSender, isAppUrl } = await loadModule('app-url', 'src/main/app-url.ts')
const previous = process.env['ELECTRON_RENDERER_URL']
delete process.env['ELECTRON_RENDERER_URL']

section('app url predicate')
check('packaged app url is accepted', isAppUrl(appUrl()))
check('app assets are accepted', isAppUrl(`voidnotes://${APP_HOST}/assets/index-abc.js`))
check('a different host is rejected', !isAppUrl('voidnotes://evil.test/index.html'))
check('a file url is rejected', !isAppUrl('file:///opt/voidnotes/resources/renderer/index.html'))
check('a remote page is rejected', !isAppUrl('https://evil.test/'))
check('malformed url is rejected', !isAppUrl('not a url'))
check('app origin is trusted', isAppOrigin(appOrigin()))
check('sender frame origin wins over url', isAppSender({ origin: appOrigin(), url: 'https://evil.test/' }))
check('foreign sender frame is rejected', !isAppSender({ origin: 'https://evil.test', url: appUrl() }))
check('opaque origin falls back to url', isAppSender({ origin: 'null', url: appUrl() }))
check('missing sender frame is rejected', !isAppSender(null))

process.env['ELECTRON_RENDERER_URL'] = 'http://localhost:5173'
check('dev origin is accepted', isAppUrl('http://localhost:5173/notes?x=1'))
check('other origin is rejected in dev', !isAppUrl('http://evil.test/'))
if (previous === undefined) delete process.env['ELECTRON_RENDERER_URL']
else process.env['ELECTRON_RENDERER_URL'] = previous

summary()
