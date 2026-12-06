import { useEffect, useMemo, useState } from 'react'
import { api, type Result } from '../api/client'
import type { MarketExchange, NewsItem, Quote, QuotesResponse } from '../api/types'
import { availableQuote, marketSample } from '../data/marketSample'

const benchmarks = [
  { symbol: 'SPY', name: 'S&P 500' },
  { symbol: 'QQQ', name: 'Nasdaq-100' },
  { symbol: 'DIA', name: 'Dow Industrials' },
  { symbol: 'IWM', name: 'Russell 2000' },
]

const quotesInterval = 2 * 60_000
const headlinesInterval = 10 * 60_000

function marketFeed<Key, Data>(
  request: (key: Key, signal: AbortSignal) => Promise<Result<Data>>,
  interval: number,
  canRetain: (result: Result<Data>) => boolean = (result) => !['mock', 'unavailable'].includes(result.source),
) {
  const pending = new Map<string, Promise<Result<Data>>>()
  const snapshots = new Map<string, { result: Result<Data>; receivedAt: number }>()
  const read = (key: string) => {
    const snapshot = snapshots.get(key)
    return snapshot && Date.now() - snapshot.receivedAt <= 3 * interval ? snapshot : undefined
  }

  return {
    read,
    interval,
    fetch(key: string, args: Key) {
      const active = pending.get(key)
      if (active) return active
      const next = request(args, AbortSignal.timeout(8000)).then((result) => {
        if (!canRetain(result)) {
          const previous = read(key)
          return previous ? { ...previous.result, stale: true } : result
        }
        snapshots.delete(key)
        snapshots.set(key, { result, receivedAt: Date.now() })
        if (snapshots.size > 48) {
          const oldest = snapshots.keys().next().value
          if (oldest !== undefined) snapshots.delete(oldest)
        }
        return result
      }).finally(() => { pending.delete(key) })
      pending.set(key, next)
      return next
    },
  }
}

const overviewFeed = marketFeed(
  (key: MarketExchange | undefined, signal) => api.marketOverview(key, signal),
  quotesInterval,
  (result) => result.data.status === 'unconfigured' || result.data.breadth.universeSize > 0,
)
const mapFeed = marketFeed((key: MarketExchange | undefined, signal) => api.marketMap(key, signal), quotesInterval)
const stocksFeed = marketFeed((key: Parameters<typeof api.marketStocks>[0], signal) => api.marketStocks(key, signal), quotesInterval)
const homeQuoteFeed = marketFeed((includeSample: boolean, signal) => api.marketHomeQuotes(signal, includeSample), quotesInterval,
  (result) => Object.values(result.data.quotes).some((quote) => availableQuote(quote, true)))
const headlinesFeed = marketFeed((_, signal) => api.news(undefined, signal), headlinesInterval)
const homeWarmupDelays = [2000, 5000]

