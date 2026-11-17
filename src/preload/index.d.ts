import type { VoidnotesAPI } from '../preload/index'

declare global {
	interface Window {
		voidnotes: VoidnotesAPI
	}
}

export {}
