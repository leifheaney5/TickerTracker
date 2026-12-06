// Zustand store — replaces the prototype's Component class state. Holds UI
// state (view/selection/chart controls) plus fetched market data, and exposes
// actions that call the API with graceful fallback to seeded values.

import { create } from 'zustand'
import { api, ApiError, type Result } from '../api/client'
import type {
  Quote, Bar, Fundamentals, NewsItem, Ratings, WatchlistItem, Settings, Holding,
  CryptoResponse, Fng, Timeframe, AuthUser, WatchlistWithItems, WatchlistItemFull,
  BillingState, EarningsRow, Pulse, PulsePoint, QuotesResponse, SignalAlerts,
} from '../api/types'
import { UNIVERSE, DEFAULT_WATCH } from '../data/universe'
import { reorderLists, moveItem, reorderWithinList, flattenActive } from './watchlistReducers'
import { DEFAULT_TICKER, initialViewForLocation, pathForView, tickerForPath } from '../routes'
import { detectAlertCrossings } from '../lib/alertDetect'
import { useToastStore } from './toastStore'
import { money } from '../lib/format'

function errStatus(e: unknown): number | null {
  const m = String((e as Error)?.message || '').match(/→\s*(\d+)/)
  return m ? Number(m[1]) : null
}

// ── URL routing bridge ───────────────────────────────────────────────────────
// The RouterBridge (rendered inside <BrowserRouter>) registers a navigate fn
// here so setView/setSelected can drive the URL. When it's unset (e.g. in unit
// tests, or before mount) the store falls back to plain state updates.
type Nav = (path: string, opts?: { replace?: boolean }) => void
let _navigate: Nav | null = null
let _syncingFromUrl = false  // guard: don't navigate while applying a URL change

export function registerNavigate(fn: Nav | null) { _navigate = fn }
export function applyFromUrl(fn: () => void) {
  _syncingFromUrl = true
  try { fn() } finally { _syncingFromUrl = false }
}

export type View =
  | 'dashboard' | 'overview' | 'deep' | 'market' | 'map' | 'sectors'
  | 'crypto' | 'feargreed' | 'screener' | 'strategy' | 'holdings' | 'alerts' | 'settings'
  | 'managewatch'

export type ChartType = 'candles' | 'line' | 'area'
export type SortBy = 'manual' | 'gainers' | 'losers' | 'price' | 'az' | 'closest-buy' | 'closest-sell'
export type FinderIntent = { kind: 'browse' | 'track' | 'compare' } | { kind: 'list'; listId: number }

// Module-level guard so the first-run watchlist seed runs at most once even if
// loadWatchlist is invoked twice (React StrictMode double-invokes effects).
let seedInFlight = false

// Tracks which alert-symbol keys were in "hit" state on the previous poll
// cycle, so we only fire a toast on the first transition (not every poll).
let _alertHitSet = new Set<string>()

// Symbols whose brand logo we've already requested this session (success or a
// confirmed "no logo"), so repeated polls don't re-hit /api/logos for them.
const logosAttempted = new Set<string>()
const pendingRequests = new Map<string, Promise<unknown>>()
const MARKET_READ_TIMEOUT_MS = 8_000
const TICKER_QUOTE_TTL_MS = 30_000
const MARKET_BATCH_SIZE = 6
let nextQuoteRequest = 0

function coalesce<T>(key: string, task: () => Promise<T>): Promise<T> {
  const existing = pendingRequests.get(key) as Promise<T> | undefined
  if (existing) return existing
  const pending = task().finally(() => pendingRequests.delete(key))
  pendingRequests.set(key, pending)
  return pending
}

async function coalesceRows(
  symbols: string[],
  keyFor: (symbol: string) => string,
  fetchRows: (symbols: string[]) => Promise<void>,
) {
  const waiting: Promise<unknown>[] = []
  const missing = symbols.filter((symbol) => {
    const pending = pendingRequests.get(keyFor(symbol))
    if (pending) waiting.push(pending)
    return !pending
  })
  if (missing.length) {
    const pending = fetchRows(missing).finally(() => {
      for (const symbol of missing) pendingRequests.delete(keyFor(symbol))
    })
    for (const symbol of missing) pendingRequests.set(keyFor(symbol), pending)
    waiting.push(pending)
  }
  await Promise.all(waiting)
}

type ReadStatus = 'loading' | 'ready' | 'unavailable'
type MarketRead = { status: ReadStatus; fetchedAt?: string; checkedAt?: number; stale?: boolean }

interface StoreState {
  // ── UI state (mirrors prototype state) ──
  view: View
  selected: string
  timeframe: Timeframe
  chartType: ChartType
  group: string
  compare: string[]
  sortBy: SortBy
  hover: number | null
  searchOpen: boolean
  search: string
  tickerFinder: FinderIntent | null

