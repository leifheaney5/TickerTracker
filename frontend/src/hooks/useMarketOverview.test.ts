import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, type Result } from '../api/client'
import type { MarketOverviewResponse, Quote, QuotesResponse } from '../api/types'
import { marketBenchmarks, useMarketOverview, useMarketPageExtras } from './useMarketOverview'

function quote(change_pct: number, overrides: Partial<Quote> = {}): Quote {
  return {
    price: 100, change_pct, day_open: 99, day_high: 101, day_low: 99, prev_close: 99,
    volume: 0, quote_source: 'finnhub', quote_stale: false, ...overrides,
  }
}

function result<T>(data: T, source = 'finnhub'): Result<T> {
  return { data, source, stale: false, fetchedAt: '2026-12-03T15:00:00Z' }
}

afterEach(() => { vi.restoreAllMocks() })

describe('market overview data', () => {
  it('uses only real ETF quotes for the benchmark strip', () => {
    const quotes: QuotesResponse = {
      quotes: {
        SPY: quote(12), QQQ: quote(3, { quote_source: 'mock' }),
        DIA: quote(-2, { quote_stale: true }), IWM: quote(0, { price: 0 }), NVDA: quote(15),
      },
      market_status: 'Market Open',
    }
    expect(marketBenchmarks(result(quotes)).map(({ symbol, quote }) => [symbol, quote?.change_pct])).toEqual([
      ['SPY', 12], ['QQQ', undefined], ['DIA', undefined], ['IWM', undefined],
    ])
  })

  it('uses the server count and keeps snapshots scoped when switching exchanges', async () => {
    const dataFor = (n: number): MarketOverviewResponse => ({
      status: 'ready', asOf: null, exchangeCoverage: [], sectors: [],
      breadth: { advancing: n, declining: 0, flat: 0, total: n, universeSize: n },
      gainers: [], losers: [], mostActive: [], volumeCoverage: 0,
    })
    const request = vi.spyOn(api, 'marketOverview').mockImplementation(async (exchange) =>
      result(dataFor(exchange === 'NASDAQ' ? 4000 : 6300), 'fmp'))
    const { result: rendered, rerender } = renderHook(
      ({ exchange }: { exchange?: 'NASDAQ' }) => useMarketOverview(exchange), { initialProps: {} },
    )
    await waitFor(() => expect(rendered.current.data?.breadth.universeSize).toBe(6300))
    rerender({ exchange: 'NASDAQ' })
    expect(rendered.current.data).toBeUndefined()
    await waitFor(() => expect(rendered.current.data?.breadth.universeSize).toBe(4000))
    expect(request.mock.calls.map(([exchange]) => exchange)).toEqual([undefined, 'NASDAQ'])
  })

  it('uses one request for benchmarks and the sample and drops simulated news', async () => {
    const quoteRequest = vi.spyOn(api, 'marketHomeQuotes').mockResolvedValue(result({
      quotes: { SPY: quote(1), AAPL: quote(2) }, market_status: 'Market Open',
    }))
    vi.spyOn(api, 'news').mockResolvedValue(result([{
      source: 'Mock', datetime: '', sentiment: 'Neutral', headline: 'Simulated article', symbol: '',
      url: 'https://example.com/article',
    }], 'mock'))

    const { result: rendered } = renderHook(() => useMarketPageExtras())
    await waitFor(() => expect(rendered.current.headlinesLoading).toBe(false))
    expect(quoteRequest).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(rendered.current.sample?.breadth.total).toBe(1))
    expect(rendered.current.headlines).toEqual([])
    expect(rendered.current.headlinesError).toBe(true)
  })
})
