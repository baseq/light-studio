import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './app/App'
import { debugCollectorUrl, installDebugLog } from './app/debugLog'
import { ErrorBoundary } from './app/ErrorBoundary'
import { connectAppearance } from './store/appearanceStore'

// The on-device event log, only with `?debug` in the address (a developer tool, see debugLog.ts).
const debugUrl = debugCollectorUrl(window.location.search, window.location.hostname)
if (debugUrl) installDebugLog(debugUrl)

// The appearance (dark-appearance design): before the first render, so a dark device never sees a light frame.
connectAppearance()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
