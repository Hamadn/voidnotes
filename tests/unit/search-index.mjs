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

await rm(root, { recursive: true, force: true })
summary()
