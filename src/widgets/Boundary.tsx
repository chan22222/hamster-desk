import { Component, type ReactNode } from 'react'

/**
 * Keeps an error in one part of the window inside it. Without one, React takes the whole tree down
 * — and with it every terminal, whose shell ends when its pane goes (src/Terminal.tsx).
 */
export class Boundary extends Component<{ fallback: (error: Error, retry: () => void) => ReactNode; children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  render(): ReactNode {
    const { error } = this.state
    return error ? this.props.fallback(error, () => this.setState({ error: null })) : this.props.children
  }
}
