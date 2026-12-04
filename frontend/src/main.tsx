import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route, useParams } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import { RouterBridge } from './RouterBridge'
const SharedWatchlist = lazy(() => import('./views/SharedWatchlist').then(({ SharedWatchlist }) => ({ default: SharedWatchlist })))

// Register the service worker for Web Push support.
// Best-effort: if registration fails (insecure context, private browsing), the
// rest of the app is unaffected.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    /* non-fatal — push will be unavailable but the app still works */
  })
}

// Public read-only shared watchlist, /s/:token — bypasses the app shell.
function SharedRoute() {
  const { token } = useParams()
  return <Suspense fallback={<div className="route-loading" role="status">Loading shared watchlist…</div>}>
    <SharedWatchlist token={token ?? ''} />
  </Suspense>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      {/* Bridge keeps URL <-> store in sync for the main app routes. */}
      <RouterBridge />
      <Routes>
        <Route path="/s/:token" element={<SharedRoute />} />
        {/* Everything else renders the app shell; the bridge derives the view
            from the path, so a single element serves all app routes. */}
        <Route path="*" element={<App />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
