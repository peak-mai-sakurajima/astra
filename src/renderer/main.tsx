import React from 'react'
import ReactDOM from 'react-dom/client'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import './styles/globals.css'
import './styles/glide.css'
import './vendor/braccato/braccato.css'
import './styles/lyrics-surface-animation.css'
import GlideCursorRuntime from './components/cursor/GlideCursorRuntime'

const windowMode = new URLSearchParams(window.location.search).get('window')
document.documentElement.dataset.windowMode = windowMode ?? 'main'
document.body.dataset.windowMode = windowMode ?? 'main'

const enableGlideCursor = windowMode !== 'notch' && windowMode !== 'jamewi'

const RootComponent = windowMode === 'mini'
  ? React.lazy(() => import('./components/mini/MiniPlayerApp'))
  : windowMode === 'notch'
    ? React.lazy(() => import('./components/notch/NotchApp'))
  : windowMode === 'jamewi'
    ? React.lazy(() => import('./components/jamewi/JamewiIslandApp'))
  : windowMode === 'lyrics-popout'
    ? React.lazy(() => import('./components/popout/LyricsPopoutApp'))
  : windowMode === 'scope-popout'
    ? React.lazy(() => import('./components/popout/ScopePopoutApp'))
    : React.lazy(() => import('./App'))

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <React.Suspense fallback={null}><RootComponent /></React.Suspense>
    {enableGlideCursor && <GlideCursorRuntime />}
  </React.StrictMode>
)
