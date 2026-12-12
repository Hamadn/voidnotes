// Sentry path scrubbing: absolute/relative note paths and home dirs are
// replaced; URLs and ordinary message text survive.
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const { scrubEventPaths, scrubText } = await loadModule('scrub', 'src/shared/scrub.ts')

section('scrubText')
check('unix home path', scrubText('ENOENT /home/hamad/notes/a.md failed') === 'ENOENT <path> failed', scrubText('ENOENT /home/hamad/notes/a.md failed'))
check('quoted note path', scrubText("cannot read 'Bugs/secret note.md'") === "cannot read '<path>'", scrubText("cannot read 'Bugs/secret note.md'"))
check('relative note path', scrubText('cannot index Work/todo.md') === 'cannot index <path>', scrubText('cannot index Work/todo.md'))
check('windows path', scrubText('open C:\\Users\\hamad\\a.md') === 'open <path>', scrubText('open C:\\Users\\hamad\\a.md'))
check('url preserved', scrubText('fetch https://example.com/docs/guide.md failed') === 'fetch https://example.com/docs/guide.md failed', scrubText('fetch https://example.com/docs/guide.md failed'))
check('plain text untouched', scrubText('no vault open') === 'no vault open')
check('code path in prose', scrubText('see /usr/lib/foo') === 'see /usr/lib/foo', scrubText('see /usr/lib/foo'))

section('scrubEventPaths')
const event = {
	message: { message: 'read /tmp/vn/notes/x.md', params: ['/home/hamad/settings.json'] },
	exception: { values: [{ value: 'ENOENT: /home/hamad/solo_dev_notes/Bugs/a.md' }] },
	breadcrumbs: [{ message: 'console [vault] cannot read rel/path.md', data: { file: '/home/hamad/x.json' } }],
	extra: { vault: '/Users/hamad/notes' }
}
scrubEventPaths(event)
check('message params scrubbed', event.message.message === 'read <path>' && event.message.params[0] === '<path>', JSON.stringify(event.message))
check('exception value scrubbed', event.exception.values[0].value === 'ENOENT: <path>', event.exception.values[0].value)
check('breadcrumb scrubbed', event.breadcrumbs[0].message.includes('<path>') && event.breadcrumbs[0].data.file === '<path>', JSON.stringify(event.breadcrumbs[0]))
check('extra scrubbed', event.extra.vault === '<path>', event.extra.vault)

summary()
