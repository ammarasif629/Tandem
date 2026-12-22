import { createRoot } from 'react-dom/client'
import '@fontsource-variable/hanken-grotesk/index.css'
import '@fontsource-variable/jetbrains-mono/index.css'
import './styles.css'
import { Component, type ReactNode } from 'react'
import { App } from './App.tsx'

/** A fault in the page shows an explanation and a way back, never a blank window. */
class Guard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() { return this.state.error ? <div className="boot" role="alert"><p>Something in this window went wrong. Your conversations are saved.</p><p className="fine">{this.state.error.message}</p><button className="btn primary" onClick={() => location.reload()}>Reload</button></div> : this.props.children }
}

createRoot(document.getElementById('root')!).render(<Guard><App /></Guard>)