  // ── data caches keyed by symbol ──
  quotes: Record<string, Quote>
  quoteMeta: Record<string, MarketRead & { request?: number }>
  marketStatus: string
  history: Record<string, Bar[]> // key `${sym}:${tf}`
  historyMeta: Record<string, MarketRead>
  fundamentals: Record<string, Fundamentals>
  fundamentalsStatus: Record<string, ReadStatus>
  logos: Record<string, string> // symbol → Finnhub brand-logo URL
  news: Record<string, NewsItem[]> // key sym or 'MARKET'
  newsLoaded: Record<string, boolean> // keys whose news fetch has completed
  newsStale: Record<string, boolean> // provider refresh failed and cached news was served
  ratings: Record<string, Ratings>
  pulse: Record<string, Pulse>
  pulseHistory: Record<string, PulsePoint[]>
  signalAlerts: Record<string, SignalAlerts>
  earnings: Record<string, EarningsRow | null>
  watchlist: WatchlistItem[]
  watchlists: WatchlistWithItems[]
  lastLimitError: 'free_limit' | 'premium_required' | null
  settings: Settings | null
  holdings: Holding[]
  billing: BillingState | null
  upgradePrompt: { feature: string; message: string } | null
  crypto: CryptoResponse | null
  cryptoLimit: 25 | 50 | 100
  fng: Fng | null
  fngFetchedAt: string
  flash: Record<string, 'up' | 'down' | null>
  quotesFetchedAt: string

  // ── actions ──
  setView: (v: View) => void
  setSelected: (s: string) => void
  setTimeframe: (tf: Timeframe) => void
  setChartType: (c: ChartType) => void
  setGroup: (g: string) => void
  setSortBy: (s: SortBy) => void
  setHover: (i: number | null) => void
  setSearchOpen: (b: boolean) => void
  setSearch: (q: string) => void
  openTickerFinder: (intent?: FinderIntent) => void
  closeTickerFinder: () => void
  toggleCompare: (sym: string) => void

  loadWatchlist: () => Promise<void>
  loadWatchlists: () => Promise<void>
  createList: (name: string) => Promise<boolean>
  renameList: (id: number, name: string) => Promise<void>
  deleteList: (id: number) => Promise<void>
  reorderListCards: (activeId: number, overId: number) => Promise<void>
  moveTicker: (sym: string, fromId: number, toId: number, toIndex: number) => Promise<void>
  reorderTicker: (listId: number, fromIndex: number, toIndex: number) => Promise<void>
  addToList: (listId: number, sym: string) => Promise<boolean>
  removeFromList: (listId: number, sym: string) => Promise<void>
  updateListWatch: (listId: number, sym: string, fields: Partial<WatchlistItemFull>) => Promise<void>
  clearLimitError: () => void
  loadSettings: () => Promise<boolean>
  updateSettings: (fields: Partial<Settings>) => Promise<void>
  loadHoldings: () => Promise<void>
  loadBilling: () => Promise<void>
  openUpgrade: (feature?: string, message?: string) => void
  closeUpgrade: () => void
  loadCrypto: () => Promise<void>
  setCryptoLimit: (n: 25 | 50 | 100) => Promise<void>
  cryptoWatchIds: () => string[]
  addCryptoWatch: (coin: { id: string; symbol: string; name: string }) => Promise<void>
  removeCryptoWatch: (id: string) => Promise<void>
  loadFng: () => Promise<void>
  pollQuotes: (excludeSymbol?: string) => Promise<void>
  loadTickerQuote: (sym: string, force?: boolean) => Promise<void>
  loadHistory: (sym: string, tf: Timeframe, force?: boolean) => Promise<void>
  loadHistoryBatch: (symbols: string[], tf: Timeframe, force?: boolean) => Promise<void>
  loadFundamentals: (sym: string) => Promise<void>
  loadFundamentalsBatch: (symbols: string[], force?: boolean) => Promise<void>
  loadLogos: (syms: string[]) => Promise<void>
  loadNews: (sym?: string) => Promise<void>
  loadRatings: (sym: string) => Promise<void>
  loadPulse: (sym: string) => Promise<void>
  loadPulseHistory: (sym: string) => Promise<void>
  loadSignalAlerts: (sym: string) => Promise<void>
  loadEarnings: (sym: string) => Promise<void>
  addWatch: (sym: string, targets?: { buy_target?: number; sell_target?: number }) => Promise<boolean>
  removeWatch: (sym: string) => Promise<void>
  updateWatch: (sym: string, fields: Partial<WatchlistItem>) => Promise<boolean>

  // ── auth modal ──
  authModal: boolean
  authIntent: 'login' | 'signup'
  openAuth: (intent?: 'login' | 'signup') => void
  closeAuth: () => void

