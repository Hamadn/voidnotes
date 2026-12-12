import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './ErrorBoundary'
import { defaultDark, rootTokenCss } from './theme'
import './App.css'
import * as Sentry from '@sentry/electron/renderer'
import { scrubEventPaths } from '../../shared/scrub'

// Renderer events are forwarded through main, which owns the DSN and the
// opt-in. No Session Replay/feedback widget: this app displays private notes.
if (window.voidnotes.sentryEnabled) {
	Sentry.init({
		integrations: [Sentry.browserTracingIntegration()],
		tracesSampleRate: window.voidnotes.sentryTracesSampleRate,
		beforeSend(event) {
			delete event.request
			delete event.user
			scrubEventPaths(event)
			return event
		}
	})
}

// First-paint tokens come from the same palette the runtime applies.
const tokenStyle = document.createElement('style')
tokenStyle.textContent = rootTokenCss(defaultDark)
document.head.appendChild(tokenStyle)

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
	<React.StrictMode>
		<ErrorBoundary>
			<App />
		</ErrorBoundary>
	</React.StrictMode>
)
