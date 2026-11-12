import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './app/App'
import { ErrorBoundary } from './app/ErrorBoundary'

/**
 * The app font is bundled, but the browser fetches it only once text needs it, and text laid out in the fallback font changes width when it
 * arrives: the toolbar then wraps differently and everything below it moves. So the first paint waits (bounded) for the font.
 */
const fontReady = Promise.race([
  document.fonts?.load('1em "Geist Variable"', 'Light Studio') ?? Promise.resolve(),
  new Promise((resolve) => setTimeout(resolve, 1500)),
]).catch(() => {})

void fontReady.then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  ),
)
