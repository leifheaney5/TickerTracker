// Types mirroring the backend API contract (see backend-api-contract memory).

export interface Envelope<T> {
  data: T
  meta: { source: string; stale: boolean; fetched_at: string }
}

export interface Quote {
  price: number
  change_pct: number
  day_open: number
  day_high: number
  day_low: number
  prev_close: number
  volume: number
  quote_source?: string
  quote_stale?: boolean
  quote_fetched_at?: string
  // Populated client-side in pollQuotes with the batch fetchedAt timestamp so
  // KeyStats can show per-symbol staleness even if global quotesFetchedAt drifts.
  // All symbols in one poll batch share the same value (same fetch round-trip).
  fetchedAt?: string
}

export interface QuotesResponse {
  quotes: Record<string, Quote>
  market_status: string
}

export const MARKET_EXCHANGES = [
  { value: 'NASDAQ', label: 'Nasdaq' },
  { value: 'NYSE', label: 'NYSE' },
  { value: 'AMEX', label: 'AMEX' },
] as const

export type MarketExchange = typeof MARKET_EXCHANGES[number]['value']
export type MarketSnapshotStatus = 'ready' | 'partial' | 'unavailable' | 'unconfigured'

export interface MarketStock {
  symbol: string
  name: string
  exchange: MarketExchange
  sector: string
  industry: string
  price: number | null
  change_pct: number | null
  volume: number | null
  market_cap: number | null
}

export interface MarketOverviewResponse {
  status: MarketSnapshotStatus
  asOf: string | null
  sessionDate?: string | null
  stale?: boolean
  exchangeCoverage: { exchange: MarketExchange; listed: number; quoted: number; available: boolean }[]
  breadth: { advancing: number; declining: number; flat: number; total: number; universeSize: number }
  sectors: { name: string; count: number; quoted: number; marketCap: number | null; changePct: number | null }[]
  gainers: MarketStock[]
  losers: MarketStock[]
  mostActive: MarketStock[]
  volumeCoverage: number
}

export interface MarketMapResponse {
  items: { symbol: string; sector: string; market_cap: number; change_pct: number | null }[]
  total: number
}

export interface MarketStocksResponse {
  items: MarketStock[]
  total: number
  page: number
  limit: number
}

export interface Bar {
  date: string
  o: number
  h: number
  l: number
  c: number
  v: number
}

export interface Fundamentals {
  pe: number | null
  market_cap: number
  sector: string
  industry: string
  week52_high: number
  week52_low: number
  all_time_high: number
  all_time_low: number
  beta: number
  dividend_yield: number
  eps: number
  /** Bare company domain (e.g. "coca-cola.com") for the logo; "" when unknown. */
  website?: string
}

export interface Coin {
  id: string
  symbol: string
  name: string
  price: number
  change_pct: number
  market_cap: number
}

export interface CryptoResponse {
  coins: Coin[]
  total_market_cap: number
  btc_dominance: number
  quoteMeta?: { source: string; fetchedAt: string; stale: boolean }
}

export interface CryptoSearchResult {
  id: string
  symbol: string
  name: string
}

export interface Fng {
  value: number
  label: string
}

export type Sentiment = 'Bullish' | 'Bearish' | 'Neutral'

export interface NewsItem {
  source: string
  datetime: string
  /** Source publication time in UTC; null when the provider did not supply it. */
  published_at?: string | null
  /** Provider fetch time in UTC; null for seeded/mock or legacy rows. */
  retrieved_at?: string | null
  sentiment: Sentiment
  headline: string
  url: string
  symbol: string
}

export interface Ratings {
  consensus: 'Strong Buy' | 'Buy' | 'Hold' | 'Sell' | 'Strong Sell'
  distribution: { strongBuy: number; buy: number; hold: number; sell: number; strongSell: number }
  target: { low: number; high: number; mean: number; current: number }
}

// Pulse — the transparent composite signal score. Each component is explainable
// (raw value + weight + contribution); a missing signal is omitted, never zero-filled.
export interface PulseComponent {
  key: string
  label: string
  value: number        // 0-100 sub-score
  raw: string          // human-readable underlying reading, e.g. "RSI 58"
  state: 'Bullish' | 'Bearish' | 'Neutral'
  weight: number       // renormalized over available components (sums to ~1)
  contribution?: number
}

export type PulseBandName = 'Cooling' | 'Neutral' | 'Building' | 'Hot'

export interface Pulse {
  symbol: string
  score: number        // 0-100
  band: PulseBandName
  components: PulseComponent[]
  price?: number
  asOf: string
  kind: 'stock' | 'crypto'
  disclaimer: string
}

// One day of accrued Pulse history (the durable first-party signal series).
export interface PulsePoint {
  date: string
  score: number
  band: PulseBandName
  mood?: string
  price?: number
}

// A named, explainable smart-signal condition (F4).
export interface SignalCondition {
  key: string
  title: string
  detail: string
}

export interface SignalAlerts {
  symbol: string
  pulse: { score: number; band: PulseBandName }
  conditions: SignalCondition[]
  disclaimer: string
}

export type AlertDir = 'above' | 'below'

