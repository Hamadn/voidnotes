// Sequence guard used by async renderer state updates.
import { loadModule } from '../helpers/bundle.mjs'
import { check, summary } from '../helpers/check.mjs'

const { createLatest } = await loadModule('latest', 'src/shared/latest.ts')

const latest = createLatest()
const first = latest.next()
const second = latest.next()
check('only the newest request is current', !latest.isLatest(first) && latest.isLatest(second))
const third = latest.next()
check('each guard is independent', !latest.isLatest(second) && latest.isLatest(third))
const fresh = createLatest()
check('a fresh guard starts at zero', fresh.isLatest(0) && fresh.next() === 1)

summary()
