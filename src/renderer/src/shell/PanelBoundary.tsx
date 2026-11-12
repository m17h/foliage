/**
 * Error boundary for one dock region. A crashing panel shows a compact error
 * state with "Reload panel" instead of blanking the whole editor.
 */
import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { CircleAlert, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui'

interface PanelBoundaryProps {
  /** Shown in the error state, e.g. "Inspector". */
  name: string
  children: ReactNode
}

interface PanelBoundaryState {
  error: Error | null
  /** Changing the key remounts the children on reload. */
  generation: number
}

export class PanelBoundary extends Component<PanelBoundaryProps, PanelBoundaryState> {
  override state: PanelBoundaryState = { error: null, generation: 0 }

  static getDerivedStateFromError(error: unknown): Partial<PanelBoundaryState> {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.name}] panel crashed`, error, info.componentStack)
  }

  private reload = () => {
    this.setState((state) => ({ error: null, generation: state.generation + 1 }))
  }

  override render() {
    const { error, generation } = this.state
    if (!error) return <PanelContents key={generation}>{this.props.children}</PanelContents>
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center gap-3 overflow-hidden bg-panel px-6 py-6 text-center" role="alert">
        <div className="flex size-8 items-center justify-center rounded-lg border border-line bg-raised text-danger">
          <CircleAlert size={16} strokeWidth={1.75} aria-hidden />
        </div>
        <div className="flex max-w-72 flex-col gap-1">
          <p className="text-sm font-medium text-fg">{this.props.name} stopped working</p>
          <p className="line-clamp-3 font-mono text-xs break-words text-fg-subtle selectable">{error.message || 'Unknown error'}</p>
        </div>
        <Button size="sm" icon={RotateCcw} onClick={this.reload}>
          Reload panel
        </Button>
      </div>
    )
  }
}

function PanelContents({ children }: { children: ReactNode }) {
  return <>{children}</>
}