export interface WatchlistItem {
  symbol: string
  position: number
  buy_target: number
  sell_target: number
  /** Legacy response alias for sell_target. New frontend writes never use it. */
  target?: number
  alert_price: number
  alert_dir: AlertDir
  alert_active: boolean
  kind: 'stock' | 'crypto'
  coin_name?: string
}

export interface Settings {
  broker_connected: boolean
  broker_name: string
  live_updates: boolean
  alert_notifs: boolean
  news_digest: boolean
  daily_digest?: boolean
  hide_balances: boolean
  currency: string
}

export interface Holding {
  symbol: string
  shares: number
  avg_cost: number
}

export type Timeframe = '1D' | '5D' | '1W' | '1M' | '3M' | '1Y' | '5Y' | 'YTD' | 'MAX'

export interface AuthUser { id: number; email: string; name: string; email_verified: boolean; plan: 'free' | 'premium' }

export interface PriceAlertSettings {
  movers_threshold: number | null
  movers_email: boolean
  movers_discord: boolean
  movers_push?: boolean
  email_available: boolean
  email_delivery_ready?: boolean
  discord_available: boolean
  push_available?: boolean
  last_mover?: (AlertTriggerReceipt & {
    kind: WatchlistItem['kind']
    symbol: string
    change_pct: number
  }) | null
}

export type NotificationChannel = 'email' | 'discord' | 'push'
export type AlertDeliveryState = 'pending' | 'sending' | 'sent' | 'failed' | 'unknown' | 'expired' | 'cancelled'
export interface AlertTriggerReceipt {
  price: number
  observed_at: string
  deliveries: Partial<Record<NotificationChannel, AlertDeliveryState>>
}

export interface TargetPriceAlert {
  kind: 'stock' | 'crypto'
  symbol: string
  side: 'buy' | 'sell'
  threshold: number
  email: boolean
  discord: boolean
  push?: boolean
  triggered_at: string | null
  last_trigger?: AlertTriggerReceipt | null
}

export type TargetPriceAlertUpdate = Omit<TargetPriceAlert, 'triggered_at' | 'last_trigger' | 'threshold'> & {
  threshold: number | null
  rearm?: boolean
}

export interface WatchlistItemFull extends WatchlistItem {
  watchlist_id: number
  locked: boolean
}

export interface WatchlistWithItems {
  id: number
  name: string
  position: number
  share_token: string | null
  items: WatchlistItemFull[]
}

export interface SymbolHit { symbol: string; description: string; type: string }

export interface SharedWatchlistItem {
  symbol: string
  buy_target: number
  sell_target: number
  target?: number
}

export interface SharedWatchlistResponse {
  owner_name: string
  list_name?: string
  items: SharedWatchlistItem[]
}

export interface EarningsRow {
  symbol: string
  date: string
  hour: string
  epsEstimate: number | null
}

export interface Transaction {
  id: number
  symbol: string
  kind: 'buy' | 'sell'
  quantity: number
  price: number
  fees: number
  executed_at: string | null
  note: string | null
}

export interface PositionPnl {
  symbol: string
  shares: number
  avg_cost: number
  price: number
  cost_basis: number
  market_value: number
  unrealized: number
  unrealized_pct: number
  prev_close: number | null
  daily_pnl: number
  realized_pnl: number
  fees_paid: number
}

export interface PortfolioTotals {
  market_value: number
  cost_basis: number
  unrealized: number
  unrealized_pct: number
  daily_pnl: number
  realized_pnl: number
  fees_paid: number
}

export interface PortfolioPnl {
  positions: PositionPnl[]
  totals: PortfolioTotals
}

export interface SavedScreen {
  id: number
  name: string
  filters: Record<string, string>
}

export interface WatchlistSentiment {
  bullish: number
  bearish: number
  neutral: number
  total: number
  mood: string
  stale?: boolean
  coverage?: Array<{
    symbol: string
    status: 'available' | 'no_results' | 'unavailable' | 'stale'
    source: string
    ticker_articles: number
    market_fallback_articles: number
    stale_articles: number
  }>
}

// ── Dividends ────────────────────────────────────────────────────────────────

export interface DividendRow {
  symbol: string
  ex_date: string           // "YYYY-MM-DD"
  pay_date: string | null   // "YYYY-MM-DD" or null when unknown
  per_share: number
  shares: number
  total: number             // per_share × shares
  status: 'upcoming' | 'paid'
}

export interface DividendsResponse {
  rows: DividendRow[]
  annual_income_estimate: number  // trailing-12-month income across all held symbols
}

// ── Benchmark ─────────────────────────────────────────────────────────────────

export type BenchmarkIndex = 'SPY' | 'QQQ'
export type BenchmarkTf = '1M' | '3M' | '1Y' | '5Y'

export interface BenchmarkResponse {
  dates: string[]
  portfolio_pct: number[]
  benchmark_pct: number[]
  index: BenchmarkIndex
  /** Always present: explains the current-holdings backtest assumption. */
  disclaimer: string
}

export interface BillingLimits {
  watchlist: number
  alerts: number
  screens: number
  digest: boolean
  compare: number
}

export interface BillingUsage {
  watchlist: number
  alerts: number
  screens: number
}

export interface BillingState {
  plan: 'free' | 'pro'
  status: string
  is_pro: boolean
  limits: BillingLimits
  usage: BillingUsage
  current_period_end: string | null
  cancel_at_period_end: boolean
}