function useMarketFeed<Key, Data>(
  key: Key,
  feed: ReturnType<typeof marketFeed<Key, Data>>,
  enabled = true,
  warming?: (result: Result<Data>, key: Key) => boolean,
) {
  const cacheKey = JSON.stringify(key) ?? ''
  const [state, setState] = useState<{ key: string; result?: Result<Data>; error: boolean; refreshing: boolean }>()
  const [retryCount, setRetryCount] = useState(0)
  const current = enabled && state?.key === cacheKey ? state : undefined
  const cached = enabled ? feed.read(cacheKey) : undefined
  const result = current?.result ?? cached?.result

  useEffect(() => {
    if (!enabled) return
    let mounted = true
    let running = false
    let lastRequest = retryCount === 0 ? (feed.read(cacheKey)?.receivedAt ?? -Infinity) : -Infinity
    let warmups = 0
    let warmupTimer: number | undefined

    const refresh = (force = false) => {
      if (document.hidden || running || (!force && Date.now() - lastRequest < feed.interval)) return
      lastRequest = Date.now()
      running = true
      setState((previous) => ({
        key: cacheKey,
        result: previous?.key === cacheKey ? previous.result : undefined,
        error: false,
        refreshing: true,
      }))
      void feed.fetch(cacheKey, key).then(
        (next) => {
          running = false
          if (!mounted) return
          setState({ key: cacheKey, result: next, error: false, refreshing: false })
          if (warming?.(next, key) && warmups < homeWarmupDelays.length) {
            warmupTimer = window.setTimeout(() => refresh(true), homeWarmupDelays[warmups++])
          }
        },
        () => {
          running = false
          if (mounted) setState({
            key: cacheKey, result: feed.read(cacheKey)?.result, error: true, refreshing: false,
          })
        },
      )
    }

    const tick = () => refresh()
    refresh()
    const timer = window.setInterval(tick, feed.interval)
    document.addEventListener('visibilitychange', tick)
    return () => {
      mounted = false
      window.clearTimeout(warmupTimer)
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [cacheKey, enabled, feed, key, retryCount, warming])

  return {
    data: result?.data, result,
    loading: enabled && !result && (!current || current.refreshing),
    error: current?.error ?? false,
    refreshing: current?.refreshing ?? false,
    retry: () => setRetryCount((previous) => previous + 1),
  }
}

export function marketMapProvider() {
  return document.querySelector<HTMLMetaElement>('meta[name="market-map-provider"]')?.content
}

function warmingHomeQuotes(result: Result<QuotesResponse>, includeSample: boolean) {
  return result.stale || Object.values(result.data.quotes).filter((quote) => availableQuote(quote)).length < (includeSample ? 30 : 4)
}

export function useMarketOverview(exchange?: MarketExchange, enabled = true) {
  return useMarketFeed(exchange, overviewFeed, enabled)
}

export function useMarketMap(exchange?: MarketExchange, enabled = true) {
  return useMarketFeed(exchange, mapFeed, enabled)
}

export function useMarketStocks(
  exchange: MarketExchange | undefined,
  sector: string | undefined,
  search: string,
  page: number,
  limit: number,
  enabled: boolean,
) {
  const query = useMemo(() => ({ exchange, sector, search, page, limit }), [exchange, sector, search, page, limit])
  return useMarketFeed(query, stocksFeed, enabled)
}

export function marketBenchmarks(result?: Result<QuotesResponse>, allowStale = false) {
  const quoteFor = (symbol: string): Quote | undefined => {
    if (!result || (!allowStale && result.stale) || ['mock', 'unavailable'].includes(result.source)) return undefined
    const quote = result.data.quotes[symbol]
    return availableQuote(quote, allowStale) ? quote : undefined
  }
  return benchmarks.map((benchmark) => ({ ...benchmark, quote: quoteFor(benchmark.symbol) }))
}

export function marketHeadlines(result?: Result<NewsItem[]>) {
  if (!result || result.source === 'mock' || result.source === 'unavailable') return []
  return result.data.filter(({ url }) => {
    try { return ['http:', 'https:'].includes(new URL(url).protocol) } catch { return false }
  }).slice(0, 6)
}

export function useMarketPageExtras(includeSample = true) {
  const quotes = useMarketFeed(includeSample, homeQuoteFeed, true, warmingHomeQuotes)
  const news = useMarketFeed(undefined, headlinesFeed)
  const quoteSnapshot = quotes.result
  const timestamps = Object.values(quotes.data?.quotes ?? {})
    .flatMap(({ quote_fetched_at, quote_stale }) => quote_stale && quote_fetched_at ? [quote_fetched_at] : []).sort()
  return {
    benchmarks: marketBenchmarks(quoteSnapshot, true),
    marketStatus: quotes.data?.market_status,
    sample: useMemo(() => marketSample(quoteSnapshot), [quoteSnapshot]),
    quotesAsOf: quoteSnapshot?.source !== 'unavailable' ? timestamps[0] ?? quoteSnapshot?.fetchedAt : undefined,
    quotesStale: quotes.error || Boolean(quoteSnapshot?.stale) ||
      Object.values(quotes.data?.quotes ?? {}).some((quote) => quote.quote_stale),
    quotesLoading: quotes.loading,
    quotesRefreshing: quotes.refreshing,
    retryQuotes: quotes.retry,
    headlines: marketHeadlines(news.result),
    headlinesLoading: news.loading,
    headlinesStale: news.error || Boolean(news.result?.stale),
    headlinesError: news.error || news.result?.source === 'mock' || news.result?.source === 'unavailable',
    retryHeadlines: news.retry,
  }
}
