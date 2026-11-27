import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './app/App'
import { debugCollectorUrl, installDebugLog } from './app/debugLog'
import { ErrorBoundary } from './app/ErrorBoundary'

// The on-device event log, only with `?debug` in the address (a developer tool, see debugLog.ts).
const debugUrl = debugCollectorUrl(window.location.search, window.location.hostname)
if (debugUrl) installDebugLog(debugUrl)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
