import { lazy, Suspense, useEffect, useState } from 'react'
import { useStore } from './state/store'
import { rootCssVars, FONT_SANS, THEMES } from './theme/tokens'
import { Header } from './components/Header'
import { ShortcutsHelp } from './components/ShortcutsHelp'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'
import { Footer } from './components/Footer'
import { UpgradePrompt } from './components/UpgradePrompt'
import { TickerFinder } from './components/TickerFinder'
import { Toaster } from './components/Toaster'

const Dashboard = lazy(() => import('./views/Dashboard').then(({ Dashboard }) => ({ default: Dashboard })))
const Settings = lazy(() => import('./views/Settings').then(({ Settings }) => ({ default: Settings })))
const Alerts = lazy(() => import('./views/Alerts').then(({ Alerts }) => ({ default: Alerts })))
const Holdings = lazy(() => import('./views/Holdings').then(({ Holdings }) => ({ default: Holdings })))
const AtAGlance = lazy(() => import('./views/AtAGlance').then(({ AtAGlance }) => ({ default: AtAGlance })))
const Crypto = lazy(() => import('./views/Crypto').then(({ Crypto }) => ({ default: Crypto })))
const MarketViews = lazy(() => import('./views/MarketViews').then(({ MarketViews }) => ({ default: MarketViews })))
const ManageWatchlist = lazy(() => import('./views/ManageWatchlist').then(({ ManageWatchlist }) => ({ default: ManageWatchlist })))
const FearAndGreed = lazy(() => import('./views/FearAndGreed').then(({ FearAndGreed }) => ({ default: FearAndGreed })))
const AuthScreen = lazy(() => import('./components/AuthScreen').then(({ AuthScreen }) => ({ default: AuthScreen })))

