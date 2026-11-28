import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '../ui/components/ui/button'
import { hideBootLoader } from './bootLoader'

type Props = { children: ReactNode; /** Injected for tests. */ reload?: () => void }

/** The root boundary: a render exception shows a message and Reload instead of a blank page. */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(error, info.componentStack)
    // A crash during start-up must not stay hidden behind the loader.
    hideBootLoader()
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    const reload = this.props.reload ?? (() => window.location.reload())
    return (
      <div role="alert" className="flex h-dvh flex-col items-center justify-center gap-4 p-4">
        <p className="text-base">Something went wrong.</p>
        <Button onClick={reload}>Reload</Button>
      </div>
    )
  }
}
