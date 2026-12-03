import { useEffect, useState } from 'react'
import { useStore } from './state/store'
import { rootCssVars, FONT_SANS, THEMES } from './theme/tokens'
import { Header } from './components/Header'
import { AuthScreen } from './components/AuthScreen'
import { ShortcutsHelp } from './components/ShortcutsHelp'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'
import { Dashboard } from './views/Dashboard'
import { Settings } from './views/Settings'
import { Alerts } from './views/Alerts'
import { Holdings } from './views/Holdings'
import { AtAGlance } from './views/AtAGlance'
import { Crypto } from './views/Crypto'
import { MarketViews } from './views/MarketViews'
import { ManageWatchlist } from './views/ManageWatchlist'
import { FearAndGreed } from './views/FearAndGreed'
import { Footer } from './components/Footer'
import { UpgradePrompt } from './components/UpgradePrompt'
import { TickerFinder } from './components/TickerFinder'
import { Toaster } from './components/Toaster'

// App root: mounts design tokens, the header chrome, and the active view body.
// The active view + selected ticker come from the URL via RouterBridge.
export default function App() {
  const loadWatchlists = useStore((s) => s.loadWatchlists)
  const loadSettings = useStore((s) => s.loadSettings)
  const loadHoldings = useStore((s) => s.loadHoldings)
  const loadBilling = useStore((s) => s.loadBilling)
  const loadMe = useStore((s) => s.loadMe)
  const pollQuotes = useStore((s) => s.pollQuotes)
  const watchlist = useStore((s) => s.watchlist)
  const currentUser = useStore((s) => s.currentUser)
  const view = useStore((s) => s.view)
  const openAuth = useStore((s) => s.openAuth)

  const { helpOpen, setHelpOpen } = useKeyboardShortcuts()

  // One-time banner for email verification outcome
  const [verifyBanner, setVerifyBanner] = useState<'ok' | 'failed' | null>(null)

  useEffect(() => {
    // Load auth state first; only fetch personalized data when authenticated.
    loadMe().then(() => {
      if (useStore.getState().currentUser) {
        loadWatchlists()
        loadSettings()
        loadHoldings()
        loadBilling()
      }
    })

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
  }, [loadMe, loadWatchlists, loadSettings, loadHoldings, loadBilling, openAuth])

  // Poll quotes for the effective symbol list (the user's watchlist, or the
  // demo list when anonymous) so cards/movers/At-a-Glance always show LIVE
  // prices — not stale seed values. Re-runs when auth or watchlist changes.
  useEffect(() => {
    if (!['dashboard', 'overview', 'deep', 'holdings', 'alerts', 'map', 'managewatch'].includes(view)) return
    pollQuotes()
    const id = setInterval(pollQuotes, 60000)
    return () => clearInterval(id)
  }, [watchlist.length, currentUser, pollQuotes, view])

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
      <AuthScreen />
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
      <Footer />
    </div>
  )
}
