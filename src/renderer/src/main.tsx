import React from 'react'
import ReactDOM from 'react-dom/client'
// Clanflare brand fonts (§5): Geist for UI, JetBrains Mono for data. Bundled so
// the identity is authentic offline, not a system fallback.
import '@fontsource/geist-sans/400.css'
import '@fontsource/geist-sans/500.css'
import '@fontsource/geist-sans/600.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import App from './App'
import './devFallback'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
