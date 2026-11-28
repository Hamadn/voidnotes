import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './ErrorBoundary'
import { defaultDark, rootTokenCss } from './theme'
import './App.css'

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
