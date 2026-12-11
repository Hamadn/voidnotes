// Generated-input stress for the change feed (formal-verification spike, Phase 2).
// Deterministic seeded op sequences drive the real ChangeFeed and VaultStore;
// every step is checked against a simple sequential model. Invariants:
//   1. No lost update: final on-disk contents match the model exactly.
//   2. Feed integrity: retained seqs are contiguous and end at lastSeq.
//   3. Gap honesty: any cursor outside the retained window (or ahead of this
//      session) reports a gap; cursors inside the window never do.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadModule } from '../helpers/bundle.mjs'
import { check, section, summary } from '../helpers/check.mjs'

const { ChangeFeed } = await loadModule('change-feed', 'src/main/change-feed.ts')
const { VaultStore } = await loadModule('vault', 'src/main/vault.ts')

/** mulberry32: tiny deterministic PRNG so failures replay from the seed. */
function rng(seed) {
	let state = seed >>> 0
	return () => {
		state = (state + 0x6d2b79f5) >>> 0
		let t = state
		t = Math.imul(t ^ (t >>> 15), t | 1)
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

section('ChangeFeed model stress')
for (const seed of [11, 222, 3333]) {
	const rand = rng(seed)
	const feed = new ChangeFeed()
	let seq = 0
	let model = []
	let ok = true
	for (let step = 0; step < 2000 && ok; step++) {
		const roll = rand()
		if (roll < 0.02) {
			feed.reset()
			seq = 0
			model = []
		} else if (roll < 0.92) {
			const deleted = rand() < 0.2
			const entry = { id: `id-${step}`, path: `n${step % 17}.md`, kind: rand() < 0.8 ? 'note' : 'tags', ...(deleted ? { deleted: true } : {}) }
			feed.record(entry.id, entry.path, entry.kind, deleted)
			seq += 1
			model.push({ seq, ...entry })
			if (model.length > 500) model.shift()
		}
		const oldest = model[0]?.seq ?? seq + 1
		const since = Math.floor(rand() * (seq + 6))
		const limit = 1 + Math.floor(rand() * 600)
		// Model computes the gap rule itself — never via the code under test.
		const expectedGap = since < oldest - 1 || since > seq
		ok =
			feed.lastSeq === seq &&
			feed.oldestSeq === oldest &&
			feed.gap(since) === expectedGap &&
			JSON.stringify(feed.changes(since, limit)) === JSON.stringify(model.filter((c) => c.seq > since).slice(0, limit))
		if (!ok) break
	}
	check(`seed ${seed}: feed matches model over 2000 mixed ops (record/reset/query)`, ok)
}

section('VaultStore integration stress')
for (const seed of [77, 888]) {
	const rand = rng(seed)
	const root = await mkdtemp(join(tmpdir(), 'vn-feedstress-'))
	const store = new VaultStore(root, () => {})
	await store.open()
	const model = new Map()
	let counter = 0
	let ok = true
	try {
		for (let step = 0; step < 120 && ok; step++) {
			const paths = [...model.keys()]
			const roll = rand()
			if (paths.length === 0 || roll < 0.3) {
				counter++
				const created = await store.create('', `n${counter}`)
				const body = `body-${counter}`
				await store.write(created.path, body)
				model.set(created.path, body)
			} else if (roll < 0.8) {
				const path = paths[Math.floor(rand() * paths.length)]
				const body = `body-${step}`
				await store.write(path, body)
				model.set(path, body)
			} else {
				counter++
				const path = paths[Math.floor(rand() * paths.length)]
				const renamed = await store.rename(path, `r${counter}`)
				model.set(renamed.path, model.get(path))
				model.delete(path)
			}
			if (step % 10 !== 9) continue
			const last = store.lastSeq
			const seqs = store.getChanges(0, 1000).map((c) => c.seq)
			const first = Math.max(1, last - 499)
			ok =
				seqs.length === Math.min(500, last) &&
				seqs.every((s, i) => s === first + i) &&
				store.oldestSeq === (last === 0 ? 1 : first) &&
				store.changesGap(0) === (first > 1) &&
				store.changesGap(last) === false &&
				store.changesGap(last + 5) === true
		}
		if (ok) {
			for (const [path, body] of model) {
				const onDisk = await readFile(join(root, path), 'utf8')
				if (!onDisk.includes(body)) { ok = false; break }
			}
		}
	} finally {
		await store.close()
		await rm(root, { recursive: true, force: true })
	}
	check(`seed ${seed}: no lost updates, contiguous feed, honest gaps over 120 store ops`, ok)
}

summary()