// App root: mounts design tokens, the header chrome, and the active view body.
// The active view + selected ticker come from the URL via RouterBridge.
export default function App() {
  const loadWatchlists = useStore((s) => s.loadWatchlists)
  const loadSettings = useStore((s) => s.loadSettings)
  const loadBilling = useStore((s) => s.loadBilling)
  const loadMe = useStore((s) => s.loadMe)
  const pollQuotes = useStore((s) => s.pollQuotes)
  const trackedSymbols = useStore((s) => s.watchlist.filter(({ kind }) => kind !== 'crypto').map(({ symbol }) => symbol).join(','))
  const userId = useStore((s) => s.currentUser?.id)
  const authChecked = useStore((s) => s.authChecked)
  const view = useStore((s) => s.view)
  const openAuth = useStore((s) => s.openAuth)
  const authModal = useStore((s) => s.authModal)
  const finderIntent = useStore((s) => s.tickerFinder?.kind)
  const [resetToken] = useState(() => new URLSearchParams(window.location.search).get('reset_token') ?? '')

  const { helpOpen, setHelpOpen } = useKeyboardShortcuts()

  // One-time banner for email verification outcome
  const [verifyBanner, setVerifyBanner] = useState<'ok' | 'failed' | null>(null)

  useEffect(() => {
    // Load auth state first; only fetch personalized data when authenticated.
    void loadMe()

    // Handle URL query params on first mount (verify/reset). Ticker + view
    // deep-links are handled by RouterBridge via the path.
    const params = new URLSearchParams(window.location.search)

    // Returning from Stripe Checkout (/?checkout=success|cancel): refresh billing.
    const checkout = params.get('checkout')
    if (checkout === 'success') loadBilling()

    const verify = params.get('verify')
    if (verify === 'ok' || verify === 'failed') {
      setVerifyBanner(verify)
    }
    // reset_token is handled directly in AuthScreen
    if (params.get('reset_token')) {
      openAuth()
    }
    // Clean handled params from the URL without reload (keep the path + hash).
    if (verify === 'ok' || verify === 'failed' || checkout === 'success' || checkout === 'cancel') {
      window.history.replaceState(null, '', window.location.pathname + window.location.hash)
    }
  }, [loadMe, loadBilling, openAuth])

  useEffect(() => {
    if (userId) void loadSettings()
  }, [userId, loadSettings])

  useEffect(() => {
    if (!userId || useStore.getState().watchlists.length) return
    if (finderIntent || ['dashboard', 'overview', 'deep', 'holdings', 'alerts', 'crypto', 'managewatch'].includes(view)) {
      void loadWatchlists()
    }
  }, [userId, view, finderIntent, loadWatchlists])

  useEffect(() => {
    if (!userId || (view !== 'dashboard' && finderIntent !== 'compare')) return
    if (useStore.getState().billing) return
    if (finderIntent === 'compare') {
      void loadBilling()
      return
    }
    const timer = window.setTimeout(loadBilling, 1000)
    return () => window.clearTimeout(timer)
  }, [userId, view, finderIntent, loadBilling])

  // Poll quotes for the effective symbol list (the user's watchlist, or the
  // demo list when anonymous) so cards/movers/At-a-Glance always show LIVE
  // prices — not stale seed values. Re-runs when auth or watchlist changes.
  useEffect(() => {
    if (!authChecked || !['overview', 'deep', 'holdings', 'alerts', 'managewatch'].includes(view)) return
    const refresh = () => { if (!document.hidden) void pollQuotes() }
    refresh()
    const id = window.setInterval(refresh, 60_000)
    return () => clearInterval(id)
  }, [authChecked, trackedSymbols, userId, pollQuotes, view])

  // Ticker Tracker intentionally uses one dark visual system.
  useEffect(() => {
    document.documentElement.style.setProperty('--app-bg', THEMES.dark.bg)
  }, [])

  return (
    <div
      style={{
        ...rootCssVars(undefined, 'balanced', 'dark'),
        position: 'relative', height: '100vh', display: 'flex', flexDirection: 'column',
        overflow: 'hidden', fontFamily: FONT_SANS, color: 'var(--tx)', background: 'var(--bg)',
      }}
    >
      {(authModal || resetToken) && <Suspense><AuthScreen initialResetToken={resetToken} /></Suspense>}
      <UpgradePrompt />
      <TickerFinder />
      <Toaster />
      <ShortcutsHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
      {verifyBanner && (
        <div
          role={verifyBanner === 'ok' ? 'status' : 'alert'}
          style={{
            position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)',
            zIndex: 999, padding: '10px 20px', borderRadius: 10,
            background: 'var(--card)',
            border: '1px solid var(--line2)',
            color: verifyBanner === 'ok' ? 'var(--tx)' : 'var(--danger)',
            fontFamily: FONT_SANS, fontSize: '13.5px', fontWeight: 600,
            display: 'flex', alignItems: 'center', gap: 10,
            boxShadow: '0 8px 24px rgba(0,0,0,.5)',
          }}
        >
          <span aria-hidden="true">{verifyBanner === 'ok' ? '✓' : '!'}</span>
          {verifyBanner === 'ok' ? 'Email verified. You can now log in.' : 'Verification link invalid or expired.'}
          <button
            onClick={() => setVerifyBanner(null)}
            aria-label="Dismiss verification message"
            style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', fontWeight: 700, fontSize: '15px', lineHeight: 1, padding: 0 }}
          >
            ×
          </button>
        </div>
      )}
      <Header />
      <Suspense fallback={<div className="route-loading" role="status">Loading page…</div>}>
        {view === 'dashboard' && <Dashboard />}
        {view === 'settings' && <Settings />}
        {view === 'alerts' && <Alerts />}
        {view === 'holdings' && <Holdings />}
        {view === 'overview' && <AtAGlance initialSub="overview" />}
        {view === 'deep' && <AtAGlance initialSub="deep" />}
        {view === 'crypto' && <Crypto />}
        {view === 'feargreed' && <FearAndGreed />}
        {view === 'market' && <MarketViews sub="market" />}
        {view === 'map' && <MarketViews sub="map" />}
        {view === 'sectors' && <MarketViews sub="sectors" />}
        {view === 'managewatch' && <ManageWatchlist />}
      </Suspense>
      <Footer />
    </div>
  )
}
