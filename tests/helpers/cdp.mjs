import { setTimeout as sleep } from 'node:timers/promises'

/** Connect to the renderer's DevTools endpoint and expose the small helpers the suites use. */
export async function connect(port, match = (page) => page.type === 'page' && page.url.includes('index.html')) {
	let page = null
	for (let i = 0; i < 80 && !page; i++) {
		try {
			const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
			page = list.find(match)
		} catch {
			// Electron is still starting
		}
		if (!page) await sleep(250)
	}
	if (!page) throw new Error(`no renderer page on port ${port}`)

	const ws = new WebSocket(page.webSocketDebuggerUrl)
	await new Promise((resolve, reject) => {
		ws.onopen = resolve
		ws.onerror = reject
	})

	let id = 0
	const pending = new Map()
	const dialogs = []
	let dialogPrompt = 'Template note'

	ws.onmessage = (event) => {
		const msg = JSON.parse(event.data)
		if (msg.method === 'Page.javascriptDialogOpening') {
			dialogs.push(msg.params)
			void send('Page.handleJavaScriptDialog', { accept: true, promptText: dialogPrompt }).catch(() => {})
			return
		}
		const waiter = pending.get(msg.id)
		if (waiter) {
			pending.delete(msg.id)
			if (msg.error) waiter.reject(new Error(JSON.stringify(msg.error)))
			else waiter.resolve(msg.result)
		}
	}

	function send(method, params = {}) {
		return new Promise((resolve, reject) => {
			const msgId = ++id
			pending.set(msgId, { resolve, reject })
			ws.send(JSON.stringify({ id: msgId, method, params }))
		})
	}

	async function js(expression) {
		const result = await send('Runtime.evaluate', {
			expression,
			returnByValue: true,
			awaitPromise: true
		})
		if (result.exceptionDetails) {
			throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
		}
		return result.result.value
	}

	const press = (key, mods = {}, selector = 'document') =>
		js(
			`${selector === 'document' ? 'document' : `document.querySelector('${selector}')`}` +
				`.dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',` +
				`ctrlKey:${!!mods.ctrl},altKey:${!!mods.alt},shiftKey:${!!mods.shift},metaKey:${!!mods.meta},` +
				`bubbles:true,cancelable:true}))`
		)

	const type = async (value, selector = '.palette input') => {
		await js(
			`(() => { const i=document.querySelector('${selector}'); ` +
				`const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; ` +
				`s.call(i,${JSON.stringify(value)}); i.dispatchEvent(new Event('input',{bubbles:true})); })()`
		)
		await sleep(120)
	}

	const setSelect = async (value, selector) => {
		await js(
			`(() => { const s=document.querySelector('${selector}'); ` +
				`const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; ` +
				`set.call(s,${JSON.stringify(value)}); s.dispatchEvent(new Event('change',{bubbles:true})); })()`
		)
		await sleep(120)
	}

	/** Click the first matching element whose text is exactly `text`. */
	const click = (text, selector) =>
		js(`[...document.querySelectorAll('${selector}')].find(e=>e.textContent===${JSON.stringify(text)})?.click()`)

	/** Click the first matching element whose text contains `text`. */
	const clickText = (selector, text) =>
		js(`[...document.querySelectorAll('${selector}')].find(e=>e.textContent.includes(${JSON.stringify(text)}))?.click()`)

	const clickSel = (selector) => js(`document.querySelector('${selector}')?.click()`)

	async function waitFor(expression, timeout = 5000) {
		const deadline = Date.now() + timeout
		while (Date.now() < deadline) {
			if (await js(expression)) return true
			await sleep(100)
		}
		return false
	}

	await send('Page.enable')

	return {
		send,
		js,
		press,
		type,
		setSelect,
		click,
		clickText,
		clickSel,
		waitFor,
		dialogs,
		setDialogPrompt(text) {
			dialogPrompt = text
		},
		close() {
			ws.close()
		}
	}
}
