import { Viewport } from '../engine/Viewport'
import { AppShell } from '../ui/AppShell'
import { StorageSelfTest } from './StorageSelfTest'

export function App() {
  if (new URLSearchParams(window.location.search).has('storage-test')) return <StorageSelfTest />
  return <AppShell viewport={<Viewport />} />
}