  // ── auth ──
  currentUser: AuthUser | null
  authChecked: boolean
  loadMe: () => Promise<void>
  login: (email: string, password: string) => Promise<{
    ok: boolean
    error?: string
    /** When true, the user has 2FA enabled. Use `token` + a TOTP code to complete login. */
    twoFactor?: boolean
    token?: string
  }>
  signup: (email: string, password: string, name?: string) => Promise<{ ok: boolean; error?: string }>
  logout: () => Promise<void>
  forgot: (email: string) => Promise<{ ok: boolean; error?: string }>
  reset: (token: string, password: string) => Promise<{ ok: boolean; error?: string }>

  // ── selectors ──
  price: (sym: string) => number
  chg: (sym: string) => number
  // True once a LIVE quote has loaded for the symbol. Display sites gate on
  // this to show a skeleton instead of a fabricated number; price()/chg()
  // return 0 when false, which is safe for math but must never be shown.
  hasQuote: (sym: string) => boolean
  watchSymbols: () => string[]
}

function usableQuote(quote: Quote | undefined, source: string): quote is Quote {
  return Boolean(quote && !['mock', 'unavailable'].includes(quote.quote_source ?? source) &&
    Number.isFinite(quote.price) && quote.price > 0 && Number.isFinite(quote.change_pct))
}

function applyQuoteResult({ data, source, stale, fetchedAt }: Result<QuotesResponse>, request: number) {
  const updated: string[] = []
  useStore.setState((state) => {
    const quotes = { ...state.quotes }
    const quoteMeta = { ...state.quoteMeta }
    const flash = { ...state.flash }
    for (const [symbol, quote] of Object.entries(data.quotes)) {
      if (!usableQuote(quote, source)) continue
      const previous = quotes[symbol]
      const previousRequest = quoteMeta[symbol]?.request ?? 0
      const quoteStale = quote.quote_stale ?? stale
      const asOf = quote.quote_fetched_at || quote.fetchedAt || fetchedAt
      if (previousRequest > request || Date.parse(previous?.fetchedAt ?? '') > Date.parse(asOf)) continue
      if (previous && !previous.quote_stale && quoteStale) {
        quoteMeta[symbol] = { ...quoteMeta[symbol], status: 'ready', stale: true }
        continue
      }
      flash[symbol] = !previous || quote.price === previous.price ? null : quote.price > previous.price ? 'up' : 'down'
      if (flash[symbol]) updated.push(symbol)
      quotes[symbol] = { ...quote, fetchedAt: asOf, quote_stale: quoteStale }
      quoteMeta[symbol] = { status: 'ready', request, stale: quoteStale, fetchedAt: asOf, checkedAt: Date.now() }
    }
    const newSession = !state.quotesFetchedAt || Date.parse(fetchedAt) >= Date.parse(state.quotesFetchedAt)
    return {
      quotes, quoteMeta, flash,
      marketStatus: newSession && data.market_status ? data.market_status : state.marketStatus,
      quotesFetchedAt: newSession ? fetchedAt : state.quotesFetchedAt,
    }
  })
  if (updated.length) setTimeout(() => useStore.setState((state) => {
    const flash = { ...state.flash }
    for (const symbol of updated) if (state.quoteMeta[symbol]?.request === request) delete flash[symbol]
    return { flash }
  }), 650)
}

async function loadHistoryRows(symbols: string[], tf: Timeframe, single: boolean, force: boolean) {
  const keyFor = (symbol: string) => `${symbol}:${tf}`
  const { history, historyMeta } = useStore.getState()
  const freshFor = tf === '1D' ? 60_000 : 300_000
  const needed = [...new Set(symbols)].filter((symbol) => {
    const key = keyFor(symbol)
    const meta = historyMeta[key]
    return force || !history[key]?.length || !meta?.checkedAt ||
      Date.now() - meta.checkedAt >= (meta.stale ? 30_000 : freshFor)
  })
  for (let start = 0; start < needed.length; start += MARKET_BATCH_SIZE) {
    await coalesceRows(needed.slice(start, start + MARKET_BATCH_SIZE), (symbol) => `history:${keyFor(symbol)}`, async (rows) => {
      useStore.setState((state) => ({
        historyMeta: { ...state.historyMeta, ...Object.fromEntries(rows.map((symbol) =>
          [keyFor(symbol), { ...state.historyMeta[keyFor(symbol)], status: 'loading' as const }])) },
      }))
      const signal = AbortSignal.timeout(MARKET_READ_TIMEOUT_MS)
      let result: Result<Record<string, Bar[]>> | undefined
      try {
        if (single) {
          const reply = await api.history(rows[0], tf, signal)
          result = { ...reply, data: { [rows[0]]: reply.data } }
        } else result = await api.historyBatch(rows, tf, signal)
      } catch { /* The status below distinguishes failure from loading. */ }
      useStore.setState((state) => {
        const nextHistory = { ...state.history }
        const nextMeta = { ...state.historyMeta }
        for (const symbol of rows) {
          const key = keyFor(symbol)
          const bars = result?.data[symbol]
          if (result && bars?.length && !['mock', 'unavailable'].includes(result.source)) {
            const previous = nextMeta[key]
            const older = Date.parse(previous?.fetchedAt ?? '') > Date.parse(result.fetchedAt)
            if (!nextHistory[key]?.length || (!older && (!result.stale || previous?.stale))) {
              nextHistory[key] = bars
              nextMeta[key] = { status: 'ready', stale: result.stale, fetchedAt: result.fetchedAt, checkedAt: Date.now() }
            } else nextMeta[key] = { ...previous, status: 'ready', stale: Boolean(previous?.stale || result.stale), checkedAt: Date.now() }
          } else nextMeta[key] = { ...nextMeta[key], status: 'unavailable', stale: Boolean(nextHistory[key]?.length), checkedAt: Date.now() }
        }
        return { history: nextHistory, historyMeta: nextMeta }
      })
    })
  }
}

