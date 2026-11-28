/** Poll a probe until it succeeds or the deadline passes. */
export async function poll(probe, timeout = 5000, interval = 100) {
	const deadline = Date.now() + timeout
	while (Date.now() < deadline) {
		if (await probe()) return true
		await new Promise((resolve) => setTimeout(resolve, interval))
	}
	return false
}
