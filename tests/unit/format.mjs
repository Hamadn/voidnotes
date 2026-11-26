// Pure markdown edit helpers used by the toolbar, list continuation and images.
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const {
	alertEdit,
	continuationPrefix,
	headingEdit,
	hrEdit,
	indentEdit,
	setImageWidth,
	tableEdit,
	wrapEdit,
	linkEdit,
	quoteEdit
} = await loadModule('format', 'src/renderer/src/format.ts')

section('markdown edits')
check('wrap toggles bold', wrapEdit('**bold**', 0, 8, '**').insert === 'bold')
check('heading sets level', headingEdit('text', 0, 4, 2).insert === '## text')
check('link keeps the selected label', linkEdit('label', 0, 5, 'https://x.test').insert === '[label](https://x.test)')
check('quote edit prefixes the line', quoteEdit('line', 0, 4).insert === '> line')
check('hr edit inserts a rule', hrEdit('line', 0, 4).insert === '\n---\n')
check('table edit inserts a header row', tableEdit('line', 0, 4).insert.includes('| Column'))
check('alert edit uses the requested kind', alertEdit('line', 0, 4, 'warning').insert.startsWith('> [!WARNING]'))

section('continuation, indent and images')
check('task continuation carries the prefix', continuationPrefix('- [x] done') === '- [ ] ')
check('quote continuation carries the prefix', continuationPrefix('> quoted') === '> ')
check('plain line has no continuation', continuationPrefix('plain') === null)
check('indent adds two spaces', indentEdit('a\nb', 0, 3, false)?.insert === '  a\n  b')
check('outdent removes two spaces', indentEdit('  a\n  b', 2, 5, true)?.insert === 'a\nb')
check('image resize writes an explicit width', (setImageWidth('![pic](img.png)', 'img.png', 240) ?? '').includes('width="240"'))
check('image resize ignores unknown images', setImageWidth('![pic](img.png)', 'other.png', 240) === null)

summary()
