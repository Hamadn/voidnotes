// Sequence guard used by async renderer state updates.
import { setTimeout as sleep } from 'node:timers/promises'
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const { createLatest, createSerializer } = await loadModule('latest', 'src/shared/latest.ts')

const latest = createLatest()
const first = latest.next()
const second = latest.next()
check('only the newest request is current', !latest.isLatest(first) && latest.isLatest(second))
const third = latest.next()
check('each guard is independent', !latest.isLatest(second) && latest.isLatest(third))
const fresh = createLatest()
check('a fresh guard starts at zero', fresh.isLatest(0) && fresh.next() === 1)

const serializer = createSerializer()
const order = []
await Promise.all([
	serializer.run(async () => { await sleep(20); order.push('slow') }),
	serializer.run(async () => { order.push('fast') })
])
check('serialized tasks never overlap', order.join(',') === 'slow,fast', order.join(','))
check('pending count drops after completion', serializer.pending() === 0)

summary()
