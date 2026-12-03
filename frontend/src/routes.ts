// Single source of truth mapping the store's view values to URL paths.
// Kept free of store imports so the store can import it without a cycle.
// (The view strings here must match the store's `View` union.)

const HOME_PATH = '/dashboard'
export const DEFAULT_TICKER = 'NVDA'

export const VIEW_TO_PATH: Record<string, string> = {
  overview: '/at-a-glance',
  deep: '/deep-dive',
  market: HOME_PATH,
  map: '/map',
  sectors: '/sectors',
  crypto: '/crypto',
  feargreed: '/crypto/fear-and-greed',
  screener: '/screener',
  strategy: '/strategy',
  holdings: '/holdings',
  alerts: '/alerts',
  settings: '/settings',
  managewatch: '/watchlist',
}

// Keep older market links working alongside the canonical Home path.
export const PATH_TO_VIEW: Record<string, string> = {
  ...Object.fromEntries(Object.entries(VIEW_TO_PATH).map(([view, path]) => [path, view])),
  '/market': 'market',
}

// Views that should NOT be indexed (auth-only / personal).
export const NOINDEX_VIEWS = ['holdings', 'alerts', 'settings', 'managewatch']

export function pathForView(view: string, ticker = DEFAULT_TICKER): string {
  if (view === 'dashboard') return `/ticker/${encodeURIComponent(ticker)}`
  return VIEW_TO_PATH[view] ?? HOME_PATH
}

// Resolve a pathname to a view string, or null if not a known view path.
export function viewForPath(pathname: string): string | null {
  return PATH_TO_VIEW[pathname] ?? null
}

export function initialViewForLocation(pathname: string): string {
  if (tickerForPath(pathname)) return 'dashboard'
  return viewForPath(pathname) ?? 'market'
}

const SYM_RE = /^[A-Z0-9.-]{1,12}$/

// Parse '/ticker/NVDA' → 'NVDA' (uppercased, validated), else null.
export function tickerForPath(pathname: string): string | null {
  const m = pathname.match(/^\/ticker\/([^/]+)\/?$/)
  if (!m) return null
  try {
    const sym = decodeURIComponent(m[1]).toUpperCase()
    return SYM_RE.test(sym) ? sym : null
  } catch {
    return null
  }
}

export function isValidSymbol(sym: string): boolean {
  return SYM_RE.test(sym.toUpperCase())
}
