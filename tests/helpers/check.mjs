/** Tiny shared assertion/reporting helper — keeps the harness style consistent. */
let passed = 0
let failed = 0

export function section(name) {
	console.log(`\n${name}:`)
}

export function check(name, condition, detail = '') {
	if (condition) {
		passed++
		console.log(`  ok  ${name}`)
	} else {
		failed++
		console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`)
	}
}

export function counts() {
	return { passed, failed }
}

/** A suite that cannot run in this environment reports SKIP and exits 0. */
export function skip(reason) {
	console.log(`SKIP: ${reason}`)
	process.exit(0)
}

export function summary() {
	console.log(failed ? `\n${failed} FAILED, ${passed} passed` : `\nALL PASS (${passed} checks)`)
	if (failed) process.exitCode = 1
}
