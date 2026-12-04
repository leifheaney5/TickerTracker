import type { Page } from '@playwright/test'
import type { MarketOverviewResponse, MarketStock } from '../src/api/types'
import { envelope } from './fixtures'

const listing = (symbol: string, exchange: MarketStock['exchange'], sector: string, change_pct: number | null, volume: number | null): MarketStock => ({
  symbol, exchange, sector, change_pct, volume, name: symbol + ' Corp', industry: '',
  market_cap: 800_000_000 + (volume ?? 0), price: change_pct == null ? null : 120,
})

const allStocks = [
  listing('AAPL', 'NASDAQ', 'Technology', 2.1, 2_000_000),
  listing('ORCL', 'NYSE', 'Technology', 0, 3_000_000),
  listing('XOM', 'NYSE', 'Energy', -1.8, 1_000_000),
  listing('ZZZZ', 'AMEX', 'Energy', null, null),
  ...Array.from({ length: 3250 }, (_, i) => listing('TEST' + String(i).padStart(4, '0'), 'NASDAQ', 'Technology', 0, null)),
]

const benchmarks = Object.fromEntries(['SPY', 'QQQ', 'DIA', 'IWM'].map((symbol) => [
  symbol, { price: 200, change_pct: 0.5, volume: 0, quote_source: 'yahoo', quote_stale: false, prev_close: 199 },
]))

export async function mockMarket(page: Page, unconfigured = false) {
  await page.route('**/api/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const exchange = searchParams.get('exchange')
    const sector = searchParams.get('sector')
    const listings = unconfigured ? [] : allStocks.filter((stock) => !exchange || stock.exchange === exchange)
    const rows = listings.filter((stock) => !sector || stock.sector === sector)
    const data = (result: unknown) => route.fulfill({ contentType: 'application/json', body: envelope(result) })

    if (pathname === '/api/auth/me') return route.fulfill({ json: { user: null } })
    if (pathname === '/api/auth/providers') return route.fulfill({ json: { google: false, apple: false } })
    if (pathname === '/api/quotes' || pathname === '/api/market/home-quotes') {
      const requested = searchParams.get('syms')?.split(',') ?? []
      const sample = { AAPL: { price: 120, change_pct: 2.1, volume: 2000000, quote_source: 'yahoo', quote_stale: false } }
      const quotes = Object.fromEntries(Object.entries({ ...benchmarks, ...sample })
        .filter(([symbol]) => pathname === '/api/market/home-quotes' || requested.includes(symbol)))
      return data({ quotes, market_status: 'After-Hours' })
    }
    if (pathname === '/api/fng') return data({ value: 62, label: 'Greed' })
    if (pathname === '/api/news' && searchParams.has('market')) {
      return data([{ headline: 'Market wraps up the session', source: 'Fixture Wire', datetime: 'Dec 3', url: 'https://example.com/markets', sentiment: 'Neutral', symbol: '' }])
    }
    if (pathname === '/api/market/overview') {
      const quoted = listings.filter((entry) => entry.change_pct != null)
      const gainers = quoted.filter((entry) => (entry.change_pct ?? 0) > 0)
      const losers = quoted.filter((entry) => (entry.change_pct ?? 0) < 0)
      const active = quoted.filter((entry) => entry.volume != null)
      const sectors = [...new Set(listings.map((entry) => entry.sector))]
      const snapshot: MarketOverviewResponse = {
        status: unconfigured ? 'unconfigured' : 'ready', asOf: unconfigured ? null : '2026-12-03T16:30:00Z',
        breadth: { advancing: gainers.length, declining: losers.length, flat: quoted.length - gainers.length - losers.length, total: quoted.length, universeSize: listings.length },
        exchangeCoverage: ['NASDAQ', 'NYSE', 'AMEX'].filter((venue) => !exchange || venue === exchange).map((venue) => ({
          exchange: venue as MarketStock['exchange'], listed: listings.filter((stock) => stock.exchange === venue).length,
          quoted: quoted.filter((stock) => stock.exchange === venue).length, available: !unconfigured,
        })),
        sectors: sectors.map((name) => {
          const members = listings.filter((stock) => stock.sector === name)
          const moves = members.flatMap(({ change_pct }) => change_pct == null ? [] : [change_pct])
          return { name, count: members.length, quoted: moves.length,
            marketCap: members.reduce((sum, stock) => sum + (stock.market_cap ?? 0), 0),
            changePct: moves.length ? moves.reduce((sum, move) => sum + move, 0) / moves.length : null }
        }),
        gainers, losers, mostActive: active.sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0)), volumeCoverage: active.length,
      }
      return data(snapshot)
    }
    if (pathname === '/api/market/map') return data({ items: rows, total: rows.length })
    if (pathname === '/api/market/stocks') {
      const search = searchParams.get('search')?.toLowerCase() ?? ''
      const pageNumber = Number(searchParams.get('page') ?? 1)
      const limit = Number(searchParams.get('limit') ?? 50)
      const matches = rows.filter((stock) => stock.symbol.toLowerCase().includes(search) || stock.name.toLowerCase().includes(search))
      return data({ items: matches.slice((pageNumber - 1) * limit, pageNumber * limit), total: matches.length, page: pageNumber, limit })
    }
    if (pathname === '/api/crypto') return data({
      coins: [{ id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', price: 40000, market_cap: 800_000_000_000, change_pct: 2.1 }],
      watched: [],
    })
    return route.fulfill({ status: 404, json: { error: 'No fixture data for this endpoint' } })
  })
}
