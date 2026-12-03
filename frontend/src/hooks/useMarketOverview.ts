import { useEffect, useMemo, useState } from 'react'
import { api, type Result } from '../api/client'
import type { NewsItem, Quote, QuotesResponse } from '../api/types'
import type { TreemapItem } from '../charts/Treemap'
import { HM } from '../data/market'
import { UNIVERSE } from '../data/universe'

const benchmarks = [
  { symbol: 'SPY', name: 'S&P 500' },
  { symbol: 'QQQ', name: 'Nasdaq-100' },
  { symbol: 'DIA', name: 'Dow Industrials' },
  { symbol: 'IWM', name: 'Russell 2000' },
]

const quoteBatchLimit = 30

const stocksBySector = Object.entries(HM).flatMap(([sector, members]) => (
  // Use the existing cap estimates only to choose representative stocks.
  // Heatmap tiles below have equal weights.
  members.slice().sort((a, b) => b[1] - a[1]).slice(0, sector === 'Technology' ? 6 : 2)
    .map(([symbol]) => ({ symbol, sector, name: UNIVERSE[symbol]?.name ?? symbol }))
)).slice(0, quoteBatchLimit - benchmarks.length)

// Fixed shared batch of 30 symbols stays below the 60-call provider limit
// and takes advantage of the backend's shared 60-second quote cache.
const symbols = [...benchmarks, ...stocksBySector].map(({ symbol }) => symbol)
const quotesInterval = 2 * 60_000
const headlinesInterval = 15 * 60_000
const realQuoteSources = new Set(['finnhub', 'finnhub_ws', 'yahoo'])

export interface MarketStock {
  symbol: string
  sector: string
  name: string
  quote: Quote
}

function coalesce<T>(request: () => Promise<T>) {
  let pending: Promise<T> | undefined
  return () => {
    pending ??= request().finally(() => { pending = undefined })
    return pending
  }
}

const fetchQuotes = coalesce(() => api.quotes(symbols))
const fetchHeadlines = coalesce(() => api.news())

export function summarizeMarketQuotes(result?: Result<QuotesResponse>) {
  const quoteFor = (symbol: string): Quote | undefined => {
    if (!result || result.stale || result.source === 'mock' || result.source === 'unavailable') return undefined
    const quote = result.data.quotes[symbol]
    if (!quote?.quote_source || !realQuoteSources.has(quote.quote_source) ||
        quote.quote_stale || !Number.isFinite(quote.price) ||
        quote.price <= 0 || !Number.isFinite(quote.change_pct)) return undefined
    return quote
  }

  const stockRows = stocksBySector.flatMap((stock) => {
    const quote = quoteFor(stock.symbol)
    return quote ? [{ ...stock, quote }] : []
  })
  const ranked = stockRows.slice().sort((a, b) => b.quote.change_pct - a.quote.change_pct)
  const gainers = ranked.filter(({ quote }) => quote.change_pct > 0)
  const losers = ranked.filter(({ quote }) => quote.change_pct < 0).reverse()
  const mostActive = stockRows
    .filter(({ quote }) => Number.isFinite(quote.volume) && quote.volume > 0)
    .sort((a, b) => b.quote.volume - a.quote.volume)
  const mapItems: TreemapItem[] = stockRows.map(({ symbol, quote }) => ({
    sym: symbol, value: 1, chg: quote.change_pct,
  }))

  return {
    benchmarks: benchmarks.map((benchmark) => ({ ...benchmark, quote: quoteFor(benchmark.symbol) })),
    stocks: stockRows,
    breadth: {
      advancing: gainers.length,
      declining: losers.length,
      flat: stockRows.length - gainers.length - losers.length,
      total: stockRows.length,
      universeSize: stocksBySector.length,
    },
    gainers: gainers.slice(0, 6),
    losers: losers.slice(0, 6),
    mostActive: mostActive.slice(0, 6),
    volumeCoverage: mostActive.length,
    mapItems,
    fetchedAt: result?.fetchedAt,
    marketStatus: result?.data.market_status,
  }
}

function isHeadlineLink(url: string) {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol)
  } catch {
    return false
  }
}

export function useMarketOverview() {
  const [quoteResult, setQuoteResult] = useState<Result<QuotesResponse>>()
  const [quotesLoading, setQuotesLoading] = useState(true)
  const [quoteRequestFailed, setQuoteRequestFailed] = useState(false)
  const [headlines, setHeadlines] = useState<NewsItem[]>([])
  const [headlinesLoading, setHeadlinesLoading] = useState(true)
  const [headlinesError, setHeadlinesError] = useState(false)

  useEffect(() => {
    let mounted = true
    let lastQuotesRequest = -Infinity
    let lastHeadlinesRequest = -Infinity

    const refresh = () => {
      if (document.hidden) return
      const now = Date.now()
      if (now - lastQuotesRequest >= quotesInterval) {
        lastQuotesRequest = now
        void fetchQuotes().then(
          (result) => {
            if (!mounted) return
            setQuoteResult(result)
            setQuoteRequestFailed(false)
            setQuotesLoading(false)
          },
          () => {
            if (!mounted) return
            setQuoteRequestFailed(true)
            setQuotesLoading(false)
          },
        )
      }

      if (now - lastHeadlinesRequest >= headlinesInterval) {
        lastHeadlinesRequest = now
        void fetchHeadlines().then(
          (result) => {
            if (!mounted) return
            const unavailable = result.source === 'mock' || result.source === 'unavailable'
            const articles = unavailable ? [] : result.data.filter(({ url }) => isHeadlineLink(url))
            setHeadlines(articles.slice(0, 6))
            setHeadlinesError(unavailable)
            setHeadlinesLoading(false)
          },
          () => {
            if (!mounted) return
            setHeadlinesError(true)
            setHeadlinesLoading(false)
          },
        )
      }
    }

    refresh()
    const timer = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      mounted = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  const quotes = useMemo(() => summarizeMarketQuotes(quoteResult), [quoteResult])
  const quoteError = quoteRequestFailed ||
    (!quotesLoading && !quotes.breadth.total && !quotes.benchmarks.some(({ quote }) => quote))

  return { ...quotes, quotesLoading, quoteError, headlines, headlinesLoading, headlinesError }
}
