import { StorageSelfTest } from './StorageSelfTest'

export function App() {
  if (new URLSearchParams(window.location.search).has('storage-test')) return <StorageSelfTest />
  return (
    <header>
      <h1>Light Studio</h1>
    </header>
  )
}
