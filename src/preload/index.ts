import { contextBridge } from 'electron'

const api = {
	versions: {
		app: '0.1.0',
		electron: process.versions.electron,
		chrome: process.versions.chrome
	}
}

if (process.contextIsolated) {
	contextBridge.exposeInMainWorld('voidnotes', api)
} else {
	throw new Error('voidnotes requires contextIsolation')
}

export type VoidnotesAPI = typeof api
