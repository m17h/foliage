import { useSyncExternalStore } from 'react'
import { Gallery } from './components/ui/Gallery'
import { Shell } from './shell'

function subscribeHash(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

export function App() {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash)

  // Dev-only component gallery: set `location.hash = '#gallery'`.
  if (hash === '#gallery') return <Gallery />

  return <Shell />
}
