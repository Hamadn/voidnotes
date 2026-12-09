// Manual micro-benchmarks over a synthetic vault. Not part of CI.
// Usage: node scripts/bench.mjs [note-count]
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { loadModule } from '../tests/helpers/bundle.mjs'

const count = Number(process.argv[2] ?? 500)
const root = await mkdtemp(join(tmpdir(), 'vn-bench-'))
try {
	for (let i = 0; i < count; i++) {
		const dir = join(root, `nb${i % 10}`)
		await mkdir(dir, { recursive: true })
		await writeFile(join(dir, `note-${i}.md`),
			`---\ntitle: Note ${i}\ntags: [bench]\n---\n\nBody ${i} lorem ipsum dolor sit amet. Unique${i}word here.\n`.repeat(8))
	}
	const { VaultStore } = await loadModule('vault', 'src/main/vault.ts')
	const store = new VaultStore(root, () => {})
	await store.open()

	const time = async (label, runs, fn) => {
		await fn()
		const start = performance.now()
		for (let i = 0; i < runs; i++) await fn()
		console.log(`${label}: ${((performance.now() - start) / runs).toFixed(1)} ms/op (${runs} runs, ${count} notes)`)
	}
	await time('list', 5, () => store.list())
	await time('search(unique word)', 20, () => store.search('unique250word'))
	await time('search(no hit)', 20, () => store.search('zzz-no-such-term'))
	await store.close()
} finally {
	await rm(root, { recursive: true, force: true })
}
