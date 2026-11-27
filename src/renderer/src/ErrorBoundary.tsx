import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
	children: ReactNode
}

interface State {
	error: Error | null
}

/** Keep a broken render from leaving an empty window with no way back. */
export class ErrorBoundary extends Component<Props, State> {
	state: State = { error: null }

	static getDerivedStateFromError(error: Error): State {
		return { error }
	}

	componentDidCatch(error: Error, info: ErrorInfo): void {
		console.error('[voidnotes] render error', error, info.componentStack)
	}

	render(): ReactNode {
		const { error } = this.state
		if (!error) return this.props.children
		return (
			<div className="fatal-error" role="alert">
				<h1>The app hit an error</h1>
				<p>Save any work you can from the vault folder, then reload the window.</p>
				<pre>{error.message}</pre>
				<button type="button" onClick={() => window.location.reload()}>Reload window</button>
			</div>
		)
	}
}
