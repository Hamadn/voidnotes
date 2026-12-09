import { Component, type ErrorInfo, type ReactNode } from 'react'
import * as Sentry from '@sentry/electron/renderer'

interface Props {
	children: ReactNode
}

interface State {
	error: Error | null
	reportId: string | null
}

/** Keep a broken render from leaving an empty window with no way back. */
export class ErrorBoundary extends Component<Props, State> {
	state: State = { error: null, reportId: null }

	static getDerivedStateFromError(error: Error): State {
		return { error, reportId: null }
	}

	componentDidCatch(error: Error, info: ErrorInfo): void {
		const reportId = `render-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
		this.setState({ reportId })
		console.error(`[voidnotes] render error ${reportId}`, error, info.componentStack)
		// No-op unless the user opted in and main enabled reporting.
		Sentry.captureException(error, { tags: { reportId } })
	}

	render(): ReactNode {
		const { error, reportId } = this.state
		if (!error) return this.props.children
		return (
			<div className="fatal-error" role="alert">
				<h1>The app hit an error</h1>
				<p>Save any work you can from the vault folder, then reload the window.</p>
				{reportId && <p>Report ID: <code>{reportId}</code> — include it (and the log file from Preferences → Advanced) when asking for help.</p>}
				<pre>{error.message}</pre>
				<button type="button" onClick={() => window.location.reload()}>Reload window</button>
			</div>
		)
	}
}