async function loadFundamentalRows(symbols: string[], single: boolean, force: boolean) {
  const { fundamentals } = useStore.getState()
  const needed = [...new Set(symbols)].filter((symbol) => force || !fundamentals[symbol])
  for (let start = 0; start < needed.length; start += MARKET_BATCH_SIZE) {
    await coalesceRows(needed.slice(start, start + MARKET_BATCH_SIZE), (symbol) => `fundamentals:${symbol}`, async (rows) => {
      useStore.setState((state) => ({
        fundamentalsStatus: { ...state.fundamentalsStatus, ...Object.fromEntries(rows.map((symbol) => [symbol, 'loading' as const])) },
      }))
      let values: Record<string, Fundamentals> = {}
      try {
        if (single) {
          const result = await api.fundamentals(rows[0], AbortSignal.timeout(MARKET_READ_TIMEOUT_MS))
          if (!['mock', 'unavailable'].includes(result.source)) values[rows[0]] = result.data
        } else {
          const result = await api.fundamentalsBatch(rows, AbortSignal.timeout(MARKET_READ_TIMEOUT_MS))
          if (!['mock', 'unavailable'].includes(result.source)) values = result.data
        }
      } catch { /* Keep existing figures on refresh failure. */ }
      useStore.setState((state) => ({
        fundamentals: { ...state.fundamentals, ...values },
        fundamentalsStatus: { ...state.fundamentalsStatus, ...Object.fromEntries(rows.map((symbol) =>
          [symbol, values[symbol] ? 'ready' as const : 'unavailable' as const])) },
      }))
    })
  }
}

const initialPath = typeof window === 'undefined' ? '/' : window.location.pathname

