import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, type Result } from '../api/client'
import type { Quote, QuotesResponse } from '../api/types'
import { summarizeMarketQuotes, useMarketOverview } from './useMarketOverview'

function quote(change_pct: number, overrides: Partial<Quote> = {}): Quote {
  return {
    price: 100, change_pct, day_open: 99, day_high: 101, day_low: 99, prev_close: 99,
    volume: 0, quote_source: 'finnhub', quote_stale: false, ...overrides,
  }
}

function quotesResult(quotes: Record<string, Quote>): Result<QuotesResponse> {
  return {
    data: { quotes, market_status: 'Market Open' },
    source: 'finnhub', stale: false, fetchedAt: '2026-12-02T15:00:00Z',
  }
}

afterEach(() => { vi.restoreAllMocks() })

describe('market overview data', () => {
  it('ranks available real stocks and excludes benchmark ETFs, mock, stale, and malformed quotes from breadth', () => {
    const result = summarizeMarketQuotes(quotesResult({
      SPY: quote(12),
      MSFT: quote(3),
      AAPL: quote(-2, { quote_source: 'yahoo', volume: 10_000 }),
      XOM: quote(0, { quote_source: 'yahoo', volume: 5_000 }),
      ORCL: quote(-1),
      NVDA: quote(15, { quote_source: 'mock' }),
      AMZN: quote(12, { quote_stale: true }),
      GOOGL: quote(3, { quote_source: undefined }),
      META: quote(3, { price: 0 }),
      TSLA: quote(NaN),
    }))

    expect(result.breadth).toEqual({ advancing: 1, declining: 2, flat: 1, total: 4, universeSize: 26 })
    expect(result.gainers.map(({ symbol }) => symbol)).toEqual(['MSFT'])
    expect(result.losers.map(({ symbol }) => symbol)).toEqual(['AAPL', 'ORCL'])
    expect(result.mostActive.map(({ symbol }) => symbol)).toEqual(['AAPL', 'XOM'])
    expect(result.volumeCoverage).toBe(2)
    expect(result.benchmarks[0]).toMatchObject({ symbol: 'SPY', quote: { change_pct: 12 } })
    expect(result.mapItems).toHaveLength(4)
    expect(result.mapItems.every(({ value }) => value === 1)).toBe(true)
  })

  it('keeps the quote request bounded and leaves simulated headlines out', async () => {
    const quoteRequest = vi.spyOn(api, 'quotes').mockResolvedValue(quotesResult({ SPY: quote(1) }))
    vi.spyOn(api, 'news').mockResolvedValue({
      data: [{
        source: 'Mock', datetime: '', sentiment: 'Neutral',
        headline: 'Simulated article', symbol: '', url: 'https://example.com/article',
      }],
      source: 'mock', stale: false, fetchedAt: '',
    })

    const { result } = renderHook(() => useMarketOverview())
    await waitFor(() => {
      expect(result.current.quotesLoading).toBe(false)
      expect(result.current.headlinesLoading).toBe(false)
    })

    expect(quoteRequest).toHaveBeenCalledTimes(1)
    const [symbols] = quoteRequest.mock.calls[0]
    expect(new Set(symbols).size).toBe(30)
    expect(symbols.slice(0, 4)).toEqual(['SPY', 'QQQ', 'DIA', 'IWM'])
    expect(result.current.headlines).toEqual([])
    expect(result.current.headlinesError).toBe(true)
    expect(result.current.quoteError).toBe(false)
  })
})
