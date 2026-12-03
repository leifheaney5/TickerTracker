import { useEffect, useMemo, useState } from 'react'
import { api, type Result } from '../api/client'
import type { MarketExchange, NewsItem, Quote, QuotesResponse } from '../api/types'
import { availableQuote, fetchMarketSample } from '../data/marketSample'

const benchmarks = [
  { symbol: 'SPY', name: 'S&P 500' },
  { symbol: 'QQQ', name: 'Nasdaq-100' },
  { symbol: 'DIA', name: 'Dow Industrials' },
  { symbol: 'IWM', name: 'Russell 2000' },
]

const quotesInterval = 2 * 60_000
const headlinesInterval = 15 * 60_000

function coalesce<Key, Response>(request: (key: Key) => Promise<Response>) {
  const pending = new Map<Key, Promise<Response>>()
  return (key: Key) => {
    const active = pending.get(key)
    if (active) return active
    const next = request(key).finally(() => { pending.delete(key) })
    pending.set(key, next)
    return next
  }
}

const fetchOverview = coalesce((key: Parameters<typeof api.marketOverview>[0]) => api.marketOverview(key))
const fetchMap = coalesce((key: Parameters<typeof api.marketMap>[0]) => api.marketMap(key))
const fetchStocks = coalesce((key: Parameters<typeof api.marketStocks>[0]) => api.marketStocks(key))
const fetchBenchmarks = coalesce(() => api.quotes(benchmarks.map(({ symbol }) => symbol)))
const fetchSample = coalesce(fetchMarketSample)
const fetchHeadlines = coalesce(() => api.news())

function useMarketFeed<Key, T>(
  key: Key,
  request: (key: Key) => Promise<Result<T>>,
  interval: number,
  enabled = true,
) {
  const [state, setState] = useState<{ key: Key; result?: Result<T>; error: boolean }>()
  const current = enabled && state?.key === key ? state : undefined

  useEffect(() => {
    if (!enabled) return
    let mounted = true
    let lastRequest = -Infinity

    const refresh = () => {
      const now = Date.now()
      if (document.hidden || now - lastRequest < interval) return
      lastRequest = now
      void request(key).then(
        (result) => {
          if (mounted) setState({ key, result, error: false })
        },
        () => {
          if (mounted) setState((previous) => ({
            key, result: previous && previous.key === key ? previous.result : undefined, error: true,
          }))
        },
      )
    }

    refresh()
    const timer = window.setInterval(refresh, interval)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      mounted = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled, interval, key, request])

  return { data: current?.result?.data, result: current?.result, loading: enabled && !current, error: current?.error ?? false }
}

export function useMarketSample(enabled: boolean) {
  return useMarketFeed(undefined, fetchSample, quotesInterval, enabled)
}

export function useMarketOverview(exchange?: MarketExchange) {
  return useMarketFeed(exchange, fetchOverview, quotesInterval)
}

export function useMarketMap(exchange?: MarketExchange, enabled = true) {
  return useMarketFeed(exchange, fetchMap, quotesInterval, enabled)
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
  return useMarketFeed(query, fetchStocks, quotesInterval, enabled)
}

export function marketBenchmarks(result?: Result<QuotesResponse>) {
  const quoteFor = (symbol: string): Quote | undefined => {
    if (!result || result.stale || result.source === 'mock' || result.source === 'unavailable') return undefined
    const quote = result.data.quotes?.[symbol]
    return availableQuote(quote) ? quote : undefined
  }

  return benchmarks.map((benchmark) => ({ ...benchmark, quote: quoteFor(benchmark.symbol) }))
}

export function marketHeadlines(result?: Result<NewsItem[]>) {
  if (!result || result.source === 'mock' || result.source === 'unavailable') return []
  return result.data.filter(({ url }) => {
    try { return ['http:', 'https:'].includes(new URL(url).protocol) } catch { return false }
  }).slice(0, 6)
}

export function useMarketPageExtras() {
  const quotes = useMarketFeed(undefined, fetchBenchmarks, quotesInterval)
  const news = useMarketFeed(undefined, fetchHeadlines, headlinesInterval)
  return {
    benchmarks: marketBenchmarks(quotes.result),
    marketStatus: quotes.data?.market_status,
    headlines: marketHeadlines(news.result),
    headlinesLoading: news.loading,
    headlinesError: news.error || news.result?.source === 'mock' || news.result?.source === 'unavailable',
  }
}
