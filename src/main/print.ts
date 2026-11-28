import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BrowserWindow } from 'electron'
import { releaseTempHtml, tempHtml } from './export'

/** Render self-contained HTML to PDF in an offscreen, unprivileged window. */
export async function printPdf(html: string, target: string): Promise<void> {
	const source = await tempHtml(html)
	const document = new BrowserWindow({
		show: false,
		webPreferences: {
			offscreen: true,
			nodeIntegration: false,
			contextIsolation: true,
			sandbox: true,
			webSecurity: true,
			allowRunningInsecureContent: false,
			webviewTag: false
		}
	})
	try {
		const printUrl = pathToFileURL(source).href
		document.webContents.on('will-navigate', (event, url) => {
			if (url !== printUrl) event.preventDefault()
		})
		document.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
		await document.loadFile(source)
		const pdf = await document.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
		await mkdir(dirname(target), { recursive: true })
		await writeFile(target, pdf)
	} finally {
		document.destroy()
		await releaseTempHtml(source).catch(() => {})
	}
}
