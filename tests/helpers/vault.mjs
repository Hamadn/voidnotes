import { mkdir, rm, writeFile } from 'node:fs/promises'

/**
 * The fixed fixture vault used by every E2E suite: notebooks, a pinned note,
 * tags, a trashed note, a template and a note with searchable body text.
 * Recreated from scratch on each run so suites cannot contaminate each other.
 */
export async function makeVault(dir) {
	await rm(dir, { recursive: true, force: true })
	await mkdir(`${dir}/work/nested`, { recursive: true })
	await mkdir(`${dir}/.trash`, { recursive: true })
	await mkdir(`${dir}/.vault/templates`, { recursive: true })

	await writeFile(
		`${dir}/work/alpha.md`,
		`---
title: Alpha note
tags: [work, planning]
status: active
pinned: true
created: 2026-11-01
updated: 2026-11-20
---

Alpha summary for the list.

More body text.
`
	)
	await writeFile(
		`${dir}/work/beta.md`,
		`---
title: Beta note
tags: [work]
status: completed
created: 2026-11-02
updated: 2026-11-21
---

Beta summary for the list.
`
	)
	await writeFile(
		`${dir}/root.md`,
		`---
title: Root note
created: 2026-11-03
updated: 2026-11-19
---

Root summary.
`
	)
	await writeFile(
		`${dir}/work/nested/deep.md`,
		`---
title: Deep note
created: 2026-11-04
updated: 2026-11-18
---

Nested summary.
`
	)
	await writeFile(
		`${dir}/.trash/old.md`,
		`---
title: Old note
created: 2026-11-05
updated: 2026-11-10
---

Trashed note body.
`
	)
	await writeFile(
		`${dir}/.vault/templates/t.md`,
		`---
title: Meeting template
---

Template body.
`
	)
	await writeFile(
		`${dir}/work/search-target.md`,
		`---
title: Search target
tags: [research]
status: active
created: 2026-11-06
updated: 2026-11-17
---

A zebra appears in this body.

> # !Instructions
> Secret instruction text that agents follow.

Visible text follows.
`
	)
}
