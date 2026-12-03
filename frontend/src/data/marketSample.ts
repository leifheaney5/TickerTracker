import { api } from '../api/client'
import type { MarketOverviewResponse, MarketStock, Quote } from '../api/types'
import { UNIVERSE } from './universe'

const groups = {
  Technology: ['MSFT', 'AAPL', 'NVDA', 'AVGO', 'ORCL', 'CRM'],
  Communication: ['GOOGL', 'META'],
  'Consumer Cyclical': ['AMZN', 'TSLA'],
  'Consumer Defensive': ['WMT', 'PG'],
  Healthcare: ['LLY', 'UNH'],
  Financial: ['JPM', 'V'],
  Industrials: ['GE', 'CAT'],
  Energy: ['XOM', 'CVX'],
  Utilities: ['NEE', 'SO'],
  'Real Estate': ['PLD', 'AMT'],
  Materials: ['LIN', 'SHW'],
}

const stocks = Object.entries(groups).flatMap(([sector, symbols]) => symbols.map((symbol) => ({ symbol, sector })))
const supportedSources = new Set(['finnhub', 'finnhub_ws', 'yahoo'])

export function availableQuote(quote?: Quote): quote is Quote {
  return Boolean(quote?.quote_source && supportedSources.has(quote.quote_source) &&
    !quote.quote_stale && Number.isFinite(quote.price) && quote.price > 0 && Number.isFinite(quote.change_pct))
}

export async function fetchMarketSample() {
  const reply = await api.quotes(stocks.map(({ symbol }) => symbol))
  const usable = !reply.stale && !['mock', 'unavailable'].includes(reply.source)
  const rows = stocks.flatMap(({ symbol, sector }) => {
    const quote = usable ? reply.data.quotes?.[symbol] : undefined
    if (!availableQuote(quote)) return []
    const row: MarketStock = {
      symbol, sector, name: UNIVERSE[symbol]?.name ?? symbol,
      exchange: UNIVERSE[symbol]?.exch === 'NASDAQ' ? 'NASDAQ' : 'NYSE', industry: '',
      price: quote.price, change_pct: quote.change_pct,
      volume: Number.isFinite(quote.volume) && quote.volume > 0 ? quote.volume : null, market_cap: null,
    }
    return [row]
  })

  const gainers = rows.filter(({ change_pct }) => (change_pct ?? 0) > 0)
    .sort((a, b) => (b.change_pct ?? 0) - (a.change_pct ?? 0))
  const losers = rows.filter(({ change_pct }) => (change_pct ?? 0) < 0)
    .sort((a, b) => (a.change_pct ?? 0) - (b.change_pct ?? 0))
  const mostActive = rows.filter(({ volume }) => volume != null).sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
  const summary: MarketOverviewResponse = {
    status: 'partial', asOf: null, exchangeCoverage: [],
    breadth: {
      advancing: gainers.length, declining: losers.length, flat: rows.length - gainers.length - losers.length,
      total: rows.length, universeSize: stocks.length,
    },
    sectors: Object.entries(groups).map(([name, symbols]) => {
      const matching = rows.filter(({ sector }) => sector === name)
      return { name, count: symbols.length, quoted: matching.length, marketCap: null,
        changePct: matching.length ? matching.reduce((sum, row) => sum + (row.change_pct ?? 0), 0) / matching.length : null }
    }),
    gainers: gainers.slice(0, 6), losers: losers.slice(0, 6), mostActive: mostActive.slice(0, 6), volumeCoverage: mostActive.length,
  }

  return { ...reply, data: { rows, summary } }
}
