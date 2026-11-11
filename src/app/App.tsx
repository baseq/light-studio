import { Viewport } from '../engine/Viewport'
import { StorageSelfTest } from './StorageSelfTest'

export function App() {
  if (new URLSearchParams(window.location.search).has('storage-test')) return <StorageSelfTest />
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100dvh' }}>
      <header>
        <h1>Light Studio</h1>
      </header>
      <main style={{ flex: 1, minHeight: 0 }}>
        <Viewport />
      </main>
    </div>
  )
}
