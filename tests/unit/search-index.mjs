// Extracted full-text index: rebuild, incremental update and removal.
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'
import { fixtureDir } from '../helpers/paths.mjs'

const { SearchIndex } = await loadModule('search-index', 'src/main/search-index.ts')

const root = fixtureDir('unit-search-index')
await rm(root, { recursive: true, force: true })
await mkdir(root, { recursive: true })
await writeFile(join(root, 'a.md'), '---\ntitle: Alpha\n---\n\nUnique pangolin.\n')
await writeFile(join(root, 'b.md'), '---\ntitle: Beta\n---\n\nNothing special.\n')

const index = new SearchIndex()
await index.rebuild(root)
check('rebuild indexes every note', index.size === 2)
check('matching is case-insensitive and requires all terms',
	[...index.matching(['unique', 'pangolin'])].join() === 'a.md' &&
	index.matching(['unique', 'missing']).size === 0)

await writeFile(join(root, 'a.md'), '---\ntitle: Alpha\n---\n\nQuokka updated.\n')
await index.update(join(root, 'a.md'), 'a.md')
check('incremental update refreshes the text',
	index.matching(['quokka']).has('a.md') && !index.matching(['pangolin']).has('a.md'))

index.remove('b.md')
check('removal drops a path', index.size === 1 && !index.matching(['beta']).has('b.md'))
index.clear()
check('clear empties the index', index.size === 0)

// Fallback titles (first heading, then filename) and fenced code are searchable.
await writeFile(join(root, 'c.md'), '```js\nconst zxqvbn = 1\n```\n\n# Waffle heading\n\nPlain prose.\n')
await writeFile(join(root, 'waffle.md'), 'No title, no heading, just prose.\n')
await index.update(join(root, 'c.md'), 'c.md')
await index.update(join(root, 'waffle.md'), 'waffle.md')
check('fenced code is searchable', index.matching(['zxqvbn']).has('c.md'))
check('first-heading fallback title is searchable', index.matching(['waffle', 'heading']).has('c.md'))
check('filename fallback title is searchable', index.matching(['waffle']).has('waffle.md'))

// An update landing while a rebuild scan is in flight must not be overwritten
// by the (older) scanned text.
await writeFile(join(root, 'd.md'), '---\ntitle: Delta\n---\n\nOriginal hummingbird.\n')
await index.update(join(root, 'd.md'), 'd.md')
const rebuilding = index.rebuild(root)
await writeFile(join(root, 'd.md'), '---\ntitle: Delta\n---\n\nEdited during rebuild: quasar.\n')
await index.update(join(root, 'd.md'), 'd.md')
await rebuilding
check('rebuild does not clobber an in-flight update', index.matching(['quasar']).has('d.md') && !index.matching(['hummingbird']).has('d.md'))

await rm(root, { recursive: true, force: true })
summary()