export const useStore = create<StoreState>((set, get) => ({
  view: initialViewForLocation(initialPath) as View,
  selected: tickerForPath(initialPath) ?? DEFAULT_TICKER,
  timeframe: '3M',
  chartType: 'candles',
  group: 'All',
  compare: [],
  sortBy: 'manual',
  hover: null,
  searchOpen: false,
  search: '',
  tickerFinder: null,

  quotes: {},
  quoteMeta: {},
  marketStatus: 'Unknown',
  history: {},
  historyMeta: {},
  fundamentals: {},
  fundamentalsStatus: {},
  logos: {},
  news: {},
  newsLoaded: {},
  newsStale: {},
  ratings: {},
  pulse: {},
  pulseHistory: {},
  signalAlerts: {},
  earnings: {},
  watchlist: [],
  watchlists: [],
  lastLimitError: null,
  settings: null,
  holdings: [],
  billing: null,
  upgradePrompt: null,
  crypto: null,
  cryptoLimit: 50,
  fng: null,
  fngFetchedAt: '',
  flash: {},
  quotesFetchedAt: '',

  authModal: false,
  authIntent: 'login',
  openAuth: (intent = 'login') => set({ authModal: true, authIntent: intent }),
  closeAuth: () => set({ authModal: false }),

  currentUser: null,
  authChecked: false,
  loadMe: () => coalesce('auth:me', async () => {
    try {
      const r = await fetch('/api/auth/me', { credentials: 'include' })
      const j = await r.json()
      set({ currentUser: j.user ?? null, authChecked: true })
    } catch { set({ authChecked: true }) }
  }),
  login: async (email, password) => {
    const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
    if (!r.ok) { const j = await r.json().catch(() => ({})); return { ok: false, error: j.error || 'Login failed' } }
    const j = await r.json()
    // 2FA interstitial: backend requires a TOTP code before establishing session.
    if (j.two_factor_required === true) {
      return { ok: false, twoFactor: true, token: j.token as string }
    }
    set({ currentUser: j.user ?? null })
    return { ok: true }
  },
  signup: async (email, password, name) => {
    const r = await fetch('/api/auth/signup', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, name }) })
    const j = await r.json().catch(() => ({}))
    // Intentionally does NOT set currentUser — email verification is required
    // before login. The backend signup route does not create a session.
    return r.ok ? { ok: true } : { ok: false, error: j.error || 'Signup failed' }
  },
  logout: async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' })
    _alertHitSet.clear()
    set({ currentUser: null, watchlist: [], watchlists: [], holdings: [], settings: null, billing: null })
  },
  forgot: async (email) => {
    const r = await fetch('/api/auth/forgot', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })
    // Backend is enumeration-safe and always returns 200; treat any 200 as ok.
    return r.ok ? { ok: true } : { ok: false, error: 'Request failed' }
  },
  reset: async (token, password) => {
    const r = await fetch('/api/auth/reset', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password }) })
    if (!r.ok) { const j = await r.json().catch(() => ({})); return { ok: false, error: j.error || 'Reset failed' } }
    return { ok: true }
  },

  setView: (v) => {
    if (get().view === v) return
    set({ view: v })
    if (!_syncingFromUrl && _navigate) _navigate(pathForView(v, get().selected))
  },
  setSelected: (s) => {
    set({ selected: s, hover: null, compare: [] })
    // Selecting a ticker opens its dedicated chart page.
    if (!_syncingFromUrl && _navigate) {
      set({ view: 'dashboard' })
      _navigate(pathForView('dashboard', s))
    }
  },
  setTimeframe: (tf) => set({ timeframe: tf, hover: null }),
  setChartType: (c) => set({ chartType: c }),
  setGroup: (g) => set({ group: g }),
  setSortBy: (s) => set({ sortBy: s }),
  setHover: (i) => set({ hover: i }),
  setSearchOpen: (b) => set({ searchOpen: b }),
  setSearch: (q) => set({ search: q }),
  openTickerFinder: (tickerFinder = { kind: 'browse' }) => set({ tickerFinder, searchOpen: true }),
  closeTickerFinder: () => set({ tickerFinder: null, searchOpen: false, search: '' }),
  toggleCompare: (sym) => {
    const st = get()
    if (st.compare.includes(sym)) {
      set({ compare: st.compare.filter((x) => x !== sym) })
      return
    }
    const cap = st.billing?.limits.compare ?? 2
    if (st.compare.length >= cap) {
      get().openUpgrade('compare',
        `Free plan compares up to ${cap} stocks at once. Upgrade to Pro to compare up to 10.`)
      return
    }
    set({ compare: [...st.compare, sym] })
  },

  loadWatchlist: async () => {
    // Guard against concurrent/double invocation (React StrictMode) so the
    // first-run seed can't run twice.
    if (seedInFlight) return
    seedInFlight = true
    try {
      const { data } = await api.getWatchlist()
      if (data.length === 0) {
        // First run: seed the server with the default watchlist (sequentially;
        // add_watch upserts by symbol so this is idempotent).
        for (let i = 0; i < DEFAULT_WATCH.length; i++) {
          await api.addWatch({ symbol: DEFAULT_WATCH[i], sell_target: UNIVERSE[DEFAULT_WATCH[i]]?.target ?? 0 })
        }
        const seeded = await api.getWatchlist()
        set({ watchlist: seeded.data })
      } else {
        set({ watchlist: data })
      }
    } catch {
      // offline fallback: synthesize from defaults
      set({
        watchlist: DEFAULT_WATCH.map((symbol, i) => ({
          symbol, position: i, buy_target: 0, sell_target: UNIVERSE[symbol]?.target ?? 0,
          target: UNIVERSE[symbol]?.target ?? 0,
          alert_price: 0, alert_dir: 'above' as const, alert_active: false,
          kind: 'stock' as const,
        })),
      })
    }
  },

  loadWatchlists: () => {
    const userId = get().currentUser?.id
    return coalesce(`watchlists:${userId}`, async () => {
      try {
        const { data } = await api.getWatchlists()
        if (get().currentUser?.id !== userId) return
        set({ watchlists: data, watchlist: flattenActive(data) })
      } catch { /* offline: keep existing */ }
    })
  },
  createList: async (name) => {
    try {
      await api.createWatchlist(name)
      await get().loadWatchlists()
      return true
    } catch (e) {
      if (errStatus(e) === 402) set({ lastLimitError: 'premium_required' })
      return false
    }
  },
  renameList: async (id, name) => {
    set((st) => ({ watchlists: st.watchlists.map((l) => (l.id === id ? { ...l, name } : l)) }))
    try { await api.patchWatchlist(id, { name }) } catch { /* keep optimistic */ }
  },
  deleteList: async (id) => {
    try {
      await api.deleteWatchlist(id)
      await get().loadWatchlists()
    } catch { /* last_list 409: surface via reload (button disabled in UI) */ }
  },
  reorderListCards: async (activeId, overId) => {
    const next = reorderLists(get().watchlists, activeId, overId)
    set({ watchlists: next, watchlist: flattenActive(next) })
    const list = next.find((l) => l.id === activeId)
    if (list) { try { await api.patchWatchlist(activeId, { position: list.position }) } catch { await get().loadWatchlists() } }
  },
  moveTicker: async (sym, fromId, toId, toIndex) => {
    const prev = get().watchlists
    const next = moveItem(prev, sym, fromId, toId, toIndex)
    set({ watchlists: next, watchlist: flattenActive(next) })
    try {
      await api.patchListItem(fromId, sym, { watchlist_id: toId, position: toIndex })
    } catch { set({ watchlists: prev, watchlist: flattenActive(prev) }) }
  },
  reorderTicker: async (listId, fromIndex, toIndex) => {
    const prev = get().watchlists
    const next = reorderWithinList(prev, listId, fromIndex, toIndex)
    set({ watchlists: next, watchlist: flattenActive(next) })
    const item = next.find((l) => l.id === listId)?.items[toIndex]
    if (item) { try { await api.patchListItem(listId, item.symbol, { position: toIndex }) } catch { set({ watchlists: prev, watchlist: flattenActive(prev) }) } }
  },
  addToList: async (listId, sym) => {
    try {
      await api.addListItem(listId, { symbol: sym })
      await get().loadWatchlists()
      return true
    } catch (e) {
      if (errStatus(e) === 402) set({ lastLimitError: 'free_limit' })
      return false
    }
  },
  removeFromList: async (listId, sym) => {
    set((st) => ({ watchlists: st.watchlists.map((l) => (l.id === listId ? { ...l, items: l.items.filter((i) => i.symbol !== sym) } : l)) }))
    try { await api.removeListItem(listId, sym) } catch { /* ignore */ }
    set((st) => ({ watchlist: flattenActive(st.watchlists) }))
  },
  updateListWatch: async (listId, sym, fields) => {
    const prev = get().watchlists
    const next = prev.map((l) => l.id === listId
      ? { ...l, items: l.items.map((i) => (i.symbol === sym ? { ...i, ...fields } : i)) }
      : l)
    set({ watchlists: next, watchlist: flattenActive(next) })
    try { await api.patchListItem(listId, sym, fields) }
    catch { set({ watchlists: prev, watchlist: flattenActive(prev) }) }
  },
  clearLimitError: () => set({ lastLimitError: null }),

  loadSettings: async () => {
    const userId = get().currentUser?.id
    if (userId == null) return false
    return coalesce(`settings:${userId}`, async () => {
      try {
        const { data } = await api.getSettings(AbortSignal.timeout(6_000))
        if (get().currentUser?.id !== userId) return false
        set({ settings: data })
        return true
      } catch { return false }
    })
  },

  updateSettings: async (fields) => {
    set((st) => ({ settings: st.settings ? { ...st.settings, ...fields } : st.settings }))
    try {
      const { data } = await api.updateSettings(fields)
      set({ settings: data })
    } catch { /* keep optimistic value offline */ }
  },

  loadHoldings: () => coalesce('holdings', async () => {
    try {
      const { data } = await api.getHoldings()
      set({ holdings: data })
    } catch { /* leave empty */ }
  }),

  loadBilling: () => coalesce('billing', async () => {
    try {
      const { data } = await api.getBilling()
      set({ billing: data })
    } catch { /* anonymous or offline: leave null */ }
  }),

  openUpgrade: (feature = 'pro', message = '') =>
    set({ upgradePrompt: { feature, message } }),
  closeUpgrade: () => set({ upgradePrompt: null }),

  loadCrypto: () => coalesce(`crypto:${get().cryptoLimit}:${get().cryptoWatchIds().join(',')}`, async () => {
    try {
      const { data, source, fetchedAt, stale } = await api.crypto(get().cryptoLimit, get().cryptoWatchIds())
      set({ crypto: { ...data, quoteMeta: { source, fetchedAt, stale } } })
    } catch { /* leave null */ }
  }),

  setCryptoLimit: async (n) => {
    set({ cryptoLimit: n })
    await get().loadCrypto()
  },

  cryptoWatchIds: () =>
    get().watchlist.filter((w) => w.kind === 'crypto').map((w) => w.symbol),

  addCryptoWatch: async (coin) => {
    try {
      await api.addWatch({ symbol: coin.id, kind: 'crypto', coin_name: coin.name })
      const { data } = await api.getWatchlist()
      set({ watchlist: data })
      await get().loadCrypto()   // surface a newly-added off-top-N coin
    } catch { /* ignore offline */ }
  },

  removeCryptoWatch: async (id) => {
    try {
      await api.removeWatch(id)
      set((st) => ({ watchlist: st.watchlist.filter((w) => w.symbol !== id) }))
    } catch { /* ignore */ }
  },

  loadFng: () => coalesce('fng', async () => {
    try {
      const { data, fetchedAt } = await api.fng()
      set({ fng: data, fngFetchedAt: fetchedAt })
    } catch { /* leave null */ }
  }),

  pollQuotes: async (excludeSymbol) => {
    const { currentUser: account, watchlist: tracked } = get()
    const userId = account?.id
    const stocks = account ? tracked.filter((item) => item.kind !== 'crypto').map((item) => item.symbol) : DEFAULT_WATCH
    const needsAlertQuote = tracked.some((item) => item.symbol === excludeSymbol && item.alert_active)
    const all = [...new Set(stocks)].filter((symbol) => symbol && (needsAlertQuote || symbol !== excludeSymbol)).slice(0, 60)
    if (!all.length) return
    return coalesce(`quotes:${all.slice().sort().join(',')}`, async () => {
      const request = ++nextQuoteRequest
      void get().loadLogos(all)
      try {
        const result = await api.quotes(all, AbortSignal.timeout(MARKET_READ_TIMEOUT_MS), true)
        applyQuoteResult(result, request)
        const { currentUser, watchlist } = get()
        if (currentUser?.id !== userId || !watchlist.length) return
        const arrived = Object.fromEntries(Object.entries(result.data.quotes).filter(([, quote]) =>
          usableQuote(quote, result.source) && !(quote.quote_stale ?? result.stale)))
        const { newHits, nextHitSet } = detectAlertCrossings(_alertHitSet, watchlist, arrived)
        for (const item of watchlist) {
          if (item.alert_active && item.alert_price > 0 && !arrived[item.symbol] && _alertHitSet.has(item.symbol)) {
            nextHitSet.add(item.symbol)
          }
        }
        _alertHitSet = nextHitSet
        const { pushToast } = useToastStore.getState()
        for (const hit of newHits) {
          const dir = hit.dir === 'above' ? 'above' : 'below'
          pushToast(
            `${hit.symbol} ${dir} ${money(hit.alertPrice)} — now ${money(hit.price)}`,
            { kind: 'alert' },
          )
        }
      } catch { /* Keep last known quotes. */ }
      finally {
        set((state) => {
          const missing = all.filter((symbol) => !state.quotes[symbol] && !state.quoteMeta[symbol]?.status)
          if (!missing.length) return state
          return { quoteMeta: { ...state.quoteMeta, ...Object.fromEntries(missing
            .map((symbol) => [symbol, { status: 'unavailable' as const }])) } }
        })
      }
    })
  },

  loadTickerQuote: async (symbol, force = false) => {
    const cached = get().quoteMeta[symbol]
    if (!force && cached?.status === 'ready' && !cached.stale && cached.checkedAt &&
      Date.now() - cached.checkedAt < TICKER_QUOTE_TTL_MS) return
    return coalesce(`ticker-quote:${symbol}`, async () => {
      const request = ++nextQuoteRequest
      set((state) => ({ quoteMeta: { ...state.quoteMeta, [symbol]: { ...state.quoteMeta[symbol], status: 'loading' } } }))
      try {
        const result = await api.quotes([symbol], AbortSignal.timeout(MARKET_READ_TIMEOUT_MS), true)
        applyQuoteResult(result, request)
        if (usableQuote(result.data.quotes[symbol], result.source) && get().quoteMeta[symbol]?.status === 'ready') return
      } catch { /* Mark the selected quote unavailable below. */ }
      set((state) => {
        const previous = state.quoteMeta[symbol]
        if (previous?.request && previous.request > request) return state
        return { quoteMeta: { ...state.quoteMeta, [symbol]: {
          ...previous, status: 'unavailable', stale: Boolean(state.quotes[symbol]), checkedAt: Date.now(),
        } } }
      })
    })
  },

  loadHistory: (sym, tf, force = false) => loadHistoryRows([sym], tf, true, force),
  loadHistoryBatch: (symbols, tf, force = false) => loadHistoryRows(symbols, tf, false, force),
  loadFundamentals: (sym) => loadFundamentalRows([sym], true, false),
  loadFundamentalsBatch: (symbols, force = false) => loadFundamentalRows(symbols, false, force),

  loadLogos: async (syms) => {
    // Fetch brand logos only for symbols we haven't tried yet (logos are stable,
    // so one attempt per symbol per session is enough; the backend caches too).
    const fresh = Array.from(new Set(syms)).filter((s) => s && !logosAttempted.has(s))
    if (!fresh.length) return
    fresh.forEach((s) => logosAttempted.add(s))
    try {
      const { data } = await api.logos(fresh)
      set((st) => ({ logos: { ...st.logos, ...data } }))
    } catch {
      // On failure, allow a later retry and let Logo fall back to favicon/monogram.
      fresh.forEach((s) => logosAttempted.delete(s))
    }
  },

  loadNews: async (sym) => {
    const key = sym || 'MARKET'
    if (get().newsLoaded[key]) return // already fetched (even if it returned 0 items)
    return coalesce(`news:${key}`, async () => {
      try {
        const { data, stale } = await api.news(sym)
        set((st) => ({ news: { ...st.news, [key]: data }, newsStale: { ...st.newsStale, [key]: stale }, newsLoaded: { ...st.newsLoaded, [key]: true } }))
      } catch { set((st) => ({ newsLoaded: { ...st.newsLoaded, [key]: true } })) }
    })
  },

  loadRatings: async (sym) => {
    if (get().ratings[sym]) return
    return coalesce(`ratings:${sym}`, async () => {
      try { const { data } = await api.ratings(sym); set((st) => ({ ratings: { ...st.ratings, [sym]: data } })) } catch { /* leave empty */ }
    })
  },

  loadPulse: async (sym) => {
    if (get().pulse[sym]) return
    return coalesce(`pulse:${sym}`, async () => {
      try { const { data } = await api.pulse(sym); set((st) => ({ pulse: { ...st.pulse, [sym]: data } })) } catch { /* leave unset */ }
    })
  },

  loadPulseHistory: async (sym) => {
    if (get().pulseHistory[sym]) return
    return coalesce(`pulse-history:${sym}`, async () => {
      try { const { data } = await api.pulseHistory(sym); set((st) => ({ pulseHistory: { ...st.pulseHistory, [sym]: data } })) } catch { /* leave unset */ }
    })
  },

  loadSignalAlerts: async (sym) => {
    if (get().signalAlerts[sym]) return
    try {
      const { data } = await api.signalAlerts(sym)
      set((st) => ({ signalAlerts: { ...st.signalAlerts, [sym]: data } }))
    } catch { /* leave unset — no chips render */ }
  },

  loadEarnings: async (sym) => {
    if (get().earnings[sym] !== undefined) return
    try {
      const { data } = await api.earnings([sym])
      set((st) => ({ earnings: { ...st.earnings, [sym]: data[0] ?? null } }))
    } catch { /* leave unset → card shows loading/empty */ }
  },

  addWatch: async (sym, targets = {}) => {
    try {
      await api.addWatch({ symbol: sym, ...targets })
      const { data } = await api.getWatchlist()
      set({ watchlist: data })
      return true
    } catch (e) {
      if (e instanceof ApiError && e.status === 402) {
        get().openUpgrade(e.body?.feature ?? 'watchlist', e.body?.message ?? '')
      }
      // otherwise ignore (offline)
      return false
    }
  },

  removeWatch: async (sym) => {
    try {
      await api.removeWatch(sym)
      set((st) => ({ watchlist: st.watchlist.filter((w) => w.symbol !== sym) }))
    } catch { /* ignore */ }
  },

  updateWatch: async (sym, fields) => {
    // Optimistic local update, then persist.
    const prev = get().watchlist
    set((st) => ({
      watchlist: st.watchlist.map((w) => (w.symbol === sym ? { ...w, ...fields } : w)),
    }))
    try {
      await api.updateWatch(sym, fields)
      return true
    } catch (e) {
      if (e instanceof ApiError && e.status === 402) {
        set({ watchlist: prev }) // roll back optimistic change
        get().openUpgrade(e.body?.feature ?? 'alerts', e.body?.message ?? '')
      }
      // otherwise keep optimistic value (offline)
      return false
    }
  },

  // Live-only: no UNIVERSE seed fallback. Returns 0 when no quote has loaded so
  // dependent math stays defined, but callers MUST gate display on hasQuote()
  // and render a <Skeleton> instead — never show this 0 as a real price.
  price: (sym) => get().quotes[sym]?.price ?? 0,
  chg: (sym) => get().quotes[sym]?.change_pct ?? 0,
  hasQuote: (sym) => get().quotes[sym]?.price != null,
  // Effective symbols shown to the user: the authed user's saved watchlist, or
  // the read-only demo list when anonymous. Used by the cards, quote polling,
  // the movers ribbon, and At-a-Glance so anonymous users get LIVE prices too
  // (not stale seed values).
  watchSymbols: () => {
    const st = get()
    if (st.currentUser) {
      return st.watchlist.filter((item) => item.kind !== 'crypto').sort((a, b) => a.position - b.position).map((w) => w.symbol)
    }
    return DEFAULT_WATCH.slice()
  },
}))

export const isAuthed = (s: { currentUser: AuthUser | null }) => s.currentUser !== null
